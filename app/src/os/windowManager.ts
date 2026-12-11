/** Pure window-manager state machine for Journey OS (no DOM). */
export interface Rect { x: number; y: number; w: number; h: number }
export type AppId = string;

export interface WinState {
  id: string;
  app: AppId;
  title: string;
  rect: Rect;
  minimized: boolean;
  maximized: boolean;
  restoreRect: Rect | null;
  z: number;
}

export interface WmState {
  windows: WinState[];
  nextZ: number;
  nextId: number;
  area: { w: number; h: number };
}

export const MIN_W = 320;
export const MIN_H = 200;
export const SNAP_EDGE = 12;

export function initial(area: { w: number; h: number }): WmState {
  return { windows: [], nextZ: 1, nextId: 1, area };
}

function clampRect(r: Rect, area: { w: number; h: number }): Rect {
  const w = Math.min(Math.max(r.w, MIN_W), area.w);
  const h = Math.min(Math.max(r.h, MIN_H), area.h);
  const x = Math.min(Math.max(r.x, 0), area.w - w);
  const y = Math.min(Math.max(r.y, 0), area.h - h);
  return { x, y, w, h };
}

export function open(s: WmState, app: AppId, title: string, opts: { single?: boolean; size?: { w: number; h: number } } = {}): WmState {
  const single = opts.single ?? true;
  if (single) {
    const ex = s.windows.find((w) => w.app === app);
    if (ex) return focus(restore(s, ex.id), ex.id);
  }
  const size = opts.size ?? { w: 760, h: 520 };
  const n = s.windows.length;
  const rect = clampRect({ x: 340 + (n % 6) * 28, y: 30 + (n % 6) * 28, ...size }, s.area);
  const win: WinState = { id: `w${s.nextId}`, app, title, rect, minimized: false, maximized: false, restoreRect: null, z: s.nextZ };
  return { ...s, windows: [...s.windows, win], nextZ: s.nextZ + 1, nextId: s.nextId + 1 };
}

const mapWin = (s: WmState, id: string, f: (w: WinState) => WinState): WmState => ({
  ...s,
  windows: s.windows.map((w) => (w.id === id ? f(w) : w)),
});

export function focus(s: WmState, id: string): WmState {
  if (!s.windows.some((w) => w.id === id)) return s;
  return { ...mapWin(s, id, (w) => ({ ...w, minimized: false, z: s.nextZ })), nextZ: s.nextZ + 1 };
}

export function minimize(s: WmState, id: string): WmState {
  return mapWin(s, id, (w) => ({ ...w, minimized: true }));
}

export function restore(s: WmState, id: string): WmState {
  return mapWin(s, id, (w) => ({ ...w, minimized: false }));
}

export function close(s: WmState, id: string): WmState {
  return { ...s, windows: s.windows.filter((w) => w.id !== id) };
}

export function toggleMaximize(s: WmState, id: string): WmState {
  return mapWin(s, id, (w) =>
    w.maximized
      ? { ...w, maximized: false, rect: w.restoreRect ?? w.rect, restoreRect: null }
      : { ...w, maximized: true, restoreRect: w.rect, rect: { x: 0, y: 0, w: s.area.w, h: s.area.h } },
  );
}

export function move(s: WmState, id: string, x: number, y: number): WmState {
  return mapWin(s, id, (w) => (w.maximized ? w : { ...w, rect: clampRect({ ...w.rect, x, y }, s.area) }));
}

export function resize(s: WmState, id: string, rect: Rect): WmState {
  return mapWin(s, id, (w) => (w.maximized ? w : { ...w, rect: clampRect(rect, s.area) }));
}

/** Snap a dragged window to the left/right half or maximize when released at an edge. */
export function snapTarget(area: { w: number; h: number }, px: number, py: number): "left" | "right" | "max" | null {
  if (py <= SNAP_EDGE) return "max";
  if (px <= SNAP_EDGE) return "left";
  if (px >= area.w - SNAP_EDGE) return "right";
  return null;
}

export function snap(s: WmState, id: string, to: "left" | "right" | "max"): WmState {
  if (to === "max") return mapWin(s, id, (w) => (w.maximized ? w : { ...w, maximized: true, restoreRect: w.rect, rect: { x: 0, y: 0, w: s.area.w, h: s.area.h } }));
  const half = Math.floor(s.area.w / 2);
  return mapWin(s, id, (w) => ({
    ...w,
    maximized: false,
    restoreRect: w.restoreRect ?? w.rect,
    rect: { x: to === "left" ? 0 : s.area.w - half, y: 0, w: half, h: s.area.h },
  }));
}

export function setArea(s: WmState, area: { w: number; h: number }): WmState {
  return {
    ...s,
    area,
    windows: s.windows.map((w) => (w.maximized ? { ...w, rect: { x: 0, y: 0, ...area } } : { ...w, rect: clampRect(w.rect, area) })),
  };
}

/** Id of the topmost non-minimized window, or null. */
export function activeId(s: WmState): string | null {
  const vis = s.windows.filter((w) => !w.minimized);
  if (!vis.length) return null;
  return vis.reduce((a, b) => (b.z > a.z ? b : a)).id;
}

/** Window to cycle to with Alt+Tab-style navigation (next by creation order). */
export function nextInCycle(s: WmState, dir: 1 | -1 = 1): string | null {
  if (!s.windows.length) return null;
  const cur = activeId(s);
  const i = s.windows.findIndex((w) => w.id === cur);
  return s.windows[(i + dir + s.windows.length) % s.windows.length]!.id;
}
