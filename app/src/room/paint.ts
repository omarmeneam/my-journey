import { TILE_H, TILE_W } from "./iso";

export type Ctx = CanvasRenderingContext2D;

export function canvas(w: number, h: number): { c: HTMLCanvasElement; g: Ctx } {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  return { c, g };
}

export function rect(g: Ctx, x: number, y: number, w: number, h: number, color: string) {
  g.fillStyle = color;
  g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

export type Pt3 = (x: number, y: number, z?: number) => [number, number];

export function poly(g: Ctx, pts: Array<[number, number]>, fill: string, stroke?: string) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(Math.round(x) + 0.5, Math.round(y) + 0.5) : g.moveTo(Math.round(x) + 0.5, Math.round(y) + 0.5)));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = 1;
    g.stroke();
  }
}

/** Creates a local iso projector for an object whose footprint corner is (x0, y0) in cell edges. */
export function projector(x0: number, y0: number, x1: number, y1: number, maxZ: number, pad = 3) {
  const w = (x1 - x0 + (y1 - y0)) * (TILE_W / 2) + pad * 2;
  const h = (x1 - x0 + (y1 - y0)) * (TILE_H / 2) + maxZ + pad * 2;
  const ox = (y1 - y0) * (TILE_W / 2) + pad;
  const oy = maxZ + pad;
  const P: Pt3 = (x, y, z = 0) => [ox + (x - x0 - (y - y0)) * (TILE_W / 2), oy + (x - x0 + (y - y0)) * (TILE_H / 2) - z];
  return { w, h, ox, oy, P };
}

export interface BoxColors { top: string; left: string; right: string; edge?: string }

/** Iso prism. Visible faces: top, the +y face ("left", facing down-left) and the +x face ("right", facing down-right). */
export function prism(g: Ctx, P: Pt3, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, c: BoxColors) {
  poly(g, [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], c.left, c.edge);
  poly(g, [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)], c.right, c.edge);
  poly(g, [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], c.top, c.edge);
}

/** Rectangle on the plane y = const (facing +y), spanning x and z. */
export function faceY(g: Ctx, P: Pt3, y: number, x0: number, x1: number, z0: number, z1: number, fill: string) {
  poly(g, [P(x0, y, z0), P(x1, y, z0), P(x1, y, z1), P(x0, y, z1)], fill);
}
/** Rectangle on the plane x = const (facing +x), spanning y and z. */
export function faceX(g: Ctx, P: Pt3, x: number, y0: number, y1: number, z0: number, z1: number, fill: string) {
  poly(g, [P(x, y0, z0), P(x, y1, z0), P(x, y1, z1), P(x, y0, z1)], fill);
}
