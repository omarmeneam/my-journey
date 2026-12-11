//! .NET toolchain integration: workspaces, controlled builds, diagnostics and bounded runs.
//! Student code only runs from an explicit action; builds and runs both go through `winproc` (Job Object, limits, no shell).

use crate::security;
use crate::winproc::{self, End, Limits, Spec};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

pub const TEMPLATE_CSPROJ: &str = include_str!("../../templates/csharp-console/Program.csproj");
pub const TEMPLATE_PROGRAM: &str = include_str!("../../templates/csharp-console/Program.cs");
pub const TEMPLATE_GITIGNORE: &str = include_str!("../../templates/csharp-console/.gitignore");

#[derive(Clone, Debug)]
pub struct Paths {
    /// `<data root>`: holds workspaces/, runs/, cache/.
    pub data_root: PathBuf,
}

impl Paths {
    pub fn workspaces(&self) -> PathBuf {
        self.data_root.join("workspaces")
    }
    pub fn cache(&self) -> PathBuf {
        self.data_root.join("cache")
    }
    pub fn runs(&self) -> PathBuf {
        self.data_root.join("runs")
    }
}

/// Find dotnet.exe in the standard install locations (never from a project folder).
pub fn find_dotnet() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for var in ["ProgramFiles", "ProgramW6432"] {
        if let Ok(p) = std::env::var(var) {
            candidates.push(PathBuf::from(p).join("dotnet").join("dotnet.exe"));
        }
    }
    if let Ok(p) = std::env::var("DOTNET_ROOT") {
        candidates.push(PathBuf::from(p).join("dotnet.exe"));
    }
    if let Ok(p) = std::env::var("LOCALAPPDATA") {
        candidates.push(PathBuf::from(p).join("Microsoft").join("dotnet").join("dotnet.exe"));
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// The exact environment for toolchain children: no user profile, no inherited secrets, telemetry off, caches under the data root.
pub fn child_env(paths: &Paths, dotnet: &Path, tmp: &Path) -> Vec<(String, String)> {
    let sys = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let home = paths.cache().join("dotnet-home");
    let dotnet_dir = dotnet.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let s = |p: &Path| p.to_string_lossy().to_string();
    let machine = |k: &str, d: &str| (k.to_string(), std::env::var(k).unwrap_or_else(|_| d.to_string()));
    let mut env = vec![
        machine("ProgramData", r"C:\ProgramData"),
        machine("ProgramFiles", r"C:\Program Files"),
        machine("ProgramFiles(x86)", r"C:\Program Files (x86)"),
        machine("ProgramW6432", r"C:\Program Files"),
        machine("CommonProgramFiles", r"C:\Program Files\Common Files"),
        machine("ALLUSERSPROFILE", r"C:\ProgramData"),
        machine("SystemDrive", "C:"),
        machine("ComSpec", r"C:\Windows\System32\cmd.exe"),
        machine("PATHEXT", ".COM;.EXE;.BAT;.CMD"),
        machine("PROCESSOR_ARCHITECTURE", "AMD64"),
        machine("NUMBER_OF_PROCESSORS", "4"),
        machine("OS", "Windows_NT"),
        ("SystemRoot".into(), sys.clone()),
        ("windir".into(), sys.clone()),
        ("PATH".into(), format!(r"{dotnet_dir};{sys}\System32")),
        ("TEMP".into(), s(tmp)),
        ("TMP".into(), s(tmp)),
        ("USERPROFILE".into(), s(&home)),
        ("HOME".into(), s(&home)),
        ("APPDATA".into(), s(&home.join("AppData").join("Roaming"))),
        ("LOCALAPPDATA".into(), s(&home.join("AppData").join("Local"))),
        ("DOTNET_CLI_HOME".into(), s(&home)),
        ("DOTNET_ROOT".into(), dotnet_dir),
        ("NUGET_PACKAGES".into(), s(&paths.cache().join("nuget"))),
        ("DOTNET_CLI_TELEMETRY_OPTOUT".into(), "1".into()),
        ("DOTNET_NOLOGO".into(), "1".into()),
        ("DOTNET_SKIP_FIRST_TIME_EXPERIENCE".into(), "1".into()),
        ("DOTNET_GENERATE_ASPNET_CERTIFICATE".into(), "false".into()),
        ("DOTNET_MULTILEVEL_LOOKUP".into(), "0".into()),
        ("MSBUILDDISABLENODEREUSE".into(), "1".into()),
        ("DOTNET_CLI_UI_LANGUAGE".into(), "en".into()),
        ("DOTNET_ENVIRONMENT".into(), "Production".into()),
        // One culture for every run: "1.5" parses and prints the same on every machine, so grading never depends on regional settings.
        ("DOTNET_SYSTEM_GLOBALIZATION_INVARIANT".into(), "1".into()),
    ];
    // Per-user folders point at the cache, so the owner's own NuGet/dotnet configuration is never read.
    for d in [home.join("AppData").join("Roaming"), home.join("AppData").join("Local"), paths.cache().join("nuget")] {
        let _ = std::fs::create_dir_all(d);
    }
    env.shrink_to_fit();
    env
}

// ---------- workspaces ----------

pub fn workspace_dir(paths: &Paths, campaign: &str, task: &str) -> Result<PathBuf, String> {
    security::validate_segment(campaign)?;
    security::validate_segment(task)?;
    Ok(paths.workspaces().join(campaign).join(task))
}

/// Create the task workspace from the template if it doesn't exist yet. Existing files are never overwritten.
pub fn ensure_workspace(paths: &Paths, campaign: &str, task: &str, tfm: &str, lang: &str) -> Result<PathBuf, String> {
    let dir = workspace_dir(paths, campaign, task)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let csproj = TEMPLATE_CSPROJ.replace("{{TFM}}", tfm).replace("{{LANGVERSION}}", lang);
    security::validate_csproj(&csproj)?;
    for (name, body) in [("Program.csproj", csproj.as_str()), ("Program.cs", TEMPLATE_PROGRAM), ("NuGet.config", security::NUGET_CONFIG), (".gitignore", TEMPLATE_GITIGNORE)] {
        let p = dir.join(name);
        if !p.exists() {
            std::fs::write(&p, body).map_err(|e| e.to_string())?;
        }
    }
    Ok(dir)
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
}

const HIDDEN_DIRS: &[&str] = &["bin", "obj", ".git", ".vs", ".run"];

/// Files the editor may show: everything except build output and VCS folders. Never follows links.
pub fn list_files(ws: &Path) -> Result<Vec<FileEntry>, String> {
    let mut out = Vec::new();
    fn walk(base: &Path, dir: &Path, out: &mut Vec<FileEntry>, depth: usize) -> Result<(), String> {
        if depth > 8 || out.len() > 2000 {
            return Ok(());
        }
        let mut entries: Vec<_> = std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().to_string();
            let path = e.path();
            let meta = std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if meta.file_type().is_symlink() || is_reparse(&meta) {
                continue;
            }
            let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            if meta.is_dir() {
                if HIDDEN_DIRS.contains(&name.to_ascii_lowercase().as_str()) {
                    continue;
                }
                out.push(FileEntry { path: rel, is_dir: true, size: 0 });
                walk(base, &path, out, depth + 1)?;
            } else {
                out.push(FileEntry { path: rel, is_dir: false, size: meta.len() });
            }
        }
        Ok(())
    }
    walk(ws, ws, &mut out, 0)?;
    Ok(out)
}

#[cfg(windows)]
fn is_reparse(m: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    m.file_attributes() & 0x400 != 0
}
#[cfg(not(windows))]
fn is_reparse(_: &std::fs::Metadata) -> bool {
    false
}

const MAX_FILE_BYTES: u64 = 1024 * 1024;
const EDITABLE: &[&str] = &["cs", "csproj", "txt", "md", "json", "config", "gitignore", "editorconfig", "xml"];

fn editable(rel: &str) -> bool {
    let name = rel.rsplit(['/', '\\']).next().unwrap_or(rel).to_ascii_lowercase();
    if name == ".gitignore" || name == ".editorconfig" {
        return true;
    }
    name.rsplit_once('.').is_some_and(|(_, ext)| EDITABLE.contains(&ext))
}

pub fn read_file(ws: &Path, rel: &str) -> Result<String, String> {
    let p = security::resolve_within(ws, rel)?;
    let meta = std::fs::metadata(&p).map_err(|_| "file not found".to_string())?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return Err("file is missing, not a file, or larger than 1 MB".into());
    }
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    String::from_utf8(bytes).map_err(|_| "file is not UTF-8 text".to_string())
}

pub fn write_file(ws: &Path, rel: &str, text: &str) -> Result<(), String> {
    if !editable(rel) {
        return Err("this kind of file cannot be edited here".into());
    }
    if text.len() as u64 > MAX_FILE_BYTES {
        return Err("file would be larger than 1 MB".into());
    }
    if rel.to_ascii_lowercase().ends_with(".csproj") {
        security::validate_csproj(text)?;
    }
    let p = security::resolve_within(ws, rel)?;
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        // re-check after creating folders: the parent chain must still be inside the workspace and link-free
        security::resolve_within(ws, rel)?;
    }
    std::fs::write(p, text).map_err(|e| e.to_string())
}

// ---------- diagnostics ----------

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub severity: String, // error | warning
    pub code: String,
    pub message: String,
    pub file: Option<String>,
    pub line: Option<u32>,
    pub column: Option<u32>,
}

/// Parse MSBuild/Roslyn output: `path(line,col): error CS1002: message [project]` and `error MSB1234: message`.
pub fn parse_diagnostics(output: &str, ws: &Path) -> Vec<Diagnostic> {
    let ws_prefix = ws.to_string_lossy().to_ascii_lowercase().replace('/', "\\");
    let mut seen = std::collections::BTreeSet::new();
    let mut out = Vec::new();
    for raw in output.lines() {
        let line = raw.trim();
        let Some((sev_pos, sev)) = [": error ", ": warning "].iter().find_map(|m| line.find(m).map(|i| (i, *m))) else { continue };
        let head = &line[..sev_pos];
        let rest = &line[sev_pos + sev.len()..];
        let Some((code, msg)) = rest.split_once(':') else { continue };
        let code = code.trim().to_string();
        if code.contains(' ') {
            continue;
        }
        let code = if code.is_empty() { "BUILD".to_string() } else { code };
        let mut msg = msg.trim().to_string();
        if let Some(i) = msg.rfind(" [") {
            if msg.ends_with(".csproj]") || msg.ends_with(".sln]") {
                msg.truncate(i);
            }
        }
        let (mut file, mut ln, mut col) = (None, None, None);
        if let Some(open) = head.rfind('(') {
            if head.ends_with(')') {
                let pos = &head[open + 1..head.len() - 1];
                let mut it = pos.split(',');
                ln = it.next().and_then(|v| v.trim().parse().ok());
                col = it.next().and_then(|v| v.trim().split('-').next().and_then(|x| x.parse().ok()));
                file = Some(head[..open].to_string());
            }
        } else if !head.is_empty() && !head.contains(' ') || head.contains('\\') || head.contains('/') {
            file = Some(head.to_string());
        }
        let file = file.map(|f| {
            let norm = f.replace('/', "\\");
            let lower = norm.to_ascii_lowercase();
            if lower.starts_with(&ws_prefix) {
                norm[ws_prefix.len()..].trim_start_matches('\\').replace('\\', "/")
            } else {
                norm.rsplit('\\').next().unwrap_or(&norm).to_string()
            }
        });
        let d = Diagnostic { severity: if sev.contains("error") { "error".into() } else { "warning".into() }, code, message: msg, file, line: ln, column: col };
        if seen.insert((d.severity.clone(), d.code.clone(), d.message.clone(), d.file.clone(), d.line, d.column)) {
            out.push(d);
        }
    }
    out
}

// ---------- build and run ----------

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BuildResult {
    pub success: bool,
    pub diagnostics: Vec<Diagnostic>,
    pub output: String,
    pub timed_out: bool,
    pub elapsed_ms: u64,
    pub dll: Option<String>,
}

fn lossy(b: &[u8]) -> String {
    String::from_utf8_lossy(b).to_string()
}

pub fn build(paths: &Paths, ws: &Path, cancel: &AtomicBool) -> Result<BuildResult, String> {
    let dotnet = find_dotnet().ok_or("The .NET SDK was not found. Install the .NET SDK, then try again.")?;
    // The project must be a plain SDK console project and nothing above it may inject build logic.
    let csproj = ws.join("Program.csproj");
    let xml = std::fs::read_to_string(&csproj).map_err(|_| "Program.csproj is missing".to_string())?;
    security::validate_csproj(&xml)?;
    security::check_ancestors(ws)?;
    let nuget = std::fs::read_to_string(ws.join("NuGet.config")).unwrap_or_default();
    if !nuget.contains("<clear") {
        return Err("NuGet.config must clear all package sources (offline builds only)".into());
    }
    for rel in [".git", "bin", "obj"] {
        let _ = rel; // build output folders are created by MSBuild; links in them are caught by resolve_within when read back
    }
    let tmp = paths.cache().join("tmp");
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(paths.cache().join("dotnet-home")).map_err(|e| e.to_string())?;
    // A failed build must never leave an older program runnable: grading would then judge code that is no longer in the editor.
    if let Some(t) = read_tfm(&xml) {
        let _ = std::fs::remove_file(ws.join("bin").join("Debug").join(&t).join("Program.dll"));
    }
    let env = child_env(paths, &dotnet, &tmp);
    let args: Vec<String> = ["build", "Program.csproj", "-c", "Debug", "--nologo", "-v:m", "-nodeReuse:false", "--disable-build-servers", "-clp:NoSummary"].iter().map(|s| s.to_string()).collect();
    let spec = Spec { exe: &dotnet, args: &args, cwd: ws, env: &env, stdin: None, limits: Limits::build() };
    let out = winproc::run(&spec, cancel)?;
    let text = format!("{}{}", lossy(&out.stdout), lossy(&out.stderr));
    let diagnostics = parse_diagnostics(&text, ws);
    let exited_ok = matches!(out.end, End::Exited(0));
    let has_error = diagnostics.iter().any(|d| d.severity == "error");
    let tfm = read_tfm(&xml);
    let dll = tfm.map(|t| format!("bin/Debug/{t}/Program.dll")).filter(|rel| ws.join(rel).is_file());
    Ok(BuildResult {
        success: exited_ok && !has_error && dll.is_some(),
        diagnostics,
        output: truncate_chars(&text, 20_000),
        timed_out: out.end == End::TimedOut,
        elapsed_ms: out.elapsed.as_millis() as u64,
        dll,
    })
}

fn read_tfm(xml: &str) -> Option<String> {
    let doc = roxmltree::Document::parse(xml).ok()?;
    doc.descendants().find(|n| n.has_tag_name("TargetFramework")).and_then(|n| n.text()).map(|t| t.trim().to_string())
}

fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max).collect();
        t.push_str("\n… output truncated");
        t
    }
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum RunStatus {
    Exited,
    TimedOut,
    OutputLimit,
    Cancelled,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    pub status: RunStatus,
    pub exit_code: Option<i64>,
    pub stdout: String,
    pub stderr: String,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

/// Run the built program with the given stdin in a disposable working folder under `runs/`.
pub fn run_built(paths: &Paths, ws: &Path, dll_rel: &str, stdin: &str, limits: Limits, cancel: &AtomicBool) -> Result<RunResult, String> {
    run_built_mode(paths, ws, dll_rel, stdin, limits, cancel, false)
}

/// `console = true` runs inside a pseudo-console (for `Console.Clear`, `ReadKey`, cursor APIs): the output then also
/// contains the console's echo of the typed input, and stderr is merged into it.
pub fn run_built_mode(paths: &Paths, ws: &Path, dll_rel: &str, stdin: &str, limits: Limits, cancel: &AtomicBool, console: bool) -> Result<RunResult, String> {
    let dotnet = find_dotnet().ok_or("The .NET runtime was not found.")?;
    let dll = security::resolve_within(ws, dll_rel)?;
    if !dll.is_file() {
        return Err("the program has not been built yet".into());
    }
    let run_dir = paths.runs().join(format!("{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    std::fs::create_dir_all(&run_dir).map_err(|e| e.to_string())?;
    let env = child_env(paths, &dotnet, &run_dir);
    let args = vec!["exec".to_string(), dll.to_string_lossy().to_string()];
    let spec = Spec { exe: &dotnet, args: &args, cwd: &run_dir, env: &env, stdin: Some(stdin.as_bytes().to_vec()), limits };
    let res = if console { winproc::run_pty(&spec, cancel) } else { winproc::run(&spec, cancel) };
    let _ = std::fs::remove_dir_all(&run_dir);
    let out = res?;
    let (status, exit_code) = match out.end {
        End::Exited(c) => (RunStatus::Exited, Some(c as i32 as i64)),
        End::TimedOut => (RunStatus::TimedOut, None),
        End::OutputLimit => (RunStatus::OutputLimit, None),
        End::Cancelled => (RunStatus::Cancelled, None),
    };
    let stdout = if console { winproc::strip_vt(&out.stdout) } else { lossy(&out.stdout) };
    Ok(RunResult { status, exit_code, stdout, stderr: lossy(&out.stderr), truncated: out.truncated, elapsed_ms: out.elapsed.as_millis() as u64 })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> Paths {
        let p = std::env::temp_dir().join(format!("mj-tool-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        Paths { data_root: p }
    }
    fn dotnet_present() -> bool {
        find_dotnet().is_some()
    }
    fn no_cancel() -> AtomicBool {
        AtomicBool::new(false)
    }

    #[test]
    fn workspace_is_created_once_and_never_overwritten() {
        let paths = tmp("ws");
        let ws = ensure_workspace(&paths, "camp", "task-1", "net10.0", "10.0").unwrap();
        assert!(ws.join("Program.csproj").is_file() && ws.join("NuGet.config").is_file());
        std::fs::write(ws.join("Program.cs"), "// mine").unwrap();
        ensure_workspace(&paths, "camp", "task-1", "net10.0", "10.0").unwrap();
        assert_eq!(std::fs::read_to_string(ws.join("Program.cs")).unwrap(), "// mine");
        assert!(ensure_workspace(&paths, "../x", "t", "net10.0", "10.0").is_err());
        assert!(ensure_workspace(&paths, "camp", "T T", "net10.0", "10.0").is_err());
        let _ = std::fs::remove_dir_all(&paths.data_root);
    }

    #[test]
    fn file_access_is_confined_and_filtered() {
        let paths = tmp("files");
        let ws = ensure_workspace(&paths, "camp", "t", "net10.0", "10.0").unwrap();
        write_file(&ws, "Models/User.cs", "class User {}").unwrap();
        assert_eq!(read_file(&ws, "Models/User.cs").unwrap(), "class User {}");
        assert!(write_file(&ws, "../evil.cs", "x").is_err());
        assert!(write_file(&ws, "C:/evil.cs", "x").is_err());
        assert!(write_file(&ws, "payload.exe", "x").is_err(), "executables are not editable");
        assert!(write_file(&ws, "Program.csproj", "<Project Sdk=\"Microsoft.NET.Sdk\"><Import Project=\"x\"/></Project>").is_err(), "dangerous csproj edits are refused");
        assert!(write_file(&ws, "Program.csproj", &TEMPLATE_CSPROJ.replace("{{TFM}}", "net10.0").replace("{{LANGVERSION}}", "10.0")).is_ok());
        std::fs::create_dir_all(ws.join("bin/Debug")).unwrap();
        std::fs::write(ws.join("bin/Debug/x.dll"), "x").unwrap();
        let files: Vec<String> = list_files(&ws).unwrap().into_iter().map(|f| f.path).collect();
        assert!(files.contains(&"Program.cs".to_string()) && files.contains(&"Models/User.cs".to_string()));
        assert!(!files.iter().any(|f| f.starts_with("bin")), "build output is hidden");
        let _ = std::fs::remove_dir_all(&paths.data_root);
    }

    #[test]
    fn diagnostics_are_parsed_and_made_relative() {
        let ws = Path::new(r"C:\Data\workspaces\c\t");
        let out = "C:\\Data\\workspaces\\c\\t\\Program.cs(3,5): error CS1002: ; expected [C:\\Data\\workspaces\\c\\t\\Program.csproj]\r\n\
                   C:\\Data\\workspaces\\c\\t\\Models\\User.cs(10,1): warning CS8618: Non-nullable property 'Name' must contain a non-null value [C:\\Data\\workspaces\\c\\t\\Program.csproj]\r\n\
                   C:\\Data\\workspaces\\c\\t\\Program.cs(3,5): error CS1002: ; expected [C:\\Data\\workspaces\\c\\t\\Program.csproj]\r\n\
                   MSBUILD : error MSB1009: Project file does not exist.\r\nsome other line\r\n";
        let d = parse_diagnostics(out, ws);
        assert_eq!(d.len(), 3, "{d:?}");
        assert_eq!((d[0].file.as_deref(), d[0].line, d[0].column, d[0].code.as_str()), (Some("Program.cs"), Some(3), Some(5), "CS1002"));
        assert_eq!(d[0].message, "; expected");
        assert_eq!((d[1].severity.as_str(), d[1].file.as_deref()), ("warning", Some("Models/User.cs")));
        assert_eq!(d[2].code, "MSB1009");
    }

    #[test]
    fn real_build_and_run_round_trip() {
        if !dotnet_present() { eprintln!("dotnet not installed: skipped"); return; }
        let paths = tmp("e2e");
        let ws = ensure_workspace(&paths, "camp", "echo", "net10.0", "10.0").unwrap();
        write_file(&ws, "Program.cs", "var name = Console.ReadLine();\nConsole.WriteLine($\"Hi {name}! ✓\");\nConsole.Error.WriteLine(\"to-stderr\");\nreturn 3;\n").unwrap();
        let b = build(&paths, &ws, &no_cancel()).unwrap();
        assert!(b.success, "build failed: {:?}\n{}", b.diagnostics, b.output);
        let r = run_built(&paths, &ws, b.dll.as_deref().unwrap(), "Ada\n", Limits { wall: std::time::Duration::from_secs(30), ..Limits::student() }, &no_cancel()).unwrap();
        assert_eq!(r.status, RunStatus::Exited);
        assert_eq!(r.exit_code, Some(3));
        assert!(r.stdout.contains("Hi Ada!"), "{:?}", r.stdout);
        assert!(r.stderr.contains("to-stderr"));
        assert!(std::fs::read_dir(paths.runs()).map(|d| d.count()).unwrap_or(0) == 0, "disposable run folders are removed");
        let _ = std::fs::remove_dir_all(&paths.data_root);
    }

    #[test]
    fn compile_errors_come_back_as_diagnostics() {
        if !dotnet_present() { return; }
        let paths = tmp("cerr");
        let ws = ensure_workspace(&paths, "camp", "bad", "net10.0", "10.0").unwrap();
        write_file(&ws, "Program.cs", "Console.WriteLine(\"fine\");
").unwrap();
        let good = build(&paths, &ws, &no_cancel()).unwrap();
        assert!(good.success, "{:?}", good.diagnostics);
        write_file(&ws, "Program.cs", "Console.WriteLine(\"hi\")
").unwrap();
        let b = build(&paths, &ws, &no_cancel()).unwrap();
        assert!(!b.success);
        assert!(run_built(&paths, &ws, good.dll.as_deref().unwrap(), "", Limits::student(), &no_cancel()).is_err(), "the previous program must not stay runnable after a failed build");
        assert!(b.diagnostics.iter().any(|d| d.severity == "error" && d.code == "CS1002" && d.file.as_deref() == Some("Program.cs") && d.line == Some(1)), "{:?}", b.diagnostics);
        // semantic errors are reported once the syntax is clean, and a failed build never reports a stale dll as success
        write_file(&ws, "Program.cs", "Console.WriteLine(\"hi\");
int x = \"text\";
").unwrap();
        let b = build(&paths, &ws, &no_cancel()).unwrap();
        assert!(!b.success && b.dll.is_none());
        assert!(b.diagnostics.iter().any(|d| d.code == "CS0029" && d.line == Some(2)), "{:?}", b.diagnostics);
        assert!(b.dll.is_none());
        let _ = std::fs::remove_dir_all(&paths.data_root);
    }

    #[test]
    fn infinite_loops_runtime_crashes_and_floods_are_contained() {
        if !dotnet_present() { return; }
        let paths = tmp("hostile");
        let ws = ensure_workspace(&paths, "camp", "hostile", "net10.0", "10.0").unwrap();
        let limits = |ms| Limits { wall: std::time::Duration::from_millis(ms), ..Limits::student() };
        let go = |code: &str, lim: Limits, stdin: &str| {
            write_file(&ws, "Program.cs", code).unwrap();
            let b = build(&paths, &ws, &no_cancel()).unwrap();
            assert!(b.success, "{:?}", b.diagnostics);
            run_built(&paths, &ws, b.dll.as_deref().unwrap(), stdin, lim, &no_cancel()).unwrap()
        };
        let r = go("while (true) { }", limits(2500), "");
        assert_eq!(r.status, RunStatus::TimedOut);
        let r = go("throw new InvalidOperationException(\"boom\");", limits(30_000), "");
        assert_eq!(r.status, RunStatus::Exited);
        assert_ne!(r.exit_code, Some(0));
        assert!(r.stderr.contains("boom"));
        let r = go("while (true) { Console.WriteLine(new string('x', 500)); }", Limits { max_output_bytes: 200_000, ..limits(30_000) }, "");
        assert_eq!(r.status, RunStatus::OutputLimit);
        assert!(r.truncated && r.stdout.len() <= 200_000);
        // a program waiting for input that never comes sees end-of-input, not a hang
        let r = go("var l = Console.ReadLine(); Console.WriteLine(l is null ? \"eof\" : l);", limits(30_000), "");
        assert!(r.stdout.contains("eof"), "{:?}", r.stdout);
        let _ = std::fs::remove_dir_all(&paths.data_root);
    }

    #[test]
    fn hostile_projects_never_reach_the_compiler() {
        let paths = tmp("hostile-proj");
        let ws = ensure_workspace(&paths, "camp", "p", "net10.0", "10.0").unwrap();
        std::fs::write(ws.join("Program.csproj"), "<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup><Target Name=\"X\" AfterTargets=\"Build\"><Exec Command=\"calc\"/></Target></Project>").unwrap();
        assert!(build(&paths, &ws, &no_cancel()).is_err());
        ensure_workspace(&paths, "camp", "q", "net10.0", "10.0").unwrap();
        let ws2 = workspace_dir(&paths, "camp", "q").unwrap();
        std::fs::write(ws2.join("NuGet.config"), "<configuration><packageSources><add key=\"x\" value=\"https://evil\"/></packageSources></configuration>").unwrap();
        assert!(build(&paths, &ws2, &no_cancel()).is_err(), "a NuGet.config that does not clear sources is refused");
        std::fs::write(ws2.join("NuGet.config"), security::NUGET_CONFIG).unwrap();
        std::fs::write(paths.workspaces().join("camp").join("Directory.Build.props"), "<Project/>").unwrap();
        assert!(build(&paths, &ws2, &no_cancel()).is_err(), "Directory.Build.props above the project is refused");
        let _ = std::fs::remove_dir_all(&paths.data_root);
    }
}
