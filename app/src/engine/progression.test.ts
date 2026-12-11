import { describe, expect, it } from "vitest";
import { DEFAULT_PHASES, DEFAULT_ROADMAP, PHASES, globalRankThreshold, hoursPerStudyDay, parsePlan, parseRoadmap, planJson, rankFraction, totalWeeks, weekInfo } from "./progression";

describe("roadmap", () => {
  it("covers all 24 weeks exactly once, in order", () => {
    const covered = PHASES.flatMap((p) => Array.from({ length: p.weeks[1] - p.weeks[0] + 1 }, (_, i) => p.weeks[0] + i));
    expect(covered).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(PHASES).toHaveLength(7);
  });

  it("parses settings with safe defaults", () => {
    expect(parseRoadmap({})).toEqual(DEFAULT_ROADMAP);
    expect(parseRoadmap({ "roadmap.startDate": "2026-12-07", "roadmap.hoursPerWeek": "10", "roadmap.restDay": "none" })).toEqual({ ...DEFAULT_ROADMAP, startDate: "2026-12-07", hoursPerWeek: 10, restDay: null });
    expect(parseRoadmap({ "roadmap.startDate": "soon", "roadmap.hoursPerWeek": "900", "roadmap.restDay": "9" })).toEqual(DEFAULT_ROADMAP);
  });

  it("works out the current week and phase from the start date", () => {
    const r = { ...DEFAULT_ROADMAP, startDate: "2026-12-07" };
    expect(weekInfo(DEFAULT_ROADMAP, new Date(2026, 11, 6)).state).toBe("unset");
    expect(weekInfo(r, new Date(2026, 11, 6))).toMatchObject({ state: "before", daysUntilStart: 1 });
    expect(weekInfo(r, new Date(2026, 11, 7))).toMatchObject({ state: "running", week: 1, phaseId: "csharp" });
    expect(weekInfo(r, new Date(2026, 11, 13))).toMatchObject({ week: 1 });
    expect(weekInfo(r, new Date(2026, 11, 14))).toMatchObject({ week: 2 });
    expect(weekInfo(r, new Date(2027, 0, 18))).toMatchObject({ week: 7, phaseId: "algorithms" });
    expect(weekInfo(r, new Date(2027, 4, 24))).toMatchObject({ state: "past" });
  });

  it("knows the rest day without penalising it", () => {
    const r = { ...DEFAULT_ROADMAP, startDate: "2026-12-07" };
    expect(weekInfo(r, new Date(2026, 11, 11)).isRestDay).toBe(true); // a Friday
    expect(weekInfo(r, new Date(2026, 11, 10)).isRestDay).toBe(false);
    expect(weekInfo({ ...r, restDay: null }, new Date(2026, 11, 11)).isRestDay).toBe(false);
    expect(hoursPerStudyDay(12, 5)).toBe(2);
  });
});

describe("rank helpers", () => {
  it("matches the Rust curve and clamps the fraction", () => {
    expect([1, 2, 3, 10].map(globalRankThreshold)).toEqual([0, 50, 200, 4050]);
    expect(rankFraction(50, { rank: 2, xp: 125, nextAtXp: 200 })).toBe(0.5);
    expect(rankFraction(50, { rank: 2, xp: 10, nextAtXp: 200 })).toBe(0);
    expect(rankFraction(0, { rank: 10, xp: 99999, nextAtXp: null })).toBe(1);
  });
});

describe("slid-back and imported plans", () => {
  it("a slid-back plan starts later by whole weeks and the plan length comes from the plan", () => {
    const r = { ...DEFAULT_ROADMAP, startDate: "2026-12-07", shiftWeeks: 2 };
    expect(weekInfo(r, new Date(2026, 11, 20))).toMatchObject({ state: "before", daysUntilStart: 1 });
    expect(weekInfo(r, new Date(2026, 11, 21))).toMatchObject({ state: "running", week: 1 });
    const short = { ...DEFAULT_ROADMAP, startDate: "2026-12-07", phases: [{ id: "a", title: "A", weeks: [1, 2] as [number, number], focus: "", resources: "", gate: "" }] };
    expect(weekInfo(short, new Date(2026, 11, 21))).toMatchObject({ state: "past" });
    expect(totalWeeks(short.phases)).toBe(2);
  });
  it("parses an imported plan and falls back to the built-in plan for anything else", () => {
    const text = JSON.stringify({ schema: "myjourney.plan.v1", phases: [{ id: "a", title: "A", weeks: [1, 4], focus: "f" }] });
    expect(parseRoadmap({ "roadmap.plan": text }).phases.map((p) => p.id)).toEqual(["a"]);
    expect(parseRoadmap({ "roadmap.plan": "{nope" }).phases).toBe(DEFAULT_PHASES);
    expect(parseRoadmap({ "roadmap.plan": JSON.stringify({ schema: "other", phases: [] }) }).phases).toBe(DEFAULT_PHASES);
    expect(parseRoadmap({ "roadmap.shiftWeeks": "3", "roadmap.phaseCampaign.algorithms": "alg-book" })).toMatchObject({ shiftWeeks: 3, phaseCampaigns: { algorithms: "alg-book" } });
    expect(parseRoadmap({ "roadmap.shiftWeeks": "99" }).shiftWeeks).toBe(0);
    expect(parsePlan(planJson(DEFAULT_PHASES))).toEqual(DEFAULT_PHASES);
  });
});

describe("weekInfo calendar arithmetic", () => {
  it("week boundaries are calendar days at local midnight, whatever the clock changes in between", () => {
    const r = { ...DEFAULT_ROADMAP, startDate: "2026-09-07" };
    const info = weekInfo(r, new Date(2026, 9, 28)); // week 8
    expect(info.week).toBe(8);
    expect([info.weekStart!.getMonth(), info.weekStart!.getDate(), info.weekStart!.getHours()]).toEqual([9, 26, 0]);
    expect([info.weekEnd!.getMonth(), info.weekEnd!.getDate(), info.weekEnd!.getHours()]).toEqual([10, 1, 0]);
  });
});
