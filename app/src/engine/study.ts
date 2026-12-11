/** Study tools: types mirroring src-tauri/src/study.rs, report builders and the Mentor's fixed rules. Pure and unit-tested. */
import type { Overview, RoadmapSettings } from "./progression";
import { totalWeeks, weekInfo } from "./progression";
import { lessonTitle } from "./titles";

export interface ActiveTimer {
  id: number; startedAt: string; label: string; campaignId: string | null; taskId: string | null; paused: boolean;
  activeSeconds: number; idleSeconds: number; lockedSeconds: number; state: "active" | "idle" | "locked" | "paused";
}
export interface Session {
  id: number; day: string; startedAt: string; label: string; campaignId: string | null; taskId: string | null;
  source: "observed" | "manual"; activeSeconds: number; idleSeconds: number; lockedSeconds: number; edited: boolean; open: boolean;
}
export interface DayTotals {
  day: string; observedSeconds: number; manualSeconds: number; sessions: number; tasksCompleted: number; attempts: number; meaningfulAttempts: number;
}
export interface Note { id: number; campaignId: string; chapterId: string | null; kind: "note" | "snippet"; title: string; body: string; updatedAt: string }
export interface PlanItem { id: number; day: string; title: string; minutes: number; campaignId: string | null; taskId: string | null; status: "planned" | "done" | "dropped" }

/** Local calendar day as YYYY-MM-DD (never the UTC day). */
export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export function fmtDuration(seconds: number): string {
  const m = Math.round(Math.max(0, seconds) / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
export const fmtClock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export const studySeconds = (d: DayTotals) => d.observedSeconds + d.manualSeconds;

export interface WeekTotals { seconds: number; observedSeconds: number; manualSeconds: number; studyDays: number; tasksCompleted: number; meaningfulAttempts: number }
export function totals(days: DayTotals[]): WeekTotals {
  return days.reduce<WeekTotals>(
    (t, d) => ({ seconds: t.seconds + studySeconds(d), observedSeconds: t.observedSeconds + d.observedSeconds, manualSeconds: t.manualSeconds + d.manualSeconds, studyDays: t.studyDays + (studySeconds(d) > 0 ? 1 : 0), tasksCompleted: t.tasksCompleted + d.tasksCompleted, meaningfulAttempts: t.meaningfulAttempts + d.meaningfulAttempts }),
    { seconds: 0, observedSeconds: 0, manualSeconds: 0, studyDays: 0, tasksCompleted: 0, meaningfulAttempts: 0 },
  );
}
/** `days` is oldest first: the last 7 are this week, the 7 before them last week. */
export function lastTwoWeeks(days: DayTotals[]): { thisWeek: WeekTotals; lastWeek: WeekTotals } {
  return { thisWeek: totals(days.slice(-7)), lastWeek: totals(days.slice(-14, -7)) };
}

const csvCell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
export function csvDays(days: DayTotals[]): string {
  const head = ["day", "observed_minutes", "manual_minutes", "sessions", "tasks_completed", "attempts", "meaningful_attempts"];
  const rows = days.map((d) => [d.day, Math.round(d.observedSeconds / 60), Math.round(d.manualSeconds / 60), d.sessions, d.tasksCompleted, d.attempts, d.meaningfulAttempts]);
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

/** A plain-language report. Time is split into measured and typed, so the two are never mixed up. */
export function reportMarkdown(title: string, days: DayTotals[], sessions: Session[]): string {
  const t = totals(days);
  const lines = [
    `# ${title}`, "",
    `Period: ${days[0]?.day ?? "-"} to ${days[days.length - 1]?.day ?? "-"} (${days.length} days)`, "",
    `- Study time: ${fmtDuration(t.seconds)} on ${t.studyDays} day${t.studyDays === 1 ? "" : "s"} (measured by the timer: ${fmtDuration(t.observedSeconds)}; typed in by hand: ${fmtDuration(t.manualSeconds)})`,
    `- Tasks completed: ${t.tasksCompleted}`,
    `- Meaningful attempts: ${t.meaningfulAttempts}`, "",
    "## Day by day", "", "| Day | Study time | Tasks | Attempts |", "| --- | --- | --- | --- |",
    ...days.map((d) => `| ${d.day} | ${fmtDuration(studySeconds(d))} | ${d.tasksCompleted} | ${d.attempts} |`), "",
    "## Sessions", "",
    ...(sessions.length === 0 ? ["No sessions in this period."] : sessions.map((s) => `- ${s.day}: ${fmtDuration(s.activeSeconds)} ${s.source === "manual" ? "(typed in)" : "(measured)"}${s.edited ? " (edited)" : ""}${s.label ? `: ${s.label}` : ""}`)),
    "", "Measured time counts only while the timer ran and you were using the computer: idle and locked time is kept apart. Nothing here earns XP.", "",
  ];
  return lines.join("\n");
}

// ---------- the Mentor ----------

export interface Advice { id: string; title: string; body: string; tone: "next" | "info" | "care"; action?: "study" | "read" | "video" | "plan" | "quiz" | "timer"; target?: { campaignId: string; taskId: string };
  /** Changes to the owner's roadmap settings that one click applies. The Mentor only offers them. */
  options?: { label: string; set: [string, string][] }[] }
export interface MentorInput { overview: Overview | null; roadmap: RoadmapSettings; now: Date; days: DayTotals[]; missed: PlanItem[]; timerRunning: boolean; daysKnown?: boolean }

export const MENTOR_LIMITS =
  "The Mentor follows fixed rules written in this app. It is not an AI: it cannot read your code or your notes, it only looks at counts (attempts, hints, study minutes, your plan). Treat it as a prompt to think, not as a verdict.";

export function mentorAdvice(i: MentorInput): Advice[] {
  const out: Advice[] = [];
  const week = weekInfo(i.roadmap, i.now);
  const rec = i.overview?.recommended ?? null;
  if (rec) {
    if (rec.step === "read") {
      out.push({ id: "next-step", tone: "next", action: "read", title: `Next step: read chapter ${rec.chapterNumber}, ${rec.chapterTitle}`, body: `Then mark it read. ${rec.reason}` });
    } else if (rec.step === "watch" && rec.stepSupplementary) {
      out.push({ id: "next-step", tone: "next", action: "video", title: `Next step: supplementary lesson ${lessonTitle(rec.stepTitle)}`, body: `Every required step of this part is done. ${rec.reason}` });
    } else if (rec.step === "watch") {
      out.push({ id: "next-step", tone: "next", action: "video", title: `Next step: watch ${lessonTitle(rec.stepTitle)}`, body: `Chapter ${rec.chapterNumber}, ${rec.chapterTitle}. A video is only counted once you mark it watched. ${rec.reason}` });
    } else {
      out.push({ id: "next-step", tone: "next", action: "study", title: `Next step: ${rec.taskTitle}`, body: `Chapter ${rec.chapterNumber}, ${rec.chapterTitle}, book page ${rec.printedPage}${rec.xp ? `, ${rec.xp} XP` : ""}. ${rec.reason}` });
    }
  } else if (i.overview && i.overview.campaigns.length > 0) {
    out.push({ id: "all-done", tone: "info", title: "Nothing is waiting", body: "Every unit is complete: reading marked, required videos watched, required challenges done, supplementary lessons watched. Pick an optional task, review with a practice quiz, or revisit an earlier chapter." });
  }
  if (week.isRestDay) out.push({ id: "rest-day", tone: "care", title: "Today is your rest day", body: "Resting is part of the plan. Anything you do today is a bonus, and nothing is owed." });
  if (i.missed.length > 0) {
    out.push({ id: "catch-up", tone: "care", action: "plan", title: `${i.missed.length} planned item${i.missed.length === 1 ? "" : "s"} from earlier days`, body: "These are not penalties. Move them to a day that works, mark them done if you did them, or drop them in the Calendar." });
  }
  const t = totals(i.days.slice(-7));
  const target = i.roadmap.hoursPerWeek * 3600;
  if (i.daysKnown !== false && (week.state === "running" || week.state === "unset")) {
    if (t.seconds === 0 && !week.isRestDay) {
      out.push({ id: "restart", tone: "care", action: "timer", title: "No study time recorded in the last 7 days", body: "Start small: one 25-minute session on the next step is a good restart. The timer only counts while you are using the computer." });
    } else if (t.seconds >= target) {
      out.push({ id: "on-pace", tone: "info", title: "You have reached your weekly hours", body: `${fmtDuration(t.seconds)} in the last 7 days against a plan of ${i.roadmap.hoursPerWeek} h. Rest is allowed.` });
    } else if (t.seconds > 0) {
      out.push({ id: "pace", tone: "info", title: `${fmtDuration(t.seconds)} in the last 7 days`, body: `Your plan is ${i.roadmap.hoursPerWeek} h a week. There is no catch-up debt: the plan only guides, and the days you studied are what count.` });
    }
  }
  if (i.daysKnown !== false && week.state === "running" && (week.week ?? 0) >= 3 && !week.isRestDay) {
    const prev = totals(i.days.slice(-14, -7)).seconds;
    if (t.seconds < target / 2 && prev < target / 2) {
      const options: NonNullable<Advice["options"]> = [];
      if (i.roadmap.shiftWeeks < 52) options.push({ label: "Slide the plan back one week", set: [["roadmap.shiftWeeks", String(i.roadmap.shiftWeeks + 1)]] });
      const lighter = Math.max(4, Math.round(i.roadmap.hoursPerWeek * 0.7));
      if (lighter < i.roadmap.hoursPerWeek) options.push({ label: `Plan ${lighter} hours a week`, set: [["roadmap.hoursPerWeek", String(lighter)]] });
      if (options.length > 0) out.push({ id: "adjust-plan", tone: "care", title: "Two light weeks in a row", body: "That happens: work, family and tiredness are real. The plan can bend instead of the weeks piling up. Pick a change, or leave it as it is.", options });
    }
  }
  if (week.state === "past") {
    out.push({ id: "plan-over", tone: "info", title: `The ${totalWeeks(i.roadmap.phases)} weeks are over`, body: "Your progress is kept. You can start the same plan again from today, or import a new plan in the Roadmap.", options: [{ label: "Start again from today", set: [["roadmap.shiftWeeks", "0"], ["roadmap.startDate", localDay(i.now)]] }] });
  }
  if (i.overview) {
    const rows = i.overview.campaigns.flatMap((c) => c.chapters.flatMap((ch) => ch.tasks.map((t) => ({ c, ch, t }))));
    const stuck = rows.filter(({ t }) => (t.status === "in-progress" || t.status === "not-started") && t.playable && t.attempts >= 5);
    for (const { c, ch, t } of stuck.slice(0, 2)) {
      out.push({
        id: `stuck-${t.id}`, tone: "care", action: "study", target: { campaignId: c.id, taskId: t.id },
        title: `${t.title}: ${t.attempts} attempts so far`,
        body: t.hintsUsed === 0
          ? `Hints are there to be used and cost no XP. Ask for the first one, or reread chapter ${ch.number} page ${t.printedPage} before the next try.`
          : `You have used ${t.hintsUsed} hint${t.hintsUsed === 1 ? "" : "s"}. Try explaining the task out loud in your own words, then reread chapter ${ch.number}; a lesson video for the chapter may help.`,
      });
    }
    const leaned = rows.filter(({ t }) => (t.status === "completed" || t.status === "self-assessed") && t.hintsUsed >= 3);
    if (leaned.length > 0) out.push({ id: "revisit", tone: "info", action: "quiz", title: `${leaned.length} finished task${leaned.length === 1 ? "" : "s"} needed several hints`, body: `Worth a second look later without hints: ${leaned.slice(0, 3).map(({ t }) => t.title).join(", ")}.` });
    const selfAssessed = rows.filter(({ t }) => t.status === "self-assessed").length;
    if (selfAssessed > 0) out.push({ id: "self-assessed", tone: "info", title: `${selfAssessed} task${selfAssessed === 1 ? "" : "s"} marked done by yourself`, body: "These were not checked by a grader, so the app cannot vouch for them. Be honest with yourself about how well you could redo them." });
    if (rows.some(({ t }) => t.kind === "knowledge-check" && (t.status === "completed" || t.status === "self-assessed"))) {
      out.push({ id: "quiz", tone: "info", action: "quiz", title: "Practice quiz", body: "A few questions from knowledge checks you already finished. It is practice only: no XP, no record." });
    }
  }
  if (i.timerRunning) out.push({ id: "timer-running", tone: "info", title: "The study timer is running", body: "Stop it when you finish, so the session is saved." });
  return out;
}

/** Optional Pomodoro: whole seconds of active time left in the current work block (0 means a break is due). */
export const pomodoroLeft = (activeSeconds: number, blockStartedAt: number, workMinutes: number) => Math.max(0, workMinutes * 60 - Math.max(0, activeSeconds - blockStartedAt));
export const POMODORO: Record<string, { work: number; rest: number } | undefined> = { "25/5": { work: 25, rest: 5 }, "50/10": { work: 50, rest: 10 } };
