export type DayPhase = "night" | "dawn" | "day" | "dusk";

export interface Ambience {
  phase: DayPhase;
  /** Overlay colour multiplied over the room (0xRRGGBB) and its opacity. */
  tint: number;
  tintAlpha: number;
  /** 0 = window shows dark night sky, 1 = full daylight. */
  daylight: number;
  /** How strongly the warm desk lamp and monitors should glow (0..1). */
  lampGlow: number;
}

function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
function lerpColor(a: number, b: number, t: number) {
  const ch = (c: number, s: number) => (c >> s) & 255;
  const r = Math.round(lerp(ch(a, 16), ch(b, 16), t));
  const g = Math.round(lerp(ch(a, 8), ch(b, 8), t));
  const bl = Math.round(lerp(ch(a, 0), ch(b, 0), t));
  return (r << 16) | (g << 8) | bl;
}

// Keyframes by local hour (24h): [hour, tint, alpha, daylight, lampGlow]
const KEYS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0, 0x101a3a, 0.5, 0, 1],
  [5, 0x101a3a, 0.48, 0, 1],
  [7, 0xe9a46a, 0.2, 0.55, 0.6],
  [10, 0xffffff, 0, 1, 0.15],
  [16, 0xffffff, 0, 1, 0.15],
  [18, 0xf08a4b, 0.22, 0.6, 0.6],
  [20, 0x1a2350, 0.4, 0.1, 0.9],
  [24, 0x101a3a, 0.5, 0, 1],
];

export function phaseOf(hour: number): DayPhase {
  if (hour >= 5 && hour < 8) return "dawn";
  if (hour >= 8 && hour < 17) return "day";
  if (hour >= 17 && hour < 20) return "dusk";
  return "night";
}

/** Ambience for a local time (hours 0..24, fractional). Real local clock drives the room. */
export function ambienceAt(hour: number): Ambience {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && h >= KEYS[i + 1]![0]) i++;
  const a = KEYS[i]!, b = KEYS[i + 1]!;
  const t = (h - a[0]) / (b[0] - a[0]);
  return {
    phase: phaseOf(h),
    tint: lerpColor(a[1], b[1], t),
    tintAlpha: lerp(a[2], b[2], t),
    daylight: lerp(a[3], b[3], t),
    lampGlow: lerp(a[4], b[4], t),
  };
}

export function localHour(d: Date = new Date()): number {
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}
