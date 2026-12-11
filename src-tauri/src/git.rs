//! Local git for task workspaces: init, status, diff and commit. Nothing here talks to a network: there is no
//! remote, fetch or push command. A commit needs an explicit confirmation from the UI. Repositories get a local,
//! generic identity so no personal details are written, and hooks are disabled.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_OUTPUT: usize = 200_000;
const TIMEOUT: Duration = Duration::from_secs(30);

pub fn find_git() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for k in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(k).map(PathBuf::from) {
            candidates.push(base.join("Git/cmd/git.exe"));
            candidates.push(base.join("Programs/Git/cmd/git.exe"));
        }
    }
    if let Some(p) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(p);
    }
    // fall back to PATH entries (never the workspace or current directory)
    std::env::var_os("PATH")?.to_string_lossy().split(';').map(|d| PathBuf::from(d).join("git.exe")).find(|p| p.is_file())
}

/// Read a pipe to the end, keeping at most `cap` bytes (and a marker if more arrived) so git never sees a broken pipe.
fn drain(r: &mut impl std::io::Read, cap: usize) -> Vec<u8> {
    let mut kept = Vec::new();
    let mut buf = [0u8; 16 * 1024];
    let mut dropped = false;
    loop {
        match r.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = cap.saturating_sub(kept.len());
                kept.extend_from_slice(&buf[..n.min(room)]);
                dropped |= n > room;
            }
        }
    }
    if dropped {
        kept.extend_from_slice(b"\n[output truncated]\n");
    }
    kept
}

fn run_git(ws: &Path, args: &[&str], hooks_dir: &Path) -> Result<(i32, String), String> {
    let git = find_git().ok_or("Git was not found on this computer.")?;
    let mut cmd = Command::new(git);
    cmd.current_dir(ws)
        .arg("-c").arg(format!("core.hooksPath={}", hooks_dir.display()))
        .args(["-c", "core.fsmonitor=false", "-c", "core.autocrlf=false", "-c", "core.quotepath=false", "-c", "core.safecrlf=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_ATTR_NOSYSTEM", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let started = Instant::now();
    // drain output on threads so a large diff cannot block the child
    let mut out = child.stdout.take().ok_or("no stdout")?;
    let mut err = child.stderr.take().ok_or("no stderr")?;
    let t_out = std::thread::spawn(move || drain(&mut out, MAX_OUTPUT));
    let t_err = std::thread::spawn(move || drain(&mut err, 20_000));
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(s) => break s,
            None if started.elapsed() > TIMEOUT => { let _ = child.kill(); return Err("git took too long and was stopped".into()); }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    let o = String::from_utf8_lossy(&t_out.join().unwrap_or_default()).to_string();
    let e = String::from_utf8_lossy(&t_err.join().unwrap_or_default()).to_string();
    Ok((status.code().unwrap_or(-1), if status.success() { o } else { format!("{o}{e}") }))
}

fn ok(ws: &Path, hooks: &Path, args: &[&str]) -> Result<String, String> {
    let (code, text) = run_git(ws, args, hooks)?;
    if code == 0 { Ok(text) } else { Err(text.trim().to_string()) }
}

fn has_git_entry(ws: &Path) -> bool {
    std::fs::symlink_metadata(ws.join(".git")).is_ok()
}

const CORE_KEYS: &[&str] = &["repositoryformatversion", "filemode", "bare", "logallrefupdates", "symlinks", "ignorecase", "precomposeunicode", "longpaths"];

/// Learner programs run in this folder and could write anything into `.git`. Git can execute commands named in a
/// repository's config (clean/smudge filters, diff drivers, aliases, fsmonitor, includes), so before every git call the
/// repository must be a plain folder whose config holds only the harmless keys that `git init` and this module write.
pub fn validate_repo(ws: &Path) -> Result<(), String> {
    let bad = |why: &str| Err(format!("Git was not used because the project's .git folder looks unsafe ({why}). Delete the .git folder to start over."));
    let dot = ws.join(".git");
    let md = std::fs::symlink_metadata(&dot).map_err(|e| e.to_string())?;
    if !md.is_dir() || md.file_type().is_symlink() {
        return bad("it is not a normal folder");
    }
    for f in ["commondir", "gitdir"] {
        if dot.join(f).exists() {
            return bad(&format!("it contains {f}"));
        }
    }
    let cfg = dot.join("config");
    let cmd = std::fs::symlink_metadata(&cfg).map_err(|_| "the repository has no config file".to_string())?;
    if !cmd.is_file() || cmd.len() > 16 * 1024 {
        return bad("its config is not a small regular file");
    }
    let text = std::fs::read_to_string(&cfg).map_err(|_| "the repository config is not readable text".to_string())?;
    let mut section = String::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.ends_with('\\') {
            return bad("its config uses line continuation");
        }
        if let Some(rest) = line.strip_prefix('[') {
            let name = rest.split(']').next().unwrap_or("").trim().to_ascii_lowercase();
            if name != "core" && name != "user" {
                return bad(&format!("config section [{name}] is not allowed"));
            }
            section = name;
            // anything after the header on the same line is not expected
            if !rest.split(']').nth(1).unwrap_or("").trim().is_empty() {
                return bad("unexpected text after a section header");
            }
            continue;
        }
        let key = line.split('=').next().unwrap_or("").trim().to_ascii_lowercase();
        let allowed = match section.as_str() {
            "core" => CORE_KEYS.contains(&key.as_str()),
            "user" => key == "name" || key == "email",
            _ => false,
        };
        if !allowed {
            return bad(&format!("config key {section}.{key} is not allowed"));
        }
    }
    Ok(())
}

fn is_repo(ws: &Path) -> Result<bool, String> {
    if !has_git_entry(ws) {
        return Ok(false);
    }
    validate_repo(ws)?;
    Ok(true)
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// `modified`, `added`, `deleted`, `renamed` or `untracked`
    pub kind: String,
    pub path: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub available: bool,
    pub initialized: bool,
    pub branch: Option<String>,
    pub has_commits: bool,
    pub changes: Vec<Change>,
}

pub fn parse_porcelain_z(text: &str) -> Vec<Change> {
    let mut out = Vec::new();
    let mut parts = text.split('\0').filter(|p| !p.is_empty());
    while let Some(p) = parts.next() {
        if p.len() < 4 { continue; }
        let (xy, path) = (&p[..2], p[3..].to_string());
        let kind = if xy == "??" { "untracked" } else if xy.contains('R') { "renamed" } else if xy.contains('D') { "deleted" } else if xy.contains('A') { "added" } else { "modified" };
        if xy.contains('R') || xy.contains('C') { parts.next(); } // the original name follows
        out.push(Change { kind: kind.into(), path });
    }
    out
}

pub fn status(ws: &Path, hooks: &Path) -> Result<Status, String> {
    if find_git().is_none() {
        return Ok(Status { available: false, initialized: false, branch: None, has_commits: false, changes: vec![] });
    }
    if !is_repo(ws)? {
        return Ok(Status { available: true, initialized: false, branch: None, has_commits: false, changes: vec![] });
    }
    let has_commits = run_git(ws, &["rev-parse", "--verify", "-q", "HEAD"], hooks)?.0 == 0;
    let branch = ok(ws, hooks, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().map(|b| b.trim().to_string()).filter(|b| !b.is_empty());
    let changes = parse_porcelain_z(&ok(ws, hooks, &["status", "--porcelain=v1", "-z", "-uall"])?);
    Ok(Status { available: true, initialized: true, branch, has_commits, changes })
}

pub fn init(ws: &Path, hooks: &Path) -> Result<(), String> {
    if is_repo(ws)? { return Ok(()); }
    ok(ws, hooks, &["init", "-b", "main"])?;
    // A generic local identity: no personal name or e-mail is ever written into a study repository.
    ok(ws, hooks, &["config", "--local", "user.name", "My Journey learner"])?;
    ok(ws, hooks, &["config", "--local", "user.email", "learner@localhost.invalid"])?;
    Ok(())
}

pub fn diff(ws: &Path, hooks: &Path, path: Option<&str>) -> Result<String, String> {
    if !is_repo(ws)? { return Err("This project is not tracked by git yet.".into()); }
    if let Some(p) = path { crate::security::validate_relative(p)?; }
    let has_head = run_git(ws, &["rev-parse", "--verify", "-q", "HEAD"], hooks)?.0 == 0;
    let mut args: Vec<&str> = vec!["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
    if has_head { args.push("HEAD"); }
    args.push("--");
    if let Some(p) = path { args.push(p); }
    let text = ok(ws, hooks, &args)?;
    Ok(if text.trim().is_empty() { "No changes to tracked files. New (untracked) files are listed in the change list and are included when you commit.".into() } else { text })
}

pub fn commit(ws: &Path, hooks: &Path, message: &str, confirmed: bool) -> Result<String, String> {
    if !confirmed { return Err("Confirm the commit first.".into()); }
    let msg = message.trim();
    if msg.is_empty() || msg.chars().count() > 200 || msg.contains('\0') { return Err("Write a short commit message (up to 200 characters).".into()); }
    if !is_repo(ws)? { return Err("This project is not tracked by git yet.".into()); }
    ok(ws, hooks, &["add", "-A"])?;
    if parse_porcelain_z(&ok(ws, hooks, &["status", "--porcelain=v1", "-z"])?).is_empty() { return Err("There is nothing to commit.".into()); }
    ok(ws, hooks, &["commit", "--no-verify", "--no-gpg-sign", "-m", msg])?;
    Ok(ok(ws, hooks, &["log", "-1", "--format=%h %s"])?.trim().to_string())
}

// ---------- Tauri commands ----------

use crate::{toolchain, AppState};
use tauri::{AppHandle, Manager};

fn resolve(app: &AppHandle, campaign: &str, task: &str) -> Result<(PathBuf, PathBuf), String> {
    let paths = toolchain::Paths { data_root: app.state::<AppState>().data_root.clone() };
    let ws = toolchain::workspace_dir(&paths, campaign, task)?;
    if !ws.is_dir() { return Err("Open the task in Code Studio first.".into()); }
    let hooks = paths.cache().join("no-git-hooks");
    std::fs::create_dir_all(&hooks).map_err(|e| e.to_string())?;
    Ok((ws, hooks))
}

#[tauri::command]
pub async fn git_status(app: AppHandle, campaign_id: String, task_id: String) -> Result<Status, String> {
    let (ws, hooks) = resolve(&app, &campaign_id, &task_id)?;
    tauri::async_runtime::spawn_blocking(move || status(&ws, &hooks)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_init(app: AppHandle, campaign_id: String, task_id: String) -> Result<(), String> {
    let (ws, hooks) = resolve(&app, &campaign_id, &task_id)?;
    tauri::async_runtime::spawn_blocking(move || init(&ws, &hooks)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_diff(app: AppHandle, campaign_id: String, task_id: String, path: Option<String>) -> Result<String, String> {
    let (ws, hooks) = resolve(&app, &campaign_id, &task_id)?;
    tauri::async_runtime::spawn_blocking(move || diff(&ws, &hooks, path.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_commit(app: AppHandle, campaign_id: String, task_id: String, message: String, confirmed: bool) -> Result<String, String> {
    let (ws, hooks) = resolve(&app, &campaign_id, &task_id)?;
    tauri::async_runtime::spawn_blocking(move || commit(&ws, &hooks, &message, confirmed)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("mj-git-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let ws = root.join("ws");
        let hooks = root.join("hooks");
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::create_dir_all(&hooks).unwrap();
        (ws, hooks)
    }

    #[test]
    fn porcelain_parsing_handles_spaces_renames_and_kinds() {
        let c = parse_porcelain_z(" M Program.cs\0?? new file.cs\0A  Added.cs\0 D Gone.cs\0R  New.cs\0Old.cs\0");
        let k: Vec<(&str, &str)> = c.iter().map(|x| (x.kind.as_str(), x.path.as_str())).collect();
        assert_eq!(k, vec![("modified", "Program.cs"), ("untracked", "new file.cs"), ("added", "Added.cs"), ("deleted", "Gone.cs"), ("renamed", "New.cs")]);
    }

    #[test]
    fn init_status_diff_commit_round_trip_without_personal_identity() {
        if find_git().is_none() { eprintln!("git not installed: skipped"); return; }
        let (ws, hooks) = tmp("flow");
        std::fs::write(ws.join("Program.cs"), "// one\n").unwrap();
        assert!(!status(&ws, &hooks).unwrap().initialized);
        assert!(diff(&ws, &hooks, None).is_err());
        init(&ws, &hooks).unwrap();
        init(&ws, &hooks).unwrap(); // idempotent
        let s = status(&ws, &hooks).unwrap();
        assert!(s.initialized && !s.has_commits && s.branch.as_deref() == Some("main"));
        assert_eq!(s.changes, vec![Change { kind: "untracked".into(), path: "Program.cs".into() }]);
        assert!(commit(&ws, &hooks, "first", false).is_err(), "needs confirmation");
        assert!(commit(&ws, &hooks, "   ", true).is_err());
        let line = commit(&ws, &hooks, "First commit", true).unwrap();
        assert!(line.ends_with("First commit"), "{line}");
        assert!(status(&ws, &hooks).unwrap().changes.is_empty());
        assert!(commit(&ws, &hooks, "again", true).unwrap_err().contains("nothing to commit"));
        std::fs::write(ws.join("Program.cs"), "// two\n").unwrap();
        let d = diff(&ws, &hooks, Some("Program.cs")).unwrap();
        assert!(d.contains("-// one") && d.contains("+// two"), "{d}");
        assert!(diff(&ws, &hooks, Some("../x")).is_err());
        assert!(diff(&ws, &hooks, Some("C:/x")).is_err());
        assert_eq!(status(&ws, &hooks).unwrap().changes[0].kind, "modified");
        let author = ok(&ws, &hooks, &["log", "-1", "--format=%an <%ae>"]).unwrap();
        assert_eq!(author.trim(), "My Journey learner <learner@localhost.invalid>");
        let _ = std::fs::remove_dir_all(ws.parent().unwrap());
    }

    #[test]
    fn a_hostile_repository_config_is_refused_before_git_runs() {
        if find_git().is_none() { return; }
        let (ws, hooks) = tmp("hostile");
        init(&ws, &hooks).unwrap();
        validate_repo(&ws).unwrap();
        let marker = ws.join("filter-ran.txt");
        let cfg = ws.join(".git/config");
        let good = std::fs::read_to_string(&cfg).unwrap();
        for evil in [
            format!("[filter \"x\"]\n\tclean = cmd /c echo pwned > \"{}\"\n", marker.display()),
            "[core]\n\tfsmonitor = calc.exe\n".to_string(),
            "[alias]\n\tst = !calc\n".to_string(),
            "[include]\n\tpath = ../evil\n".to_string(),
            "[core]\n\tpager = calc.exe\n".to_string(),
            "[diff \"d\"]\n\ttextconv = calc.exe\n".to_string(),
            "[core]\n\tfilemode = a \\\n[x]\n".to_string(),
        ] {
            std::fs::write(&cfg, format!("{good}{evil}")).unwrap();
            std::fs::write(ws.join(".gitattributes"), "* filter=x diff=d\n").unwrap();
            std::fs::write(ws.join("a.txt"), "x").unwrap();
            assert!(status(&ws, &hooks).is_err(), "status must refuse: {evil}");
            assert!(commit(&ws, &hooks, "m", true).is_err(), "commit must refuse: {evil}");
            assert!(diff(&ws, &hooks, None).is_err());
            assert!(!marker.exists(), "the filter must never run");
        }
        std::fs::write(&cfg, &good).unwrap();
        assert!(status(&ws, &hooks).is_ok(), "the legitimate config is accepted again");
        // a .git that is a file (gitdir redirect) is refused as well
        let (ws2, hooks2) = tmp("gitfile");
        std::fs::write(ws2.join(".git"), "gitdir: C:/elsewhere\n").unwrap();
        assert!(status(&ws2, &hooks2).is_err());
        let _ = std::fs::remove_dir_all(ws.parent().unwrap());
        let _ = std::fs::remove_dir_all(ws2.parent().unwrap());
    }

    #[test]
    fn large_output_is_truncated_not_turned_into_an_error() {
        let big = vec![b'a'; 500_000];
        let out = drain(&mut std::io::Cursor::new(big), 1000);
        assert!(out.len() < 1100 && String::from_utf8_lossy(&out).ends_with("[output truncated]\n"));
        assert_eq!(drain(&mut std::io::Cursor::new(b"small".to_vec()), 1000), b"small");
        if find_git().is_none() { return; }
        let (ws, hooks) = tmp("big");
        init(&ws, &hooks).unwrap();
        std::fs::write(ws.join("a.txt"), "one\n").unwrap();
        commit(&ws, &hooks, "base", true).unwrap();
        std::fs::write(ws.join("a.txt"), "two\n".repeat(120_000)).unwrap();
        let d = diff(&ws, &hooks, None).unwrap();
        assert!(d.contains("[output truncated]"), "a huge diff is shown truncated, not as an error");
        let _ = std::fs::remove_dir_all(ws.parent().unwrap());
    }

    #[test]
    fn hooks_in_the_repository_never_run() {
        if find_git().is_none() { return; }
        let (ws, hooks) = tmp("hooks");
        init(&ws, &hooks).unwrap();
        std::fs::create_dir_all(ws.join(".git/hooks")).unwrap();
        std::fs::write(ws.join(".git/hooks/pre-commit"), "#!/bin/sh\ntouch hook-ran.txt\nexit 1\n").unwrap();
        std::fs::write(ws.join("a.txt"), "x").unwrap();
        commit(&ws, &hooks, "with a hostile hook present", true).unwrap();
        assert!(!ws.join("hook-ran.txt").exists());
        let _ = std::fs::remove_dir_all(ws.parent().unwrap());
    }
}
