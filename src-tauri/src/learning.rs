//! The guided learning loop: Read, Watch, Practice (the challenges), then the reward the existing ledgers already pay.
//!
//! One unit is one book chapter. A unit is complete only when its reading is marked done, every required video placed in it has
//! been watched, and every required challenge that can be graded today is done. Practising ahead is allowed and the XP rules do
//! not change, but whatever was skipped stays outstanding. The current step is always the earliest outstanding required activity
//! in book order. Everything here is derived from stored facts (`reading_done`, `lesson_watched`, `task_progress`); nothing is stored.

use crate::campaign::{Availability, Campaign, Chapter, Lesson, LessonRole, Task};
use crate::progress::TaskState;
use crate::progression::{is_done, playable};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// What the learner has recorded, by campaign.
pub struct Facts<'a> {
    pub states: &'a BTreeMap<String, TaskState>,
    pub watched: &'a BTreeSet<String>,
    pub reading: &'a BTreeSet<String>,
}

impl Facts<'_> {
    fn task_done(&self, id: &str) -> bool {
        self.states.get(id).is_some_and(|s| is_done(&s.status))
    }
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UnitStatus {
    pub chapter_id: String,
    pub reading_done: bool,
    pub videos_required: usize,
    pub videos_done: usize,
    /// Required videos that could not be checked when the playlist was audited: never counted as watched, never blocking.
    pub videos_deferred: usize,
    pub supplementary_total: usize,
    pub supplementary_done: usize,
    /// Required challenges that can be graded in the app today.
    pub challenges_required: usize,
    pub challenges_done: usize,
    /// Required challenges whose objectives are not verified yet (they cannot be completed, so they never count against anyone).
    pub challenges_pending_content: usize,
    pub challenges_complete: bool,
    pub complete: bool,
    /// Some challenge is done while the reading or a required video of the same unit is still open.
    pub practiced_ahead: bool,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Outstanding {
    /// read | watch | practice
    pub kind: String,
    pub id: String,
    pub title: String,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CurrentStep {
    pub kind: String,
    pub chapter_id: String,
    pub lesson_id: Option<String>,
    pub task_id: Option<String>,
    pub title: String,
    /// Everything still open in this unit, the current step first. For a supplementary step: the part's due supplementary lessons.
    pub outstanding: Vec<Outstanding>,
    pub unit: UnitStatus,
    /// A supplementary lesson surfaced at the end of its part (phase): every required activity of the part is done, and the
    /// part is not declared complete until its available supplementary lessons are watched. It never affects unit completion.
    pub supplementary: bool,
}

/// Totals kept apart on purpose: reading, videos, challenges and the whole playlist are different kinds of progress.
#[derive(Debug, Serialize, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoopTotals {
    pub units_total: usize,
    pub units_complete: usize,
    pub reading_total: usize,
    pub reading_done: usize,
    pub videos_required_total: usize,
    pub videos_required_done: usize,
    pub videos_deferred: usize,
    pub supplementary_total: usize,
    pub supplementary_done: usize,
    pub challenges_total: usize,
    pub challenges_done: usize,
    /// Every available lesson (required and supplementary) watched, out of every available lesson.
    pub playlist_available: usize,
    pub playlist_watched: usize,
    /// Items the playlist reported but the audit could not identify (`playlistAudit.reported - listed`): shown, never counted.
    pub playlist_unresolved: usize,
}

/// The chapter a lesson belongs to for the loop: the earliest of its chapters in book order. Its other chapters list it as a review.
pub fn placement<'a>(c: &'a Campaign, l: &'a Lesson) -> Option<&'a str> {
    let index = |id: &str| c.chapters.iter().position(|ch| ch.id == id);
    l.chapter_ids.iter().filter_map(|id| index(id).map(|i| (i, id.as_str()))).min().map(|(_, id)| id)
}

fn placed_here<'a>(c: &'a Campaign, ch: &Chapter) -> Vec<&'a Lesson> {
    let mut v: Vec<(u32, usize, &Lesson)> = c.lessons.iter().enumerate().filter(|(_, l)| placement(c, l) == Some(ch.id.as_str())).map(|(i, l)| (l.playlist_position.unwrap_or(u32::MAX), i, l)).collect();
    v.sort_by_key(|(p, i, _)| (*p, *i));
    v.into_iter().map(|(_, _, l)| l).collect()
}

fn required_tasks<'a>(c: &'a Campaign, ch: &Chapter) -> Vec<&'a Task> {
    let mut v: Vec<(u32, usize, &Task)> = c.tasks.iter().enumerate().filter(|(_, t)| t.chapter_id == ch.id && t.required).map(|(i, t)| (t.printed_page, i, t)).collect();
    v.sort_by_key(|(p, i, _)| (*p, *i));
    v.into_iter().map(|(_, _, t)| t).collect()
}

pub fn unit_status(c: &Campaign, ch: &Chapter, f: &Facts) -> UnitStatus {
    let lessons = placed_here(c, ch);
    let req: Vec<&&Lesson> = lessons.iter().filter(|l| l.role == LessonRole::Required && l.availability == Availability::Available).collect();
    let supp: Vec<&&Lesson> = lessons.iter().filter(|l| l.role == LessonRole::Supplementary && l.availability == Availability::Available).collect();
    let videos_deferred = lessons.iter().filter(|l| l.role == LessonRole::Required && l.availability == Availability::Deferred).count();
    let tasks = required_tasks(c, ch);
    let graded: Vec<&&Task> = tasks.iter().filter(|t| playable(t)).collect();
    let reading_done = f.reading.contains(&ch.id);
    let videos_done = req.iter().filter(|l| f.watched.contains(&l.id)).count();
    let challenges_done = graded.iter().filter(|t| f.task_done(&t.id)).count();
    let challenges_complete = challenges_done == graded.len();
    let videos_complete = videos_done == req.len();
    UnitStatus {
        chapter_id: ch.id.clone(),
        reading_done,
        videos_required: req.len(),
        videos_done,
        videos_deferred,
        supplementary_total: supp.len(),
        supplementary_done: supp.iter().filter(|l| f.watched.contains(&l.id)).count(),
        challenges_required: graded.len(),
        challenges_done,
        challenges_pending_content: tasks.len() - graded.len(),
        challenges_complete,
        complete: reading_done && videos_complete && challenges_complete,
        practiced_ahead: challenges_done > 0 && (!reading_done || !videos_complete),
    }
}

/// The first graded required challenge of the unit that can be started now: its prerequisites are done, or the earliest undone
/// prerequisite that can itself be graded.
fn next_challenge<'a>(c: &'a Campaign, ch: &Chapter, f: &Facts) -> Option<&'a Task> {
    let by_id: BTreeMap<&str, &Task> = c.tasks.iter().map(|t| (t.id.as_str(), t)).collect();
    for t in required_tasks(c, ch).into_iter().filter(|t| playable(t) && !f.task_done(&t.id)) {
        let mut cur = t;
        let mut seen = BTreeSet::new();
        loop {
            if !seen.insert(cur.id.as_str()) {
                break;
            }
            match cur.prerequisites.iter().filter(|p| !f.task_done(p)).filter_map(|p| by_id.get(p.as_str()).copied()).next() {
                None => return Some(cur),
                Some(p) if playable(p) => cur = p,
                Some(_) => break,
            }
        }
    }
    None
}

fn outstanding(c: &Campaign, ch: &Chapter, f: &Facts) -> Vec<Outstanding> {
    let mut v = Vec::new();
    if !f.reading.contains(&ch.id) {
        v.push(Outstanding { kind: "read".into(), id: ch.id.clone(), title: format!("Read chapter {}: {}", ch.number, ch.title) });
    }
    for l in placed_here(c, ch).into_iter().filter(|l| l.role == LessonRole::Required && l.availability == Availability::Available && !f.watched.contains(&l.id)) {
        v.push(Outstanding { kind: "watch".into(), id: l.id.clone(), title: l.title.clone() });
    }
    // Challenges: only ones that can be started now are offered. The first is the one the learner should do; a challenge locked
    // behind an open prerequisite that cannot be graded yet is left out (the unit then stays incomplete, never recommended).
    let first = next_challenge(c, ch, f);
    if let Some(t) = first {
        v.push(Outstanding { kind: "practice".into(), id: t.id.clone(), title: t.title.clone() });
    }
    for t in required_tasks(c, ch).into_iter().filter(|t| playable(t) && !f.task_done(&t.id) && first.map(|x| x.id.as_str()) != Some(t.id.as_str())) {
        if t.prerequisites.iter().all(|p| f.task_done(p)) {
            v.push(Outstanding { kind: "practice".into(), id: t.id.clone(), title: t.title.clone() });
        }
    }
    v
}

/// Available, unwatched supplementary lessons that are due at the end of the part ending at chapter index `end`: those of
/// every part that has ended by then (this part and all earlier ones), in book order then playlist order. A lesson skipped
/// at the end of its own part therefore comes back at every later part boundary and at the end of the book, until watched.
fn due_supplementary<'a>(c: &'a Campaign, end: usize, f: &Facts) -> Vec<(&'a Chapter, &'a Lesson)> {
    let ended = |part: &str| !c.chapters[end + 1..].iter().any(|later| later.part_id == part);
    c.chapters[..=end]
        .iter()
        .filter(|ch| ended(&ch.part_id))
        .flat_map(|ch| placed_here(c, ch).into_iter().map(move |l| (ch, l)))
        .filter(|(_, l)| l.role == LessonRole::Supplementary && l.availability == Availability::Available && !f.watched.contains(&l.id))
        .collect()
}

/// Whether the learner has done anything in this chapter: its reading marked, a lesson placed here watched, or a task worked on.
fn chapter_started(c: &Campaign, ch: &Chapter, f: &Facts) -> bool {
    f.reading.contains(&ch.id)
        || placed_here(c, ch).iter().any(|l| f.watched.contains(&l.id))
        || c.tasks.iter().any(|t| t.chapter_id == ch.id && f.states.get(&t.id).is_some_and(|s| s.attempts > 0 || is_done(&s.status)))
}

/// The current step of the campaign, in book order: the earliest outstanding required activity. When every required activity
/// of a part (phase) is done, the unwatched supplementary lessons come next, before the next part starts, because the whole
/// playlist is a goal too: that part's own, plus any skipped in earlier parts, which are recommended again at every part
/// boundary and at the end of the book until they are watched. They never block a chapter or a unit, and they never hold
/// the step once the learner has started anything after the part (the only way out would be a false "watched"): they stay
/// counted and listed as outstanding and return at the next boundary. A part ends at its last chapter in book order.
/// None when nothing is left, supplementary lessons included.
pub fn current(c: &Campaign, f: &Facts) -> Option<CurrentStep> {
    for (i, ch) in c.chapters.iter().enumerate() {
        let out = outstanding(c, ch, f);
        if let Some(first) = out.first().cloned() {
            let (lesson_id, task_id) = match first.kind.as_str() {
                "watch" => (Some(first.id.clone()), None),
                "practice" => (None, Some(first.id.clone())),
                _ => (None, None),
            };
            return Some(CurrentStep { kind: first.kind, chapter_id: ch.id.clone(), lesson_id, task_id, title: first.title, outstanding: out, unit: unit_status(c, ch, f), supplementary: false });
        }
        let part_ends = !c.chapters[i + 1..].iter().any(|next| next.part_id == ch.part_id);
        let moved_on = c.chapters[i + 1..].iter().any(|next| chapter_started(c, next, f));
        if part_ends && !moved_on {
            let due = due_supplementary(c, i, f);
            if let Some((sch, l)) = due.first() {
                let out = due.iter().map(|(_, l)| Outstanding { kind: "watch".into(), id: l.id.clone(), title: l.title.clone() }).collect();
                return Some(CurrentStep { kind: "watch".into(), chapter_id: sch.id.clone(), lesson_id: Some(l.id.clone()), task_id: None, title: l.title.clone(), outstanding: out, unit: unit_status(c, sch, f), supplementary: true });
            }
        }
    }
    None
}

pub fn totals(c: &Campaign, f: &Facts) -> LoopTotals {
    let mut t = LoopTotals::default();
    for ch in &c.chapters {
        let u = unit_status(c, ch, f);
        t.units_total += 1;
        t.units_complete += usize::from(u.complete);
        t.reading_total += 1;
        t.reading_done += usize::from(u.reading_done);
        t.videos_required_total += u.videos_required;
        t.videos_required_done += u.videos_done;
        t.videos_deferred += u.videos_deferred;
        t.supplementary_total += u.supplementary_total;
        t.supplementary_done += u.supplementary_done;
        t.challenges_total += u.challenges_required;
        t.challenges_done += u.challenges_done;
    }
    let avail: Vec<&Lesson> = c.lessons.iter().filter(|l| l.availability == Availability::Available).collect();
    t.playlist_available = avail.len();
    t.playlist_watched = avail.iter().filter(|l| f.watched.contains(&l.id)).count();
    t.playlist_unresolved = c.playlist_audit.as_ref().map_or(0, |a| a.reported.saturating_sub(a.listed) as usize);
    t
}
