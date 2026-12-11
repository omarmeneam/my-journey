/** Roadmap gates and scheduling. Pure rules over the derived overview and the owner's roadmap settings; nothing is stored. */
import type { CampaignProgress, Overview, Phase, Recommended, RoadmapSettings } from "./progression";
import { isDone } from "./progression";

/** The first two parts of a book are its foundation block; the other parts are scheduled after it. */
export const FOUNDATION_PARTS = 2;

export interface Counts { done: number; total: number }

/** Required tasks that can be done in the app today (unverified tasks are not counted against anyone). */
function countRequired(c: CampaignProgress, parts: (id: string) => boolean): Counts {
  const tasks = c.chapters.filter((ch) => parts(ch.partId)).flatMap((ch) => ch.tasks).filter((t) => t.required && t.playable);
  return { done: tasks.filter((t) => isDone(t.status)).length, total: tasks.length };
}

export const foundationCounts = (c: CampaignProgress): Counts => {
  const ids = new Set(c.parts.slice(0, FOUNDATION_PARTS).map((p) => p.id));
  return countRequired(c, (id) => ids.has(id));
};
export const campaignCounts = (c: CampaignProgress): Counts => countRequired(c, () => true);
const complete = (n: Counts) => n.total > 0 && n.done >= n.total;

export type PhaseState =
  | { state: "active"; why: string }
  | { state: "open"; why: string }
  | { state: "locked"; why: string; progress?: Counts };

/** For each phase of the plan: active (its content can be studied), open (its gate is met but no campaign is assigned) or locked. */
export function phaseStates(overview: Overview | null, r: RoadmapSettings): PhaseState[] {
  const find = (id: string | undefined) => overview?.campaigns.find((c) => c.id === id) ?? null;
  const first = overview?.campaigns[0] ?? null;
  const out: PhaseState[] = [];
  r.phases.forEach((p, i) => {
    if (i === 0) { out.push({ state: "active", why: "Active now." }); return; }
    const prev = r.phases[i - 1]!;
    let met: boolean;
    let why: string;
    let progress: Counts | undefined;
    if (out[i - 1]!.state === "locked") {
      out.push({ state: "locked", why: `Unlocks after the earlier phases: ${prev.title} is still locked.` });
      return;
    }
    if (i === 1) {
      const n = first ? foundationCounts(first) : { done: 0, total: 0 };
      met = complete(n); progress = n;
      why = first ? `Unlocks when Parts 1 and 2 of ${first.title} are complete (${n.done} of ${n.total} required tasks).` : "Install the first campaign in the Library to start.";
    } else {
      const pc = find(r.phaseCampaigns[prev.id]);
      const n = pc ? campaignCounts(pc) : undefined;
      met = !!n && complete(n); progress = n;
      why = pc ? `Unlocks when ${prev.title} is complete (${n!.done} of ${n!.total} required tasks of ${pc.title}).` : `Unlocks after ${prev.title}, once a campaign is assigned to that phase and finished.`;
    }
    if (!met) { out.push({ state: "locked", why, progress }); return; }
    const own = find(r.phaseCampaigns[p.id]);
    out.push(own ? { state: "active", why: `Content: ${own.title}.` } : { state: "open", why: "The gate is met, but no campaign is assigned to this phase yet. Install one in the Library, then pick it here." });
  });
  return out;
}

export interface Scheduled { rec: Recommended | null; why: string }

/**
 * The next step: the foundation block first; then the first unlocked later phase that has a campaign with something to do; and
 * the book's remaining parts when no later phase has content to offer. Always a suggestion, never a lock.
 */
export function nextStep(overview: Overview | null, r: RoadmapSettings): Scheduled {
  if (!overview || overview.recommendations.length === 0) return { rec: null, why: "" };
  const states = phaseStates(overview, r);
  const first = overview.campaigns[0]!;
  const recFor = (id: string) => overview.recommendations.find((x) => x.campaignId === id) ?? null;
  const foundation = foundationCounts(first);
  const firstRec = recFor(first.id);
  if (firstRec && !complete(foundation) && foundation.total > 0) return { rec: firstRec, why: "Foundation block: Parts 1 and 2 come first." };
  for (let i = 1; i < r.phases.length; i++) {
    const st = states[i];
    const cid = r.phaseCampaigns[r.phases[i]!.id];
    const rec = st?.state === "active" && cid ? recFor(cid) : null;
    if (rec) return { rec, why: `Phase ${i + 1}, ${r.phases[i]!.title}.` };
  }
  if (firstRec) return { rec: firstRec, why: complete(foundation) ? "Foundation done. The book's later parts are scheduled next, because no later phase has content to study yet." : "" };
  return { rec: overview.recommendations[0] ?? null, why: "" };
}

/** The overview with its recommended task chosen by the roadmap schedule, so every screen shows the same next step. */
export function scheduled(overview: Overview | null, r: RoadmapSettings): Overview | null {
  if (!overview) return overview;
  const s = nextStep(overview, r);
  if (!s.rec) return overview;
  return { ...overview, recommended: s.why ? { ...s.rec, reason: `${s.why} ${s.rec.reason}` } : s.rec };
}

/** Phases as shown to the owner. */
export const phaseTitle = (p: Phase) => `Weeks ${p.weeks[0]}–${p.weeks[1]}: ${p.title}`;
