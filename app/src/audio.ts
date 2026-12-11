/**
 * Journey audio: one WebAudio graph with four independent levels (master, music, ambience, effects).
 *  - Effects are small synthesised sounds (no files).
 *  - Music and ambience are the bundled loops in public/audio: original synthesised tracks (tools/audio) and three CC0 / public-domain
 *    field recordings (tools/audio/field_recordings.py); sources and licences in docs/LICENSES.md.
 * Mood "room" or "focus" picks one of three music variations (rotating, or the one chosen in Settings) and crossfades to it.
 * Quiet mode means: no effects, no music, only a low ambience. Mute silences everything. Whether any of it sounds good is
 * judged by ear by the owner, not by the tests (they check the mixer state and the files, not the sound).
 */
let ctx: AudioContext | null = null;
interface Buses { master: GainNode; music: GainNode; ambience: GainNode; sfx: GainNode }
let buses: Buses | null = null;

export interface AudioConfig {
  volume: number; music: number; ambience: number; effects: number; muted: boolean; quiet: boolean; roomTrack: string; focusTrack: string;
  /** Room ambience: "synth" (the original synthesised rain, the default) or 1-3, the CC0 / public-domain field recordings. */
  ambienceTrack: string;
}
const cfg: AudioConfig = { volume: 0.6, music: 0.6, ambience: 0.6, effects: 0.8, muted: false, quiet: false, roomTrack: "auto", focusTrack: "auto", ambienceTrack: "synth" };
export type Mood = "off" | "room" | "focus";
let mood: Mood = "off";

/** Counts calls that actually produced sound (used by tests; audible output itself is verified by hand). */
export const audioStats = { requested: 0, played: 0 };

export const TRACKS: Record<"room" | "focus", Array<{ file: string; name: string }>> = {
  room: [{ file: "room1", name: "Rain on glass" }, { file: "room2", name: "Lamplight" }, { file: "room3", name: "Night shift" }],
  focus: [{ file: "focus1", name: "Deep field" }, { file: "focus2", name: "Slow pulse" }, { file: "focus3", name: "Glass" }],
};
/** Room ambience choices: the synthesised rain first (kept as the default until the owner auditions), then field recordings. */
export const AMBIENCES: Array<{ id: string; file: string; name: string; recorded: boolean }> = [
  { id: "synth", file: "rain", name: "Rain (synthesised)", recorded: false },
  { id: "1", file: "amb_rec1", name: "Rain against the window (recording, public domain)", recorded: true },
  { id: "2", file: "amb_rec2", name: "Light rain, distant thunder (recording, CC0)", recorded: true },
  { id: "3", file: "amb_rec3", name: "Rainy street outside (recording, CC0)", recorded: true },
];
const roomAmbience = () => (AMBIENCES.find((a) => a.id === cfg.ambienceTrack) ?? AMBIENCES[0]!).file;
const BASE = `${import.meta.env.BASE_URL}audio/`;
const FADE = 4;                       // seconds of crossfade between moods and tracks

interface Playing { key: string; src: AudioBufferSourceNode; gain: GainNode }
let musicNow: Playing | null = null;
let ambNow: Playing | null = null;
const reqTok = { music: 0, ambience: 0 };   // the newest request for a slot wins, whatever order the buffers finish loading in
const cache = new Map<string, Promise<AudioBuffer>>();
const rotation = { room: 0, focus: 0 };
let nowPlaying: { mood: Mood; file: string | null; name: string | null } = { mood: "off", file: null, name: null };

function ensure(): { a: AudioContext; b: Buses } | null {
  if (!ctx) {
    try { ctx = new AudioContext(); } catch { return null; }
    const mk = () => { const g = ctx!.createGain(); return g; };
    buses = { master: mk(), music: mk(), ambience: mk(), sfx: mk() };
    buses.music.connect(buses.master); buses.ambience.connect(buses.master); buses.sfx.connect(buses.master); buses.master.connect(ctx.destination);
    applyLevels();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return { a: ctx, b: buses! };
}

function applyLevels() {
  if (!ctx || !buses) return;
  const t = ctx.currentTime, k = 0.25;
  const master = cfg.muted ? 0 : cfg.volume;
  buses.master.gain.setTargetAtTime(master, t, k);
  buses.music.gain.setTargetAtTime(cfg.quiet ? 0 : cfg.music, t, k);
  buses.ambience.gain.setTargetAtTime(cfg.quiet ? Math.min(cfg.ambience, 0.3) * 0.5 : cfg.ambience, t, k);
  buses.sfx.gain.setTargetAtTime(cfg.quiet ? 0 : cfg.effects, t, k);
}

export function configureAudio(o: Partial<AudioConfig>) {
  const musicChanged = (o.roomTrack !== undefined && o.roomTrack !== cfg.roomTrack) || (o.focusTrack !== undefined && o.focusTrack !== cfg.focusTrack);
  const ambienceChanged = o.ambienceTrack !== undefined && o.ambienceTrack !== cfg.ambienceTrack;
  Object.assign(cfg, o);
  applyLevels();
  // a changed track choice takes effect at once; a volume change leaves the playing track alone, and a new ambience leaves
  // the music alone (it used to restart the mood, which moved a rotating music choice on)
  if (musicChanged && mood !== "off") void startMood(mood, true);
  else if (ambienceChanged && mood === "room") swap("ambience", roomAmbience(), 1);
}

/** Decoded buffers kept for reuse. Each loop decodes to 37-40 MB (96-105 s, stereo float at 48 kHz), so three are kept:
 *  the current music, the current ambience and one spare. Whatever a slot is playing or still loading is never evicted. */
const CACHE_MAX = 3;
const wanted: { music: string | null; ambience: string | null } = { music: null, ambience: null };

/** Which cached file to drop, least recently used first, never a pinned one; null when everything is pinned. Pure: unit-tested. */
export function evictionVictim(keysOldestFirst: string[], pinned: Set<string>, max = CACHE_MAX): string | null {
  if (keysOldestFirst.length <= max) return null;
  return keysOldestFirst.find((k) => !pinned.has(k)) ?? null;
}

async function load(file: string): Promise<AudioBuffer> {
  let p = cache.get(file);
  if (p) { cache.delete(file); cache.set(file, p); return p; }   // a hit makes it the most recently used
  const a = ctx!;
  const mine = fetch(`${BASE}${file}.opus`).then((r) => { if (!r.ok) throw new Error(`${file}: ${r.status}`); return r.arrayBuffer(); }).then((b) => a.decodeAudioData(b));
  p = mine;
  cache.set(file, mine);
  mine.catch(() => { if (cache.get(file) === mine) cache.delete(file); });   // a failure removes only its own entry, never a newer retry
  const pinned = new Set([file, wanted.music, wanted.ambience, musicNow?.key, ambNow?.key].filter((k): k is string => !!k));
  for (let v = evictionVictim([...cache.keys()], pinned); v; v = evictionVictim([...cache.keys()], pinned)) cache.delete(v);
  return p;
}

function swap(slot: "music" | "ambience", file: string | null, level: number) {
  const e = ensure(); if (!e) return;
  const { a, b } = e;
  const prev = slot === "music" ? musicNow : ambNow;
  if (prev?.key === file) return;
  const tok = ++reqTok[slot];
  wanted[slot] = file;
  const t = a.currentTime;
  if (prev) { prev.gain.gain.cancelScheduledValues(t); prev.gain.gain.setValueAtTime(prev.gain.gain.value, t); prev.gain.gain.linearRampToValueAtTime(0, t + FADE); prev.src.stop(t + FADE + 0.1); }
  if (slot === "music") musicNow = null; else ambNow = null;
  if (!file) return;
  void load(file).then((buf) => {
    if (tok !== reqTok[slot] || (slot === "music" ? musicNow : ambNow) || !ctx) return;       // a newer request already won
    const src = a.createBufferSource(); src.buffer = buf; src.loop = true;
    const g = a.createGain(); g.gain.setValueAtTime(0, a.currentTime); g.gain.linearRampToValueAtTime(level, a.currentTime + FADE);
    src.connect(g).connect(slot === "music" ? b.music : b.ambience); src.start();
    const rec = { key: file, src, gain: g };
    if (slot === "music") musicNow = rec; else ambNow = rec;
  }).catch(() => undefined);
}

async function startMood(m: Mood, reselect = false) {
  mood = m;
  if (m === "off") {
    swap("music", null, 1); swap("ambience", null, 1); nowPlaying = { mood: "off", file: null, name: null }; return;
  }
  const e = ensure(); if (!e) return;
  const list = TRACKS[m], choice = m === "room" ? cfg.roomTrack : cfg.focusTrack;
  let idx: number;
  if (choice === "auto") {
    if (!reselect || nowPlaying.mood !== m) { idx = rotation[m]; rotation[m] = (rotation[m] + 1) % list.length; }   // a new visit moves on to the next variation
    else idx = (rotation[m] + list.length - 1) % list.length;
  }
  else idx = Math.max(0, Math.min(list.length - 1, Number(choice) - 1));
  const tr = list[idx]!;
  nowPlaying = { mood: m, file: tr.file, name: tr.name };
  swap("music", tr.file, 1);
  swap("ambience", m === "room" ? roomAmbience() : "roomtone", 1);
}

/** Room music while standing in the room, focus music while Journey OS is open; "off" stops everything. */
export function setMood(m: Mood) { if (m !== mood) void startMood(m); }
/** Settings audition: play one specific track now. */
export function auditionTrack(kind: "room" | "focus", n: number) { const tr = TRACKS[kind][n - 1]; if (!tr) return; nowPlaying = { mood: kind, file: tr.file, name: tr.name }; swap("music", tr.file, 1); }
/** Settings audition: play one room ambience now (it stays until the mood changes). */
export function auditionAmbience(id: string) { const a = AMBIENCES.find((x) => x.id === id); if (a && ensure()) swap("ambience", a.file, 1); }
export function nowPlayingTrack() { return nowPlaying; }

// ---- effects (synthesised) ----
function sfx(): { a: AudioContext; out: GainNode } | null {
  if (cfg.muted || cfg.quiet || cfg.volume <= 0 || cfg.effects <= 0) return null;
  const e = ensure(); return e ? { a: e.a, out: e.b.sfx } : null;
}
function tone(a: AudioContext, out: GainNode, freq: number, start: number, dur: number, gain: number, type: OscillatorType = "sine") {
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, a.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, a.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(out);
  o.start(a.currentTime + start);
  o.stop(a.currentTime + start + dur + 0.02);
}

export function playSound(kind: "type" | "boot" | "click" | "step" | "reward" | "levelup") {
  audioStats.requested++;
  const s = sfx();
  if (!s) return;
  audioStats.played++;
  const { a, out } = s;
  if (kind === "type") {
    for (let i = 0; i < 6; i++) tone(a, out, 1800 + Math.random() * 500, i * 0.17 + Math.random() * 0.04, 0.03, 0.05, "square");
  } else if (kind === "boot") {
    [392, 523, 659, 784].forEach((f, i) => tone(a, out, f, i * 0.12, 0.35, 0.09, "triangle"));
  } else if (kind === "click") {
    tone(a, out, 900, 0, 0.04, 0.05, "square");
  } else if (kind === "reward") {
    [523, 659, 784].forEach((f, i) => tone(a, out, f, i * 0.09, 0.5, 0.08, "triangle"));
    tone(a, out, 1568, 0.3, 0.7, 0.04, "sine");
  } else if (kind === "levelup") {
    [392, 494, 587, 784, 988].forEach((f, i) => tone(a, out, f, i * 0.1, 0.6, 0.08, "triangle"));
  }
}

/** Mixer snapshot for tests: the four levels, the mood and the chosen files (not what is audible). */
export function mixerState() {
  const lv = (g?: GainNode) => (g ? Math.round(g.gain.value * 1000) / 1000 : null);
  return {
    ctx: ctx?.state ?? "none", mood, nowPlaying, config: { ...cfg },
    buses: { master: lv(buses?.master), music: lv(buses?.music), ambience: lv(buses?.ambience), sfx: lv(buses?.sfx) },
    music: musicNow?.key ?? null, ambience: ambNow?.key ?? null,
  };
}

// WebView2 starts audio contexts suspended until the first gesture: resume on the first one.
if (typeof window !== "undefined") {
  const unlock = () => { if (ctx?.state === "suspended") void ctx.resume(); };
  window.addEventListener("pointerdown", unlock, { capture: true });
  window.addEventListener("keydown", unlock, { capture: true });
}

if (import.meta.env.VITE_TEST === "1") {
  (window as unknown as { __journeyAudio: unknown }).__journeyAudio = { stats: audioStats, play: playSound, state: () => ctx?.state ?? "none", mixer: mixerState,
    /** suspend or resume the audio context, to measure what audio rendering costs (V2-R5 profiling) */
    suspend: (on: boolean) => (on ? ctx?.suspend() : ctx?.resume()) };
}
