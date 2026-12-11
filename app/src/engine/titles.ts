import type { Overview } from "./progression";

/** Playlist lesson titles often start with the series name ("Series: Lesson"). Short labels drop it, but only when the data
 *  shows it is a series prefix: shared by at least 3 lessons and by most of a campaign's lessons. A one-off "Topic: Part 2"
 *  is never cut. Pure and unit-tested. */
export function seriesPrefix(titles: string[]): string | null {
  const counts = new Map<string, number>();
  for (const t of titles) { const m = /^([^:]{2,48}):\s+\S/.exec(t); if (m) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1); }
  let best: [string, number] | null = null;
  for (const e of counts) if (!best || e[1] > best[1]) best = e;
  return best && best[1] >= 3 && best[1] >= titles.length * 0.6 ? best[0] : null;
}

export function stripSeries(title: string, prefixes: Iterable<string>): string {
  for (const p of prefixes) if (title.startsWith(p + ":")) { const rest = title.slice(p.length + 1).trim(); if (rest) return rest; }
  return title;
}

// The series prefixes of the campaigns in the current overview (set by useOverview), so every label shortens the same way.
const known = new Set<string>();
export function learnSeries(o: Overview) {
  known.clear();
  for (const c of o.campaigns) { const p = seriesPrefix(c.chapters.flatMap((ch) => ch.lessons.map((l) => l.title))); if (p) known.add(p); }
}
/** A lesson title without its campaign's series prefix. */
export const lessonTitle = (t: string) => stripSeries(t, known);
