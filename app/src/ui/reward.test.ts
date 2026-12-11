import { describe, expect, it } from "vitest";
import { diffReward, initialBaseline, rewardStep, type Totals } from "./RewardCard";
import type { Overview } from "../engine/progression";

// V2-R3.7 reward hierarchy: small entries (XP, coins) vs major moments (rank up, unit closed, achievement, workstation stage),
// built only from ledger differences, each reported once, never inventing XP.
const base = (o: Partial<Totals> = {}): Totals => ({ xp: 0, rank: 1, coins: 0, units: 0, achieved: new Set(), titles: new Map([["first", "First Steps"]]), stage: 1, ...o });

describe("reward hierarchy", () => {
  it("reports nothing when the ledgers did not change", () => {
    expect(diffReward(base(), base())).toBeNull();
  });
  it("a passed task is a small entry with the real XP and coins", () => {
    const e = diffReward(base(), base({ xp: 25, coins: 5 }))!;
    expect(e).toMatchObject({ xp: 25, coins: 5, major: false, rankUp: null, units: 0, achievements: [], stageUp: null });
  });
  it("a rank up is major and carries the new rank", () => {
    const e = diffReward(base({ xp: 40 }), base({ xp: 65, rank: 2 }))!;
    expect(e).toMatchObject({ xp: 25, rankUp: 2, major: true });
  });
  it("a closed unit, an unlocked achievement and a workstation stage are each major", () => {
    expect(diffReward(base(), base({ units: 1 }))!.major).toBe(true);
    const a = diffReward(base(), base({ achieved: new Set(["first"]) }))!;
    expect(a.major).toBe(true); expect(a.achievements).toEqual(["First Steps"]); expect(a.xp).toBe(0);
    expect(diffReward(base(), base({ stage: 2 }))!).toMatchObject({ stageUp: 2, major: true });
  });
  it("spending coins or losing nothing is not a reward, and never produces negative numbers", () => {
    expect(diffReward(base({ coins: 50 }), base({ coins: 20 }))).toBeNull();
    const e = diffReward(base({ coins: 50 }), base({ coins: 20, xp: 10 }))!;
    expect(e.coins).toBe(0); expect(e.xp).toBe(10);
  });
  it("ORA's line is chosen by the biggest thing that happened", () => {
    expect(diffReward(base(), base({ stage: 2, xp: 30, rank: 2 }))!.ora).toMatch(/desk has changed/);
    expect(diffReward(base(), base({ xp: 30, rank: 2 }))!.ora).toMatch(/Rank 2/);
    expect(diffReward(base(), base({ xp: 30 }))!.ora).toMatch(/Logged/);
  });
});

// V2-R5.4 review finding: restoring a save replaced the ledgers and the jump was shown as a reward.
const ov = (xp: number, ach: string[] = []): Overview => ({
  global: { xp, rank: 1 }, currency: 0, campaigns: [], tier: { tier: 1 },
  achievements: ach.map((id) => ({ id, title: id, unlocked: true })),
} as unknown as Overview);

describe("reward tracker across a save restore", () => {
  it("the first overview is only a baseline, the next change is a reward", () => {
    let b = initialBaseline();
    let r = rewardStep(b, ov(0), 0); b = r.next;
    expect(r.event).toBeNull();
    r = rewardStep(b, ov(25), 0);
    expect(r.event).toMatchObject({ xp: 25, major: false });
  });
  it("after the profile is replaced, the restored totals become the new baseline instead of a reward", () => {
    let b = rewardStep(initialBaseline(), ov(10), 0).next;
    const before = ov(10);
    let r = rewardStep(b, before, 1);           // the save was imported: the overview on screen is still the old one
    expect(r.reset).toBe(true); expect(r.event).toBeNull(); b = r.next;
    r = rewardStep(b, before, 1);               // the stale overview is ignored
    expect(r.event).toBeNull(); b = r.next;
    r = rewardStep(b, ov(900, ["first", "boss"]), 1);   // restored ledgers: much more XP and two achievements
    expect(r.event).toBeNull(); b = r.next;
    r = rewardStep(b, ov(925, ["first", "boss"]), 1);   // a real pass after the restore is still rewarded
    expect(r.event).toMatchObject({ xp: 25, achievements: [] });
  });

  it("progress made before the OS opened is not celebrated when the mount refresh brings it in", () => {
    const onScreen = ov(10);
    let b = initialBaseline(0, onScreen);
    let r = rewardStep(b, onScreen, 0);           // the overview shown at mount is skipped
    expect(r.event).toBeNull(); b = r.next;
    r = rewardStep(b, ov(60), 0);                 // the refreshed one becomes the baseline silently
    expect(r.event).toBeNull(); b = r.next;
    r = rewardStep(b, ov(85), 0);                 // a pass inside the OS is rewarded
    expect(r.event).toMatchObject({ xp: 25 });
  });
});
