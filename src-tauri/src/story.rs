//! The "My Story" wall: cards about the owner's own history, typed by hand or read from a LinkedIn data export the owner picks.
//! Nothing in the progression code reads these cards, so they can never give XP, coins, ranks, skills or achievements. The app
//! never contacts LinkedIn: the only input is a zip file on this computer, and only six named tables of it are opened (from Profile.csv
//! only the headline and summary are used).

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::io::Read;

pub const KINDS: &[&str] = &["work", "education", "project", "certificate", "skill", "note"];
pub const MAX_CARDS: usize = 500;
const MAX_ENTRIES: usize = 5000;
const MAX_CSV_BYTES: u64 = 5 * 1024 * 1024;
const MAX_RATIO: u64 = 200;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardInput {
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub org: String,
    #[serde(default)]
    pub starts: String,
    #[serde(default)]
    pub ends: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub url: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: i64,
    #[serde(flatten)]
    pub card: CardInput,
    pub source: String,
    pub updated_at: String,
}

fn plain(s: &str, max: usize, keep_newlines: bool) -> String {
    let t: String = s.chars().filter(|c| !c.is_control() || (keep_newlines && *c == '\n')).collect();
    t.trim().chars().take(max).collect()
}

/// A card as it will be stored: short plain text, a known kind, and a link that is only ever displayed as text.
pub fn clean(c: &CardInput) -> Result<CardInput, String> {
    if !KINDS.contains(&c.kind.as_str()) {
        return Err("unknown card kind".into());
    }
    let title = plain(&c.title, 120, false);
    if title.is_empty() {
        return Err("a card needs a title".into());
    }
    let url = plain(&c.url, 300, false);
    if !url.is_empty() && !url.starts_with("https://") {
        return Err("a link must start with https:// (it is shown as text, never opened by the app)".into());
    }
    Ok(CardInput { kind: c.kind.clone(), title, org: plain(&c.org, 120, false), starts: plain(&c.starts, 30, false), ends: plain(&c.ends, 30, false), body: plain(&c.body, 4000, true), url })
}

pub fn list(conn: &Connection) -> Result<Vec<Card>, String> {
    let mut stmt = conn.prepare("SELECT id, kind, title, org, starts, ends, body, url, source, updated_at FROM story_cards ORDER BY kind, id").map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok(Card { id: r.get(0)?, card: CardInput { kind: r.get(1)?, title: r.get(2)?, org: r.get(3)?, starts: r.get(4)?, ends: r.get(5)?, body: r.get(6)?, url: r.get(7)? }, source: r.get(8)?, updated_at: r.get(9)? }))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

fn count(conn: &Connection) -> Result<usize, String> {
    conn.query_row("SELECT COUNT(*) FROM story_cards", [], |r| r.get::<_, i64>(0)).map(|n| n as usize).map_err(|e| e.to_string())
}

pub fn save(conn: &Connection, id: Option<i64>, input: &CardInput) -> Result<i64, String> {
    let c = clean(input)?;
    match id {
        Some(id) => {
            // An edited card is the owner's own words now, whatever it was imported as.
            let n = conn
                .execute("UPDATE story_cards SET source='manual', kind=?2, title=?3, org=?4, starts=?5, ends=?6, body=?7, url=?8, updated_at=datetime('now') WHERE id=?1", params![id, c.kind, c.title, c.org, c.starts, c.ends, c.body, c.url])
                .map_err(|e| e.to_string())?;
            if n == 0 { Err("no card with that id".into()) } else { Ok(id) }
        }
        None => {
            if count(conn)? >= MAX_CARDS {
                return Err(format!("the wall holds at most {MAX_CARDS} cards"));
            }
            insert(conn, &c, "manual")
        }
    }
}

fn insert(conn: &Connection, c: &CardInput, source: &str) -> Result<i64, String> {
    conn.execute(
        "INSERT INTO story_cards (kind, title, org, starts, ends, body, url, source, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, datetime('now'), datetime('now'))",
        params![c.kind, c.title, c.org, c.starts, c.ends, c.body, c.url, source],
    )
    .map_err(|e| e.to_string())?;
    Ok(conn.last_insert_rowid())
}

pub fn delete(conn: &Connection, id: i64) -> Result<(), String> {
    conn.execute("DELETE FROM story_cards WHERE id = ?1", params![id]).map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Committed {
    pub added: usize,
    pub skipped: usize,
}

/// Store the cards the owner ticked in the preview. A card that is already on the wall (same kind, title, organisation and
/// start) is skipped, so importing the same export twice changes nothing.
pub fn commit_import(conn: &mut Connection, cards: &[CardInput]) -> Result<Committed, String> {
    if cards.len() > MAX_CARDS {
        return Err("too many cards in one import".into());
    }
    let free = MAX_CARDS.saturating_sub(count(conn)?);
    if cards.len() > free {
        return Err(format!("the wall has room for {free} more cards and {} were chosen: untick some, or delete cards you no longer want", cards.len()));
    }
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let (mut added, mut skipped) = (0, 0);
    for raw in cards {
        let c = clean(raw)?;
        // The About note has a fixed title: its text decides whether it is the same card.
        let exists: i64 = tx.query_row("SELECT COUNT(*) FROM story_cards WHERE kind=?1 AND title=?2 AND org=?3 AND starts=?4 AND (kind <> 'note' OR body = ?5)", params![c.kind, c.title, c.org, c.starts, c.body], |r| r.get(0)).map_err(|e| e.to_string())?;
        if exists > 0 {
            skipped += 1;
            continue;
        }
        if count(&tx)? >= MAX_CARDS {
            return Err(format!("the wall holds at most {MAX_CARDS} cards"));
        }
        insert(&tx, &c, "linkedin-export")?;
        added += 1;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Committed { added, skipped })
}

// ---------- LinkedIn data export (zip of CSV files) ----------

/// RFC 4180: quoted fields, doubled quotes, line breaks inside quotes, an optional byte-order mark.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (mut rows, mut row, mut field) = (Vec::new(), Vec::new(), String::new());
    let (mut quoted, mut chars) = (false, text.chars().peekable());
    while let Some(c) = chars.next() {
        match (quoted, c) {
            (true, '"') => {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            }
            (true, _) => field.push(c),
            (false, '"') if field.is_empty() => quoted = true,
            (false, ',') => row.push(std::mem::take(&mut field)),
            (false, '\r') => {}
            (false, '\n') => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            (false, _) => field.push(c),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// The rows of a table as header-keyed values. The header is the first row that has every wanted column, so notes placed above
/// it (LinkedIn does that in some files) are skipped.
fn table(text: &str, wanted: &[&str]) -> Option<Vec<std::collections::BTreeMap<String, String>>> {
    let rows = parse_csv(text);
    let at = rows.iter().position(|r| wanted.iter().all(|w| r.iter().any(|h| h.trim().eq_ignore_ascii_case(w))))?;
    let head: Vec<String> = rows[at].iter().map(|h| h.trim().to_ascii_lowercase()).collect();
    Some(rows[at + 1..].iter().filter(|r| r.iter().any(|f| !f.trim().is_empty())).map(|r| head.iter().cloned().zip(r.iter().cloned()).collect()).collect())
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub cards: Vec<CardInput>,
    /// The tables that were found and read.
    pub read: Vec<String>,
    /// Tables that were wanted but missing or unreadable (the owner is told, nothing is guessed).
    pub missing: Vec<String>,
    /// Files in the archive that were not opened at all (messages, connections, and so on).
    pub unopened: usize,
    /// Cards beyond the wall's limit that the preview does not list (0 normally).
    pub truncated: usize,
}

const TABLES: &[(&str, &[&str])] = &[
    ("Positions.csv", &["company name", "title"]),
    ("Education.csv", &["school name"]),
    ("Certifications.csv", &["name"]),
    ("Skills.csv", &["name"]),
    ("Projects.csv", &["title"]),
    ("Profile.csv", &["headline"]),
];

pub fn read_export(archive: &std::path::Path) -> Result<Preview, String> {
    let meta = std::fs::metadata(archive).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("pick the .zip file LinkedIn sent you".into());
    }
    if meta.len() > 16 * 1024 * 1024 * 1024 {
        return Err("that file is larger than 16 GiB, which this app will not open".into());
    }
    let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).map_err(|e| e.to_string())?).map_err(|_| "this is not a zip file".to_string())?;
    if zip.len() == 0 || zip.len() > MAX_ENTRIES {
        return Err(format!("the archive has {} entries; at most {MAX_ENTRIES} are accepted", zip.len()));
    }
    let mut texts: std::collections::BTreeMap<&str, String> = Default::default();
    let mut unopened = 0;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        if f.is_dir() {
            continue;
        }
        let full = f.name().map(|n| n.into_owned()).unwrap_or_default();
        let last = full.rsplit(['/', '\\']).next().unwrap_or("").to_ascii_lowercase();
        let Some((name, _)) = TABLES.iter().find(|(n, _)| n.to_ascii_lowercase() == last) else {
            unopened += 1;
            continue;
        };
        if f.size() > MAX_CSV_BYTES || (f.size() > 1024 * 1024 && f.compressed_size() > 0 && f.size() / f.compressed_size() > MAX_RATIO) {
            return Err(format!("{name} is too large to import"));
        }
        let mut data = Vec::new();
        (&mut f).take(MAX_CSV_BYTES + 1).read_to_end(&mut data).map_err(|e| format!("could not read {name}: {e}"))?;
        if data.len() as u64 > MAX_CSV_BYTES {
            return Err(format!("{name} is too large to import"));
        }
        texts.entry(name).or_insert_with(|| String::from_utf8_lossy(&data).into_owned());
    }
    let (mut cards, mut read, mut missing, mut truncated) = (Vec::new(), Vec::new(), Vec::new(), 0usize);
    for (name, wanted) in TABLES {
        let Some(rows) = texts.get(name).and_then(|t| table(t, wanted)) else {
            if *name != "Profile.csv" {
                missing.push((*name).to_string());
            }
            continue;
        };
        read.push((*name).to_string());
        let g = |r: &std::collections::BTreeMap<String, String>, k: &str| r.get(k).cloned().unwrap_or_default();
        for r in rows {
            let card = match *name {
                "Positions.csv" => CardInput { kind: "work".into(), title: g(&r, "title"), org: g(&r, "company name"), starts: g(&r, "started on"), ends: g(&r, "finished on"), body: g(&r, "description"), url: String::new() },
                "Education.csv" => CardInput { kind: "education".into(), title: if g(&r, "degree name").trim().is_empty() { g(&r, "school name") } else { g(&r, "degree name") }, org: g(&r, "school name"), starts: g(&r, "start date"), ends: g(&r, "end date"), body: g(&r, "notes"), url: String::new() },
                "Certifications.csv" => CardInput { kind: "certificate".into(), title: g(&r, "name"), org: g(&r, "authority"), starts: g(&r, "started on"), ends: g(&r, "finished on"), body: String::new(), url: g(&r, "url") },
                "Skills.csv" => CardInput { kind: "skill".into(), title: g(&r, "name"), org: String::new(), starts: String::new(), ends: String::new(), body: String::new(), url: String::new() },
                "Projects.csv" => CardInput { kind: "project".into(), title: g(&r, "title"), org: String::new(), starts: g(&r, "started on"), ends: g(&r, "finished on"), body: g(&r, "description"), url: g(&r, "url") },
                _ => CardInput { kind: "note".into(), title: "About (headline and summary)".into(), org: String::new(), starts: String::new(), ends: String::new(), body: [g(&r, "headline"), g(&r, "summary")].iter().filter(|s| !s.trim().is_empty()).cloned().collect::<Vec<_>>().join("\n\n"), url: String::new() },
            };
            // A card that cannot be stored as is (for example a link that is not https) is kept without the link, not dropped.
            let card = match clean(&card) {
                Ok(c) => c,
                Err(_) => match clean(&CardInput { url: String::new(), ..card }) {
                    Ok(c) => c,
                    Err(_) => continue,
                },
            };
            if card.kind == "note" && card.body.is_empty() {
                continue;
            }
            if cards.len() < MAX_CARDS {
                cards.push(card);
            } else {
                truncated += 1;
            }
        }
    }
    if read.is_empty() {
        return Err("none of the expected tables (Positions, Education, Certifications, Skills, Projects, Profile) were found: is this the LinkedIn data export?".into());
    }
    Ok(Preview { cards, read, missing, unopened, truncated })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn mem() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        c
    }
    fn card(kind: &str, title: &str) -> CardInput {
        CardInput { kind: kind.into(), title: title.into(), org: "Org".into(), starts: "2020".into(), ends: String::new(), body: String::new(), url: String::new() }
    }

    #[test]
    fn cards_are_validated_stored_edited_and_deleted() {
        let c = mem();
        let id = save(&c, None, &card("work", "Engineer")).unwrap();
        assert_eq!(list(&c).unwrap().len(), 1);
        save(&c, Some(id), &CardInput { body: "line one\nline two".into(), ..card("work", "Senior engineer") }).unwrap();
        let l = list(&c).unwrap();
        assert_eq!((l[0].card.title.as_str(), l[0].card.body.as_str(), l[0].source.as_str()), ("Senior engineer", "line one\nline two", "manual"));
        assert!(save(&c, None, &card("hobby", "x")).is_err(), "unknown kind");
        assert!(save(&c, None, &card("work", "  \u{7} ")).is_err(), "empty title after cleaning");
        assert!(save(&c, None, &CardInput { url: "javascript:alert(1)".into(), ..card("project", "p") }).is_err());
        assert!(save(&c, None, &CardInput { url: "file:///C:/x".into(), ..card("project", "p") }).is_err());
        assert!(save(&c, None, &CardInput { url: "http://plain.example".into(), ..card("project", "p") }).is_err(), "https only");
        assert!(save(&c, Some(999), &card("work", "x")).is_err());
        assert_eq!(clean(&card("note", &"x".repeat(500))).unwrap().title.chars().count(), 120);
        delete(&c, id).unwrap();
        assert!(list(&c).unwrap().is_empty());
    }

    #[test]
    fn importing_twice_adds_nothing_and_the_wall_has_a_limit() {
        let mut c = mem();
        let cards = vec![card("work", "A"), card("skill", "Rust")];
        assert_eq!(commit_import(&mut c, &cards).unwrap(), Committed { added: 2, skipped: 0 });
        assert_eq!(commit_import(&mut c, &cards).unwrap(), Committed { added: 0, skipped: 2 });
        assert!(list(&c).unwrap().iter().all(|x| x.source == "linkedin-export"));
        let many: Vec<CardInput> = (0..MAX_CARDS).map(|i| card("skill", &format!("s{i}"))).collect();
        let e = commit_import(&mut c, &many).unwrap_err();
        assert!(e.contains("room for 498 more"), "{e}");
        assert_eq!(list(&c).unwrap().len(), 2, "a refused import stores nothing");
        // an imported card that was edited by hand is the owner's own
        let id = list(&c).unwrap()[0].id;
        save(&c, Some(id), &card("work", "Mine now")).unwrap();
        assert_eq!(list(&c).unwrap().iter().find(|x| x.id == id).unwrap().source, "manual");
        // the About note is the same card only while its text is the same
        let note = |b: &str| CardInput { body: b.into(), ..card("note", "About") };
        assert_eq!(commit_import(&mut c, &[note("one")]).unwrap().added, 1);
        assert_eq!(commit_import(&mut c, &[note("one")]).unwrap().skipped, 1);
        assert_eq!(commit_import(&mut c, &[note("two")]).unwrap().added, 1);
    }

    #[test]
    fn nothing_on_the_wall_touches_progress() {
        let mut c = mem();
        commit_import(&mut c, &[card("certificate", "Cert"), card("work", "Job")]).unwrap();
        let n: i64 = c.query_row("SELECT (SELECT COUNT(*) FROM global_xp_ledger) + (SELECT COUNT(*) FROM task_attempts) + (SELECT COUNT(*) FROM study_sessions)", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn csv_handles_quotes_line_breaks_bom_and_notes_above_the_header() {
        let rows = parse_csv("\u{feff}a,b\r\n\"x, y\",\"he said \"\"hi\"\"\"\r\n\"two\nlines\",z\r\n");
        assert_eq!(rows, vec![vec!["a", "b"], vec!["x, y", "he said \"hi\""], vec!["two\nlines", "z"]]);
        let t = table("Notes:\n\"some note\"\n\nName,Url\nCert A,https://x.example\n,\n", &["name"]).unwrap();
        assert_eq!(t.len(), 1);
        assert_eq!(t[0]["name"], "Cert A");
        assert!(table("Other,Columns\n1,2\n", &["name"]).is_none());
    }

    fn zip_with(files: &[(&str, &str)]) -> std::path::PathBuf {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!("mj-story-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{}.zip", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        let mut w = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        for (n, t) in files {
            w.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(t.as_bytes()).unwrap();
        }
        w.finish().unwrap();
        path
    }

    #[test]
    fn a_linkedin_style_export_becomes_cards_and_unrelated_files_are_never_opened() {
        let p = zip_with(&[
            ("Positions.csv", "Company Name,Title,Description,Location,Started On,Finished On\nAcme,Engineer,\"Built things,\nreally\",Remote,Jan 2020,\n"),
            ("Education.csv", "School Name,Start Date,End Date,Notes,Degree Name,Activities\nUni,2015,2019,,BSc,\n"),
            ("Certifications.csv", "Name,Url,Authority,Started On,Finished On,License Number\nCert,javascript:alert(1),Body,2021,,\n"),
            ("Skills.csv", "Name\nC#\nSQL\n"),
            ("Profile.csv", "First Name,Last Name,Headline,Summary,Geo Location\nA,B,Dev,I like code,Somewhere\n"),
            ("Messages.csv", "FROM,TO,CONTENT\nsecret,secret,secret\n"),
            ("Connections.csv", "First Name\nsecret\n"),
        ]);
        let pv = read_export(&p).unwrap();
        assert_eq!(pv.unopened, 2);
        assert_eq!(pv.read.len(), 5);
        assert_eq!(pv.missing, vec!["Projects.csv".to_string()]);
        let kinds: Vec<&str> = pv.cards.iter().map(|c| c.kind.as_str()).collect();
        assert_eq!(kinds, vec!["work", "education", "certificate", "skill", "skill", "note"]);
        assert_eq!(pv.cards[0].body, "Built things,\nreally");
        assert_eq!(pv.cards[1].title, "BSc");
        assert_eq!(pv.cards[2].url, "", "an unsafe link is dropped but the card is kept");
        assert!(pv.cards.iter().all(|c| !c.body.contains("secret") && !c.body.contains("Somewhere")), "only headline and summary are taken from the profile");
        assert_eq!(pv.cards[5].body, "Dev\n\nI like code");
    }

    #[test]
    fn archives_that_are_not_exports_or_are_oversized_are_refused() {
        assert!(read_export(&zip_with(&[("notes.txt", "hello")])).is_err());
        assert!(read_export(&std::env::temp_dir().join("mj-does-not-exist.zip")).is_err());
        let bad = std::env::temp_dir().join("mj-story-not-a-zip.zip");
        std::fs::write(&bad, b"not a zip").unwrap();
        assert!(read_export(&bad).is_err());
        let big = format!("Name\n{}", "x\n".repeat(3 * 1024 * 1024));
        assert!(read_export(&zip_with(&[("Skills.csv", big.as_str())])).is_err(), "a table over 5 MiB is refused");
    }
}
