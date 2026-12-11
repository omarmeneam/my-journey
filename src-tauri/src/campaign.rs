//! Campaign manifest model (schema v1) and the one authoritative validator.
//! Manifests are JSON only: unknown fields are rejected, so a manifest cannot carry commands or scripts,
//! and every free-form string in `assessment.params` is scanned for absolute paths and command-like keys.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

pub const SCHEMA_ID: &str = "myjourney.campaign.v1";
pub const MAX_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
const MAX_TASKS: usize = 2000;
const MAX_TEXT: usize = 300;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Campaign {
    pub schema: String,
    pub id: String,
    pub version: u32,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub book: BookInfo,
    pub levels: Vec<Level>,
    pub parts: Vec<Part>,
    pub chapters: Vec<Chapter>,
    pub tasks: Vec<Task>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lessons: Vec<Lesson>,
    /// What the playlist audit found, when the lessons come from one: how many items the source reported and how many it listed.
    /// The difference is unresolved content: shown and labelled, never given an identity, never counted as watched.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub playlist_audit: Option<PlaylistAudit>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PlaylistAudit {
    /// Items the playlist page said it holds.
    pub reported: u32,
    /// Items it actually listed (and that the audit could identify).
    pub listed: u32,
    /// Date of the audit, YYYY-MM-DD.
    pub checked_on: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BookInfo {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition: Option<String>,
    pub pdf_pages: u32,
    /// PDF page number = printed page number + page_offset.
    pub page_offset: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Level {
    pub rank: u32,
    pub cumulative_xp: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Part {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Chapter {
    pub id: String,
    pub part_id: String,
    /// Display number such as "7" or "A".
    pub number: String,
    pub title: String,
    pub printed_start: u32,
    pub printed_end: u32,
    /// Whether `printed_end` was derived (next chapter start - 1) rather than read.
    #[serde(default)]
    pub end_derived: bool,
    /// Name of the skill this chapter builds (the skill tree groups chapters that share a name).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill: Option<String>,
}

/// A video lesson that supports one or more chapters. Only the provider's video id is stored: the address is built by the
/// app, so a manifest can never point the browser anywhere else.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Lesson {
    pub id: String,
    pub chapter_ids: Vec<String>,
    pub title: String,
    /// YouTube video id (11 characters).
    pub video_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub playlist_id: Option<String>,
    /// Duration text exactly as the playlist page showed it; absent when it was not obtained.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_text: Option<String>,
    /// True when the id and title were both confirmed (playlist page and the provider's oEmbed answer agreed).
    pub title_verified: bool,
    /// Whether the chapter mapping was read from a source (`verified`) or chosen by topic from the titles (`inferred`).
    pub mapping: Verification,
    /// Position in the source playlist (1-based), when the audit recorded it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub playlist_position: Option<u32>,
    /// Length in seconds; only present when it was read from a source, never estimated.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<u32>,
    /// `required` lessons are part of their chapter's unit; `supplementary` ones are optional side quests. Default: required.
    #[serde(default)]
    pub role: LessonRole,
    /// `deferred` = could not be played or checked when the playlist was audited: never counted as watched, never blocks.
    #[serde(default)]
    pub availability: Availability,
    /// One short original sentence on why the lesson sits where it does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rationale: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LessonRole {
    #[default]
    Required,
    Supplementary,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Availability {
    #[default]
    Available,
    Deferred,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TaskKind {
    KnowledgeCheck,
    Challenge,
    Boss,
    CoreGame,
    Expansion,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Verification {
    Verified,
    Inferred,
    Unverified,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Adapter {
    Knowledge,
    Setup,
    ConsoleIo,
    SourceCheck,
    UnitTest,
    ManualRubric,
    FreeForm,
    /// Not yet mapped to a gradable assessment: the task is shown but cannot be completed.
    Unmapped,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Assessment {
    pub adapter: Adapter,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub chapter_id: String,
    pub title: String,
    pub kind: TaskKind,
    pub printed_page: u32,
    /// Book XP printed in the tracker. `None` means unknown (flagged for review, never guessed).
    pub book_xp: Option<u32>,
    #[serde(default = "default_true")]
    pub required: bool,
    #[serde(default)]
    pub prerequisites: Vec<String>,
    pub assessment: Assessment,
    pub verification: Verification,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

fn default_true() -> bool {
    true
}

fn valid_id(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 80
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// True for anything that could address the host filesystem or network rather than plain text: absolute or rooted paths,
/// drive prefixes (`C:`, `C:foo`), UNC, `~`, `scheme://` URLs, `%ENV%` references, and any `..` path component.
fn looks_like_path(s: &str) -> bool {
    let b = s.as_bytes();
    if s.starts_with('\\') || s.starts_with('/') || s.starts_with('~') || s.contains("://") {
        return true;
    }
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        return true;
    }
    if s.split(['/', '\\']).any(|part| part == "..") {
        return true;
    }
    // %NAME% environment references
    let mut rest = s;
    while let Some(i) = rest.find('%') {
        let after = &rest[i + 1..];
        match after.find('%') {
            Some(j) if j > 0 && after[..j].bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_') && !after.as_bytes()[0].is_ascii_digit() => return true,
            Some(j) => rest = &after[j..],
            None => break,
        }
    }
    false
}

const FORBIDDEN_KEYS: &[&str] = &["command", "cmd", "script", "exec", "shell", "powershell", "path", "file", "url", "import"];

fn scan_params(v: &Value, depth: usize, errs: &mut Vec<String>, at: &str) {
    if depth > 8 {
        errs.push(format!("{at}: params nested too deeply"));
        return;
    }
    match v {
        Value::String(s) => {
            if s.len() > 4000 {
                errs.push(format!("{at}: string too long"));
            }
            if looks_like_path(s) {
                errs.push(format!("{at}: paths, URLs and environment references are not allowed"));
            }
        }
        Value::Array(a) => a.iter().enumerate().for_each(|(i, x)| scan_params(x, depth + 1, errs, &format!("{at}[{i}]"))),
        Value::Object(m) => {
            for (k, x) in m {
                if FORBIDDEN_KEYS.contains(&k.to_ascii_lowercase().as_str()) {
                    errs.push(format!("{at}.{k}: key not allowed in a manifest"));
                }
                scan_params(x, depth + 1, errs, &format!("{at}.{k}"));
            }
        }
        _ => {}
    }
}

/// Parse and validate. Returns the campaign, or every problem found (not just the first).
pub fn parse_and_validate(json: &str) -> Result<Campaign, Vec<String>> {
    if json.len() > MAX_MANIFEST_BYTES {
        return Err(vec![format!("manifest larger than {} bytes", MAX_MANIFEST_BYTES)]);
    }
    let c: Campaign = serde_json::from_str(json).map_err(|e| vec![format!("invalid JSON or unknown field: {e}")])?;
    validate(&c).map(|_| c)
}

pub fn validate(c: &Campaign) -> Result<(), Vec<String>> {
    let mut audit_errors = Vec::new();
    if let Some(a) = &c.playlist_audit {
        let date_ok = a.checked_on.len() == 10 && a.checked_on.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
        if a.listed > a.reported || a.reported > 5000 || !date_ok {
            audit_errors.push("playlistAudit must have listed <= reported <= 5000 and a YYYY-MM-DD date".to_string());
        }
        // `listed` is what the audit identified, and every identified item is a lesson: a stale audit would show a false count
        if a.listed as usize != c.lessons.len() {
            audit_errors.push(format!("playlistAudit.listed ({}) must equal the number of lessons ({}); re-run the audit after changing the lessons", a.listed, c.lessons.len()));
        }
    }
    let mut e: Vec<String> = audit_errors;
    if c.schema != SCHEMA_ID {
        e.push(format!("schema must be \"{SCHEMA_ID}\""));
    }
    if !valid_id(&c.id) {
        e.push("id must be lowercase letters, digits and hyphens".into());
    }
    if c.version == 0 {
        e.push("version must be 1 or greater".into());
    }
    for (label, t) in [("title", &c.title), ("book.title", &c.book.title)] {
        if t.trim().is_empty() || t.len() > MAX_TEXT {
            e.push(format!("{label} must be 1-{MAX_TEXT} characters"));
        }
    }
    if c.book.pdf_pages == 0 || c.book.pdf_pages > 5000 {
        e.push("book.pdfPages must be 1-5000".into());
    }
    if c.book.page_offset.abs() > 1000 {
        e.push("book.pageOffset out of range".into());
    }

    // Levels: rank 1 at 0 XP, ranks consecutive, thresholds strictly increasing.
    if c.levels.is_empty() || c.levels[0].rank != 1 || c.levels[0].cumulative_xp != 0 {
        e.push("levels must start at rank 1 with 0 XP".into());
    }
    for w in c.levels.windows(2) {
        if w[1].rank != w[0].rank + 1 || w[1].cumulative_xp <= w[0].cumulative_xp {
            e.push(format!("levels must be consecutive ranks with increasing XP (rank {})", w[1].rank));
        }
    }

    let mut part_ids = BTreeSet::new();
    for p in &c.parts {
        if !valid_id(&p.id) || !part_ids.insert(p.id.as_str()) {
            e.push(format!("part id invalid or duplicated: {}", p.id));
        }
        if p.title.trim().is_empty() || p.title.len() > MAX_TEXT {
            e.push(format!("part {} title must be 1-{MAX_TEXT} characters", p.id));
        }
    }

    let mut chapters: BTreeMap<&str, &Chapter> = BTreeMap::new();
    for ch in &c.chapters {
        if !valid_id(&ch.id) || chapters.insert(ch.id.as_str(), ch).is_some() {
            e.push(format!("chapter id invalid or duplicated: {}", ch.id));
        }
        if !part_ids.contains(ch.part_id.as_str()) {
            e.push(format!("chapter {} references unknown part {}", ch.id, ch.part_id));
        }
        if ch.title.trim().is_empty() || ch.title.len() > MAX_TEXT || ch.number.is_empty() || ch.number.len() > 8 {
            e.push(format!("chapter {} has an empty or oversized title/number", ch.id));
        }
        if ch.printed_end < ch.printed_start {
            e.push(format!("chapter {} ends before it starts", ch.id));
        }
        let pdf_end = ch.printed_end as i64 + c.book.page_offset as i64;
        if pdf_end > c.book.pdf_pages as i64 || (ch.printed_start as i64 + c.book.page_offset as i64) < 1 {
            e.push(format!("chapter {} falls outside the book's page range", ch.id));
        }
    }
    // Chapters must not overlap each other (ordered by start page).
    let mut by_start: Vec<&Chapter> = c.chapters.iter().collect();
    by_start.sort_by_key(|ch| ch.printed_start);
    for w in by_start.windows(2) {
        if w[1].printed_start <= w[0].printed_end {
            e.push(format!("chapters {} and {} overlap", w[0].id, w[1].id));
        }
    }

    if c.tasks.len() > MAX_TASKS {
        e.push(format!("more than {MAX_TASKS} tasks"));
    }
    let mut tasks: BTreeMap<&str, &Task> = BTreeMap::new();
    for t in &c.tasks {
        if !valid_id(&t.id) || tasks.insert(t.id.as_str(), t).is_some() {
            e.push(format!("task id invalid or duplicated: {}", t.id));
            continue;
        }
        if t.title.trim().is_empty() || t.title.len() > MAX_TEXT {
            e.push(format!("task {} title must be 1-{MAX_TEXT} characters", t.id));
        }
        match chapters.get(t.chapter_id.as_str()) {
            None => e.push(format!("task {} references unknown chapter {}", t.id, t.chapter_id)),
            Some(ch) => {
                if t.printed_page < ch.printed_start || t.printed_page > ch.printed_end {
                    e.push(format!("task {} page {} is outside chapter {} ({}-{})", t.id, t.printed_page, ch.id, ch.printed_start, ch.printed_end));
                }
            }
        }
        if t.book_xp.is_some_and(|x| x > 100_000) {
            e.push(format!("task {} XP is implausibly large", t.id));
        }
        if t.book_xp.is_none() && t.verification == Verification::Verified {
            e.push(format!("task {} has unknown XP and cannot be marked verified", t.id));
        }
        if let Some(n) = &t.note {
            if n.len() > 1000 {
                e.push(format!("task {} note too long", t.id));
            }
        }
        if let Some(p) = &t.assessment.params {
            scan_params(p, 0, &mut e, &format!("task {}.assessment.params", t.id));
        }
    }
    // Prerequisites exist and form no cycle.
    for t in &c.tasks {
        for p in &t.prerequisites {
            if p == &t.id {
                e.push(format!("task {} lists itself as a prerequisite", t.id));
            } else if !tasks.contains_key(p.as_str()) {
                e.push(format!("task {} has unknown prerequisite {}", t.id, p));
            }
        }
    }
    if has_cycle(&c.tasks) {
        e.push("prerequisites form a cycle".into());
    }

    // Lessons: stable ids, real chapters, well-formed provider ids.
    let mut lesson_ids = BTreeSet::new();
    let mut video_ids: BTreeSet<&str> = BTreeSet::new();
    let mut positions: BTreeSet<(&str, u32)> = BTreeSet::new();
    if c.lessons.len() > 500 {
        e.push("too many lessons".into());
    }
    for l in &c.lessons {
        if !valid_id(&l.id) || !lesson_ids.insert(l.id.as_str()) {
            e.push(format!("lesson id invalid or duplicated: {}", l.id));
        }
        if l.title.trim().is_empty() || l.title.len() > MAX_TEXT {
            e.push(format!("lesson {} title must be 1-{MAX_TEXT} characters", l.id));
        }
        if l.video_id.len() != 11 || !l.video_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
            e.push(format!("lesson {} has a malformed video id", l.id));
        }
        if let Some(p) = &l.playlist_id {
            if p.is_empty() || p.len() > 64 || !p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
                e.push(format!("lesson {} has a malformed playlist id", l.id));
            }
        }
        if l.chapter_ids.is_empty() || l.chapter_ids.iter().any(|ch| !chapters.contains_key(ch.as_str())) {
            e.push(format!("lesson {} must name existing chapters", l.id));
        }
        if l.title_verified && l.duration_text.as_deref().is_some_and(|d| d.len() > 12) {
            e.push(format!("lesson {} has an odd duration text", l.id));
        }
        if l.duration_seconds.is_some_and(|d| d == 0 || d > 86_400) || l.playlist_position.is_some_and(|p| p == 0 || p > 5000) {
            e.push(format!("lesson {} has an implausible duration or playlist position", l.id));
        }
        if l.rationale.as_deref().is_some_and(|r| r.len() > MAX_TEXT) {
            e.push(format!("lesson {} rationale is too long", l.id));
        }
        if !video_ids.insert(l.video_id.as_str()) {
            e.push(format!("video {} is placed by more than one lesson", l.video_id));
        }
        if let Some(pos) = l.playlist_position {
            if !positions.insert((l.playlist_id.as_deref().unwrap_or(""), pos)) {
                e.push(format!("lesson {} repeats a playlist position", l.id));
            }
        }
    }
    if e.is_empty() { Ok(()) } else { Err(e) }
}

fn has_cycle(tasks: &[Task]) -> bool {
    let idx: BTreeMap<&str, usize> = tasks.iter().enumerate().map(|(i, t)| (t.id.as_str(), i)).collect();
    // 0 = unvisited, 1 = on stack, 2 = done. Iterative DFS.
    let mut state = vec![0u8; tasks.len()];
    for start in 0..tasks.len() {
        if state[start] != 0 {
            continue;
        }
        let mut stack: Vec<(usize, usize)> = vec![(start, 0)];
        state[start] = 1;
        while let Some(&(n, i)) = stack.last() {
            if let Some(p) = tasks[n].prerequisites.get(i) {
                stack.last_mut().unwrap().1 += 1;
                if let Some(&m) = idx.get(p.as_str()) {
                    match state[m] {
                        1 => return true,
                        0 => {
                            state[m] = 1;
                            stack.push((m, 0));
                        }
                        _ => {}
                    }
                }
            } else {
                state[n] = 2;
                stack.pop();
            }
        }
    }
    false
}

/// Summary used by the UI lists.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub version: u32,
    pub title: String,
    pub chapters: usize,
    pub tasks: usize,
    pub known_xp: u32,
    pub unknown_xp_tasks: usize,
    pub unverified_tasks: usize,
}

pub fn summarize(c: &Campaign) -> Summary {
    Summary {
        id: c.id.clone(),
        version: c.version,
        title: c.title.clone(),
        chapters: c.chapters.len(),
        tasks: c.tasks.len(),
        known_xp: c.tasks.iter().filter_map(|t| t.book_xp).sum(),
        unknown_xp_tasks: c.tasks.iter().filter(|t| t.book_xp.is_none()).count(),
        unverified_tasks: c.tasks.iter().filter(|t| t.verification != Verification::Verified).count(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Value {
        serde_json::json!({
            "schema": SCHEMA_ID, "id": "sample", "version": 1, "title": "Sample", 
            "book": {"title": "Sample Book", "pdfPages": 100, "pageOffset": 4},
            "levels": [{"rank":1,"cumulativeXp":0},{"rank":2,"cumulativeXp":100}],
            "parts": [{"id":"p1","title":"Part 1"}],
            "chapters": [
                {"id":"c1","partId":"p1","number":"1","title":"One","printedStart":1,"printedEnd":10},
                {"id":"c2","partId":"p1","number":"2","title":"Two","printedStart":11,"printedEnd":20}
            ],
            "tasks": [
                {"id":"t1","chapterId":"c1","title":"First","kind":"challenge","printedPage":5,"bookXp":50,
                 "assessment":{"adapter":"console-io","params":{"cases":[{"input":"1","expected":"2"}]}},"verification":"verified"},
                {"id":"t2","chapterId":"c2","title":"Second","kind":"knowledge-check","printedPage":12,"bookXp":25,"prerequisites":["t1"],
                 "assessment":{"adapter":"knowledge"},"verification":"inferred"}
            ]
        })
    }
    fn check(v: Value) -> Result<Campaign, Vec<String>> { parse_and_validate(&v.to_string()) }
    fn expect_err(v: Value, needle: &str) {
        let errs = check(v).expect_err("should be rejected");
        assert!(errs.iter().any(|m| m.contains(needle)), "expected '{needle}' in {errs:?}");
    }

    #[test]
    fn sample_is_valid() {
        let c = check(sample()).unwrap();
        let s = summarize(&c);
        assert_eq!((s.tasks, s.known_xp, s.unverified_tasks), (2, 75, 1));
    }
    #[test]
    fn rejects_unknown_fields_and_commands() {
        let mut v = sample();
        v["tasks"][0]["run"] = "calc.exe".into();
        expect_err(v, "unknown field");
        let mut v = sample();
        v["tasks"][0]["assessment"]["params"] = serde_json::json!({"command": "calc.exe"});
        expect_err(v, "key not allowed");
    }
    #[test]
    fn rejects_absolute_and_parent_paths_in_params() {
        for bad in ["C:\\Windows\\system32", "C:/x", "C:foo", "\\\\server\\share", "\\Windows\\x", "/etc/passwd", "~/x", "..\\x", "a/../b", "a\\..", "..", "file:///C:/x", "https://example.com", "%USERPROFILE%\\x", "%TEMP%"] {
            let mut v = sample();
            v["tasks"][0]["assessment"]["params"] = serde_json::json!({"hint": bad});
            assert!(check(v).is_err(), "{bad} should be rejected");
        }
    }
    #[test]
    fn plain_text_in_params_is_still_allowed() {
        let mut v = sample();
        v["tasks"][0]["assessment"]["params"] = serde_json::json!({"summary": "Print 50% of 80% of the total, then a/b and Dr. Who...", "n": 3, "ok": true});
        assert!(check(v).is_ok());
    }
    #[test]
    fn rejects_bad_references() {
        let mut v = sample();
        v["tasks"][0]["chapterId"] = "nope".into();
        expect_err(v, "unknown chapter");
        let mut v = sample();
        v["tasks"][1]["prerequisites"] = serde_json::json!(["ghost"]);
        expect_err(v, "unknown prerequisite");
        let mut v = sample();
        v["chapters"][0]["partId"] = "zzz".into();
        expect_err(v, "unknown part");
    }
    #[test]
    fn rejects_duplicates_cycles_and_overlaps() {
        let mut v = sample();
        v["tasks"][1]["id"] = "t1".into();
        expect_err(v, "duplicated");
        let mut v = sample();
        v["tasks"][0]["prerequisites"] = serde_json::json!(["t2"]);
        expect_err(v, "cycle");
        let mut v = sample();
        v["chapters"][1]["printedStart"] = 10.into();
        expect_err(v, "overlap");
    }
    #[test]
    fn rejects_page_and_level_problems() {
        let mut v = sample();
        v["tasks"][0]["printedPage"] = 15.into();
        expect_err(v, "outside chapter");
        let mut v = sample();
        v["chapters"][1]["printedEnd"] = 500.into();
        expect_err(v, "outside the book");
        let mut v = sample();
        v["levels"][1]["cumulativeXp"] = 0.into();
        expect_err(v, "levels must be");
    }
    #[test]
    fn unknown_xp_is_allowed_but_never_verified() {
        let mut v = sample();
        v["tasks"][0]["bookXp"] = Value::Null;
        expect_err(v.clone(), "cannot be marked verified");
        v["tasks"][0]["verification"] = "unverified".into();
        let c = check(v).unwrap();
        assert_eq!(summarize(&c).unknown_xp_tasks, 1);
    }
    #[test]
    fn rejects_oversized_manifest_and_wrong_schema() {
        let big = format!("{{\"x\":\"{}\"}}", "a".repeat(MAX_MANIFEST_BYTES));
        assert!(parse_and_validate(&big).is_err());
        let mut v = sample();
        v["schema"] = "other".into();
        expect_err(v, "schema must be");
    }
    #[test]
    fn lessons_are_validated() {
        let ch = sample()["chapters"][0]["id"].as_str().unwrap().to_string();
        let lesson = |id: &str, vid: &str, chapters: Value| json!({"id": id, "chapterIds": chapters, "title": "A lesson", "videoId": vid, "titleVerified": true, "mapping": "inferred"});
        let mut v = sample();
        v["lessons"] = json!([lesson("l1", "DZHohhJDjHk", json!([ch.clone()]))]);
        assert_eq!(check(v).unwrap().lessons.len(), 1);
        for (vid, chapters, needle) in [("short", json!([ch.clone()]), "malformed video id"), ("DZHohhJDjHk", json!(["nope"]), "existing chapters"), ("DZHohhJDjH!", json!([ch.clone()]), "malformed video id"), ("DZHohhJDjHk", json!([]), "existing chapters")] {
            let mut v = sample();
            v["lessons"] = json!([lesson("l1", vid, chapters)]);
            expect_err(v, needle);
        }
        let mut v = sample();
        v["lessons"] = json!([lesson("l1", "DZHohhJDjHk", json!([ch.clone()])), lesson("l1", "N61cLfMOKro", json!([ch.clone()]))]);
        expect_err(v, "duplicated");
        let mut v = sample();
        let mut l = lesson("l1", "DZHohhJDjHk", json!([ch]));
        l["url"] = "https://example.com".into();
        v["lessons"] = json!([l]);
        assert!(check(v).is_err(), "a lesson cannot carry its own address");
    }

    #[test]
    fn lesson_loop_fields_are_optional_defaulted_and_validated() {
        let ch = sample()["chapters"][0]["id"].as_str().unwrap().to_string();
        let lesson = |id: &str, vid: &str| json!({"id": id, "chapterIds": [ch.clone()], "title": "A lesson", "videoId": vid, "titleVerified": true, "mapping": "inferred"});
        // an older manifest (no new fields) means: required, available
        let mut v = sample();
        v["lessons"] = json!([lesson("l1", "DZHohhJDjHk")]);
        let c = check(v).unwrap();
        assert_eq!((c.lessons[0].role, c.lessons[0].availability), (LessonRole::Required, Availability::Available));
        // the new fields round trip
        let mut l = lesson("l1", "DZHohhJDjHk");
        l["role"] = "supplementary".into();
        l["availability"] = "deferred".into();
        l["playlistPosition"] = 7.into();
        l["durationSeconds"] = 600.into();
        l["rationale"] = "A short original reason.".into();
        let mut v = sample();
        v["lessons"] = json!([l.clone()]);
        let c = check(v).unwrap();
        assert_eq!((c.lessons[0].role, c.lessons[0].availability, c.lessons[0].playlist_position, c.lessons[0].duration_seconds), (LessonRole::Supplementary, Availability::Deferred, Some(7), Some(600)));
        // one video can only be placed once, a playlist position only once, and values must be plausible
        let mut v = sample();
        v["lessons"] = json!([lesson("l1", "DZHohhJDjHk"), lesson("l2", "DZHohhJDjHk")]);
        expect_err(v, "more than one lesson");
        let (mut a, mut b) = (lesson("l1", "DZHohhJDjHk"), lesson("l2", "N61cLfMOKro"));
        a["playlistPosition"] = 3.into();
        b["playlistPosition"] = 3.into();
        let mut v = sample();
        v["lessons"] = json!([a, b]);
        expect_err(v, "playlist position");
        for (k, val) in [("durationSeconds", json!(0)), ("playlistPosition", json!(0)), ("role", json!("optional")), ("availability", json!("gone"))] {
            let mut l = lesson("l1", "DZHohhJDjHk");
            l[k] = val;
            let mut v = sample();
            v["lessons"] = json!([l]);
            assert!(check(v).is_err(), "{k}");
        }
    }

    #[test]
    fn bad_ids_are_rejected() {
        for bad in ["", "Has Space", "../x", "UPPER", "-lead"] {
            let mut v = sample();
            v["id"] = bad.into();
            assert!(check(v).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn committed_sample_campaign_is_valid() {
        let json = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../campaigns/sample-synthetic/campaign.json")).unwrap();
        let c = parse_and_validate(&json).unwrap_or_else(|e| panic!("{e:?}"));
        let s = summarize(&c);
        assert_eq!((s.chapters, s.tasks, s.known_xp, s.unknown_xp_tasks), (4, 6, 400, 1));
    }
}
