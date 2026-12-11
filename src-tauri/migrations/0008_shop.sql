-- M7 cosmetic shop. Purchases spend earned coins through the append-only currency ledger (a negative row with the key
-- 'shop:<item>'); this table records what is owned. Nothing here changes XP, ranks, skills or achievements.
CREATE TABLE shop_purchases (
  item_id TEXT PRIMARY KEY,
  price INTEGER NOT NULL CHECK (price > 0),
  purchased_at TEXT NOT NULL DEFAULT (datetime('now'))
);
