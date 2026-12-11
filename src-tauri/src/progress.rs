//! Task progress: attempts, the hint ladder, boss modes and idempotent completion with a ledger award.
//! Rules (documented in docs/PROGRESSION.md at M4): a hint is available on request once enough meaningful attempts
//! exist, a reference note needs a spoiler confirmation plus 3 meaningful failed attempts, and a boss starts independent
//! and can be switched to assisted (recorded, no XP penalty) after 3 meaningful failed attempts.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;

pub const ASSIST_AFTER_FAILURES: i64 = 3;
/// Book XP needed for one coin of currency.
pub const COINS_PER_XP: u32 = 5;

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskState {
    pub task_id: String,
    pub status: String,
    pub attempts: i64,
    pub failed_attempts: i64,
    pub hints_used: i64,
    pub boss_mode: String,
    pub assisted: bool,
    pub reference_revealed: bool,
    pub completed_at: Option<String>,
}

fn count(conn: &Connection, campaign: &str, task: &str, only_failed: bool) -> rusqlite::Result<i64> {
    let sql = if only_failed {
        "SELECT COUNT(*) FROM task_attempts WHERE campaign_id=?1 AND task_id=?2 AND meaningful=1 AND result <> 'pass'"
    } else {
        "SELECT COUNT(*) FROM task_attempts WHERE campaign_id=?1 AND task_id=?2 AND meaningful=1"
    };
    conn.query_row(sql, params![campaign, task], |r| r.get(0))
}

pub fn state(conn: &Connection, campaign: &str, task: &str) -> Result<TaskState, String> {
    let row = conn
        .query_row(
            "SELECT status, hints_used, boss_mode, assisted, reference_revealed, completed_at FROM task_progress WHERE campaign_id=?1 AND task_id=?2",
            params![campaign, task],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, Option<String>>(5)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let (status, hints_used, boss_mode, assisted, reference, completed_at) = row.unwrap_or(("not-started".into(), 0, "independent".into(), 0, 0, None));
    Ok(TaskState {
        task_id: task.to_string(),
        status,
        attempts: count(conn, campaign, task, false).map_err(|e| e.to_string())?,
        failed_attempts: count(conn, campaign, task, true).map_err(|e| e.to_string())?,
        hints_used,
        boss_mode,
        assisted: assisted != 0,
        reference_revealed: reference != 0,
        completed_at,
    })
}

pub fn states(conn: &Connection, campaign: &str) -> Result<Vec<TaskState>, String> {
    let mut stmt = conn.prepare("SELECT task_id FROM task_progress WHERE campaign_id=?1 ORDER BY task_id").map_err(|e| e.to_string())?;
    let ids: Vec<String> = stmt.query_map(params![campaign], |r| r.get(0)).map_err(|e| e.to_string())?.filter_map(Result::ok).collect();
    ids.iter().map(|t| state(conn, campaign, t)).collect()
}

fn ensure_row(conn: &Connection, campaign: &str, task: &str) -> Result<(), String> {
    conn.execute("INSERT OR IGNORE INTO task_progress (campaign_id, task_id) VALUES (?1, ?2)", params![campaign, task]).map_err(|e| e.to_string())?;
    Ok(())
}

/// Record an attempt. `meaningful` is true when the learner's code was actually built and checked (not an empty or errored run).
pub fn record_attempt(conn: &Connection, campaign: &str, task: &str, result: &str, meaningful: bool) -> Result<(), String> {
    ensure_row(conn, campaign, task)?;
    conn.execute("INSERT INTO task_attempts (campaign_id, task_id, result, meaningful) VALUES (?1, ?2, ?3, ?4)", params![campaign, task, result, meaningful as i64])
        .map_err(|e| e.to_string())?;
    conn.execute("UPDATE task_progress SET updated_at = datetime('now') WHERE campaign_id=?1 AND task_id=?2", params![campaign, task]).map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Completion {
    pub newly_completed: bool,
    pub book_xp_awarded: i64,
    pub currency_awarded: i64,
}

/// Mark a task complete. Idempotent: a second call (a retake) changes nothing and awards nothing.
/// `how` is `completed` (graded) or `self-assessed`; both earn the printed book XP, and the label is kept.
pub fn complete(conn: &mut Connection, campaign: &str, task: &str, version: u32, book_xp: Option<u32>, how: &str) -> Result<Completion, String> {
    if how != "completed" && how != "self-assessed" {
        return Err("invalid completion kind".into());
    }
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("INSERT OR IGNORE INTO task_progress (campaign_id, task_id) VALUES (?1, ?2)", params![campaign, task]).map_err(|e| e.to_string())?;
    let current: String = tx.query_row("SELECT status FROM task_progress WHERE campaign_id=?1 AND task_id=?2", params![campaign, task], |r| r.get(0)).map_err(|e| e.to_string())?;
    if current != "in-progress" {
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(Completion { newly_completed: false, book_xp_awarded: 0, currency_awarded: 0 });
    }
    // Assisted boss runs are recorded on the row, never as a penalty.
    tx.execute(
        "UPDATE task_progress SET status=?3, completed_at=datetime('now'), completed_version=?4, assisted=CASE WHEN boss_mode='assisted' THEN 1 ELSE assisted END, updated_at=datetime('now') WHERE campaign_id=?1 AND task_id=?2",
        params![campaign, task, how, version],
    )
    .map_err(|e| e.to_string())?;
    let mut awarded = 0;
    let mut currency = 0;
    if let Some(xp) = book_xp.filter(|x| *x > 0) {
        let key = format!("task:{campaign}:{task}");
        let n = tx.execute("INSERT OR IGNORE INTO book_xp_ledger (source_key, campaign_id, amount) VALUES (?1, ?2, ?3)", params![key, campaign, xp as i64]).map_err(|e| e.to_string())?;
        if n > 0 {
            awarded = xp as i64;
            // Global XP mirrors the printed book XP one for one, and currency is one coin per 5 book XP (see docs/PROGRESSION.md).
            // Both use the same source key as the book ledger, so a duplicate completion can never add either twice.
            tx.execute("INSERT OR IGNORE INTO global_xp_ledger (source_key, amount) VALUES (?1, ?2)", params![key, xp as i64]).map_err(|e| e.to_string())?;
            let coins = (xp / COINS_PER_XP) as i64;
            if coins > 0 {
                tx.execute("INSERT OR IGNORE INTO currency_ledger (source_key, amount) VALUES (?1, ?2)", params![key, coins]).map_err(|e| e.to_string())?;
                currency = coins;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Completion { newly_completed: true, book_xp_awarded: awarded, currency_awarded: currency })
}

// ---------- hints ----------

fn hint_list(params: Option<&Value>) -> Vec<String> {
    params.and_then(|p| p.get("hints")).and_then(Value::as_array).map(|a| a.iter().filter_map(|h| h.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Hints {
    /// Hints already revealed, in order.
    pub revealed: Vec<String>,
    pub total: usize,
    /// How many meaningful attempts are still needed before the next hint unlocks (0 = can be requested now).
    pub attempts_needed: i64,
}

pub fn hints(conn: &Connection, campaign: &str, task: &str, params: Option<&Value>) -> Result<Hints, String> {
    let all = hint_list(params);
    let st = state(conn, campaign, task)?;
    let used = (st.hints_used as usize).min(all.len());
    let next = used as i64 + 1; // 1-based level of the next hint
    Ok(Hints { revealed: all[..used].to_vec(), total: all.len(), attempts_needed: if used >= all.len() { 0 } else { (next - 1 - st.attempts).max(0) } })
}

/// Reveal the next hint. Level k needs k-1 meaningful attempts, so the first hint is always available on request.
pub fn request_hint(conn: &Connection, campaign: &str, task: &str, params: Option<&Value>) -> Result<Hints, String> {
    let all = hint_list(params);
    let st = state(conn, campaign, task)?;
    let used = st.hints_used as usize;
    if used >= all.len() {
        return Err("there are no more hints for this task".into());
    }
    let level = used as i64 + 1;
    if st.attempts < level - 1 {
        return Err(format!("Try the task first: this hint unlocks after {} more attempt{}.", level - 1 - st.attempts, if level - 1 - st.attempts == 1 { "" } else { "s" }));
    }
    ensure_row(conn, campaign, task)?;
    conn.execute("UPDATE task_progress SET hints_used = hints_used + 1 WHERE campaign_id=?1 AND task_id=?2 AND hints_used = ?3", params![campaign, task, used as i64]).map_err(|e| e.to_string())?;
    hints(conn, campaign, task, params)
}

// ---------- reference note and boss assistance ----------

/// The reference note (original text written for this campaign) is shown only after a spoiler confirmation and enough failed attempts.
pub fn reveal_reference(conn: &Connection, campaign: &str, task: &str, params: Option<&Value>, confirmed: bool) -> Result<String, String> {
    if !confirmed {
        return Err("Confirm that you want to see the reference note first.".into());
    }
    let note = params.and_then(|p| p.get("reference")).and_then(Value::as_str).ok_or("this task has no reference note")?;
    let st = state(conn, campaign, task)?;
    if st.failed_attempts < ASSIST_AFTER_FAILURES {
        return Err(format!("The reference note unlocks after {ASSIST_AFTER_FAILURES} real attempts ({} so far).", st.failed_attempts));
    }
    ensure_row(conn, campaign, task)?;
    conn.execute("UPDATE task_progress SET reference_revealed = 1, assisted = 1 WHERE campaign_id=?1 AND task_id=?2", params![campaign, task]).map_err(|e| e.to_string())?;
    Ok(note.to_string())
}

/// Switch a boss to assisted mode, deliberately, after enough failed attempts. Recorded; no XP penalty.
pub fn go_assisted(conn: &Connection, campaign: &str, task: &str, is_boss: bool) -> Result<TaskState, String> {
    if !is_boss {
        return Err("only boss tasks have an assisted mode".into());
    }
    let st = state(conn, campaign, task)?;
    if st.status == "completed" || st.status == "self-assessed" {
        return Err("this task is already complete".into());
    }
    if st.failed_attempts < ASSIST_AFTER_FAILURES {
        return Err(format!("Assisted mode unlocks after {ASSIST_AFTER_FAILURES} real attempts ({} so far).", st.failed_attempts));
    }
    ensure_row(conn, campaign, task)?;
    conn.execute("UPDATE task_progress SET boss_mode='assisted' WHERE campaign_id=?1 AND task_id=?2", params![campaign, task]).map_err(|e| e.to_string())?;
    state(conn, campaign, task)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use serde_json::json;

    fn mem() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        db::migrate(&mut c).unwrap();
        c
    }
    fn xp(c: &Connection) -> i64 {
        db::total(c, db::Ledger::BookXp).unwrap()
    }

    #[test]
    fn untouched_tasks_have_no_progress() {
        let c = mem();
        let s = state(&c, "camp", "t1").unwrap();
        assert_eq!((s.status.as_str(), s.attempts, s.hints_used, s.boss_mode.as_str()), ("not-started", 0, 0, "independent"));
        assert!(states(&c, "camp").unwrap().is_empty());
    }

    #[test]
    fn completion_awards_xp_exactly_once() {
        let mut c = mem();
        record_attempt(&c, "camp", "t1", "wrong-output", true).unwrap();
        assert_eq!(complete(&mut c, "camp", "t1", 1, Some(50), "completed").unwrap(), Completion { newly_completed: true, book_xp_awarded: 50, currency_awarded: 10 });
        assert_eq!((db::total(&c, db::Ledger::GlobalXp).unwrap(), db::total(&c, db::Ledger::Currency).unwrap()), (50, 10), "global XP mirrors book XP; 1 coin per 5 XP");
        assert_eq!(xp(&c), 50);
        // a retake or a repeated call changes nothing
        assert_eq!(complete(&mut c, "camp", "t1", 1, Some(50), "completed").unwrap(), Completion { newly_completed: false, book_xp_awarded: 0, currency_awarded: 0 });
        assert_eq!((db::total(&c, db::Ledger::GlobalXp).unwrap(), db::total(&c, db::Ledger::Currency).unwrap()), (50, 10), "a retake adds nothing");
        assert_eq!(complete(&mut c, "camp", "t1", 2, Some(50), "self-assessed").unwrap().book_xp_awarded, 0);
        assert_eq!(xp(&c), 50);
        let s = state(&c, "camp", "t1").unwrap();
        assert_eq!(s.status, "completed", "the first completion kind is kept");
        assert!(s.completed_at.is_some());
        // another task and another campaign award separately
        complete(&mut c, "camp", "t2", 1, Some(25), "completed").unwrap();
        complete(&mut c, "other", "t1", 1, Some(10), "completed").unwrap();
        assert_eq!(xp(&c), 85);
    }

    #[test]
    fn unknown_xp_and_bad_kinds_award_nothing() {
        let mut c = mem();
        let r = complete(&mut c, "camp", "t1", 1, None, "completed").unwrap();
        assert!(r.newly_completed && r.book_xp_awarded == 0 && xp(&c) == 0);
        assert!(complete(&mut c, "camp", "t2", 1, Some(5), "cheated").is_err());
        assert_eq!(state(&c, "camp", "t2").unwrap().status, "not-started");
    }

    #[test]
    fn self_assessment_is_labelled() {
        let mut c = mem();
        complete(&mut c, "camp", "t1", 1, Some(30), "self-assessed").unwrap();
        assert_eq!(state(&c, "camp", "t1").unwrap().status, "self-assessed");
        assert_eq!(xp(&c), 30);
    }

    #[test]
    fn hint_ladder_unlocks_with_attempts() {
        let c = mem();
        let p = json!({"hints": ["h1", "h2", "h3"]});
        let h = hints(&c, "camp", "t", Some(&p)).unwrap();
        assert_eq!((h.revealed.len(), h.total, h.attempts_needed), (0, 3, 0));
        let h = request_hint(&c, "camp", "t", Some(&p)).unwrap();
        assert_eq!(h.revealed, vec!["h1"]);
        assert_eq!(h.attempts_needed, 1);
        assert!(request_hint(&c, "camp", "t", Some(&p)).unwrap_err().contains("1 more attempt"));
        record_attempt(&c, "camp", "t", "wrong-output", true).unwrap();
        assert_eq!(request_hint(&c, "camp", "t", Some(&p)).unwrap().revealed, vec!["h1", "h2"]);
        // attempts that never ran the learner's code (not meaningful) do not unlock hints
        record_attempt(&c, "camp", "t", "error", false).unwrap();
        assert!(request_hint(&c, "camp", "t", Some(&p)).is_err());
        record_attempt(&c, "camp", "t", "compile-error", true).unwrap();
        let h = request_hint(&c, "camp", "t", Some(&p)).unwrap();
        assert_eq!((h.revealed.len(), h.attempts_needed), (3, 0));
        assert!(request_hint(&c, "camp", "t", Some(&p)).unwrap_err().contains("no more hints"));
        assert!(request_hint(&c, "camp", "none", None).is_err());
    }

    #[test]
    fn reference_note_needs_confirmation_and_failures() {
        let c = mem();
        let p = json!({"reference": "Think about how the loop ends."});
        assert!(reveal_reference(&c, "camp", "t", Some(&p), false).unwrap_err().contains("Confirm"));
        assert!(reveal_reference(&c, "camp", "t", Some(&p), true).unwrap_err().contains("3 real attempts"));
        for _ in 0..3 {
            record_attempt(&c, "camp", "t", "wrong-output", true).unwrap();
        }
        assert_eq!(reveal_reference(&c, "camp", "t", Some(&p), true).unwrap(), "Think about how the loop ends.");
        let s = state(&c, "camp", "t").unwrap();
        assert!(s.reference_revealed && s.assisted, "seeing the reference is recorded as assistance");
        assert!(reveal_reference(&c, "camp", "t", None, true).is_err());
    }

    #[test]
    fn boss_assisted_mode_is_deliberate_recorded_and_free() {
        let mut c = mem();
        assert!(go_assisted(&c, "camp", "boss", false).is_err(), "only bosses");
        assert!(go_assisted(&c, "camp", "boss", true).unwrap_err().contains("3 real attempts"));
        for _ in 0..2 {
            record_attempt(&c, "camp", "boss", "wrong-output", true).unwrap();
        }
        record_attempt(&c, "camp", "boss", "error", false).unwrap();
        assert!(go_assisted(&c, "camp", "boss", true).is_err(), "non-meaningful attempts do not count");
        record_attempt(&c, "camp", "boss", "runtime-error", true).unwrap();
        let s = go_assisted(&c, "camp", "boss", true).unwrap();
        assert_eq!((s.boss_mode.as_str(), s.failed_attempts), ("assisted", 3));
        record_attempt(&c, "camp", "boss", "pass", true).unwrap();
        let done = complete(&mut c, "camp", "boss", 1, Some(250), "completed").unwrap();
        assert_eq!(done.book_xp_awarded, 250, "no XP penalty for assistance");
        let s = state(&c, "camp", "boss").unwrap();
        assert!(s.assisted, "but the assistance is recorded");
        assert!(go_assisted(&c, "camp", "boss", true).is_err(), "no switching after completion");
    }

    #[test]
    fn independent_completion_is_not_marked_assisted() {
        let mut c = mem();
        complete(&mut c, "camp", "boss", 1, Some(250), "completed").unwrap();
        assert!(!state(&c, "camp", "boss").unwrap().assisted);
    }
}
