import { describe, expect, it } from "vitest";
import type { ShelfSlot } from "./progression";
import { NON_ACCREDITED, certificates, utcStampToLocalDay, wrap } from "./certificates";

const slot = (o: Partial<ShelfSlot>): ShelfSlot => ({ campaignId: "c", title: "A Book", completed: true, tasksDone: 4, tasksRequired: 4, tasksPendingContent: 0, completedAt: "2026-12-09 18:30:00", assessed: 3, selfAssessed: 1, ...o });

describe("certificates", () => {
  it("exist only for finished books with a date", () => {
    expect(certificates([slot({ completed: false })])).toEqual([]);
    expect(certificates([slot({ completedAt: null })])).toEqual([]);
    expect(certificates([slot({})])).toHaveLength(1);
  });
  it("state the title, the date and how the work was judged, truthfully", () => {
    const [c] = certificates([slot({})]);
    expect(c!.completedOn).toBe(utcStampToLocalDay("2026-12-09 18:30:00"));
    const text = c!.lines.join("\n");
    expect(text).toContain("A Book");
    expect(text).toContain("3 tasks were checked by the app");
    expect(text).toContain("1 task was self-assessed");
    expect(text).toContain(NON_ACCREDITED);
  });
  it("says so when nothing was self-assessed, and never claims accreditation", () => {
    const [c] = certificates([slot({ selfAssessed: 0, assessed: 4 })]);
    expect(c!.lines.join("\n")).toContain("No task was self-assessed.");
    expect(c!.lines.join("\n")).not.toMatch(/accredited by|certified by|official/i);
  });
});

describe("utcStampToLocalDay", () => {
  it("reads the stored UTC stamp as an instant and shows the owner's local day", () => {
    const d = new Date("2026-12-09T18:30:00Z");
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(utcStampToLocalDay("2026-12-09 18:30:00")).toBe(local);
    expect(utcStampToLocalDay("not a date")).toBe("not a date".slice(0, 10));
  });
});

describe("wrap", () => {
  it("breaks at word boundaries", () => {
    expect(wrap("one two three four", 9)).toEqual(["one two", "three", "four"]);
    expect(wrap("", 9)).toEqual([]);
    expect(wrap("supercalifragilistic word", 5)).toEqual(["supercalifragilistic", "word"]);
  });
});
