export interface Cell { x: number; y: number }

export type Walkable = (x: number, y: number) => boolean;

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/** A* on a grid with 8-way movement. Diagonals may not cut corners. Returns [] if unreachable. */
export function findPath(w: number, h: number, walkable: Walkable, from: Cell, to: Cell): Cell[] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  if (!inside(from.x, from.y) || !inside(to.x, to.y) || !walkable(to.x, to.y)) return [];
  if (from.x === to.x && from.y === to.y) return [];
  const key = (x: number, y: number) => y * w + x;
  const heuristic = (x: number, y: number) => {
    const dx = Math.abs(x - to.x), dy = Math.abs(y - to.y);
    return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
  };
  const g = new Map<number, number>([[key(from.x, from.y), 0]]);
  const parent = new Map<number, number>();
  const open: Array<{ k: number; x: number; y: number; f: number }> = [
    { k: key(from.x, from.y), x: from.x, y: from.y, f: heuristic(from.x, from.y) },
  ];
  const closed = new Set<number>();
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i]!.f < open[bi]!.f) bi = i;
    const cur = open.splice(bi, 1)[0]!;
    if (closed.has(cur.k)) continue;
    closed.add(cur.k);
    if (cur.x === to.x && cur.y === to.y) {
      const path: Cell[] = [];
      let k: number | undefined = cur.k;
      while (k !== undefined && k !== key(from.x, from.y)) {
        path.push({ x: k % w, y: Math.floor(k / w) });
        k = parent.get(k);
      }
      return path.reverse();
    }
    for (const [dx, dy] of DIRS) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!inside(nx, ny) || !walkable(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (!walkable(cur.x + dx, cur.y) || !walkable(cur.x, cur.y + dy))) continue;
      const nk = key(nx, ny);
      if (closed.has(nk)) continue;
      const ng = g.get(cur.k)! + (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1);
      if (ng < (g.get(nk) ?? Infinity)) {
        g.set(nk, ng);
        parent.set(nk, cur.k);
        open.push({ k: nk, x: nx, y: ny, f: ng + heuristic(nx, ny) });
      }
    }
  }
  return [];
}
