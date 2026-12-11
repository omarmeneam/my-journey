import { beforeAll, describe, expect, it } from "vitest";
import type { Recommended } from "../engine/progression";
import { objectiveText } from "./objective";
import { learnSeries } from "../engine/titles";
import type { Overview } from "../engine/progression";

// the series prefix is learned from the campaign's lessons (V2-R5.4), as useOverview does
const series = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `C# Fundamentals: Lesson ${i}` }));
beforeAll(() => learnSeries({ campaigns: [{ chapters: [{ lessons: series(4) }] }] } as unknown as Overview));


const base = {
  campaignId: "c", campaignTitle: "C", taskId: "t", taskTitle: "C# Fundamentals: Knowledge Check", kind: "knowledge", chapterNumber: "4",
  chapterTitle: "Variables", printedPage: 1, pdfPage: 1, xp: 10, reason: "", lessons: [], stepTitle: "C# Fundamentals: Variables", stepLessonId: null,
  chapterId: "ch-4", unit: {}, outstanding: [],
} as unknown as Recommended;

describe("objectiveText", () => {
  it("has nothing to say without a current step", () => {
    expect(objectiveText(null)).toBeNull();
  });
  it("names the chapter for a reading step", () => {
    const o = objectiveText({ ...base, step: "read" })!;
    expect(o.verb).toBe("Read");
    expect(o.short).toBe("Ch 4 · Read · Variables");
    expect(o.long).toBe("Read chapter 4: Variables");
  });
  it("names the lesson for a watch step and strips the series prefix", () => {
    const o = objectiveText({ ...base, step: "watch" })!;
    expect(o.short).toBe("Ch 4 · Watch · Variables");
    expect(o.long).toBe("Watch Variables");
  });
  it("marks a supplementary lesson surfaced at the end of a part", () => {
    const o = objectiveText({ ...base, step: "watch", stepSupplementary: true })!;
    expect(o.short).toBe("Ch 4 · Watch · Variables (supplementary)");
    expect(o.long).toBe("Watch the supplementary lesson Variables");
  });
  it("names the task for a practice step", () => {
    const o = objectiveText({ ...base, step: "practice" })!;
    expect(o.verb).toBe("Practise");
    expect(o.short).toBe("Ch 4 · Practise · Knowledge Check");
  });
});
