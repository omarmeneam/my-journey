import type { Recommended } from "../engine/progression";
import { lessonTitle } from "../engine/titles";

const VERB = { read: "Read", watch: "Watch", practice: "Practise" } as const;
const clean = lessonTitle;

/** One short line for the persistent objective chip and the Today card, built only from the Rust loop's current step. */
export function objectiveText(rec: Recommended | null): { short: string; long: string; verb: string; what: string } | null {
  if (!rec) return null;
  const verb = VERB[rec.step];
  const what = rec.step === "read" ? `chapter ${rec.chapterNumber}: ${rec.chapterTitle}` : clean(rec.step === "practice" ? rec.taskTitle : rec.stepTitle);
  if (rec.stepSupplementary) return { verb, what, short: `Ch ${rec.chapterNumber} · Watch · ${what} (supplementary)`, long: `Watch the supplementary lesson ${what}` };
  return { verb, what, short: `Ch ${rec.chapterNumber} · ${verb} · ${rec.step === "read" ? rec.chapterTitle : clean(rec.step === "practice" ? rec.taskTitle : rec.stepTitle)}`, long: `${verb} ${what}` };
}
