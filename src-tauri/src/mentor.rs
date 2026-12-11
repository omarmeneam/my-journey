//! The Mentor's practice quiz. It reuses the questions of knowledge checks the learner has already finished, and it is pure
//! practice: grading here never records an attempt, awards XP or changes any progress. Answers are checked in Rust, so the
//! correct answers never reach the interface.

use crate::campaign::{Adapter, Campaign, Verification};
use crate::grader;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const MAX_QUIZ: usize = 10;

fn done_tasks(conn: &Connection, campaign: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn.prepare("SELECT task_id FROM task_progress WHERE campaign_id = ?1 AND status IN ('completed', 'self-assessed')").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![campaign], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// A tiny deterministic generator, so a quiz can be repeated from its seed in tests.
fn next(state: &mut u64) -> u64 {
    *state ^= *state << 13;
    *state ^= *state >> 7;
    *state ^= *state << 17;
    *state
}

/// Up to `count` questions from finished knowledge checks, without their answers. Each has a `key` (`task/question`).
pub fn quiz(conn: &Connection, c: &Campaign, count: usize, seed: u64) -> Result<Vec<Value>, String> {
    let done = done_tasks(conn, &c.id)?;
    let mut pool: Vec<Value> = Vec::new();
    for t in c.tasks.iter().filter(|t| t.assessment.adapter == Adapter::Knowledge && t.verification == Verification::Verified && done.contains(&t.id)) {
        let Ok(qs) = grader::knowledge_questions(t.assessment.params.as_ref()) else { continue };
        for mut q in qs {
            let Some(id) = q.get("id").and_then(Value::as_str).map(str::to_string) else { continue };
            if let Some(o) = q.as_object_mut() {
                o.insert("key".into(), json!(format!("{}/{}", t.id, id)));
                o.insert("source".into(), json!(t.title));
            }
            pool.push(q);
        }
    }
    let mut state = seed | 1;
    for i in (1..pool.len()).rev() {
        let j = (next(&mut state) % (i as u64 + 1)) as usize;
        pool.swap(i, j);
    }
    pool.truncate(count.clamp(1, MAX_QUIZ));
    Ok(pool)
}

/// Is each answered key right? Unknown keys are an error. Nothing is recorded.
pub fn grade(conn: &Connection, c: &Campaign, answers: &BTreeMap<String, Value>) -> Result<BTreeMap<String, bool>, String> {
    if answers.len() > MAX_QUIZ {
        return Err("too many answers".into());
    }
    let done = done_tasks(conn, &c.id)?;
    let mut out = BTreeMap::new();
    for (key, given) in answers {
        let (task_id, qid) = key.split_once('/').ok_or("bad question key")?;
        let t = c.tasks.iter().find(|t| t.id == task_id && t.assessment.adapter == Adapter::Knowledge && t.verification == Verification::Verified && done.iter().any(|d| d == &t.id)).ok_or("unknown question")?;
        let q = t.assessment.params.as_ref().and_then(|p| p.get("questions")).and_then(Value::as_array).and_then(|qs| qs.iter().find(|q| q.get("id").and_then(Value::as_str) == Some(qid))).ok_or("unknown question")?;
        let single = json!({"questions": [q]});
        let r = grader::grade_knowledge(Some(&single), &BTreeMap::from([(qid.to_string(), given.clone())]))?;
        out.insert(key.clone(), r.passed);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn campaign() -> Campaign {
        serde_json::from_value(json!({
            "schema": "myjourney.campaign.v1", "id": "c", "version": 1, "title": "C",
            "book": {"title": "B", "pdfPages": 100, "pageOffset": 10},
            "levels": [{"rank": 1, "cumulativeXp": 0}, {"rank": 2, "cumulativeXp": 100}],
            "parts": [{"id": "p1", "title": "P"}],
            "chapters": [{"id": "c1", "partId": "p1", "number": "1", "title": "One", "printedStart": 1, "printedEnd": 9}],
            "tasks": [
              {"id": "k1", "chapterId": "c1", "title": "Check one", "kind": "knowledge-check", "printedPage": 2, "bookXp": 25, "assessment": {"adapter": "knowledge", "params": {"questions": [
                 {"id": "q1", "type": "true-false", "prompt": "Is it?", "answer": true},
                 {"id": "q2", "type": "choice", "prompt": "Pick", "options": ["a", "b"], "correct": 1}]}}, "verification": "verified"},
              {"id": "k2", "chapterId": "c1", "title": "Check two", "kind": "knowledge-check", "printedPage": 3, "bookXp": 25, "assessment": {"adapter": "knowledge", "params": {"questions": [
                 {"id": "q1", "type": "short", "prompt": "Name it", "accepted": ["thing"]}]}}, "verification": "verified"}]
        })).unwrap()
    }

    fn db_with(done: &[&str]) -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        for t in done {
            conn.execute("INSERT INTO task_progress (campaign_id, task_id, status) VALUES ('c', ?1, 'completed')", params![t]).unwrap();
        }
        conn
    }

    #[test]
    fn the_quiz_only_uses_finished_checks_and_never_shows_answers() {
        let c = campaign();
        assert!(quiz(&db_with(&[]), &c, 5, 7).unwrap().is_empty(), "nothing finished, nothing to quiz");
        let qs = quiz(&db_with(&["k1"]), &c, 10, 7).unwrap();
        assert_eq!(qs.len(), 2);
        for q in &qs {
            assert!(q.get("answer").is_none() && q.get("correct").is_none() && q.get("accepted").is_none(), "{q}");
            assert!(q["key"].as_str().unwrap().starts_with("k1/"));
        }
        let all = quiz(&db_with(&["k1", "k2"]), &c, 10, 7).unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(quiz(&db_with(&["k1", "k2"]), &c, 2, 7).unwrap().len(), 2);
        assert_eq!(quiz(&db_with(&["k1", "k2"]), &c, 2, 7).unwrap(), quiz(&db_with(&["k1", "k2"]), &c, 2, 7).unwrap(), "same seed, same quiz");
    }

    #[test]
    fn grading_is_per_question_and_records_nothing() {
        let c = campaign();
        let conn = db_with(&["k1", "k2"]);
        let r = grade(&conn, &c, &BTreeMap::from([("k1/q1".to_string(), json!(true)), ("k1/q2".to_string(), json!(0)), ("k2/q1".to_string(), json!("Thing!"))])).unwrap();
        assert_eq!((r["k1/q1"], r["k1/q2"], r["k2/q1"]), (true, false, true));
        assert!(grade(&conn, &c, &BTreeMap::from([("nope/q1".to_string(), json!(true))])).is_err());
        assert!(grade(&conn, &c, &BTreeMap::from([("k1".to_string(), json!(true))])).is_err());
        let only_k1 = db_with(&["k1"]);
        assert!(grade(&only_k1, &c, &BTreeMap::from([("k2/q1".to_string(), json!("Thing"))])).is_err(), "a question the learner has not finished is not gradable");
        let rows: i64 = conn.query_row("SELECT (SELECT COUNT(*) FROM task_attempts) + (SELECT COUNT(*) FROM global_xp_ledger)", [], |r| r.get(0)).unwrap();
        assert_eq!(rows, 0, "a practice quiz changes no progress");
    }
}
