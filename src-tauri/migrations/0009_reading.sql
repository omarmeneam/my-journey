-- v0.2 guided learning loop. A chapter is read when the learner says so (honest self-report: the app cannot observe reading).
-- Videos reuse lesson_watched; challenges reuse task_progress. Nothing here awards XP or currency.
CREATE TABLE reading_done (
  campaign_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  done_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, chapter_id)
);
