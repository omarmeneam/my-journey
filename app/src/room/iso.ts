/** 2:1 isometric projection. Cell (cx, cy): +cx goes down-right, +cy goes down-left. */
export const TILE_W = 32;
export const TILE_H = 16;

export interface Pt { x: number; y: number }

/** Screen position of a cell-space point (cell edges or fractional cells), at height z pixels. */
export function toScreen(cx: number, cy: number, z = 0): Pt {
  return { x: (cx - cy) * (TILE_W / 2), y: (cx + cy) * (TILE_H / 2) - z };
}

/** Inverse of toScreen at z = 0. */
export function toCell(sx: number, sy: number): Pt {
  const a = sx / (TILE_W / 2);
  const b = sy / (TILE_H / 2);
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

/** Depth key: larger = closer to the viewer = drawn on top. */
export function depthOf(cx: number, cy: number): number {
  return cx + cy;
}
