//! Derived progression: book and global ranks, the room tier, the skill tree, achievements, the bookshelf and the
//! recommended next task. Nothing here is stored: it is all computed from the append-only ledgers and the task progress
//! table, so it can never drift from them (rules in docs/PROGRESSION.md).

use crate::campaign::{Adapter, Availability, Campaign, LessonRole, Task, TaskKind, Verification};
use crate::learning::{self, CurrentStep, Facts, LoopTotals, Outstanding, UnitStatus};
use crate::progress::TaskState;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

// ---------- ranks and the room tier ----------

/// Global XP needed to reach `rank` (rank 1 = 0). The curve is 50 * (rank - 1)^2.
pub fn global_rank_threshold(rank: i64) -> i64 {
    50 * (rank - 1).max(0).pow(2)
}

/// Room tiers, in order: (tier, name, global XP needed, what changes).
pub const TIERS: &[(u8, &str, i64, &str)] = &[
    (1, "Early workshop", 0, "The starting workshop: one monitor, a modest rack, partly filled shelves, some cables and papers."),
    (2, "Established workshop", 200, "A recognisable expansion: two working monitors, a second workstation, more shelves, rack modules and cabling."),
];

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Tier {
    pub tier: u8,
    pub name: String,
    pub changes: String,
    pub next_at_xp: Option<i64>,
}

pub fn room_tier(global_xp: i64) -> Tier {
    let cur = TIERS.iter().rev().find(|t| global_xp >= t.2).unwrap_or(&TIERS[0]);
    Tier { tier: cur.0, name: cur.1.into(), changes: cur.3.into(), next_at_xp: TIERS.iter().find(|t| t.2 > global_xp).map(|t| t.2) }
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Rank {
    pub rank: i64,
    pub xp: i64,
    pub next_at_xp: Option<i64>,
}

pub fn global_rank(xp: i64) -> Rank {
    let rank = crate::db::global_rank(xp);
    Rank { rank, xp, next_at_xp: Some(global_rank_threshold(rank + 1)) }
}

/// The book's own rank from its level table.
pub fn book_rank(c: &Campaign, xp: i64) -> Rank {
    let cur = c.levels.iter().rev().find(|l| (l.cumulative_xp as i64) <= xp).map(|l| l.rank as i64).unwrap_or(1);
    Rank { rank: cur, xp, next_at_xp: c.levels.iter().find(|l| (l.cumulative_xp as i64) > xp).map(|l| l.cumulative_xp as i64) }
}

// ---------- per-task view ----------

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskRow {
    pub id: String,
    pub title: String,
    pub kind: TaskKind,
    pub xp: Option<u32>,
    pub printed_page: u32,
    pub required: bool,
    pub verified: bool,
    /// Can be worked on and graded in the app now.
    pub playable: bool,
    /// not-started | in-progress | completed | self-assessed
    pub status: String,
    pub assisted: bool,
    pub hints_used: i64,
    pub attempts: i64,
}

pub(crate) fn is_done(status: &str) -> bool {
    status == "completed" || status == "self-assessed"
}

pub(crate) fn playable(t: &Task) -> bool {
    matches!(t.verification, Verification::Verified) && !matches!(t.assessment.adapter, Adapter::Unmapped)
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChapterRow {
    pub id: String,
    pub part_id: String,
    pub number: String,
    pub title: String,
    pub printed_start: u32,
    pub printed_end: u32,
    /// PDF page of the chapter's first page (printed start + the book's page offset).
    pub pdf_start: i64,
    pub tasks: Vec<TaskRow>,
    pub lessons: Vec<LessonRow>,
    /// Reading, required videos and required challenges of this chapter, kept apart, and whether the unit is complete.
    pub unit: UnitStatus,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LessonRow {
    pub id: String,
    pub title: String,
    pub duration_text: Option<String>,
    pub title_verified: bool,
    /// verified | inferred: how sure the chapter mapping is.
    pub mapping: String,
    pub watched: bool,
    /// required | supplementary
    pub role: String,
    /// available | deferred
    pub availability: String,
    pub playlist_position: Option<u32>,
    pub duration_seconds: Option<u32>,
    /// True when the lesson is required in an earlier chapter and only listed here for review.
    pub review: bool,
    pub rationale: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PartRow {
    pub id: String,
    pub title: String,
    pub tasks_total: usize,
    pub tasks_done: usize,
    /// Tasks whose objectives are not yet verified (they cannot be completed yet).
    pub tasks_pending_content: usize,
    pub xp_total: u32,
    pub xp_earned: u32,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CampaignProgress {
    pub id: String,
    pub title: String,
    pub book_rank: Rank,
    pub book_xp: i64,
    pub parts: Vec<PartRow>,
    pub chapters: Vec<ChapterRow>,
    /// The earliest outstanding required activity (read, watch or practice); None when every unit is complete.
    pub current: Option<CurrentStep>,
    pub loop_totals: LoopTotals,
}

// ---------- recommended next task ----------

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Recommended {
    pub campaign_id: String,
    pub campaign_title: String,
    pub task_id: String,
    pub task_title: String,
    pub kind: TaskKind,
    pub chapter_number: String,
    pub chapter_title: String,
    pub printed_page: u32,
    pub pdf_page: i64,
    pub xp: Option<u32>,
    pub reason: String,
    pub lessons: Vec<RecLesson>,
    /// read | watch | practice: what the learner should do now. `task_id` is the unit's next challenge (empty when it has none).
    pub step: String,
    pub step_title: String,
    pub step_lesson_id: Option<String>,
    pub chapter_id: String,
    pub unit: UnitStatus,
    pub outstanding: Vec<Outstanding>,
    /// The step is a supplementary lesson surfaced at the end of its part (see learning::current).
    pub step_supplementary: bool,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecLesson {
    pub id: String,
    pub title: String,
    pub duration_text: Option<String>,
    pub watched: bool,
    pub role: String,
    pub deferred: bool,
    pub review: bool,
}

/// The next step of the guided loop: the earliest outstanding required activity in book order (see learning.rs).
pub fn recommend(c: &Campaign, facts: &Facts) -> Option<Recommended> {
    let cur = learning::current(c, facts)?;
    let ch = c.chapters.iter().find(|ch| ch.id == cur.chapter_id)?;
    let task = cur.task_id.as_deref().and_then(|id| c.tasks.iter().find(|t| t.id == id));
    let started = task.is_some_and(|t| facts.states.get(&t.id).is_some_and(|s| s.attempts > 0));
    // The unit's next challenge, even while a read or watch step is current, so the room and Code Studio can still offer it.
    let unit_task = task.or_else(|| {
        cur.outstanding.iter().find(|o| o.kind == "practice").and_then(|o| c.tasks.iter().find(|t| t.id == o.id && t.chapter_id == ch.id))
    });
    let reason = match cur.kind.as_str() {
        _ if cur.supplementary => {
            "Every required step of this part is done. The supplementary lessons not watched yet, from this part and any earlier one, are next: they count toward the whole playlist. Nothing is locked if you read on first; skipped ones come back at the end of the next part.".to_string()
        }
        "read" => "Earliest unfinished step: read the chapter, then mark it read.".to_string(),
        "watch" => "Earliest unfinished step: watch this lesson, then mark it watched.".to_string(),
        _ if started => "You already started this one: finish it before moving on.".to_string(),
        _ => "The next unfinished required challenge in book order.".to_string(),
    };
    let reason = if cur.unit.practiced_ahead { format!("{reason} You practised ahead, so some reading or video in this unit is still open.") } else { reason };
    let page = task.map(|t| t.printed_page).unwrap_or(ch.printed_start);
    Some(Recommended {
        campaign_id: c.id.clone(),
        campaign_title: c.title.clone(),
        task_id: unit_task.map(|t| t.id.clone()).unwrap_or_default(),
        task_title: unit_task.map(|t| t.title.clone()).unwrap_or_default(),
        kind: unit_task.map(|t| t.kind).unwrap_or(TaskKind::KnowledgeCheck),
        chapter_number: ch.number.clone(),
        chapter_title: ch.title.clone(),
        printed_page: page,
        pdf_page: page as i64 + c.book.page_offset as i64,
        xp: unit_task.and_then(|t| t.book_xp),
        reason,
        lessons: c
            .lessons
            .iter()
            .filter(|l| l.chapter_ids.contains(&ch.id))
            .map(|l| RecLesson {
                id: l.id.clone(),
                title: l.title.clone(),
                duration_text: l.duration_text.clone(),
                watched: facts.watched.contains(&l.id),
                role: role_name(l.role).into(),
                deferred: l.availability == Availability::Deferred,
                review: learning::placement(c, l) != Some(ch.id.as_str()),
            })
            .collect(),
        step: cur.kind.clone(),
        step_title: cur.title.clone(),
        step_lesson_id: cur.lesson_id.clone(),
        chapter_id: ch.id.clone(),
        unit: cur.unit.clone(),
        outstanding: cur.outstanding.clone(),
        step_supplementary: cur.supplementary,
    })
}

fn role_name(r: LessonRole) -> &'static str {
    match r {
        LessonRole::Required => "required",
        LessonRole::Supplementary => "supplementary",
    }
}

// ---------- skill tree ----------

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub campaign_id: String,
    pub name: String,
    pub chapters: Vec<String>,
    pub prerequisite: Option<String>,
    pub tasks_done: usize,
    /// Verified tasks that can be completed in the app today.
    pub tasks_playable: usize,
    /// Tasks still waiting for their objectives to be verified.
    pub tasks_pending_content: usize,
    /// none | started | solid | complete. A count of evidence in the app, not a claim of mastery.
    pub level: String,
}

pub fn skills(c: &Campaign, states: &BTreeMap<String, TaskState>) -> Vec<Skill> {
    let mut names: Vec<String> = Vec::new();
    for ch in &c.chapters {
        if let Some(s) = &ch.skill {
            if !names.contains(s) {
                names.push(s.clone());
            }
        }
    }
    let mut out: Vec<Skill> = Vec::new();
    for (i, name) in names.iter().enumerate() {
        let chapters: Vec<&str> = c.chapters.iter().filter(|ch| ch.skill.as_deref() == Some(name)).map(|ch| ch.id.as_str()).collect();
        let tasks: Vec<&Task> = c.tasks.iter().filter(|t| chapters.contains(&t.chapter_id.as_str()) && t.required).collect();
        let playable_tasks: Vec<&&Task> = tasks.iter().filter(|t| playable(t)).collect();
        let done = playable_tasks.iter().filter(|t| states.get(&t.id).is_some_and(|s| is_done(&s.status))).count();
        let pending = tasks.len() - playable_tasks.len();
        let level = if done == 0 {
            "none"
        } else if pending == 0 && done == playable_tasks.len() {
            "complete"
        } else if done * 2 >= playable_tasks.len() {
            "solid"
        } else {
            "started"
        };
        out.push(Skill {
            campaign_id: c.id.clone(),
            name: name.clone(),
            chapters: chapters.iter().map(|s| s.to_string()).collect(),
            prerequisite: if i == 0 { None } else { Some(names[i - 1].clone()) },
            tasks_done: done,
            tasks_playable: playable_tasks.len(),
            tasks_pending_content: pending,
            level: level.into(),
        });
    }
    out
}

// ---------- achievements ----------

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Achievement {
    pub id: String,
    pub title: String,
    pub description: String,
    pub unlocked: bool,
    pub unlocked_at: Option<String>,
}

/// Achievements are facts about completed work, recomputed every time. `completions` is (campaign, task, state) for every
/// completed task, in any order; `global_xp` and `book_xp` come from the ledgers.
pub fn achievements(campaigns: &[(&Campaign, BTreeMap<String, TaskState>)], global_xp: i64, book_xp: i64) -> Vec<Achievement> {
    struct Done<'a> {
        task: &'a Task,
        state: &'a TaskState,
        campaign: &'a Campaign,
    }
    let mut done: Vec<Done> = Vec::new();
    for (c, st) in campaigns {
        for t in &c.tasks {
            if let Some(s) = st.get(&t.id) {
                if is_done(&s.status) {
                    done.push(Done { task: t, state: s, campaign: c });
                }
            }
        }
    }
    done.sort_by(|a, b| a.state.completed_at.cmp(&b.state.completed_at));
    let nth = |n: usize| done.get(n.saturating_sub(1)).and_then(|d| d.state.completed_at.clone());
    let mk = |id: &str, title: &str, desc: &str, when: Option<Option<String>>| Achievement { id: id.into(), title: title.into(), description: desc.into(), unlocked: when.is_some(), unlocked_at: when.flatten() };
    let first = |pred: &dyn Fn(&Done) -> bool| done.iter().find(|d| pred(d)).map(|d| d.state.completed_at.clone());

    let mut out = vec![
        mk("first-steps", "First steps", "Complete your first task.", (!done.is_empty()).then(|| nth(1))),
        mk("first-program", "It runs", "Pass a task that builds and runs your own program.", first(&|d| matches!(d.task.assessment.adapter, Adapter::ConsoleIo | Adapter::SourceCheck))),
        mk("quiz-whiz", "Quiz whiz", "Pass a knowledge check.", first(&|d| matches!(d.task.assessment.adapter, Adapter::Knowledge))),
        mk("five-down", "Five down", "Complete 5 tasks.", (done.len() >= 5).then(|| nth(5))),
        mk("ten-down", "Ten down", "Complete 10 tasks.", (done.len() >= 10).then(|| nth(10))),
        mk("twenty-five", "Twenty-five", "Complete 25 tasks.", (done.len() >= 25).then(|| nth(25))),
        mk("on-your-own", "On your own", "Complete a task of 50 XP or more without using a hint.", first(&|d| d.state.hints_used == 0 && d.task.book_xp.unwrap_or(0) >= 50 && d.state.attempts > 0)),
        mk("persistence", "Persistence", "Complete a task after at least 3 failed attempts.", first(&|d| d.state.failed_attempts >= 3)),
        mk("boss-down", "Boss down", "Complete a boss battle.", first(&|d| d.task.kind == TaskKind::Boss)),
        mk("boss-alone", "Boss, unaided", "Complete a boss battle in independent mode.", first(&|d| d.task.kind == TaskKind::Boss && !d.state.assisted)),
        mk("xp-500", "500 XP", "Earn 500 global XP.", (global_xp >= 500).then_some(None)),
        mk("xp-2000", "2000 XP", "Earn 2000 global XP.", (global_xp >= 2000).then_some(None)),
        mk("book-1000", "A thousand pages' worth", "Earn 1000 book XP.", (book_xp >= 1000).then_some(None)),
    ];
    // One achievement per part, when every playable required task of that part is done and none is waiting for content.
    for (c, st) in campaigns {
        for p in &c.parts {
            let chapters: BTreeSet<&str> = c.chapters.iter().filter(|ch| ch.part_id == p.id).map(|ch| ch.id.as_str()).collect();
            let tasks: Vec<&Task> = c.tasks.iter().filter(|t| t.required && chapters.contains(t.chapter_id.as_str())).collect();
            let complete = !tasks.is_empty() && tasks.iter().all(|t| playable(t) && st.get(&t.id).is_some_and(|s| is_done(&s.status)));
            let when = complete.then(|| tasks.iter().filter_map(|t| st.get(&t.id).and_then(|s| s.completed_at.clone())).max());
            out.push(mk(&format!("part-{}-{}", c.id, p.id), &format!("{} complete", p.title), &format!("Complete every required task of {} in {}.", p.title, c.title), when));
        }
    }
    let _ = done.iter().map(|d| d.campaign.id.as_str()).count();
    out
}

// ---------- bookshelf ----------

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShelfSlot {
    pub campaign_id: String,
    pub title: String,
    /// Every required task is verified and done: this book earns its one shelf item.
    pub completed: bool,
    pub tasks_done: usize,
    pub tasks_required: usize,
    pub tasks_pending_content: usize,
    /// When the last required task was finished (only once the book is complete).
    pub completed_at: Option<String>,
    /// Required tasks the app checked itself (a program, a knowledge check) and required tasks the owner marked as self-assessed.
    pub assessed: usize,
    pub self_assessed: usize,
}

pub fn shelf_slot(c: &Campaign, states: &BTreeMap<String, TaskState>) -> ShelfSlot {
    let required: Vec<&Task> = c.tasks.iter().filter(|t| t.required).collect();
    let done = required.iter().filter(|t| states.get(&t.id).is_some_and(|s| is_done(&s.status))).count();
    let pending = required.iter().filter(|t| !playable(t)).count();
    let completed = !required.is_empty() && pending == 0 && done == required.len();
    let status = |t: &&Task| states.get(&t.id).map(|s| s.status.as_str());
    let self_assessed = required.iter().filter(|t| status(t) == Some("self-assessed")).count();
    let assessed = required.iter().filter(|t| status(t).is_some_and(|s| s != "self-assessed" && is_done(s))).count();
    let completed_at = if completed { required.iter().filter_map(|t| states.get(&t.id).and_then(|s| s.completed_at.clone())).max() } else { None };
    ShelfSlot { campaign_id: c.id.clone(), title: c.title.clone(), completed, tasks_done: done, tasks_required: required.len(), tasks_pending_content: pending, completed_at, assessed, self_assessed }
}

// ---------- the whole picture ----------

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub global: Rank,
    pub tier: Tier,
    pub book_xp: i64,
    pub currency: i64,
    pub campaigns: Vec<CampaignProgress>,
    pub recommended: Option<Recommended>,
    /// The next task of every installed campaign that has one (install order), so the roadmap can choose between them.
    pub recommendations: Vec<Recommended>,
    pub skills: Vec<Skill>,
    pub achievements: Vec<Achievement>,
    pub shelf: Vec<ShelfSlot>,
    /// Worn cosmetics by slot (see shop.rs); filled in by `overview`.
    pub equipped: BTreeMap<String, String>,
}

pub struct Input<'a> {
    pub campaign: &'a Campaign,
    pub states: BTreeMap<String, TaskState>,
    pub book_xp: i64,
    pub watched: BTreeSet<String>,
    /// Chapters the learner marked as read.
    pub reading: BTreeSet<String>,
}

pub fn build(inputs: &[Input], global_xp: i64, book_xp_total: i64, currency: i64) -> Overview {
    let mut campaigns = Vec::new();
    let mut skills_all = Vec::new();
    let mut shelf = Vec::new();
    let mut recommendations: Vec<Recommended> = Vec::new();
    for i in inputs {
        let c = i.campaign;
        let facts = Facts { states: &i.states, watched: &i.watched, reading: &i.reading };
        let row = |t: &Task| {
            let s = i.states.get(&t.id);
            TaskRow {
                id: t.id.clone(),
                title: t.title.clone(),
                kind: t.kind,
                xp: t.book_xp,
                printed_page: t.printed_page,
                required: t.required,
                verified: matches!(t.verification, Verification::Verified),
                playable: playable(t),
                status: s.map(|s| s.status.clone()).unwrap_or_else(|| "not-started".into()),
                assisted: s.is_some_and(|s| s.assisted),
                hints_used: s.map(|s| s.hints_used).unwrap_or(0),
                attempts: s.map(|s| s.attempts).unwrap_or(0),
            }
        };
        let chapters: Vec<ChapterRow> = c
            .chapters
            .iter()
            .map(|ch| ChapterRow {
                id: ch.id.clone(),
                part_id: ch.part_id.clone(),
                number: ch.number.clone(),
                title: ch.title.clone(),
                printed_start: ch.printed_start,
                printed_end: ch.printed_end,
                pdf_start: ch.printed_start as i64 + c.book.page_offset as i64,
                tasks: c.tasks.iter().filter(|t| t.chapter_id == ch.id).map(row).collect(),
                lessons: c
                    .lessons
                    .iter()
                    .filter(|l| l.chapter_ids.contains(&ch.id))
                    .map(|l| LessonRow {
                        id: l.id.clone(),
                        title: l.title.clone(),
                        duration_text: l.duration_text.clone(),
                        title_verified: l.title_verified,
                        mapping: format!("{:?}", l.mapping).to_lowercase(),
                        watched: i.watched.contains(&l.id),
                        role: role_name(l.role).into(),
                        availability: if l.availability == Availability::Deferred { "deferred".into() } else { "available".into() },
                        playlist_position: l.playlist_position,
                        duration_seconds: l.duration_seconds,
                        review: learning::placement(c, l) != Some(ch.id.as_str()),
                        rationale: l.rationale.clone(),
                    })
                    .collect(),
                unit: learning::unit_status(c, ch, &facts),
            })
            .collect();
        let parts = c
            .parts
            .iter()
            .map(|p| {
                let rows: Vec<&TaskRow> = chapters.iter().filter(|ch| ch.part_id == p.id).flat_map(|ch| ch.tasks.iter()).collect();
                PartRow {
                    id: p.id.clone(),
                    title: p.title.clone(),
                    tasks_total: rows.len(),
                    tasks_done: rows.iter().filter(|r| is_done(&r.status)).count(),
                    tasks_pending_content: rows.iter().filter(|r| !r.playable).count(),
                    xp_total: rows.iter().filter_map(|r| r.xp).sum(),
                    xp_earned: rows.iter().filter(|r| is_done(&r.status)).filter_map(|r| r.xp).sum(),
                }
            })
            .collect();
        campaigns.push(CampaignProgress { id: c.id.clone(), title: c.title.clone(), book_rank: book_rank(c, i.book_xp), book_xp: i.book_xp, parts, chapters, current: learning::current(c, &facts), loop_totals: learning::totals(c, &facts) });
        skills_all.extend(skills(c, &i.states));
        shelf.push(shelf_slot(c, &i.states));
        recommendations.extend(recommend(c, &facts));
    }
    let ach_in: Vec<(&Campaign, BTreeMap<String, TaskState>)> = inputs.iter().map(|i| (i.campaign, i.states.clone())).collect();
    Overview { global: global_rank(global_xp), tier: room_tier(global_xp), book_xp: book_xp_total, currency, campaigns, recommended: recommendations.first().cloned(), recommendations, skills: skills_all, achievements: achievements(&ach_in, global_xp, book_xp_total), shelf, equipped: BTreeMap::new() }
}

// ---------- database glue ----------

use crate::db::{self, Ledger};
use crate::library;
use rusqlite::{params, Connection};

pub fn watched_set(conn: &Connection, campaign: &str) -> Result<BTreeSet<String>, String> {
    let mut stmt = conn.prepare("SELECT lesson_id FROM lesson_watched WHERE campaign_id = ?1").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![campaign], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn reading_set(conn: &Connection, campaign: &str) -> Result<BTreeSet<String>, String> {
    let mut stmt = conn.prepare("SELECT chapter_id FROM reading_done WHERE campaign_id = ?1").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![campaign], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

/// Record (or take back) that a chapter was read. Idempotent; never touches a ledger.
pub fn set_reading_done(conn: &Connection, c: &Campaign, chapter: &str, done: bool) -> Result<(), String> {
    if !c.chapters.iter().any(|ch| ch.id == chapter) {
        return Err("unknown chapter".into());
    }
    if done {
        conn.execute("INSERT OR IGNORE INTO reading_done (campaign_id, chapter_id) VALUES (?1, ?2)", params![c.id, chapter]).map_err(|e| e.to_string())?;
    } else {
        conn.execute("DELETE FROM reading_done WHERE campaign_id = ?1 AND chapter_id = ?2", params![c.id, chapter]).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn set_lesson_watched(conn: &Connection, c: &Campaign, lesson: &str, watched: bool) -> Result<(), String> {
    if !c.lessons.iter().any(|l| l.id == lesson) {
        return Err("unknown lesson".into());
    }
    if watched {
        conn.execute("INSERT OR IGNORE INTO lesson_watched (campaign_id, lesson_id) VALUES (?1, ?2)", params![c.id, lesson]).map_err(|e| e.to_string())?;
    } else {
        conn.execute("DELETE FROM lesson_watched WHERE campaign_id = ?1 AND lesson_id = ?2", params![c.id, lesson]).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn overview(conn: &Connection) -> Result<Overview, String> {
    let list = library::list_campaigns(conn).map_err(|e| e.to_string())?;
    let mut campaigns: Vec<Campaign> = Vec::new();
    for s in &list {
        if let Some(c) = library::get_campaign(conn, &s.id, None)? {
            campaigns.push(c);
        }
    }
    let mut inputs = Vec::new();
    for c in &campaigns {
        let states: BTreeMap<String, TaskState> = crate::progress::states(conn, &c.id)?.into_iter().map(|s| (s.task_id.clone(), s)).collect();
        let book_xp: i64 = conn.query_row("SELECT COALESCE(SUM(amount), 0) FROM book_xp_ledger WHERE campaign_id = ?1", params![c.id], |r| r.get(0)).map_err(|e| e.to_string())?;
        inputs.push(Input { campaign: c, states, book_xp, watched: watched_set(conn, &c.id)?, reading: reading_set(conn, &c.id)? });
    }
    let mut o = build(&inputs, db::total(conn, Ledger::GlobalXp).map_err(|e| e.to_string())?, db::total(conn, Ledger::BookXp).map_err(|e| e.to_string())?, db::total(conn, Ledger::Currency).map_err(|e| e.to_string())?);
    o.equipped = crate::shop::equipped(conn)?;
    Ok(o)
}

// ---------- tests ----------

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn campaign() -> Campaign {
        serde_json::from_value(json!({
            "schema": "myjourney.campaign.v1", "id": "demo", "version": 1, "title": "Demo",
            "book": {"title": "B", "pdfPages": 100, "pageOffset": 10},
            "levels": [{"rank": 1, "cumulativeXp": 0}, {"rank": 2, "cumulativeXp": 100}, {"rank": 3, "cumulativeXp": 300}],
            "parts": [{"id": "p1", "title": "Part One"}, {"id": "p2", "title": "Part Two"}],
            "chapters": [
                {"id": "c1", "partId": "p1", "number": "1", "title": "One", "printedStart": 1, "printedEnd": 9, "skill": "Basics"},
                {"id": "c2", "partId": "p1", "number": "2", "title": "Two", "printedStart": 10, "printedEnd": 19, "skill": "Loops"},
                {"id": "c3", "partId": "p2", "number": "3", "title": "Three", "printedStart": 20, "printedEnd": 29, "skill": "Loops"}],
            "tasks": [
                {"id": "t1", "chapterId": "c1", "title": "T1", "kind": "challenge", "printedPage": 2, "bookXp": 100, "assessment": {"adapter": "console-io"}, "verification": "verified"},
                {"id": "t2", "chapterId": "c1", "title": "T2", "kind": "knowledge-check", "printedPage": 5, "bookXp": 25, "prerequisites": ["t1"], "assessment": {"adapter": "knowledge"}, "verification": "verified"},
                {"id": "t3", "chapterId": "c2", "title": "T3", "kind": "boss", "printedPage": 12, "bookXp": 250, "assessment": {"adapter": "console-io"}, "verification": "verified"},
                {"id": "t4", "chapterId": "c3", "title": "T4", "kind": "challenge", "printedPage": 22, "bookXp": 100, "assessment": {"adapter": "unmapped"}, "verification": "inferred"}],
            "lessons": [{"id": "l1", "chapterIds": ["c1", "c2"], "title": "Lesson", "videoId": "DZHohhJDjHk", "titleVerified": true, "mapping": "inferred"}]
        }))
        .unwrap()
    }

    fn st(task: &str, status: &str, done_at: Option<&str>) -> (String, TaskState) {
        (task.into(), TaskState { task_id: task.into(), status: status.into(), attempts: 2, failed_attempts: 0, hints_used: 0, boss_mode: "independent".into(), assisted: false, reference_revealed: false, completed_at: done_at.map(str::to_string) })
    }

    #[test]
    fn rank_and_tier_curves() {
        assert_eq!((global_rank_threshold(1), global_rank_threshold(2), global_rank_threshold(3), global_rank_threshold(10)), (0, 50, 200, 4050));
        for xp in [0, 49, 50, 199, 200, 4049, 4050, 11700] {
            let r = global_rank(xp);
            assert!(xp >= global_rank_threshold(r.rank) && xp < r.next_at_xp.unwrap(), "xp {xp} rank {r:?}");
        }
        assert_eq!((room_tier(0).tier, room_tier(199).tier, room_tier(200).tier, room_tier(99999).tier), (1, 1, 2, 2));
        assert_eq!((room_tier(0).next_at_xp, room_tier(200).next_at_xp), (Some(200), None));
        let c = campaign();
        assert_eq!((book_rank(&c, 0).rank, book_rank(&c, 100).rank, book_rank(&c, 299).next_at_xp, book_rank(&c, 300).next_at_xp), (1, 2, Some(300), None));
    }

    fn facts<'a>(states: &'a BTreeMap<String, TaskState>, watched: &'a BTreeSet<String>, reading: &'a BTreeSet<String>) -> Facts<'a> {
        Facts { states, watched, reading }
    }
    fn set(items: &[&str]) -> BTreeSet<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_loop_follows_read_watch_practice_in_book_order() {
        let c = campaign();
        let none = BTreeMap::new();
        let (mut watched, mut reading) = (set(&[]), set(&[]));
        let r = recommend(&c, &facts(&none, &watched, &reading)).unwrap();
        assert_eq!((r.step.as_str(), r.chapter_id.as_str(), r.task_id.as_str(), r.pdf_page), ("read", "c1", "t1", 11), "reading comes first; the unit's challenge is still offered");
        reading.insert("c1".into());
        let r = recommend(&c, &facts(&none, &watched, &reading)).unwrap();
        assert_eq!((r.step.as_str(), r.step_lesson_id.as_deref()), ("watch", Some("l1")));
        watched.insert("l1".into());
        let r = recommend(&c, &facts(&none, &watched, &reading)).unwrap();
        assert_eq!((r.step.as_str(), r.task_id.as_str(), r.lessons.len()), ("practice", "t1", 1));
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("2026-12-06 10:00:00"))].into();
        assert_eq!(recommend(&c, &facts(&states, &watched, &reading)).unwrap().task_id, "t2");
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("a")), st("t2", "self-assessed", Some("b"))].into();
        let r = recommend(&c, &facts(&states, &watched, &reading)).unwrap();
        assert_eq!((r.step.as_str(), r.chapter_id.as_str()), ("read", "c2"), "chapter 1 is complete: on to the reading of chapter 2");
        assert!(r.lessons.iter().all(|l| l.review), "a lesson placed in chapter 1 is only a review in chapter 2");
        reading.insert("c2".into());
        assert_eq!(recommend(&c, &facts(&states, &watched, &reading)).unwrap().task_id, "t3");
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("a")), st("t2", "completed", Some("b")), st("t3", "completed", Some("c"))].into();
        let r = recommend(&c, &facts(&states, &watched, &reading)).unwrap();
        assert_eq!((r.step.as_str(), r.chapter_id.as_str(), r.task_id.as_str()), ("read", "c3", ""), "t4 is not verified: never offered, never counted against the unit");
        reading.insert("c3".into());
        assert!(recommend(&c, &facts(&states, &watched, &reading)).is_none());
        // an in-progress task with attempts says so
        let states: BTreeMap<_, _> = [st("t1", "in-progress", None)].into();
        let reading = set(&["c1"]);
        let watched = set(&["l1"]);
        assert!(recommend(&c, &facts(&states, &watched, &reading)).unwrap().reason.contains("already started"));
    }

    #[test]
    fn practising_ahead_never_completes_a_unit_and_continue_points_at_the_earliest_gap() {
        let c = campaign();
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("a")), st("t2", "completed", Some("b")), st("t3", "completed", Some("c"))].into();
        let (watched, reading) = (set(&[]), set(&["c2"]));
        let f = facts(&states, &watched, &reading);
        let u1 = learning::unit_status(&c, &c.chapters[0], &f);
        assert!(u1.challenges_complete && !u1.complete && u1.practiced_ahead, "challenges alone do not complete the unit: {u1:?}");
        assert_eq!((u1.reading_done, u1.videos_required, u1.videos_done), (false, 1, 0));
        let u2 = learning::unit_status(&c, &c.chapters[1], &f);
        assert!(u2.complete, "chapter 2 has its reading and its challenge; its only video is a review of chapter 1's");
        let cur = learning::current(&c, &f).unwrap();
        assert_eq!((cur.kind.as_str(), cur.chapter_id.as_str()), ("read", "c1"), "the earliest outstanding activity, not the latest practice");
        assert_eq!(cur.outstanding.iter().map(|o| o.kind.as_str()).collect::<Vec<_>>(), vec!["read", "watch"]);
        assert!(recommend(&c, &f).unwrap().reason.contains("practised ahead"));
        let t = learning::totals(&c, &f);
        assert_eq!((t.units_total, t.units_complete, t.reading_done, t.videos_required_done, t.challenges_done, t.challenges_total), (3, 1, 1, 0, 3, 3), "reading, videos and challenges are counted apart");
    }

    #[test]
    fn a_deferred_video_is_never_watched_and_never_blocks_and_supplementary_ones_are_optional() {
        let mut c = campaign();
        c.lessons[0].availability = Availability::Deferred;
        let mut extra = c.lessons[0].clone();
        extra.id = "l2".into();
        extra.video_id = "N61cLfMOKro".into();
        extra.availability = Availability::Available;
        extra.role = LessonRole::Supplementary;
        c.lessons.push(extra);
        let none = BTreeMap::new();
        let (watched, reading) = (set(&[]), set(&["c1"]));
        let f = facts(&none, &watched, &reading);
        let u = learning::unit_status(&c, &c.chapters[0], &f);
        assert_eq!((u.videos_required, u.videos_done, u.videos_deferred, u.supplementary_total), (0, 0, 1, 1));
        assert_eq!(recommend(&c, &f).unwrap().step, "practice", "the deferred video does not block, the optional one is not a step");
        let t = learning::totals(&c, &f);
        assert_eq!((t.playlist_available, t.playlist_watched, t.videos_deferred), (1, 0, 1));
        let watched = set(&["l1", "l2"]);
        let t = learning::totals(&c, &facts(&none, &watched, &reading));
        assert_eq!(t.playlist_watched, 1, "a deferred lesson marked by hand is still not counted");
    }

    #[test]
    fn supplementary_lessons_are_surfaced_at_the_end_of_their_part_and_never_block_a_unit() {
        // a supplementary lesson placed in chapter 1 (part 1), and one deferred supplementary lesson that must never be a step
        let mut c = campaign();
        let mut sup = c.lessons[0].clone();
        sup.id = "s1".into();
        sup.video_id = "N61cLfMOKro".into();
        sup.chapter_ids = vec!["c1".into()];
        sup.role = LessonRole::Supplementary;
        let mut gone = sup.clone();
        gone.id = "s2".into();
        gone.availability = Availability::Deferred;
        c.lessons.extend([sup, gone]);
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("a")), st("t2", "completed", Some("b")), st("t3", "completed", Some("c"))].into();
        // part 1 still has chapter 2's reading open: the supplementary lesson waits, unit 1 is complete without it
        let (watched, reading) = (set(&["l1"]), set(&["c1"]));
        let f = facts(&states, &watched, &reading);
        assert!(learning::unit_status(&c, &c.chapters[0], &f).complete, "a supplementary lesson never blocks its unit");
        let cur = learning::current(&c, &f).unwrap();
        assert_eq!((cur.kind.as_str(), cur.chapter_id.as_str(), cur.supplementary), ("read", "c2", false));
        // every required activity of part 1 is done: before part 2 starts, its supplementary lesson is the step
        let reading = set(&["c1", "c2"]);
        let f = facts(&states, &watched, &reading);
        let cur = learning::current(&c, &f).unwrap();
        assert_eq!((cur.kind.as_str(), cur.lesson_id.as_deref(), cur.chapter_id.as_str(), cur.supplementary), ("watch", Some("s1"), "c1", true));
        assert_eq!(cur.outstanding.iter().map(|o| o.id.as_str()).collect::<Vec<_>>(), vec!["s1"], "the deferred one is not due");
        let r = recommend(&c, &f).unwrap();
        assert!(r.step_supplementary && r.reason.contains("supplementary"), "{}", r.reason);
        // once the learner has started part 2 (here: its reading), the lesson no longer holds the step, because the only way out
        // would be to mark an unwatched video watched (V2-R5.6 review). It stays outstanding and counted, never watched...
        let mut longer = c.clone();
        let mut c4 = longer.chapters[2].clone();
        c4.id = "c4".into();
        c4.number = "4".into();
        longer.chapters.push(c4);
        let ahead = set(&["c1", "c2", "c3"]);
        let moved = learning::current(&longer, &facts(&states, &watched, &ahead)).unwrap();
        assert_eq!((moved.kind.as_str(), moved.chapter_id.as_str(), moved.supplementary), ("read", "c4", false), "the step follows the learner");
        let t = learning::totals(&longer, &facts(&states, &watched, &ahead));
        assert_eq!((t.supplementary_total, t.supplementary_done), (1, 0), "still outstanding, never counted as watched");
        // ...and it is recommended again at the next part boundary (here the end of part 2, the end of the book), so it is not
        // forgotten (owner request, 2026-12-08)
        let all_read = set(&["c1", "c2", "c3", "c4"]);
        let again = learning::current(&longer, &facts(&states, &watched, &all_read)).unwrap();
        assert_eq!((again.kind.as_str(), again.lesson_id.as_deref(), again.supplementary), ("watch", Some("s1"), true), "a skipped lesson returns at the next part end");
        // once it is watched, part 2 continues; at the end nothing is left
        let watched = set(&["l1", "s1"]);
        let f = facts(&states, &watched, &reading);
        let cur = learning::current(&c, &f).unwrap();
        assert_eq!((cur.kind.as_str(), cur.chapter_id.as_str(), cur.supplementary), ("read", "c3", false));
        assert!(learning::current(&longer, &facts(&states, &watched, &all_read)).is_none(), "once watched it never returns");
        let t = learning::totals(&c, &facts(&states, &watched, &ahead));
        assert_eq!((t.supplementary_total, t.supplementary_done, t.playlist_available, t.playlist_watched), (1, 1, 2, 2), "the deferred lesson is never counted");
    }

    #[test]
    fn a_part_whose_chapters_are_not_consecutive_offers_its_supplementary_lessons_once_at_its_end() {
        // book order c1 (p1), c2 (p1), c3 (p2), then c2 moved behind c3: p1 = c1 + c2, p2 = c3 in between
        let mut c = campaign();
        let ch2 = c.chapters.remove(1);
        c.chapters.push(ch2);
        let mut sup = c.lessons[0].clone();
        sup.id = "s1".into();
        sup.video_id = "N61cLfMOKro".into();
        sup.chapter_ids = vec!["c2".into()];
        sup.role = LessonRole::Supplementary;
        c.lessons.push(sup);
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("a")), st("t2", "completed", Some("b")), st("t3", "completed", Some("c"))].into();
        let watched = set(&["l1"]);
        // c1 done: the run of p1 chapters ends at c1, but p1 is not over, so its supplementary lesson is not offered yet
        let reading = set(&["c1"]);
        let cur = learning::current(&c, &facts(&states, &watched, &reading)).unwrap();
        assert!(!cur.supplementary, "offered at the end of the first run of its part: {}", cur.title);
    }

    #[test]
    fn an_unresolved_playlist_item_is_reported_but_never_counted() {
        let mut c = campaign();
        c.playlist_audit = Some(crate::campaign::PlaylistAudit { reported: 2, listed: 1, checked_on: "2026-12-07".into() });
        assert!(crate::campaign::validate(&c).is_ok());
        // an audit that no longer matches the lessons (stale or mistyped) is refused rather than shown as a wrong count
        let mut stale = c.clone();
        stale.playlist_audit = Some(crate::campaign::PlaylistAudit { reported: 3, listed: 2, checked_on: "2026-12-07".into() });
        assert!(crate::campaign::validate(&stale).is_err());
        let none = BTreeMap::new();
        let (watched, reading) = (set(&["l1"]), set(&[]));
        let t = learning::totals(&c, &facts(&none, &watched, &reading));
        assert_eq!((t.playlist_available, t.playlist_watched, t.playlist_unresolved), (1, 1, 1), "the unresolved item is neither available nor watched");
        c.playlist_audit = Some(crate::campaign::PlaylistAudit { reported: 1, listed: 2, checked_on: "07/12/2026".into() });
        assert!(crate::campaign::validate(&c).is_err());
    }

    #[test]
    fn a_challenge_whose_prerequisite_is_open_sends_the_learner_to_the_prerequisite() {
        let mut c = campaign();
        c.tasks[0].prerequisites = vec!["t2".into()];
        c.tasks[1].prerequisites = vec![];
        let none = BTreeMap::new();
        let (watched, reading) = (set(&["l1"]), set(&["c1"]));
        let r = recommend(&c, &facts(&none, &watched, &reading)).unwrap();
        assert_eq!(r.task_id, "t2");
    }

    #[test]
    fn a_locked_challenge_is_never_offered() {
        // t2 needs t1; t1 cannot be graded yet, so t2 is locked and nothing in the unit is offered as the practice step.
        let mut c = campaign();
        c.tasks[0].verification = Verification::Unverified;
        let none = BTreeMap::new();
        let (watched, reading) = (set(&["l1"]), set(&["c1"]));
        let f = facts(&none, &watched, &reading);
        let cur = learning::current(&c, &f).unwrap();
        assert_ne!(cur.task_id.as_deref(), Some("t2"), "the locked task must not be the current step");
        assert!(!cur.outstanding.iter().any(|o| o.id == "t2"));
        // while reading is open, the 'practise ahead' task must be startable and in this chapter
        let reading = set(&[]);
        let r = recommend(&c, &facts(&none, &watched, &reading)).unwrap();
        assert_eq!(r.step, "read");
        assert!(r.task_id != "t2");
    }

    #[test]
    fn skills_group_chapters_and_never_overclaim() {
        let c = campaign();
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("a")), st("t2", "completed", Some("b"))].into();
        let s = skills(&c, &states);
        assert_eq!(s.iter().map(|x| (x.name.as_str(), x.level.as_str())).collect::<Vec<_>>(), vec![("Basics", "complete"), ("Loops", "none")]);
        assert_eq!(s[1].prerequisite.as_deref(), Some("Basics"));
        assert_eq!((s[1].tasks_playable, s[1].tasks_pending_content), (1, 1));
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("a")), st("t3", "completed", Some("c"))].into();
        let s = skills(&c, &states);
        assert_eq!(s[1].level, "solid", "a skill with unverified content is never 'complete'");
    }

    #[test]
    fn achievements_are_facts_about_completed_work() {
        let c = campaign();
        let mut boss = st("t3", "completed", Some("2026-12-07 09:00:00"));
        boss.1.failed_attempts = 3;
        boss.1.assisted = true;
        let states: BTreeMap<_, _> = [st("t1", "completed", Some("2026-12-06 10:00:00")), boss].into();
        let a = achievements(&[(&c, states)], 350, 350);
        let get = |id: &str| a.iter().find(|x| x.id == id).unwrap_or_else(|| panic!("{id}")).clone();
        assert!(get("first-steps").unlocked && get("first-program").unlocked && get("persistence").unlocked && get("boss-down").unlocked);
        assert!(!get("boss-alone").unlocked, "assisted boss is not unaided");
        assert!(!get("quiz-whiz").unlocked && !get("five-down").unlocked && !get("xp-500").unlocked);
        assert_eq!(get("first-steps").unlocked_at.as_deref(), Some("2026-12-06 10:00:00"));
        assert!(!get("part-demo-p1").unlocked, "t2 is not done");
        assert!(!get("part-demo-p2").unlocked, "an unverified task blocks a part from completing");
    }

    #[test]
    fn the_shelf_item_needs_every_required_task_verified_and_done() {
        let c = campaign();
        let all: BTreeMap<_, _> = ["t1", "t2", "t3", "t4"].iter().map(|t| st(t, "completed", Some("x"))).collect();
        assert!(!shelf_slot(&c, &all).completed, "t4 still has unverified content");
        let mut c2 = c.clone();
        c2.tasks.retain(|t| t.id != "t4");
        assert!(shelf_slot(&c2, &all).completed);
        let some: BTreeMap<_, _> = [st("t1", "completed", Some("x"))].into();
        let s = shelf_slot(&c2, &some);
        assert_eq!((s.completed, s.tasks_done, s.tasks_required), (false, 1, 3));
    }

    #[test]
    fn a_finished_book_reports_its_date_and_how_each_task_was_judged() {
        let mut c = campaign();
        c.tasks.retain(|t| t.id != "t4");
        let mut states: BTreeMap<_, _> = ["t1", "t2", "t3"].iter().map(|t| st(t, "completed", Some("2026-12-07 09:00:00"))).collect();
        states.insert("t2".into(), st("t2", "self-assessed", Some("2026-12-09 18:30:00")).1);
        let s = shelf_slot(&c, &states);
        assert!(s.completed);
        assert_eq!((s.assessed, s.self_assessed), (2, 1));
        assert_eq!(s.completed_at.as_deref(), Some("2026-12-09 18:30:00"));
        let partial = shelf_slot(&c, &[st("t1", "completed", Some("x"))].into());
        assert!(partial.completed_at.is_none(), "an unfinished book has no completion date");
    }

    #[test]
    fn overview_from_the_database_is_derived_and_consistent() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        let c = campaign();
        library::import_campaign(&conn, &serde_json::to_string(&c).unwrap()).unwrap_or_else(|e| panic!("{e:?}"));
        let o = overview(&conn).unwrap();
        assert_eq!((o.global.rank, o.tier.tier, o.book_xp, o.currency), (1, 1, 0, 0));
        assert_eq!(o.recommended.as_ref().map(|r| (r.step.as_str(), r.task_id.as_str())), Some(("read", "t1")));
        // reading and watching are self-reports that never touch a ledger and survive a restart (a fresh read of the database)
        set_reading_done(&conn, &c, "c1", true).unwrap();
        set_reading_done(&conn, &c, "c1", true).unwrap();
        set_lesson_watched(&conn, &c, "l1", true).unwrap();
        let o = overview(&conn).unwrap();
        assert_eq!((o.global.xp, o.book_xp, o.currency), (0, 0, 0));
        assert_eq!(o.recommended.as_ref().map(|r| (r.step.as_str(), r.task_id.as_str())), Some(("practice", "t1")));
        assert!(set_reading_done(&conn, &c, "nope", true).is_err());
        crate::progress::record_attempt(&conn, "demo", "t1", "pass", true).unwrap();
        crate::progress::complete(&mut conn, "demo", "t1", 1, Some(100), "completed").unwrap();
        let o = overview(&conn).unwrap();
        assert_eq!((o.global.xp, o.book_xp, o.currency, o.campaigns[0].book_rank.rank), (100, 100, 20, 2));
        assert_eq!(o.recommended.as_ref().map(|r| r.task_id.as_str()), Some("t2"));
        assert_eq!(o.campaigns[0].parts[0].xp_earned, 100);
        // the reading mark can be taken back
        set_reading_done(&conn, &c, "c1", false).unwrap();
        assert_eq!(overview(&conn).unwrap().recommended.map(|r| r.step), Some("read".to_string()));
        set_reading_done(&conn, &c, "c1", true).unwrap();
        // lessons: watched is a checkbox, idempotent
        set_lesson_watched(&conn, &c, "l1", true).unwrap();
        set_lesson_watched(&conn, &c, "l1", true).unwrap();
        assert!(overview(&conn).unwrap().campaigns[0].chapters[0].lessons[0].watched);
        set_lesson_watched(&conn, &c, "l1", false).unwrap();
        assert!(!overview(&conn).unwrap().campaigns[0].chapters[0].lessons[0].watched);
        assert!(set_lesson_watched(&conn, &c, "nope", true).is_err());
    }

    /// The owner's private v0.2 manifest and the audited playlist inventory live outside the repository. When both are present,
    /// every audited video must be placed exactly once, with its audited id, position and length, and the whole thing must validate.
    #[test]
    fn private_playlist_inventory_is_fully_and_uniquely_placed() {
        let dir = std::env::var_os("MYJOURNEY_PRIVATE_CAMPAIGN_DIR").map(std::path::PathBuf::from).unwrap_or_else(|| std::path::PathBuf::from(r"C:\Journey\My Journey Data\campaigns-private\csharp-players-guide-5e"));
        let (Ok(camp), Ok(inv)) = (std::fs::read_to_string(dir.join("campaign.v02.json")), std::fs::read_to_string(dir.join("playlist_inventory.json"))) else {
            eprintln!("private v0.2 manifest or playlist inventory not present: skipped");
            return;
        };
        let c = crate::campaign::parse_and_validate(&camp).unwrap_or_else(|e| panic!("private v0.2 manifest invalid: {e:?}"));
        let inv: serde_json::Value = serde_json::from_str(&inv).unwrap();
        let items = inv["items"].as_array().unwrap();
        assert!(items.len() >= 59, "the audit lists every video the playlist page returned");
        let mut seen = BTreeSet::new();
        for it in items {
            let id = it["id"].as_str().unwrap();
            let l = c.lessons.iter().filter(|l| l.video_id == id).collect::<Vec<_>>();
            assert_eq!(l.len(), 1, "video {id} ({}) must be placed exactly once", it["title"]);
            assert_eq!(l[0].playlist_position.map(u64::from), it["position"].as_u64(), "{id}");
            assert!(l[0].rationale.is_some() && l[0].duration_seconds.is_some(), "{id} needs a rationale and a length");
            assert!(seen.insert(id.to_string()));
        }
        assert_eq!(c.lessons.len(), items.len(), "no lesson outside the audited inventory");
        let none = BTreeMap::new();
        let (watched, reading) = (BTreeSet::new(), BTreeSet::new());
        let t = learning::totals(&c, &Facts { states: &none, watched: &watched, reading: &reading });
        assert_eq!((t.playlist_available, t.videos_deferred), (items.len(), 0));
        assert_eq!(t.videos_required_total + t.supplementary_total, items.len());
    }
}
