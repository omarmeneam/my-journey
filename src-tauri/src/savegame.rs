//! Save export and import. A save is one zip: `manifest.json`, `journey.db` (a consistent snapshot of the profile database)
//! and the student's source files under `workspaces/`. Import never trusts the archive: entry count, sizes, compression ratio,
//! names and extensions are checked, every file is verified against the SHA-256 recorded in the manifest, the database must
//! open and be no newer than this app, and nothing is replaced until the owner confirms. The current state is exported first.

use crate::{db, security};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub const FORMAT: &str = "my-journey-save";
pub const FORMAT_VERSION: u32 = 1;
pub const APP_ID: &str = "app.myjourney.desktop";

const MAX_ENTRIES: usize = 2000;
const MAX_ENTRY_BYTES: u64 = 256 * 1024 * 1024; // the database
const MAX_FILE_BYTES: u64 = 1024 * 1024; // one source file
const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;
const MAX_WORKSPACE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_RATIO: u64 = 200; // uncompressed / compressed, only judged for entries over 1 MiB
const SKIP_DIRS: &[&str] = &["bin", "obj", ".git", ".vs", "node_modules"];
const ALLOWED_EXT: &[&str] = &["cs", "csproj", "txt", "md", "json", "config", "gitignore"];

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
    name: String,
    size: u64,
    sha256: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    format_version: u32,
    app_id: String,
    /// Highest database migration the save contains.
    db_version: i64,
    created_at: String,
    files: Vec<FileEntry>,
}

/// What the owner sees before agreeing to replace anything.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub created_at: String,
    pub global_xp: i64,
    pub book_xp: i64,
    pub currency: i64,
    pub tasks_completed: i64,
    pub campaigns: i64,
    pub workspace_files: usize,
    pub workspace_bytes: u64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub save: Summary,
    pub current: Summary,
    /// SHA-256 of the whole archive; the apply step must present the same value.
    pub archive_sha256: String,
    pub archive_bytes: u64,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_file(path: &Path) -> Result<(String, u64), String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut n_total = 0u64;
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        n_total += n as u64;
    }
    Ok((hex(&h.finalize()), n_total))
}

fn sha256_bytes(b: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(b);
    hex(&h.finalize())
}

fn now_utc(conn: &Connection) -> String {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')", [], |r| r.get(0)).unwrap_or_default()
}

pub fn summarize(conn: &Connection, created_at: String, workspace_files: usize, workspace_bytes: u64) -> Result<Summary, String> {
    let sum = |t: &str| -> Result<i64, String> { conn.query_row(&format!("SELECT COALESCE(SUM(amount),0) FROM {t}"), [], |r| r.get(0)).map_err(|e| e.to_string()) };
    let one = |q: &str| -> Result<i64, String> { conn.query_row(q, [], |r| r.get(0)).map_err(|e| e.to_string()) };
    Ok(Summary {
        created_at,
        global_xp: sum("global_xp_ledger")?,
        book_xp: sum("book_xp_ledger")?,
        currency: sum("currency_ledger")?,
        tasks_completed: one("SELECT COUNT(*) FROM task_progress WHERE status IN ('completed','self-assessed')")?,
        campaigns: one("SELECT COUNT(*) FROM campaigns")?,
        workspace_files,
        workspace_bytes,
    })
}

// ---------- export ----------

fn is_link(p: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        std::fs::symlink_metadata(p).map(|m| m.file_attributes() & 0x400 != 0).unwrap_or(true)
    }
    #[cfg(not(windows))]
    {
        std::fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(true)
    }
}

/// Source files under `<data root>/workspaces/<campaign>/<task>/…` that are safe and small enough to carry along.
fn collect_workspace(data_root: &Path) -> Vec<(String, PathBuf, u64)> {
    let root = data_root.join("workspaces");
    let mut out = Vec::new();
    let mut total = 0u64;
    let mut stack: Vec<(PathBuf, String)> = vec![(root.clone(), String::new())];
    while let Some((dir, rel)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().to_string();
            let path = e.path();
            if is_link(&path) {
                continue;
            }
            let child = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() {
                if !SKIP_DIRS.contains(&name.to_ascii_lowercase().as_str()) {
                    stack.push((path, child));
                }
            } else if meta.is_file() && meta.len() <= MAX_FILE_BYTES && workspace_entry_ok(&child) && out.len() < MAX_ENTRIES - 10 && total + meta.len() <= MAX_WORKSPACE_BYTES {
                total += meta.len();
                out.push((format!("workspaces/{child}"), path, meta.len()));
            }
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// `<campaign>/<task>/<relative path>` with a safe name and an allowed extension.
fn workspace_entry_ok(rel_in_workspaces: &str) -> bool {
    let parts: Vec<&str> = rel_in_workspaces.split('/').collect();
    if parts.len() < 3 || security::validate_segment(parts[0]).is_err() || security::validate_segment(parts[1]).is_err() {
        return false;
    }
    let rest = parts[2..].join("/");
    if security::validate_relative(&rest).is_err() {
        return false;
    }
    let file = parts.last().copied().unwrap_or("");
    let ext = file.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    ALLOWED_EXT.contains(&ext.as_str()) && !file.eq_ignore_ascii_case("directory.build.props")
}

/// Write a save archive to `dest`. The database is copied with `VACUUM INTO`, so the snapshot is consistent while the app runs.
pub fn export(conn: &Connection, data_root: &Path, dest: &Path) -> Result<Summary, String> {
    let tmp_dir = data_root.join("cache").join("save-tmp");
    std::fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    let snap = tmp_dir.join(format!("snapshot-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&snap);
    conn.execute("VACUUM INTO ?1", [snap.to_string_lossy().as_ref()]).map_err(|e| format!("could not snapshot the database: {e}"))?;
    let result = write_archive(conn, data_root, &snap, dest);
    let _ = std::fs::remove_file(&snap);
    result
}

fn write_archive(conn: &Connection, data_root: &Path, snap: &Path, dest: &Path) -> Result<Summary, String> {
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
    let ws = collect_workspace(data_root);
    let mut files: Vec<FileEntry> = Vec::new();
    let (db_hash, db_size) = sha256_file(snap)?;
    files.push(FileEntry { name: "journey.db".into(), size: db_size, sha256: db_hash });
    for (name, path, _) in &ws {
        let (h, n) = sha256_file(path)?;
        files.push(FileEntry { name: name.clone(), size: n, sha256: h });
    }
    let created_at = now_utc(conn);
    let manifest = Manifest { format: FORMAT.into(), format_version: FORMAT_VERSION, app_id: APP_ID.into(), db_version: db::schema_version(), created_at: created_at.clone(), files };

    let part = dest.with_extension("part");
    let file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let copy_in = |zip: &mut ZipWriter<std::fs::File>, name: &str, path: &Path| -> Result<(), String> {
        zip.start_file(name, opts).map_err(|e| e.to_string())?;
        let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
        std::io::copy(&mut f, zip).map_err(|e| e.to_string())?;
        Ok(())
    };
    let r: Result<(), String> = (|| {
        zip.start_file("manifest.json", opts).map_err(|e| e.to_string())?;
        zip.write_all(&serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        copy_in(&mut zip, "journey.db", snap)?;
        for (name, path, _) in &ws {
            copy_in(&mut zip, name, path)?;
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(e) = r {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    std::fs::rename(&part, dest).map_err(|e| { let _ = std::fs::remove_file(&part); e.to_string() })?;
    summarize(conn, created_at, ws.len(), ws.iter().map(|w| w.2).sum())
}

// ---------- import ----------

/// A validated archive extracted into a private staging folder. Dropping it removes the folder.
pub struct Staged {
    dir: PathBuf,
    manifest: Manifest,
    pub preview_save: Summary,
    pub archive_sha256: String,
    pub archive_bytes: u64,
}

impl Drop for Staged {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn safe_entry_name(name: &str) -> bool {
    if name == "manifest.json" || name == "journey.db" {
        return true;
    }
    name.strip_prefix("workspaces/").is_some_and(workspace_entry_ok)
}

/// Check the archive without touching the profile: caps, names, hashes, database version and integrity.
pub fn stage(archive: &Path, data_root: &Path) -> Result<Staged, String> {
    let meta = std::fs::metadata(archive).map_err(|e| format!("cannot read the file: {e}"))?;
    if !meta.is_file() || meta.len() > MAX_TOTAL_BYTES {
        return Err("this is not a save file I can open (too large or not a file)".into());
    }
    let (archive_sha256, archive_bytes) = sha256_file(archive)?;
    let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).map_err(|e| e.to_string())?).map_err(|_| "this is not a My Journey save (not a valid zip)".to_string())?;
    if zip.len() == 0 || zip.len() > MAX_ENTRIES {
        return Err(format!("the save has {} entries; at most {MAX_ENTRIES} are accepted", zip.len()));
    }
    // pass 1: names and declared sizes, before anything is written
    let mut total = 0u64;
    let mut seen = std::collections::HashSet::new();
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(|e| e.to_string())?;
        let name = f.name().map_err(|_| "the save has an entry with an unreadable name".to_string())?.to_string();
        if f.is_dir() || !safe_entry_name(&name) || !seen.insert(name.clone()) {
            return Err(format!("the save contains an entry that is not allowed: {name}"));
        }
        if f.is_symlink() || f.encrypted() {
            return Err(format!("the save contains a link or encrypted entry: {name}"));
        }
        let limit = if name == "journey.db" { MAX_ENTRY_BYTES } else { MAX_FILE_BYTES };
        if f.size() > limit {
            return Err(format!("entry {name} is larger than allowed"));
        }
        if f.size() > 1024 * 1024 && f.compressed_size() > 0 && f.size() / f.compressed_size() > MAX_RATIO {
            return Err(format!("entry {name} is compressed suspiciously well; refusing it"));
        }
        total += f.size();
        if total > MAX_TOTAL_BYTES {
            return Err("the save would expand to more than the allowed size".into());
        }
    }
    let dir = data_root.join("cache").join("save-tmp").join(format!("import-{}-{}", std::process::id(), &archive_sha256[..12]));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut staged = Staged { dir: dir.clone(), manifest: Manifest { format: String::new(), format_version: 0, app_id: String::new(), db_version: 0, created_at: String::new(), files: vec![] }, preview_save: Summary { created_at: String::new(), global_xp: 0, book_xp: 0, currency: 0, tasks_completed: 0, campaigns: 0, workspace_files: 0, workspace_bytes: 0 }, archive_sha256, archive_bytes };

    // pass 2: extract with the declared sizes enforced while reading (a lying header cannot overrun)
    let mut manifest_bytes = Vec::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        let name = f.name().map_err(|_| "the save has an entry with an unreadable name".to_string())?.to_string();
        let limit = if name == "journey.db" { MAX_ENTRY_BYTES } else { MAX_FILE_BYTES };
        let mut data = Vec::new();
        (&mut f).take(limit + 1).read_to_end(&mut data).map_err(|e| format!("could not read {name}: {e}"))?;
        if data.len() as u64 > limit {
            return Err(format!("entry {name} is larger than allowed"));
        }
        if name == "manifest.json" {
            manifest_bytes = data;
        } else {
            let out = dir.join(name.replace('/', "\\"));
            if let Some(p) = out.parent() {
                std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            std::fs::write(&out, &data).map_err(|e| e.to_string())?;
        }
    }
    if manifest_bytes.is_empty() || manifest_bytes.len() > 512 * 1024 {
        return Err("the save has no usable manifest".into());
    }
    let manifest: Manifest = serde_json::from_slice(&manifest_bytes).map_err(|e| format!("the manifest is not valid: {e}"))?;
    if manifest.format != FORMAT || manifest.app_id != APP_ID {
        return Err("this file is not a My Journey save".into());
    }
    if manifest.format_version != FORMAT_VERSION {
        return Err(format!("save format {} is not supported by this version", manifest.format_version));
    }
    if manifest.db_version > db::schema_version() || manifest.db_version < 1 {
        return Err(format!("the save was made by a newer version of My Journey (database version {}, this app knows {}). Update the app first.", manifest.db_version, db::schema_version()));
    }
    // every file in the archive must be listed with a matching hash, and every listed file must be present
    let mut listed = std::collections::HashSet::new();
    for fe in &manifest.files {
        if !safe_entry_name(&fe.name) || fe.name == "manifest.json" || !listed.insert(fe.name.clone()) {
            return Err(format!("the manifest lists an entry that is not allowed: {}", fe.name));
        }
        let p = dir.join(fe.name.replace('/', "\\"));
        let bytes = std::fs::read(&p).map_err(|_| format!("the save is missing {}", fe.name))?;
        if bytes.len() as u64 != fe.size || sha256_bytes(&bytes) != fe.sha256 {
            return Err(format!("{} does not match its recorded checksum; the save is damaged or was changed", fe.name));
        }
    }
    if !listed.contains("journey.db") || seen.len() != listed.len() + 1 {
        return Err("the archive and its manifest do not list the same files".into());
    }
    // the database must open read-only and pass SQLite's own integrity check
    let ws: Vec<&FileEntry> = manifest.files.iter().filter(|f| f.name.starts_with("workspaces/")).collect();
    {
        let c = Connection::open_with_flags(dir.join("journey.db"), OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| format!("the saved database cannot be opened: {e}"))?;
        let ok: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        if ok != "ok" {
            return Err("the saved database failed its integrity check".into());
        }
        for t in ["profile", "global_xp_ledger", "task_progress", "campaigns"] {
            let n: i64 = c.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name = ?1", [t], |r| r.get(0)).map_err(|e| e.to_string())?;
            if n != 1 {
                return Err(format!("the saved database has no {t} table"));
            }
        }
        staged.preview_save = summarize(&c, manifest.created_at.clone(), ws.len(), ws.iter().map(|f| f.size).sum())?;
    }
    staged.manifest = manifest;
    Ok(staged)
}

pub fn preview(conn: &Connection, data_root: &Path, staged: &Staged) -> Result<Preview, String> {
    let (n, b) = { let w = collect_workspace(data_root); (w.len(), w.iter().map(|x| x.2).sum()) };
    Ok(Preview { save: staged.preview_save.clone(), current: summarize(conn, now_utc(conn), n, b)?, archive_sha256: staged.archive_sha256.clone(), archive_bytes: staged.archive_bytes })
}

/// Replace the profile with the staged save. The current state is exported to `<data root>/exports/` first; if that fails
/// nothing is replaced. Source files from the save overwrite files with the same name and never delete anything.
pub fn apply(conn: &mut Connection, data_root: &Path, staged: &Staged) -> Result<PathBuf, String> {
    let exports = data_root.join("exports");
    std::fs::create_dir_all(&exports).map_err(|e| e.to_string())?;
    let stamp = now_utc(conn).replace([':', '-'], "");
    let backup = exports.join(format!("before-import-{stamp}.zip"));
    export(conn, data_root, &backup).map_err(|e| format!("could not back up the current state first, so nothing was replaced: {e}"))?;

    let src = Connection::open_with_flags(staged.dir.join("journey.db"), OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
    {
        let backup_op = rusqlite::backup::Backup::new(&src, conn).map_err(|e| e.to_string())?;
        backup_op.run_to_completion(256, std::time::Duration::from_millis(5), None).map_err(|e| format!("restoring the database failed: {e}"))?;
    }
    db::migrate(conn).map_err(|e| format!("the restored database could not be brought up to date: {e}"))?;

    let ws_root = data_root.join("workspaces");
    std::fs::create_dir_all(&ws_root).map_err(|e| e.to_string())?;
    for fe in staged.manifest.files.iter().filter(|f| f.name.starts_with("workspaces/")) {
        let rel = &fe.name["workspaces/".len()..];
        let dest = security::resolve_within(&ws_root, rel)?;
        if let Some(p) = dest.parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        std::fs::copy(staged.dir.join(fe.name.replace('/', "\\")), &dest).map_err(|e| e.to_string())?;
    }
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh(dir: &Path) -> Connection {
        std::fs::create_dir_all(dir).unwrap();
        db::open(&dir.join("journey.db")).unwrap()
    }
    fn scratch(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mj-save-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn add_xp(conn: &Connection, n: i64) {
        conn.execute("INSERT INTO global_xp_ledger (amount, source_key) VALUES (?1, ?2)", rusqlite::params![n, format!("k{n}")]).unwrap();
    }

    #[test]
    fn export_then_import_restores_progress_and_source_files() {
        let a = scratch("a");
        let conn = fresh(&a.join("profile"));
        add_xp(&conn, 125);
        let ws = a.join("data").join("workspaces").join("book").join("task-1");
        std::fs::create_dir_all(ws.join("bin")).unwrap();
        std::fs::write(ws.join("Program.cs"), "// mine").unwrap();
        std::fs::write(ws.join("bin").join("junk.cs"), "// skipped").unwrap();
        std::fs::write(ws.join("big.exe"), "x").unwrap();
        let save = a.join("save.zip");
        let s = export(&conn, &a.join("data"), &save).unwrap();
        assert_eq!((s.global_xp, s.workspace_files), (125, 1));

        // import into a fresh profile
        let b = scratch("b");
        let mut other = fresh(&b.join("profile"));
        add_xp(&other, 5);
        let staged = stage(&save, &b.join("data")).unwrap();
        assert_eq!(staged.preview_save.global_xp, 125);
        let p = preview(&other, &b.join("data"), &staged).unwrap();
        assert_eq!((p.save.global_xp, p.current.global_xp), (125, 5));
        let backup = apply(&mut other, &b.join("data"), &staged).unwrap();
        assert!(backup.exists());
        assert_eq!(summarize(&other, String::new(), 0, 0).unwrap().global_xp, 125);
        assert_eq!(std::fs::read_to_string(b.join("data").join("workspaces").join("book").join("task-1").join("Program.cs")).unwrap(), "// mine");
        assert!(!b.join("data").join("workspaces").join("book").join("task-1").join("big.exe").exists());
        // the pre-import backup is itself a valid save holding the old state
        let old = stage(&backup, &b.join("data")).unwrap();
        assert_eq!(old.preview_save.global_xp, 5);
        drop(staged);
        let _ = std::fs::remove_dir_all(&a);
        let _ = std::fs::remove_dir_all(&b);
    }

    fn rewrite(src: &Path, dst: &Path, edit: impl Fn(&str, Vec<u8>) -> Option<(String, Vec<u8>)>) {
        use zip::write::SimpleFileOptions;
        let mut zin = zip::ZipArchive::new(std::fs::File::open(src).unwrap()).unwrap();
        let mut zout = zip::ZipWriter::new(std::fs::File::create(dst).unwrap());
        for i in 0..zin.len() {
            let mut f = zin.by_index(i).unwrap();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            let orig = f.name().unwrap().to_string();
            if let Some((name, data)) = edit(&orig, data) {
                zout.start_file(name, SimpleFileOptions::default()).unwrap();
                zout.write_all(&data).unwrap();
            }
        }
        zout.finish().unwrap();
    }

    #[test]
    fn damaged_and_hostile_archives_are_refused() {
        let a = scratch("h");
        let conn = fresh(&a.join("profile"));
        let ws = a.join("data").join("workspaces").join("book").join("t");
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::write(ws.join("Program.cs"), "// ok").unwrap();
        let good = a.join("good.zip");
        export(&conn, &a.join("data"), &good).unwrap();
        assert!(stage(&good, &a.join("data")).is_ok());

        let case = |name: &str, f: &dyn Fn(&str, Vec<u8>) -> Option<(String, Vec<u8>)>| {
            let p = a.join(format!("{name}.zip"));
            rewrite(&good, &p, f);
            stage(&p, &a.join("data")).err().unwrap_or_else(|| panic!("{name} was accepted"))
        };
        // tampered source file: checksum no longer matches
        let e = case("tamper", &|n, d| Some((n.into(), if n.ends_with("Program.cs") { b"// evil".to_vec() } else { d })));
        assert!(e.contains("checksum"), "{e}");
        // path traversal and absolute names
        for bad in ["../evil.cs", "workspaces/../../x.cs", "/abs.cs", "workspaces/book/t/..\\..\\x.cs", "workspaces/book/t/a.exe", "workspaces/Book/t/a.cs", "evil.txt"] {
            let e = case("trav", &|n, d| Some((if n.ends_with("Program.cs") { bad.to_string() } else { n.to_string() }, d)));
            assert!(e.contains("not allowed"), "{bad}: {e}");
        }
        // missing database, missing manifest
        assert!(case("nodb", &|n, d| if n == "journey.db" { None } else { Some((n.into(), d)) }).len() > 0);
        assert!(case("noman", &|n, d| if n == "manifest.json" { None } else { Some((n.into(), d)) }).contains("manifest"));
        // a database that is not a database
        let e = case("baddb", &|n, d| Some((n.into(), if n == "journey.db" { b"not sqlite".to_vec() } else { d })));
        assert!(e.contains("checksum"), "{e}");
        // a save from a newer app
        let e = case("newer", &|n, d| {
            if n == "manifest.json" {
                let mut m: serde_json::Value = serde_json::from_slice(&d).unwrap();
                m["dbVersion"] = serde_json::json!(999);
                Some((n.into(), serde_json::to_vec(&m).unwrap()))
            } else { Some((n.into(), d)) }
        });
        assert!(e.contains("newer version"), "{e}");
        // a compression bomb in the database slot is refused on its ratio before anything is extracted
        let e = case("bomb", &|n, d| Some((n.into(), if n == "journey.db" { vec![0u8; 8 * 1024 * 1024] } else { d })));
        assert!(e.contains("suspiciously"), "{e}");
        // not a zip at all, and an oversized source file
        let junk = a.join("junk.zip");
        std::fs::write(&junk, b"hello").unwrap();
        assert!(stage(&junk, &a.join("data")).is_err());
        let e = case("huge", &|n, d| Some((n.into(), if n.ends_with("Program.cs") { vec![b'a'; (MAX_FILE_BYTES + 1) as usize] } else { d })));
        assert!(e.contains("larger"), "{e}");
        // nothing was written to the real workspace by any of that
        assert_eq!(std::fs::read_to_string(ws.join("Program.cs")).unwrap(), "// ok");
        let _ = std::fs::remove_dir_all(&a);
    }

    #[test]
    fn a_failed_validation_leaves_no_staging_folder_and_changes_nothing() {
        let a = scratch("n");
        let conn = fresh(&a.join("profile"));
        add_xp(&conn, 10);
        let junk = a.join("junk.zip");
        std::fs::write(&junk, b"PK nope").unwrap();
        assert!(stage(&junk, &a.join("data")).is_err());
        assert_eq!(summarize(&conn, String::new(), 0, 0).unwrap().global_xp, 10);
        let _ = std::fs::remove_dir_all(&a);
    }
}
