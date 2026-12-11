import type { Cell } from "./pathfinding";

/** Room is a GRID x GRID floor. Walls: "right wall" along cy=0 (upper right), "left wall" along cx=0 (upper left). */
export const GRID = 10;

export type InteractableId = "pc" | "bookshelf" | "whiteboard" | "clock" | "trophies" | "mentor" | "door" | "rack" | "bench" | "locker";

/** The starter room, and the second location that real achievements open. */
export type LocationId = "study" | "homelab";

export interface Interactable {
  id: InteractableId;
  label: string;
  /** Cell the avatar walks to before the action fires. */
  approach: Cell;
  /** Short note shown when the feature is not built yet (null = available). */
  unavailable: string | null;
}

export const INTERACTABLES: Record<InteractableId, Interactable> = {
  pc: { id: "pc", label: "PC", approach: { x: 6, y: 3 }, unavailable: null },
  bookshelf: { id: "bookshelf", label: "Bookshelf", approach: { x: 2, y: 3 }, unavailable: null },
  whiteboard: { id: "whiteboard", label: "Roadmap whiteboard", approach: { x: 3, y: 1 }, unavailable: null },
  clock: { id: "clock", label: "Clock and timer", approach: { x: 8, y: 1 }, unavailable: null },
  trophies: { id: "trophies", label: "Trophy wall", approach: { x: 1, y: 6 }, unavailable: null },
  mentor: { id: "mentor", label: "Mentor", approach: { x: 7, y: 7 }, unavailable: null },
  door: { id: "door", label: "Door", approach: { x: 1, y: 8 }, unavailable: null },
  // Homelab only
  rack: { id: "rack", label: "Server racks", approach: { x: 2, y: 1 }, unavailable: null },
  bench: { id: "bench", label: "Workbench", approach: { x: 2, y: 3 }, unavailable: null },
  locker: { id: "locker", label: "Security locker", approach: { x: 7, y: 7 }, unavailable: null },
};

/** Cells that block walking (furniture footprints), per location. */
function footprints(boxes: Array<[number, number, number, number]>): Set<string> {
  const out = new Set<string>();
  for (const [x0, y0, x1, y1] of boxes) for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) out.add(`${x},${y}`);
  return out;
}
const BLOCKED: Record<LocationId, Set<string>> = {
  study: footprints([
    [5, 0, 8, 2], // desk row
    [6, 2, 7, 3], // chair (sit target only)
    [0, 2, 1, 5], // bookshelf (one cell deep)
    [8, 6, 9, 8], // mentor perch
    [0, 9, 2, 10], // plant corner
    [3, 3, 5, 5], // low table
  ]),
  homelab: footprints([
    [5, 0, 8, 2], // workstation desk (same footprint as the study desk, so the PC and chair match)
    [6, 2, 7, 3], // chair
    [1, 0, 3, 1], // the two server racks
    [0, 2, 1, 5], // workbench
    [8, 6, 9, 8], // security locker
    [0, 9, 2, 10], // plant corner
  ]),
};

export function isWalkable(x: number, y: number, loc: LocationId = "study"): boolean {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID) return false;
  return !BLOCKED[loc].has(`${x},${y}`);
}

export const CHAIR_CELL: Cell = { x: 6, y: 2 };
export const SPAWN: Cell = { x: 4, y: 7 };
