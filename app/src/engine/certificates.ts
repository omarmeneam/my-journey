import type { ShelfSlot } from "./progression";

/** The database stores UTC ("YYYY-MM-DD HH:MM:SS"); people read dates in their own day. */
export function utcStampToLocalDay(stamp: string): string {
  const d = new Date(stamp.replace(" ", "T") + "Z");
  if (Number.isNaN(d.getTime())) return stamp.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A certificate is a plain statement of work finished inside the app. It is not a qualification and says so. */
export interface Certificate {
  campaignId: string;
  title: string;
  /** Date (YYYY-MM-DD, in the owner's own time zone) of the last required task. */
  completedOn: string;
  assessed: number;
  selfAssessed: number;
  /** The wording, line by line, exactly as it is drawn and exported. */
  lines: string[];
}

export const NON_ACCREDITED = "Not an accredited qualification. The app issues it to its owner; it is not evidence for anyone else.";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function certificates(shelf: readonly ShelfSlot[]): Certificate[] {
  const out: Certificate[] = [];
  for (const s of shelf) {
    if (!s.completed || !s.completedAt) continue;
    const completedOn = utcStampToLocalDay(s.completedAt);
    const lines = [
      "Certificate of completion",
      s.title,
      `Every required task (${s.tasksRequired}) was completed in My Journey; the last on ${completedOn}.`,
      `${plural(s.assessed, "task was", "tasks were")} checked by the app (code run against its tests, or a knowledge check).`,
      s.selfAssessed > 0
        ? `${plural(s.selfAssessed, "task was", "tasks were")} self-assessed: marked done by the owner, not checked by the app.`
        : "No task was self-assessed.",
      NON_ACCREDITED,
    ];
    out.push({ campaignId: s.campaignId, title: s.title, completedOn, assessed: s.assessed, selfAssessed: s.selfAssessed, lines });
  }
  return out;
}

/** Break text into lines no wider than `max` characters (the canvas measures real widths; this is the fallback and the test hook). */
export function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + w).length > max) { out.push(line); line = w; } else line = line ? line + " " + w : w;
  }
  if (line) out.push(line);
  return out;
}
