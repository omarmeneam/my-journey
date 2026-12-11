/** Campaign manifest types (mirror of src-tauri/src/campaign.rs) and the pure helpers built on them. */

export type TaskKind = "knowledge-check" | "challenge" | "boss" | "core-game" | "expansion";
export type Verification = "verified" | "inferred" | "unverified";
export type Adapter = "knowledge" | "setup" | "console-io" | "source-check" | "unit-test" | "manual-rubric" | "free-form" | "unmapped";

export interface Level { rank: number; cumulativeXp: number }
export interface Part { id: string; title: string }
export interface Chapter {
  id: string; partId: string; number: string; title: string;
  printedStart: number; printedEnd: number; endDerived?: boolean; skill?: string;
}
export interface Task {
  id: string; chapterId: string; title: string; kind: TaskKind; printedPage: number;
  bookXp: number | null; required: boolean; prerequisites: string[];
  assessment: { adapter: Adapter; params?: unknown }; verification: Verification; note?: string;
}
export interface Lesson {
  id: string; chapterIds: string[]; title: string; videoId: string; playlistId?: string; durationText?: string;
  titleVerified: boolean; mapping: Verification;
}
export interface Campaign {
  schema: string; id: string; version: number; title: string; description?: string;
  book: { title: string; edition?: string; pdfPages: number; pageOffset: number };
  levels: Level[]; parts: Part[]; chapters: Chapter[]; tasks: Task[]; lessons?: Lesson[];
}
export interface CampaignSummary {
  id: string; version: number; title: string; chapters: number; tasks: number;
  knownXp: number; unknownXpTasks: number; unverifiedTasks: number;
}

/** PDF page number for a printed page (PDF page = printed page + offset). */
export const pdfPageOf = (c: Pick<Campaign, "book">, printed: number): number => printed + c.book.pageOffset;
export const printedPageOf = (c: Pick<Campaign, "book">, pdf: number): number => pdf - c.book.pageOffset;

/** Human label for a PDF page: "p. 14" for book pages, or "front matter" / "back matter" outside any chapter range. */
export function pageLabel(c: Campaign, pdf: number): string {
  const printed = printedPageOf(c, pdf);
  return printed >= 1 ? `p. ${printed}` : `front matter (PDF ${pdf})`;
}

export function chapterAtPdfPage(c: Campaign, pdf: number): Chapter | null {
  const printed = printedPageOf(c, pdf);
  return c.chapters.find((ch) => printed >= ch.printedStart && printed <= ch.printedEnd) ?? null;
}

/** Highest rank whose cumulative XP threshold has been reached. */
export function rankForXp(levels: readonly Level[], xp: number): number {
  let rank = levels[0]?.rank ?? 1;
  for (const l of levels) if (xp >= l.cumulativeXp) rank = l.rank;
  return rank;
}

export interface XpTotals { known: number; unknownTasks: number; tasks: number }

/** XP the tracker shows, never guessing: unknown values are counted separately. */
export function xpTotals(tasks: readonly Task[]): XpTotals {
  return {
    known: tasks.reduce((s, t) => s + (t.bookXp ?? 0), 0),
    unknownTasks: tasks.filter((t) => t.bookXp === null).length,
    tasks: tasks.length,
  };
}

export function tasksOfChapter(c: Campaign, chapterId: string): Task[] {
  return c.tasks.filter((t) => t.chapterId === chapterId).sort((a, b) => a.printedPage - b.printedPage);
}

export function chaptersOfPart(c: Campaign, partId: string): Chapter[] {
  return c.chapters.filter((ch) => ch.partId === partId).sort((a, b) => a.printedStart - b.printedStart);
}

export function tasksOfPart(c: Campaign, partId: string): Task[] {
  const ids = new Set(chaptersOfPart(c, partId).map((ch) => ch.id));
  return c.tasks.filter((t) => ids.has(t.chapterId));
}

/** Parse a user-typed page: "p14" or "14" = printed, "pdf 36" or "#36" = PDF page. Returns the PDF page or null. */
export function parsePageInput(c: Campaign | null, text: string, numPages: number): number | null {
  const t = text.trim().toLowerCase();
  const asPdf = /^(?:pdf\s*|#\s*)(\d{1,5})$/.exec(t);
  const asPrinted = /^(?:p\.?\s*)?(\d{1,5})$/.exec(t);
  let pdf: number;
  if (asPdf?.[1]) pdf = Number(asPdf[1]);
  else if (asPrinted?.[1]) pdf = c ? pdfPageOf(c, Number(asPrinted[1])) : Number(asPrinted[1]);
  else return null;
  return pdf >= 1 && pdf <= numPages ? pdf : null;
}
