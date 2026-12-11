//! SQLite persistence: versioned migrations, validated settings, append-only ledgers.
//! All SQL uses bound parameters; table names come from the closed `Ledger` enum only.

use rusqlite::{params, Connection};
use serde::Serialize;

const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/0001_init.sql"),
    include_str!("../migrations/0002_campaigns_reader.sql"),
    include_str!("../migrations/0003_task_progress.sql"),
    include_str!("../migrations/0004_lessons.sql"),
    include_str!("../migrations/0005_mirror_global_ledgers.sql"),
    include_str!("../migrations/0006_study_tools.sql"),
    include_str!("../migrations/0007_story.sql"),
    include_str!("../migrations/0008_shop.sql"),
    include_str!("../migrations/0009_reading.sql"),
];

/// The newest migration this build knows.
pub fn schema_version() -> i64 {
    MIGRATIONS.len() as i64
}

pub fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    migrate_with(conn, MIGRATIONS)
}

/// Apply every pending migration in ONE transaction: either the database reaches the newest version or it stays exactly as it was
/// (SQLite DDL is transactional), so a failure can never leave it half-migrated.
fn migrate_with(conn: &mut Connection, migrations: &[&str]) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);",
    )?;
    let current: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;
    if migrations.len() as i64 <= current {
        return Ok(());
    }
    let tx = conn.transaction()?;
    for (i, sql) in migrations.iter().enumerate() {
        let version = i as i64 + 1;
        if version > current {
            tx.execute_batch(sql)?;
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, datetime('now'))",
                params![version],
            )?;
        }
    }
    tx.commit()
}

/// Plain open plus migrate, with no backup. For tests and for scratch databases; the app itself uses `open_with_backup`.
pub fn open(path: &std::path::Path) -> rusqlite::Result<Connection> {
    let mut conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&mut conn)?;
    Ok(conn)
}

/// The version an existing database is at (0 = a new or empty database, which has nothing to lose).
fn db_version(conn: &Connection) -> rusqlite::Result<i64> {
    let has: i64 = conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'", [], |r| r.get(0))?;
    if has == 0 {
        return Ok(0);
    }
    conn.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |r| r.get(0))
}

/// Row count of every user table, to compare a backup with its source.
fn table_counts(conn: &Connection) -> rusqlite::Result<std::collections::BTreeMap<String, i64>> {
    let names: Vec<String> = {
        let mut st = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")?;
        let rows = st.query_map([], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut out = std::collections::BTreeMap::new();
    for n in names {
        // names come from sqlite_master and are quoted; they are never user input
        let c: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM \"{}\"", n.replace('"', "\"\"")), [], |r| r.get(0))?;
        out.insert(n, c);
    }
    Ok(out)
}

fn remove_db_files(p: &std::path::Path) {
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let mut s = p.as_os_str().to_owned();
        s.push(suffix);
        let _ = std::fs::remove_file(std::path::PathBuf::from(s));
    }
}

/// A transactionally consistent copy of a live database (SQLite online backup API: it reads through the connection, so pages still in
/// the WAL are included; a raw file copy would not be safe). The copy gets a unique name, is checked for integrity, version and row
/// counts, and is deleted again if any check fails.
fn backup_verified(conn: &Connection, dir: &std::path::Path, from: i64, to: i64) -> Result<std::path::PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create the backup folder {}: {e}", dir.display()))?;
    let stamp: String = conn.query_row("SELECT strftime('%Y%m%dT%H%M%S','now')", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    // a unique name that never overwrites an earlier backup (create_new reserves it atomically)
    let mut dest = None;
    for n in 0..1000 {
        let name = if n == 0 { format!("journey-pre-v{to}-from-v{from}-{stamp}.db") } else { format!("journey-pre-v{to}-from-v{from}-{stamp}-{n}.db") };
        let p = dir.join(name);
        if std::fs::OpenOptions::new().write(true).create_new(true).open(&p).is_ok() {
            dest = Some(p);
            break;
        }
    }
    let dest = dest.ok_or("could not reserve a unique backup file name")?;
    let result = (|| -> Result<(), String> {
        let mut out = Connection::open(&dest).map_err(|e| e.to_string())?;
        {
            let op = rusqlite::backup::Backup::new(conn, &mut out).map_err(|e| e.to_string())?;
            op.run_to_completion(256, std::time::Duration::from_millis(5), None).map_err(|e| format!("the backup copy failed: {e}"))?;
        }
        // the copy inherits WAL mode from its source: make it one self-contained file (no -wal/-shm beside it)
        let _: String = out.query_row("PRAGMA journal_mode = DELETE", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        drop(out);
        let check = Connection::open_with_flags(&dest, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
        let ic: String = check.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        if ic != "ok" {
            return Err(format!("the backup failed its integrity check: {ic}"));
        }
        if db_version(&check).map_err(|e| e.to_string())? != from {
            return Err("the backup is not at the same version as the database".into());
        }
        if table_counts(&check).map_err(|e| e.to_string())? != table_counts(conn).map_err(|e| e.to_string())? {
            return Err("the backup does not hold the same rows as the database".into());
        }
        Ok(())
    })();
    match result {
        Ok(()) => Ok(dest),
        Err(e) => {
            remove_db_files(&dest);
            Err(e)
        }
    }
}

/// Open the profile database. Before any pending migration runs on a database that already holds data, a verified backup is written to
/// `backup_dir`. If the backup cannot be made or does not verify, the migration is NOT attempted and the database is left untouched.
pub fn open_with_backup(path: &std::path::Path, backup_dir: &std::path::Path) -> Result<Connection, String> {
    open_with_backup_using(path, backup_dir, MIGRATIONS)
}

fn open_with_backup_using(path: &std::path::Path, backup_dir: &std::path::Path, migrations: &[&str]) -> Result<Connection, String> {
    let mut conn = Connection::open(path).map_err(|e| format!("could not open the profile database {}: {e}", path.display()))?;
    conn.pragma_update(None, "journal_mode", "WAL").map_err(|e| e.to_string())?;
    conn.pragma_update(None, "foreign_keys", "ON").map_err(|e| e.to_string())?;
    let current = db_version(&conn).map_err(|e| e.to_string())?;
    let latest = migrations.len() as i64;
    let mut backup = None;
    if current > 0 && current < latest {
        backup = Some(backup_verified(&conn, backup_dir, current, latest).map_err(|e| {
            format!("Your profile database needs an update (version {current} to {latest}), but a safety backup could not be made, so nothing was changed: {e}. Free some disk space or fix the folder {} and start the app again.", backup_dir.display())
        })?);
    }
    migrate_with(&mut conn, migrations).map_err(|e| match &backup {
        Some(b) => format!("The profile database update failed and was rolled back, so your data is unchanged: {e}. A verified backup from before the update is at {}. To recover: close the app, copy that file over {} and keep the old v0.1.0 installer to go back.", b.display(), path.display()),
        None => format!("The profile database could not be set up: {e}"),
    })?;
    Ok(conn)
}

#[derive(Clone, Copy)]
pub enum Ledger {
    BookXp,
    GlobalXp,
    Currency,
}

impl Ledger {
    fn table(self) -> &'static str {
        match self {
            Ledger::BookXp => "book_xp_ledger",
            Ledger::GlobalXp => "global_xp_ledger",
            Ledger::Currency => "currency_ledger",
        }
    }
}

/// Idempotent award: returns true only the first time `source_key` is seen.
#[allow(dead_code)] // used from M4 (task completion)
pub fn award(conn: &mut Connection, ledger: Ledger, source_key: &str, campaign: &str, amount: i64) -> Result<bool, String> {
    if source_key.is_empty() || amount == 0 || (amount < 0 && !matches!(ledger, Ledger::Currency)) {
        return Err("invalid ledger entry".into());
    }
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let changed = match ledger {
        Ledger::BookXp => tx.execute(
            "INSERT OR IGNORE INTO book_xp_ledger (source_key, campaign_id, amount) VALUES (?1, ?2, ?3)",
            params![source_key, campaign, amount],
        ),
        Ledger::GlobalXp => tx.execute(
            "INSERT OR IGNORE INTO global_xp_ledger (source_key, amount) VALUES (?1, ?2)",
            params![source_key, amount],
        ),
        Ledger::Currency => tx.execute(
            "INSERT OR IGNORE INTO currency_ledger (source_key, amount) VALUES (?1, ?2)",
            params![source_key, amount],
        ),
    }
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(changed > 0)
}

pub fn total(conn: &Connection, ledger: Ledger) -> rusqlite::Result<i64> {
    conn.query_row(
        &format!("SELECT COALESCE(SUM(amount), 0) FROM {}", ledger.table()),
        [],
        |r| r.get(0),
    )
}

/// Provisional global rank curve (documented properly in docs/PROGRESSION.md at M4).
pub fn global_rank(xp: i64) -> i64 {
    1 + ((xp.max(0) as f64 / 50.0).sqrt().floor() as i64)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub created_at: String,
    pub first_run_done: bool,
    pub global_rank: i64,
    pub global_xp: i64,
    pub book_xp: i64,
    pub currency: i64,
}

pub fn profile(conn: &Connection) -> rusqlite::Result<Profile> {
    let (created_at, done): (String, i64) = conn.query_row(
        "SELECT created_at, first_run_done FROM profile WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let global_xp = total(conn, Ledger::GlobalXp)?;
    Ok(Profile {
        created_at,
        first_run_done: done != 0,
        global_rank: global_rank(global_xp),
        global_xp,
        book_xp: total(conn, Ledger::BookXp)?,
        currency: total(conn, Ledger::Currency)?,
    })
}

pub fn mark_first_run_done(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute("UPDATE profile SET first_run_done = 1 WHERE id = 1", [])?;
    Ok(())
}

/// `YYYY-MM-DD` with a real calendar date.
pub fn is_iso_date(v: &str) -> bool {
    let p: Vec<&str> = v.split('-').collect();
    let (Some(y), Some(m), Some(d)) = (p.first().and_then(|x| x.parse::<i32>().ok()), p.get(1).and_then(|x| x.parse::<u32>().ok()), p.get(2).and_then(|x| x.parse::<u32>().ok())) else { return false };
    if p.len() != 3 || p[0].len() != 4 || p[1].len() != 2 || p[2].len() != 2 || !(2000..=2100).contains(&y) || !(1..=12).contains(&m) {
        return false;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m as usize - 1];
    (1..=days).contains(&d)
}

fn plan_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 24 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// A roadmap plan the owner imported: `{"schema":"myjourney.plan.v1","phases":[{id,title,weeks:[from,to],focus,resources,gate}]}`.
/// Phases are contiguous from week 1, at most 104 weeks; every text is short plain text. It is data for the screen, never run.
pub fn valid_plan(text: &str) -> bool {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { return false };
    if text.len() > 20_000 || v.get("schema").and_then(|s| s.as_str()) != Some("myjourney.plan.v1") {
        return false;
    }
    let Some(phases) = v.get("phases").and_then(|p| p.as_array()) else { return false };
    if phases.is_empty() || phases.len() > 12 {
        return false;
    }
    // A missing optional text counts as empty; a present one must be a short string without control characters.
    let text_ok = |p: &serde_json::Value, key: &str, max: usize, min: usize| match p.get(key) {
        None => min == 0,
        Some(v) => v.as_str().is_some_and(|s| s.chars().count() >= min && s.chars().count() <= max && !s.chars().any(|c| c.is_control())),
    };
    let mut seen = std::collections::BTreeSet::new();
    let mut next_week = 1u64;
    for p in phases {
        let Some(id) = p.get("id").and_then(|s| s.as_str()) else { return false };
        let weeks: Vec<u64> = match p.get("weeks").and_then(|w| w.as_array()) {
            Some(w) if w.len() == 2 && w.iter().all(|n| n.is_u64()) => w.iter().filter_map(|n| n.as_u64()).collect(),
            _ => return false,
        };
        if !plan_id(id) || !seen.insert(id.to_string()) || weeks.len() != 2 || weeks[0] != next_week || weeks[1] < weeks[0] || weeks[1] > 104 {
            return false;
        }
        next_week = weeks[1] + 1;
        if !(text_ok(p, "title", 80, 1) && text_ok(p, "focus", 300, 0) && text_ok(p, "resources", 300, 0) && text_ok(p, "gate", 300, 0)) {
            return false;
        }
    }
    true
}

/// Only known keys with valid values are stored.
pub fn validate_setting(key: &str, value: &str) -> Result<(), String> {
    let unit = |v: &str, lo: f64, hi: f64| v.parse::<f64>().ok().filter(|n| n.is_finite() && *n >= lo && *n <= hi).is_some();
    let ok = match key {
        "audio.master" | "audio.music" | "audio.effects" | "audio.ambience" => unit(value, 0.0, 1.0),
        // which of the three room or focus music variations plays ("auto" rotates through them)
        "audio.roomTrack" | "audio.focusTrack" => matches!(value, "auto" | "1" | "2" | "3"),
        "audio.ambienceTrack" => matches!(value, "synth" | "1" | "2" | "3"),
        "ui.scale" => unit(value, 0.8, 1.6),
        "audio.muted" | "ui.reducedMotion" | "ui.quietMode" | "ui.rain" | "ui.legacyRoom" | "ui.highContrast" | "display.fullscreen" => {
            value == "true" || value == "false"
        }
        "roadmap.startDate" => is_iso_date(value),
        "roadmap.hoursPerWeek" => unit(value, 1.0, 40.0),
        "roadmap.restDay" => value == "none" || matches!(value, "0" | "1" | "2" | "3" | "4" | "5" | "6"),
        "roadmap.shiftWeeks" => value.parse::<u32>().is_ok_and(|n| n <= 52) && value.len() <= 2,
        "roadmap.plan" => value.is_empty() || valid_plan(value),
        "timer.pomodoro" => matches!(value, "off" | "25/5" | "50/10"),
        k if k.strip_prefix("roadmap.phaseCampaign.").is_some_and(|id| plan_id(id)) => {
            value.is_empty() || (value.len() <= 120 && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.')))
        }
        _ => return Err(format!("unknown setting: {key}")),
    };
    if ok { Ok(()) } else { Err(format!("invalid value for {key}")) }
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    validate_setting(key, value)?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn all_settings(conn: &Connection) -> rusqlite::Result<std::collections::BTreeMap<String, String>> {
    let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        migrate(&mut c).unwrap();
        c
    }

    #[test]
    fn fresh_profile_is_rank_one_with_nothing() {
        let c = mem();
        let p = profile(&c).unwrap();
        assert_eq!((p.global_rank, p.global_xp, p.book_xp, p.currency), (1, 0, 0, 0));
        assert!(!p.first_run_done);
    }

    /// A database as an older build left it: the first `k` migrations applied, with real-looking rows in the version-1 tables.
    fn at_version(k: usize) -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);").unwrap();
        for (i, sql) in MIGRATIONS.iter().take(k).enumerate() {
            c.execute_batch(sql).unwrap();
            c.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (?1, datetime('now'))", params![i as i64 + 1]).unwrap();
        }
        c.execute("UPDATE profile SET first_run_done = 1, created_at = '2026-11-30 08:00:00'", []).unwrap();
        c.execute("INSERT INTO settings (key, value) VALUES ('display.fullscreen', 'true')", []).unwrap();
        c.execute("INSERT INTO book_xp_ledger (source_key, campaign_id, amount) VALUES ('task:old:t1', 'old', 250)", []).unwrap();
        c.execute("INSERT INTO global_xp_ledger (source_key, amount) VALUES ('task:old:t1', 250)", []).unwrap();
        c.execute("INSERT INTO currency_ledger (source_key, amount) VALUES ('task:old:t1', 50)", []).unwrap();
        c
    }

    #[test]
    fn every_older_schema_upgrades_in_place_and_keeps_what_was_earned() {
        for k in 1..MIGRATIONS.len() {
            let mut c = at_version(k);
            migrate(&mut c).unwrap_or_else(|e| panic!("upgrade from version {k}: {e}"));
            let v: i64 = c.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap();
            assert_eq!(v, MIGRATIONS.len() as i64, "from {k}");
            let p = profile(&c).unwrap();
            assert!(p.first_run_done, "from {k}: the intro stays seen");
            assert_eq!((p.book_xp, p.currency), (250, 50), "from {k}: ledgers survive");
            let created: String = c.query_row("SELECT created_at FROM profile", [], |r| r.get(0)).unwrap();
            assert_eq!(created, "2026-11-30 08:00:00", "from {k}: the profile is the same one");
            let fs: String = c.query_row("SELECT value FROM settings WHERE key = 'display.fullscreen'", [], |r| r.get(0)).unwrap();
            assert_eq!(fs, "true", "from {k}: settings survive");
            let check: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
            assert_eq!(check, "ok", "from {k}");
            let fk: i64 = c.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0)).unwrap();
            assert_eq!(fk, 0, "from {k}: no dangling references");
            // the ledgers are still append-only after the upgrade
            assert!(c.execute("DELETE FROM currency_ledger", []).is_err(), "from {k}");
        }
    }

    #[test]
    fn a_database_from_a_newer_build_is_not_downgraded_or_changed() {
        let mut c = at_version(MIGRATIONS.len());
        c.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (?1, datetime('now'))", params![MIGRATIONS.len() as i64 + 1]).unwrap();
        migrate(&mut c).unwrap();
        let v: i64 = c.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len() as i64 + 1, "a newer database keeps its version; this build does not rewrite it");
        assert_eq!(profile(&c).unwrap().book_xp, 250);
    }

    fn scratch(tag: &str) -> std::path::PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let p = std::env::temp_dir().join(format!("mj-dbtest-{tag}-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    /// A file database left by an older build at version `k`, in WAL mode like the real one, with a few earned rows.
    fn seed_file(path: &std::path::Path, k: usize) {
        let c = Connection::open(path).unwrap();
        c.pragma_update(None, "journal_mode", "WAL").unwrap();
        c.execute_batch("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);").unwrap();
        for (i, sql) in MIGRATIONS.iter().take(k).enumerate() {
            c.execute_batch(sql).unwrap();
            c.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (?1, datetime('now'))", params![i as i64 + 1]).unwrap();
        }
        c.execute("INSERT INTO book_xp_ledger (source_key, campaign_id, amount) VALUES ('task:old:t1', 'old', 250)", []).unwrap();
        c.execute("INSERT INTO global_xp_ledger (source_key, amount) VALUES ('task:old:t1', 250)", []).unwrap();
        c.execute("INSERT INTO currency_ledger (source_key, amount) VALUES ('task:old:t1', 50)", []).unwrap();
    }

    fn version_of(path: &std::path::Path) -> i64 {
        let c = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        c.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn an_upgrade_writes_a_verified_unique_backup_first_and_keeps_the_data() {
        let dir = scratch("ok");
        let (db, bk) = (dir.join("journey.db"), dir.join("backups"));
        let old = MIGRATIONS.len() - 1;
        seed_file(&db, old);
        let c = open_with_backup(&db, &bk).unwrap();
        assert_eq!(profile(&c).unwrap().book_xp, 250);
        assert_eq!(c.query_row::<i64, _, _>("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap(), MIGRATIONS.len() as i64);
        let files: Vec<_> = std::fs::read_dir(&bk).unwrap().map(|e| e.unwrap().path()).collect();
        assert_eq!(files.len(), 1, "{files:?}");
        assert_eq!(version_of(&files[0]), old as i64, "the backup is the pre-upgrade state");
        let b = Connection::open_with_flags(&files[0], rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(b.query_row::<i64, _, _>("SELECT COALESCE(SUM(amount),0) FROM book_xp_ledger", [], |r| r.get(0)).unwrap(), 250, "the earned rows are in the backup");
        assert_eq!(b.query_row::<String, _, _>("PRAGMA integrity_check", [], |r| r.get(0)).unwrap(), "ok");
        drop(c);
        // already current: no second backup is made
        drop(open_with_backup(&db, &bk).unwrap());
        assert_eq!(std::fs::read_dir(&bk).unwrap().count(), 1);
        // a second upgrade in the same second gets its own file and never overwrites the first
        let first = std::fs::read(&files[0]).unwrap();
        let again = dir.join("second.db");
        seed_file(&again, old);
        drop(open_with_backup(&again, &bk).unwrap());
        assert_eq!(std::fs::read_dir(&bk).unwrap().count(), 2);
        assert_eq!(std::fs::read(&files[0]).unwrap(), first, "the earlier backup is untouched");
    }

    #[test]
    fn the_backup_includes_rows_that_are_still_only_in_the_wal() {
        let dir = scratch("wal");
        let db = dir.join("journey.db");
        let old = MIGRATIONS.len() - 1;
        seed_file(&db, old);
        let live = Connection::open(&db).unwrap();
        live.pragma_update(None, "journal_mode", "WAL").unwrap();
        live.execute("INSERT INTO currency_ledger (source_key, amount) VALUES ('task:wal:t9', 7)", []).unwrap();
        let wal = { let mut p = db.as_os_str().to_owned(); p.push("-wal"); std::path::PathBuf::from(p) };
        assert!(std::fs::metadata(&wal).map(|m| m.len() > 0).unwrap_or(false), "the new row is in the WAL file, not yet in the main file");
        let b = backup_verified(&live, &dir.join("backups"), old as i64, MIGRATIONS.len() as i64).unwrap();
        let c = Connection::open_with_flags(&b, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM currency_ledger WHERE source_key = 'task:wal:t9'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1, "a copy of the main file alone would have missed this row");
    }

    #[test]
    fn a_new_database_needs_no_backup() {
        let dir = scratch("new");
        let bk = dir.join("backups");
        drop(open_with_backup(&dir.join("journey.db"), &bk).unwrap());
        assert!(!bk.exists(), "nothing to lose, nothing to back up");
    }

    #[test]
    fn if_the_backup_cannot_be_made_the_migration_is_not_attempted() {
        let dir = scratch("nobackup");
        let db = dir.join("journey.db");
        let old = MIGRATIONS.len() - 1;
        seed_file(&db, old);
        // the backup "folder" is a file, so it cannot be created
        let blocked = dir.join("backups");
        std::fs::write(&blocked, b"not a folder").unwrap();
        let err = open_with_backup(&db, &blocked).err().expect("must refuse");
        assert!(err.contains("safety backup could not be made") && err.contains("nothing was changed"), "{err}");
        assert_eq!(version_of(&db), old as i64, "the database is still at the old version");
        let c = Connection::open(&db).unwrap();
        assert_eq!(profile(&c).unwrap().book_xp, 250, "and its data is intact");
    }

    #[test]
    fn a_failing_migration_rolls_back_completely_and_the_backup_restores() {
        let dir = scratch("fail");
        let (db, bk) = (dir.join("journey.db"), dir.join("backups"));
        let old = MIGRATIONS.len() - 1;
        seed_file(&db, old);
        // the newest "migration" creates a table and then fails: nothing of it may remain
        let mut broken: Vec<&str> = MIGRATIONS.iter().take(old).copied().collect();
        broken.push("CREATE TABLE half_done (x INTEGER); THIS IS NOT SQL;");
        let err = open_with_backup_using(&db, &bk, &broken).err().expect("must fail");
        assert!(err.contains("rolled back") && err.contains("To recover"), "{err}");
        assert_eq!(version_of(&db), old as i64);
        let c = Connection::open(&db).unwrap();
        let t: i64 = c.query_row("SELECT COUNT(*) FROM sqlite_master WHERE name = 'half_done'", [], |r| r.get(0)).unwrap();
        assert_eq!(t, 0, "no partial migration");
        assert_eq!(profile(&c).unwrap().book_xp, 250);
        drop(c);
        // recovery as the message instructs: copy the backup over the database, then the fixed build upgrades it
        let backup = std::fs::read_dir(&bk).unwrap().next().unwrap().unwrap().path();
        for s in ["-wal", "-shm"] {
            let mut p = db.as_os_str().to_owned();
            p.push(s);
            let _ = std::fs::remove_file(p);
        }
        std::fs::copy(&backup, &db).unwrap();
        let ok = open_with_backup(&db, &bk).unwrap();
        assert_eq!(profile(&ok).unwrap().book_xp, 250);
        assert_eq!(ok.query_row::<i64, _, _>("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap(), MIGRATIONS.len() as i64);
    }

    #[test]
    fn migrations_are_idempotent() {
        let mut c = mem();
        migrate(&mut c).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(n, MIGRATIONS.len() as i64);
    }

    #[test]
    fn duplicate_award_is_a_noop() {
        let mut c = mem();
        assert!(award(&mut c, Ledger::BookXp, "csharp:t1", "csharp", 50).unwrap());
        assert!(!award(&mut c, Ledger::BookXp, "csharp:t1", "csharp", 50).unwrap());
        assert_eq!(total(&c, Ledger::BookXp).unwrap(), 50);
        assert!(award(&mut c, Ledger::GlobalXp, "g:1", "", 10).unwrap());
        assert!(!award(&mut c, Ledger::GlobalXp, "g:1", "", 10).unwrap());
        assert_eq!(total(&c, Ledger::GlobalXp).unwrap(), 10);
    }

    #[test]
    fn invalid_awards_are_rejected() {
        let mut c = mem();
        assert!(award(&mut c, Ledger::BookXp, "", "c", 5).is_err());
        assert!(award(&mut c, Ledger::BookXp, "k", "c", 0).is_err());
        assert!(award(&mut c, Ledger::GlobalXp, "k", "", -5).is_err());
    }

    #[test]
    fn ledgers_are_append_only() {
        let mut c = mem();
        award(&mut c, Ledger::BookXp, "k", "c", 5).unwrap();
        assert!(c.execute("UPDATE book_xp_ledger SET amount = 999", []).is_err());
        assert!(c.execute("DELETE FROM book_xp_ledger", []).is_err());
        assert_eq!(total(&c, Ledger::BookXp).unwrap(), 5);
    }

    #[test]
    fn settings_are_validated() {
        let c = mem();
        assert!(set_setting(&c, "audio.ambience", "0.4").is_ok());
        assert!(set_setting(&c, "audio.ambience", "1.4").is_err());
        assert!(set_setting(&c, "audio.roomTrack", "2").is_ok() && set_setting(&c, "audio.focusTrack", "auto").is_ok());
        assert!(set_setting(&c, "audio.roomTrack", "4").is_err() && set_setting(&c, "audio.focusTrack", "../x").is_err());
        assert!(set_setting(&c, "audio.ambienceTrack", "2").is_ok() && set_setting(&c, "audio.ambienceTrack", "synth").is_ok() && set_setting(&c, "audio.ambienceTrack", "auto").is_err());
        assert!(set_setting(&c, "audio.master", "0.5").is_ok());
        assert!(set_setting(&c, "audio.master", "2").is_err());
        assert!(set_setting(&c, "audio.master", "NaN").is_err());
        assert!(set_setting(&c, "ui.reducedMotion", "maybe").is_err());
        assert!(set_setting(&c, "'; DROP TABLE settings;--", "true").is_err());
        assert_eq!(all_settings(&c).unwrap().get("audio.master").map(String::as_str), Some("0.5"));
    }

    #[test]
    fn older_book_xp_is_mirrored_into_global_xp_and_currency_once() {
        let mut conn = Connection::open_in_memory().unwrap();
        // a profile from before the mirror existed: book XP only
        conn.execute_batch("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);").unwrap();
        for (i, sql) in MIGRATIONS.iter().take(4).enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (?1, 'x')", [i as i64 + 1]).unwrap();
        }
        conn.execute("INSERT INTO book_xp_ledger (source_key, campaign_id, amount) VALUES ('task:c:a', 'c', 75), ('task:c:b', 'c', 4)", []).unwrap();
        assert_eq!((total(&conn, Ledger::BookXp).unwrap(), total(&conn, Ledger::GlobalXp).unwrap()), (79, 0));
        migrate(&mut conn).unwrap();
        assert_eq!((total(&conn, Ledger::GlobalXp).unwrap(), total(&conn, Ledger::Currency).unwrap()), (79, 15), "75 XP = 15 coins; 4 XP earns none");
        conn.execute_batch(MIGRATIONS[4]).unwrap(); // running it again changes nothing
        assert_eq!((total(&conn, Ledger::GlobalXp).unwrap(), total(&conn, Ledger::Currency).unwrap()), (79, 15));
    }

    #[test]
    fn roadmap_settings_are_validated() {
        let c = mem();
        for (k, v) in [("roadmap.startDate", "2026-12-07"), ("roadmap.startDate", "2028-02-29"), ("roadmap.hoursPerWeek", "12"), ("roadmap.restDay", "5"), ("roadmap.restDay", "none")] {
            assert!(set_setting(&c, k, v).is_ok(), "{k}={v}");
        }
        for (k, v) in [("roadmap.startDate", "2026-02-30"), ("roadmap.startDate", "2026-2-3"), ("roadmap.startDate", "tomorrow"), ("roadmap.startDate", "1999-01-01"), ("roadmap.hoursPerWeek", "0"), ("roadmap.hoursPerWeek", "100"), ("roadmap.restDay", "7"), ("roadmap.restDay", "Friday")] {
            assert!(set_setting(&c, k, v).is_err(), "{k}={v}");
        }
    }

    #[test]
    fn roadmap_shift_pomodoro_phase_campaign_and_plan_settings_are_validated() {
        let c = mem();
        let plan = r#"{"schema":"myjourney.plan.v1","phases":[{"id":"csharp","title":"C#","weeks":[1,6],"focus":"f","resources":"r","gate":"g"},{"id":"sql","title":"SQL","weeks":[7,10],"focus":"","resources":"","gate":""}]}"#;
        for (k, v) in [("roadmap.shiftWeeks", "0"), ("roadmap.shiftWeeks", "52"), ("timer.pomodoro", "25/5"), ("timer.pomodoro", "off"), ("roadmap.phaseCampaign.sql", "csharp-players-guide-5e"), ("roadmap.phaseCampaign.sql", ""), ("roadmap.plan", plan), ("roadmap.plan", "")] {
            assert!(set_setting(&c, k, v).is_ok(), "{k}={v}");
        }
        let gap = plan.replace("[7,10]", "[8,10]");
        let dup = plan.replace("\"id\":\"sql\"", "\"id\":\"csharp\"");
        let far = plan.replace("[7,10]", "[7,500]");
        let wrong_schema = plan.replace("v1", "v2");
        let ctl = plan.replace("\"focus\":\"f\"", "\"focus\":\"a\\u0007b\"");
        let bad_id = plan.replace("\"id\":\"sql\"", "\"id\":\"../x\"");
        let empty = r#"{"schema":"myjourney.plan.v1","phases":[]}"#.to_string();
        let wrong_weeks = plan.replace("[7,10]", "[7,\"x\",10]");
        let missing_title = plan.replace("\"title\":\"SQL\",", "");
        assert!(set_setting(&c, "roadmap.plan", &plan.replace(",\"focus\":\"\",\"resources\":\"\",\"gate\":\"\"", "")).is_ok(), "focus, resources and gate are optional");
        let big = plan.replace("\"focus\":\"f\"", &format!("\"focus\":\"{}\"", "x".repeat(301)));
        for (k, v) in [("roadmap.shiftWeeks", "53"), ("roadmap.shiftWeeks", "-1"), ("roadmap.shiftWeeks", "1.5"), ("timer.pomodoro", "90/5"), ("roadmap.phaseCampaign.SQL", "x"), ("roadmap.phaseCampaign.sql", "../x"), ("roadmap.phaseCampaign.", "x"),
            ("roadmap.plan", gap.as_str()), ("roadmap.plan", dup.as_str()), ("roadmap.plan", far.as_str()), ("roadmap.plan", wrong_schema.as_str()), ("roadmap.plan", ctl.as_str()), ("roadmap.plan", bad_id.as_str()), ("roadmap.plan", empty.as_str()), ("roadmap.plan", big.as_str()), ("roadmap.plan", wrong_weeks.as_str()), ("roadmap.plan", missing_title.as_str()), ("roadmap.plan", "not json")] {
            assert!(set_setting(&c, k, v).is_err(), "{k}={}", &v[..v.len().min(60)]);
        }
    }

    #[test]
    fn rank_curve_starts_at_one_and_grows() {
        assert_eq!(global_rank(0), 1);
        assert_eq!(global_rank(-10), 1);
        assert!(global_rank(5000) > global_rank(50));
    }
}
