import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_ROADMAP, type Overview } from "./progression";
import { addDays, csvDays, fmtClock, fmtDuration, lastTwoWeeks, localDay, mentorAdvice, POMODORO, pomodoroLeft, reportMarkdown, type DayTotals } from "./study";
import { learnSeries } from "./titles";

// the series prefix is learned from the campaign's lessons (V2-R5.4), as useOverview does
const series = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `C# Fundamentals: Lesson ${i}` }));
beforeAll(() => learnSeries({ campaigns: [{ chapters: [{ lessons: series(4) }] }] } as unknown as Overview));

const UNIT = { chapterId: "ch", readingDone: true, videosRequired: 0, videosDone: 0, videosDeferred: 0, supplementaryTotal: 0, supplementaryDone: 0, challengesRequired: 1, challengesDone: 0, challengesPendingContent: 0, challengesComplete: false, complete: false, practicedAhead: false } as const;
const LOOP = { unitsTotal: 1, unitsComplete: 0, readingTotal: 1, readingDone: 1, videosRequiredTotal: 0, videosRequiredDone: 0, videosDeferred: 0, supplementaryTotal: 0, supplementaryDone: 0, challengesTotal: 1, challengesDone: 0, playlistAvailable: 0, playlistWatched: 0 };

const day = (d: string, observed = 0, manual = 0, extra: Partial<DayTotals> = {}): DayTotals => ({ day: d, observedSeconds: observed, manualSeconds: manual, sessions: observed + manual > 0 ? 1 : 0, tasksCompleted: 0, attempts: 0, meaningfulAttempts: 0, ...extra });

function overview(over: Partial<Overview["campaigns"][0]["chapters"][0]["tasks"][0]>[] = [], rec = true): Overview {
  const tasks = over.map((o, i) => ({ id: `t${i}`, title: `Task ${i}`, kind: "challenge", xp: 50, printedPage: 10 + i, required: true, verified: true, playable: true, status: "not-started", assisted: false, hintsUsed: 0, attempts: 0, ...o })) as Overview["campaigns"][0]["chapters"][0]["tasks"];
  return {
    global: { rank: 1, xp: 0, nextAtXp: 50 }, tier: { tier: 1, name: "", changes: "", nextAtXp: null }, bookXp: 0, currency: 0, skills: [], achievements: [], shelf: [],
    campaigns: [{ id: "c", title: "Book", bookRank: { rank: 1, xp: 0, nextAtXp: 100 }, bookXp: 0, parts: [], chapters: [{ id: "ch1", partId: "p", number: "5", title: "Loops", printedStart: 1, printedEnd: 20, pdfStart: 23, tasks, lessons: [], unit: UNIT }], current: null, loopTotals: LOOP }],
    recommendations: [], equipped: {},
    recommended: rec ? { campaignId: "c", campaignTitle: "Book", taskId: "t0", taskTitle: "Task 0", kind: "challenge", chapterNumber: "5", chapterTitle: "Loops", printedPage: 10, pdfPage: 32, xp: 50, reason: "It is the first one left.", lessons: [], step: "practice", stepTitle: "Task 0", stepLessonId: null, chapterId: "ch5", unit: { chapterId: "ch5", readingDone: true, videosRequired: 0, videosDone: 0, videosDeferred: 0, supplementaryTotal: 0, supplementaryDone: 0, challengesRequired: 1, challengesDone: 0, challengesPendingContent: 0, challengesComplete: false, complete: false, practicedAhead: false }, outstanding: [] } : null,
  };
}
const monday = new Date(2026, 11, 7, 10, 0, 0);
const base = { roadmap: { ...DEFAULT_ROADMAP, startDate: "2026-12-01", restDay: 5 }, now: monday, days: [] as DayTotals[], missed: [], timerRunning: false };

describe("mentor roadmap adjustments", () => {
  const light = Array.from({ length: 14 }, (_, i) => day(`d${i}`, 1800));
  it("offers (never applies) a slide or a lighter plan after two light weeks", () => {
    const a = mentorAdvice({ ...base, roadmap: { ...base.roadmap, startDate: "2026-11-09" }, overview: overview([{}]), days: light }).find((x) => x.id === "adjust-plan")!;
    expect(a.options!.map((o) => o.label)).toEqual(["Slide the plan back one week", "Plan 8 hours a week"]);
    expect(a.options![0]!.set).toEqual([["roadmap.shiftWeeks", "1"]]);
    expect(a.body).not.toMatch(/behind|fail|lazy|should have/i);
  });
  it("says nothing of the kind when only one week was light, in the first weeks, or while the totals are unknown", () => {
    const one = Array.from({ length: 14 }, (_, i) => day(`d${i}`, i >= 7 ? 1800 : 3 * 3600));
    expect(mentorAdvice({ ...base, roadmap: { ...base.roadmap, startDate: "2026-11-09" }, overview: overview([{}]), days: one }).some((x) => x.id === "adjust-plan")).toBe(false);
    expect(mentorAdvice({ ...base, overview: overview([{}]), days: light }).some((x) => x.id === "adjust-plan")).toBe(false);
    expect(mentorAdvice({ ...base, roadmap: { ...base.roadmap, startDate: "2026-11-09" }, overview: overview([{}]), days: [], daysKnown: false }).some((x) => x.id === "adjust-plan")).toBe(false);
  });
  it("offers a fresh start when the plan is over", () => {
    const a = mentorAdvice({ ...base, roadmap: { ...base.roadmap, startDate: "2025-01-06" }, overview: overview([{}]) }).find((x) => x.id === "plan-over")!;
    expect(a.options![0]!.set).toEqual([["roadmap.shiftWeeks", "0"], ["roadmap.startDate", "2026-12-07"]]);
  });
  it("counts the Pomodoro block in active seconds", () => {
    expect(pomodoroLeft(600, 0, 25)).toBe(900);
    expect(pomodoroLeft(2000, 0, 25)).toBe(0);
    expect(pomodoroLeft(2000, 1500, 25)).toBe(1000);
    expect(POMODORO["25/5"]).toEqual({ work: 25, rest: 5 });
  });
});

describe("formatting and totals", () => {
  it("formats durations and clocks", () => {
    expect(fmtDuration(0)).toBe("0 min");
    expect(fmtDuration(59 * 60)).toBe("59 min");
    expect(fmtDuration(3600 + 5 * 60)).toBe("1 h 05 min");
    expect(fmtClock(3725)).toBe("01:02:05");
    expect(fmtClock(-4)).toBe("00:00:00");
  });
  it("uses the local day and real calendar arithmetic", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(localDay(addDays(new Date(2026, 2, 28), 2))).toBe("2026-03-30");
    expect(localDay(addDays(new Date(2026, 11, 31), 1))).toBe("2027-01-01");
  });
  it("splits this week from last week and keeps measured and typed time apart", () => {
    const days = Array.from({ length: 14 }, (_, i) => day(`d${i}`, i >= 7 ? 600 : 0, i === 13 ? 1200 : 0, { tasksCompleted: i === 13 ? 2 : 0 }));
    const { thisWeek, lastWeek } = lastTwoWeeks(days);
    expect(thisWeek).toMatchObject({ seconds: 7 * 600 + 1200, observedSeconds: 4200, manualSeconds: 1200, studyDays: 7, tasksCompleted: 2 });
    expect(lastWeek).toMatchObject({ seconds: 0, studyDays: 0 });
  });
  it("writes csv with quoting and a markdown report that labels measured and typed time", () => {
    expect(csvDays([day("2026-12-07", 600, 1200)])).toBe("day,observed_minutes,manual_minutes,sessions,tasks_completed,attempts,meaningful_attempts\n2026-12-07,10,20,1,0,0,0\n");
    const md = reportMarkdown("Week", [day("2026-12-06", 1800), day("2026-12-07", 0, 600)], [{ id: 1, day: "2026-12-07", startedAt: "", label: "paper, ch6", campaignId: null, taskId: null, source: "manual", activeSeconds: 600, idleSeconds: 0, lockedSeconds: 0, edited: true, open: false }]);
    expect(md).toContain("measured by the timer: 30 min; typed in by hand: 10 min");
    expect(md).toContain("(typed in) (edited): paper, ch6");
    expect(md).toContain("Nothing here earns XP.");
  });
});

describe("Mentor rules", () => {
  const ids = (a: ReturnType<typeof mentorAdvice>) => a.map((x) => x.id);
  it("names the next step first and never blames a quiet week", () => {
    const a = mentorAdvice({ ...base, overview: overview([{}]) });
    expect(a[0]).toMatchObject({ id: "next-step", tone: "next", action: "study" });
    expect(a[0]!.body).toContain("It is the first one left.");
    const restart = a.find((x) => x.id === "restart")!;
    expect(restart.tone).toBe("care");
    expect(restart.body).not.toMatch(/behind|fail|lazy|should have/i);
  });
  it("follows the guided loop: reading and videos come before the challenge", () => {
    const o = overview([{}]);
    o.recommended = { ...o.recommended!, step: "read", stepTitle: "Read chapter 5: Loops" };
    expect(mentorAdvice({ ...base, overview: o })[0]).toMatchObject({ id: "next-step", action: "read" });
    o.recommended = { ...o.recommended!, step: "watch", stepTitle: "C# Fundamentals: 20- For Loop", stepLessonId: "l" };
    const w = mentorAdvice({ ...base, overview: o })[0]!;
    expect(w).toMatchObject({ action: "video", title: "Next step: watch 20- For Loop" });
    expect(w.body).toContain("only counted once you mark it watched");
  });
  it("reports pace without a debt, and on-pace when the weekly hours are reached", () => {
    const some = Array.from({ length: 14 }, (_, i) => day(`d${i}`, i >= 11 ? 3600 : 0));
    expect(ids(mentorAdvice({ ...base, overview: overview([{}]), days: [], daysKnown: false }))).not.toContain("restart");
    expect(ids(mentorAdvice({ ...base, overview: overview([{}]), days: some }))).toContain("pace");
    const lots = Array.from({ length: 14 }, (_, i) => day(`d${i}`, i >= 7 ? 3 * 3600 : 0));
    expect(ids(mentorAdvice({ ...base, overview: overview([{}]), days: lots }))).toContain("on-pace");
  });
  it("is quiet about study time on the rest day and says so", () => {
    const friday = new Date(2026, 11, 11, 9, 0, 0);
    const a = mentorAdvice({ ...base, now: friday, overview: overview([{}]) });
    expect(ids(a)).toContain("rest-day");
    expect(ids(a)).not.toContain("restart");
  });
  it("turns many failed attempts into a hint suggestion and counts missed plan items without penalty", () => {
    const a = mentorAdvice({ ...base, overview: overview([{ attempts: 6 }]), missed: [{ id: 1, day: "2026-12-01", title: "x", minutes: 30, campaignId: null, taskId: null, status: "planned" }] });
    const stuck = a.find((x) => x.id === "stuck-t0")!;
    expect(stuck.body).toContain("cost no XP");
    expect(a.find((x) => x.id === "catch-up")!.body).toContain("not penalties");
    const leaned = mentorAdvice({ ...base, overview: overview([{ status: "completed", hintsUsed: 3 }], false) });
    expect(ids(leaned)).toContain("revisit");
  });
  it("offers a quiz only after a knowledge check is finished, and warns about self-assessed tasks", () => {
    expect(ids(mentorAdvice({ ...base, overview: overview([{ kind: "knowledge-check", status: "not-started" }]) }))).not.toContain("quiz");
    const a = mentorAdvice({ ...base, overview: overview([{ kind: "knowledge-check", status: "completed" }, { status: "self-assessed" }], false) });
    expect(ids(a)).toEqual(expect.arrayContaining(["quiz", "self-assessed", "all-done"]));
  });
});
