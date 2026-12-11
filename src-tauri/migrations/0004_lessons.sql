-- Which video lessons the learner has marked as watched (a checkbox in the app; the app never observes playback).
CREATE TABLE lesson_watched (
  campaign_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  watched_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, lesson_id)
);
