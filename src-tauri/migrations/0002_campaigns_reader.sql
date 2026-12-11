-- Campaign manifests, registered books and reader state. Progress tables arrive with the runner (M3/M4).
CREATE TABLE campaigns (
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  manifest TEXT NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (id, version)
);

-- A registered book is a pointer to a local file. The PDF is referenced, never copied.
-- The frontend only ever sees the book id (equal to the campaign id); Rust resolves the path.
CREATE TABLE books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  page_count INTEGER,
  registered_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE reader_state (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  pdf_page INTEGER NOT NULL DEFAULT 1,
  zoom REAL NOT NULL DEFAULT 1.0,
  fit TEXT NOT NULL DEFAULT 'width',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  pdf_page INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (book_id, pdf_page)
);

CREATE TABLE page_notes (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  pdf_page INTEGER NOT NULL,
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (book_id, pdf_page)
);
