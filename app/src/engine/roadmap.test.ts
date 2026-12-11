import { describe, expect, it } from "vitest";
import { DEFAULT_PHASES, DEFAULT_ROADMAP, movePhase, type CampaignProgress, type Overview, type Recommended } from "./progression";
import { nextStep, phaseStates, scheduled } from "./roadmap";
const UNIT = { chapterId: "ch", readingDone: true, videosRequired: 0, videosDone: 0, videosDeferred: 0, supplementaryTotal: 0, supplementaryDone: 0, challengesRequired: 1, challengesDone: 0, challengesPendingContent: 0, challengesComplete: false, complete: false, practicedAhead: false } as const;
const LOOP = { unitsTotal: 1, unitsComplete: 0, readingTotal: 1, readingDone: 1, videosRequiredTotal: 0, videosRequiredDone: 0, videosDeferred: 0, supplementaryTotal: 0, supplementaryDone: 0, challengesTotal: 1, challengesDone: 0, playlistAvailable: 0, playlistWatched: 0 };

const task = (id: string, status: "not-started" | "completed", extra = {}) => ({ id, title: id, kind: "challenge" as const, xp: 10, printedPage: 1, required: true, verified: true, playable: true, status, assisted: false, hintsUsed: 0, attempts: 0, ...extra });
const camp = (id: string, parts: Array<Array<ReturnType<typeof task>>>): CampaignProgress => ({
  id, title: `Book ${id}`, bookRank: { rank: 1, xp: 0, nextAtXp: 10 }, bookXp: 0,
  parts: parts.map((_, i) => ({ id: `p${i + 1}`, title: `Part ${i + 1}`, tasksTotal: 0, tasksDone: 0, tasksPendingContent: 0, xpTotal: 0, xpEarned: 0 })),
  chapters: parts.map((tasks, i) => ({ id: `ch${i + 1}`, partId: `p${i + 1}`, number: String(i + 1), title: `C${i + 1}`, printedStart: 1, printedEnd: 2, pdfStart: 3, tasks, lessons: [], unit: UNIT })), current: null, loopTotals: LOOP,
});
const rec = (campaignId: string, taskId: string): Recommended => ({ campaignId, campaignTitle: campaignId, taskId, taskTitle: taskId, kind: "challenge", chapterNumber: "1", chapterTitle: "C", printedPage: 1, pdfPage: 3, xp: 10, reason: "Next in order.", lessons: [], step: "practice", stepTitle: taskId, stepLessonId: null, chapterId: "ch1", unit: UNIT, outstanding: [] });
const ov = (campaigns: CampaignProgress[], recommendations: Recommended[]): Overview => ({ global: { rank: 1, xp: 0, nextAtXp: 50 }, tier: { tier: 1, name: "", changes: "", nextAtXp: null }, bookXp: 0, currency: 0, campaigns, recommended: recommendations[0] ?? null, recommendations, skills: [], achievements: [], shelf: [], equipped: {} });

const foundationOpen = camp("cs", [[task("a", "completed"), task("b", "not-started")], [task("c", "not-started")], [task("d", "not-started")]]);
const foundationDone = camp("cs", [[task("a", "completed")], [task("c", "completed")], [task("d", "not-started")]]);

describe("phase gates", () => {
  it("the second phase is locked until Parts 1 and 2 are complete, with the real count", () => {
    const s = phaseStates(ov([foundationOpen], [rec("cs", "b")]), DEFAULT_ROADMAP);
    expect(s[0]).toMatchObject({ state: "active" });
    expect(s[1]).toMatchObject({ state: "locked", progress: { done: 1, total: 3 } });
    expect(s[2]!.state).toBe("locked");
  });
  it("it opens when the foundation is done, but stays 'open' (not active) until a campaign is assigned", () => {
    const o = ov([foundationDone], [rec("cs", "d")]);
    expect(phaseStates(o, DEFAULT_ROADMAP)[1]).toMatchObject({ state: "open" });
    expect(phaseStates(o, { ...DEFAULT_ROADMAP, phaseCampaigns: { algorithms: "alg" } })[1]!.state).toBe("open");
    const withAlg = ov([foundationDone, camp("alg", [[task("x", "not-started")]])], [rec("cs", "d"), rec("alg", "x")]);
    expect(phaseStates(withAlg, { ...DEFAULT_ROADMAP, phaseCampaigns: { algorithms: "alg" } })[1]).toMatchObject({ state: "active" });
  });
  it("the third phase needs the second phase's own campaign to be finished", () => {
    const algDone = camp("alg", [[task("x", "completed")]]);
    const r = { ...DEFAULT_ROADMAP, phaseCampaigns: { algorithms: "alg" } };
    expect(phaseStates(ov([foundationDone, algDone], []), r)[2]).toMatchObject({ state: "open" });
    const algOpen = camp("alg", [[task("x", "not-started")]]);
    expect(phaseStates(ov([foundationDone, algOpen], [rec("alg", "x")]), r)[2]).toMatchObject({ state: "locked", progress: { done: 0, total: 1 } });
  });
  it("tasks that cannot be graded yet never block a gate", () => {
    const c = camp("cs", [[task("a", "completed"), task("pending", "not-started", { playable: false })], [task("c", "completed")]]);
    expect(phaseStates(ov([c], []), DEFAULT_ROADMAP)[1]!.state).toBe("open");
  });
});

describe("scheduling the next step", () => {
  it("foundation first, even when a later phase has content", () => {
    const o = ov([foundationOpen, camp("alg", [[task("x", "not-started")]])], [rec("cs", "b"), rec("alg", "x")]);
    const s = nextStep(o, { ...DEFAULT_ROADMAP, phaseCampaigns: { algorithms: "alg" } });
    expect(s.rec?.taskId).toBe("b");
    expect(s.why).toMatch(/Foundation block/);
  });
  it("after the foundation, an unlocked phase with content comes before the book's later parts", () => {
    const o = ov([foundationDone, camp("alg", [[task("x", "not-started")]])], [rec("cs", "d"), rec("alg", "x")]);
    expect(nextStep(o, { ...DEFAULT_ROADMAP, phaseCampaigns: { algorithms: "alg" } }).rec?.taskId).toBe("x");
  });
  it("with no later content the book's later parts follow, and the reason says why", () => {
    const o = ov([foundationDone], [rec("cs", "d")]);
    const s = nextStep(o, DEFAULT_ROADMAP);
    expect(s.rec?.taskId).toBe("d");
    expect(s.why).toMatch(/later parts are scheduled next/);
    expect(scheduled(o, DEFAULT_ROADMAP)!.recommended!.reason).toContain("later parts are scheduled next");
  });
  it("is a suggestion only: nothing installed, nothing to do", () => {
    expect(nextStep(null, DEFAULT_ROADMAP).rec).toBeNull();
    expect(scheduled(ov([foundationDone], []), DEFAULT_ROADMAP)!.recommended).toBeNull();
  });
});

describe("gate order", () => {
  it("a finished campaign assigned to a later phase does not unlock it while an earlier phase is locked", () => {
    const algDone = camp("alg", [[task("x", "completed")]]);
    const s = phaseStates(ov([foundationOpen, algDone], [rec("cs", "b")]), { ...DEFAULT_ROADMAP, phaseCampaigns: { algorithms: "alg", sql: "alg" } });
    expect(s[1]!.state).toBe("locked");
    expect(s[2]!.state).toBe("locked");
  });
});

describe("movePhase", () => {
  const P = (id: string, a: number, b: number) => ({ id, title: id, weeks: [a, b] as [number, number], focus: "", resources: "", gate: "" });
  const plan = [P("a", 1, 6), P("b", 7, 10), P("c", 11, 12), P("d", 13, 18)];
  it("swaps neighbours, keeps each length and lays the weeks out again without gaps", () => {
    const m = movePhase(plan, 2, -1)!;
    expect(m.map((p) => p.id)).toEqual(["a", "c", "b", "d"]);
    expect(m.map((p) => p.weeks)).toEqual([[1, 6], [7, 8], [9, 12], [13, 18]]);
    expect(movePhase(plan, 1, 1)!.map((p) => p.weeks)).toEqual([[1, 6], [7, 8], [9, 12], [13, 18]]);
  });
  it("never moves the first phase or past the ends, and leaves the input alone", () => {
    expect(movePhase(plan, 0, 1)).toBeNull();
    expect(movePhase(plan, 1, -1)).toBeNull();
    expect(movePhase(plan, 3, 1)).toBeNull();
    expect(movePhase(plan, 9, -1)).toBeNull();
    expect(plan.map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("produces a plan the backend rule accepts (contiguous from week 1)", () => {
    let next = 1;
    for (const p of movePhase(DEFAULT_PHASES, 3, -1)!) { expect(p.weeks[0]).toBe(next); next = p.weeks[1] + 1; }
    expect(next - 1).toBe(24);
  });
});
