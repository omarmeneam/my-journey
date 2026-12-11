import { describe, expect, it } from "vitest";
import { findPath } from "./pathfinding";
import type { StudioDef } from "./StudioScene";
import sceneJson from "../../public/art/study/scene.json";

// Static checks on the generated studio scene (tools/art3d -> app/public/art/study/scene.json) for the V2-R1 rules:
// no ceiling fixture, flat floor decor under the avatar, no room-spanning object sprite, a seated sequence whose entry point
// is the PC's approach cell and is reachable from every walkable cell.
const def = sceneJson as unknown as StudioDef;
const blocked = new Set<string>();
for (const b of def.blocked) for (let x = b[0]; x < b[2]; x++) for (let y = b[1]; y < b[3]; y++) blocked.add(`${x},${y}`);
const walkable = (x: number, y: number) => x >= 0 && y >= 0 && x < def.grid[0] && y < def.grid[1] && !blocked.has(`${x},${y}`);

describe("studio scene (generated)", () => {
  it("has no ceiling fan or hanging lamp", () => {
    expect(def.sprites.filter((s) => /fan|hang/.test(s.id))).toEqual([]);
  });

  it("puts flat floor decor on the floor layer, under anything the avatar can be drawn at", () => {
    const floor = def.sprites.filter((s) => s.layer === "floor");
    expect(floor.map((s) => s.id)).toContain("floor_papers");
    for (const s of floor) { expect(s.depth).toBeLessThan(0); expect(s.rect ?? null).toBeNull(); }
  });

  it("sorts objects by a footprint no bigger than one piece of furniture (no room-spanning clutter group)", () => {
    for (const s of def.sprites.filter((q) => q.layer === "object")) {
      expect(s.rect, s.id).toBeTruthy();
      const [x0, y0, x1, y1] = s.rect!;
      expect(Math.max(x1 - x0, y1 - y0), s.id).toBeLessThanOrEqual(2.1);
    }
  });

  it("has a workstation with a monitor, keyboard, tower and chair, and zooms to the main monitor's screen", () => {
    const ids = def.sprites.map((s) => s.id);
    for (const id of ["mon_main", "kb_main", "pc_tower", "chair"]) expect(ids).toContain(id);
    expect(def.screens[0]!.id).toBe("mon_main");
    expect(def.screens[0]!.at[2]).toBeGreaterThan(0.95); // the screen centre, not the desk top
  });

  it("has a full seated sequence that starts where the walk to the PC ends", () => {
    const q = def.seatSeq;
    expect(q.frames).toEqual(["stand", "turn", "back", "lower", "seated", "swivel", "desk", "type0", "type1", "type2", "type3"]);
    expect(q.chair).toBe("chair");
    const pc = def.interactables.find((i) => i.id === "pc")!;
    expect([Math.floor(q.entry.at[0]), Math.floor(q.entry.at[1])]).toEqual(pc.approach);
    expect(q.entry.at).toEqual([pc.approach[0] + 0.5, pc.approach[1] + 0.5]); // the cell centre, so the hand-over is seamless
    expect(q.depth).toBeGreaterThan(Math.max(...def.sprites.filter((s) => s.layer === "object").map((s) => s.depth)));
  });

  it("can reach the PC from every walkable cell", () => {
    const pc = def.interactables.find((i) => i.id === "pc")!;
    const target = { x: pc.approach[0], y: pc.approach[1] };
    for (let x = 0; x < def.grid[0]; x++) for (let y = 0; y < def.grid[1]; y++) {
      if (!walkable(x, y) || (x === target.x && y === target.y)) continue;
      expect(findPath(def.grid[0], def.grid[1], walkable, { x, y }, target).length, `${x},${y}`).toBeGreaterThan(0);
    }
  });
});
