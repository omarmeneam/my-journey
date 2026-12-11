import Phaser from "phaser";
import { AV_FRAMES, drawAvatar, type AvatarStyle, type Pose, type View } from "./avatar";
import { ambienceAt, localHour, type Ambience } from "./daynight";
import { buildDecor, buildLabObjects, buildLabShell, buildObjects, buildShell, glowCanvas, owlCanvas, withLook, WALL_H, type Look } from "./furniture";
import { toCell, toScreen } from "./iso";
import type { LabLook } from "../engine/world";
import { CHAIR_CELL, GRID, INTERACTABLES, SPAWN, isWalkable, type InteractableId, type LocationId } from "./layout";
import { findPath, type Cell } from "./pathfinding";
import { C } from "./palette";

export interface RoomCallbacks {
  /** Hover/focus changes. Coordinates are canvas pixels (CSS) for tooltip placement. */
  onHover(id: InteractableId | null, x: number, y: number): void;
  /** Non-PC interactions once the avatar arrived. */
  onInteract(id: InteractableId): void;
  /** PC sequence finished: open Journey OS. */
  onBoot(): void;
  /** The avatar walked through the door into another location. */
  onTravel(to: LocationId): void;
  onSound(kind: "step" | "type" | "boot"): void;
  /** Studio only: the object the avatar is standing at (an interaction prompt is shown above it), or null. CSS pixels. */
  onPrompt?(p: { id: InteractableId; x: number; y: number } | null): void;
}

/** tier: room upgrade tier (1 = starter, 2 = upgraded workstation). books: completed books shown on the shelf. */
/** world: what the Homelab shows (derived from skills). Whether its door opens is decided by the app from the achievements. */
/** activity: the current guided step (read / watch / practice), shown on the study's main monitor after a session. */
export interface RoomOptions { reducedMotion: boolean; rain: boolean; tier: number; books: number; trophies?: number; look?: Look; world?: { lab: LabLook }; activity?: string | null }

type DirKey = "SE" | "SW" | "NE" | "NW";
const DIR_VIEW: Record<DirKey, { view: View; mirror: boolean }> = {
  SE: { view: "front", mirror: false },
  SW: { view: "front", mirror: true },
  NE: { view: "back", mirror: false },
  NW: { view: "back", mirror: true },
};

interface Hit { id: InteractableId; x0: number; y0: number; x1: number; y1: number }

function box3(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number) {
  const pts = [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z) => toScreen(x, y, z))));
  return {
    x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)),
  };
}

// Priority order: small wall items first, big furniture last.
const STUDY_HITS: Hit[] = [
  { id: "clock", ...box3(8.1, 0, 9.4, 0.05, 34, 50) },
  { id: "whiteboard", ...box3(2.9, 0, 5.0, 0.05, 25, 52) },
  { id: "trophies", ...box3(0, 5.3, 0.05, 7.2, 28, 48) },
  { id: "door", ...box3(0, 7.55, 0.05, 9.15, 0, 50) },
  { id: "mentor", ...box3(8.1, 6.8, 8.9, 7.2, 0, 40) },
  { id: "bookshelf", ...box3(0, 2, 1, 5, 0, 46) },
  { id: "pc", ...box3(5, 0, 8, 1.6, 14, 36) },
];
const LAB_HITS: Hit[] = [
  { id: "door", ...box3(0, 7.55, 0.05, 9.15, 0, 50) },
  { id: "locker", ...box3(8.1, 6.2, 8.9, 7.8, 0, 46) },
  { id: "bench", ...box3(0, 2, 1, 5, 0, 30) },
  { id: "rack", ...box3(1, 0, 3, 0.95, 0, 48) },
  { id: "pc", ...box3(5, 0, 8, 1.6, 14, 36) },
];
const HITS_BY: Record<LocationId, Hit[]> = { study: STUDY_HITS, homelab: LAB_HITS };

const KEY_DIRS: Array<[string[], number, number]> = [
  [["UP", "W"], -1, -1],
  [["DOWN", "S"], 1, 1],
  [["LEFT", "A"], -1, 1],
  [["RIGHT", "D"], 1, -1],
];

export class RoomScene extends Phaser.Scene {
  private cb!: RoomCallbacks;
  private decor: Phaser.GameObjects.Image[] = [];
  private decorKey = "";
  private world: Phaser.GameObjects.Image[] = [];
  private worldKey = "";
  private location: LocationId = "study";
  private avatarLook = "";
  private opts: RoomOptions = { reducedMotion: false, rain: true, tier: 1, books: 0 };

  private avatar!: Phaser.GameObjects.Sprite;
  private px = SPAWN.x + 0.5;
  private py = SPAWN.y + 0.5;
  private dir: DirKey = "NE";
  private path: Cell[] = [];
  private pending: InteractableId | null = null;
  private seated = false;
  private typing = false;
  private busy = false; // PC sequence running
  private animT = 0;

  private tint!: Phaser.GameObjects.Rectangle;
  private sky!: Phaser.GameObjects.Graphics;
  private rain!: Phaser.GameObjects.Graphics;
  private hands!: Phaser.GameObjects.Graphics;
  private hilite!: Phaser.GameObjects.Graphics;
  private glowLamp!: Phaser.GameObjects.Image;
  private glowMon: Phaser.GameObjects.Image[] = [];
  private owl!: Phaser.GameObjects.Image;
  private owlTween?: Phaser.Tweens.Tween;
  private owlBaseY = 0;
  private inputEnabled = true;
  private windowQuad: { x0: number; x1: number; z0: number; z1: number } | null = { x0: 0.7, x1: 2.5, z0: 24, z1: 54 };
  private drops: Array<{ u: number; z: number; v: number }> = [];
  private amb: Ambience = ambienceAt(12);
  private hourOverride: number | null = null;
  private hovered: InteractableId | null = null;
  private focusIdx = -1;
  private keys: Record<string, Phaser.Input.Keyboard.Key> = {};
  private lastAmbience = 0;
  private bootTween?: Phaser.Tweens.Tween;

  constructor() { super("room"); }

  init(data: { cb: RoomCallbacks; opts: RoomOptions; hourOverride: number | null }) {
    this.cb = data.cb;
    this.opts = data.opts;
    this.hourOverride = data.hourOverride;
  }

  create() {
    this.cameras.main.setBackgroundColor("#0e0b16");
    const addTex = (key: string, c: HTMLCanvasElement) => { if (!this.textures.exists(key)) this.textures.addCanvas(key, c); };

    this.buildWorld();

    this.applyDecor();

    // sky behind the shell (the window is a hole in it), rain between sky and shell
    this.sky = this.add.graphics().setDepth(-2000);
    this.rain = this.add.graphics().setDepth(-1500);
    this.hands = this.add.graphics().setDepth(-900);
    for (let i = 0; i < 36; i++) this.drops.push({ u: Math.random(), z: Math.random(), v: 0.5 + Math.random() * 0.8 });

    // mentor owl
    addTex("owl_open", owlCanvas(false));
    addTex("owl_blink", owlCanvas(true));
    const op = toScreen(8.5, 7, 24);
    this.owlBaseY = op.y;
    this.owl = this.add.image(op.x, op.y, "owl_open").setOrigin(0.5, 1).setDepth(8.95);
    this.time.addEvent({ delay: 3200, loop: true, callback: () => {
      this.owl.setTexture("owl_blink");
      this.time.delayedCall(140, () => this.owl.setTexture("owl_open"));
    } });

    this.buildAvatarFrames();
    this.avatar = this.add.sprite(0, 0, `av_idle_${this.dir}_0`).setOrigin(0.5, 0.92);
    this.placeAvatar();

    // lighting
    addTex("glow_warm", glowCanvas([255, 190, 110]));
    addTex("glow_cyan", glowCanvas([80, 220, 255]));
    this.tint = this.add.rectangle(0, 0, 3000, 3000, 0x000000, 0).setDepth(100000);
    const lamp = toScreen(5.22, 0.25, 32);
    this.glowLamp = this.add.image(lamp.x, lamp.y, "glow_warm").setDepth(100001).setBlendMode("ADD").setScale(2.4);
    for (const x of [6.0, 7.3]) {
      const m = toScreen(x, 0.5, 28);
      this.glowMon.push(this.add.image(m.x, m.y, "glow_cyan").setDepth(100001).setBlendMode("ADD").setScale(1.6));
    }
    this.hilite = this.add.graphics().setDepth(100002);

    // input
    const kb = this.input.keyboard!;
    // No global capture: the browser keeps Tab, arrows, Enter and Space for the React UI (sliders, buttons, text fields).
    for (const name of ["UP", "DOWN", "LEFT", "RIGHT", "W", "A", "S", "D", "E", "Q", "ENTER", "SPACE"]) {
      this.keys[name] = kb.addKey(name, false, false);
    }
    this.input.on("pointermove", (p: Phaser.Input.Pointer) => this.onPointerMove(p));
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on("gameout", () => this.setHover(null, 0, 0));

    this.scale.on("resize", () => this.fit());
    this.fit();
    this.updateAmbience(true);
    this.applyMotionPrefs();
  }

  /** Floor, walls and furniture in the current look (neon colours and rug follow what the owner bought). */
  private buildWorld() {
    const look = this.opts.look ?? {};
    const lab = this.opts.world?.lab ?? { software: 0, networking: false, security: false };
    for (const img of this.world) img.destroy();
    this.world = [];
    const put = (key: string, canvas: HTMLCanvasElement, x: number, y: number, ox: number, oy: number, depth: number) => {
      if (this.textures.exists(key)) this.textures.remove(key);
      this.textures.addCanvas(key, canvas);
      this.world.push(this.add.image(x, y, key).setOrigin(ox, oy).setDepth(depth));
    };
    if (this.location === "homelab") {
      const shell = withLook(look, () => buildLabShell());
      this.windowQuad = null;
      put("shell", shell.canvas, shell.x, shell.y, shell.originX, shell.originY, shell.depth);
      for (const o of withLook(look, () => buildLabObjects(lab))) put(o.key, o.canvas, o.x, o.y, o.originX, o.originY, o.depth);
    } else {
      const shell = withLook(look, () => buildShell());
      this.windowQuad = shell.window;
      put("shell", shell.def.canvas, shell.def.x, shell.def.y, shell.def.originX, shell.def.originY, shell.def.depth);
      for (const o of withLook(look, () => buildObjects())) put(o.key, o.canvas, o.x, o.y, o.originX, o.originY, o.depth);
    }
    this.worldKey = this.currentWorldKey();
  }

  private currentWorldKey(): string {
    return JSON.stringify([this.location, this.opts.look ?? {}, this.location === "homelab" ? this.opts.world?.lab ?? null : null]);
  }

  /** Things that exist only in the study: the owl, the lamp glow, the window and the clock. */
  private applyLocationVisuals() {
    const study = this.location === "study";
    this.owl.setVisible(study);
    if (study) this.owlTween?.resume(); else this.owlTween?.pause();
    this.glowLamp.setVisible(study);
    this.hilite.clear();
    this.hovered = null;
    this.drawRain();
    this.updateAmbience(true);
  }

  private buildAvatarFrames() {
    const l = this.opts.look ?? {};
    const style: AvatarStyle = { bracelet: l.wrist === "bracelet", ring: l.hand === "ring" };
    for (const dk of Object.keys(DIR_VIEW) as DirKey[]) {
      for (const pose of Object.keys(AV_FRAMES) as Pose[]) {
        for (let f = 0; f < AV_FRAMES[pose]; f++) {
          const { view, mirror } = DIR_VIEW[dk];
          const key = `av_${pose}_${dk}_${f}`;
          if (this.textures.exists(key)) this.textures.remove(key);
          this.textures.addCanvas(key, drawAvatar(view, pose, f, mirror, style));
        }
      }
    }
    this.avatarLook = JSON.stringify(style);
  }

  // ---------- public API (called from React) ----------
  setOptions(o: RoomOptions) {
    const motionChanged = o.reducedMotion !== this.opts.reducedMotion;
    this.opts = o;
    if (this.currentWorldKey() !== this.worldKey) { this.buildWorld(); this.decorKey = ""; }
    const l = o.look ?? {};
    if (JSON.stringify({ bracelet: l.wrist === "bracelet", ring: l.hand === "ring" }) !== this.avatarLook) {
      this.buildAvatarFrames();
      // the old frames were destroyed with their textures: point the sprite at a live one until the next update
      this.avatar?.setTexture(`av_idle_${this.dir}_0`);
    }
    this.applyDecor();
    if (motionChanged) this.applyMotionPrefs();
    this.drawRain();
  }

  /** Tier and shelf decor follow the derived progress; rebuilt only when it changes. */
  private applyDecor() {
    const key = `${this.location}:${this.opts.tier}:${this.opts.books}:${this.opts.trophies ?? 0}:${JSON.stringify(this.opts.look ?? {})}`;
    if (key === this.decorKey) return;
    this.decorKey = key;
    for (const d of this.decor) d.destroy();
    this.decor = [];
    if (this.location !== "study") return; // the Homelab has its own upgrades (derived from skills), not the study's tier decor
    for (const o of withLook(this.opts.look ?? {}, () => buildDecor(this.opts.tier, this.opts.books, this.opts.look ?? {}, this.opts.trophies ?? 0))) {
      if (this.textures.exists(o.key)) this.textures.remove(o.key);
      this.textures.addCanvas(o.key, o.canvas);
      this.decor.push(this.add.image(o.x, o.y, o.key).setOrigin(o.originX, o.originY).setDepth(o.depth));
    }
  }

  /** Room keyboard input is off while the intro, a modal or Journey OS is open. */
  setInputEnabled(on: boolean) {
    this.inputEnabled = on;
    this.input.keyboard?.resetKeys();
  }
  setHourOverride(h: number | null) { this.hourOverride = h; this.updateAmbience(true); }

  /** Called when Journey OS closes: the avatar is still seated at the PC. */
  returnFromPc() {
    const cam = this.cameras.main;
    this.bootTween?.stop();
    this.bootTween = undefined;
    this.busy = false;
    this.typing = false;
    this.fit();
    cam.fadeIn(this.opts.reducedMotion ? 1 : 450, 14, 18, 28);
  }

  /** Read-only snapshot used by the end-to-end tests (exposed only in test builds). */
  debugState() {
    const cam = this.cameras.main;
    return {
      zoom: cam.zoom, px: this.px, py: this.py, seated: this.seated, busy: this.busy,
      pathLength: this.path.length, hovered: this.hovered, phase: this.amb.phase,
      tier: this.opts.tier, books: this.opts.books, look: this.opts.look ?? {}, location: this.location,
      objects: this.world.map((i) => i.texture.key),
      decor: this.decor.map((i) => i.texture.key),
      tex: { shell: this.texHash("shell"), avatar: this.texHash("av_idle_SE_0") },
      loopRunning: this.game.loop.running, tintAlpha: this.amb.tintAlpha, scrollX: cam.scrollX, scrollY: cam.scrollY,
    };
  }
  /** Cheap fingerprint of a built texture (tests compare it before and after a look change). */
  private texHash(key: string): string {
    if (!this.textures.exists(key)) return "none";
    const url = (this.textures.get(key).getSourceImage() as HTMLCanvasElement).toDataURL();
    let h = 5381;
    for (let i = 0; i < url.length; i++) h = ((h << 5) + h + url.charCodeAt(i)) | 0;
    return `${url.length}:${h >>> 0}`;
  }
  debugGoTo(id: InteractableId) { this.goTo(id); }

  // ---------- layout ----------
  private fit() {
    const cam = this.cameras.main;
    const w = this.scale.width, h = this.scale.height;
    const zoom = Math.max(1, Math.floor(Math.min(w / 360, h / 280)));
    cam.setZoom(zoom);
    cam.centerOn(0, 44);
    this.tint.setPosition(0, 40);
  }

  private applyMotionPrefs() {
    this.owlTween?.stop();
    this.owlTween = undefined;
    this.owl.y = this.owlBaseY;
    if (!this.opts.reducedMotion) {
      this.owlTween = this.tweens.add({ targets: this.owl, y: this.owlBaseY - 1, duration: 1400, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    }
  }

  // ---------- ambience ----------
  private updateAmbience(force = false) {
    const now = this.time.now;
    if (!force && now - this.lastAmbience < 1000) return;
    this.lastAmbience = now;
    const hour = this.hourOverride ?? localHour();
    const a = ambienceAt(hour);
    this.amb = a;
    this.tint.setFillStyle(a.tint, a.tintAlpha);
    this.glowLamp.setAlpha(0.1 + 0.55 * a.lampGlow);
    for (const g of this.glowMon) g.setAlpha(0.25 + 0.3 * a.lampGlow);
    this.drawSky();
    this.drawClockHands(hour);
  }

  private quad(g: Phaser.GameObjects.Graphics, x0: number, x1: number, z0: number, z1: number, color: number, alpha = 1) {
    const a = toScreen(x0, 0, z0), b = toScreen(x1, 0, z0), c = toScreen(x1, 0, z1), d = toScreen(x0, 0, z1);
    g.fillStyle(color, alpha);
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.lineTo(c.x, c.y);
    g.lineTo(d.x, d.y);
    g.closePath();
    g.fillPath();
  }

  private drawSky() {
    const g = this.sky;
    const w = this.windowQuad;
    g.clear();
    if (!w) return;
    const lerp = (a: number, b: number, t: number) => Phaser.Display.Color.Interpolate.ColorWithColor(
      Phaser.Display.Color.ValueToColor(a), Phaser.Display.Color.ValueToColor(b), 100, Math.round(t * 100));
    const toInt = (c: { r: number; g: number; b: number }) => (c.r << 16) | (c.g << 8) | c.b;
    const night = parseInt(C.glassNight.slice(1), 16), day = parseInt(C.glassDay.slice(1), 16), dawn = parseInt(C.glassDawn.slice(1), 16);
    const twilight = this.amb.daylight > 0 && this.amb.daylight < 0.85;
    const base = toInt(lerp(night, twilight ? dawn : day, Math.min(1, this.amb.daylight)));
    this.quad(g, w.x0, w.x1, w.z0, w.z1, base);
    // stars when dark
    const stars = 1 - this.amb.daylight;
    if (stars > 0.3) {
      for (const [u, z] of [[0.1, 0.8], [0.35, 0.9], [0.6, 0.75], [0.85, 0.88], [0.25, 0.65], [0.72, 0.95]] as const) {
        const x = w.x0 + u * (w.x1 - w.x0), zz = w.z0 + z * (w.z1 - w.z0);
        this.quad(g, x, x + 0.03, zz, zz + 1, 0xffffff, stars);
      }
    }
    // city skyline silhouette with lit windows
    const skyline: Array<[number, number, number]> = [[0, 0.16, 7], [0.16, 0.3, 12], [0.3, 0.42, 9], [0.42, 0.62, 15], [0.62, 0.74, 8], [0.74, 0.88, 13], [0.88, 1, 6]];
    for (const [u0, u1, h] of skyline) {
      const x0 = w.x0 + u0 * (w.x1 - w.x0), x1 = w.x0 + u1 * (w.x1 - w.x0);
      this.quad(g, x0, x1, w.z0, w.z0 + h, 0x0b0f1e);
      if (this.amb.daylight < 0.7) {
        for (let k = 0; k < 3; k++) {
          const wx = x0 + (0.25 + 0.3 * k) * (x1 - x0), wz = w.z0 + 2 + k * 3;
          if (wz + 1 < w.z0 + h) this.quad(g, wx, wx + 0.05, wz, wz + 1, k % 2 ? 0x35e0ff : 0xffcf7a, 0.9 * (1 - this.amb.daylight));
        }
      }
    }
  }

  private drawRain() {
    const g = this.rain;
    g.clear();
    const w = this.windowQuad;
    if (!this.opts.rain || !w) return;
    g.lineStyle(1, 0xa8c8ff, 0.55);
    for (const d of this.drops) {
      const x = w.x0 + d.u * (w.x1 - w.x0);
      const z = w.z0 + 3 + d.z * (w.z1 - w.z0 - 3);
      const a = toScreen(x, 0, z), b = toScreen(x - 0.03, 0, z - 3);
      g.lineBetween(a.x, a.y, b.x, b.y);
    }
  }

  private drawClockHands(hour: number) {
    const g = this.hands;
    g.clear();
    if (this.location !== "study") return;
    const cx = 8.75, cz = 42;
    const c = toScreen(cx, 0, cz);
    const hand = (len: number, angle: number, color: number) => {
      const e = toScreen(cx + (len * Math.sin(angle)) / 17.9, 0, cz + len * Math.cos(angle));
      g.lineStyle(1, color, 1);
      g.lineBetween(c.x, c.y, e.x, e.y);
    };
    hand(3.2, ((hour % 12) / 12) * Math.PI * 2, 0x12101a);
    hand(5, (hour % 1) * Math.PI * 2, 0x12101a);
  }

  // ---------- input ----------
  private hitAt(wx: number, wy: number): InteractableId | null {
    for (const h of HITS_BY[this.location]) if (wx >= h.x0 && wx <= h.x1 && wy >= h.y0 && wy <= h.y1) return h.id;
    return null;
  }

  private worldOf(p: Phaser.Input.Pointer) {
    const m = this.cameras.main.getWorldPoint(p.x, p.y);
    return { x: m.x, y: m.y };
  }

  private setHover(id: InteractableId | null, sx: number, sy: number) {
    if (id !== this.hovered) {
      this.hovered = id;
      this.input.setDefaultCursor(id ? "pointer" : "default");
      this.drawHilite();
    }
    this.cb.onHover(id, sx, sy);
  }

  private drawHilite() {
    this.hilite.clear();
    const id = this.hovered;
    if (!id) return;
    const h = HITS_BY[this.location].find((x) => x.id === id)!;
    this.hilite.lineStyle(1, 0x35e0ff, 0.9);
    this.hilite.strokeRect(Math.round(h.x0) - 1, Math.round(h.y0) - 1, Math.round(h.x1 - h.x0) + 2, Math.round(h.y1 - h.y0) + 2);
  }

  private onPointerMove(p: Phaser.Input.Pointer) {
    if (this.busy) return;
    const w = this.worldOf(p);
    this.setHover(this.hitAt(w.x, w.y), p.x, p.y);
  }

  private onPointerDown(p: Phaser.Input.Pointer) {
    if (this.busy) return;
    const w = this.worldOf(p);
    const id = this.hitAt(w.x, w.y);
    if (id) { this.goTo(id); return; }
    const c = toCell(w.x, w.y);
    const cx = Math.floor(c.x), cy = Math.floor(c.y);
    if (isWalkable(cx, cy, this.location)) { this.pending = null; this.walkTo({ x: cx, y: cy }); }
  }

  /** Start walking to an interactable; the action fires on arrival. */
  goTo(id: InteractableId) {
    if (this.busy || !HITS_BY[this.location].some((h) => h.id === id)) return;
    this.pending = id;
    const a = INTERACTABLES[id].approach;
    if (Math.floor(this.px) === a.x && Math.floor(this.py) === a.y && !this.seated) { this.arrive(); return; }
    this.walkTo(a);
  }

  private walkTo(target: Cell) {
    const from = { x: Math.floor(this.px), y: Math.floor(this.py) };
    if (this.seated) {
      this.seated = false;
      this.typing = false;
      this.px = CHAIR_CELL.x + 0.5;
      this.py = CHAIR_CELL.y + 1.0; // stand up toward the open floor
      from.x = CHAIR_CELL.x; from.y = CHAIR_CELL.y + 1;
    }
    this.path = findPath(GRID, GRID, (x, y) => isWalkable(x, y, this.location), from, target);
    const there = from.x === target.x && from.y === target.y;
    if (!this.path.length && !there) this.pending = null;
    if (!this.path.length && there) this.arrive(); // e.g. standing up from the chair lands on the approach cell
  }

  private arrive() {
    const id = this.pending;
    this.pending = null;
    if (!id) return;
    if (id === "pc") { this.startPcSequence(); return; }
    if (id === "door" && this.location === "homelab") { this.travel("study"); return; }
    this.dir = id === "bookshelf" || id === "bench" ? "NW" : id === "trophies" || id === "door" ? "NW" : id === "mentor" || id === "locker" ? "SE" : "NE";
    this.cb.onInteract(id);
  }

  /** Walk through the door: fade out, rebuild the room for the other location, appear at the door, fade in. */
  travel(to: LocationId) {
    if (this.busy || to === this.location) return;
    this.busy = true;
    this.setHover(null, 0, 0);
    const cam = this.cameras.main;
    const ms = this.opts.reducedMotion ? 1 : 260;
    // a lost fade event must never leave the room locked
    const watchdog = this.time.delayedCall(ms * 4 + 1500, () => { this.busy = false; });
    cam.once("camerafadeoutcomplete", () => {
      this.location = to;
      this.path = [];
      this.pending = null;
      this.seated = false;
      this.typing = false;
      this.buildWorld();
      this.decorKey = "";
      this.applyDecor();
      this.applyLocationVisuals();
      const door = INTERACTABLES.door.approach;
      this.px = door.x + 0.5;
      this.py = door.y + 0.5;
      this.dir = "SE";
      this.placeAvatar();
      this.cb.onTravel(to);
      cam.once("camerafadeincomplete", () => { watchdog.remove(false); this.busy = false; });
      cam.fadeIn(ms, 14, 11, 22);
    });
    cam.fadeOut(ms, 14, 11, 22);
  }

  // ---------- PC sequence ----------
  private startPcSequence() {
    this.busy = true;
    this.setHover(null, 0, 0);
    // step onto the chair, sit, type, boot
    const to = { x: CHAIR_CELL.x + 0.5, y: CHAIR_CELL.y + 0.5 };
    this.tweens.add({
      targets: this, px: to.x, py: to.y, duration: this.opts.reducedMotion ? 1 : 350, ease: "Sine.easeInOut",
      onStart: () => { this.dir = "NE"; },
      onComplete: () => {
        this.seated = true;
        this.typing = true;
        this.cb.onSound("type");
        const cam = this.cameras.main;
        const target = toScreen(6.7, 0.5, 28);
        const z0 = cam.zoom;
        const delay = this.opts.reducedMotion ? 150 : 1100;
        this.time.delayedCall(delay, () => {
          this.cb.onSound("boot");
          if (this.opts.reducedMotion) {
            cam.fadeOut(150, 14, 18, 28);
          } else {
            const t = { v: 0 };
            this.bootTween = this.tweens.add({
              targets: t, v: 1, duration: 900, ease: "Sine.easeInOut",
              onUpdate: () => {
                cam.setZoom(z0 + (z0 * 2.4 - z0) * t.v);
                cam.centerOn(0 + (target.x - 0) * t.v, 44 + (target.y - 44) * t.v);
              },
            });
            cam.fadeOut(700, 14, 18, 28);
          }
          cam.once("camerafadeoutcomplete", () => this.cb.onBoot());
        });
      },
    });
  }

  // ---------- frame loop ----------
  private focusables(): InteractableId[] { return HITS_BY[this.location].map((h) => h.id).reverse(); }

  private keyboard(dt: number) {
    if (!this.inputEnabled) return;
    const K = Phaser.Input.Keyboard;
    const active = document.activeElement as HTMLElement | null;
    const inField = !!active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName);
    const onControl = !!active && active !== document.body && active.tagName !== "CANVAS";
    if (inField) return;
    if (K.JustDown(this.keys.Q!)) {
      const list = this.focusables();
      this.focusIdx = (this.focusIdx + 1) % list.length;
      const id = list[this.focusIdx]!;
      const h = HITS_BY[this.location].find((x) => x.id === id)!;
      const cam = this.cameras.main;
      const sx = (((h.x0 + h.x1) / 2) - cam.worldView.x) * cam.zoom;
      const sy = (h.y0 - cam.worldView.y) * cam.zoom;
      this.setHover(id, sx, sy);
    }
    // Enter and Space belong to a focused button; E always interacts.
    const confirm = K.JustDown(this.keys.E!) || (!onControl && (K.JustDown(this.keys.ENTER!) || K.JustDown(this.keys.SPACE!)));
    if (confirm && this.hovered) this.goTo(this.hovered);
    if (this.path.length || this.busy) return;
    let dx = 0, dy = 0;
    for (const [names, ddx, ddy] of KEY_DIRS) if (names.some((n) => this.keys[n]?.isDown)) { dx += ddx; dy += ddy; }
    if (dx === 0 && dy === 0) return;
    dx = Math.sign(dx); dy = Math.sign(dy);
    this.pending = null;
    if (this.seated) { this.walkTo({ x: CHAIR_CELL.x, y: CHAIR_CELL.y + 1 }); return; }
    const cx = Math.floor(this.px), cy = Math.floor(this.py);
    const tryStep = (sx: number, sy: number) => {
      const nx = cx + sx, ny = cy + sy;
      const ok = (x: number, y: number) => isWalkable(x, y, this.location);
      if (!ok(nx, ny)) return false;
      if (sx !== 0 && sy !== 0 && (!ok(cx + sx, cy) || !ok(cx, cy + sy))) return false;
      this.path = [{ x: nx, y: ny }];
      return true;
    };
    if (!tryStep(dx, dy)) { if (!tryStep(dx, 0)) tryStep(0, dy); }
    void dt;
  }

  private dirFor(dx: number, dy: number): DirKey {
    const sdx = dx - dy, sdy = dx + dy;
    const right = sdx > 0 || (sdx === 0 && sdy > 0 && this.dir.endsWith("E"));
    const front = sdy > 0 || (sdy === 0 && (this.dir === "SE" || this.dir === "SW"));
    return (front ? "S" : "N") + (right ? "E" : "W") as DirKey;
  }

  private placeAvatar() {
    const s = toScreen(this.px, this.py);
    const lift = this.seated ? 5 : 0;
    this.avatar.setPosition(Math.round(s.x), Math.round(s.y - (this.seated ? 10 - lift : 0)));
    this.avatar.setDepth(this.seated ? 9.0 : this.px + this.py + 0.01);
  }

  update(_t: number, delta: number) {
    const dt = delta / 1000;
    this.updateAmbience();
    this.keyboard(dt);

    // movement
    let moving = false;
    if (this.path.length && !this.busy) {
      const next = this.path[0]!;
      const tx = next.x + 0.5, ty = next.y + 0.5;
      const ddx = tx - this.px, ddy = ty - this.py;
      const dist = Math.hypot(ddx, ddy);
      const step = 4.2 * dt;
      if (dist <= step) {
        this.px = tx; this.py = ty;
        this.path.shift();
        if (!this.path.length) this.arrive();
      } else {
        this.px += (ddx / dist) * step;
        this.py += (ddy / dist) * step;
        this.dir = this.dirFor(Math.sign(Math.round(ddx * 10)), Math.sign(Math.round(ddy * 10)));
        moving = true;
      }
    }

    // animation
    this.animT += dt;
    let pose: Pose = "idle";
    let frame: number;
    if (this.seated) {
      pose = this.typing ? "type" : "sit";
      frame = this.typing ? Math.floor(this.animT * 7) % 2 : 0;
    } else if (moving) {
      pose = "walk";
      frame = Math.floor(this.animT * 9) % 4;
    } else {
      frame = Math.floor(this.animT * 1.1) % 2;
    }
    this.avatar.setTexture(`av_${pose}_${this.seated ? "NE" : this.dir}_${frame}`);
    this.placeAvatar();

    // window rain
    if (this.opts.rain) {
      if (!this.opts.reducedMotion) for (const d of this.drops) { d.z -= d.v * dt * 1.4; if (d.z < 0) { d.z = 1; d.u = Math.random(); } }
      this.drawRain();
    }
  }
}

export { WALL_H };
