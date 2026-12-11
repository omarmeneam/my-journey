//! Code Studio orchestration: task workspaces, build/run, grading and progress recording.
//! Grading (slow, no database lock) is separate from recording (fast, database only).
//! Student code runs only from these commands, which the UI calls on an explicit click.

use crate::campaign::{Adapter, Campaign, Task, TaskKind};
use crate::grader::{self, Grade, KnowledgeResult, RuleResult, Status};
use crate::progress::{self, Completion, Hints, TaskState};
use crate::toolchain::{self, BuildResult, Paths, RunResult};
use crate::winproc::Limits;
use crate::{library, AppState};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager};

pub const DEFAULT_TFM: &str = "net10.0";
pub const DEFAULT_LANG: &str = "10.0";
const SETUP_TASK_DIR: &str = "setup-check";

// ---------- task view (what the UI may see) ----------

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskView {
    pub id: String,
    pub title: String,
    pub kind: TaskKind,
    pub adapter: Adapter,
    pub summary: Option<String>,
    pub printed_page: u32,
    pub pdf_page: i64,
    pub book_xp: Option<u32>,
    pub required: bool,
    pub verified: bool,
    pub prerequisites: Vec<String>,
    /// False when the task has no automated checks yet (it can't be completed from here).
    pub gradable: bool,
    pub can_self_assess: bool,
    pub reflection_prompt: Option<String>,
    pub has_reference: bool,
}

pub fn task_view(c: &Campaign, t: &Task) -> TaskView {
    let p = t.assessment.params.as_ref();
    let gradable = matches!(t.assessment.adapter, Adapter::Setup | Adapter::Knowledge | Adapter::ConsoleIo | Adapter::SourceCheck)
        && match t.assessment.adapter {
            Adapter::Knowledge => grader::knowledge_questions(p).is_ok(),
            Adapter::Setup => p.and_then(|p| p.get("checks")).is_some(),
            _ => grader::parse_console_spec(p).is_ok(),
        };
    TaskView {
        id: t.id.clone(),
        title: t.title.clone(),
        kind: t.kind,
        adapter: t.assessment.adapter,
        summary: p.and_then(|p| p.get("summary")).and_then(Value::as_str).map(str::to_string),
        printed_page: t.printed_page,
        pdf_page: t.printed_page as i64 + c.book.page_offset as i64,
        book_xp: t.book_xp,
        required: t.required,
        verified: matches!(t.verification, crate::campaign::Verification::Verified),
        prerequisites: t.prerequisites.clone(),
        gradable,
        can_self_assess: matches!(t.assessment.adapter, Adapter::ManualRubric | Adapter::FreeForm),
        reflection_prompt: p.and_then(|p| p.get("reflection")).and_then(|r| r.get("prompt")).and_then(Value::as_str).map(str::to_string),
        has_reference: p.and_then(|p| p.get("reference")).is_some(),
    }
}

/// Only tasks verified against the book may be worked on for credit: unverified entries are shown but never award XP.
pub fn require_verified(t: &Task) -> Result<(), String> {
    if matches!(t.verification, crate::campaign::Verification::Verified) {
        Ok(())
    } else {
        Err("This task has not been verified against the book yet, so it cannot be completed or award XP.".into())
    }
}

fn find<'a>(c: &'a Campaign, task: &str) -> Result<&'a Task, String> {
    c.tasks.iter().find(|t| t.id == task).ok_or_else(|| "unknown task".to_string())
}

// ---------- environment detection ----------

pub fn sdk_detected() -> Option<String> {
    let dotnet = toolchain::find_dotnet()?;
    let sdk = dotnet.parent()?.join("sdk");
    let mut versions: Vec<String> = std::fs::read_dir(sdk).ok()?.filter_map(Result::ok).filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.chars().next().is_some_and(|c| c.is_ascii_digit())).collect();
    versions.sort();
    versions.pop()
}

/// A code editor or IDE that can open a C# project. Returns its name and executable.
pub fn editor_detected() -> Option<(String, PathBuf)> {
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let mut candidates: Vec<(&str, PathBuf)> = Vec::new();
    if let Some(l) = env("LOCALAPPDATA") {
        candidates.push(("Visual Studio Code", l.join("Programs/Microsoft VS Code/Code.exe")));
    }
    for k in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(p) = env(k) {
            candidates.push(("Visual Studio Code", p.join("Microsoft VS Code/Code.exe")));
            for year in ["18", "2022"] {
                for edition in ["Community", "Professional", "Enterprise"] {
                    candidates.push(("Visual Studio", p.join(format!("Microsoft Visual Studio/{year}/{edition}/Common7/IDE/devenv.exe"))));
                }
            }
        }
    }
    candidates.into_iter().find(|(_, p)| p.is_file()).map(|(n, p)| (n.to_string(), p))
}

// ---------- grading (no database) ----------

fn read_sources(ws: &Path) -> String {
    let Ok(files) = toolchain::list_files(ws) else { return String::new() };
    files.iter().filter(|f| !f.is_dir && f.path.ends_with(".cs")).filter_map(|f| toolchain::read_file(ws, &f.path).ok()).collect::<Vec<_>>().join("\n")
}

fn rule(name: &str, passed: bool, detail: impl Into<String>) -> RuleResult {
    RuleResult { rule: name.to_string(), passed, detail: detail.into() }
}

pub fn grade_setup(paths: &Paths, campaign: &str, params: Option<&Value>, cancel: &AtomicBool) -> Grade {
    let checks: Vec<String> = params.and_then(|p| p.get("checks")).and_then(Value::as_array).map(|a| a.iter().filter_map(|c| c.as_str().map(str::to_string)).collect()).unwrap_or_default();
    if checks.is_empty() {
        return Grade::new(Status::Error, "this setup task has no checks yet");
    }
    let mut g = Grade::new(Status::Pass, "");
    for c in &checks {
        g.rules.push(match c.as_str() {
            "dotnet-sdk-detected" => match sdk_detected() {
                Some(v) => rule(c, true, format!("The .NET SDK {v} is installed.")),
                None => rule(c, false, "The .NET SDK was not found. Install the .NET SDK, then check again."),
            },
            "code-editor-or-ide-detected" => match editor_detected() {
                Some((n, _)) => rule(c, true, format!("{n} is installed.")),
                None => rule(c, false, "No code editor or IDE was found (looked for Visual Studio and Visual Studio Code)."),
            },
            "console-project-builds-and-runs" => hello_build(paths, campaign, cancel),
            other => rule(other, false, format!("unknown check \"{other}\"")),
        });
    }
    let all = g.rules.iter().all(|r| r.passed);
    g.status = if all { Status::Pass } else { Status::MissingObjective };
    g.message = if all { "Your setup is ready.".into() } else { "Part of your setup is not ready yet. Read the notes below.".into() };
    g
}

fn hello_build(paths: &Paths, campaign: &str, cancel: &AtomicBool) -> RuleResult {
    const NAME: &str = "console-project-builds-and-runs";
    let attempt = || -> Result<String, String> {
        let ws = toolchain::ensure_workspace(paths, campaign, SETUP_TASK_DIR, DEFAULT_TFM, DEFAULT_LANG)?;
        toolchain::write_file(&ws, "Program.cs", toolchain::TEMPLATE_PROGRAM)?;
        let b = toolchain::build(paths, &ws, cancel)?;
        if !b.success {
            return Err("A new console project did not build. Check that the .NET SDK works from a terminal.".into());
        }
        let r = toolchain::run_built(paths, &ws, b.dll.as_deref().ok_or("no build output")?, "", Limits::student(), cancel)?;
        if r.exit_code == Some(0) && !r.stdout.trim().is_empty() {
            Ok("A new console project builds and runs.".into())
        } else {
            Err("The project built but did not run correctly.".into())
        }
    };
    match attempt() {
        Ok(m) => rule(NAME, true, m),
        Err(e) => rule(NAME, false, e),
    }
}

pub fn grade_task(paths: &Paths, campaign: &str, task: &Task, cancel: &AtomicBool) -> Result<Grade, String> {
    let params = task.assessment.params.as_ref();
    match task.assessment.adapter {
        Adapter::Setup => Ok(grade_setup(paths, campaign, params, cancel)),
        Adapter::ConsoleIo | Adapter::SourceCheck => {
            let spec = match grader::parse_console_spec(params) {
                Ok(s) => s,
                Err(e) => return Ok(Grade::new(Status::Error, e)),
            };
            let ws = toolchain::ensure_workspace(paths, campaign, &task.id, DEFAULT_TFM, DEFAULT_LANG)?;
            let b = toolchain::build(paths, &ws, cancel)?;
            if !b.success {
                let mut g = Grade::new(if b.timed_out { Status::Error } else { Status::CompileError }, if b.timed_out { "The build took too long and was stopped." } else { "Your program does not compile yet. Fix the errors below, then check again." });
                g.diagnostics = b.diagnostics;
                return Ok(g);
            }
            let dll = b.dll.clone().ok_or("the build produced no program")?;
            let sources = read_sources(&ws);
            // Tasks that clear the screen or wait for a key declare `interactive`: they run in a pseudo-console.
            let interactive = params.and_then(|p| p.get("interactive")).and_then(|v| v.as_bool()).unwrap_or(false);
            // `noRun` tasks are checked structurally after a successful build; the program is not run (for programs whose behaviour depends on input the grader cannot know).
            let no_run = params.and_then(|p| p.get("noRun")).and_then(|v| v.as_bool()).unwrap_or(false);
            let mut g = grader::grade_console(&spec, &sources, |input| {
                if no_run {
                    Ok(RunResult { status: toolchain::RunStatus::Exited, exit_code: Some(0), stdout: String::new(), stderr: String::new(), truncated: false, elapsed_ms: 0 })
                } else {
                    toolchain::run_built_mode(paths, &ws, &dll, input, Limits::student(), cancel, interactive).map(|mut r| {
                        // The console echoes what was typed; the program did not print it, so it must not count as output.
                        if interactive {
                            r.stdout = grader::strip_echo(&r.stdout, input);
                        }
                        r
                    })
                }
            });
            g.diagnostics = b.diagnostics.into_iter().filter(|d| d.severity == "warning").collect();
            Ok(g)
        }
        _ => Err("This task is not graded automatically.".into()),
    }
}

// ---------- recording (database only) ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckOutcome {
    pub grade: Option<Grade>,
    pub knowledge: Option<KnowledgeResult>,
    pub state: TaskState,
    pub completion: Option<Completion>,
}

fn status_name(s: &Status) -> String {
    serde_json::to_value(s).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_else(|| "error".into())
}

pub fn record_grade(conn: &mut Connection, c: &Campaign, t: &Task, grade: &Grade) -> Result<CheckOutcome, String> {
    require_verified(t)?;
    progress::record_attempt(conn, &c.id, &t.id, &status_name(&grade.status), grade.status != Status::Error)?;
    let completion = if grade.passed() { Some(progress::complete(conn, &c.id, &t.id, c.version, t.book_xp, "completed")?) } else { None };
    Ok(CheckOutcome { grade: Some(grade.clone()), knowledge: None, state: progress::state(conn, &c.id, &t.id)?, completion })
}

pub fn record_knowledge(conn: &mut Connection, c: &Campaign, t: &Task, answers: &BTreeMap<String, Value>) -> Result<CheckOutcome, String> {
    require_verified(t)?;
    if t.assessment.adapter != Adapter::Knowledge {
        return Err("this task is not a knowledge check".into());
    }
    let result = grader::grade_knowledge(t.assessment.params.as_ref(), answers)?;
    progress::record_attempt(conn, &c.id, &t.id, if result.passed { "pass" } else { "wrong-output" }, !answers.is_empty())?;
    let completion = if result.passed { Some(progress::complete(conn, &c.id, &t.id, c.version, t.book_xp, "completed")?) } else { None };
    Ok(CheckOutcome { grade: None, knowledge: Some(result), state: progress::state(conn, &c.id, &t.id)?, completion })
}

pub fn record_self_assessment(conn: &mut Connection, c: &Campaign, t: &Task, confirmed: bool) -> Result<CheckOutcome, String> {
    require_verified(t)?;
    if !matches!(t.assessment.adapter, Adapter::ManualRubric | Adapter::FreeForm) {
        return Err("this task is graded automatically and cannot be self-assessed".into());
    }
    if !confirmed {
        return Err("Confirm that you completed the task's objectives.".into());
    }
    progress::record_attempt(conn, &c.id, &t.id, "self-assessed", true)?;
    let completion = progress::complete(conn, &c.id, &t.id, c.version, t.book_xp, "self-assessed")?;
    Ok(CheckOutcome { grade: None, knowledge: None, state: progress::state(conn, &c.id, &t.id)?, completion: Some(completion) })
}

// ---------- Tauri commands ----------

fn lock_db<'a>(state: &'a AppState) -> Result<std::sync::MutexGuard<'a, Connection>, String> {
    state.db.lock().map_err(|_| "database lock poisoned".to_string())
}

fn load(app: &AppHandle, campaign: &str, task: &str) -> Result<(Campaign, Task), String> {
    let state = app.state::<AppState>();
    let conn = lock_db(&state)?;
    let c = library::get_campaign(&conn, campaign, None)?.ok_or("unknown campaign")?;
    let t = find(&c, task)?.clone();
    Ok((c, t))
}

fn paths(app: &AppHandle) -> Paths {
    Paths { data_root: app.state::<AppState>().data_root.clone() }
}

/// Run `f` on a blocking thread while holding the single build/run slot.
async fn exclusive<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(&AppHandle, &AtomicBool) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _slot = state.busy.try_lock().map_err(|_| "Another build or run is already in progress.".to_string())?;
        state.cancel.store(false, Ordering::SeqCst);
        f(&app, &state.cancel)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub task: TaskView,
    pub files: Vec<toolchain::FileEntry>,
    pub state: TaskState,
    pub hints: Hints,
    pub tfm: &'static str,
    pub lang_version: &'static str,
}

#[tauri::command]
pub fn studio_open_task(app: AppHandle, campaign_id: String, task_id: String) -> Result<Opened, String> {
    let (c, t) = load(&app, &campaign_id, &task_id)?;
    require_verified(&t)?;
    let view = task_view(&c, &t);
    if !view.gradable && !view.can_self_assess {
        return Err("This task has no code exercise yet.".into());
    }
    let ws = toolchain::ensure_workspace(&paths(&app), &c.id, &t.id, DEFAULT_TFM, DEFAULT_LANG)?;
    let state = app.state::<AppState>();
    let conn = lock_db(&state)?;
    Ok(Opened {
        task: view,
        files: toolchain::list_files(&ws)?,
        state: progress::state(&conn, &c.id, &t.id)?,
        hints: progress::hints(&conn, &c.id, &t.id, t.assessment.params.as_ref())?,
        tfm: DEFAULT_TFM,
        lang_version: DEFAULT_LANG,
    })
}

#[tauri::command]
pub fn studio_task_views(app: AppHandle, campaign_id: String) -> Result<Vec<TaskView>, String> {
    let state = app.state::<AppState>();
    let conn = lock_db(&state)?;
    let c = library::get_campaign(&conn, &campaign_id, None)?.ok_or("unknown campaign")?;
    Ok(c.tasks.iter().map(|t| task_view(&c, t)).collect())
}

#[tauri::command]
pub fn task_states(app: AppHandle, campaign_id: String) -> Result<Vec<TaskState>, String> {
    let state = app.state::<AppState>();
    let conn = lock_db(&state)?;
    progress::states(&conn, &campaign_id)
}

#[tauri::command]
pub fn studio_list_files(app: AppHandle, campaign_id: String, task_id: String) -> Result<Vec<toolchain::FileEntry>, String> {
    toolchain::list_files(&toolchain::workspace_dir(&paths(&app), &campaign_id, &task_id)?)
}

#[tauri::command]
pub fn studio_read_file(app: AppHandle, campaign_id: String, task_id: String, path: String) -> Result<String, String> {
    toolchain::read_file(&toolchain::workspace_dir(&paths(&app), &campaign_id, &task_id)?, &path)
}

#[tauri::command]
pub fn studio_write_file(app: AppHandle, campaign_id: String, task_id: String, path: String, text: String) -> Result<(), String> {
    toolchain::write_file(&toolchain::workspace_dir(&paths(&app), &campaign_id, &task_id)?, &path, &text)
}

#[tauri::command]
pub fn studio_cancel(app: AppHandle) {
    app.state::<AppState>().cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn studio_build(app: AppHandle, campaign_id: String, task_id: String) -> Result<BuildResult, String> {
    load(&app, &campaign_id, &task_id)?;
    exclusive(&app, move |app, cancel| {
        let p = paths(app);
        let ws = toolchain::workspace_dir(&p, &campaign_id, &task_id)?;
        toolchain::build(&p, &ws, cancel)
    })
    .await
}

/// Build, then run once with the given standard input. Runs only because the learner pressed Run.
#[tauri::command]
pub async fn studio_run(app: AppHandle, campaign_id: String, task_id: String, stdin: String, console: Option<bool>) -> Result<RunOutcome, String> {
    load(&app, &campaign_id, &task_id)?;
    exclusive(&app, move |app, cancel| {
        let p = paths(app);
        let ws = toolchain::workspace_dir(&p, &campaign_id, &task_id)?;
        let build = toolchain::build(&p, &ws, cancel)?;
        let run = match (&build.success, &build.dll) {
            (true, Some(dll)) => Some(toolchain::run_built_mode(&p, &ws, dll, &stdin, Limits::student(), cancel, console.unwrap_or(false))?),
            _ => None,
        };
        Ok(RunOutcome { build, run })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunOutcome {
    pub build: BuildResult,
    pub run: Option<RunResult>,
}

#[tauri::command]
pub async fn studio_check(app: AppHandle, campaign_id: String, task_id: String) -> Result<CheckOutcome, String> {
    let (c, t) = load(&app, &campaign_id, &task_id)?;
    require_verified(&t)?;
    let (cid, task) = (c.id.clone(), t.clone());
    let grade = exclusive(&app, move |app, cancel| grade_task(&paths(app), &cid, &task, cancel)).await?;
    let state = app.state::<AppState>();
    let mut conn = lock_db(&state)?;
    record_grade(&mut conn, &c, &t, &grade)
}

#[tauri::command]
pub fn knowledge_questions(app: AppHandle, campaign_id: String, task_id: String) -> Result<Vec<Value>, String> {
    let (_, t) = load(&app, &campaign_id, &task_id)?;
    grader::knowledge_questions(t.assessment.params.as_ref())
}

#[tauri::command]
pub fn knowledge_check(app: AppHandle, campaign_id: String, task_id: String, answers: BTreeMap<String, Value>) -> Result<CheckOutcome, String> {
    let (c, t) = load(&app, &campaign_id, &task_id)?;
    let state = app.state::<AppState>();
    let mut conn = lock_db(&state)?;
    record_knowledge(&mut conn, &c, &t, &answers)
}

#[tauri::command]
pub fn task_self_assess(app: AppHandle, campaign_id: String, task_id: String, confirmed: bool) -> Result<CheckOutcome, String> {
    let (c, t) = load(&app, &campaign_id, &task_id)?;
    let state = app.state::<AppState>();
    let mut conn = lock_db(&state)?;
    record_self_assessment(&mut conn, &c, &t, confirmed)
}

#[tauri::command]
pub fn task_hint(app: AppHandle, campaign_id: String, task_id: String) -> Result<Hints, String> {
    let (c, t) = load(&app, &campaign_id, &task_id)?;
    let state = app.state::<AppState>();
    let conn = lock_db(&state)?;
    progress::request_hint(&conn, &c.id, &t.id, t.assessment.params.as_ref())
}

#[tauri::command]
pub fn task_reference(app: AppHandle, campaign_id: String, task_id: String, confirmed: bool) -> Result<String, String> {
    let (c, t) = load(&app, &campaign_id, &task_id)?;
    let state = app.state::<AppState>();
    let conn = lock_db(&state)?;
    progress::reveal_reference(&conn, &c.id, &t.id, t.assessment.params.as_ref(), confirmed)
}

#[tauri::command]
pub fn task_go_assisted(app: AppHandle, campaign_id: String, task_id: String) -> Result<TaskState, String> {
    let (c, t) = load(&app, &campaign_id, &task_id)?;
    let state = app.state::<AppState>();
    let conn = lock_db(&state)?;
    progress::go_assisted(&conn, &c.id, &t.id, t.kind == TaskKind::Boss)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    pub dotnet_sdk: Option<String>,
    pub editor: Option<String>,
}

#[tauri::command]
pub fn studio_environment() -> Environment {
    Environment { dotnet_sdk: sdk_detected(), editor: editor_detected().map(|(n, _)| n) }
}

/// Open the task folder in VS Code (if installed). The path is built from validated ids only; no shell is involved.
#[tauri::command]
pub fn studio_open_in_editor(app: AppHandle, campaign_id: String, task_id: String) -> Result<String, String> {
    let ws = toolchain::workspace_dir(&paths(&app), &campaign_id, &task_id)?;
    if !ws.is_dir() {
        return Err("Open the task in Code Studio first.".into());
    }
    let (name, exe) = editor_detected().ok_or("No editor was found.")?;
    if name != "Visual Studio Code" {
        return Err("Opening folders is supported for Visual Studio Code only. Open the folder from your IDE.".into());
    }
    std::process::Command::new(exe).arg(&ws).spawn().map_err(|e| e.to_string())?;
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use serde_json::json;
    use std::sync::Mutex as StdMutex;

    // Real builds share the machine's NuGet cache and CPU: run them one at a time.
    static SERIAL: StdMutex<()> = StdMutex::new(());

    fn paths(name: &str) -> Paths {
        let p = std::env::temp_dir().join(format!("mj-studio-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        Paths { data_root: p }
    }

    fn task(id: &str, kind: &str, adapter: &str, xp: Option<u32>, params: Value) -> Task {
        serde_json::from_value(json!({
            "id": id, "chapterId": "ch", "title": id, "kind": kind, "printedPage": 1, "bookXp": xp,
            "assessment": {"adapter": adapter, "params": params}, "verification": "verified"
        }))
        .unwrap()
    }

    fn campaign(tasks: Vec<Task>) -> Campaign {
        serde_json::from_value(json!({
            "schema": "myjourney.campaign.v1", "id": "synthetic", "version": 1, "title": "Synthetic",
            "book": {"title": "B", "pdfPages": 10, "pageOffset": 0},
            "levels": [], "parts": [], "chapters": [], "tasks": serde_json::to_value(tasks).unwrap()
        }))
        .unwrap_or_else(|e| panic!("campaign fixture: {e}"))
    }

    fn solve(p: &Paths, task: &Task, code: &str) -> Grade {
        let ws = toolchain::ensure_workspace(p, "synthetic", &task.id, DEFAULT_TFM, DEFAULT_LANG).unwrap();
        toolchain::write_file(&ws, "Program.cs", code).unwrap();
        grade_task(p, "synthetic", task, &AtomicBool::new(false)).unwrap()
    }

    const GREETER: &str = "Console.WriteLine(\"The kettle is on.\");\nConsole.WriteLine(\"Who is the tea for?\");\nvar who = Console.ReadLine();\nConsole.WriteLine($\"Noted: {who} gets tea.\");\n";

    #[test]
    fn console_grading_with_real_builds_covers_every_outcome() {
        if toolchain::find_dotnet().is_none() {
            eprintln!("dotnet not installed: skipped");
            return;
        }
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let p = paths("console");
        let t = task("greeter", "challenge", "console-io", Some(50), json!({"cases": [
            {"name": "short name", "input": "RB", "expected": "The kettle is on.\nWho is the tea for?\nNoted: RB gets tea."},
            {"name": "hidden", "input": "Ada Lovelace", "expected": "The kettle is on.\nWho is the tea for?\nNoted: Ada Lovelace gets tea.", "hidden": true},
            {"name": "empty line", "input": "", "expected": "The kettle is on.\nWho is the tea for?\nNoted:  gets tea."}
        ]}));
        // pass
        let g = solve(&p, &t, GREETER);
        assert!(g.passed(), "{g:?}");
        // alternative solution: different structure, same behaviour
        let g = solve(&p, &t, "string[] lines = { \"The kettle is on.\", \"Who is the tea for?\" };\nforeach (var l in lines) Console.WriteLine(l);\nstring? n = Console.ReadLine();\nConsole.WriteLine(\"Noted: \" + n + \" gets tea.\");\n");
        assert!(g.passed(), "alternative solutions pass: {g:?}");
        // wrong output reports which case, and hidden cases reveal nothing
        let g = solve(&p, &t, &GREETER.replace("Noted:", "Got it:"));
        assert_eq!(g.status, Status::WrongOutput, "{g:?}");
        assert!(g.cases.iter().all(|c| !c.passed));
        let hidden = g.cases.iter().find(|c| c.hidden).unwrap();
        assert!(hidden.expected.is_none() && hidden.actual.is_none() && hidden.input.is_none());
        assert!(g.cases[0].expected.is_some() && g.cases[0].actual.as_deref().unwrap().contains("Got it: RB"));
        // compile error carries diagnostics with a line number; nothing was run
        let g = solve(&p, &t, "Console.WriteLine(\"x\")\n");
        assert_eq!(g.status, Status::CompileError, "{g:?}");
        assert!(g.diagnostics.iter().any(|d| d.severity == "error" && d.line == Some(1) && d.file.as_deref() == Some("Program.cs")), "{:?}", g.diagnostics);
        assert!(g.cases.is_empty());
        // runtime error
        let g = solve(&p, &t, "Console.WriteLine(\"The kettle is on.\");\nthrow new InvalidOperationException(\"kettle broke\");\n");
        assert_eq!(g.status, Status::RuntimeError, "{g:?}");
        assert!(g.cases[0].note.as_deref().unwrap_or("").contains("kettle broke"));
        // compiling alone never passes: a program that prints nothing is wrong output
        let g = solve(&p, &t, "int x = 1;\n");
        assert_eq!(g.status, Status::WrongOutput);
        let _ = std::fs::remove_dir_all(&p.data_root);
    }

    /// Which Console APIs a learner program can use when its input and output are redirected (documented behaviour, not a goal).
    #[test]
    fn console_apis_under_the_runner() {
        if toolchain::find_dotnet().is_none() {
            return;
        }
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let p = paths("consoleapis");
        let ws = toolchain::ensure_workspace(&p, "synthetic", "apis", DEFAULT_TFM, DEFAULT_LANG).unwrap();
        let code = r#"
void Try(string name, Action a) { try { a(); Console.WriteLine(name + ": ok"); } catch (Exception e) { Console.WriteLine(name + ": " + e.GetType().Name); } }
Try("title", () => Console.Title = "Console check");
Try("beep", () => Console.Beep());
Try("color", () => { Console.ForegroundColor = ConsoleColor.Red; Console.ResetColor(); });
Try("cursor", () => Console.SetCursorPosition(0, Console.CursorTop));
Try("window", () => Console.WindowWidth.ToString());
System.Threading.Thread.Sleep(400); // the console paints on a timer; text cleared before it was painted is never shown
Try("clear", () => Console.Clear());
Try("readkey", () => Console.ReadKey());
"#;
        toolchain::write_file(&ws, "Program.cs", code).unwrap();
        let b = toolchain::build(&p, &ws, &AtomicBool::new(false)).unwrap();
        assert!(b.success, "{:?}", b.diagnostics);
        let dll = b.dll.as_deref().unwrap();
        let piped = toolchain::run_built(&p, &ws, dll, "x\n", Limits::student(), &AtomicBool::new(false)).unwrap();
        // Redirected input and output: only title, beep and colours work.
        for (name, expect) in [("title", "ok"), ("beep", "ok"), ("color", "ok"), ("clear", "IOException"), ("readkey", "InvalidOperationException"), ("cursor", "IOException")] {
            assert!(piped.stdout.contains(&format!("{name}: {expect}")), "piped {name}: {:?}", piped.stdout);
        }
        // In a pseudo-console everything a terminal program uses works, the typed key is consumed by ReadKey, and escape sequences are removed.
        let pty = toolchain::run_built_mode(&p, &ws, dll, "x\n", Limits { wall: std::time::Duration::from_secs(30), ..Limits::student() }, &AtomicBool::new(false), true).unwrap();
        assert_eq!(pty.status, toolchain::RunStatus::Exited, "{pty:?}");
        for name in ["title", "beep", "color", "clear", "readkey", "cursor", "window"] {
            assert!(pty.stdout.contains(&format!("{name}: ok")), "console {name}: {pty:?}");
        }
        assert!(!pty.stdout.contains('\u{1b}'), "escape sequences are removed");
        let _ = std::fs::remove_dir_all(&p.data_root);
    }

    /// The owner's private manifest and reference solutions live outside the repository. When they are present, every
    /// reference solution must pass its task's grader, and the untouched starter program must not. Skipped if absent.
    #[test]
    fn private_reference_solutions_pass_their_graders() {
        let dir = std::env::var_os("MYJOURNEY_PRIVATE_CAMPAIGN_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Journey\My Journey Data\campaigns-private\csharp-players-guide-5e"));
        let (Ok(camp), Ok(sols)) = (std::fs::read_to_string(dir.join("campaign.json")), std::fs::read_to_string(dir.join("solutions.json"))) else {
            eprintln!("private manifest or solutions not present: skipped");
            return;
        };
        if toolchain::find_dotnet().is_none() {
            return;
        }
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let c = crate::campaign::parse_and_validate(&camp).unwrap_or_else(|e| panic!("private manifest invalid: {e:?}"));
        let sols: std::collections::BTreeMap<String, String> = serde_json::from_str(&sols).unwrap();
        let p = paths("private");
        let mut failures = Vec::new();
        for (id, code) in &sols {
            let t = c.tasks.iter().find(|t| &t.id == id).unwrap_or_else(|| panic!("solution for unknown task {id}"));
            assert!(matches!(t.verification, crate::campaign::Verification::Verified), "{id} has a solution but is not verified");
            let ws = toolchain::ensure_workspace(&p, "private", id, DEFAULT_TFM, DEFAULT_LANG).unwrap();
            let starter = grade_task(&p, "private", t, &AtomicBool::new(false)).unwrap();
            if starter.passed() {
                failures.push(format!("{id}: the untouched starter program passes"));
            }
            toolchain::write_file(&ws, "Program.cs", code).unwrap();
            let g = grade_task(&p, "private", t, &AtomicBool::new(false)).unwrap();
            if !g.passed() {
                let detail: Vec<String> = g.cases.iter().filter(|c| !c.passed).map(|c| format!("case {} expected {:?} got {:?}", c.name, c.expected, c.actual)).chain(g.rules.iter().filter(|r| !r.passed).map(|r| format!("rule {} ({})", r.rule, r.detail))).chain(g.diagnostics.iter().map(|d| d.message.clone())).collect();
                failures.push(format!("{id}: {:?} {}", g.status, detail.join("; ")));
            }
            eprintln!("reference solution {id}: {:?}", g.status);
        }
        // Plausible wrong programs must not pass (optional file: task id -> list of programs).
        if let Some(wrong) = std::fs::read_to_string(dir.join("wrong_solutions.json")).ok().and_then(|w| serde_json::from_str::<BTreeMap<String, Vec<String>>>(&w).ok()) {
            for (id, programs) in &wrong {
                let t = c.tasks.iter().find(|t| &t.id == id).unwrap_or_else(|| panic!("wrong solution for unknown task {id}"));
                let ws = toolchain::ensure_workspace(&p, "private", id, DEFAULT_TFM, DEFAULT_LANG).unwrap();
                for (k, code) in programs.iter().enumerate() {
                    toolchain::write_file(&ws, "Program.cs", code).unwrap();
                    let g = grade_task(&p, "private", t, &AtomicBool::new(false)).unwrap();
                    if g.passed() {
                        failures.push(format!("{id}: wrong program #{k} passes"));
                    }
                }
            }
        }
        let _ = std::fs::remove_dir_all(&p.data_root);
        assert!(failures.is_empty(), "{}", failures.join("
"));
    }

    #[test]
    fn endless_loops_time_out_and_are_stopped() {
        if toolchain::find_dotnet().is_none() {
            return;
        }
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let p = paths("timeout");
        let t = task("spin", "challenge", "console-io", Some(10), json!({"cases": [{"input": "", "expected": "done"}]}));
        let started = std::time::Instant::now();
        let g = solve(&p, &t, "while (true) { }\n");
        assert_eq!(g.status, Status::Timeout, "{g:?}");
        assert!(started.elapsed() < std::time::Duration::from_secs(60), "the loop was killed, not waited on forever");
        let _ = std::fs::remove_dir_all(&p.data_root);
    }

    #[test]
    fn source_checks_count_statements_not_loops() {
        if toolchain::find_dotnet().is_none() {
            return;
        }
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let p = paths("source");
        let t = task("five", "challenge", "source-check", Some(50), json!({"rules": [
            {"kind": "invocation-count", "target": "Console.WriteLine", "min": 5}, {"kind": "stdout-lines", "min": 5}]}));
        let five = "Console.WriteLine(1);\nConsole.WriteLine(2);\nConsole.WriteLine(3);\nConsole.WriteLine(4);\nConsole.WriteLine(5);\n";
        let g = solve(&p, &t, five);
        assert!(g.passed() && g.lexical_checks_used, "{g:?}");
        let g = solve(&p, &t, "for (int i = 0; i < 5; i++) Console.WriteLine(i);\n");
        assert_eq!(g.status, Status::MissingObjective, "{g:?}");
        let g = solve(&p, &t, &format!("// {}\n{}", five.replace('\n', " "), "Console.WriteLine(1);\n"));
        assert_eq!(g.status, Status::MissingObjective, "comments do not count: {g:?}");
        let _ = std::fs::remove_dir_all(&p.data_root);
    }

    #[test]
    fn setup_task_checks_the_real_machine() {
        if toolchain::find_dotnet().is_none() {
            return;
        }
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let p = paths("setup");
        let g = grade_setup(&p, "synthetic", Some(&json!({"checks": ["dotnet-sdk-detected", "console-project-builds-and-runs"]})), &AtomicBool::new(false));
        assert!(g.passed(), "{g:?}");
        assert_eq!(g.rules.len(), 2);
        let g = grade_setup(&p, "synthetic", Some(&json!({"checks": ["no-such-check"]})), &AtomicBool::new(false));
        assert_eq!(g.status, Status::MissingObjective);
        assert_eq!(grade_setup(&p, "synthetic", None, &AtomicBool::new(false)).status, Status::Error);
        let _ = std::fs::remove_dir_all(&p.data_root);
    }

    #[test]
    fn passing_awards_xp_once_and_failing_does_not() {
        if toolchain::find_dotnet().is_none() {
            return;
        }
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let p = paths("record");
        let t = task("greeter", "challenge", "console-io", Some(50), json!({"cases": [{"input": "RB", "expected": "The kettle is on.\nWho is the tea for?\nNoted: RB gets tea."}]}));
        let c = campaign(vec![t.clone()]);
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        let bad = solve(&p, &t, "Console.WriteLine(\"no\");\n");
        let out = record_grade(&mut conn, &c, &t, &bad).unwrap();
        assert!(out.completion.is_none());
        assert_eq!((out.state.status.as_str(), out.state.attempts, out.state.failed_attempts), ("in-progress", 1, 1));
        assert_eq!(db::total(&conn, db::Ledger::BookXp).unwrap(), 0);
        let good = solve(&p, &t, GREETER);
        let out = record_grade(&mut conn, &c, &t, &good).unwrap();
        assert_eq!(out.completion.as_ref().map(|c| c.book_xp_awarded), Some(50));
        assert_eq!(out.state.status, "completed");
        let again = record_grade(&mut conn, &c, &t, &good).unwrap();
        assert_eq!(again.completion.as_ref().map(|c| (c.newly_completed, c.book_xp_awarded)), Some((false, 0)));
        assert_eq!(db::total(&conn, db::Ledger::BookXp).unwrap(), 50, "a retake never pays twice");
        // an errored check (nothing was actually assessed) is not a meaningful attempt
        let before = progress::state(&conn, "synthetic", "greeter").unwrap().attempts;
        record_grade(&mut conn, &c, &t, &Grade::new(Status::Error, "x")).unwrap();
        assert_eq!(progress::state(&conn, "synthetic", "greeter").unwrap().attempts, before);
        let _ = std::fs::remove_dir_all(&p.data_root);
    }

    #[test]
    fn unverified_tasks_can_never_award_xp() {
        let mut k = task("kc", "knowledge-check", "knowledge", Some(25), json!({"questions": [{"id": "q1", "type": "true-false", "prompt": "p", "answer": true}]}));
        k.verification = crate::campaign::Verification::Inferred;
        let mut m = task("rubric", "challenge", "manual-rubric", Some(30), json!({}));
        m.verification = crate::campaign::Verification::Unverified;
        let mut g = task("g", "challenge", "console-io", Some(5), json!({"cases": [{"input": "", "expected": "x"}]}));
        g.verification = crate::campaign::Verification::Inferred;
        let c = campaign(vec![k.clone(), m.clone(), g.clone()]);
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        let answers = BTreeMap::from([("q1".to_string(), json!(true))]);
        assert!(record_knowledge(&mut conn, &c, &k, &answers).unwrap_err().contains("not been verified"));
        assert!(record_self_assessment(&mut conn, &c, &m, true).is_err());
        assert!(record_grade(&mut conn, &c, &g, &Grade::new(Status::Pass, "x")).is_err());
        assert_eq!(db::total(&conn, db::Ledger::BookXp).unwrap(), 0);
        assert_eq!(progress::state(&conn, "synthetic", "kc").unwrap().attempts, 0, "nothing is even recorded");
    }

    #[test]
    fn knowledge_and_self_assessment_paths() {
        let k = task("kc", "knowledge-check", "knowledge", Some(25), json!({"questions": [
            {"id": "q1", "type": "true-false", "prompt": "p", "answer": false},
            {"id": "q2", "type": "short", "prompt": "p", "accepted": [".net"]}]}));
        let m = task("rubric", "challenge", "manual-rubric", Some(30), json!({"summary": "do it"}));
        let auto = task("auto", "challenge", "console-io", Some(5), json!({"cases": [{"input": "", "expected": "x"}]}));
        let c = campaign(vec![k.clone(), m.clone(), auto.clone()]);
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        let ans = |a: bool, b: &str| BTreeMap::from([("q1".to_string(), json!(a)), ("q2".to_string(), json!(b))]);
        let out = record_knowledge(&mut conn, &c, &k, &ans(true, "java")).unwrap();
        assert!(!out.knowledge.as_ref().unwrap().passed && out.completion.is_none());
        let out = record_knowledge(&mut conn, &c, &k, &ans(false, " .NET ")).unwrap();
        assert_eq!(out.completion.unwrap().book_xp_awarded, 25);
        assert_eq!(db::total(&conn, db::Ledger::BookXp).unwrap(), 25);
        assert!(record_knowledge(&mut conn, &c, &m, &ans(false, "")).is_err(), "only knowledge tasks use this path");
        // self-assessment: only for manual tasks, needs confirmation, is labelled
        assert!(record_self_assessment(&mut conn, &c, &auto, true).is_err(), "auto-graded tasks cannot be self-assessed");
        assert!(record_self_assessment(&mut conn, &c, &m, false).is_err());
        let out = record_self_assessment(&mut conn, &c, &m, true).unwrap();
        assert_eq!(out.state.status, "self-assessed");
        assert_eq!(db::total(&conn, db::Ledger::BookXp).unwrap(), 55);
        // views never carry answers
        let view = serde_json::to_string(&task_view(&c, &k)).unwrap();
        assert!(!view.contains("accepted") && !view.contains("answer"), "{view}");
        assert!(task_view(&c, &k).gradable && task_view(&c, &m).can_self_assess && !task_view(&c, &m).gradable);
    }
}
