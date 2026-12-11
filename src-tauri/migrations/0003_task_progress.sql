-- Task progress and attempts. Completion is idempotent: XP is written to the append-only ledger under a unique source key.
CREATE TABLE task_progress (
  campaign_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in-progress' CHECK (status IN ('in-progress', 'completed', 'self-assessed')),
  hints_used INTEGER NOT NULL DEFAULT 0,
  boss_mode TEXT NOT NULL DEFAULT 'independent' CHECK (boss_mode IN ('independent', 'assisted')),
  assisted INTEGER NOT NULL DEFAULT 0,
  reference_revealed INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  completed_version INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, task_id)
);

-- One row per graded or self-assessed attempt. Source text and program output are never stored here.
CREATE TABLE task_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  result TEXT NOT NULL,
  meaningful INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX task_attempts_task ON task_attempts (campaign_id, task_id);
