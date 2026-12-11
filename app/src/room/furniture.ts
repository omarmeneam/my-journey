import type { LabLook } from "../engine/world";
import { GRID } from "./layout";
import { C as BASE } from "./palette";
import { canvas, faceX, faceY, poly, prism, projector, rect, type Ctx, type Pt3 } from "./paint";
import { toScreen } from "./iso";

/** What the owner wears and has bought (derived from the shop; empty = the starter look). */
export interface Look { accent?: string; rug?: string; wrist?: string; hand?: string; desk?: string }
type Pal = { -readonly [K in keyof typeof BASE]: string };
const ACCENTS: Record<string, [string, string]> = { "neon-amber": ["#ffb347", "#ff6b3d"], "neon-green": ["#7dff9b", "#c8ff4f"], "neon-violet": ["#9b7bff", "#4f8bff"] };
const RUGS: Record<string, [string, string, string]> = { "rug-teal": ["#1f6b6b", "#2f8f8a", "#154c4f"], "rug-forest": ["#2d5a34", "#3f7a49", "#1f3f25"] };
/** The palette in force while a builder runs (builders are synchronous). */
let C: Pal = BASE;
export function withLook<T>(look: Look, build: () => T): T {
  const p: Pal = { ...BASE };
  const a = look.accent ? ACCENTS[look.accent] : undefined;
  if (a) { p.neonCyan = a[0]; p.neonMagenta = a[1]; }
  const r = look.rug ? RUGS[look.rug] : undefined;
  if (r) { p.rug = r[0]; p.rugEdge = r[1]; p.rugInner = r[2]; }
  C = p;
  try { return build(); } finally { C = BASE; }
}

export interface ObjDef {
  key: string;
  canvas: HTMLCanvasElement;
  /** Scene position of the sprite anchor and its origin (0..1). */
  x: number; y: number; originX: number; originY: number;
  depth: number;
}

export const WALL_H = 64;
const N = GRID;

function make(key: string, x0: number, y0: number, x1: number, y1: number, maxZ: number, depth: number, draw: (g: Ctx, P: Pt3) => void): ObjDef {
  const pr = projector(x0, y0, x1, y1, maxZ);
  const { c, g } = canvas(pr.w, pr.h);
  draw(g, pr.P);
  const s = toScreen(x0, y0);
  return { key, canvas: c, x: s.x, y: s.y, originX: pr.ox / pr.w, originY: pr.oy / pr.h, depth };
}

/** Floor, walls, wall decorations. A hole is cut for the window so a dynamic sky can show through. */
export function buildShell(): { def: ObjDef; window: { x0: number; x1: number; z0: number; z1: number } } {
  const win = { x0: 0.7, x1: 2.5, z0: 24, z1: 54 };
  const def = make("shell", 0, 0, N, N, WALL_H, -1000, (g, P) => {
    // floor planks
    for (let x = 0; x < N; x++) {
      for (let y = 0; y < N; y++) {
        poly(g, [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)], (x + y) % 2 ? C.floorA : C.floorB);
        g.globalAlpha = 0.35;
        for (const f of [0.34, 0.67]) poly(g, [P(x, y + f), P(x + 1, y + f), P(x + 1, y + f + 0.04), P(x, y + f + 0.04)], C.floorGap);
        g.globalAlpha = 1;
      }
    }
    // rug
    poly(g, [P(2.2, 2.2), P(5.8, 2.2), P(5.8, 5.8), P(2.2, 5.8)], C.rugEdge);
    poly(g, [P(2.4, 2.4), P(5.6, 2.4), P(5.6, 5.6), P(2.4, 5.6)], C.rug);
    poly(g, [P(2.9, 2.9), P(5.1, 2.9), P(5.1, 5.1), P(2.9, 5.1)], C.rugInner);
    // right wall (plane y = 0)
    faceY(g, P, 0, 0, N, 0, WALL_H, C.wallTop);
    for (let x = 0; x < N; x++) faceY(g, P, 0, x + 0.45, x + 0.55, 20, WALL_H - 6, C.wallStripe);
    faceY(g, P, 0, 0, N, 0, 20, C.wainscot);
    for (let x = 0; x < N; x++) faceY(g, P, 0, x + 0.08, x + 0.92, 4, 17, C.wainscotHi);
    faceY(g, P, 0, 0, N, 20, 22, C.trim);
    faceY(g, P, 0, 0, N, 0, 3, C.trim);
    faceY(g, P, 0, 0, N, WALL_H - 5, WALL_H - 3, C.neonCyan);
    faceY(g, P, 0, 0, N, WALL_H - 3, WALL_H, C.trim);
    // left wall (plane x = 0)
    faceX(g, P, 0, 0, N, 0, WALL_H, C.wallTopHi);
    for (let y = 0; y < N; y++) faceX(g, P, 0, y + 0.45, y + 0.55, 20, WALL_H - 6, C.wallStripe);
    faceX(g, P, 0, 0, N, 0, 20, C.wainscotHi);
    for (let y = 0; y < N; y++) faceX(g, P, 0, y + 0.08, y + 0.92, 4, 17, C.wainscot);
    faceX(g, P, 0, 0, N, 20, 22, C.trim);
    faceX(g, P, 0, 0, N, 0, 3, C.trim);
    faceX(g, P, 0, 0, N, WALL_H - 5, WALL_H - 3, C.neonMagenta);
    faceX(g, P, 0, 0, N, WALL_H - 3, WALL_H, C.trim);

    // window hole + frame
    g.save();
    g.globalCompositeOperation = "destination-out";
    faceY(g, P, 0, win.x0, win.x1, win.z0, win.z1, "#000");
    g.restore();
    const f = 0.08;
    faceY(g, P, 0, win.x0 - f, win.x1 + f, win.z1, win.z1 + 2, C.frame);
    faceY(g, P, 0, win.x0 - f, win.x1 + f, win.z0 - 3, win.z0, C.frame);
    faceY(g, P, 0, win.x0 - f, win.x0, win.z0, win.z1, C.frame);
    faceY(g, P, 0, win.x1, win.x1 + f, win.z0, win.z1, C.frame);
    const mid = (win.x0 + win.x1) / 2;
    faceY(g, P, 0, mid - 0.03, mid + 0.03, win.z0, win.z1, C.frame);
    faceY(g, P, 0, win.x0, win.x1, (win.z0 + win.z1) / 2 - 1, (win.z0 + win.z1) / 2 + 1, C.frame);

    // whiteboard (roadmap): blank until the roadmap exists
    faceY(g, P, 0, 2.9, 5.0, 25, 52, C.metalDark);
    faceY(g, P, 0, 2.97, 4.93, 27, 50, C.paper);
    faceY(g, P, 0, 2.97, 4.93, 47, 50, C.neonMagenta);
    faceY(g, P, 0, 3.1, 4.8, 24, 26, C.metal);

    // clock face
    const cx = 8.75, cz = 42, r = 8;
    const ring: Array<[number, number]> = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      ring.push(P(cx + (r * Math.cos(a)) / 17.9, 0, cz + r * Math.sin(a)));
    }
    poly(g, ring, C.frame);
    const inner: Array<[number, number]> = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      inner.push(P(cx + ((r - 1.6) * Math.cos(a)) / 17.9, 0, cz + (r - 1.6) * Math.sin(a)));
    }
    poly(g, inner, C.paper);

    // trophy shelf (empty: nothing earned yet)
    faceX(g, P, 0, 5.3, 7.2, 28, 48, C.frame);
    faceX(g, P, 0, 5.37, 7.13, 30, 46, "#241a14");
    faceX(g, P, 0, 5.37, 7.13, 37, 39, C.deskSide);
    faceX(g, P, 0, 5.3, 7.2, 46, 48, C.neonCyan);

    // door
    faceX(g, P, 0, 7.55, 9.15, 0, 50, C.frame);
    faceX(g, P, 0, 7.65, 9.05, 0, 47, "#5a3a28");
    faceX(g, P, 0, 7.75, 8.25, 22, 43, "#6a4632");
    faceX(g, P, 0, 8.45, 8.95, 22, 43, "#6a4632");
    faceX(g, P, 0, 7.75, 8.25, 4, 19, "#6a4632");
    faceX(g, P, 0, 8.45, 8.95, 4, 19, "#6a4632");
    faceX(g, P, 0, 8.88, 8.95, 22, 25, C.lamp);
    faceX(g, P, 0, 7.65, 9.05, 0, 1.5, C.lamp);
  });
  return { def, window: win };
}

function desk(): ObjDef {
  return make("desk", 5, 0, 8, 1.6, 40, 7.4, (g, P) => {
    const wood = { top: C.deskTop, left: C.deskSide, right: C.deskDark };
    prism(g, P, 7.05, 0.1, 7.95, 1.5, 0, 14, wood); // drawer unit
    prism(g, P, 5.05, 1.3, 5.25, 1.5, 0, 14, wood); // front-left leg
    prism(g, P, 5.05, 0.05, 5.25, 0.25, 0, 14, wood);
    prism(g, P, 5, 0, 8, 1.6, 14, 18, wood); // top slab
    for (const y of [0.5, 0.8, 1.1]) faceX(g, P, 7.95, y - 0.1, y + 0.1, 3, 11, C.deskTop); // drawer handles hint
    // monitors
    for (const [x0, x1] of [[5.45, 6.6], [6.7, 7.85]] as const) {
      prism(g, P, (x0 + x1) / 2 - 0.12, 0.3, (x0 + x1) / 2 + 0.12, 0.5, 18, 21, { top: C.metal, left: C.metalDark, right: C.metalDark });
      prism(g, P, x0, 0.32, x1, 0.5, 21, 36, { top: C.metal, left: C.metalDark, right: C.metalDark });
      faceY(g, P, 0.5, x0 + 0.05, x1 - 0.05, 22.5, 34.5, C.screen);
      const lines = [0.8, 0.55, 0.9, 0.4, 0.7];
      lines.forEach((len, i) => faceY(g, P, 0.5, x0 + 0.12, x0 + 0.12 + (x1 - x0 - 0.3) * len, 24 + i * 2.2, 25 + i * 2.2, i % 2 ? C.screenLine : C.screenGlow));
    }
    prism(g, P, 5.85, 0.9, 7.2, 1.25, 18, 19, { top: "#2a2f40", left: "#1c2030", right: "#1c2030" }); // keyboard
    prism(g, P, 7.45, 0.95, 7.62, 1.1, 18, 19, { top: "#2a2f40", left: "#1c2030", right: "#1c2030" }); // mouse
    // lamp
    prism(g, P, 5.12, 0.15, 5.32, 0.35, 18, 19, { top: C.metal, left: C.metalDark, right: C.metalDark });
    prism(g, P, 5.19, 0.22, 5.25, 0.28, 19, 31, { top: C.metal, left: C.metalDark, right: C.metalDark });
    prism(g, P, 5.1, 0.12, 5.34, 0.38, 31, 34, { top: C.lamp, left: C.lampDeep, right: C.lampDeep });
    // mug
    prism(g, P, 7.7, 1.15, 7.88, 1.33, 18, 21, { top: C.paper, left: C.paperDark, right: C.paperDark });
  });
}

function chairBase(): ObjDef {
  return make("chairBase", 6, 2, 7, 3, 12, 8.4, (g, P) => {
    const m = { top: C.metal, left: C.metalDark, right: C.metalDark };
    prism(g, P, 6.1, 2.35, 6.9, 2.65, 0, 1.5, m);
    prism(g, P, 6.35, 2.1, 6.65, 2.9, 0, 1.5, m);
    prism(g, P, 6.42, 2.42, 6.58, 2.58, 1.5, 8, m);
    prism(g, P, 6.15, 2.15, 6.85, 2.85, 8, 10.5, { top: C.metalHi, left: C.metalDark, right: "#2d3242" });
  });
}
function chairBack(): ObjDef {
  return make("chairBack", 6, 2, 7, 3, 24, 9.3, (g, P) => {
    prism(g, P, 6.15, 2.8, 6.85, 2.92, 10.5, 23, { top: C.metalHi, left: C.metalDark, right: "#2d3242" });
    faceY(g, P, 2.92, 6.2, 6.8, 22, 23, C.neonCyan);
  });
}

function bookshelf(): ObjDef {
  return make("bookshelf", 0, 2, 1, 5, 48, 4.0, (g, P) => {
    const wood = { top: C.deskTop, left: C.deskSide, right: C.deskDark };
    prism(g, P, 0, 2, 1, 5, 0, 46, wood);
    faceX(g, P, 1, 2.12, 4.88, 4, 44, "#241a14");
    for (const z of [4, 15, 26, 37]) faceX(g, P, 1, 2.05, 4.95, z, z + 2, C.deskTop);
    faceX(g, P, 1, 2.05, 4.95, 44, 46, C.neonMagenta);
    for (const y of [2.5, 3.5, 4.5]) faceX(g, P, 1, y - 0.02, y + 0.02, 6, 14, "#2e2018"); // shelf dividers in shadow
  });
}

function table(): ObjDef {
  return make("table", 3, 3, 5, 5, 16, 7.8, (g, P) => {
    const wood = { top: C.deskTop, left: C.deskSide, right: C.deskDark };
    for (const [x, y] of [[3.25, 3.25], [4.55, 3.25], [3.25, 4.55], [4.55, 4.55]] as const) prism(g, P, x, y, x + 0.2, y + 0.2, 0, 8, wood);
    prism(g, P, 3.15, 3.15, 4.85, 4.85, 8, 10, wood);
    prism(g, P, 3.4, 3.5, 3.9, 4.0, 10, 12, { top: C.bookRed, left: "#8a332d", right: "#6c2824" });
    prism(g, P, 3.45, 3.55, 3.95, 4.05, 12, 14, { top: C.bookBlue, left: "#2c5088", right: "#223e6a" });
    prism(g, P, 4.3, 4.2, 4.5, 4.4, 10, 13, { top: C.paper, left: C.paperDark, right: C.paperDark });
  });
}

function perch(): ObjDef {
  return make("perch", 8, 6, 9, 8, 30, 8.9, (g, P) => {
    const wood = { top: C.deskTop, left: C.deskSide, right: C.deskDark };
    prism(g, P, 8.15, 6.2, 8.85, 7.8, 0, 3, { top: C.metal, left: C.metalDark, right: "#2d3242" });
    prism(g, P, 8.42, 6.92, 8.58, 7.08, 3, 22, wood);
    prism(g, P, 8.1, 6.85, 8.9, 7.15, 22, 24, wood);
  });
}

function plant(): ObjDef {
  return make("plant", 0, 9, 1.5, 10, 46, 9.6, (g, P) => {
    prism(g, P, 0.25, 9.1, 0.95, 9.8, 0, 10, { top: C.potDark, left: C.pot, right: C.potDark });
    const [cx, cy] = P(0.6, 9.45, 10);
    const leaves: Array<[number, number, number, number, string]> = [
      [-3, -6, 6, 10, C.leaf], [-10, -12, 6, 8, C.leafDark], [4, -14, 7, 9, C.leafHi], [-6, -22, 6, 10, C.leaf],
      [2, -26, 6, 9, C.leafDark], [-12, -26, 5, 7, C.leafHi], [8, -22, 5, 8, C.leaf], [-2, -34, 5, 8, C.leafHi], [-8, -4, 5, 6, C.leafDark],
    ];
    for (const [dx, dy, w, h, col] of leaves) rect(g, cx + dx, cy + dy, w, h, col);
  });
}

export function buildObjects(): ObjDef[] {
  return [desk(), chairBase(), chairBack(), bookshelf(), table(), perch(), plant()];
}


/** Where trophies stand on the wall shelf: [y along the wall, z (shelf height), colour 0 gold / 1 silver / 2 bronze]. One per unlocked achievement, up to eight. */
const TROPHY_SLOTS: Array<[number, number, number]> = [[5.45, 39, 0], [5.85, 39, 1], [6.25, 39, 2], [6.65, 39, 0], [5.45, 30, 1], [5.85, 30, 2], [6.25, 30, 0], [6.65, 30, 1]];

/** Room upgrades that are *derived* from progress (never stored): tier 2 adds a poster, a neon sign, desk accessories and a floor lamp;
 *  each completed book puts one more book on the shelf. All of it sits on wall planes or inside cells that are already blocked. */
export function buildDecor(tier: number, books: number, look: Look = {}, trophies = 0): ObjDef[] {
  const out: ObjDef[] = [];
  if (trophies > 0) {
    const n = Math.min(trophies, TROPHY_SLOTS.length);
    out.push(make(`trophies_${n}`, 0, 5.3, 1, 7.2, 50, 4.2, (g, P) => {
      for (let i = 0; i < n; i++) {
        const [y, z, kind] = TROPHY_SLOTS[i]!;
        const gold = kind === 0 ? { top: "#ffe27a", left: "#e0b92f", right: "#b8921f" } : kind === 1 ? { top: "#d7dbe6", left: "#aab1c4", right: "#7e869c" } : { top: "#e0a070", left: "#b9744a", right: "#8f5632" };
        prism(g, P, 0.04, y, 0.3, y + 0.28, z, z + 1.5, { top: C.metal, left: C.metalDark, right: C.metalDark }); // base
        prism(g, P, 0.12, y + 0.1, 0.22, y + 0.18, z + 1.5, z + 4.5, gold); // stem
        prism(g, P, 0.05, y - 0.02, 0.29, y + 0.3, z + 4.5, z + 8.5, gold); // cup
      }
    }));
  }
  if (look.desk === "desk-duck") {
    out.push(make("look_duck", 7.3, 1.28, 7.58, 1.5, 28, 7.6, (g, P) => {
      prism(g, P, 7.32, 1.3, 7.56, 1.48, 18, 22, { top: "#ffd84a", left: "#e0b92f", right: "#c9a323" });
      prism(g, P, 7.4, 1.33, 7.56, 1.46, 22, 26, { top: "#ffe36d", left: "#e0b92f", right: "#c9a323" });
      prism(g, P, 7.5, 1.38, 7.58, 1.42, 23, 24.5, { top: C.pot, left: C.pot, right: C.potDark });
    }));
  }
  if (look.desk === "desk-console") {
    out.push(make("look_console", 5.05, 0.55, 5.45, 0.98, 26, 7.6, (g, P) => {
      prism(g, P, 5.08, 0.58, 5.42, 0.95, 18, 21, { top: "#c9c1ac", left: "#a39c88", right: "#8a8472" });
      prism(g, P, 5.12, 0.62, 5.3, 0.9, 21, 22, { top: "#4a4f5e", left: "#4a4f5e", right: "#3a3f4e" });
      faceX(g, P, 5.42, 0.65, 0.72, 19, 20, C.neonMagenta);
      faceX(g, P, 5.42, 0.8, 0.87, 19, 20, C.neonCyan);
    }));
  }
  if (tier >= 2) {
    out.push(make("t2_poster", 0, 0, 1, 2, 56, -500, (g, P) => {
      faceX(g, P, 0, 0.45, 1.85, 22, 54, C.frame);
      faceX(g, P, 0, 0.52, 1.78, 24, 52, "#1b1630");
      faceX(g, P, 0, 0.62, 1.68, 40, 50, C.neonMagenta);
      for (const [y0, y1, z] of [[0.65, 1.5, 34], [0.65, 1.2, 30], [0.65, 1.6, 26]] as const) faceX(g, P, 0, y0, y1, z, z + 2, C.neonCyan);
      faceX(g, P, 0, 0.62, 0.7, 36, 38, C.lamp);
    }));
    out.push(make("t2_sign", 5, 0, 8, 1, 62, -490, (g, P) => {
      faceY(g, P, 0, 5.35, 7.75, 42, 57, C.frame);
      faceY(g, P, 0, 5.42, 7.68, 44, 55, "#150f24");
      faceY(g, P, 0, 5.55, 5.7, 46, 53, C.neonCyan); // "{"
      faceY(g, P, 0, 5.55, 5.8, 52, 53, C.neonCyan);
      faceY(g, P, 0, 5.55, 5.8, 46, 47, C.neonCyan);
      faceY(g, P, 0, 7.4, 7.55, 46, 53, C.neonCyan); // "}"
      faceY(g, P, 0, 7.3, 7.55, 52, 53, C.neonCyan);
      faceY(g, P, 0, 7.3, 7.55, 46, 47, C.neonCyan);
      faceY(g, P, 0, 6.05, 6.95, 49, 50.5, C.neonMagenta);
    }));
    out.push(make("t2_desk", 5, 0, 8, 1.6, 30, 7.5, (g, P) => {
      prism(g, P, 5.3, 1.1, 5.7, 1.4, 18, 20, { top: C.bookBlue, left: "#2c5088", right: "#223e6a" });
      prism(g, P, 5.32, 1.12, 5.72, 1.4, 20, 22, { top: C.bookRed, left: "#8a332d", right: "#6c2824" });
      prism(g, P, 7.4, 0.55, 7.6, 0.75, 18, 21, { top: C.pot, left: C.pot, right: C.potDark });
      prism(g, P, 7.44, 0.59, 7.56, 0.71, 21, 25, { top: C.leafHi, left: C.leaf, right: C.leafDark });
    }));
    out.push(make("t2_floorlamp", 1.5, 9, 2, 10, 54, 9.7, (g, P) => {
      const m = { top: C.metal, left: C.metalDark, right: C.metalDark };
      prism(g, P, 1.55, 9.45, 1.85, 9.75, 0, 2, m);
      prism(g, P, 1.67, 9.57, 1.73, 9.63, 2, 46, m);
      prism(g, P, 1.52, 9.42, 1.88, 9.78, 46, 52, { top: C.lamp, left: C.lampDeep, right: C.lampDeep });
    }));
  }
  if (books > 0) {
    out.push(make(`shelf_books_${Math.min(books, 12)}`, 0, 2, 1, 5, 48, 4.1, (g, P) => {
      const cols = [C.bookRed, C.bookBlue, C.bookGreen, C.bookYellow];
      const n = Math.min(books, 12);
      for (let i = 0; i < n; i++) {
        const row = Math.floor(i / 4), slot = i % 4;
        const z = [6, 17, 28][row] ?? 6;
        const y0 = 2.2 + slot * 0.65;
        const col = cols[i % cols.length]!;
        prism(g, P, 0.15, y0, 0.85, y0 + 0.5, z, z + 8 + (i % 3), { top: col, left: col, right: "#1a1420" });
      }
    }));
  }
  return out;
}

/** Mentor: a small cyber-owl that sits on the perch. */
export function owlCanvas(blink: boolean): HTMLCanvasElement {
  const { c, g } = canvas(16, 18);
  rect(g, 4, 2, 8, 12, C.owl);
  rect(g, 3, 5, 10, 8, C.owl);
  rect(g, 4, 1, 2, 3, C.owlDark);
  rect(g, 10, 1, 2, 3, C.owlDark);
  rect(g, 5, 9, 6, 5, C.owlLight);
  rect(g, 2, 7, 2, 6, C.owlDark);
  rect(g, 12, 7, 2, 6, C.owlDark);
  rect(g, 4, 4, 3, 3, C.paper);
  rect(g, 9, 4, 3, 3, C.paper);
  if (blink) {
    rect(g, 4, 5, 3, 1, C.ink);
    rect(g, 9, 5, 3, 1, C.ink);
  } else {
    rect(g, 5, 5, 2, 2, C.owlEye);
    rect(g, 10, 5, 2, 2, C.owlEye);
    rect(g, 5, 5, 1, 1, C.ink);
    rect(g, 10, 5, 1, 1, C.ink);
  }
  rect(g, 7, 7, 2, 2, C.lamp);
  rect(g, 7, 11, 2, 1, C.owlEye); // chest light
  rect(g, 5, 14, 2, 2, C.lampDeep);
  rect(g, 9, 14, 2, 2, C.lampDeep);
  return c;
}

export function glowCanvas(rgb: [number, number, number]): HTMLCanvasElement {
  const { c, g } = canvas(64, 64);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.9)`);
  grad.addColorStop(0.4, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.35)`);
  grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------
// The Homelab: a second location (a concrete-and-steel workshop) that opens with a real achievement. It reuses the study's
// desk, chair and plant so the PC and the walking layout work the same way; everything else is its own.
// What it shows follows `LabLook`, which is derived from skill evidence (see engine/world.ts).
// ---------------------------------------------------------------------------------------------------------------------
const L = {
  floorA: "#3d4350", floorB: "#373c49", floorGap: "#262a34", floorHi: "#505869",
  wall: "#2b3445", wallHi: "#344058", wallStripe: "#252d3c", panel: "#1f2634", duct: "#161b26", ductHi: "#2c3447",
  bodyDark: "#12151d", slot: "#1a1f2c", slotEdge: "#2b3142", ledOn: "#7dff9b", ledAlt: "#35e0ff", ledOff: "#3a3f4e",
  mat: "#2f6b4a", bench: "#5b6478", benchTop: "#8791a8", peg: "#222a3a",
  hazard: "#e3b23c", red: "#ff5a5a", doorSteel: "#4a5368", doorDark: "#38405a",
};

export function buildLabShell(): ObjDef {
  return make("shell", 0, 0, N, N, WALL_H, -1000, (g, P) => {
    for (let x = 0; x < N; x++) {
      for (let y = 0; y < N; y++) {
        poly(g, [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)], (x + y) % 2 ? L.floorA : L.floorB);
        poly(g, [P(x, y), P(x + 1, y), P(x + 1, y + 0.04), P(x, y + 0.04)], L.floorGap);
        poly(g, [P(x, y), P(x + 0.04, y), P(x + 0.04, y + 1), P(x, y + 1)], L.floorGap);
      }
    }
    // a hazard stripe in front of the racks and a cable run to the desk
    poly(g, [P(1, 1.15), P(3, 1.15), P(3, 1.3), P(1, 1.3)], L.hazard);
    for (let i = 0; i < 8; i++) poly(g, [P(1 + i * 0.25, 1.15), P(1.12 + i * 0.25, 1.15), P(1.12 + i * 0.25, 1.3), P(1 + i * 0.25, 1.3)], L.bodyDark);
    poly(g, [P(3, 1.2), P(5.2, 1.2), P(5.2, 1.27), P(3, 1.27)], L.duct);
    // right wall (plane y = 0)
    faceY(g, P, 0, 0, N, 0, WALL_H, L.wall);
    for (let x = 0; x < N; x++) faceY(g, P, 0, x + 0.45, x + 0.55, 6, WALL_H - 6, L.wallStripe);
    faceY(g, P, 0, 0, N, 0, 20, L.panel);
    for (let x = 0; x < N; x++) faceY(g, P, 0, x + 0.06, x + 0.94, 3, 17, L.wallHi);
    faceY(g, P, 0, 0, N, 36, 40, L.duct);
    faceY(g, P, 0, 0, N, 40, 41, L.ductHi);
    faceY(g, P, 0, 0, N, WALL_H - 5, WALL_H - 3, C.neonCyan);
    faceY(g, P, 0, 0, N, WALL_H - 3, WALL_H, L.duct);
    // left wall (plane x = 0)
    faceX(g, P, 0, 0, N, 0, WALL_H, L.wallHi);
    for (let y = 0; y < N; y++) faceX(g, P, 0, y + 0.45, y + 0.55, 6, WALL_H - 6, L.wallStripe);
    faceX(g, P, 0, 0, N, 0, 20, L.panel);
    for (let y = 0; y < N; y++) faceX(g, P, 0, y + 0.06, y + 0.94, 3, 17, L.wall);
    faceX(g, P, 0, 0, N, 50, 54, L.duct);
    faceX(g, P, 0, 0, N, WALL_H - 5, WALL_H - 3, C.neonMagenta);
    faceX(g, P, 0, 0, N, WALL_H - 3, WALL_H, L.duct);
    // pegboard above the workbench
    faceX(g, P, 0, 2.05, 4.95, 24, 48, L.peg);
    for (const [y0, y1, z0, z1, col] of [[2.3, 2.5, 30, 44, L.benchTop], [2.9, 3.4, 36, 44, L.hazard], [3.7, 3.8, 28, 44, L.benchTop], [4.2, 4.6, 32, 40, L.red]] as const) faceX(g, P, 0, y0, y1, z0, z1, col);
    // steel door back to the study
    faceX(g, P, 0, 7.55, 9.15, 0, 50, L.duct);
    faceX(g, P, 0, 7.65, 9.05, 0, 47, L.doorSteel);
    faceX(g, P, 0, 7.75, 8.95, 4, 44, L.doorDark);
    faceX(g, P, 0, 7.85, 8.85, 26, 40, L.slotEdge);
    faceX(g, P, 0, 8.82, 8.95, 20, 23, C.lamp);
    faceX(g, P, 0, 7.65, 9.05, 0, 1.5, L.hazard);
  });
}

/** Two server racks. Empty trays until a networking skill has been started (no networking campaign exists yet). */
function labRacks(networking: boolean): ObjDef {
  return make("rack", 1, 0, 3, 1, 50, 4.2, (g, P) => {
    for (const [x0, x1] of [[1.05, 1.95], [2.05, 2.95]] as const) {
      prism(g, P, x0, 0.05, x1, 0.95, 0, 48, { top: L.ductHi, left: L.bodyDark, right: L.duct });
      faceY(g, P, 0.95, x0 + 0.06, x1 - 0.06, 4, 45, L.slot);
      for (let i = 0; i < 8; i++) {
        const z = 6 + i * 4.8;
        faceY(g, P, 0.95, x0 + 0.1, x1 - 0.1, z, z + 3.4, networking ? L.panel : L.bodyDark);
        faceY(g, P, 0.95, x0 + 0.1, x1 - 0.1, z + 3.4, z + 3.7, L.slotEdge);
        if (networking) {
          faceY(g, P, 0.95, x1 - 0.22, x1 - 0.16, z + 1.2, z + 2.2, (i + Math.round(x0)) % 3 ? L.ledOn : L.ledAlt);
          faceY(g, P, 0.95, x0 + 0.14, x0 + 0.5, z + 1.1, z + 2.3, L.slotEdge);
        }
      }
      if (!networking) faceY(g, P, 0.95, (x0 + x1) / 2 - 0.12, (x0 + x1) / 2 + 0.12, 24, 30, C.paper); // a blank tag on the empty rack
    }
  });
}

function labBench(): ObjDef {
  return make("bench", 0, 2, 1, 5, 30, 4.0, (g, P) => {
    const steel = { top: L.benchTop, left: L.bench, right: L.panel };
    for (const [x, y] of [[0.05, 2.1], [0.75, 2.1], [0.05, 4.7], [0.75, 4.7]] as const) prism(g, P, x, y, x + 0.18, y + 0.18, 0, 14, steel);
    prism(g, P, 0, 2, 1, 5, 14, 17, steel);
    prism(g, P, 0.15, 2.35, 0.85, 3.25, 17, 17.6, { top: L.mat, left: L.mat, right: L.mat }); // soldering mat
    prism(g, P, 0.3, 3.55, 0.6, 3.95, 17, 21, { top: L.hazard, left: "#b88b25", right: "#8f6a1a" }); // multimeter
    for (const y of [4.25, 4.55]) prism(g, P, 0.3, y, 0.7, y + 0.22, 17, 21, { top: L.slotEdge, left: L.slot, right: L.bodyDark }); // parts bins
  });
}

/** Locked until a security skill has been started (none exists yet). */
function labLocker(open: boolean): ObjDef {
  return make("locker", 8, 6, 9, 8, 50, 8.9, (g, P) => {
    prism(g, P, 8.12, 6.2, 8.88, 7.8, 0, 46, { top: L.benchTop, left: L.bench, right: L.doorDark });
    faceX(g, P, 8.88, 6.3, 7.7, 4, 42, L.doorSteel);
    for (let i = 0; i < 4; i++) faceX(g, P, 8.88, 6.5, 7.5, 30 + i * 2.5, 31.2 + i * 2.5, L.slotEdge);
    faceX(g, P, 8.88, 7.35, 7.55, 18, 21, open ? L.ledOn : L.red);
    if (!open) faceX(g, P, 8.88, 6.55, 6.85, 16, 22, L.hazard); // padlock
  });
}

/** Software workstation upgrades follow the best skill level: a tower under the desk, a wall dashboard, a neon sign. */
function labSoftware(level: 0 | 1 | 2 | 3): ObjDef[] {
  const out: ObjDef[] = [];
  if (level >= 1) {
    out.push(make("lab_tower", 5.4, 0.3, 6.2, 1.0, 14, 7.5, (g, P) => {
      prism(g, P, 5.5, 0.35, 6.1, 0.95, 0, 12, { top: L.benchTop, left: L.bench, right: L.panel });
      faceY(g, P, 0.95, 5.58, 6.0, 7, 10, L.bodyDark);
      faceY(g, P, 0.95, 5.62, 5.7, 3, 4.5, L.ledOn);
    }));
  }
  if (level >= 2) {
    out.push(make("lab_dash", 5, 0, 8, 1, 60, -500, (g, P) => {
      faceY(g, P, 0, 5.2, 7.8, 40, 58, L.duct);
      faceY(g, P, 0, 5.28, 7.72, 42, 56, "#0d2233");
      [3, 5, 2.2, 6, 4.2, 7].forEach((h, i) => faceY(g, P, 0, 5.4 + i * 0.35, 5.62 + i * 0.35, 43, 43 + h * 1.6, i % 2 ? C.neonCyan : L.ledOn));
    }));
  }
  if (level >= 3) {
    out.push(make("lab_sign", 3, 0, 5, 1, 64, -490, (g, P) => {
      faceY(g, P, 0, 3.3, 4.8, 42, 58, L.duct);
      faceY(g, P, 0, 3.36, 4.74, 44, 56, "#150f24");
      for (const [x0, x1] of [[3.5, 3.58], [4.5, 4.58]] as const) faceY(g, P, 0, x0, x1, 46, 54, C.neonMagenta);
      faceY(g, P, 0, 3.5, 3.72, 53, 54, C.neonMagenta);
      faceY(g, P, 0, 4.36, 4.58, 53, 54, C.neonMagenta);
      faceY(g, P, 0, 3.5, 3.72, 46, 47, C.neonMagenta);
      faceY(g, P, 0, 4.36, 4.58, 46, 47, C.neonMagenta);
    }));
  }
  return out;
}

export function buildLabObjects(lab: LabLook): ObjDef[] {
  return [desk(), chairBase(), chairBack(), plant(), labRacks(lab.networking), labBench(), labLocker(lab.security), ...labSoftware(lab.software)];
}
