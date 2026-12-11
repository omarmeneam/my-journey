-- Global XP and currency mirror book XP (1 XP : 1 XP, 1 coin per 5 XP). Tasks completed before the mirror existed only
-- have a book_xp_ledger row; write the missing global rows and currency rows under the same source key. Idempotent.
INSERT OR IGNORE INTO global_xp_ledger (source_key, amount) SELECT source_key, amount FROM book_xp_ledger WHERE amount > 0;
INSERT OR IGNORE INTO currency_ledger (source_key, amount) SELECT source_key, amount / 5 FROM book_xp_ledger WHERE amount / 5 > 0;
