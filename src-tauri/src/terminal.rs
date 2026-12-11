//! The trusted terminal: PowerShell in a pseudo-console, opened only by an explicit click.
//! It is NOT sandboxed and is not the assessment runner: it runs with the owner's own permissions, in the current
//! workspace folder. Keystrokes and output are streamed to the terminal widget and never stored or logged.
//! The shell is placed in a Job Object (kill-on-close) so closing the window or quitting cannot leave it running.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Mutex;

pub struct Session {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
    #[cfg(windows)]
    job: Option<JobGuard>,
}

#[cfg(windows)]
struct JobGuard(windows_sys::Win32::Foundation::HANDLE);
#[cfg(windows)]
unsafe impl Send for JobGuard {}
#[cfg(windows)]
impl Drop for JobGuard {
    fn drop(&mut self) {
        // KILL_ON_JOB_CLOSE ends the shell and everything it started.
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

#[cfg(windows)]
fn job_for(pid: u32) -> Option<JobGuard> {
    use windows_sys::Win32::Foundation::{CloseHandle, FALSE};
    use windows_sys::Win32::System::JobObjects::*;
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return None;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
        let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, FALSE, pid);
        if ok == 0 || process.is_null() || AssignProcessToJobObject(job, process) == 0 {
            if !process.is_null() {
                CloseHandle(process);
            }
            CloseHandle(job);
            return None;
        }
        CloseHandle(process);
        Some(JobGuard(job))
    }
}

/// Split bytes into the longest valid UTF-8 prefix and the incomplete tail (kept for the next read).
pub fn utf8_split(buf: &[u8]) -> (String, Vec<u8>) {
    match std::str::from_utf8(buf) {
        Ok(s) => (s.to_string(), Vec::new()),
        Err(e) => {
            let (good, rest) = buf.split_at(e.valid_up_to());
            match e.error_len() {
                // an incomplete sequence at the end: wait for more bytes
                None => (String::from_utf8_lossy(good).to_string(), rest.to_vec()),
                // an invalid byte in the middle: replace it and continue
                Some(n) => {
                    let (mut head, tail) = utf8_split(&rest[n..]);
                    head.insert_str(0, &format!("{}\u{FFFD}", String::from_utf8_lossy(good)));
                    (head, tail)
                }
            }
        }
    }
}

/// Start `program` in a pseudo-console. `on_data` receives decoded output; `on_exit` is called once when the output ends.
pub fn spawn(program: &str, args: &[&str], cwd: &Path, rows: u16, cols: u16, on_data: impl Fn(String) + Send + 'static, on_exit: impl FnOnce() + Send + 'static) -> Result<Session, String> {
    let pair = native_pty_system().openpty(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new(program);
    cmd.args(args);
    cmd.cwd(cwd);
    // The shell is the owner's own; keep the .NET CLI quiet and private like every other child of this app.
    cmd.env("DOTNET_CLI_TELEMETRY_OPTOUT", "1");
    cmd.env("DOTNET_NOLOGO", "1");
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut carry: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    carry.extend_from_slice(&buf[..n]);
                    let (text, rest) = utf8_split(&carry);
                    carry = rest;
                    if !text.is_empty() {
                        on_data(text);
                    }
                }
            }
        }
        on_exit();
    });
    // The shell is put in the kill-on-close job right after it starts. If that fails, the shell is not kept: the promise
    // that closing the window ends everything it started must hold.
    #[cfg(windows)]
    let job = child.process_id().and_then(job_for);
    #[cfg(windows)]
    if job.is_none() {
        let _ = child.kill();
        return Err("The terminal could not be contained in a job, so it was not started.".into());
    }
    Ok(Session { writer, master: pair.master, child, #[cfg(windows)] job })
}

impl Session {
    pub fn write(&mut self, data: &str) -> Result<(), String> {
        self.writer.write_all(data.as_bytes()).and_then(|_| self.writer.flush()).map_err(|e| e.to_string())
    }
    pub fn resize(&self, rows: u16, cols: u16) -> Result<(), String> {
        self.master.resize(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string())
    }
    pub fn kill(&mut self) {
        let _ = self.child.kill();
        #[cfg(windows)]
        {
            self.job = None; // closing the job ends any process the shell started
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.kill();
    }
}

/// At most one terminal at a time.
#[derive(Default)]
pub struct Terminals {
    pub current: Mutex<Option<Session>>,
}

// ---------- Tauri commands ----------

use crate::{toolchain, AppState};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, serde::Serialize)]
struct TermData {
    session: String,
    data: String,
}

#[derive(Clone, serde::Serialize)]
struct TermExit {
    session: String,
}

/// Open the trusted terminal in a task workspace (or the workspaces root). Called only from the Terminal window's Start button.
#[tauri::command]
pub fn terminal_open(app: AppHandle, session: String, campaign_id: Option<String>, task_id: Option<String>, rows: u16, cols: u16) -> Result<String, String> {
    if session.is_empty() || session.len() > 64 || !session.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("invalid terminal session id".into());
    }
    let state = app.state::<AppState>();
    let paths = toolchain::Paths { data_root: state.data_root.clone() };
    let cwd = match (&campaign_id, &task_id) {
        (Some(c), Some(t)) => toolchain::workspace_dir(&paths, c, t)?,
        _ => paths.workspaces(),
    };
    std::fs::create_dir_all(&cwd).map_err(|e| e.to_string())?;
    let (a, b) = (app.clone(), app.clone());
    let (sa, sb) = (session.clone(), session);
    let session = spawn(
        "powershell.exe",
        &["-NoLogo"],
        &cwd,
        rows,
        cols,
        // Events carry the session id so a replaced shell's late output or exit can never reach the new terminal widget.
        move |d| { let _ = a.emit("terminal-data", TermData { session: sa.clone(), data: d }); },
        move || { let _ = b.emit("terminal-exit", TermExit { session: sb }); },
    )?;
    *state.terminals.current.lock().map_err(|_| "terminal lock poisoned".to_string())? = Some(session); // replacing a session ends the old one
    Ok(cwd.to_string_lossy().to_string())
}

#[tauri::command]
pub fn terminal_write(app: AppHandle, data: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut g = state.terminals.current.lock().map_err(|_| "terminal lock poisoned".to_string())?;
    g.as_mut().ok_or("the terminal is not running")?.write(&data)
}

#[tauri::command]
pub fn terminal_resize(app: AppHandle, rows: u16, cols: u16) -> Result<(), String> {
    let state = app.state::<AppState>();
    let g = state.terminals.current.lock().map_err(|_| "terminal lock poisoned".to_string())?;
    g.as_ref().ok_or("the terminal is not running")?.resize(rows, cols)
}

#[tauri::command]
pub fn terminal_close(app: AppHandle) {
    if let Ok(mut g) = app.state::<AppState>().terminals.current.lock() {
        *g = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{mpsc, Arc};
    use std::time::{Duration, Instant};

    #[test]
    fn utf8_chunks_never_split_characters() {
        let bytes = "héllo ✓ done".as_bytes();
        for cut in 1..bytes.len() {
            let (a, rest) = utf8_split(&bytes[..cut]);
            let mut next = rest;
            next.extend_from_slice(&bytes[cut..]);
            let (b, tail) = utf8_split(&next);
            assert!(tail.is_empty());
            assert_eq!(format!("{a}{b}"), "héllo ✓ done", "cut at {cut}");
        }
        let (s, tail) = utf8_split(&[b'a', 0xFF, b'b']);
        assert_eq!((s.as_str(), tail.len()), ("a\u{FFFD}b", 0));
    }

    #[test]
    fn a_real_shell_runs_in_a_pseudo_console_and_input_reaches_it() {
        let (tx, rx) = mpsc::channel::<String>();
        let (done_tx, _done_rx) = mpsc::channel::<()>();
        let tx = Arc::new(Mutex::new(tx));
        let dir = std::env::temp_dir();
        let mut s = spawn("powershell.exe", &["-NoLogo", "-NoProfile"], &dir, 24, 80, move |d| { let _ = tx.lock().unwrap().send(d); }, move || { let _ = done_tx.send(()); }).expect("spawn");
        s.write("Write-Output ('pty-' + (6*7))\r\nexit\r\n").unwrap();
        s.resize(30, 100).unwrap();
        let mut all = String::new();
        let mut answered = false;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(30) {
            if let Ok(d) = rx.recv_timeout(Duration::from_millis(200)) {
                all.push_str(&d);
            }
            // The pseudo-console asks the terminal for the cursor position and waits; a real terminal widget (xterm.js) answers.
            if !answered && all.contains("\u{1b}[6n") {
                s.write("\u{1b}[1;1R").unwrap();
                answered = true;
            }
            if all.contains("pty-42") {
                break;
            }
        }
        assert!(all.contains("pty-42"), "output was: {all:?}");
        drop(s);
    }

    #[test]
    fn dropping_the_session_ends_the_shell_and_what_it_started() {
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let dir = std::env::temp_dir();
        let s = spawn("powershell.exe", &["-NoLogo", "-NoProfile", "-Command", "Start-Sleep -Seconds 120"], &dir, 24, 80, |_| {}, move || { let _ = done_tx.send(()); }).expect("spawn");
        std::thread::sleep(Duration::from_millis(800));
        drop(s);
        assert!(done_rx.recv_timeout(Duration::from_secs(15)).is_ok(), "the output stream must end once the shell is killed");
    }
}
