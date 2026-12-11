-- M6 study tools. Everything here is typed or measured on this computer; nothing is imported and nothing earns XP.
-- Study sessions: 'observed' = measured by the timer (idle and locked time kept apart), 'manual' = typed by the owner.
CREATE TABLE study_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  updated_at TEXT NOT NULL,
  campaign_id TEXT,
  task_id TEXT,
  label TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('observed', 'manual')),
  active_seconds INTEGER NOT NULL DEFAULT 0 CHECK (active_seconds >= 0),
  idle_seconds INTEGER NOT NULL DEFAULT 0 CHECK (idle_seconds >= 0),
  locked_seconds INTEGER NOT NULL DEFAULT 0 CHECK (locked_seconds >= 0),
  edited INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX study_sessions_started ON study_sessions (started_at);

-- Notes and code snippets per chapter (page notes and bookmarks of the Reader stay where they are).
CREATE TABLE study_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT NOT NULL,
  chapter_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'snippet')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX study_notes_chapter ON study_notes (campaign_id, chapter_id);

-- The owner's own calendar plan. A missed item is never a penalty: it can be moved, marked done or dropped.
CREATE TABLE plan_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  title TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  campaign_id TEXT,
  task_id TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'dropped')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX plan_items_day ON plan_items (day);
