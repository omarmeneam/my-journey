/**
 * Append-only ledger rules, mirrored by a UNIQUE(source_key) constraint in SQLite.
 * A source key identifies one real earning event (e.g. "book:csharp-5e:task:ch01-hello:first-pass"),
 * so awarding the same event twice is a no-op. Retakes never add original book XP.
 */
export interface LedgerEntry {
  readonly sourceKey: string;
  readonly amount: number;
  readonly at: string; // ISO timestamp
}

export interface AwardResult {
  readonly awarded: boolean;
  readonly total: number;
}

export function totalOf(entries: readonly LedgerEntry[]): number {
  return entries.reduce((sum, e) => sum + e.amount, 0);
}

export function award(entries: LedgerEntry[], entry: LedgerEntry): AwardResult {
  if (!Number.isInteger(entry.amount) || entry.amount <= 0) {
    throw new RangeError("ledger amounts must be positive integers");
  }
  if (!entry.sourceKey) throw new RangeError("ledger entries need a source key");
  if (entries.some((e) => e.sourceKey === entry.sourceKey)) {
    return { awarded: false, total: totalOf(entries) };
  }
  entries.push(entry);
  return { awarded: true, total: totalOf(entries) };
}
