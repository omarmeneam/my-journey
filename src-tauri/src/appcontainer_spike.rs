//! M8 SPIKE (test-only, not shipped): can a student program run inside a Windows AppContainer so that file and network
//! isolation is real and provable on this machine? Nothing here is used by the runner. The test creates a throwaway
//! AppContainer profile, grants it one run folder, starts a probe inside it and records what the probe could and could not do.
//! The claim made in docs/THREAT_MODEL.md is exactly what these tests show, no more.
#![cfg(test)]

use std::ffi::{c_void, OsStr};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::Authorization::*;
use windows_sys::Win32::Security::Isolation::*;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::System::Threading::*;

const PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES: usize = 0x0002_0009;
const ALREADY_EXISTS: i32 = 0x800700B7u32 as i32;

fn wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

/// A throwaway AppContainer profile (no capabilities: no network, no user folders).
struct Container {
    sid: *mut c_void,
    name: String,
}

impl Container {
    fn create(name: &str) -> Result<Self, String> {
        let mut sid: *mut c_void = null_mut();
        let hr = unsafe { CreateAppContainerProfile(wide(name).as_ptr(), wide("My Journey spike").as_ptr(), wide("Test-only profile").as_ptr(), null(), 0, &mut sid) };
        if hr == ALREADY_EXISTS {
            let hr2 = unsafe { DeriveAppContainerSidFromAppContainerName(wide(name).as_ptr(), &mut sid) };
            if hr2 != 0 { return Err(format!("derive sid failed: {hr2:#x}")); }
        } else if hr != 0 {
            return Err(format!("CreateAppContainerProfile failed: {hr:#x}"));
        }
        Ok(Self { sid, name: name.to_string() })
    }
}

impl Drop for Container {
    fn drop(&mut self) {
        unsafe {
            DeleteAppContainerProfile(wide(&self.name).as_ptr());
            if !self.sid.is_null() { FreeSid(self.sid); }
        }
    }
}

/// Give the container full access to one folder (and what is created in it); nothing else is granted.
fn grant(path: &Path, sid: *mut c_void) -> Result<(), String> {
    unsafe {
        let p = wide(&path.to_string_lossy());
        let mut old: *mut ACL = null_mut();
        let mut sd: *mut c_void = null_mut();
        let rc = GetNamedSecurityInfoW(p.as_ptr(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, null_mut(), null_mut(), &mut old, null_mut(), &mut sd);
        if rc != 0 { return Err(format!("GetNamedSecurityInfoW {rc}")); }
        let mut ea: EXPLICIT_ACCESS_W = std::mem::zeroed();
        ea.grfAccessPermissions = 0x001F_01FF; // FILE_ALL_ACCESS
        ea.grfAccessMode = GRANT_ACCESS;
        ea.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
        ea.Trustee = TRUSTEE_W { pMultipleTrustee: null_mut(), MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE, TrusteeForm: TRUSTEE_IS_SID, TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP, ptstrName: sid as *mut u16 };
        let mut new_acl: *mut ACL = null_mut();
        let rc = SetEntriesInAclW(1, &ea, old, &mut new_acl);
        if rc != 0 { LocalFree(sd); return Err(format!("SetEntriesInAclW {rc}")); }
        let rc = SetNamedSecurityInfoW(p.as_ptr() as *mut u16, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, null_mut(), null_mut(), new_acl, null_mut());
        LocalFree(new_acl as *mut c_void);
        LocalFree(sd);
        if rc != 0 { return Err(format!("SetNamedSecurityInfoW {rc}")); }
    }
    Ok(())
}

/// Start `command_line` inside the container with a bare environment and wait for it (killing it after `secs`).
fn run_in(container: &Container, command_line: &str, cwd: &Path, env: &[(&str, String)], secs: u32) -> Result<u32, String> {
    unsafe {
        let mut caps = SECURITY_CAPABILITIES { AppContainerSid: container.sid, Capabilities: null_mut(), CapabilityCount: 0, Reserved: 0 };
        let mut size = 0usize;
        InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut size);
        let mut buf = vec![0u8; size];
        let list = buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if InitializeProcThreadAttributeList(list, 1, 0, &mut size) == 0 { return Err(format!("InitializeProcThreadAttributeList {}", GetLastError())); }
        if UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &mut caps as *mut _ as *const c_void, std::mem::size_of::<SECURITY_CAPABILITIES>(), null_mut(), null()) == 0 {
            return Err(format!("UpdateProcThreadAttribute {}", GetLastError()));
        }
        let mut si: STARTUPINFOEXW = std::mem::zeroed();
        si.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        si.lpAttributeList = list;
        let mut block: Vec<u16> = Vec::new();
        let mut sorted: Vec<&(&str, String)> = env.iter().collect();
        sorted.sort_by_key(|(k, _)| k.to_ascii_uppercase());
        for (k, v) in sorted { block.extend(OsStr::new(&format!("{k}={v}")).encode_wide()); block.push(0); }
        block.push(0);
        let mut cmd = wide(command_line);
        let cwd_w = wide(&cwd.to_string_lossy());
        let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
        let envp = if std::env::var("AC_SPIKE_NOENV").is_ok() { null() } else { block.as_ptr() as *const c_void };
        let ok = CreateProcessW(null(), cmd.as_mut_ptr(), null(), null(), 0, EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW, envp, cwd_w.as_ptr(), &si.StartupInfo, &mut pi);
        if ok == 0 { let e = GetLastError(); DeleteProcThreadAttributeList(list); return Err(format!("CreateProcessW failed ({e})")); }
        let wait = WaitForSingleObject(pi.hProcess, secs * 1000);
        if wait != WAIT_OBJECT_0 { TerminateProcess(pi.hProcess, 1); }
        let mut code = 0u32;
        GetExitCodeProcess(pi.hProcess, &mut code);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        DeleteProcThreadAttributeList(list);
        Ok(if wait != WAIT_OBJECT_0 { 9999 } else { code })
    }
}

fn scratch(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("mj-ac-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// What a probe found. Each line of the probe's output is `NAME=ok` or `NAME=denied`.
fn parse(out: &str) -> std::collections::BTreeMap<String, String> {
    out.lines().filter_map(|l| l.trim().split_once('=')).map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

fn system_dir() -> String { std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into()) }

fn probe_env(run: &Path) -> Vec<(&'static str, String)> {
    vec![
        ("SystemRoot", system_dir()), ("windir", system_dir()),
        ("PATH", format!("{0}\\System32;{0}", system_dir())),
        ("TEMP", run.to_string_lossy().into()), ("TMP", run.to_string_lossy().into()), ("LOCALAPPDATA", run.to_string_lossy().into()), ("APPDATA", run.to_string_lossy().into()), ("USERPROFILE", run.to_string_lossy().into()),
        ("COMSPEC", format!("{}\\System32\\cmd.exe", system_dir())),
    ]
}

#[test]
fn a_cmd_probe_inside_an_appcontainer_is_confined_to_its_run_folder() {
    let container = Container::create(&format!("myjourney.spike.cmd.{}", std::process::id())).expect("profile");
    let run = scratch("run");
    let outside = scratch("outside"); // a normal folder of the owner: the container was NOT granted access to it
    std::fs::write(outside.join("secret.txt"), "the owner's private file").unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        use std::io::{Read, Write};
        for s in listener.incoming().flatten() {
            let mut s = s;
            let mut b = [0u8; 512];
            let _ = s.read(&mut b);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        }
    });
    grant(&run, container.sid).expect("grant run folder");

    let script = format!(
        "@echo off\r\n\
         echo hi> \"{run}\\ok.txt\" 2>nul && (echo RUNDIR_WRITE=ok) || (echo RUNDIR_WRITE=denied)\r\n\
         echo hi> \"{out}\\w.txt\" 2>nul && (echo OUTSIDE_WRITE=ok) || (echo OUTSIDE_WRITE=denied)\r\n\
         type \"{out}\\secret.txt\" >nul 2>nul && (echo OUTSIDE_READ=ok) || (echo OUTSIDE_READ=denied)\r\n\
         \"{sys}\\System32\\curl.exe\" -s --max-time 4 -o nul http://127.0.0.1:{port}/ >nul 2>nul && (echo LOOPBACK=ok) || (echo LOOPBACK=denied)\r\n",
        run = run.display(), out = outside.display(), sys = system_dir(), port = port);
    let bat = run.join("probe.cmd");
    std::fs::write(&bat, script).unwrap();

    // control: the same script with the owner's own permissions shows what "not isolated" looks like
    let control = std::process::Command::new("cmd.exe").args(["/c", &bat.to_string_lossy()]).output().unwrap();
    let control = parse(&String::from_utf8_lossy(&control.stdout));
    let _ = std::fs::remove_file(run.join("ok.txt"));
    let _ = std::fs::remove_file(outside.join("w.txt"));

    let out_file = run.join("out.txt");
    let cmdline = format!("\"{0}\\System32\\cmd.exe\" /c \"\"{1}\" > \"{2}\" 2>&1\"", system_dir(), bat.display(), out_file.display());
    let code = run_in(&container, &cmdline, &run, &probe_env(&run), 30).expect("launch in the container");
    let text = std::fs::read_to_string(&out_file).unwrap_or_default();
    let inside = parse(&text);
    println!("control (owner permissions): {control:?}\ncontained (exit {code}): {inside:?}\nraw: {text}");

    assert_eq!(control.get("OUTSIDE_WRITE").map(String::as_str), Some("ok"), "control: the owner can write outside");
    assert_eq!(control.get("OUTSIDE_READ").map(String::as_str), Some("ok"), "control: the owner can read the file");
    assert_eq!(control.get("LOOPBACK").map(String::as_str), Some("ok"), "control: the owner can reach the local listener");
    assert_eq!(inside.get("RUNDIR_WRITE").map(String::as_str), Some("ok"), "the container can write in its own run folder");
    assert_eq!(inside.get("OUTSIDE_WRITE").map(String::as_str), Some("denied"), "the container cannot write elsewhere");
    assert_eq!(inside.get("OUTSIDE_READ").map(String::as_str), Some("denied"), "the container cannot read the owner's other files");
    assert_eq!(inside.get("LOOPBACK").map(String::as_str), Some("denied"), "the container cannot reach the network (not even loopback)");
    let _ = std::fs::remove_dir_all(&run);
    let _ = std::fs::remove_dir_all(&outside);
}

#[test]
fn a_real_dotnet_program_runs_inside_an_appcontainer_and_is_confined() {
    use crate::toolchain::{build, child_env, ensure_workspace, find_dotnet, write_file, Paths};
    use std::sync::atomic::AtomicBool;
    let Some(dotnet) = find_dotnet() else { eprintln!("dotnet not installed: skipped"); return };
    let paths = Paths { data_root: scratch("dn") };
    let ws = ensure_workspace(&paths, "camp", "probe", "net10.0", "10.0").unwrap();
    let outside = scratch("dn-outside");
    std::fs::write(outside.join("secret.txt"), "the owner's private file").unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        use std::io::{Read, Write};
        for mut s in listener.incoming().flatten() {
            let mut b = [0u8; 512];
            let _ = s.read(&mut b);
            let _ = s.write_all(b"ok");
        }
    });
    let program = "using System.Net.Sockets;\n\
        string outside = args[0]; int port = int.Parse(args[1]);\n\
        void P(string n, Action a) { try { a(); Console.WriteLine($\"{n}=ok\"); } catch (Exception) { Console.WriteLine($\"{n}=denied\"); } }\n\
        P(\"RUNDIR_WRITE\", () => File.WriteAllText(\"ok.txt\", \"x\"));\n\
        P(\"OUTSIDE_WRITE\", () => File.WriteAllText(Path.Combine(outside, \"w.txt\"), \"x\"));\n\
        P(\"OUTSIDE_READ\", () => File.ReadAllText(Path.Combine(outside, \"secret.txt\")));\n\
        P(\"LOOPBACK\", () => { using var c = new TcpClient(); c.Connect(\"127.0.0.1\", port); });\n\
        P(\"DOCUMENTS_LIST\", () => Directory.GetFiles(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)));\n\
        P(\"SYSTEM_READ\", () => File.ReadAllText(@\"C:\\Windows\\win.ini\"));\n";
    write_file(&ws, "Program.cs", program).unwrap();
    let b = build(&paths, &ws, &AtomicBool::new(false)).unwrap();
    assert!(b.success, "build failed: {}", b.output);
    let dll = ws.join(b.dll.as_deref().unwrap());

    let container = Container::create(&format!("myjourney.spike.dn.{}", std::process::id())).expect("profile");
    grant(&ws, container.sid).expect("grant the workspace");
    grant(&paths.cache(), container.sid).expect("grant the cache (dotnet home)");
    let tmp = ws.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let env_owned = child_env(&paths, &dotnet, &tmp);
    let env: Vec<(&str, String)> = env_owned.iter().map(|(k, v)| (k.as_str(), v.clone())).collect();

    // control: the same program with the owner's permissions
    let c = std::process::Command::new(&dotnet).arg(&dll).arg(&outside).arg(port.to_string()).current_dir(&ws).output().unwrap();
    let control = parse(&String::from_utf8_lossy(&c.stdout));
    let _ = std::fs::remove_file(ws.join("ok.txt"));
    let _ = std::fs::remove_file(outside.join("w.txt"));

    let out_file = ws.join("ac-out.txt");
    let cmdline = format!("\"{sys}\\System32\\cmd.exe\" /c \"\"{dn}\" \"{dll}\" \"{outside}\" {port} > \"{out}\" 2>&1\"", sys = system_dir(), dn = dotnet.display(), dll = dll.display(), outside = outside.display(), out = out_file.display());
    let code = run_in(&container, &cmdline, &ws, &env, 60).expect("launch dotnet in the container");
    let text = std::fs::read_to_string(&out_file).unwrap_or_default();
    let inside = parse(&text);
    println!("control: {control:?}\ncontained (exit {code}): {inside:?}\nraw: {text}");
    assert_eq!(control.get("OUTSIDE_WRITE").map(String::as_str), Some("ok"));
    assert_eq!(control.get("LOOPBACK").map(String::as_str), Some("ok"));
    assert_eq!(inside.get("RUNDIR_WRITE").map(String::as_str), Some("ok"), "the program can write in its own folder: {text}");
    assert_eq!(inside.get("OUTSIDE_WRITE").map(String::as_str), Some("denied"));
    assert_eq!(inside.get("OUTSIDE_READ").map(String::as_str), Some("denied"));
    assert_eq!(inside.get("LOOPBACK").map(String::as_str), Some("denied"));
    assert_eq!(inside.get("DOCUMENTS_LIST").map(String::as_str), Some("denied"), "the owner's Documents folder is not readable");
    let _ = std::fs::remove_dir_all(&paths.data_root);
    let _ = std::fs::remove_dir_all(&outside);
}
