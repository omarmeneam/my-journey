-- Profile (single row), settings, and append-only ledgers. Ledger totals are the only source of truth.
CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  created_at TEXT NOT NULL,
  first_run_done INTEGER NOT NULL DEFAULT 0
);
INSERT INTO profile (id, created_at) VALUES (1, datetime('now'));

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE book_xp_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL UNIQUE,
  campaign_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE global_xp_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE currency_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Ledgers are immutable: no edits, no deletes.
CREATE TRIGGER book_xp_no_update BEFORE UPDATE ON book_xp_ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER book_xp_no_delete BEFORE DELETE ON book_xp_ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER global_xp_no_update BEFORE UPDATE ON global_xp_ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER global_xp_no_delete BEFORE DELETE ON global_xp_ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER currency_no_update BEFORE UPDATE ON currency_ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER currency_no_delete BEFORE DELETE ON currency_ledger BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
