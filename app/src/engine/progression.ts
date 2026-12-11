/** Types for the derived progression overview (mirror of src-tauri/src/progression.rs) and the roadmap helpers. */
import type { TaskKind } from "./campaign";

export interface Rank { rank: number; xp: number; nextAtXp: number | null }
export interface Tier { tier: number; name: string; changes: string; nextAtXp: number | null }
export interface TaskRow {
  id: string; title: string; kind: TaskKind; xp: number | null; printedPage: number; required: boolean;
  verified: boolean; playable: boolean; status: "not-started" | "in-progress" | "completed" | "self-assessed";
  assisted: boolean; hintsUsed: number; attempts: number;
}
/** One unit = one chapter: reading, required videos and required challenges are tracked apart; it is complete only when all three are done. */
export interface UnitStatus {
  chapterId: string; readingDone: boolean; videosRequired: number; videosDone: number; videosDeferred: number;
  supplementaryTotal: number; supplementaryDone: number; challengesRequired: number; challengesDone: number;
  challengesPendingContent: number; challengesComplete: boolean; complete: boolean; practicedAhead: boolean;
}
export interface Outstanding { kind: "read" | "watch" | "practice"; id: string; title: string }
export interface CurrentStep { kind: "read" | "watch" | "practice"; chapterId: string; lessonId: string | null; taskId: string | null; title: string; outstanding: Outstanding[]; unit: UnitStatus; supplementary?: boolean }
export interface LoopTotals {
  unitsTotal: number; unitsComplete: number; readingTotal: number; readingDone: number; videosRequiredTotal: number; videosRequiredDone: number;
  videosDeferred: number; supplementaryTotal: number; supplementaryDone: number; challengesTotal: number; challengesDone: number;
  playlistAvailable: number; playlistWatched: number;
  /** Items the playlist reported but the audit could not identify: shown and labelled, never counted. */
  playlistUnresolved?: number;
}
export interface LessonRow {
  id: string; title: string; durationText: string | null; titleVerified: boolean; mapping: string; watched: boolean;
  role: "required" | "supplementary"; availability: "available" | "deferred"; playlistPosition: number | null; durationSeconds: number | null;
  /** Required in an earlier chapter; only listed here for review. */
  review: boolean; rationale: string | null;
}
export interface ChapterRow {
  id: string; partId: string; number: string; title: string; printedStart: number; printedEnd: number; pdfStart: number;
  tasks: TaskRow[]; lessons: LessonRow[]; unit: UnitStatus;
}
export interface PartRow {
  id: string; title: string; tasksTotal: number; tasksDone: number; tasksPendingContent: number; xpTotal: number; xpEarned: number;
}
export interface CampaignProgress { id: string; title: string; bookRank: Rank; bookXp: number; parts: PartRow[]; chapters: ChapterRow[]; current: CurrentStep | null; loopTotals: LoopTotals }
export interface RecLesson { id: string; title: string; durationText: string | null; watched: boolean; role: "required" | "supplementary"; deferred: boolean; review: boolean }
export interface Recommended {
  campaignId: string; campaignTitle: string; taskId: string; taskTitle: string; kind: TaskKind; chapterNumber: string;
  chapterTitle: string; printedPage: number; pdfPage: number; xp: number | null; reason: string; lessons: RecLesson[];
  /** What to do now (read, watch or practice). `taskId` is the unit's next challenge and is empty when the unit has none. */
  step: "read" | "watch" | "practice"; stepTitle: string; stepLessonId: string | null; chapterId: string; unit: UnitStatus; outstanding: Outstanding[];
  /** A supplementary lesson surfaced at the end of its part, before the next part starts (never blocks a unit). */
  stepSupplementary?: boolean;
}
export interface Skill {
  campaignId: string; name: string; chapters: string[]; prerequisite: string | null; tasksDone: number; tasksPlayable: number;
  tasksPendingContent: number; level: "none" | "started" | "solid" | "complete";
}
export interface Achievement { id: string; title: string; description: string; unlocked: boolean; unlockedAt: string | null }
export interface ShelfSlot {
  campaignId: string; title: string; completed: boolean; tasksDone: number; tasksRequired: number; tasksPendingContent: number;
  /** Date of the last required task, once the book is complete; how many required tasks the app checked and how many the owner self-assessed. */
  completedAt: string | null; assessed: number; selfAssessed: number;
}
export interface Overview {
  global: Rank; tier: Tier; bookXp: number; currency: number; campaigns: CampaignProgress[];
  recommended: Recommended | null; recommendations: Recommended[]; skills: Skill[]; achievements: Achievement[]; shelf: ShelfSlot[];
  /** Worn cosmetics by slot (accent, rug, wrist, hand, desk). */
  equipped: Record<string, string>;
}

export const isDone = (s: TaskRow["status"]) => s === "completed" || s === "self-assessed";

/** Progress inside a rank as 0..1 (1 when there is no next rank). */
export function rankFraction(prevAt: number, r: Rank): number {
  if (r.nextAtXp === null) return 1;
  const span = r.nextAtXp - prevAt;
  return span <= 0 ? 1 : Math.min(1, Math.max(0, (r.xp - prevAt) / span));
}

/** Global XP needed for `rank` (matches the Rust curve: 50 * (rank - 1)^2). */
export const globalRankThreshold = (rank: number) => 50 * Math.max(0, rank - 1) ** 2;

// ---------- roadmap ----------

export interface Phase {
  id: string; title: string; weeks: [number, number]; focus: string; resources: string; gate: string;
}

/** The initial 24-week plan from the product spec. Content for phases 2-7 is added only when the owner supplies the resources. */
export const DEFAULT_PHASES: Phase[] = [
  { id: "csharp", title: "C# foundations and object-oriented basics", weeks: [1, 6], focus: "The C# Player's Guide, 5th edition (Parts 1 and 2 first), with the Passionate Coders C# Fundamentals lessons.", resources: "Capstone: the Independent Access Request console project.", gate: "Active now." },
  { id: "algorithms", title: "Algorithms in C#", weeks: [7, 9], focus: "Grokking Algorithms, 2nd edition, with exercises done in C#. Targeted C# Advanced topics only as needed.", resources: "Practice: Library Management exercises.", gate: "Unlocks when Parts 1 and 2 of the Player's Guide are complete." },
  { id: "sql", title: "Databases and SQL", weeks: [10, 13], focus: "Head First SQL with Harvard CS50 SQL. SQLite first, then SQL Server.", resources: "Practice: the Student Management database.", gate: "Unlocks after the algorithms phase shows its skills." },
  { id: "aspnet", title: "ASP.NET Core", weeks: [14, 17], focus: "Passionate Coders ASP.NET Core for Beginners and Microsoft docs: HTTP, REST, dependency injection, EF Core, authentication.", resources: "Practice: a Task Management API.", gate: "Unlocks after the SQL phase shows its skills." },
  { id: "design", title: "Design patterns and architecture", weeks: [18, 20], focus: "Head First Design Patterns, 2nd edition, SOLID and pattern videos.", resources: "Practice: refactor the API and record architectural decisions.", gate: "Unlocks after the ASP.NET Core phase shows its skills." },
  { id: "practice", title: "Engineering practice", weeks: [21, 22], focus: "Software Engineering at Google, unit and integration tests, OWASP and code reviews.", resources: "Technical learning only.", gate: "Unlocks after the design phase shows its skills." },
  { id: "capstone", title: "Deployment and capstone", weeks: [23, 24], focus: "Deployment, a basic UI, containers, CI/CD, logging and monitoring.", resources: "Capstone: an independent Integration Testing Sandbox using synthetic data only.", gate: "Unlocks after the practice phase shows its skills." },
];

/** The built-in plan; an imported plan (settings key roadmap.plan) replaces it. */
export const PHASES = DEFAULT_PHASES;

export interface RoadmapSettings {
  startDate: string | null; hoursPerWeek: number; restDay: number | null;
  /** Whole weeks the plan has been slid back (a pause is not a failure). */
  shiftWeeks: number;
  phases: Phase[];
  /** Which installed campaign supplies the content of a phase (phase id to campaign id). */
  phaseCampaigns: Record<string, string>;
}

export const DEFAULT_ROADMAP: RoadmapSettings = { startDate: null, hoursPerWeek: 12, restDay: 5, shiftWeeks: 0, phases: DEFAULT_PHASES, phaseCampaigns: {} };

/** Weeks the plan spans (24 for the built-in plan). */
export const totalWeeks = (phases: Phase[]) => phases[phases.length - 1]?.weeks[1] ?? 24;

/** An imported plan, or the built-in one when none is stored or the stored text is not a valid plan (the backend checks it too). */
export function parsePlan(text: string | undefined): Phase[] {
  if (!text) return DEFAULT_PHASES;
  try {
    const v = JSON.parse(text) as { schema?: string; phases?: Array<{ id: string; title: string; weeks: [number, number]; focus?: string; resources?: string; gate?: string }> };
    if (v.schema !== "myjourney.plan.v1" || !Array.isArray(v.phases) || v.phases.length === 0) return DEFAULT_PHASES;
    return v.phases.map((p) => ({ id: String(p.id), title: String(p.title), weeks: [Number(p.weeks[0]), Number(p.weeks[1])], focus: String(p.focus ?? ""), resources: String(p.resources ?? ""), gate: String(p.gate ?? "") }));
  } catch { return DEFAULT_PHASES; }
}

/**
 * Move a phase one place earlier (delta -1) or later (+1). The first phase stays first (it is the foundation every gate counts from),
 * each phase keeps its length, and the weeks are laid out again from week 1 with no gaps. Returns null when the move is not allowed.
 */
export function movePhase(phases: readonly Phase[], index: number, delta: -1 | 1): Phase[] | null {
  const to = index + delta;
  if (index < 1 || to < 1 || index >= phases.length || to >= phases.length) return null;
  const order = [...phases];
  [order[index], order[to]] = [order[to]!, order[index]!];
  let week = 1;
  return order.map((p) => {
    const len = p.weeks[1] - p.weeks[0] + 1;
    const out: Phase = { ...p, weeks: [week, week + len - 1] };
    week += len;
    return out;
  });
}

export const planJson = (phases: Phase[]) => JSON.stringify({ schema: "myjourney.plan.v1", phases }, null, 2);

export function parseRoadmap(s: Record<string, string>): RoadmapSettings {
  const hours = Number(s["roadmap.hoursPerWeek"]);
  const rest = s["roadmap.restDay"];
  const shift = Number(s["roadmap.shiftWeeks"]);
  const phases = parsePlan(s["roadmap.plan"]);
  const phaseCampaigns: Record<string, string> = {};
  for (const p of phases) { const c = s[`roadmap.phaseCampaign.${p.id}`]; if (c) phaseCampaigns[p.id] = c; }
  return {
    shiftWeeks: Number.isInteger(shift) && shift >= 0 && shift <= 52 ? shift : 0,
    phases,
    phaseCampaigns,
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(s["roadmap.startDate"] ?? "") ? (s["roadmap.startDate"] ?? null) : null,
    hoursPerWeek: Number.isFinite(hours) && hours >= 1 && hours <= 40 ? hours : DEFAULT_ROADMAP.hoursPerWeek,
    restDay: rest === "none" ? null : rest !== undefined && /^[0-6]$/.test(rest) ? Number(rest) : DEFAULT_ROADMAP.restDay,
  };
}

const DAY = 86_400_000;
const localMidnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export function parseLocalDate(iso: string): Date {
  const [y = 1970, m = 1, d = 1] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export interface WeekInfo {
  /** before: the start date is in the future; running: inside the 24 weeks; past: the 24 weeks are over; unset: no start date chosen */
  state: "unset" | "before" | "running" | "past";
  week: number | null; daysUntilStart: number | null; phaseId: string | null; isRestDay: boolean;
  weekStart: Date | null; weekEnd: Date | null;
}

export function weekInfo(r: RoadmapSettings, today: Date): WeekInfo {
  const blank = { week: null, daysUntilStart: null, phaseId: null, weekStart: null, weekEnd: null };
  const now = localMidnight(today);
  const isRestDay = r.restDay !== null && now.getDay() === r.restDay;
  if (!r.startDate) return { state: "unset", ...blank, isRestDay };
  const start = parseLocalDate(r.startDate);
  start.setDate(start.getDate() + 7 * r.shiftWeeks);
  const total = totalWeeks(r.phases);
  const days = Math.round((now.getTime() - start.getTime()) / DAY);
  if (days < 0) return { state: "before", ...blank, daysUntilStart: -days, isRestDay };
  const week = Math.floor(days / 7) + 1;
  const addDays = (n: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + n); // calendar days, not 24-hour blocks (DST)
  const weekStart = addDays((week - 1) * 7);
  if (week > total) return { state: "past", ...blank, week, weekStart, weekEnd: addDays((week - 1) * 7 + 6), isRestDay };
  const phase = r.phases.find((p) => week >= p.weeks[0] && week <= p.weeks[1]) ?? null;
  return { state: "running", week, daysUntilStart: null, phaseId: phase?.id ?? null, weekStart, weekEnd: addDays((week - 1) * 7 + 6), isRestDay };
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Hours per study day when the week has `restDay` off (informational: the plan is guidance, not a quota). */
export const hoursPerStudyDay = (hours: number, restDay: number | null) => hours / (restDay === null ? 7 : 6);
