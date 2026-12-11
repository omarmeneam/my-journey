import Phaser from "phaser";
import { ambienceAt, localHour, type Ambience } from "./daynight";
import type { InteractableId, LocationId } from "./layout";
import { findPath, type Cell } from "./pathfinding";
import type { RoomCallbacks, RoomOptions } from "./RoomScene";

/**
 * The v0.2 study: a pre-rendered 2.5D room (Blender, see tools/art3d) drawn as depth-sorted sprites.
 * Everything geometric (frame, hit areas, blocked cells, approach cells, seat, light maps) comes from scene.json,
 * which is generated from the same layout file the renders were made from. Nothing here is hand-matched to pixels.
 */
export interface StudioDef {
  frame: [number, number];
  cellPx: number;
  target: [number, number, number];
  room: [number, number];
  states: string[];
  /** Number of workstation stages that have art (1 = starter room only). */
  stages?: number;
  /**
   * layer: "floor" and "wall" sprites are always under the avatar, "object" sprites are sorted against it by their footprint box
   * (rect), "overhead" ones are always over it. Occlusion between props is baked into the renders, so only the avatar is sorted here.
   */
  sprites: Array<{ id: string; x: number; y: number; w: number; h: number; depth: number; overhead: boolean; layer?: string; stage?: number; rect?: [number, number, number, number] | null;
    /** Screen-content variant of a monitor (drawn over it): only the active variant is shown, see screenVariant(). */
    variantOf?: string; variant?: string;
    /** Earned-book slot n: shown only once the player has earned n books (opts.books). Never shown for free. */
    earned?: number;
    /** Trophy slot n: shown only once the player has n trophies (opts.trophies). */
    trophy?: number;
    /** Base piece replaced by a later stage: hidden from stage until + 1. */
    until?: number; attach?: string;
    /** V2.1 baked atmosphere (haze, bloom, screen spill): an additive overlay, drawn at (w, h) from a half-resolution texture. */
    blend?: "add" }>;
  grid: [number, number];
  spawn: [number, number];
  chairCell: [number, number];
  standCell: [number, number];
  seat: [number, number];
  blocked: Array<[number, number, number, number]>;
  interactables: Array<{ id: InteractableId; label: string; approach: [number, number]; hit: [number, number, number, number] }>;
  window: { x: [number, number]; z: [number, number] };
  lamp: [number, number, number];
  screens: Array<{ id: string; at: [number, number, number] }>;
  clock: { at: [number, number, number]; radius: number } | null;
  avatar: { frame: [number, number]; feetRow: number; dirs: string[]; columns: Record<string, [number, number]>; cell: number };
  /**
   * The sit-down sequence at the hero desk: chair and avatar rendered together in the lit room, one strip per lighting state.
   * Frame 0 is the avatar standing at entry.at facing entry.dir (where the walk ends); frames are named in `frames`
   * (stand, turn, back, lower, seated, swivel, desk, type0..type3). While a frame is shown the chair sprite and the walking avatar are hidden.
   */
  seatSeq: { x: number; y: number; w: number; h: number; frames: string[]; chair: string; entry: { at: [number, number]; dir: string }; depth: number };
  light: Record<string, number[][][]>;
}

export const ART_BASE = `${import.meta.env.BASE_URL}art/study/`;
export async function fetchStudioDef(): Promise<StudioDef> {
  const r = await fetch(`${ART_BASE}scene.json`);
  if (!r.ok) throw new Error(`scene.json ${r.status}`);
  return (await r.json()) as StudioDef;
}

type Dir = "S" | "SW" | "W" | "NW" | "N" | "NE" | "E" | "SE";
const VEC: Record<Dir, [number, number]> = { S: [0, 1], SW: [-1, 1], W: [-1, 0], NW: [-1, -1], N: [0, -1], NE: [1, -1], E: [1, 0], SE: [1, 1] };
/** Which way the avatar faces when it arrives at an object. */
const FACE: Partial<Record<InteractableId, Dir>> = { clock: "N", whiteboard: "N", trophies: "W", door: "W", mentor: "E", bookshelf: "W", pc: "N" };
const KEY_DIRS: Array<[string[], number, number]> = [
  [["UP", "W"], -1, -1],
  [["DOWN", "S"], 1, 1],
  [["LEFT", "A"], -1, 1],
  [["RIGHT", "D"], 1, -1],
];
const WALK_SPEED = 2.3; // cells (metres) per second
const INTERACT_MS = 480; // reach animation before an object's panel opens
const ACTIVE_FPS = 30, IDLE_FPS = 10, IDLE_AFTER_MS = 1500;   // adaptive frame rate (see adaptFrameRate)
const TURN_STEP_S = 0.045; // the avatar turns through the in-between directions, one 45 degree step at a time
const AMBER = 0xe2a24a;

/** Time-of-day -> which rendered lighting states are visible and how strongly (night / dusk / day, crossfaded). */
const STATE_KEYS: ReadonlyArray<readonly [number, string]> = [
  [0, "night"], [5, "night"], [7.2, "dusk"], [9.8, "day"], [16.2, "day"], [18, "dusk"], [20.2, "night"], [24, "night"],
];
export function stateBlend(hour: number): Array<[string, number]> {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < STATE_KEYS.length - 2 && h >= STATE_KEYS[i + 1]![0]) i++;
  const a = STATE_KEYS[i]!, b = STATE_KEYS[i + 1]!;
  const t = (h - a[0]) / (b[0] - a[0]);
  if (a[1] === b[1]) return [[a[1], 1]];
  // ease so the change reads as light moving, not as two pictures sliding
  const e = t * t * (3 - 2 * t);
  return [[a[1], 1], [b[1], e]];
}

export class StudioScene extends Phaser.Scene {
  private cb!: RoomCallbacks;
  private opts!: RoomOptions;
  private def!: StudioDef;
  private hourOverride: number | null = null;

  private imgs = new Map<string, Phaser.GameObjects.Image>(); // `${state}/${id}`
  private rain!: Phaser.GameObjects.Graphics;
  private hands!: Phaser.GameObjects.Graphics;
  private hilite!: Phaser.GameObjects.Graphics;
  private avatar!: Phaser.GameObjects.Image;
  private avCols = 17;
  private blend: Array<[string, number]> = [];
  private amb: Ambience = ambienceAt(12);
  private lastAmbience = 0;

  private px = 0;
  private py = 0;
  private dir: Dir = "S";
  private path: Cell[] = [];
  private pending: InteractableId | null = null;
  private seated = false;
  private typing = false;
  private busy = false;
  private animT = 0;
  private inputEnabled = true;
  private hovered: InteractableId | null = null;
  private focusIdx = -1;
  private keys: Record<string, Phaser.Input.Keyboard.Key> = {};
  /** Keys pressed since the last frame, by Phaser key name. Phaser clears a key's "just down" flag when the key is released,
   *  so a tap released before the next frame was lost; at the idle frame rate (100 ms a frame) that was most taps (V2-R5). */
  private taps = new Set<string>();
  private bootTween?: Phaser.Tweens.Tween;
  private drops: Array<{ u: number; z: number; v: number }> = [];
  private baseZoom = 1;
  private blocked = new Set<string>();
  private lastFrame = "";
  private stagePreview: number | null = null;
  private seatImgs = new Map<string, Phaser.GameObjects.Image>(); // state -> seated-sequence image
  private loadingStates = new Set<string>();
  private lastUsed = new Map<string, number>();
  /** Index into seatSeq.frames while the chair + avatar sequence is shown, else null (walking avatar and chair sprite shown). */
  private seatFrame: number | null = null;
  private seatTimer?: Phaser.Time.TimerEvent;
  private seatAnimating = false;
  /** Adaptive frame rate (V2-R5): full rate while anything moves, a low rate once the room has been still for a moment. */
  private lastActive = 0;
  private fpsMode: "active" | "idle" = "active";
  private lastCamKey = "";
  private interactUntil = 0;
  /** the reach-then-open timer: cancelled when room input is taken away (OS, Settings), so a panel never opens late */
  private interactTimer: Phaser.Time.TimerEvent | null = null;
  /** Object whose approach cell the avatar stands on (interaction prompt), and the last prompt sent to the UI. */
  private nearby: InteractableId | null = null;
  private lastPrompt = "";
  /** Direction the sprite shows; follows `dir` one 45 degree step at a time so turns are not snaps. */
  private viewDir: Dir = "S";
  private turnT = 0;
  /** Content shown on the main monitor (a screen variant id), updated each frame from what the player is doing. */
  private screen = "scr_idle";
  /** The scene loads its art asynchronously; calls from React that arrive before create() finishes only store their value. */
  private ready = false;

  constructor() { super("studio"); }

  init(data: { cb: RoomCallbacks; opts: RoomOptions; hourOverride: number | null; def: StudioDef }) {
    this.cb = data.cb;
    this.opts = data.opts;
    this.hourOverride = data.hourOverride;
    this.def = data.def;
  }

  // ---------- projection (same maths as tools/art3d/scripts/export_runtime.py) ----------
  private proj(x: number, y: number, z = 0) {
    const d = this.def, [W, H] = d.frame, [tx, ty, tz] = d.target, c = d.cellPx;
    return { x: W / 2 + ((x - tx) - (y - ty)) * c / 2, y: H / 2 + ((x - tx) + (y - ty)) * c / 4 - (z - tz) * 0.61237 * c };
  }
  /** Floor point under a frame-pixel position (z = 0). */
  private unproj(sx: number, sy: number) {
    const d = this.def, [W, H] = d.frame, [tx, ty, tz] = d.target, c = d.cellPx;
    const a = (sx - W / 2) / (c / 2); // (x-tx) - (y-ty)
    const b = (sy - H / 2 + (0 - tz) * 0.61237 * c) / (c / 4); // (x-tx) + (y-ty) at z=0 -> sy = H/2 + b*c/4 + tz*.612*c
    return { x: (a + b) / 2 + tx, y: (b - a) / 2 + ty };
  }

  preload() {
    const d = this.def;
    this.load.setBaseURL(ART_BASE);
    // V2.1: only the lighting states in use are decoded (a night room does not hold the dusk and day textures in video memory); the others are loaded
    // when the hour approaches them and released after they have been out of use for a while.
    for (const [st] of stateBlend(this.hourOverride ?? localHour())) this.queueState(st);
    this.load.spritesheet("avatar", "avatar.webp", { frameWidth: d.avatar.frame[0], frameHeight: d.avatar.frame[1] });
  }

  private queueState(st: string) {
    const d = this.def;
    for (const s of d.sprites) this.load.image(`${st}/${s.id}`, `${st}/${s.id}.webp`);
    this.load.spritesheet(`${st}/seat`, `${st}/seat.webp`, { frameWidth: d.seatSeq.w, frameHeight: d.seatSeq.h });
  }

  /** Create the display objects of one lighting state once its textures are in memory. */
  private buildState(st: string) {
    const d = this.def;
    if (this.seatImgs.has(st)) return;
    for (const s of d.sprites) {
      const key = `${st}/${s.id}`;
      this.textures.get(key).setFilter(Phaser.Textures.FilterMode.LINEAR);
      const im = this.add.image(s.x, s.y, key).setOrigin(0, 0).setDepth(s.depth).setVisible(false);
      if (s.blend === "add") im.setBlendMode(Phaser.BlendModes.ADD).setDisplaySize(s.w, s.h);
      this.imgs.set(key, im);
    }
    this.textures.get(`${st}/seat`).setFilter(Phaser.Textures.FilterMode.LINEAR);
    const si = this.add.image(d.seatSeq.x, d.seatSeq.y, `${st}/seat`, 0).setOrigin(0, 0).setVisible(false);
    if (this.seatFrame !== null) si.setFrame(this.seatFrame);
    this.seatImgs.set(st, si);
  }

  private dropState(st: string) {
    for (const s of this.def.sprites) { const key = `${st}/${s.id}`; this.imgs.get(key)?.destroy(); this.imgs.delete(key); if (this.textures.exists(key)) this.textures.remove(key); }
    this.seatImgs.get(st)?.destroy(); this.seatImgs.delete(st);
    if (this.textures.exists(`${st}/seat`)) this.textures.remove(`${st}/seat`);
  }

  /** Called with the current blend: loads what is about to be shown, releases what has been unused for 20 s. */
  private manageStates() {
    const now = this.time.now, want = new Set(this.blend.map(([s]) => s));
    for (const st of want) this.lastUsed.set(st, now);
    const missing = [...want].filter((st) => !this.seatImgs.has(st) && !this.loadingStates.has(st));
    if (missing.length) {
      for (const st of missing) { this.loadingStates.add(st); this.queueState(st); }
      this.load.once(Phaser.Loader.Events.COMPLETE, () => {
        for (const st of missing) { this.loadingStates.delete(st); this.buildState(st); }
        this.applyVisibility();
      });
      this.load.start();
    }
    for (const st of [...this.seatImgs.keys()]) if (!want.has(st) && now - (this.lastUsed.get(st) ?? 0) > 20000) this.dropState(st);
  }

  create() {
    const d = this.def;
    this.cameras.main.setBackgroundColor("#04080b");
    for (const b of d.blocked) for (let x = b[0]; x < b[2]; x++) for (let y = b[1]; y < b[3]; y++) this.blocked.add(`${x},${y}`);
    this.px = d.spawn[0] + 0.5;
    this.py = d.spawn[1] + 0.5;
    this.avCols = Object.values(d.avatar.columns).reduce((m, [s, n]) => Math.max(m, s + n), 0);

    for (const st of d.states) if (this.textures.exists(`${st}/seat`)) this.buildState(st);
    this.textures.get("avatar").setFilter(Phaser.Textures.FilterMode.LINEAR);

    this.rain = this.add.graphics().setDepth(-999.5);
    this.hands = this.add.graphics().setDepth(-999);
    this.hilite = this.add.graphics().setDepth(100000);
    for (let i = 0; i < 40; i++) this.drops.push({ u: Math.random(), z: Math.random(), v: 0.4 + Math.random() * 0.7 });

    this.avatar = this.add.image(0, 0, "avatar", 0).setOrigin(0.5, d.avatar.feetRow / d.avatar.frame[1]);
    this.placeAvatar();
    this.setFrame();

    const kb = this.input.keyboard!;
    for (const name of ["UP", "DOWN", "LEFT", "RIGHT", "W", "A", "S", "D", "E", "Q", "ENTER", "SPACE"]) this.keys[name] = kb.addKey(name, false, false);
    const CODE: Record<string, string> = { ArrowUp: "UP", ArrowDown: "DOWN", ArrowLeft: "LEFT", ArrowRight: "RIGHT", KeyW: "W", KeyA: "A", KeyS: "S", KeyD: "D", KeyE: "E", KeyQ: "Q", Enter: "ENTER", NumpadEnter: "ENTER", Space: "SPACE" };
    kb.on("keydown", (ev: KeyboardEvent) => {
      // Phaser queues DOM key events and handles them on the next game step; while the room sleeps (Journey OS open) they pile
      // up, so only fresh presses count, and never typing in a text field
      if (performance.now() - ev.timeStamp > 250) return;
      const t = ev.target as HTMLElement | null;
      if (t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable)) return;
      this.lastActive = this.time.now;   // any key wakes the full frame rate at once
      const name = CODE[ev.code];
      if (name && !ev.repeat) this.taps.add(name);
    });
    this.input.on("pointermove", (p: Phaser.Input.Pointer) => { this.lastActive = this.time.now; this.onPointerMove(p); });
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on("gameout", () => this.setHover(null, 0, 0));
    this.scale.on("resize", () => this.fit());
    this.fit();
    this.ready = true;
    this.updateAmbience(true);
    this.input.keyboard?.resetKeys();
  }

  // ---------- public API (same surface as RoomScene) ----------
  setOptions(o: RoomOptions) {
    this.opts = o;
    if (!this.ready) return;
    this.updateAmbience(true);
  }
  setInputEnabled(on: boolean) {
    this.inputEnabled = on;
    this.taps.clear();
    if (!on && this.interactTimer) { this.interactTimer.remove(false); this.interactTimer = null; this.busy = false; this.interactUntil = 0; }
    if (!this.ready) return;
    this.input.keyboard?.resetKeys();
  }
  setHourOverride(h: number | null) { this.hourOverride = h; if (this.ready) this.updateAmbience(true); }
  /** The Homelab is rebuilt in a later milestone; the prototype keeps its door as a note. */
  travel(to: LocationId) { void to; /* intentionally empty in the prototype */ }

  returnFromPc() {
    if (!this.ready) return;
    const cam = this.cameras.main;
    this.bootTween?.stop();
    this.bootTween = undefined;
    this.busy = false;
    this.typing = false;
    if (this.seated) this.showSeat(this.seatIndex("desk"));
    this.fit();
    cam.fadeIn(this.opts.reducedMotion ? 1 : 450, 4, 8, 11);
  }

  debugState() {
    if (!this.ready) return { studio: false };
    const cam = this.cameras.main;
    return {
      studio: true, fps: Math.round(this.game.loop.actualFps * 10) / 10, stage: this.stage(), stagePreview: this.stagePreview, zoom: cam.zoom, px: this.px, py: this.py, seated: this.seated, busy: this.busy,
      seatFrame: this.seatFrame === null ? null : this.def.seatSeq.frames[this.seatFrame], screen: this.screen, nearby: this.nearby, avatarVisible: this.avatar.visible, avatarDepth: this.avatar.depth,
      depthOf: Object.fromEntries(this.def.sprites.map((s) => [s.id, s.depth])) as Record<string, number>, layerOf: Object.fromEntries(this.def.sprites.map((s) => [s.id, s.layer ?? "object"])) as Record<string, string>,
      pathLength: this.path.length, hovered: this.hovered, phase: this.amb.phase, tier: this.opts.tier, books: this.opts.books,
      look: this.opts.look ?? {}, location: "study" as LocationId, objects: [...this.imgs.keys()].filter((k) => this.imgs.get(k)!.visible),
      decor: [] as string[], tex: { shell: "studio", avatar: this.lastFrame }, loopRunning: this.game.loop.running, fpsMode: this.fpsMode, fpsLimit: this.game.loop.fpsLimit, tintAlpha: this.amb.tintAlpha,
      scrollX: cam.scrollX, scrollY: cam.scrollY, blend: this.blend, dir: this.dir, baseZoom: this.baseZoom,
      hits: this.def.interactables.map((i) => ({ id: i.id, rect: i.hit })),
      view: { w: this.scale.width, h: this.scale.height },
    };
  }
  debugGoTo(id: InteractableId) { this.goTo(id); }
  /** The on-screen prompt's action: like walking up and pressing E, so it does nothing while room input is taken away. */
  promptInteract(id: InteractableId) { if (this.inputEnabled) this.goTo(id); }
  /** Test hook: walk to a floor cell (as a click on the floor would). */
  debugWalkTo(x: number, y: number) { if (this.ready && !this.busy) { this.pending = null; this.walkTo({ x, y }); } }
  /** Test hook: frame a point of the room at zoom x baseZoom for close-up evidence shots (null restores the normal view). */
  debugCamera(zoom: number | null, x = 0, y = 0, z = 0) {
    if (!this.ready) return;
    if (zoom === null) { this.fit(); return; }
    const p = this.proj(x, y, z);
    this.cameras.main.setZoom(this.baseZoom * zoom).centerOn(p.x, p.y);
  }

  // ---------- layout ----------
  private fit() {
    const cam = this.cameras.main;
    const [W, H] = this.def.frame;
    // The art is rendered at the size it is shown at (1 art pixel = 1 screen pixel at zoom 1): scale to fill the window, never below 0.75.
    this.baseZoom = Math.max(0.75, Math.min(this.scale.width / (W * 0.97), this.scale.height / (H * 0.95)));
    cam.setZoom(this.baseZoom);
    cam.centerOn(W / 2, H / 2);
  }

  // ---------- time of day ----------
  private updateAmbience(force = false) {
    const now = this.time.now;
    if (!force && now - this.lastAmbience < 1000) return;
    this.lastAmbience = now;
    const hour = this.hourOverride ?? localHour();
    this.amb = ambienceAt(hour);
    this.blend = stateBlend(hour);
    this.manageStates();
    this.screen = this.screenVariant();
    this.applyVisibility();
    this.drawClockHands(hour);
    this.drawRain();
  }

  /** Which sprites are drawn, per lighting state: stage, time-of-day blend, and the seated sequence replacing chair + avatar. */
  private applyVisibility() {
    const rank = new Map(this.blend.map(([s], i) => [s, i]));
    const seat = this.def.seatSeq, seatOn = this.seatFrame !== null;
    for (const st of this.def.states) {
      const w = this.blend.find(([s]) => s === st)?.[1] ?? 0;
      const alpha = rank.get(st) === 0 ? 1 : w, bias = (rank.get(st) ?? 0) * 0.0001;
      for (const s of this.def.sprites) {
        const im = this.imgs.get(`${st}/${s.id}`);
        if (!im) continue;
        const variantOk = !s.variantOf || s.variant === this.screen;
        const stageOk = (s.stage ?? 1) <= this.stage() && (s.until === undefined || this.stage() <= s.until);
        const earnedOk = (s.earned === undefined || this.opts.books >= s.earned) && (s.trophy === undefined || (this.opts.trophies ?? 0) >= s.trophy);
        im.setVisible(w > 0.004 && stageOk && earnedOk && !(seatOn && s.id === seat.chair) && variantOk);
        // an additive overlay must not be summed twice while two lighting states cross-fade: it takes the plain blend weight of its own state
        im.setAlpha(s.blend === "add" ? (rank.get(st) === 0 && this.blend.length > 1 ? 1 - this.blend[1]![1] : w) : alpha);
        im.setDepth(s.depth + bias);
      }
      const si = this.seatImgs.get(st);
      if (!si) continue;
      si.setVisible(seatOn && w > 0.004).setAlpha(alpha).setDepth(seat.depth + bias);
      if (seatOn) si.setFrame(this.seatFrame!);
    }
    this.avatar?.setVisible(!seatOn);
  }

  /**
   * The main monitor reacts to the player: asleep when they are away, the Journey OS desktop as they approach and while they sit
   * down and boot, and after a session the app for the current guided step (Reader, Video Academy or Code Studio).
   */
  private screenVariant(): string {
    if (this.seated || this.seatFrame !== null) {
      if (this.busy) return "scr_os";
      const a = this.opts.activity;
      return a === "read" ? "scr_reader" : a === "watch" ? "scr_video" : "scr_editor";
    }
    const e = this.def.seatSeq.entry.at;
    return Math.hypot(this.px - e[0], this.py - e[1]) < 2.3 ? "scr_os" : "scr_idle";
  }

  private showSeat(i: number | null) {
    if (i === this.seatFrame) return;
    const was = this.seatFrame;
    this.seatFrame = i;
    if ((was === null) !== (i === null)) { this.applyVisibility(); return; }
    for (const si of this.seatImgs.values()) si.setFrame(i!);
  }

  /**
   * Interaction prompt: when the avatar stands still on an object's approach cell, the UI shows "E · <verb>" above the object.
   * Sent only when it changes (and when the camera moves), so React is not re-rendered every frame.
   */
  private updatePrompt() {
    let id: InteractableId | null = null;
    if (!this.busy && !this.seated && !this.path.length) {
      const cx = Math.floor(this.px), cy = Math.floor(this.py);
      id = this.def.interactables.find((i) => i.approach[0] === cx && i.approach[1] === cy)?.id ?? null;
    }
    this.nearby = id;
    const cam = this.cameras.main;
    const h = id ? this.def.interactables.find((i) => i.id === id)! : null;
    const x = h ? Math.round((((h.hit[0] + h.hit[2]) / 2) - cam.worldView.x) * cam.zoom) : 0;
    const y = h ? Math.round((h.hit[1] - cam.worldView.y) * cam.zoom) : 0;
    const key = h ? `${id}:${x}:${y}` : "";
    if (key === this.lastPrompt) return;
    this.lastPrompt = key;
    this.cb.onPrompt?.(h ? { id: h.id, x, y } : null);
  }

  /** Steps through seat frames from..to (either direction), then calls done. Reduced motion jumps straight to the last frame. */
  private playSeat(from: number, to: number, done: () => void) {
    this.seatTimer?.remove();
    if (this.opts.reducedMotion || from === to) { this.showSeat(to); done(); return; }
    const step = from < to ? 1 : -1;
    let i = from;
    this.showSeat(i);
    this.seatAnimating = true;
    this.seatTimer = this.time.addEvent({
      delay: 115, repeat: Math.abs(to - from) - 1,
      callback: () => { i += step; this.showSeat(i); if (i === to) { this.seatAnimating = false; done(); } },
    });
  }
  private seatIndex(name: string) { return Math.max(0, this.def.seatSeq.frames.indexOf(name)); }

  /** Stand up from the desk (the sit-down played backwards), leaving the avatar at the entry point, then continue. */
  private standUp(then: () => void) {
    const e = this.def.seatSeq.entry;
    this.busy = true;
    this.typing = false;
    this.playSeat(this.seatFrame ?? this.seatIndex("desk"), 0, () => {
      this.seated = false;
      this.px = e.at[0]; this.py = e.at[1];
      this.dir = (e.dir as Dir) ?? "W";
      this.viewDir = this.dir;
      this.showSeat(null);
      this.busy = false;
      this.placeAvatar();
      then();
    });
  }

  private drawClockHands(hour: number) {
    const g = this.hands, c = this.def.clock;
    g.clear();
    if (!c) return;
    const [cx, cy, cz] = c.at;
    const centre = this.proj(cx, cy + 0.02, cz);
    const hand = (len: number, ang: number, w: number, color: number) => {
      const e = this.proj(cx + len * Math.sin(ang), cy + 0.02, cz + len * Math.cos(ang));
      g.lineStyle(w, color, 1);
      g.lineBetween(centre.x, centre.y, e.x, e.y);
    };
    hand(c.radius * 0.55, ((hour % 12) / 12) * Math.PI * 2, 3, 0x14181c);
    hand(c.radius * 0.85, (hour % 1) * Math.PI * 2, 2, 0x14181c);
    g.fillStyle(0xc9432a, 1);
    g.fillCircle(centre.x, centre.y, 2.5);
  }

  private drawRain() {
    const g = this.rain;
    g.clear();
    if (!this.opts.rain) return;
    const w = this.def.window;
    const dark = 1 - Math.min(1, this.amb.daylight);
    g.lineStyle(1.5, 0xb6d4e6, 0.35 + 0.3 * dark);
    for (const d of this.drops) {
      const x = w.x[0] + d.u * (w.x[1] - w.x[0]);
      const z = w.z[0] + 0.05 + d.z * (w.z[1] - w.z[0] - 0.05);
      const a = this.proj(x, 0.03, z), b = this.proj(x - 0.012, 0.03, Math.max(w.z[0], z - 0.13));
      g.lineBetween(a.x, a.y, b.x, b.y);
    }
  }

  // ---------- input ----------
  private hitAt(wx: number, wy: number): InteractableId | null {
    for (const h of this.def.interactables) {
      const [x0, y0, x1, y1] = h.hit;
      if (wx >= x0 && wx <= x1 && wy >= y0 && wy <= y1) return h.id;
    }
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
    const g = this.hilite;
    g.clear();
    const h = this.def.interactables.find((x) => x.id === this.hovered);
    if (!h) return;
    const [x0, y0, x1, y1] = h.hit, L = 12, w = 2 / this.baseZoom + 1;
    g.lineStyle(w, AMBER, 0.95);
    for (const [cx, cy, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]] as const) {
      g.lineBetween(cx, cy, cx + sx * L, cy);
      g.lineBetween(cx, cy, cx, cy + sy * L);
    }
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
    const c = this.unproj(w.x, w.y);
    const cx = Math.floor(c.x), cy = Math.floor(c.y);
    if (this.isWalkable(cx, cy)) { this.pending = null; this.walkTo({ x: cx, y: cy }); }
  }

  private isWalkable(x: number, y: number) {
    const [gw, gh] = this.def.grid;
    return x >= 0 && y >= 0 && x < gw && y < gh && !this.blocked.has(`${x},${y}`);
  }

  goTo(id: InteractableId) {
    const it = this.def.interactables.find((i) => i.id === id);
    if (this.busy || !it) return;
    this.pending = id;
    if (this.seated && id === "pc") { this.arrive(); return; }
    const a = { x: it.approach[0], y: it.approach[1] };
    if (Math.floor(this.px) === a.x && Math.floor(this.py) === a.y && !this.seated) { this.arrive(); return; }
    this.walkTo(a);
  }

  private walkTo(target: Cell) {
    const d = this.def;
    if (this.seated) { this.standUp(() => this.walkTo(target)); return; }
    const from = { x: Math.floor(this.px), y: Math.floor(this.py) };
    this.path = findPath(d.grid[0], d.grid[1], (x, y) => this.isWalkable(x, y), from, target);
    const there = from.x === target.x && from.y === target.y;
    if (!this.path.length && !there) this.pending = null;
    if (!this.path.length && there) this.arrive();
  }

  private arrive() {
    const id = this.pending;
    this.pending = null;
    if (!id) return;
    if (id === "pc") { this.startPcSequence(); return; }
    this.dir = FACE[id] ?? this.dir;
    if (this.opts.reducedMotion || !this.def.avatar.columns.interact) { this.cb.onInteract(id); return; }
    // a short reach toward the object, then its panel opens
    this.busy = true;
    this.interactUntil = this.time.now + INTERACT_MS;
    this.interactTimer = this.time.delayedCall(INTERACT_MS, () => { this.interactTimer = null; this.busy = false; if (this.inputEnabled) this.cb.onInteract(id); });
  }

  // ---------- PC sequence ----------
  private startPcSequence() {
    this.busy = true;
    this.setHover(null, 0, 0);
    const e = this.def.seatSeq.entry;
    const already = this.seated;
    if (!already) { this.px = e.at[0]; this.py = e.at[1]; this.dir = (e.dir as Dir) ?? "W"; this.viewDir = this.dir; this.placeAvatar(); }
    // walk end -> turn -> back to the chair -> lower -> seated -> swivel to the desk -> hands to the keyboard
    this.playSeat(already ? this.seatFrame ?? this.seatIndex("desk") : 0, this.seatIndex("desk"), () => {
      this.seated = true;
      this.typing = true;
      this.cb.onSound("type");
      const cam = this.cameras.main;
      const scr = this.def.screens[0]?.at ?? [5.9, 0.62, 0.9];
      const target = this.proj(scr[0], scr[1], scr[2]);
      const z0 = cam.zoom;
      const [W, H] = this.def.frame;
      this.time.delayedCall(this.opts.reducedMotion ? 150 : 1100, () => {
        this.cb.onSound("boot");
        if (this.opts.reducedMotion) cam.fadeOut(150, 4, 8, 11);
        else {
          const t = { v: 0 };
          this.bootTween = this.tweens.add({
            targets: t, v: 1, duration: 900, ease: "Sine.easeInOut",
            onUpdate: () => {
              cam.setZoom(z0 + (z0 * 2.6 - z0) * t.v);
              cam.centerOn(W / 2 + (target.x - W / 2) * t.v, H / 2 + (target.y - H / 2) * t.v);
            },
          });
          cam.fadeOut(700, 4, 8, 11);
        }
        cam.once("camerafadeoutcomplete", () => this.cb.onBoot());
      });
    });
  }

  // ---------- frame loop ----------
  private focusables(): InteractableId[] { return this.def.interactables.map((h) => h.id).reverse(); }

  private keyboard() {
    const taps = this.taps;
    this.taps = new Set();   // each recorded press is used at most once, in this frame
    if (!this.inputEnabled) return;
    const K = Phaser.Input.Keyboard;
    const pressed = (name: string) => K.JustDown(this.keys[name]!) || taps.has(name);
    const active = document.activeElement as HTMLElement | null;
    const inField = !!active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName);
    const onControl = !!active && active !== document.body && active.tagName !== "CANVAS";
    if (inField) return;
    if (pressed("Q")) {
      const list = this.focusables();
      this.focusIdx = (this.focusIdx + 1) % list.length;
      const id = list[this.focusIdx]!;
      const h = this.def.interactables.find((x) => x.id === id)!;
      const cam = this.cameras.main;
      const sx = (((h.hit[0] + h.hit[2]) / 2) - cam.worldView.x) * cam.zoom;
      const sy = (h.hit[1] - cam.worldView.y) * cam.zoom;
      this.setHover(id, sx, sy);
    }
    const confirm = pressed("E") || (!onControl && (pressed("ENTER") || pressed("SPACE")));
    if (confirm && (this.hovered ?? this.nearby)) this.goTo((this.hovered ?? this.nearby)!);
    if (this.path.length || this.busy) return;
    let dx = 0, dy = 0;
    for (const [names, ddx, ddy] of KEY_DIRS) if (names.some((n) => this.keys[n]?.isDown || taps.has(n))) { dx += ddx; dy += ddy; }
    if (dx === 0 && dy === 0) return;
    dx = Math.sign(dx); dy = Math.sign(dy);
    this.pending = null;
    if (this.seated) { this.standUp(() => undefined); return; }
    const cx = Math.floor(this.px), cy = Math.floor(this.py);
    const tryStep = (sx: number, sy: number) => {
      const nx = cx + sx, ny = cy + sy;
      if (!this.isWalkable(nx, ny)) return false;
      if (sx !== 0 && sy !== 0 && (!this.isWalkable(cx + sx, cy) || !this.isWalkable(cx, cy + sy))) return false;
      this.path = [{ x: nx, y: ny }];
      return true;
    };
    if (!tryStep(dx, dy)) { if (!tryStep(dx, 0)) tryStep(0, dy); }
  }

  private dirOf(dx: number, dy: number): Dir {
    const ang = Math.atan2(dy, dx);
    let best: Dir = this.dir, bd = 9;
    for (const [n, [vx, vy]] of Object.entries(VEC) as Array<[Dir, [number, number]]>) {
      const diff = Math.abs(Math.atan2(Math.sin(ang - Math.atan2(vy, vx)), Math.cos(ang - Math.atan2(vy, vx))));
      if (diff < bd) { bd = diff; best = n; }
    }
    return best;
  }

  /** Which workstation stage is shown: earned (opts.tier) unless the sandbox stage preview overrides it. */
  private stage() { return Math.max(1, Math.min(this.def.stages ?? 1, this.stagePreview ?? this.opts.tier)); }
  /** Sandbox-only: show a later (or earlier) stage without earning it. null = follow real progress. */
  setStagePreview(n: number | null) { this.stagePreview = n; if (this.ready) this.updateAmbience(true); }

  private placeAvatar() {
    const s = this.proj(this.px, this.py, 0);
    this.avatar.setPosition(Math.round(s.x), Math.round(s.y));
    // sorted like a prop whose front corner is at the avatar's feet; sitting puts the avatar just in front of the chair
    this.avatar.setDepth(this.seated ? this.chairDepth() + 0.01 : this.avatarDepth());
    this.tintAvatar();
  }
  /**
   * Draw order against boxes, not points: the avatar is in front of a prop when it stands beyond the prop's near edge in x or y
   * (toward the camera), and behind it when it stands beyond the far edge. Summing x and y alone mis-sorts long desks and shelves.
   */
  private avatarDepth(): number {
    const x = this.px, y = this.py, eps = 0.02;
    let front = -Infinity, back = Infinity;
    const stage = this.stage();
    for (const s of this.def.sprites) {
      if (!s.rect || (s.stage ?? 1) > stage) continue;
      const [x0, y0, x1, y1] = s.rect;
      const inFront = x >= x1 - eps || y >= y1 - eps, isBehind = x <= x0 + eps || y <= y0 + eps;
      if (inFront && !isBehind) front = Math.max(front, s.depth);
      else if (isBehind && !inFront) back = Math.min(back, s.depth);
    }
    const base = this.px + this.py + 0.02;
    if (front === -Infinity && back === Infinity) return base;
    let d = front === -Infinity ? base : front + 0.001;
    if (d >= back) d = back - 0.001;
    return d;
  }
  private chairDepth() { return this.def.sprites.find((s) => s.id === "chair")?.depth ?? this.px + this.py; }

  /** Tint the avatar with the room's light at its feet (the sheet is rendered neutrally lit). */
  private tintAvatar() {
    const second = this.blend[1]?.[1] ?? 0;
    const weights: Array<[string, number]> = this.blend.length > 1 ? [[this.blend[0]![0], 1 - second], [this.blend[1]![0], second]] : [[this.blend[0]?.[0] ?? "night", 1]];
    const fx = this.px * 2 - 0.5, fy = this.py * 2 - 0.5;
    const acc = [0, 0, 0];
    for (const [st, w] of weights) {
      const g = this.def.light[st];
      if (!g || w <= 0) continue;
      const cols = g[0]!.length, rows = g.length;
      const x0 = Math.max(0, Math.min(cols - 1, Math.floor(fx))), y0 = Math.max(0, Math.min(rows - 1, Math.floor(fy)));
      const x1 = Math.min(cols - 1, x0 + 1), y1 = Math.min(rows - 1, y0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
      for (let c = 0; c < 3; c++) {
        const top = g[y0]![x0]![c]! * (1 - tx) + g[y0]![x1]![c]! * tx;
        const bot = g[y1]![x0]![c]! * (1 - tx) + g[y1]![x1]![c]! * tx;
        acc[c] = acc[c]! + (top * (1 - ty) + bot * ty) * w;
      }
    }
    const ch = (v: number) => Math.round(Math.max(0.3, Math.min(1, 0.32 + 0.95 * v)) * 255);
    this.avatar.setTint(Phaser.Display.Color.GetColor(ch(acc[0]!), ch(acc[1]!), ch(acc[2]!)));
  }

  private setFrame() {
    const d = this.def.avatar;
    let anim = "idle", f: number;
    const now = this.time.now;
    if (this.seated) { anim = this.typing ? "type" : "sit"; f = this.typing ? Math.floor(this.animT * 7) % 4 : 0; }
    else if (now < this.interactUntil && d.columns.interact) { anim = "interact"; f = Math.min(3, Math.floor((INTERACT_MS - (this.interactUntil - now)) / (INTERACT_MS / 4))); }
    else if (this.path.length && !this.busy) { anim = "walk"; f = Math.floor(this.animT * 11) % 8; }
    else f = Math.floor(this.animT * 1.4) % 4;
    const [start, n] = d.columns[anim]!;
    const shown = this.seated ? "N" : this.viewDir;
    const dirIdx = Math.max(0, d.dirs.indexOf(shown));
    const frame = dirIdx * this.avCols + start + Math.min(f, n - 1);
    this.lastFrame = `${anim}_${shown}_${f}`;
    this.avatar.setFrame(frame);
  }

  update(_t: number, delta: number) {
    if (!this.ready) return;
    const dt = Math.min(delta / 1000, 0.15);   // a long idle frame must not teleport the avatar when it starts walking
    this.updateAmbience();
    this.keyboard();
    if (this.path.length && !this.busy) {
      const next = this.path[0]!;
      const tx = next.x + 0.5, ty = next.y + 0.5;
      const ddx = tx - this.px, ddy = ty - this.py;
      const dist = Math.hypot(ddx, ddy);
      const step = WALK_SPEED * dt;
      if (dist <= step) {
        this.px = tx; this.py = ty;
        this.path.shift();
        if (!this.path.length) this.arrive();
      } else {
        this.px += (ddx / dist) * step;
        this.py += (ddy / dist) * step;
        this.dir = this.dirOf(ddx, ddy);
      }
    }
    this.animT += dt;
    this.turnT += dt;
    if (this.viewDir !== this.dir && this.turnT >= TURN_STEP_S) {
      const ring = this.def.avatar.dirs as Dir[], a = ring.indexOf(this.viewDir), b = ring.indexOf(this.dir), n = ring.length;
      const fwd = (b - a + n) % n;
      this.viewDir = a < 0 || b < 0 ? this.dir : ring[(a + (fwd <= n / 2 ? 1 : n - 1)) % n]!;
      this.turnT = 0;
    }
    if (this.seated && !this.seatAnimating) {
      // seated and not in a transition: typing loop while the PC boots, otherwise hands resting at the desk
      this.showSeat(this.typing && !this.opts.reducedMotion ? this.seatIndex("type0") + (Math.floor(this.animT * 7) % 4) : this.seatIndex(this.typing ? "type0" : "desk"));
    }
    this.setFrame();
    this.placeAvatar();
    this.updatePrompt();
    const scr = this.screenVariant();
    if (scr !== this.screen) { this.screen = scr; this.applyVisibility(); }
    if (this.opts.rain && !this.opts.reducedMotion) {
      for (const d of this.drops) { d.z -= d.v * dt * 0.9; if (d.z < 0) { d.z = 1; d.u = Math.random(); } }
      this.drawRain();
    }
    this.adaptFrameRate();
  }

  /**
   * The room is a still picture most of the time: rendering it 30 times a second while nothing moves was the main cost of the
   * idle room (V2 checkpoint: 26.9 % of a core against 19.4 % for v0.1). While the avatar walks, turns, sits, types or the
   * pointer moves it runs at 30 fps; after 1.5 s of stillness it drops to 10 fps (the rain on the glass still falls).
   */
  private adaptFrameRate() {
    const now = this.time.now;
    const moving = this.path.length > 0 || this.busy || this.seatAnimating || this.typing || this.viewDir !== this.dir;
    const cam = this.cameras.main, camKey = `${cam.zoom.toFixed(4)}:${cam.scrollX.toFixed(1)}:${cam.scrollY.toFixed(1)}`;
    const camMoved = camKey !== this.lastCamKey; this.lastCamKey = camKey;
    if (moving || camMoved) this.lastActive = now;
    const want = now - this.lastActive > IDLE_AFTER_MS ? "idle" : "active";
    if (want === this.fpsMode) return;
    this.fpsMode = want;
    this.game.loop.setFPSLimit(want === "idle" ? IDLE_FPS : ACTIVE_FPS);
  }
}
