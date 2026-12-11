mod browser;
mod campaign;
mod db;
mod external;
mod git;
mod grader;
mod learning;
mod library;
mod mentor;
mod progress;
mod progression;
mod savegame;
mod security;
mod shop;
#[cfg(test)]
mod appcontainer_spike;
mod certificate;
mod story;
mod study;
#[cfg(windows)]
mod shortcut;
#[cfg(windows)]
mod studio;
#[cfg(windows)]
mod terminal;
#[cfg(windows)]
mod toolchain;
#[cfg(windows)]
mod winproc;

use rusqlite::Connection;
use std::collections::BTreeMap;
use std::sync::Mutex;
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Set once at startup when the app runs against a throwaway sandbox profile (see `sandbox_root`).
static SANDBOX: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

fn sandboxed() -> bool {
    SANDBOX.get().copied().unwrap_or(false)
}

/// Test-only commands exist in debug builds and in a sandbox session, never in a normal release session.
fn test_hooks() -> bool {
    cfg!(debug_assertions) || sandboxed()
}

/// A sandbox session keeps the profile database and the work folder under one throwaway folder inside the system temp
/// folder, so verification of an installed build can never touch the real profile or the real data root. The folder must
/// be absolute and, once created, resolve to a place under the temp folder; anything else stops the app from starting
/// (it never falls back to the real profile).
fn sandbox_root() -> Result<Option<std::path::PathBuf>, String> {
    let Some(raw) = std::env::var("MYJOURNEY_SANDBOX_DIR").ok().filter(|d| !d.is_empty()) else { return Ok(None) };
    let p = std::path::PathBuf::from(raw);
    if !p.is_absolute() {
        return Err("MYJOURNEY_SANDBOX_DIR must be an absolute path".into());
    }
    std::fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    let real = std::fs::canonicalize(&p).map_err(|e| e.to_string())?;
    let temp = std::fs::canonicalize(std::env::temp_dir()).map_err(|e| e.to_string())?;
    if !real.starts_with(&temp) || real == temp {
        return Err("MYJOURNEY_SANDBOX_DIR must be a folder inside the system temp folder".into());
    }
    // canonicalize() returns a \\?\ path on Windows; MSBuild and other tools cannot use those, so give back the plain form.
    let text = real.to_string_lossy().to_string();
    let plain = match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => std::path::PathBuf::from(rest),
        _ => real,
    };
    Ok(Some(plain))
}

#[tauri::command]
fn app_mode() -> serde_json::Value {
    // The v0.2 prototype (new room and shell) is only ever shown in a sandbox profile, never against real progress.
    let prototype = sandboxed() && std::env::var("MYJOURNEY_PROTOTYPE").map(|v| v == "1").unwrap_or(false);
    let book = if prototype { std::env::var("MYJOURNEY_PROTOTYPE_BOOK").ok().filter(|b| !b.is_empty()) } else { None };
    serde_json::json!({ "sandbox": sandboxed(), "prototype": prototype, "prototypeBook": book })
}

struct AppState {
    db: Mutex<Connection>,
    /// Workspaces, runs and caches live here (outside the repo).
    data_root: std::path::PathBuf,
    /// One build or run at a time.
    busy: Mutex<()>,
    cancel: std::sync::atomic::AtomicBool,
    /// A validated save waiting for the owner's confirmation.
    pending_import: Mutex<Option<savegame::Staged>>,
    /// The study timer (at most one running session). Lock order: timer, then db.
    timer: Mutex<study::Timer>,
    #[cfg(windows)]
    terminals: terminal::Terminals,
}

#[tauri::command]
fn get_profile(state: State<AppState>) -> Result<db::Profile, String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    db::profile(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Result<BTreeMap<String, String>, String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    db::all_settings(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    db::set_setting(&conn, &key, &value)
}

#[tauri::command]
fn progress_overview(state: State<AppState>) -> Result<progression::Overview, String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    progression::overview(&conn)
}

#[tauri::command]
fn lesson_set_watched(state: State<AppState>, campaign_id: String, lesson_id: String, watched: bool) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    let c = library::get_campaign(&conn, &campaign_id, None)?.ok_or("unknown campaign")?;
    progression::set_lesson_watched(&conn, &c, &lesson_id, watched)
}

/// Mark a chapter as read or unread. Reading is a self-report; it never awards XP.
#[tauri::command]
fn reading_set_done(state: State<AppState>, campaign_id: String, chapter_id: String, done: bool) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    let c = library::get_campaign(&conn, &campaign_id, None)?.ok_or("unknown campaign")?;
    progression::set_reading_done(&conn, &c, &chapter_id, done)
}

/// Open a lesson in the real default browser. Only a lesson id is accepted; the address is built here from the installed campaign.
#[tauri::command]
fn lesson_open(state: State<AppState>, campaign_id: String, lesson_id: String) -> Result<(), String> {
    let lesson = {
        let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
        let c = library::get_campaign(&conn, &campaign_id, None)?.ok_or("unknown campaign")?;
        c.lessons.iter().find(|l| l.id == lesson_id).cloned().ok_or("unknown lesson")?
    };
    external::open_in_default_browser(&external::lesson_url(&lesson)?)
}


// ---------- cosmetic shop ----------

#[tauri::command]
fn shop_state(state: State<AppState>) -> Result<shop::ShopState, String> {
    shop::state(&*state.db.lock().map_err(|_| "database lock poisoned")?).map(with_shop_open)
}

/// Purchases are paused in every real profile until the studio can show the items (a later update). Only a sandbox profile started with
/// MYJOURNEY_SHOP_OPEN=1 (the shop test suite) or a debug test build with it can buy; a normal installed run never can.
fn shop_open() -> bool {
    test_hooks() && std::env::var("MYJOURNEY_SHOP_OPEN").map(|v| v == "1").unwrap_or(false)
}

fn with_shop_open(mut s: shop::ShopState) -> shop::ShopState {
    s.purchases_open = shop_open();
    s
}

#[tauri::command]
fn shop_buy(state: State<AppState>, item_id: String) -> Result<shop::ShopState, String> {
    shop::buy_gated(&mut *state.db.lock().map_err(|_| "database lock poisoned")?, &item_id, shop_open()).map(with_shop_open)
}

#[tauri::command]
fn shop_equip(state: State<AppState>, slot: String, item_id: Option<String>) -> Result<shop::ShopState, String> {
    shop::equip(&*state.db.lock().map_err(|_| "database lock poisoned")?, &slot, item_id.as_deref()).map(with_shop_open)
}

// ---------- My Story wall ----------

#[tauri::command]
fn story_cards(state: State<AppState>) -> Result<Vec<story::Card>, String> {
    story::list(&*state.db.lock().map_err(|_| "database lock poisoned")?)
}

#[tauri::command]
fn story_card_save(state: State<AppState>, id: Option<i64>, card: story::CardInput) -> Result<i64, String> {
    story::save(&*state.db.lock().map_err(|_| "database lock poisoned")?, id, &card)
}

#[tauri::command]
fn story_card_delete(state: State<AppState>, id: i64) -> Result<(), String> {
    story::delete(&*state.db.lock().map_err(|_| "database lock poisoned")?, id)
}

/// Let the owner pick the LinkedIn data export (a zip) and show what it holds. Nothing is stored until `story_import_commit`.
#[tauri::command]
async fn story_import_pick(app: tauri::AppHandle) -> Result<Option<story::Preview>, String> {
    // Tests (debug builds and sandbox sessions only) name the file in an environment variable instead of using the dialog.
    if test_hooks() {
        if let Some(p) = std::env::var("MYJOURNEY_TEST_STORY_ZIP").ok().filter(|p| !p.is_empty()) {
            return story::read_export(std::path::Path::new(&p)).map(Some);
        }
    }
    let Some(file) = app.dialog().file().add_filter("LinkedIn data export (zip)", &["zip"]).blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    story::read_export(&path).map(Some)
}

/// Test-only: preview an export by path, without a dialog. Absent from release builds.
#[tauri::command]
fn debug_story_preview(path: String) -> Result<story::Preview, String> {
    if !test_hooks() {
        return Err("not available".into());
    }
    story::read_export(std::path::Path::new(&path))
}

#[tauri::command]
fn story_import_commit(state: State<AppState>, cards: Vec<story::CardInput>) -> Result<story::Committed, String> {
    story::commit_import(&mut *state.db.lock().map_err(|_| "database lock poisoned")?, &cards)
}

// ---------- research browser and video windows ----------

/// Open a web address in its own research window (https and public hosts only; see `browser`).
#[tauri::command]
async fn research_open(app: tauri::AppHandle, url: String) -> Result<String, String> {
    browser::open_research(&app, &url, false)
}

/// Play a lesson in the in-app player. Only a lesson id is accepted; the video id comes from the installed campaign.
#[tauri::command]
async fn video_open(app: tauri::AppHandle, state: State<'_, AppState>, campaign_id: String, lesson_id: String) -> Result<String, String> {
    let lesson = {
        let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
        let c = library::get_campaign(&conn, &campaign_id, None)?.ok_or("unknown campaign")?;
        c.lessons.iter().find(|l| l.id == lesson_id).cloned().ok_or("unknown lesson")?
    };
    browser::open_video(&app, &lesson.video_id, &lesson.title)
}

/// Test-only: a research window may also load http://127.0.0.1 (a local page that tries the Tauri bridge).
#[tauri::command]
async fn debug_research_open(app: tauri::AppHandle, url: String) -> Result<String, String> {
    if !test_hooks() {
        return Err("not available".into());
    }
    browser::open_research(&app, &url, true)
}

// ---------- study tools (timer, notes, calendar plan, daily totals) ----------

#[tauri::command]
fn study_timer_status(state: State<AppState>) -> Result<Option<study::Active>, String> {
    Ok(state.timer.lock().map_err(|_| "timer lock poisoned")?.current.clone())
}

#[tauri::command]
fn study_timer_start(state: State<AppState>, label: String, campaign_id: Option<String>, task_id: Option<String>) -> Result<study::Active, String> {
    let mut t = state.timer.lock().map_err(|_| "timer lock poisoned")?;
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    if t.current.is_some() {
        return Err("a study timer is already running; stop it first".into());
    }
    let a = study::begin(&conn, &label, campaign_id.as_deref(), task_id.as_deref())?;
    t.start(a.clone());
    Ok(a)
}

#[tauri::command]
fn study_timer_pause(state: State<AppState>, paused: bool) -> Result<Option<study::Active>, String> {
    let mut t = state.timer.lock().map_err(|_| "timer lock poisoned")?;
    if let Some(a) = t.current.as_mut() {
        a.paused = paused;
        a.state = if paused { "paused".into() } else { "active".into() };
    }
    Ok(t.current.clone())
}

#[tauri::command]
fn study_timer_stop(state: State<AppState>) -> Result<Option<study::Session>, String> {
    let mut t = state.timer.lock().map_err(|_| "timer lock poisoned")?;
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    let Some(a) = t.current.as_ref() else { return Ok(None) };
    study::save(&conn, a, true)?;
    let id = a.id;
    t.current = None;
    t.last_tick = None;
    study::session_by_id(&conn, id)
}

#[tauri::command]
fn study_sessions(state: State<AppState>, days: u32) -> Result<Vec<study::Session>, String> {
    study::sessions(&*state.db.lock().map_err(|_| "database lock poisoned")?, days)
}

#[tauri::command]
fn study_add_manual(state: State<AppState>, day: String, minutes: u32, label: String, campaign_id: Option<String>, task_id: Option<String>) -> Result<i64, String> {
    study::add_manual(&*state.db.lock().map_err(|_| "database lock poisoned")?, &day, minutes, &label, campaign_id.as_deref(), task_id.as_deref())
}

#[tauri::command]
fn study_edit_session(state: State<AppState>, id: i64, minutes: u32, label: String) -> Result<(), String> {
    study::edit_minutes(&*state.db.lock().map_err(|_| "database lock poisoned")?, id, minutes, &label)
}

#[tauri::command]
fn study_delete_session(state: State<AppState>, id: i64) -> Result<(), String> {
    study::delete_session(&*state.db.lock().map_err(|_| "database lock poisoned")?, id)
}

#[tauri::command]
fn study_daily_totals(state: State<AppState>, days: u32) -> Result<Vec<study::DayTotals>, String> {
    study::daily_totals(&*state.db.lock().map_err(|_| "database lock poisoned")?, days)
}

#[tauri::command]
fn study_notes(state: State<AppState>, campaign_id: Option<String>, chapter_id: Option<String>, search: String) -> Result<Vec<study::Note>, String> {
    study::list_notes(&*state.db.lock().map_err(|_| "database lock poisoned")?, campaign_id.as_deref(), chapter_id.as_deref(), &search)
}

#[tauri::command]
fn study_note_save(state: State<AppState>, id: Option<i64>, campaign_id: String, chapter_id: Option<String>, kind: String, title: String, body: String) -> Result<i64, String> {
    study::save_note(&*state.db.lock().map_err(|_| "database lock poisoned")?, id, &campaign_id, chapter_id.as_deref(), &kind, &title, &body)
}

#[tauri::command]
fn study_note_delete(state: State<AppState>, id: i64) -> Result<(), String> {
    study::delete_note(&*state.db.lock().map_err(|_| "database lock poisoned")?, id)
}

#[tauri::command]
fn study_plan(state: State<AppState>, from: String, to: String) -> Result<Vec<study::PlanItem>, String> {
    study::plan_between(&*state.db.lock().map_err(|_| "database lock poisoned")?, &from, &to)
}

#[tauri::command]
fn study_plan_missed(state: State<AppState>, today: String) -> Result<Vec<study::PlanItem>, String> {
    study::missed(&*state.db.lock().map_err(|_| "database lock poisoned")?, &today)
}

#[tauri::command]
fn study_plan_add(state: State<AppState>, day: String, title: String, minutes: u32, campaign_id: Option<String>, task_id: Option<String>) -> Result<i64, String> {
    study::add_plan(&*state.db.lock().map_err(|_| "database lock poisoned")?, &day, &title, minutes, campaign_id.as_deref(), task_id.as_deref())
}

#[tauri::command]
fn study_plan_status(state: State<AppState>, id: i64, status: String) -> Result<(), String> {
    study::set_plan_status(&*state.db.lock().map_err(|_| "database lock poisoned")?, id, &status)
}

#[tauri::command]
fn study_plan_move(state: State<AppState>, id: i64, day: String) -> Result<(), String> {
    study::move_plan(&*state.db.lock().map_err(|_| "database lock poisoned")?, id, &day)
}

#[tauri::command]
fn study_plan_delete(state: State<AppState>, id: i64) -> Result<(), String> {
    study::delete_plan(&*state.db.lock().map_err(|_| "database lock poisoned")?, id)
}

/// Once a second the running timer sorts the elapsed whole seconds into active, idle or locked time (a gap over `MAX_STEP_SECS`,
/// such as a sleeping computer, is capped) and saves about every 30 seconds. A normal exit saves once more.
fn run_timer_thread(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut ticks = 0u32;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(1));
            let state = app.state::<AppState>();
            let Ok(mut t) = state.timer.lock() else { continue };
            if t.current.is_none() { ticks = 0; t.last_tick = None; continue }
            let (idle, locked) = study::system_idle_and_locked();
            if !t.advance(std::time::Instant::now(), study::classify(idle, locked, study::IDLE_AFTER_SECS)) { continue }
            ticks += 1;
            if ticks % 30 == 0 {
                if let (Some(a), Ok(conn)) = (t.current.as_ref(), state.db.lock()) {
                    let _ = study::save(&conn, a, false);
                }
            }
        }
    });
}


// ---------- Mentor practice quiz and report export ----------

/// A practice quiz from knowledge checks already finished. Nothing is recorded and no XP is awarded.
#[tauri::command]
fn mentor_quiz(state: State<AppState>, campaign_id: String, count: u32, seed: u64) -> Result<Vec<serde_json::Value>, String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    let c = library::get_campaign(&conn, &campaign_id, None)?.ok_or("unknown campaign")?;
    mentor::quiz(&conn, &c, count as usize, seed)
}

#[tauri::command]
fn mentor_quiz_grade(state: State<AppState>, campaign_id: String, answers: BTreeMap<String, serde_json::Value>) -> Result<BTreeMap<String, bool>, String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    let c = library::get_campaign(&conn, &campaign_id, None)?.ok_or("unknown campaign")?;
    mentor::grade(&conn, &c, &answers)
}

/// Save a report the interface has built (text, markdown or csv) to a file the owner picks. Plain text only, size-capped.
#[tauri::command]
async fn export_report_file(app: tauri::AppHandle, name: String, ext: String, contents: String) -> Result<bool, String> {
    if !matches!(ext.as_str(), "md" | "csv" | "txt" | "json") {
        return Err("unsupported report type".into());
    }
    if contents.len() > 2_000_000 {
        return Err("the report is too large".into());
    }
    let stem: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).take(60).collect();
    let stem = if stem.is_empty() { "report".to_string() } else { stem };
    let Some(file) = app.dialog().file().add_filter("Report", &[ext.as_str()]).set_file_name(format!("{stem}.{ext}")).blocking_save_file() else { return Ok(false) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Save a picture the interface drew (a certificate or an achievement card) to a place the owner picks. PNG only, size-checked.
#[tauri::command]
async fn export_png_file(app: tauri::AppHandle, name: String, bytes: Vec<u8>) -> Result<bool, String> {
    certificate::check_png(&bytes)?;
    let stem = certificate::safe_stem(&name);
    // Tests (debug builds and sandbox sessions only) name a folder in an environment variable instead of using the dialog.
    if test_hooks() {
        if let Some(dir) = std::env::var("MYJOURNEY_TEST_PNG_DIR").ok().filter(|d| !d.is_empty()) {
            // Only a folder under the system temp folder is accepted, as for the sandbox root.
            let dir = std::fs::canonicalize(&dir).map_err(|e| format!("test folder: {e}"))?;
            let temp = std::fs::canonicalize(std::env::temp_dir()).map_err(|e| e.to_string())?;
            if !dir.starts_with(&temp) {
                return Err("the test folder must be under the system temp folder".into());
            }
            std::fs::write(dir.join(format!("{stem}.png")), &bytes).map_err(|e| e.to_string())?;
            return Ok(true);
        }
    }
    let Some(file) = app.dialog().file().add_filter("PNG picture", &["png"]).set_file_name(format!("{stem}.png")).blocking_save_file() else { return Ok(false) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn complete_first_run(state: State<AppState>) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    db::mark_first_run_done(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_fullscreen(window: tauri::WebviewWindow, state: State<AppState>, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())?;
    let conn = state.db.lock().map_err(|_| "database lock poisoned")?;
    db::set_setting(&conn, "display.fullscreen", if on { "true" } else { "false" })
}

#[tauri::command]
fn is_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    window.is_fullscreen().map_err(|e| e.to_string())
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}


// ---------- campaigns ----------

fn lock<'a>(state: &'a State<AppState>) -> Result<std::sync::MutexGuard<'a, Connection>, String> {
    state.db.lock().map_err(|_| "database lock poisoned".to_string())
}

#[tauri::command]
fn validate_campaign(json: String) -> Result<campaign::Summary, Vec<String>> {
    campaign::parse_and_validate(&json).map(|c| campaign::summarize(&c))
}

#[tauri::command]
fn import_campaign(state: State<AppState>, json: String) -> Result<campaign::Summary, Vec<String>> {
    let conn = state.db.lock().map_err(|_| vec!["database lock poisoned".to_string()])?;
    library::import_campaign(&conn, &json)
}

#[tauri::command]
fn list_campaigns(state: State<AppState>) -> Result<Vec<campaign::Summary>, String> {
    library::list_campaigns(&*lock(&state)?).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_campaign(state: State<AppState>, id: String, version: Option<u32>) -> Result<Option<campaign::Campaign>, String> {
    // The interface never receives hidden test cases, accepted answers or hints: only the task summary survives.
    // (The owner can still read the manifest through the Campaign Editor export; this prevents accidental spoilers.)
    let mut c = library::get_campaign(&*lock(&state)?, &id, version)?;
    if let Some(c) = c.as_mut() {
        for t in &mut c.tasks {
            t.assessment.params = t.assessment.params.take().and_then(|p| p.get("summary").cloned()).map(|s| serde_json::json!({ "summary": s }));
        }
    }
    Ok(c)
}

/// Opens a file picker (Rust side) and imports the chosen manifest. Returns None if cancelled.
#[tauri::command]
async fn import_campaign_file(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<campaign::Summary>, Vec<String>> {
    let Some(file) = app.dialog().file().add_filter("Campaign manifest", &["json"]).blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| vec![e.to_string()])?;
    let meta = std::fs::metadata(&path).map_err(|e| vec![e.to_string()])?;
    if meta.len() as usize > campaign::MAX_MANIFEST_BYTES {
        return Err(vec!["manifest is too large".into()]);
    }
    let json = std::fs::read_to_string(&path).map_err(|e| vec![format!("cannot read file as UTF-8 text: {e}")])?;
    let conn = state.db.lock().map_err(|_| vec!["database lock poisoned".to_string()])?;
    library::import_campaign(&conn, &json).map(Some)
}

/// Opens a save dialog (Rust side) and writes the campaign manifest. Returns false if cancelled.
#[tauri::command]
async fn export_campaign_file(app: tauri::AppHandle, state: State<'_, AppState>, id: String) -> Result<bool, String> {
    let c = library::get_campaign(&*lock(&state)?, &id, None)?.ok_or("campaign not found")?;
    let json = serde_json::to_string_pretty(&c).map_err(|e| e.to_string())?;
    let Some(file) = app.dialog().file().add_filter("Campaign manifest", &["json"]).set_file_name(format!("{}.campaign.json", c.id)).blocking_save_file() else { return Ok(false) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn campaign_json(state: State<AppState>, id: String) -> Result<String, String> {
    let c = library::get_campaign(&*lock(&state)?, &id, None)?.ok_or("campaign not found")?;
    serde_json::to_string_pretty(&c).map_err(|e| e.to_string())
}

// ---------- desktop shortcut ----------

#[tauri::command]
async fn shortcut_status() -> Result<shortcut::Status, String> {
    tauri::async_runtime::spawn_blocking(shortcut::status).await.map_err(|e| e.to_string())
}

/// Re-create the "My Journey" desktop shortcut (explicit click only).
#[tauri::command]
async fn shortcut_repair() -> Result<shortcut::Status, String> {
    tauri::async_runtime::spawn_blocking(shortcut::repair).await.map_err(|e| e.to_string())?
}

// ---------- save export / import ----------

/// Save dialog (Rust side), then write the save archive. Returns what was saved, or None if cancelled.
#[tauri::command]
async fn save_export_file(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<savegame::Summary>, String> {
    let Some(file) = app.dialog().file().add_filter("My Journey save", &["zip"]).set_file_name("my-journey-save.zip").blocking_save_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let conn = lock(&state)?;
    savegame::export(&conn, &state.data_root, &path).map(Some)
}

/// Pick a save, validate it completely and return a preview. Nothing is replaced until `save_apply_import`.
#[tauri::command]
async fn save_pick_import(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<savegame::Preview>, String> {
    let Some(file) = app.dialog().file().add_filter("My Journey save", &["zip"]).blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    stage_save(&state, &path).map(Some)
}

fn stage_save(state: &State<AppState>, path: &std::path::Path) -> Result<savegame::Preview, String> {
    *state.pending_import.lock().map_err(|_| "lock poisoned".to_string())? = None;
    let staged = savegame::stage(path, &state.data_root)?;
    let preview = savegame::preview(&*lock(state)?, &state.data_root, &staged)?;
    *state.pending_import.lock().map_err(|_| "lock poisoned".to_string())? = Some(staged);
    Ok(preview)
}

/// Replace the profile with the previewed save. The caller must present the archive hash it was shown.
#[tauri::command]
fn save_apply_import(state: State<AppState>, archive_sha256: String) -> Result<String, String> {
    let staged = state.pending_import.lock().map_err(|_| "lock poisoned".to_string())?.take().ok_or("there is no save waiting to be imported")?;
    if staged.archive_sha256 != archive_sha256 {
        return Err("the save changed since it was previewed; pick it again".into());
    }
    let timer = state.timer.lock().map_err(|_| "timer lock poisoned".to_string())?;
    if timer.current.is_some() {
        *state.pending_import.lock().map_err(|_| "lock poisoned".to_string())? = Some(staged);
        return Err("a study timer is running: stop it before importing a save".into());
    }
    let mut conn = state.db.lock().map_err(|_| "database lock poisoned".to_string())?;
    let backup = savegame::apply(&mut conn, &state.data_root, &staged)?;
    Ok(backup.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())
}

#[tauri::command]
fn save_cancel_import(state: State<AppState>) {
    if let Ok(mut g) = state.pending_import.lock() {
        *g = None;
    }
}

/// Test-only: export to a path without a dialog. Absent from release builds.
#[tauri::command]
fn debug_save_export(state: State<AppState>, path: String) -> Result<savegame::Summary, String> {
    if !test_hooks() {
        return Err("not available".into());
    }
    savegame::export(&*lock(&state)?, &state.data_root, std::path::Path::new(&path))
}

/// Test-only: stage a save by path without a dialog. Absent from release builds.
#[tauri::command]
fn debug_save_stage(state: State<AppState>, path: String) -> Result<savegame::Preview, String> {
    if !test_hooks() {
        return Err("not available".into());
    }
    stage_save(&state, std::path::Path::new(&path))
}

// ---------- books and reader ----------

#[tauri::command]
fn get_book(state: State<AppState>, id: String) -> Result<Option<library::BookInfo>, String> {
    library::get_book(&*lock(&state)?, &id)
}

/// Pick a PDF with a Rust-side dialog and register (or re-link) it for the campaign `id`.
#[tauri::command]
async fn pick_book(app: tauri::AppHandle, state: State<'_, AppState>, id: String, title: String) -> Result<Option<library::BookInfo>, String> {
    let Some(file) = app.dialog().file().add_filter("PDF", &["pdf"]).blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    library::register_book(&*lock(&state)?, &id, &title, &path).map(Some)
}

/// Test-only: register a book by path without a dialog. Absent from release builds.
#[tauri::command]
fn debug_register_book(state: State<AppState>, id: String, title: String, path: String) -> Result<library::BookInfo, String> {
    if !test_hooks() {
        return Err("not available".into());
    }
    library::register_book(&*lock(&state)?, &id, &title, std::path::Path::new(&path))
}

/// Test-only: how much of the book the protocol has served. Absent from release builds.
#[tauri::command]
fn debug_book_stats() -> Result<(u64, u64), String> {
    use std::sync::atomic::Ordering;
    if !test_hooks() {
        return Err("not available".into());
    }
    Ok((library::SERVED_BYTES.load(Ordering::Relaxed), library::SERVED_REQUESTS.load(Ordering::Relaxed)))
}

#[tauri::command]
fn set_book_pages(state: State<AppState>, id: String, pages: i64) -> Result<(), String> {
    library::set_book_pages(&*lock(&state)?, &id, pages)
}

#[tauri::command]
fn get_reader_state(state: State<AppState>, id: String) -> Result<library::ReaderState, String> {
    library::get_reader_state(&*lock(&state)?, &id)
}

#[tauri::command]
fn save_reader_state(state: State<AppState>, id: String, page: i64, zoom: f64, fit: String) -> Result<(), String> {
    library::save_reader_state(&*lock(&state)?, &id, page, zoom, &fit)
}

#[tauri::command]
fn last_read(state: State<AppState>) -> Result<Option<library::LastRead>, String> {
    library::last_read(&*lock(&state)?)
}

#[tauri::command]
fn list_bookmarks(state: State<AppState>, id: String) -> Result<Vec<library::Bookmark>, String> {
    library::list_bookmarks(&*lock(&state)?, &id)
}

#[tauri::command]
fn toggle_bookmark(state: State<AppState>, id: String, page: i64, label: String) -> Result<bool, String> {
    library::toggle_bookmark(&*lock(&state)?, &id, page, &label)
}

#[tauri::command]
fn list_notes(state: State<AppState>, id: String) -> Result<Vec<library::PageNote>, String> {
    library::list_notes(&*lock(&state)?, &id)
}

#[tauri::command]
fn save_note(state: State<AppState>, id: String, page: i64, note: String) -> Result<(), String> {
    library::save_note(&*lock(&state)?, &id, page, &note)
}

fn book_response(app: &tauri::AppHandle, request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{header, Response, StatusCode};
    let build = |status: StatusCode| {
        Response::builder()
            .status(status)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Content-Range, Accept-Ranges, Content-Length")
            .header(header::ACCEPT_RANGES, "bytes")
            .header("X-Content-Type-Options", "nosniff")
    };
    if request.method() == tauri::http::Method::OPTIONS {
        return build(StatusCode::NO_CONTENT).body(Vec::new()).unwrap();
    }
    if request.method() != tauri::http::Method::GET {
        return build(StatusCode::METHOD_NOT_ALLOWED).body(Vec::new()).unwrap();
    }
    let id = request.uri().path().trim_start_matches('/');
    let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok());
    let state = app.state::<AppState>();
    // Resolve the path under the lock, then read the file after releasing it.
    let path = match state.db.lock() {
        Ok(conn) => library::book_path(&conn, id),
        Err(_) => return build(StatusCode::INTERNAL_SERVER_ERROR).body(Vec::new()).unwrap(),
    };
    let served = match path {
        Some(p) => library::read_range_at(&p, range),
        None => Err(library::ServeError::NotFound),
    };
    match served {
        Ok(r) => build(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, "application/pdf")
            .header(header::CONTENT_RANGE, format!("bytes {}-{}/{}", r.start, r.end, r.total))
            .header(header::CONTENT_LENGTH, r.bytes.len())
            .body(r.bytes)
            .unwrap(),
        Err(library::ServeError::NotFound) => build(StatusCode::NOT_FOUND).body(Vec::new()).unwrap(),
        Err(library::ServeError::Unsatisfiable(total)) => {
            build(StatusCode::RANGE_NOT_SATISFIABLE).header(header::CONTENT_RANGE, format!("bytes */{total}")).body(Vec::new()).unwrap()
        }
        Err(library::ServeError::Io) => build(StatusCode::INTERNAL_SERVER_ERROR).body(Vec::new()).unwrap(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("book", |ctx, request| book_response(ctx.app_handle(), &request))
        .register_uri_scheme_protocol("mjvideo", |_ctx, request| browser::video_response(&request))
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // Test overrides exist only in debug builds so a release build can never be redirected.
            let sandbox = sandbox_root()?;
            let _ = SANDBOX.set(sandbox.is_some());
            let test_dir = if cfg!(debug_assertions) { std::env::var("MYJOURNEY_DATA_DIR").ok().filter(|d| !d.is_empty()) } else { None };
            let windowed_test = (cfg!(debug_assertions) && std::env::var("MYJOURNEY_WINDOWED").is_ok()) || sandbox.is_some();
            let dir = match (&sandbox, test_dir) {
                (Some(root), _) => root.join("profile"),
                (None, Some(d)) => std::path::PathBuf::from(d),
                (None, None) => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&dir)?;
            // Before any schema update the database is backed up (verified, uniquely named) into <profile folder>\backups; if that fails the
            // update is not attempted and the error says how to recover.
            let conn = db::open_with_backup(&dir.join("journey.db"), &dir.join("backups"))?;
            // Restore the saved display mode (default: fullscreen, the owner can toggle it any time).
            let fullscreen = !windowed_test
                && db::all_settings(&conn)?
                    .get("display.fullscreen")
                    .map(|v| v == "true")
                    .unwrap_or(true);
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_fullscreen(fullscreen);
            }
            // Test overrides exist only in debug builds. The real default is the owner-approved data root.
            let data_root = match &sandbox {
                Some(root) => root.join("data"),
                None => if cfg!(debug_assertions) { std::env::var("MYJOURNEY_WORK_DIR").ok().filter(|d| !d.is_empty()) } else { None }
                    .map(std::path::PathBuf::from)
                    .unwrap_or_else(|| std::path::PathBuf::from(r"C:\Journey\My Journey Data")),
            };
            std::fs::create_dir_all(&data_root)?;
            let _ = study::recover_orphans(&conn); // a session cut short by a crash ends where it was last saved
            app.manage(AppState { db: Mutex::new(conn), data_root, busy: Mutex::new(()), cancel: std::sync::atomic::AtomicBool::new(false), terminals: Default::default(), pending_import: Mutex::new(None), timer: Default::default() });
            run_timer_thread(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_profile,
            get_settings,
            set_setting,
            complete_first_run,
            progress_overview,
            lesson_set_watched,
            reading_set_done,
            lesson_open,
            research_open,
            shop_state,
            shop_buy,
            shop_equip,
            story_cards,
            story_card_save,
            story_card_delete,
            story_import_pick,
            story_import_commit,
            debug_story_preview,
            video_open,
            debug_research_open,
            study_timer_status,
            study_timer_start,
            study_timer_pause,
            study_timer_stop,
            study_sessions,
            study_add_manual,
            study_edit_session,
            study_delete_session,
            study_daily_totals,
            study_notes,
            study_note_save,
            study_note_delete,
            study_plan,
            study_plan_missed,
            study_plan_add,
            study_plan_status,
            study_plan_move,
            study_plan_delete,
            mentor_quiz,
            mentor_quiz_grade,
            export_report_file,
            export_png_file,
            set_fullscreen,
            is_fullscreen,
            quit_app,
            validate_campaign,
            import_campaign,
            list_campaigns,
            get_campaign,
            import_campaign_file,
            export_campaign_file,
            campaign_json,
            app_mode,
            shortcut_status,
            shortcut_repair,
            save_export_file,
            save_pick_import,
            save_apply_import,
            save_cancel_import,
            debug_save_export,
            debug_save_stage,
            get_book,
            pick_book,
            debug_register_book,
            debug_book_stats,
            set_book_pages,
            get_reader_state,
            save_reader_state,
            last_read,
            list_bookmarks,
            toggle_bookmark,
            list_notes,
            save_note,
            studio::studio_open_task,
            studio::studio_task_views,
            studio::task_states,
            studio::studio_list_files,
            studio::studio_read_file,
            studio::studio_write_file,
            studio::studio_cancel,
            studio::studio_build,
            studio::studio_run,
            studio::studio_check,
            studio::knowledge_questions,
            studio::knowledge_check,
            studio::task_self_assess,
            studio::task_hint,
            studio::task_reference,
            studio::task_go_assisted,
            studio::studio_environment,
            studio::studio_open_in_editor,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            git::git_status,
            git::git_init,
            git::git_diff,
            git::git_commit
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<AppState>();
                if let (Ok(t), Ok(conn)) = (state.timer.lock(), state.db.lock()) {
                    if let Some(a) = t.current.as_ref() {
                        let _ = study::save(&conn, a, false);
                    }
                }
            }
        });
}
