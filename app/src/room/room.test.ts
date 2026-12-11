import { describe, expect, it } from "vitest";
import { depthOf, toCell, toScreen } from "./iso";
import { findPath } from "./pathfinding";
import { ambienceAt, phaseOf } from "./daynight";
import { GRID, INTERACTABLES, SPAWN, isWalkable } from "./layout";

describe("iso", () => {
  it("round-trips cell <-> screen", () => {
    for (const [cx, cy] of [[0, 0], [3, 5], [9.5, 2.25]] as const) {
      const s = toScreen(cx, cy);
      const c = toCell(s.x, s.y);
      expect(c.x).toBeCloseTo(cx);
      expect(c.y).toBeCloseTo(cy);
    }
  });
  it("uses a 2:1 projection and puts nearer cells lower and deeper", () => {
    expect(toScreen(1, 0)).toEqual({ x: 16, y: 8 });
    expect(toScreen(0, 1)).toEqual({ x: -16, y: 8 });
    expect(depthOf(5, 5)).toBeGreaterThan(depthOf(2, 2));
  });
});

describe("pathfinding", () => {
  const open = () => true;
  it("finds a straight path and excludes the start", () => {
    const p = findPath(5, 5, open, { x: 0, y: 0 }, { x: 3, y: 0 });
    expect(p).toEqual([{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }]);
  });
  it("routes around walls and never cuts corners", () => {
    const wall = (x: number, y: number) => !(x === 2 && y < 4);
    const p = findPath(5, 5, wall, { x: 0, y: 0 }, { x: 4, y: 0 });
    expect(p.at(-1)).toEqual({ x: 4, y: 0 });
    expect(p.every((c) => wall(c.x, c.y))).toBe(true);
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1]!, b = p[i]!;
      if (a.x !== b.x && a.y !== b.y) {
        expect(wall(a.x, b.y) && wall(b.x, a.y)).toBe(true);
      }
    }
  });
  it("returns [] when unreachable, blocked, same cell or out of bounds", () => {
    const closed = (x: number) => x !== 2;
    expect(findPath(5, 5, closed, { x: 0, y: 0 }, { x: 4, y: 4 })).toEqual([]);
    expect(findPath(5, 5, (x, y) => !(x === 3 && y === 3), { x: 0, y: 0 }, { x: 3, y: 3 })).toEqual([]);
    expect(findPath(5, 5, open, { x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([]);
    expect(findPath(5, 5, open, { x: 0, y: 0 }, { x: 9, y: 9 })).toEqual([]);
  });
});

describe("room layout", () => {
  it("spawns on a walkable cell", () => {
    expect(isWalkable(SPAWN.x, SPAWN.y)).toBe(true);
  });
  it("every interactable can be reached from spawn", () => {
    for (const it of Object.values(INTERACTABLES)) {
      expect(isWalkable(it.approach.x, it.approach.y), it.id).toBe(true);
      const same = it.approach.x === SPAWN.x && it.approach.y === SPAWN.y;
      const path = findPath(GRID, GRID, isWalkable, SPAWN, it.approach);
      expect(same || path.length > 0, it.id).toBe(true);
    }
  });
  it("the Homelab spawns on a walkable cell and each of its interactables can be reached", () => {
    expect(isWalkable(SPAWN.x, SPAWN.y, "homelab")).toBe(true);
    for (const id of ["pc", "door", "rack", "bench", "locker"] as const) {
      const a = INTERACTABLES[id].approach;
      expect(isWalkable(a.x, a.y, "homelab"), id).toBe(true);
      expect(findPath(GRID, GRID, (x, y) => isWalkable(x, y, "homelab"), SPAWN, a).length > 0 || (a.x === SPAWN.x && a.y === SPAWN.y), id).toBe(true);
    }
  });
  it("the Homelab furniture blocks the cells it stands on, and the door cell is clear in both rooms", () => {
    expect(isWalkable(1, 0, "homelab")).toBe(false); // racks
    expect(isWalkable(0, 3, "homelab")).toBe(false); // workbench
    expect(isWalkable(8, 6, "homelab")).toBe(false); // locker
    expect(isWalkable(1, 0, "study")).toBe(true);
    for (const loc of ["study", "homelab"] as const) expect(isWalkable(INTERACTABLES.door.approach.x, INTERACTABLES.door.approach.y, loc)).toBe(true);
  });
  it("blocks furniture and the outside of the grid", () => {
    expect(isWalkable(6, 1)).toBe(false);
    expect(isWalkable(-1, 0)).toBe(false);
    expect(isWalkable(GRID, 0)).toBe(false);
  });
});

describe("day/night", () => {
  it("maps local hours to phases", () => {
    expect(phaseOf(3)).toBe("night");
    expect(phaseOf(6)).toBe("dawn");
    expect(phaseOf(12)).toBe("day");
    expect(phaseOf(18)).toBe("dusk");
    expect(phaseOf(23)).toBe("night");
  });
  it("is dark and lamp-lit at night, bright at midday, continuous across midnight", () => {
    const night = ambienceAt(2), noon = ambienceAt(12);
    expect(night.tintAlpha).toBeGreaterThan(noon.tintAlpha);
    expect(night.lampGlow).toBeGreaterThan(noon.lampGlow);
    expect(noon.daylight).toBe(1);
    expect(Math.abs(ambienceAt(23.99).tintAlpha - ambienceAt(0).tintAlpha)).toBeLessThan(0.01);
    expect(ambienceAt(24).phase).toBe(ambienceAt(0).phase);
  });
});
