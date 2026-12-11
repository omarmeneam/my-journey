-- M6 "My Story" wall: cards the owner typed or imported from a LinkedIn data export they chose. They describe the owner's own
-- history; they never feed XP, coins, ranks, skills or achievements (nothing in the progression code reads this table).
CREATE TABLE story_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('work', 'education', 'project', 'certificate', 'skill', 'note')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  org TEXT NOT NULL DEFAULT '',
  starts TEXT NOT NULL DEFAULT '',
  ends TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('manual', 'linkedin-export')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX story_cards_kind ON story_cards (kind, id);
