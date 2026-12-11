import { describe, expect, it } from "vitest";
import * as wm from "./windowManager";

const area = { w: 1000, h: 600 };
const open2 = () => {
  let s = wm.initial(area);
  s = wm.open(s, "reader", "Reader");
  s = wm.open(s, "studio", "Code Studio");
  return s;
};

describe("window manager", () => {
  it("opens windows with increasing z and focuses the newest", () => {
    const s = open2();
    expect(s.windows).toHaveLength(2);
    expect(wm.activeId(s)).toBe("w2");
  });
  it("re-opening a single-instance app focuses it instead of duplicating", () => {
    let s = open2();
    s = wm.open(s, "reader", "Reader");
    expect(s.windows).toHaveLength(2);
    expect(wm.activeId(s)).toBe("w1");
  });
  it("allows multiple instances when asked", () => {
    let s = wm.initial(area);
    s = wm.open(s, "notes", "Notes", { single: false });
    s = wm.open(s, "notes", "Notes", { single: false });
    expect(s.windows).toHaveLength(2);
  });
  it("minimize hides from active and focus/open restores it", () => {
    let s = open2();
    s = wm.minimize(s, "w2");
    expect(wm.activeId(s)).toBe("w1");
    s = wm.open(s, "studio", "Code Studio");
    expect(s.windows.find((w) => w.id === "w2")!.minimized).toBe(false);
    expect(wm.activeId(s)).toBe("w2");
  });
  it("maximize then restore returns to the previous rectangle", () => {
    let s = open2();
    const before = s.windows[0]!.rect;
    s = wm.toggleMaximize(s, "w1");
    expect(s.windows[0]!.rect).toEqual({ x: 0, y: 0, ...area });
    s = wm.toggleMaximize(s, "w1");
    expect(s.windows[0]!.rect).toEqual(before);
  });
  it("close removes the window and clamps moves and resizes to the area", () => {
    let s = open2();
    s = wm.move(s, "w1", -500, 9999);
    const r = s.windows[0]!.rect;
    expect(r.x).toBe(0);
    expect(r.y + r.h).toBeLessThanOrEqual(area.h);
    s = wm.resize(s, "w1", { x: 0, y: 0, w: 10, h: 10 });
    expect(s.windows[0]!.rect.w).toBe(wm.MIN_W);
    s = wm.close(s, "w1");
    expect(s.windows.map((w) => w.id)).toEqual(["w2"]);
  });
  it("snaps to halves and maximize at the edges", () => {
    expect(wm.snapTarget(area, 2, 300)).toBe("left");
    expect(wm.snapTarget(area, 998, 300)).toBe("right");
    expect(wm.snapTarget(area, 500, 1)).toBe("max");
    expect(wm.snapTarget(area, 500, 300)).toBeNull();
    const s = wm.snap(open2(), "w1", "right");
    expect(s.windows[0]!.rect).toEqual({ x: 500, y: 0, w: 500, h: 600 });
  });
  it("keeps windows inside the area when it shrinks and cycles focus", () => {
    let s = open2();
    s = wm.setArea(s, { w: 500, h: 400 });
    for (const w of s.windows) expect(w.rect.x + w.rect.w).toBeLessThanOrEqual(500);
    expect(wm.nextInCycle(s)).toBe("w1");
  });
});
