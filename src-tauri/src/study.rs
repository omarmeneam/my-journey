//! M6 study tools: the study timer, notes and snippets, the calendar plan and the daily totals behind the reports.
//! Time is only ever measured by the timer (while it runs, with idle and locked time kept apart) or typed by the owner and
//! labelled as such. Nothing here awards XP or currency. Key presses and window titles are never read: the only system facts
//! used are "seconds since the last input" and "is the workstation locked".

use rusqlite::{params, Connection};
use serde::Serialize;

/// No input for this long counts as idle (the timer keeps running but stops counting active time).
pub const IDLE_AFTER_SECS: u64 = 300;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tick {
    Active,
    Idle,
    Locked,
}

pub fn classify(idle_secs: u64, locked: bool, idle_after: u64) -> Tick {
    if locked {
        Tick::Locked
    } else if idle_secs >= idle_after {
        Tick::Idle
    } else {
        Tick::Active
    }
}

/// `(seconds since the last keyboard or mouse input, workstation is locked)`. Both are system-wide counters, not content.
#[cfg(windows)]
pub fn system_idle_and_locked() -> (u64, bool) {
    use windows_sys::Win32::System::StationsAndDesktops::{CloseDesktop, OpenInputDesktop};
    use windows_sys::Win32::System::SystemInformation::GetTickCount64;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    unsafe {
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        let idle = if GetLastInputInfo(&mut info) != 0 { (GetTickCount64() as u32).wrapping_sub(info.dwTime) as u64 / 1000 } else { 0 };
        // The input desktop cannot be opened while the workstation is locked (the secure desktop is showing).
        let desk = OpenInputDesktop(0, 0, 0x0100 /* DESKTOP_SWITCHDESKTOP */);
        let locked = desk.is_null();
        if !locked {
            CloseDesktop(desk);
        }
        (idle, locked)
    }
}
#[cfg(not(windows))]
pub fn system_idle_and_locked() -> (u64, bool) {
    (0, false)
}

// ---------- the running timer ----------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Active {
    pub id: i64,
    pub started_at: String,
    pub label: String,
    pub campaign_id: Option<String>,
    pub task_id: Option<String>,
    pub paused: bool,
    pub active_seconds: u64,
    pub idle_seconds: u64,
    pub locked_seconds: u64,
    pub state: String,
}

impl Active {
    /// Account `secs` seconds of wall time as one kind of time. Paused time is not counted at all.
    pub fn apply(&mut self, tick: Tick, secs: u64) {
        if self.paused {
            self.state = "paused".into();
            return;
        }
        match tick {
            Tick::Active => {
                self.active_seconds += secs;
                self.state = "active".into();
            }
            Tick::Idle => {
                self.idle_seconds += secs;
                self.state = "idle".into();
            }
            Tick::Locked => {
                self.locked_seconds += secs;
                self.state = "locked".into();
            }
        }
    }
}

#[derive(Default)]
pub struct Timer {
    pub current: Option<Active>,
    /// When time was last accounted. Real elapsed time is used, so a short session is not rounded down to nothing.
    pub last_tick: Option<std::time::Instant>,
}

/// The most wall time one accounting step may credit. A computer that was asleep must not turn into hours of study.
pub const MAX_STEP_SECS: u64 = 10;

impl Timer {
    pub fn start(&mut self, a: Active) {
        self.current = Some(a);
        self.last_tick = Some(std::time::Instant::now());
    }
    /// Credit the whole seconds since the last step to the running session (capped), keeping the fractional remainder.
    pub fn advance(&mut self, now: std::time::Instant, tick: Tick) -> bool {
        let Some(a) = self.current.as_mut() else { self.last_tick = None; return false };
        let last = self.last_tick.unwrap_or(now);
        let secs = now.saturating_duration_since(last).as_secs();
        if secs == 0 {
            return false;
        }
        a.apply(tick, secs.min(MAX_STEP_SECS));
        self.last_tick = Some(last + std::time::Duration::from_secs(secs));
        true
    }
}

fn clean(s: &str, max: usize) -> String {
    s.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect::<String>().trim().to_string()
}

fn opt_id(s: Option<&str>) -> Result<Option<String>, String> {
    match s {
        None | Some("") => Ok(None),
        Some(v) if v.len() <= 120 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) => Ok(Some(v.to_string())),
        Some(_) => Err("invalid identifier".into()),
    }
}

/// Open a session. Any session left open (a crash, a forgotten timer) is closed first at the time it was last saved.
pub fn begin(conn: &Connection, label: &str, campaign: Option<&str>, task: Option<&str>) -> Result<Active, String> {
    recover_orphans(conn)?;
    let (campaign, task) = (opt_id(campaign)?, opt_id(task)?);
    let label = clean(label, 120);
    conn.execute(
        "INSERT INTO study_sessions (started_at, updated_at, campaign_id, task_id, label, source) VALUES (datetime('now'), datetime('now'), ?1, ?2, ?3, 'observed')",
        params![campaign, task, label],
    )
    .map_err(|e| e.to_string())?;
    let id = conn.last_insert_rowid();
    let started_at: String = conn.query_row("SELECT started_at FROM study_sessions WHERE id = ?1", params![id], |r| r.get(0)).map_err(|e| e.to_string())?;
    Ok(Active { id, started_at, label, campaign_id: campaign, task_id: task, paused: false, active_seconds: 0, idle_seconds: 0, locked_seconds: 0, state: "active".into() })
}

/// Save the running totals; `end` also closes the session.
pub fn save(conn: &Connection, a: &Active, end: bool) -> Result<(), String> {
    let sql = if end {
        "UPDATE study_sessions SET active_seconds = ?2, idle_seconds = ?3, locked_seconds = ?4, updated_at = datetime('now'), ended_at = datetime('now') WHERE id = ?1"
    } else {
        "UPDATE study_sessions SET active_seconds = ?2, idle_seconds = ?3, locked_seconds = ?4, updated_at = datetime('now') WHERE id = ?1"
    };
    conn.execute(sql, params![a.id, a.active_seconds as i64, a.idle_seconds as i64, a.locked_seconds as i64]).map_err(|e| e.to_string())?;
    Ok(())
}

/// A session with no end time when the app starts was cut short: it ends where it was last saved.
pub fn recover_orphans(conn: &Connection) -> Result<usize, String> {
    conn.execute("UPDATE study_sessions SET ended_at = updated_at WHERE ended_at IS NULL", []).map_err(|e| e.to_string())
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: i64,
    pub day: String,
    pub started_at: String,
    pub label: String,
    pub campaign_id: Option<String>,
    pub task_id: Option<String>,
    pub source: String,
    pub active_seconds: i64,
    pub idle_seconds: i64,
    pub locked_seconds: i64,
    pub edited: bool,
    pub open: bool,
}

pub fn add_manual(conn: &Connection, day: &str, minutes: u32, label: &str, campaign: Option<&str>, task: Option<&str>) -> Result<i64, String> {
    if !crate::db::is_iso_date(day) {
        return Err("the day must be a real date (YYYY-MM-DD)".into());
    }
    if !(1..=24 * 60).contains(&minutes) {
        return Err("minutes must be between 1 and 1440".into());
    }
    let (campaign, task) = (opt_id(campaign)?, opt_id(task)?);
    conn.execute(
        "INSERT INTO study_sessions (started_at, ended_at, updated_at, campaign_id, task_id, label, source, active_seconds) VALUES (datetime(?1 || ' 12:00:00', 'utc'), datetime(?1 || ' 12:00:00', 'utc'), datetime('now'), ?2, ?3, ?4, 'manual', ?5)",
        params![day, campaign, task, clean(label, 120), minutes as i64 * 60],
    )
    .map_err(|e| e.to_string())?;
    Ok(conn.last_insert_rowid())
}

/// Correct the time of a finished session. It stays visible as edited.
pub fn edit_minutes(conn: &Connection, id: i64, minutes: u32, label: &str) -> Result<(), String> {
    if minutes > 24 * 60 {
        return Err("minutes must be between 0 and 1440".into());
    }
    let n = conn
        .execute("UPDATE study_sessions SET active_seconds = ?2, label = ?3, edited = 1 WHERE id = ?1 AND ended_at IS NOT NULL", params![id, minutes as i64 * 60, clean(label, 120)])
        .map_err(|e| e.to_string())?;
    if n == 0 { Err("no finished session with that id".into()) } else { Ok(()) }
}

pub fn delete_session(conn: &Connection, id: i64) -> Result<(), String> {
    conn.execute("DELETE FROM study_sessions WHERE id = ?1 AND ended_at IS NOT NULL", params![id]).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn sessions(conn: &Connection, days: u32) -> Result<Vec<Session>, String> {
    let days = days.clamp(1, 366);
    let mut stmt = conn
        .prepare(
            "SELECT id, date(started_at, 'localtime'), started_at, label, campaign_id, task_id, source, active_seconds, idle_seconds, locked_seconds, edited, ended_at IS NULL
             FROM study_sessions WHERE date(started_at, 'localtime') >= date('now', 'localtime', ?1) ORDER BY started_at DESC, id DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![format!("-{} days", days - 1)], |r| {
            Ok(Session { id: r.get(0)?, day: r.get(1)?, started_at: r.get(2)?, label: r.get(3)?, campaign_id: r.get(4)?, task_id: r.get(5)?, source: r.get(6)?, active_seconds: r.get(7)?, idle_seconds: r.get(8)?, locked_seconds: r.get(9)?, edited: r.get::<_, i64>(10)? != 0, open: r.get::<_, i64>(11)? != 0 })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

pub fn session_by_id(conn: &Connection, id: i64) -> Result<Option<Session>, String> {
    conn.query_row(
        "SELECT id, date(started_at, 'localtime'), started_at, label, campaign_id, task_id, source, active_seconds, idle_seconds, locked_seconds, edited, ended_at IS NULL FROM study_sessions WHERE id = ?1",
        params![id],
        |r| Ok(Session { id: r.get(0)?, day: r.get(1)?, started_at: r.get(2)?, label: r.get(3)?, campaign_id: r.get(4)?, task_id: r.get(5)?, source: r.get(6)?, active_seconds: r.get(7)?, idle_seconds: r.get(8)?, locked_seconds: r.get(9)?, edited: r.get::<_, i64>(10)? != 0, open: r.get::<_, i64>(11)? != 0 }),
    )
    .map(Some)
    .or_else(|e| if e == rusqlite::Error::QueryReturnedNoRows { Ok(None) } else { Err(e.to_string()) })
}

// ---------- notes and snippets ----------

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: i64,
    pub campaign_id: String,
    pub chapter_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub updated_at: String,
}

pub const MAX_NOTE_BYTES: usize = 20_000;

/// Create (id = None) or update a note. Text is stored as typed; it is never executed.
pub fn save_note(conn: &Connection, id: Option<i64>, campaign: &str, chapter: Option<&str>, kind: &str, title: &str, body: &str) -> Result<i64, String> {
    if !matches!(kind, "note" | "snippet") {
        return Err("kind must be note or snippet".into());
    }
    let campaign = opt_id(Some(campaign))?.ok_or("a campaign is required")?;
    let chapter = opt_id(chapter)?;
    let title = clean(title, 120);
    if title.is_empty() {
        return Err("give the note a title".into());
    }
    if body.len() > MAX_NOTE_BYTES {
        return Err(format!("a note can hold at most {MAX_NOTE_BYTES} bytes"));
    }
    match id {
        Some(id) => {
            let n = conn
                .execute("UPDATE study_notes SET campaign_id = ?2, chapter_id = ?3, kind = ?4, title = ?5, body = ?6, updated_at = datetime('now') WHERE id = ?1", params![id, campaign, chapter, kind, title, body])
                .map_err(|e| e.to_string())?;
            if n == 0 { Err("no note with that id".into()) } else { Ok(id) }
        }
        None => {
            conn.execute("INSERT INTO study_notes (campaign_id, chapter_id, kind, title, body) VALUES (?1, ?2, ?3, ?4, ?5)", params![campaign, chapter, kind, title, body]).map_err(|e| e.to_string())?;
            Ok(conn.last_insert_rowid())
        }
    }
}

pub fn delete_note(conn: &Connection, id: i64) -> Result<(), String> {
    conn.execute("DELETE FROM study_notes WHERE id = ?1", params![id]).map_err(|e| e.to_string())?;
    Ok(())
}

/// All notes, newest first, optionally narrowed to a chapter or to a text search (case-insensitive, in title and body).
pub fn list_notes(conn: &Connection, campaign: Option<&str>, chapter: Option<&str>, search: &str) -> Result<Vec<Note>, String> {
    let (campaign, chapter) = (opt_id(campaign)?, opt_id(chapter)?);
    let like = format!("%{}%", search.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
    let mut stmt = conn
        .prepare(
            "SELECT id, campaign_id, chapter_id, kind, title, body, updated_at FROM study_notes
             WHERE (?1 IS NULL OR campaign_id = ?1) AND (?2 IS NULL OR chapter_id = ?2) AND (title LIKE ?3 ESCAPE '\\' OR body LIKE ?3 ESCAPE '\\')
             ORDER BY updated_at DESC, id DESC LIMIT 500",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![campaign, chapter, like], |r| Ok(Note { id: r.get(0)?, campaign_id: r.get(1)?, chapter_id: r.get(2)?, kind: r.get(3)?, title: r.get(4)?, body: r.get(5)?, updated_at: r.get(6)? }))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

// ---------- calendar plan ----------

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub id: i64,
    pub day: String,
    pub title: String,
    pub minutes: i64,
    pub campaign_id: Option<String>,
    pub task_id: Option<String>,
    pub status: String,
}

pub fn add_plan(conn: &Connection, day: &str, title: &str, minutes: u32, campaign: Option<&str>, task: Option<&str>) -> Result<i64, String> {
    if !crate::db::is_iso_date(day) {
        return Err("the day must be a real date (YYYY-MM-DD)".into());
    }
    let title = clean(title, 120);
    if title.is_empty() {
        return Err("give the plan item a title".into());
    }
    if minutes > 24 * 60 {
        return Err("minutes must be between 0 and 1440".into());
    }
    let (campaign, task) = (opt_id(campaign)?, opt_id(task)?);
    conn.execute("INSERT INTO plan_items (day, title, minutes, campaign_id, task_id) VALUES (?1, ?2, ?3, ?4, ?5)", params![day, title, minutes as i64, campaign, task]).map_err(|e| e.to_string())?;
    Ok(conn.last_insert_rowid())
}

pub fn set_plan_status(conn: &Connection, id: i64, status: &str) -> Result<(), String> {
    if !matches!(status, "planned" | "done" | "dropped") {
        return Err("status must be planned, done or dropped".into());
    }
    conn.execute("UPDATE plan_items SET status = ?2 WHERE id = ?1", params![id, status]).map_err(|e| e.to_string())?;
    Ok(())
}

/// Catch-up: move an item to another day (back to planned). Nothing is counted against the owner.
pub fn move_plan(conn: &Connection, id: i64, day: &str) -> Result<(), String> {
    if !crate::db::is_iso_date(day) {
        return Err("the day must be a real date (YYYY-MM-DD)".into());
    }
    conn.execute("UPDATE plan_items SET day = ?2, status = 'planned' WHERE id = ?1", params![id, day]).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_plan(conn: &Connection, id: i64) -> Result<(), String> {
    conn.execute("DELETE FROM plan_items WHERE id = ?1", params![id]).map_err(|e| e.to_string())?;
    Ok(())
}

/// Items from `from` to `to` inclusive (both `YYYY-MM-DD`).
pub fn plan_between(conn: &Connection, from: &str, to: &str) -> Result<Vec<PlanItem>, String> {
    if !crate::db::is_iso_date(from) || !crate::db::is_iso_date(to) {
        return Err("the days must be real dates (YYYY-MM-DD)".into());
    }
    let mut stmt = conn.prepare("SELECT id, day, title, minutes, campaign_id, task_id, status FROM plan_items WHERE day BETWEEN ?1 AND ?2 ORDER BY day, id").map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![from, to], |r| Ok(PlanItem { id: r.get(0)?, day: r.get(1)?, title: r.get(2)?, minutes: r.get(3)?, campaign_id: r.get(4)?, task_id: r.get(5)?, status: r.get(6)? }))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// Planned items before `today` that were not done: the catch-up list.
pub fn missed(conn: &Connection, today: &str) -> Result<Vec<PlanItem>, String> {
    if !crate::db::is_iso_date(today) {
        return Err("today must be a real date (YYYY-MM-DD)".into());
    }
    let mut stmt = conn.prepare("SELECT id, day, title, minutes, campaign_id, task_id, status FROM plan_items WHERE day < ?1 AND status = 'planned' ORDER BY day, id").map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![today], |r| Ok(PlanItem { id: r.get(0)?, day: r.get(1)?, title: r.get(2)?, minutes: r.get(3)?, campaign_id: r.get(4)?, task_id: r.get(5)?, status: r.get(6)? }))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

// ---------- daily totals for the reports ----------

#[derive(Debug, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DayTotals {
    pub day: String,
    pub observed_seconds: i64,
    pub manual_seconds: i64,
    pub sessions: i64,
    pub tasks_completed: i64,
    pub attempts: i64,
    pub meaningful_attempts: i64,
}

/// One row per local day for the last `days` days (including days with nothing), oldest first.
pub fn daily_totals(conn: &Connection, days: u32) -> Result<Vec<DayTotals>, String> {
    let days = days.clamp(1, 366);
    let mut out = Vec::new();
    for back in (0..days).rev() {
        let offset = format!("-{back} days");
        let day: String = conn.query_row("SELECT date('now', 'localtime', ?1)", params![offset], |r| r.get(0)).map_err(|e| e.to_string())?;
        let (observed, manual, sessions): (i64, i64, i64) = conn
            .query_row(
                "SELECT COALESCE(SUM(CASE WHEN source = 'observed' THEN active_seconds END), 0), COALESCE(SUM(CASE WHEN source = 'manual' THEN active_seconds END), 0), COUNT(*) FROM study_sessions WHERE date(started_at, 'localtime') = ?1",
                params![day],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(|e| e.to_string())?;
        let tasks: i64 = conn.query_row("SELECT COUNT(*) FROM task_progress WHERE completed_at IS NOT NULL AND date(completed_at, 'localtime') = ?1", params![day], |r| r.get(0)).map_err(|e| e.to_string())?;
        let (attempts, meaningful): (i64, i64) = conn
            .query_row("SELECT COUNT(*), COALESCE(SUM(meaningful), 0) FROM task_attempts WHERE date(created_at, 'localtime') = ?1", params![day], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?;
        out.push(DayTotals { day, observed_seconds: observed, manual_seconds: manual, sessions, tasks_completed: tasks, attempts, meaningful_attempts: meaningful });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }

    #[test]
    fn idle_and_locked_time_are_not_active_time() {
        assert_eq!(classify(10, false, 300), Tick::Active);
        assert_eq!(classify(300, false, 300), Tick::Idle);
        assert_eq!(classify(0, true, 300), Tick::Locked);
        let mut a = Active { id: 1, started_at: String::new(), label: String::new(), campaign_id: None, task_id: None, paused: false, active_seconds: 0, idle_seconds: 0, locked_seconds: 0, state: String::new() };
        a.apply(Tick::Active, 5);
        a.apply(Tick::Idle, 5);
        a.apply(Tick::Locked, 5);
        a.paused = true;
        a.apply(Tick::Active, 5);
        assert_eq!((a.active_seconds, a.idle_seconds, a.locked_seconds, a.state.as_str()), (5, 5, 5, "paused"));
    }

    #[test]
    fn elapsed_time_is_credited_in_whole_seconds_capped_and_never_while_paused() {
        use std::time::{Duration, Instant};
        let c = mem();
        let mut t = Timer::default();
        let t0 = Instant::now();
        t.start(begin(&c, "x", None, None).unwrap());
        t.last_tick = Some(t0);
        assert!(!t.advance(t0 + Duration::from_millis(900), Tick::Active), "under a second credits nothing");
        assert!(t.advance(t0 + Duration::from_millis(2500), Tick::Active));
        assert_eq!(t.current.as_ref().unwrap().active_seconds, 2);
        assert!(t.advance(t0 + Duration::from_secs(3), Tick::Active), "the 0.5 s remainder is kept");
        assert_eq!(t.current.as_ref().unwrap().active_seconds, 3);
        assert!(t.advance(t0 + Duration::from_secs(3 + 3600), Tick::Active), "a long gap (sleep) is capped");
        assert_eq!(t.current.as_ref().unwrap().active_seconds, 3 + MAX_STEP_SECS);
        t.current.as_mut().unwrap().paused = true;
        t.advance(t0 + Duration::from_secs(3 + 3600 + 5), Tick::Active);
        assert_eq!(t.current.as_ref().unwrap().active_seconds, 3 + MAX_STEP_SECS, "paused time is not counted");
    }

    #[test]
    fn a_session_is_saved_ended_and_an_orphan_is_closed_where_it_stopped() {
        let c = mem();
        let mut a = begin(&c, "Chapter 5 practice", Some("csharp-players-guide-5e"), Some("ch05-the-prototype")).unwrap();
        a.apply(Tick::Active, 90);
        save(&c, &a, false).unwrap();
        // the app dies here: the next start closes the open session at its last save
        assert_eq!(recover_orphans(&c).unwrap(), 1);
        let s = sessions(&c, 1).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!((s[0].active_seconds, s[0].source.as_str(), s[0].open, s[0].edited), (90, "observed", false, false));
        // starting a new session also closes a forgotten one
        let first = begin(&c, "a", None, None).unwrap();
        let second = begin(&c, "b", None, None).unwrap();
        assert_ne!(first.id, second.id);
        assert_eq!(sessions(&c, 1).unwrap().iter().filter(|s| s.open).count(), 1);
        assert!(begin(&c, "x", Some("bad id!"), None).is_err());
    }

    #[test]
    fn manual_time_is_labelled_and_edits_are_flagged() {
        let c = mem();
        let id = add_manual(&c, "2026-12-07", 45, "Read chapter 6 on paper", None, None).unwrap();
        assert!(add_manual(&c, "2026-02-30", 10, "", None, None).is_err());
        assert!(add_manual(&c, "2026-12-07", 0, "", None, None).is_err());
        assert!(add_manual(&c, "2026-12-07", 1441, "", None, None).is_err());
        edit_minutes(&c, id, 30, "Read chapter 6").unwrap();
        let (src, secs, edited): (String, i64, i64) = c.query_row("SELECT source, active_seconds, edited FROM study_sessions WHERE id = ?1", params![id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!((src.as_str(), secs, edited), ("manual", 1800, 1));
        let open = begin(&c, "running", None, None).unwrap();
        assert!(edit_minutes(&c, open.id, 5, "").is_err(), "a running session cannot be edited");
        delete_session(&c, id).unwrap();
        assert!(sessions(&c, 366).unwrap().iter().all(|s| s.id != id));
    }

    #[test]
    fn notes_are_validated_searched_and_never_confused_with_sql() {
        let c = mem();
        let a = save_note(&c, None, "csharp-players-guide-5e", Some("ch05"), "note", "Loops", "for vs foreach").unwrap();
        let b = save_note(&c, None, "csharp-players-guide-5e", Some("ch05"), "snippet", "Swap", "(a, b) = (b, a);").unwrap();
        assert!(save_note(&c, None, "csharp-players-guide-5e", None, "essay", "x", "y").is_err());
        assert!(save_note(&c, None, "csharp-players-guide-5e", None, "note", "  ", "y").is_err());
        assert!(save_note(&c, None, "csharp-players-guide-5e", None, "note", "big", &"x".repeat(MAX_NOTE_BYTES + 1)).is_err());
        assert!(save_note(&c, None, "x'; DROP TABLE study_notes; --", None, "note", "t", "b").is_err());
        assert_eq!(list_notes(&c, None, Some("ch05"), "").unwrap().len(), 2);
        assert_eq!(list_notes(&c, None, None, "FOREACH").unwrap().iter().map(|n| n.id).collect::<Vec<_>>(), vec![a]);
        assert_eq!(list_notes(&c, None, None, "100%").unwrap().len(), 0, "a percent sign is a character, not a wildcard");
        save_note(&c, Some(b), "csharp-players-guide-5e", Some("ch06"), "snippet", "Swap tuple", "(x, y) = (y, x);").unwrap();
        assert_eq!(list_notes(&c, None, Some("ch05"), "").unwrap().len(), 1);
        assert!(save_note(&c, Some(9999), "csharp-players-guide-5e", None, "note", "t", "b").is_err());
        delete_note(&c, a).unwrap();
        assert_eq!(list_notes(&c, None, None, "").unwrap().len(), 1);
    }

    #[test]
    fn the_catch_up_list_has_only_unfinished_past_items_and_nothing_is_a_penalty() {
        let c = mem();
        let a = add_plan(&c, "2026-12-01", "Chapter 3", 60, None, None).unwrap();
        let b = add_plan(&c, "2026-12-02", "Chapter 4", 60, None, None).unwrap();
        let _later = add_plan(&c, "2026-12-09", "Chapter 5", 60, None, None).unwrap();
        set_plan_status(&c, b, "done").unwrap();
        let missed_now = missed(&c, "2026-12-07").unwrap();
        assert_eq!(missed_now.iter().map(|p| p.id).collect::<Vec<_>>(), vec![a]);
        move_plan(&c, a, "2026-12-08").unwrap();
        assert!(missed(&c, "2026-12-07").unwrap().is_empty());
        assert_eq!(plan_between(&c, "2026-12-07", "2026-12-10").unwrap().len(), 2);
        assert!(add_plan(&c, "2026-13-01", "x", 1, None, None).is_err());
        assert!(add_plan(&c, "2026-12-01", "", 1, None, None).is_err());
        assert!(set_plan_status(&c, a, "failed").is_err());
        set_plan_status(&c, a, "dropped").unwrap();
        assert!(missed(&c, "2026-12-30").unwrap().iter().all(|p| p.id != a), "a dropped item is not missed");
        delete_plan(&c, a).unwrap();
    }

    #[test]
    fn daily_totals_fill_empty_days_and_keep_observed_and_manual_time_apart() {
        let c = mem();
        let mut a = begin(&c, "x", None, None).unwrap();
        a.apply(Tick::Active, 600);
        a.apply(Tick::Idle, 900);
        save(&c, &a, true).unwrap();
        let today: String = c.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0)).unwrap();
        add_manual(&c, &today, 20, "paper", None, None).unwrap();
        c.execute("INSERT INTO task_attempts (campaign_id, task_id, result, meaningful) VALUES ('c', 't', 'pass', 1), ('c', 't', 'compile-error', 0)", []).unwrap();
        let rows = daily_totals(&c, 7).unwrap();
        assert_eq!(rows.len(), 7);
        let last = rows.last().unwrap();
        assert_eq!((last.day.as_str(), last.observed_seconds, last.manual_seconds, last.sessions, last.attempts, last.meaningful_attempts), (today.as_str(), 600, 1200, 2, 2, 1));
        assert!(rows[..6].iter().all(|r| r.sessions == 0 && r.observed_seconds == 0));
    }
}
