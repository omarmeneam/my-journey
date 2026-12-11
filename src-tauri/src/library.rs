//! Campaigns, registered books and reader state (bookmarks, notes, resume position),
//! plus the `book://` range-serving protocol. The frontend only sends ids; paths never cross IPC.

use crate::campaign::{self, Campaign, Summary};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use std::sync::atomic::{AtomicU64, Ordering};

/// Bytes and requests served over book:// since launch (reported only through a debug-build test command),
/// used to prove the reader fetches ranges instead of the whole file.
pub static SERVED_BYTES: AtomicU64 = AtomicU64::new(0);
pub static SERVED_REQUESTS: AtomicU64 = AtomicU64::new(0);

const MAX_RANGE_BYTES: u64 = 16 * 1024 * 1024;
const DEFAULT_CHUNK: u64 = 1024 * 1024;

// ---------- campaigns ----------

/// Import (or replace the same id+version of) a campaign. Earned progress is keyed by (campaign, version, task)
/// so importing a new version never touches existing progress.
pub fn import_campaign(conn: &Connection, json: &str) -> Result<Summary, Vec<String>> {
    let c = campaign::parse_and_validate(json)?;
    let canonical = serde_json::to_string(&c).map_err(|e| vec![e.to_string()])?;
    conn.execute(
        "INSERT INTO campaigns (id, version, title, manifest) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id, version) DO UPDATE SET title = excluded.title, manifest = excluded.manifest, imported_at = datetime('now')",
        params![c.id, c.version, c.title, canonical],
    )
    .map_err(|e| vec![e.to_string()])?;
    Ok(campaign::summarize(&c))
}

pub fn list_campaigns(conn: &Connection) -> rusqlite::Result<Vec<Summary>> {
    let mut stmt = conn.prepare("SELECT manifest FROM campaigns c WHERE version = (SELECT MAX(version) FROM campaigns WHERE id = c.id) ORDER BY id")?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for m in rows {
        if let Ok(c) = serde_json::from_str::<Campaign>(&m?) {
            out.push(campaign::summarize(&c));
        }
    }
    Ok(out)
}

/// Latest version of a campaign, or a specific one.
pub fn get_campaign(conn: &Connection, id: &str, version: Option<u32>) -> Result<Option<Campaign>, String> {
    let manifest: Option<String> = match version {
        Some(v) => conn.query_row("SELECT manifest FROM campaigns WHERE id = ?1 AND version = ?2", params![id, v], |r| r.get(0)),
        None => conn.query_row("SELECT manifest FROM campaigns WHERE id = ?1 ORDER BY version DESC LIMIT 1", params![id], |r| r.get(0)),
    }
    .optional()
    .map_err(|e| e.to_string())?;
    manifest.map(|m| serde_json::from_str(&m).map_err(|e| e.to_string())).transpose()
}

// ---------- books ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookInfo {
    pub id: String,
    pub title: String,
    pub size_bytes: i64,
    pub page_count: Option<i64>,
    /// Whether the registered file is currently present and readable.
    pub available: bool,
    pub file_name: String,
}

/// Check the file really is a PDF and return its size.
pub fn check_pdf(path: &Path) -> Result<u64, String> {
    let meta = std::fs::metadata(path).map_err(|_| "file not found or not readable".to_string())?;
    if !meta.is_file() {
        return Err("not a file".into());
    }
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
        return Err("file must have a .pdf extension".into());
    }
    let mut head = [0u8; 5];
    std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut head)).map_err(|_| "cannot read file".to_string())?;
    if &head != b"%PDF-" {
        return Err("file is not a PDF".into());
    }
    if meta.len() == 0 {
        return Err("file is empty".into());
    }
    Ok(meta.len())
}

pub fn register_book(conn: &Connection, id: &str, title: &str, path: &Path) -> Result<BookInfo, String> {
    let size = check_pdf(path)?;
    let canonical = dunce_path(path)?;
    conn.execute(
        "INSERT INTO books (id, title, path, size_bytes) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, path = excluded.path, size_bytes = excluded.size_bytes",
        params![id, title, canonical, size as i64],
    )
    .map_err(|e| e.to_string())?;
    get_book(conn, id)?.ok_or_else(|| "book vanished".into())
}

fn dunce_path(p: &Path) -> Result<String, String> {
    let c = std::fs::canonicalize(p).map_err(|e| e.to_string())?;
    let s = c.to_string_lossy().to_string();
    // Strip the \\?\ verbatim prefix canonicalize adds on Windows.
    Ok(s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s))
}

pub fn get_book(conn: &Connection, id: &str) -> Result<Option<BookInfo>, String> {
    let row = conn
        .query_row("SELECT id, title, path, size_bytes, page_count FROM books WHERE id = ?1", params![id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, Option<i64>>(4)?))
        })
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(row.map(|(id, title, path, size_bytes, page_count)| {
        let p = Path::new(&path);
        BookInfo {
            available: check_pdf(p).is_ok(),
            file_name: p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
            id,
            title,
            size_bytes,
            page_count,
        }
    }))
}

pub fn set_book_pages(conn: &Connection, id: &str, pages: i64) -> Result<(), String> {
    if !(1..=5000).contains(&pages) {
        return Err("page count out of range".into());
    }
    conn.execute("UPDATE books SET page_count = ?2 WHERE id = ?1", params![id, pages]).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn book_path(conn: &Connection, id: &str) -> Option<String> {
    conn.query_row("SELECT path FROM books WHERE id = ?1", params![id], |r| r.get(0)).ok()
}

// ---------- reader state ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderState {
    pub pdf_page: i64,
    pub zoom: f64,
    pub fit: String,
}

pub fn get_reader_state(conn: &Connection, book: &str) -> Result<ReaderState, String> {
    conn.query_row("SELECT pdf_page, zoom, fit FROM reader_state WHERE book_id = ?1", params![book], |r| {
        Ok(ReaderState { pdf_page: r.get(0)?, zoom: r.get(1)?, fit: r.get(2)? })
    })
    .optional()
    .map_err(|e| e.to_string())
    .map(|o| o.unwrap_or(ReaderState { pdf_page: 1, zoom: 1.0, fit: "width".into() }))
}

pub fn save_reader_state(conn: &Connection, book: &str, page: i64, zoom: f64, fit: &str) -> Result<(), String> {
    if page < 1 || page > 5000 || !zoom.is_finite() || !(0.1..=8.0).contains(&zoom) || !matches!(fit, "width" | "page" | "custom") {
        return Err("invalid reader state".into());
    }
    conn.execute(
        "INSERT INTO reader_state (book_id, pdf_page, zoom, fit, updated_at) VALUES (?1, ?2, ?3, ?4, strftime('%Y-%m-%d %H:%M:%f', 'now'))
         ON CONFLICT(book_id) DO UPDATE SET pdf_page = excluded.pdf_page, zoom = excluded.zoom, fit = excluded.fit, updated_at = excluded.updated_at",
        params![book, page, zoom, fit],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRead {
    pub book_id: String,
    pub pdf_page: i64,
}

/// The most recently read book and page (powers Continue).
pub fn last_read(conn: &Connection) -> Result<Option<LastRead>, String> {
    conn.query_row(
        "SELECT book_id, pdf_page FROM reader_state ORDER BY updated_at DESC, rowid DESC LIMIT 1", // millisecond timestamps
        [],
        |r| Ok(LastRead { book_id: r.get(0)?, pdf_page: r.get(1)? }),
    )
    .optional()
    .map_err(|e| e.to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub pdf_page: i64,
    pub label: String,
}

pub fn list_bookmarks(conn: &Connection, book: &str) -> Result<Vec<Bookmark>, String> {
    let mut stmt = conn.prepare("SELECT pdf_page, label FROM bookmarks WHERE book_id = ?1 ORDER BY pdf_page").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![book], |r| Ok(Bookmark { pdf_page: r.get(0)?, label: r.get(1)? })).map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// Toggles a bookmark; returns true if it now exists.
pub fn toggle_bookmark(conn: &Connection, book: &str, page: i64, label: &str) -> Result<bool, String> {
    if !(1..=5000).contains(&page) || label.len() > 200 {
        return Err("invalid bookmark".into());
    }
    let removed = conn.execute("DELETE FROM bookmarks WHERE book_id = ?1 AND pdf_page = ?2", params![book, page]).map_err(|e| e.to_string())?;
    if removed > 0 {
        return Ok(false);
    }
    conn.execute("INSERT INTO bookmarks (book_id, pdf_page, label) VALUES (?1, ?2, ?3)", params![book, page, label]).map_err(|e| e.to_string())?;
    Ok(true)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageNote {
    pub pdf_page: i64,
    pub note: String,
}

pub fn list_notes(conn: &Connection, book: &str) -> Result<Vec<PageNote>, String> {
    let mut stmt = conn.prepare("SELECT pdf_page, note FROM page_notes WHERE book_id = ?1 ORDER BY pdf_page").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![book], |r| Ok(PageNote { pdf_page: r.get(0)?, note: r.get(1)? })).map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// An empty note deletes the row.
pub fn save_note(conn: &Connection, book: &str, page: i64, note: &str) -> Result<(), String> {
    if !(1..=5000).contains(&page) || note.len() > 20_000 {
        return Err("invalid note".into());
    }
    if note.trim().is_empty() {
        conn.execute("DELETE FROM page_notes WHERE book_id = ?1 AND pdf_page = ?2", params![book, page]).map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO page_notes (book_id, pdf_page, note) VALUES (?1, ?2, ?3)
             ON CONFLICT(book_id, pdf_page) DO UPDATE SET note = excluded.note, updated_at = datetime('now')",
            params![book, page, note],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ---------- book:// protocol ----------

/// Parse a single `Range` header against a file of `len` bytes. `None` = no/invalid header (serve the default chunk).
/// Returns inclusive (start, end) clamped to the file and to MAX_RANGE_BYTES, or Err(()) when unsatisfiable.
pub fn parse_range(header: Option<&str>, len: u64) -> Result<(u64, u64), ()> {
    if len == 0 {
        return Err(());
    }
    let clamp = |s: u64, e: u64| (s, e.min(len - 1).min(s.saturating_add(MAX_RANGE_BYTES - 1)));
    let Some(h) = header else { return Ok(clamp(0, DEFAULT_CHUNK - 1)) };
    let Some(spec) = h.trim().strip_prefix("bytes=") else { return Ok(clamp(0, DEFAULT_CHUNK - 1)) };
    if spec.contains(',') {
        return Err(()); // multi-range is not supported
    }
    let (a, b) = spec.split_once('-').ok_or(())?;
    let (start, end) = match (a.trim(), b.trim()) {
        ("", "") => return Err(()),
        ("", suffix) => {
            let n: u64 = suffix.parse().map_err(|_| ())?;
            if n == 0 {
                return Err(());
            }
            (len.saturating_sub(n), len - 1)
        }
        (s, "") => (s.parse().map_err(|_| ())?, len - 1),
        (s, e) => (s.parse().map_err(|_| ())?, e.parse().map_err(|_| ())?),
    };
    if start >= len || end < start {
        return Err(());
    }
    Ok(clamp(start, end))
}

pub struct ServedRange {
    pub bytes: Vec<u8>,
    pub start: u64,
    pub end: u64,
    pub total: u64,
}

pub enum ServeError {
    NotFound,
    Unsatisfiable(u64),
    Io,
}

/// Convenience for tests and callers that hold a connection. The protocol handler instead resolves the path under the
/// lock and calls `read_range_at` after releasing it, so slow disk reads never block other database commands.
#[cfg(test)]
pub fn read_range(conn: &Connection, book_id: &str, range_header: Option<&str>) -> Result<ServedRange, ServeError> {
    let path = book_path(conn, book_id).ok_or(ServeError::NotFound)?;
    read_range_at(&path, range_header)
}

pub fn read_range_at(path: &str, range_header: Option<&str>) -> Result<ServedRange, ServeError> {
    let mut f = std::fs::File::open(path).map_err(|_| ServeError::NotFound)?;
    let total = f.metadata().map_err(|_| ServeError::Io)?.len();
    let (start, end) = parse_range(range_header, total).map_err(|_| ServeError::Unsatisfiable(total))?;
    f.seek(SeekFrom::Start(start)).map_err(|_| ServeError::Io)?;
    let mut bytes = vec![0u8; (end - start + 1) as usize];
    f.read_exact(&mut bytes).map_err(|_| ServeError::Io)?;
    SERVED_BYTES.fetch_add(bytes.len() as u64, Ordering::Relaxed);
    SERVED_REQUESTS.fetch_add(1, Ordering::Relaxed);
    Ok(ServedRange { bytes, start, end, total })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn mem() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }
    fn tmp_pdf(name: &str, body: &[u8]) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("myjourney-test-{name}-{}.pdf", std::process::id()));
        std::fs::File::create(&p).unwrap().write_all(body).unwrap();
        p
    }

    #[test]
    fn range_parsing() {
        assert_eq!(parse_range(Some("bytes=0-99"), 1000), Ok((0, 99)));
        assert_eq!(parse_range(Some("bytes=900-"), 1000), Ok((900, 999)));
        assert_eq!(parse_range(Some("bytes=-100"), 1000), Ok((900, 999)));
        assert_eq!(parse_range(Some("bytes=990-5000"), 1000), Ok((990, 999)));
        assert_eq!(parse_range(None, 10), Ok((0, 9)));
        assert!(parse_range(Some("bytes=1000-1001"), 1000).is_err());
        assert!(parse_range(Some("bytes=5-2"), 1000).is_err());
        assert!(parse_range(Some("bytes=0-1,5-6"), 1000).is_err());
        assert!(parse_range(Some("bytes=-0"), 1000).is_err());
        assert!(parse_range(Some("bytes=abc-def"), 1000).is_err());
        assert!(parse_range(Some("bytes=0-0"), 0).is_err());
        // Huge ranges are clamped to the cap.
        let big = 100 * 1024 * 1024;
        assert_eq!(parse_range(Some("bytes=0-"), big), Ok((0, MAX_RANGE_BYTES - 1)));
    }

    #[test]
    fn registers_only_real_pdfs() {
        let c = mem();
        let good = tmp_pdf("good", b"%PDF-1.3\nhello");
        let b = register_book(&c, "bk", "Book", &good).unwrap();
        assert!(b.available && b.size_bytes > 0);
        let fake = tmp_pdf("fake", b"not a pdf at all");
        assert!(register_book(&c, "bk2", "Fake", &fake).is_err());
        let txt = std::env::temp_dir().join(format!("myjourney-test-x-{}.txt", std::process::id()));
        std::fs::write(&txt, b"%PDF-1.3").unwrap();
        assert!(register_book(&c, "bk3", "Txt", &txt).is_err());
        assert!(register_book(&c, "bk4", "Missing", Path::new("C:/definitely/not/here.pdf")).is_err());
        for p in [good, fake, txt] { let _ = std::fs::remove_file(p); }
    }

    #[test]
    fn serves_ranges_only_for_registered_ids() {
        let c = mem();
        let body: Vec<u8> = b"%PDF-1.3\n".iter().copied().chain((0..200u8).map(|i| i)).collect();
        let p = tmp_pdf("serve", &body);
        register_book(&c, "bk", "Book", &p).unwrap();
        let r = read_range(&c, "bk", Some("bytes=9-18")).ok().unwrap();
        assert_eq!((r.start, r.end, r.total), (9, 18, body.len() as u64));
        assert_eq!(r.bytes, &body[9..19]);
        assert!(matches!(read_range(&c, "nope", None), Err(ServeError::NotFound)));
        assert!(matches!(read_range(&c, "../bk", None), Err(ServeError::NotFound)));
        assert!(matches!(read_range(&c, "bk", Some("bytes=9999-")), Err(ServeError::Unsatisfiable(_))));
        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn missing_file_is_reported_unavailable_not_crash() {
        let c = mem();
        let p = tmp_pdf("gone", b"%PDF-1.3\nx");
        register_book(&c, "bk", "Book", &p).unwrap();
        std::fs::remove_file(&p).unwrap();
        assert!(!get_book(&c, "bk").unwrap().unwrap().available);
        assert!(matches!(read_range(&c, "bk", None), Err(ServeError::NotFound)));
    }

    #[test]
    fn last_read_follows_the_most_recent_save_even_within_a_second() {
        let c = mem();
        let p = tmp_pdf("lr", b"%PDF-1.3\nx");
        register_book(&c, "a", "A", &p).unwrap();
        register_book(&c, "b", "B", &p).unwrap();
        save_reader_state(&c, "b", 3, 1.0, "width").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        save_reader_state(&c, "a", 9, 1.0, "width").unwrap();
        assert_eq!(last_read(&c).unwrap().unwrap().book_id, "a");
        std::thread::sleep(std::time::Duration::from_millis(5));
        save_reader_state(&c, "b", 4, 1.0, "width").unwrap();
        assert_eq!(last_read(&c).unwrap().unwrap().book_id, "b");
        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn reader_state_bookmarks_and_notes() {
        let c = mem();
        let p = tmp_pdf("rs", b"%PDF-1.3\nx");
        register_book(&c, "bk", "Book", &p).unwrap();
        assert!(last_read(&c).unwrap().is_none());
        assert_eq!(get_reader_state(&c, "bk").unwrap().pdf_page, 1);
        save_reader_state(&c, "bk", 42, 1.5, "custom").unwrap();
        let s = get_reader_state(&c, "bk").unwrap();
        assert_eq!((s.pdf_page, s.zoom, s.fit.as_str()), (42, 1.5, "custom"));
        let lr = last_read(&c).unwrap().unwrap();
        assert_eq!((lr.book_id.as_str(), lr.pdf_page), ("bk", 42));
        assert!(save_reader_state(&c, "bk", 0, 1.0, "width").is_err());
        assert!(save_reader_state(&c, "bk", 3, f64::NAN, "width").is_err());
        assert!(save_reader_state(&c, "bk", 3, 1.0, "evil").is_err());
        assert!(toggle_bookmark(&c, "bk", 7, "x").unwrap());
        assert_eq!(list_bookmarks(&c, "bk").unwrap().len(), 1);
        assert!(!toggle_bookmark(&c, "bk", 7, "x").unwrap());
        assert!(list_bookmarks(&c, "bk").unwrap().is_empty());
        save_note(&c, "bk", 9, "remember this").unwrap();
        assert_eq!(list_notes(&c, "bk").unwrap()[0].note, "remember this");
        save_note(&c, "bk", 9, "  ").unwrap();
        assert!(list_notes(&c, "bk").unwrap().is_empty());
        // Unknown book is refused by the foreign key.
        assert!(save_note(&c, "ghost", 1, "x").is_err());
        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn campaign_import_is_versioned_and_replaces_same_version() {
        let c = mem();
        let json = r#"{"schema":"myjourney.campaign.v1","id":"s","version":1,"title":"S","book":{"title":"B","pdfPages":50,"pageOffset":0},
          "levels":[{"rank":1,"cumulativeXp":0}],"parts":[{"id":"p","title":"P"}],
          "chapters":[{"id":"c","partId":"p","number":"1","title":"C","printedStart":1,"printedEnd":10}],
          "tasks":[{"id":"t","chapterId":"c","title":"T","kind":"challenge","printedPage":2,"bookXp":10,"assessment":{"adapter":"unmapped"},"verification":"unverified"}]}"#;
        import_campaign(&c, json).unwrap();
        import_campaign(&c, json).unwrap();
        import_campaign(&c, &json.replace("\"version\":1", "\"version\":2")).unwrap();
        // The list shows only the latest version per campaign; older versions stay stored.
        let listed = list_campaigns(&c).unwrap();
        assert_eq!((listed.len(), listed[0].version), (1, 2));
        assert_eq!(get_campaign(&c, "s", None).unwrap().unwrap().version, 2);
        assert_eq!(get_campaign(&c, "s", Some(1)).unwrap().unwrap().version, 1);
        assert!(import_campaign(&c, "{}").is_err());
        assert_eq!(list_campaigns(&c).unwrap().len(), 1);
    }
}
