import { describe, expect, it } from "vitest";
import { award, totalOf, type LedgerEntry } from "./ledger";

const at = "2026-12-06T00:00:00Z";

describe("ledger", () => {
  it("awards a new source once", () => {
    const l: LedgerEntry[] = [];
    expect(award(l, { sourceKey: "t1", amount: 50, at })).toEqual({ awarded: true, total: 50 });
    expect(totalOf(l)).toBe(50);
  });
  it("ignores a duplicate completion (no double award)", () => {
    const l: LedgerEntry[] = [];
    award(l, { sourceKey: "t1", amount: 50, at });
    expect(award(l, { sourceKey: "t1", amount: 50, at })).toEqual({ awarded: false, total: 50 });
    expect(l).toHaveLength(1);
  });
  it("rejects zero, negative and fractional amounts", () => {
    const l: LedgerEntry[] = [];
    for (const amount of [0, -5, 1.5]) {
      expect(() => award(l, { sourceKey: "x", amount, at })).toThrow(RangeError);
    }
  });
  it("rejects a missing source key", () => {
    expect(() => award([], { sourceKey: "", amount: 5, at })).toThrow(RangeError);
  });
});
