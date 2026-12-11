//! The "My Journey" desktop shortcut. The desktop folder is asked from Windows (`SHGetKnownFolderPath`), because here it is
//! redirected into OneDrive and `%USERPROFILE%\Desktop` would be wrong. The installer creates the shortcut; this module only
//! checks it and, when the owner clicks "repair", puts it back. The shortcut itself is written by Windows' own shell object
//! (WScript.Shell) from a fixed script: paths travel in environment variables and are never spliced into script text.

use serde::Serialize;
use std::path::{Path, PathBuf};

pub const LINK_NAME: &str = "My Journey.lnk";

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The desktop folder Windows reports (shown so the owner can see where the shortcut lives).
    pub desktop: Option<String>,
    pub exists: bool,
    /// The shortcut exists and points at this installed app.
    pub points_here: bool,
    pub target: Option<String>,
}

#[cfg(windows)]
pub fn desktop_dir() -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::{FOLDERID_Desktop, SHGetKnownFolderPath};
    unsafe {
        let mut raw: windows_sys::core::PWSTR = std::ptr::null_mut();
        let hr = SHGetKnownFolderPath(&FOLDERID_Desktop, 0, std::ptr::null_mut(), &mut raw);
        if hr < 0 || raw.is_null() {
            if !raw.is_null() {
                CoTaskMemFree(raw as *const _);
            }
            return None;
        }
        let mut len = 0usize;
        while *raw.add(len) != 0 {
            len += 1;
        }
        let s = std::ffi::OsString::from_wide(std::slice::from_raw_parts(raw, len));
        CoTaskMemFree(raw as *const _);
        Some(PathBuf::from(s))
    }
}
#[cfg(not(windows))]
pub fn desktop_dir() -> Option<PathBuf> {
    None
}

fn powershell(script: &str, env: &[(&str, &Path)]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let sys = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let exe = PathBuf::from(sys).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut cmd = std::process::Command::new(exe);
    // Windows PowerShell writes redirected output in the OEM code page unless told otherwise; paths may hold non-ASCII letters.
    let script = format!("[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; {script}");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script.as_str()]).creation_flags(0x0800_0000);
    for (k, v) in env {
        cmd.env(k, v);
    }
    let out = cmd.output().map_err(|e| format!("could not run the Windows shell helper: {e}"))?;
    if !out.status.success() {
        return Err(format!("the shortcut helper failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Create or replace a shortcut at `lnk` that starts `target`, with its icon and working folder.
pub fn create_at(lnk: &Path, target: &Path) -> Result<(), String> {
    if !target.is_file() {
        return Err("the app's own file was not found, so no shortcut was made".into());
    }
    let dir = target.parent().ok_or("the app has no folder")?;
    let script = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:MJ_LNK); $s.TargetPath=$env:MJ_TARGET; $s.WorkingDirectory=$env:MJ_DIR; $s.IconLocation=$env:MJ_TARGET + ',0'; $s.Description='My Journey'; $s.Save()";
    powershell(script, &[("MJ_LNK", lnk), ("MJ_TARGET", target), ("MJ_DIR", dir)])?;
    if !lnk.is_file() {
        return Err("Windows did not create the shortcut".into());
    }
    Ok(())
}

/// What an existing shortcut points at.
pub fn read_target(lnk: &Path) -> Result<String, String> {
    powershell("(New-Object -ComObject WScript.Shell).CreateShortcut($env:MJ_LNK).TargetPath", &[("MJ_LNK", lnk)])
}

fn same_file(a: &str, b: &Path) -> bool {
    let norm = |p: &Path| std::fs::canonicalize(p).map(|c| c.to_string_lossy().trim_start_matches(r"\\?\").to_ascii_lowercase()).unwrap_or_else(|_| p.to_string_lossy().to_ascii_lowercase());
    !a.is_empty() && norm(Path::new(a)) == norm(b)
}

pub fn status_in(desktop: Option<&Path>, exe: &Path) -> Status {
    let Some(d) = desktop else { return Status { desktop: None, exists: false, points_here: false, target: None } };
    let lnk = d.join(LINK_NAME);
    let exists = lnk.is_file();
    let target = if exists { read_target(&lnk).ok().filter(|t| !t.is_empty()) } else { None };
    let points_here = target.as_deref().is_some_and(|t| same_file(t, exe));
    Status { desktop: Some(d.to_string_lossy().to_string()), exists, points_here, target }
}

pub fn status() -> Status {
    let exe = std::env::current_exe().unwrap_or_default();
    status_in(desktop_dir().as_deref(), &exe)
}

/// Put the shortcut back on the desktop. Only the one file named "My Journey.lnk" is ever written there.
pub fn repair() -> Result<Status, String> {
    let desktop = desktop_dir().ok_or("Windows did not report a desktop folder")?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    create_at(&desktop.join(LINK_NAME), &exe)?;
    Ok(status_in(Some(&desktop), &exe))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_reports_a_real_desktop_folder() {
        let d = desktop_dir().expect("desktop folder");
        assert!(d.is_dir(), "{}", d.display());
    }

    #[test]
    fn a_shortcut_is_created_read_back_and_replaced_in_a_scratch_folder() {
        let dir = std::env::temp_dir().join(format!("mj-lnk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let sub = dir.join("Ünïcode folder");
        std::fs::create_dir_all(&sub).unwrap();
        let exe = std::env::current_exe().unwrap();
        let lnk = sub.join(LINK_NAME);
        create_at(&lnk, &exe).unwrap();
        let st = status_in(Some(&sub), &exe);
        assert!(st.exists && st.points_here, "{st:?}");
        // pointing somewhere else is reported, and creating again repairs it
        let other = dir.join("other.exe");
        std::fs::copy(&exe, &other).unwrap();
        create_at(&lnk, &other).unwrap();
        assert!(!status_in(Some(&sub), &exe).points_here);
        create_at(&lnk, &exe).unwrap();
        assert!(status_in(Some(&sub), &exe).points_here);
        assert!(!status_in(Some(&dir), &exe).exists);
        assert!(create_at(&sub.join("x.lnk"), &dir.join("missing.exe")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
