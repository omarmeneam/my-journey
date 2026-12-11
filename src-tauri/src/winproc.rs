//! Process launcher for student code and builds (Windows).
//!
//! The child is created with `CreateProcessW` and `PROC_THREAD_ATTRIBUTE_JOB_LIST`, so it is inside the Job Object before
//! its first instruction (no spawn-then-assign race). The job has KILL_ON_JOB_CLOSE, an active-process cap, a job memory
//! cap and UI restrictions. Output is bounded, the environment is explicit, arguments are structured (no shell), and the
//! child inherits only its three standard handles.
//!
//! IMPORTANT: a Job Object limits resources and kills the process tree; it is NOT a security sandbox. The child runs with
//! the owner's own permissions and can read and write the owner's files (see docs/THREAT_MODEL.md).

use std::ffi::{c_void, OsStr, OsString};
use std::fs::File;
use std::io::{Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::FromRawHandle;
use std::path::Path;
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::Threading::*;

const PROC_THREAD_ATTRIBUTE_HANDLE_LIST: usize = 0x0002_0002;
const PROC_THREAD_ATTRIBUTE_JOB_LIST: usize = 0x0002_000D;

#[derive(Clone, Debug)]
pub struct Limits {
    pub wall: Duration,
    pub max_output_bytes: usize,
    pub job_memory_bytes: usize,
    pub max_active_processes: u32,
}

impl Limits {
    /// Defaults for student programs: 10 s, 1 MiB of output, 1 GiB, a handful of processes.
    pub fn student() -> Self {
        Limits { wall: Duration::from_secs(10), max_output_bytes: 1024 * 1024, job_memory_bytes: 1024 * 1024 * 1024, max_active_processes: 4 }
    }
    /// Defaults for `dotnet build` (MSBuild spawns helper processes and needs more memory).
    pub fn build() -> Self {
        Limits { wall: Duration::from_secs(120), max_output_bytes: 2 * 1024 * 1024, job_memory_bytes: 4 * 1024 * 1024 * 1024, max_active_processes: 32 }
    }
}

pub struct Spec<'a> {
    pub exe: &'a Path,
    pub args: &'a [String],
    pub cwd: &'a Path,
    /// The complete environment of the child (nothing is inherited).
    pub env: &'a [(String, String)],
    pub stdin: Option<Vec<u8>>,
    pub limits: Limits,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum End {
    Exited(u32),
    TimedOut,
    OutputLimit,
    Cancelled,
}

#[derive(Debug)]
pub struct Outcome {
    pub end: End,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    /// Output was cut at the cap.
    pub truncated: bool,
    pub elapsed: Duration,
    pub peak_job_memory: usize,
}

struct OwnedHandle(HANDLE);
unsafe impl Send for OwnedHandle {}
impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe { CloseHandle(self.0) };
        }
    }
}

fn wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

/// Quote one argument for a Windows command line (the rules CommandLineToArgvW and the CRT use).
pub fn quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '\n', '\u{b}', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0usize;
    for c in arg.chars() {
        match c {
            '\\' => backslashes += 1,
            '"' => {
                out.push_str(&"\\".repeat(backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                out.push_str(&"\\".repeat(backslashes));
                out.push(c);
                backslashes = 0;
            }
        }
    }
    out.push_str(&"\\".repeat(backslashes * 2));
    out.push('"');
    out
}

fn env_block(env: &[(String, String)]) -> Result<Vec<u16>, String> {
    let mut sorted: Vec<&(String, String)> = env.iter().collect();
    sorted.sort_by_key(|(k, _)| k.to_ascii_uppercase());
    let mut block: Vec<u16> = Vec::new();
    for (k, v) in sorted {
        if k.is_empty() || k.contains('=') || k.contains('\0') || v.contains('\0') {
            return Err("invalid environment entry".into());
        }
        block.extend(OsString::from(format!("{k}={v}")).encode_wide());
        block.push(0);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    Ok(block)
}

fn create_job(limits: &Limits) -> Result<OwnedHandle, String> {
    unsafe {
        let job = CreateJobObjectW(null(), null());
        if job.is_null() {
            return Err(format!("CreateJobObject failed ({})", GetLastError()));
        }
        let job = OwnedHandle(job);
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
            | JOB_OBJECT_LIMIT_JOB_MEMORY
            | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
        info.BasicLimitInformation.ActiveProcessLimit = limits.max_active_processes;
        info.JobMemoryLimit = limits.job_memory_bytes;
        if SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &info as *const _ as *const c_void, std::mem::size_of_val(&info) as u32) == 0 {
            return Err(format!("SetInformationJobObject(limits) failed ({})", GetLastError()));
        }
        let ui = JOBOBJECT_BASIC_UI_RESTRICTIONS {
            UIRestrictionsClass: JOB_OBJECT_UILIMIT_DESKTOP
                | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS
                | JOB_OBJECT_UILIMIT_EXITWINDOWS
                | JOB_OBJECT_UILIMIT_GLOBALATOMS
                | JOB_OBJECT_UILIMIT_HANDLES
                | JOB_OBJECT_UILIMIT_READCLIPBOARD
                | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS
                | JOB_OBJECT_UILIMIT_WRITECLIPBOARD,
        };
        if SetInformationJobObject(job.0, JobObjectBasicUIRestrictions, &ui as *const _ as *const c_void, std::mem::size_of_val(&ui) as u32) == 0 {
            return Err(format!("SetInformationJobObject(ui) failed ({})", GetLastError()));
        }
        Ok(job)
    }
}

/// An inheritable pipe pair: (read, write). The caller marks the end the parent keeps as non-inheritable.
fn make_pipe(parent_reads: bool) -> Result<(OwnedHandle, OwnedHandle), String> {
    unsafe {
        let sa = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: null_mut(), bInheritHandle: 1 };
        let (mut r, mut w): (HANDLE, HANDLE) = (null_mut(), null_mut());
        if CreatePipe(&mut r, &mut w, &sa, 64 * 1024) == 0 {
            return Err(format!("CreatePipe failed ({})", GetLastError()));
        }
        let (r, w) = (OwnedHandle(r), OwnedHandle(w));
        let parent_end = if parent_reads { &r } else { &w };
        if SetHandleInformation(parent_end.0, HANDLE_FLAG_INHERIT, 0) == 0 {
            return Err(format!("SetHandleInformation failed ({})", GetLastError()));
        }
        Ok((r, w))
    }
}

pub struct Running {
    job: OwnedHandle,
    process: OwnedHandle,
    pub stdin: Option<File>,
    pub stdout: Option<File>,
    pub stderr: Option<File>,
    started: Instant,
}

impl Running {
    pub fn kill(&self) {
        unsafe { TerminateJobObject(self.job.0, 1) };
    }
    pub fn pid_exited(&self, wait_ms: u32) -> Option<u32> {
        unsafe {
            if WaitForSingleObject(self.process.0, wait_ms) == WAIT_OBJECT_0 {
                let mut code = 0u32;
                GetExitCodeProcess(self.process.0, &mut code);
                Some(code)
            } else {
                None
            }
        }
    }
    pub fn active_processes(&self) -> u32 {
        unsafe {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
            if QueryInformationJobObject(self.job.0, JobObjectBasicAccountingInformation, &mut info as *mut _ as *mut c_void, std::mem::size_of_val(&info) as u32, null_mut()) != 0 {
                info.ActiveProcesses
            } else {
                0
            }
        }
    }
    pub fn peak_job_memory(&self) -> usize {
        unsafe {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            if QueryInformationJobObject(self.job.0, JobObjectExtendedLimitInformation, &mut info as *mut _ as *mut c_void, std::mem::size_of_val(&info) as u32, null_mut()) != 0 {
                info.PeakJobMemoryUsed
            } else {
                0
            }
        }
    }
    pub fn elapsed(&self) -> Duration {
        self.started.elapsed()
    }
}

/// Start the process inside a fresh job. stdin/stdout/stderr are exposed as `File`s on the parent side.
pub fn spawn(spec: &Spec) -> Result<Running, String> {
    let exe_w = wide(spec.exe.as_os_str());
    let mut cmdline = quote_arg(&spec.exe.to_string_lossy());
    for a in spec.args {
        cmdline.push(' ');
        cmdline.push_str(&quote_arg(a));
    }
    let mut cmd_w: Vec<u16> = OsString::from(cmdline).encode_wide().chain(std::iter::once(0)).collect();
    let cwd_w = wide(spec.cwd.as_os_str());
    let env_w = env_block(spec.env)?;
    let job = create_job(&spec.limits)?;
    let (in_r, in_w) = make_pipe(false)?; // child reads, parent writes
    let (out_r, out_w) = make_pipe(true)?;
    let (err_r, err_w) = make_pipe(true)?;

    unsafe {
        let mut size = 0usize;
        InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size);
        let mut buf = vec![0u8; size];
        let list = buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if InitializeProcThreadAttributeList(list, 2, 0, &mut size) == 0 {
            return Err(format!("InitializeProcThreadAttributeList failed ({})", GetLastError()));
        }
        let mut handles = [in_r.0, out_w.0, err_w.0];
        let mut job_handle = job.0;
        let ok1 = UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles.as_mut_ptr() as *const c_void, std::mem::size_of_val(&handles), null_mut(), null());
        let ok2 = UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &mut job_handle as *mut HANDLE as *const c_void, std::mem::size_of::<HANDLE>(), null_mut(), null());
        if ok1 == 0 || ok2 == 0 {
            let e = GetLastError();
            DeleteProcThreadAttributeList(list);
            return Err(format!("UpdateProcThreadAttribute failed ({e})"));
        }
        let mut si: STARTUPINFOEXW = std::mem::zeroed();
        si.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = in_r.0;
        si.StartupInfo.hStdOutput = out_w.0;
        si.StartupInfo.hStdError = err_w.0;
        si.lpAttributeList = list;
        let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
        let flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW;
        let created = CreateProcessW(exe_w.as_ptr(), cmd_w.as_mut_ptr(), null(), null(), 1, flags, env_w.as_ptr() as *const c_void, cwd_w.as_ptr(), &si.StartupInfo, &mut pi);
        let err = GetLastError();
        DeleteProcThreadAttributeList(list);
        if created == 0 {
            return Err(format!("CreateProcess failed ({err})"));
        }
        let process = OwnedHandle(pi.hProcess);
        drop(OwnedHandle(pi.hThread));
        // The child now owns its ends; close ours so EOF reaches the readers when it exits.
        drop(in_r);
        drop(out_w);
        drop(err_w);
        let mk = |h: OwnedHandle| {
            let raw = h.0;
            std::mem::forget(h);
            File::from_raw_handle(raw as _)
        };
        Ok(Running { job, process, stdin: Some(mk(in_w)), stdout: Some(mk(out_r)), stderr: Some(mk(err_r)), started: Instant::now() })
    }
}

/// Collects a stream into a bounded buffer; sets `exceeded` once the cap is passed (and keeps draining so the child can't block).
fn collect(mut src: File, cap: usize, total: Arc<AtomicUsize>, exceeded: Arc<AtomicBool>) -> std::thread::JoinHandle<(Vec<u8>, bool)> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        let mut truncated = false;
        loop {
            match src.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let seen = total.fetch_add(n, Ordering::SeqCst) + n;
                    if seen > cap {
                        exceeded.store(true, Ordering::SeqCst);
                    }
                    let room = cap.saturating_sub(buf.len());
                    if room > 0 {
                        buf.extend_from_slice(&chunk[..n.min(room)]);
                    }
                    if n > room || seen > cap {
                        truncated = true;
                    }
                }
            }
        }
        (buf, truncated)
    })
}

/// Run to completion with bounded output, a wall-clock limit and cancellation.
pub fn run(spec: &Spec, cancel: &AtomicBool) -> Result<Outcome, String> {
    let mut child = spawn(spec)?;
    let total = Arc::new(AtomicUsize::new(0));
    let exceeded = Arc::new(AtomicBool::new(false));
    let t_out = collect(child.stdout.take().unwrap(), spec.limits.max_output_bytes, total.clone(), exceeded.clone());
    let t_err = collect(child.stderr.take().unwrap(), spec.limits.max_output_bytes, total.clone(), exceeded.clone());
    // Feed stdin from a thread so a program that never reads cannot block us.
    let stdin_thread = child.stdin.take().map(|mut f| {
        let data = spec.stdin.clone().unwrap_or_default();
        std::thread::spawn(move || {
            let _ = f.write_all(&data);
            // dropping the file closes stdin so ReadLine returns null at end of input
        })
    });

    let end = loop {
        if let Some(code) = child.pid_exited(20) {
            break End::Exited(code);
        }
        if cancel.load(Ordering::SeqCst) {
            break End::Cancelled;
        }
        if exceeded.load(Ordering::SeqCst) {
            break End::OutputLimit;
        }
        if child.elapsed() >= spec.limits.wall {
            break End::TimedOut;
        }
    };
    let peak = child.peak_job_memory();
    child.kill(); // also removes any background children the program left behind
    let _ = child.pid_exited(2000);
    drop(stdin_thread);
    let (stdout, t1) = t_out.join().unwrap_or_default();
    let (stderr, t2) = t_err.join().unwrap_or_default();
    Ok(Outcome { end, stdout, stderr, truncated: t1 || t2, elapsed: child.elapsed(), peak_job_memory: peak })
}

/// Run with a pseudo-console instead of pipes, so programs that need a real console (`Console.Clear`, `ReadKey`,
/// cursor and window APIs) behave as they would in a terminal. The same job limits apply and the child is inside the
/// job before its first instruction. Input bytes are typed into the console (`\n` becomes Enter); there is no end of
/// input, so a program that asks for more than it was given runs until the timeout. The returned `stdout` is the raw
/// VT stream (output and the console's echo of the typed input, stderr merged): callers clean it with `strip_vt`.
pub fn run_pty(spec: &Spec, cancel: &AtomicBool) -> Result<Outcome, String> {
    use windows_sys::Win32::System::Console::{ClosePseudoConsole, CreatePseudoConsole, COORD, HPCON};
    const PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE: usize = 0x0002_0016;
    let exe_w = wide(spec.exe.as_os_str());
    let mut cmdline = quote_arg(&spec.exe.to_string_lossy());
    for a in spec.args {
        cmdline.push(' ');
        cmdline.push_str(&quote_arg(a));
    }
    let mut cmd_w: Vec<u16> = OsString::from(cmdline).encode_wide().chain(std::iter::once(0)).collect();
    let cwd_w = wide(spec.cwd.as_os_str());
    let env_w = env_block(spec.env)?;
    let job = create_job(&spec.limits)?;
    unsafe {
        let (mut in_r, mut in_w, mut out_r, mut out_w): (HANDLE, HANDLE, HANDLE, HANDLE) = (null_mut(), null_mut(), null_mut(), null_mut());
        if CreatePipe(&mut in_r, &mut in_w, null(), 64 * 1024) == 0 || CreatePipe(&mut out_r, &mut out_w, null(), 64 * 1024) == 0 {
            return Err(format!("CreatePipe failed ({})", GetLastError()));
        }
        let (in_r, in_w, out_r, out_w) = (OwnedHandle(in_r), OwnedHandle(in_w), OwnedHandle(out_r), OwnedHandle(out_w));
        let mut hpc: HPCON = Default::default();
        let hr = CreatePseudoConsole(COORD { X: 120, Y: 200 }, in_r.0, out_w.0, 0, &mut hpc);
        if hr != 0 {
            return Err(format!("CreatePseudoConsole failed (0x{hr:08x})"));
        }
        drop(in_r);
        drop(out_w);

        let mut size = 0usize;
        InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size);
        let mut buf = vec![0u8; size];
        let list = buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if InitializeProcThreadAttributeList(list, 2, 0, &mut size) == 0 {
            ClosePseudoConsole(hpc);
            return Err(format!("InitializeProcThreadAttributeList failed ({})", GetLastError()));
        }
        let mut job_handle = job.0;
        let ok1 = UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hpc as *const c_void, std::mem::size_of::<HPCON>(), null_mut(), null());
        let ok2 = UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &mut job_handle as *mut HANDLE as *const c_void, std::mem::size_of::<HANDLE>(), null_mut(), null());
        if ok1 == 0 || ok2 == 0 {
            let e = GetLastError();
            DeleteProcThreadAttributeList(list);
            ClosePseudoConsole(hpc);
            return Err(format!("UpdateProcThreadAttribute failed ({e})"));
        }
        let mut si: STARTUPINFOEXW = std::mem::zeroed();
        si.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        si.lpAttributeList = list;
        // INVALID_HANDLE_VALUE for all three, so the child takes its standard handles from the pseudo-console and never from this process.
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = INVALID_HANDLE_VALUE;
        si.StartupInfo.hStdOutput = INVALID_HANDLE_VALUE;
        si.StartupInfo.hStdError = INVALID_HANDLE_VALUE;
        let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
        let flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT;
        let created = CreateProcessW(exe_w.as_ptr(), cmd_w.as_mut_ptr(), null(), null(), 0, flags, env_w.as_ptr() as *const c_void, cwd_w.as_ptr(), &si.StartupInfo, &mut pi);
        let err = GetLastError();
        DeleteProcThreadAttributeList(list);
        if created == 0 {
            ClosePseudoConsole(hpc);
            return Err(format!("CreateProcess failed ({err})"));
        }
        let process = OwnedHandle(pi.hProcess);
        drop(OwnedHandle(pi.hThread));
        let mut child = Running { job, process, stdin: None, stdout: None, stderr: None, started: Instant::now() };

        let total = Arc::new(AtomicUsize::new(0));
        let total_seen = total.clone();
        let exceeded = Arc::new(AtomicBool::new(false));
        let raw_out = out_r.0;
        std::mem::forget(out_r);
        let t_out = collect(File::from_raw_handle(raw_out as _), spec.limits.max_output_bytes, total, exceeded.clone());
        // Typed input: Enter is a carriage return on a console. The pipe stays open until the end so the program is never told "end of input".
        let typed: Vec<u8> = spec.stdin.clone().unwrap_or_default().into_iter().filter(|b| *b != b'\r').map(|b| if b == b'\n' { b'\r' } else { b }).collect();
        let raw_in = in_w.0;
        std::mem::forget(in_w);
        let mut input = File::from_raw_handle(raw_in as _);
        let input_thread = std::thread::spawn(move || {
            let _ = input.write_all(&typed);
            input // handed back so the pipe stays open until the run ends
        });

        let end = loop {
            if let Some(code) = child.pid_exited(20) {
                break End::Exited(code);
            }
            if cancel.load(Ordering::SeqCst) {
                break End::Cancelled;
            }
            if exceeded.load(Ordering::SeqCst) {
                break End::OutputLimit;
            }
            if child.elapsed() >= spec.limits.wall {
                break End::TimedOut;
            }
        };
        let peak = child.peak_job_memory();
        // The console paints on a timer: after the program exits, let the last output arrive (until it has been quiet for a moment).
        if matches!(end, End::Exited(_)) {
            let (mut last, mut quiet_since, give_up) = (total_seen.load(Ordering::SeqCst), Instant::now(), Instant::now());
            while quiet_since.elapsed() < Duration::from_millis(400) && give_up.elapsed() < Duration::from_secs(3) {
                std::thread::sleep(Duration::from_millis(20));
                let now = total_seen.load(Ordering::SeqCst);
                if now != last {
                    last = now;
                    quiet_since = Instant::now();
                }
            }
        }
        child.kill();
        let _ = child.pid_exited(2000);
        // Closing the pseudo-console can block until its output is drained, so do it while the reader keeps reading.
        let hpc_raw = hpc as usize;
        let closer = std::thread::spawn(move || ClosePseudoConsole(hpc_raw as HPCON));
        let (stdout, truncated) = t_out.join().unwrap_or_default();
        let _ = closer.join();
        drop(input_thread.join());
        Ok(Outcome { end, stdout, stderr: Vec::new(), truncated, elapsed: child.elapsed(), peak_job_memory: peak })
    }
}

/// Turn a pseudo-console VT stream into the text a person would have seen. A console paints a screen, so this keeps a
/// small screen model (cursor moves, line erase, overwrite). When the screen is cleared its contents are kept, so what a
/// program showed before `Console.Clear` is still graded; screens are separated by a marker line.
pub fn strip_vt(raw: &[u8]) -> String {
    const WIDTH: usize = 120;
    const MAX_ROWS: usize = 20_000;
    struct Screen {
        rows: Vec<Vec<char>>,
        r: usize,
        c: usize,
    }
    impl Screen {
        fn put(&mut self, ch: char) {
            if self.c >= WIDTH {
                self.c = 0;
                self.r += 1;
            }
            if self.r >= MAX_ROWS {
                return;
            }
            while self.rows.len() <= self.r {
                self.rows.push(Vec::new());
            }
            let row = &mut self.rows[self.r];
            while row.len() < self.c {
                row.push(' ');
            }
            if row.len() == self.c {
                row.push(ch);
            } else {
                row[self.c] = ch;
            }
            self.c += 1;
        }
        fn text(&self) -> String {
            let mut lines: Vec<String> = self.rows.iter().map(|r| r.iter().collect::<String>().trim_end().to_string()).collect();
            while lines.last().map_or(false, |l| l.is_empty()) {
                lines.pop();
            }
            let skip = lines.iter().take_while(|l| l.is_empty()).count();
            lines[skip..].join("\n")
        }
    }
    let text = String::from_utf8_lossy(raw);
    let c: Vec<char> = text.chars().collect();
    let mut screen = Screen { rows: Vec::new(), r: 0, c: 0 };
    let mut history: Vec<String> = Vec::new();
    // ConPTY renders `Console.Clear` as a cursor-home followed by erased lines, not as a clear-screen code: remember what the
    // screen held at the last home so that, if everything on it is then wiped, it is kept as a previous screen.
    let mut home_snapshot: Option<String> = None;
    let mut i = 0;
    while i < c.len() {
        match c[i] {
            '\u{1b}' => {
                i += 1;
                match c.get(i) {
                    Some('[') => {
                        let start = i + 1;
                        i += 1;
                        while i < c.len() && !('@'..='~').contains(&c[i]) {
                            i += 1;
                        }
                        let params: String = c[start..i.min(c.len())].iter().collect();
                        let nums: Vec<usize> = params.trim_start_matches('?').split(';').map(|p| p.parse::<usize>().unwrap_or(0)).collect();
                        let n = |k: usize, d: usize| nums.get(k).copied().filter(|v| *v > 0).unwrap_or(d);
                        match c.get(i) {
                            Some('H') | Some('f') => {
                                if params.is_empty() {
                                    let t = screen.text();
                                    if !t.trim().is_empty() {
                                        home_snapshot = Some(t);
                                    }
                                }
                                screen.r = n(0, 1).saturating_sub(1).min(MAX_ROWS);
                                screen.c = n(1, 1).saturating_sub(1).min(WIDTH);
                            }
                            Some('A') => screen.r = screen.r.saturating_sub(n(0, 1)),
                            Some('B') => screen.r = screen.r.saturating_add(n(0, 1)).min(MAX_ROWS),
                            Some('C') => screen.c = screen.c.saturating_add(n(0, 1)).min(WIDTH),
                            Some('D') => screen.c = screen.c.saturating_sub(n(0, 1)),
                            Some('G') => screen.c = n(0, 1).saturating_sub(1).min(WIDTH),
                            Some('d') => screen.r = n(0, 1).saturating_sub(1).min(MAX_ROWS),
                            Some('K') => {
                                if let Some(row) = screen.rows.get_mut(screen.r) {
                                    match nums[0] {
                                        0 => row.truncate(screen.c),
                                        1 => (0..screen.c.min(row.len())).for_each(|k| row[k] = ' '),
                                        _ => row.clear(),
                                    }
                                }
                            }
                            Some('X') => {
                                if let Some(row) = screen.rows.get_mut(screen.r) {
                                    for k in screen.c..screen.c.saturating_add(n(0, 1)).min(row.len()) {
                                        row[k] = ' ';
                                    }
                                }
                            }
                            Some('J') => match nums[0] {
                                2 | 3 => {
                                    let t = screen.text();
                                    if !t.trim().is_empty() {
                                        history.push(t);
                                    }
                                    screen.rows.clear();
                                }
                                0 => {
                                    let (r, col) = (screen.r, screen.c);
                                    if let Some(row) = screen.rows.get_mut(r) {
                                        row.truncate(col);
                                    }
                                    screen.rows.truncate(r + 1);
                                }
                                _ => {}
                            },
                            _ => {}
                        }
                        i += 1;
                    }
                    Some(']') => {
                        i += 1;
                        while i < c.len() && c[i] != '\u{7}' && !(c[i] == '\u{1b}' && c.get(i + 1) == Some(&'\\')) {
                            i += 1;
                        }
                        i += if c.get(i) == Some(&'\u{7}') { 1 } else { 2 };
                    }
                    Some('(' | ')') => i += 2,
                    Some(_) => i += 1,
                    None => {}
                }
            }
            '\r' => {
                screen.c = 0;
                i += 1;
            }
            '\n' => {
                screen.r += 1;
                i += 1;
            }
            '\u{7}' | '\u{8}' | '\0' => i += 1,
            '\t' => {
                screen.c = ((screen.c / 8) + 1) * 8;
                i += 1;
            }
            ch => {
                if let Some(snap) = home_snapshot.take() {
                    if screen.text().trim().is_empty() && history.last() != Some(&snap) {
                        history.push(snap);
                    }
                }
                screen.put(ch);
                i += 1;
            }
        }
    }
    let last = screen.text();
    if !last.trim().is_empty() {
        history.push(last);
    }
    history.join("\n--- screen cleared ---\n")
}

/// Shared stop flag helper for callers that run jobs on worker threads.
pub type CancelFlag = Arc<AtomicBool>;
pub fn new_cancel() -> CancelFlag {
    Arc::new(AtomicBool::new(false))
}
#[allow(dead_code)]
pub type Shared<T> = Arc<Mutex<T>>;

#[cfg(test)]
mod tests {
    use super::*;

    fn ps() -> std::path::PathBuf {
        std::path::PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into())).join(r"System32\WindowsPowerShell\v1.0\powershell.exe")
    }
    fn base_env() -> Vec<(String, String)> {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        vec![("SystemRoot".into(), root.clone()), ("PATH".into(), format!(r"{root}\System32")), ("TEMP".into(), std::env::temp_dir().to_string_lossy().into())]
    }
    fn run_ps(script: &str, stdin: Option<&str>, limits: Limits) -> Outcome {
        let args = vec!["-NoProfile".to_string(), "-NonInteractive".into(), "-Command".into(), script.to_string()];
        let env = base_env();
        let cwd = std::env::temp_dir();
        let exe = ps();
        let spec = Spec { exe: &exe, args: &args, cwd: &cwd, env: &env, stdin: stdin.map(|s| s.as_bytes().to_vec()), limits };
        run(&spec, &AtomicBool::new(false)).unwrap()
    }
    fn fast() -> Limits {
        Limits { wall: Duration::from_secs(20), ..Limits::student() }
    }

    #[test]
    fn strip_vt_models_the_screen() {
        assert_eq!(strip_vt(b"\x1b[?25lhello\r\nworld\x1b[K\r\n"), "hello\nworld");
        // overwrite in place and a cursor move
        assert_eq!(strip_vt(b"abcdef\x1b[1;3HXY"), "abXYef");
        // erased lines after a home are kept as the previous screen
        assert_eq!(strip_vt(b"one\r\ntwo\r\n\x1b[H\x1b[K\r\n\x1b[K\r\n\x1b[Hthree"), "one\ntwo\n--- screen cleared ---\nthree");
        // an overwrite of one line on a busy screen is not a clear
        assert_eq!(strip_vt(b"one\r\ntwo\r\n\x1b[H\x1b[Kuno"), "uno\ntwo");
        // OSC title and bell are dropped, 2J keeps history
        assert_eq!(strip_vt(b"\x1b]0;title\x07\x07first\x1b[2J\x1b[Hsecond"), "first\n--- screen cleared ---\nsecond");
    }

    #[test]
    fn a_pseudo_console_run_still_obeys_the_timeout_and_the_job() {
        let args = vec!["-NoProfile".to_string(), "-Command".into(), "Start-Sleep -Seconds 60".to_string()];
        let env = base_env();
        let cwd = std::env::temp_dir();
        let exe = ps();
        let spec = Spec { exe: &exe, args: &args, cwd: &cwd, env: &env, stdin: None, limits: Limits { wall: Duration::from_secs(2), ..Limits::student() } };
        let started = Instant::now();
        let o = run_pty(&spec, &AtomicBool::new(false)).unwrap();
        assert!(matches!(o.end, End::TimedOut), "{:?}", o.end);
        assert!(started.elapsed() < Duration::from_secs(20));
    }

    #[test]
    fn quoting_matches_windows_rules() {
        assert_eq!(quote_arg("simple"), "simple");
        assert_eq!(quote_arg("has space"), "\"has space\"");
        assert_eq!(quote_arg(""), "\"\"");
        assert_eq!(quote_arg("say \"hi\""), "\"say \\\"hi\\\"\"");
        assert_eq!(quote_arg("C:\\dir with space\\"), "\"C:\\dir with space\\\\\"");
        assert_eq!(quote_arg("a\\b"), "a\\b");
    }

    #[test]
    fn captures_output_exit_code_and_stdin() {
        let o = run_ps("$l = [Console]::In.ReadLine(); Write-Output \"got:$l\"; [Console]::Error.WriteLine('err-line'); exit 7", Some("hello\n"), fast());
        assert_eq!(o.end, End::Exited(7));
        assert!(String::from_utf8_lossy(&o.stdout).contains("got:hello"), "{:?}", String::from_utf8_lossy(&o.stdout));
        assert!(String::from_utf8_lossy(&o.stderr).contains("err-line"));
        assert!(!o.truncated);
    }

    #[test]
    fn unicode_args_cwd_and_output_survive() {
        let o = run_ps("[Console]::OutputEncoding = [Text.Encoding]::UTF8; Write-Output 'héllo ✓'", None, fast());
        assert_eq!(o.end, End::Exited(0));
        assert!(String::from_utf8_lossy(&o.stdout).contains("héllo ✓"));
    }

    #[test]
    fn infinite_loop_is_killed_by_the_wall_clock() {
        let t = Instant::now();
        let o = run_ps("while ($true) { }", None, Limits { wall: Duration::from_millis(1500), ..Limits::student() });
        assert_eq!(o.end, End::TimedOut);
        assert!(t.elapsed() < Duration::from_secs(10), "took {:?}", t.elapsed());
    }

    #[test]
    fn output_flood_is_capped_and_stopped() {
        let o = run_ps("while ($true) { Write-Output ('x' * 1000) }", None, Limits { max_output_bytes: 100_000, ..fast() });
        assert_eq!(o.end, End::OutputLimit);
        assert!(o.truncated);
        assert!(o.stdout.len() <= 100_000, "{}", o.stdout.len());
    }

    #[test]
    fn cancellation_stops_the_run() {
        let cancel = AtomicBool::new(false);
        let args = vec!["-NoProfile".to_string(), "-Command".into(), "Start-Sleep -Seconds 30".into()];
        let (env, cwd, exe) = (base_env(), std::env::temp_dir(), ps());
        let spec = Spec { exe: &exe, args: &args, cwd: &cwd, env: &env, stdin: None, limits: Limits { wall: Duration::from_secs(60), ..Limits::student() } };
        std::thread::scope(|s| {
            s.spawn(|| { std::thread::sleep(Duration::from_millis(700)); cancel.store(true, Ordering::SeqCst); });
            let t = Instant::now();
            let o = run(&spec, &cancel).unwrap();
            assert_eq!(o.end, End::Cancelled);
            assert!(t.elapsed() < Duration::from_secs(10));
        });
    }

    #[test]
    fn child_processes_die_with_the_job_and_grandchildren_count_is_capped() {
        // The script starts a detached grandchild that would outlive its parent; the job must kill it too.
        let marker = std::env::temp_dir().join(format!("mj-grandchild-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&marker);
        let script = format!(
            "Start-Process -FilePath '{}' -ArgumentList '-NoProfile','-Command','Start-Sleep -Seconds 3; Set-Content -Path ''{}'' -Value alive' -WindowStyle Hidden; Start-Sleep -Milliseconds 800; exit 0",
            ps().display(), marker.display()
        );
        let o = run_ps(&script, None, fast());
        assert!(matches!(o.end, End::Exited(_)), "{:?}", o.end);
        std::thread::sleep(Duration::from_secs(5));
        assert!(!marker.exists(), "the grandchild survived the job kill and wrote its marker");
        let _ = std::fs::remove_file(&marker);
    }

    #[test]
    fn process_count_is_limited() {
        // With an active-process cap of 2, launching more children must fail rather than fan out.
        let script = "$n = 0; 1..6 | ForEach-Object { try { Start-Process -FilePath cmd.exe -ArgumentList '/c','ping -n 4 127.0.0.1 >nul' -WindowStyle Hidden -ErrorAction Stop; $n++ } catch { } }; Write-Output \"started:$n\"";
        let o = run_ps(script, None, Limits { max_active_processes: 2, ..fast() });
        let out = String::from_utf8_lossy(&o.stdout).to_string();
        let n: u32 = out.trim().rsplit(':').next().unwrap_or("99").trim().parse().unwrap_or(99);
        assert!(n < 6, "all children started despite the cap: {out}");
    }

    #[test]
    fn memory_cap_stops_a_hungry_program() {
        let script = "try { $a = New-Object byte[] 300MB; for ($i = 0; $i -lt $a.Length; $i += 4096) { $a[$i] = 1 }; Write-Output 'allocated' } catch { Write-Output ('blocked: ' + $_.Exception.Message) }";
        // Control: the same script succeeds under a generous cap, so the next assertion really is the cap at work.
        let free = run_ps(script, None, Limits { job_memory_bytes: 2 * 1024 * 1024 * 1024, ..fast() });
        assert!(String::from_utf8_lossy(&free.stdout).contains("allocated"), "control run failed: {:?} {:?}", String::from_utf8_lossy(&free.stdout), free.end);
        let capped = run_ps(script, None, Limits { job_memory_bytes: 200 * 1024 * 1024, ..fast() });
        assert!(!String::from_utf8_lossy(&capped.stdout).contains("allocated"), "the job memory cap did not stop the allocation: {:?}", capped.end);
    }

    #[test]
    fn environment_is_exactly_what_we_pass() {
        let o = run_ps("Write-Output ('USERPROFILE=' + [bool]$env:USERPROFILE); Write-Output ('CUSTOM=' + $env:CUSTOM)", None, fast());
        let out = String::from_utf8_lossy(&o.stdout).to_string();
        assert!(out.contains("USERPROFILE=False"), "{out}");
        assert!(out.contains("CUSTOM="), "{out}");
    }

    #[test]
    fn a_missing_program_is_an_error_not_a_hang() {
        let (env, cwd) = (base_env(), std::env::temp_dir());
        let exe = std::path::PathBuf::from(r"C:\definitely\not\here.exe");
        let spec = Spec { exe: &exe, args: &[], cwd: &cwd, env: &env, stdin: None, limits: Limits::student() };
        assert!(run(&spec, &AtomicBool::new(false)).is_err());
    }
}
