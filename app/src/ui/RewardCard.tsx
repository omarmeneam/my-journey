import { useEffect, useRef, useState } from "react";
import type { Overview } from "../engine/progression";
import { playSound } from "../audio";
import { Icon } from "./icons";

/**
 * One reward moment, built only from what the ledgers already changed. `major` = rank up, a unit closed, an achievement unlocked or a
 * workstation upgrade (stage): shown as a larger centred card; anything else (XP and coins) is a small slip in the corner.
 */
export interface RewardEvent { id: number; xp: number; coins: number; rankUp: number | null; units: number; achievements: string[]; stageUp: number | null; major: boolean; ora: string }

/** ORA is rule-based: a fixed set of short lines, picked by the size of the event. It reacts to numbers the ledgers already hold. */
function oraLine(e: Omit<RewardEvent, "ora" | "id" | "major">): string {
  if (e.stageUp) return "The desk has changed. Earned, not bought: the record says so.";
  if (e.achievements.length) return `${e.achievements[0]}. On the wall of record, where it belongs.`;
  if (e.rankUp) return `Rank ${e.rankUp}. The ledger agrees with you. Do not let it go to your head.`;
  if (e.units > 0) return "Unit closed: reading, lessons and challenges all on the record. That is the whole loop.";
  if (e.xp >= 100) return "A large entry. Logged, checked and counted once.";
  return "Logged. The workshop keeps the record whether or not you are watching.";
}

export type Totals = ReturnType<typeof totals>;
export const totals = (o: Overview) => ({
  xp: o.global.xp, rank: o.global.rank, coins: o.currency,
  units: o.campaigns.reduce((n, c) => n + c.chapters.filter((ch) => ch.unit?.complete).length, 0),
  achieved: new Set(o.achievements.filter((a) => a.unlocked).map((a) => a.id)), titles: new Map(o.achievements.map((a) => [a.id, a.title])), stage: o.tier.tier,
});

/** What changed between two snapshots of the ledgers, or null when nothing worth a reward did. Pure: unit-tested. */
export function diffReward(p: Totals, t: Totals): Omit<RewardEvent, "id"> | null {
  const xp = t.xp - p.xp, coins = t.coins - p.coins, units = t.units - p.units;
  const achievements = [...t.achieved].filter((a) => !p.achieved.has(a)).map((a) => t.titles.get(a) ?? a);
  const stageUp = t.stage > p.stage ? t.stage : null;
  if (xp <= 0 && coins <= 0 && units <= 0 && !achievements.length && !stageUp) return null;
  const base = { xp: Math.max(0, xp), coins: Math.max(0, coins), rankUp: t.rank > p.rank ? t.rank : null, units: Math.max(0, units), achievements, stageUp };
  return { ...base, major: !!(base.rankUp || base.units || achievements.length || stageUp), ora: oraLine(base) };
}

/** Baseline for the reward diff. `epoch` changes when the profile is replaced (a save import): the overview loaded before the
 *  change is ignored and the first one after it becomes the new baseline, so restoring a save never looks like a reward. */
export interface RewardBaseline { totals: Totals | null; epoch: number; stale: object | null }
/** `onScreen` is the overview already shown when the tracker starts: it may be stale (the OS refreshes it on mount), so it is
 *  skipped and the refreshed one becomes the silent baseline. */
export const initialBaseline = (epoch = 0, onScreen: Overview | null = null): RewardBaseline => ({ totals: null, epoch, stale: onScreen });

/** One step of the reward tracker. Pure: unit-tested. */
export function rewardStep(b: RewardBaseline, overview: Overview | null, epoch: number): { next: RewardBaseline; event: Omit<RewardEvent, "id"> | null; reset: boolean } {
  if (epoch !== b.epoch) return { next: { totals: null, epoch, stale: overview }, event: null, reset: true };
  if (!overview || overview === b.stale) return { next: b, event: null, reset: false };
  const t = totals(overview);
  const next = { totals: t, epoch, stale: null };
  return { next, event: b.totals ? diffReward(b.totals, t) : null, reset: false };
}

/** Watches the derived overview and reports what actually changed since the last one. Nothing fires on the first load or
 *  after the profile was replaced (`epoch`), and each change is reported once. */
export function useReward(overview: Overview | null, epoch = 0) {
  const base = useRef<RewardBaseline>(initialBaseline(epoch, overview));
  const nextId = useRef(1);
  const [event, setEvent] = useState<RewardEvent | null>(null);
  useEffect(() => {
    const r = rewardStep(base.current, overview, epoch);
    base.current = r.next;
    if (r.reset) setEvent(null);
    else if (r.event) setEvent({ ...r.event, id: nextId.current++ });
  }, [overview, epoch]);
  return { event, dismiss: () => setEvent(null) };
}

export function RewardCard({ event, onClose, overview, reducedMotion }: { event: RewardEvent; onClose(): void; overview: Overview | null; reducedMotion: boolean }) {
  useEffect(() => { playSound(event.major ? "levelup" : "reward"); }, [event.id, event.major]);
  const closeRef = useRef(onClose); closeRef.current = onClose;   // the parent re-renders often: keep the timer tied to the event, not to the handler
  useEffect(() => { const t = setTimeout(() => closeRef.current(), event.major ? 9000 : 4000); return () => clearTimeout(t); }, [event.id, event.major]);
  const g = overview?.global;
  const frac = g?.nextAtXp ? Math.min(100, (g.xp / g.nextAtXp) * 100) : 100;
  return (
    <aside className={event.major ? "reward major" : "reward minor"} role="status" data-testid="reward" data-xp={event.xp} data-rank-up={event.rankUp ?? ""} data-major={event.major ? "1" : ""}
      style={reducedMotion ? { animation: "none" } : undefined}>
      <button className="r-close" onClick={onClose} aria-label="Dismiss reward"><Icon name="close" size={14} /></button>
      {event.major && <div className="r-emblem" aria-hidden><Icon name={event.stageUp ? "terminal" : event.achievements.length ? "achievements" : "star"} size={30} /></div>}
      <h3>{event.stageUp ? "WORKSTATION UPGRADED" : event.achievements.length ? "ACHIEVEMENT" : event.rankUp ? "RANK UP" : event.units > 0 ? "UNIT COMPLETE" : "ENTRY LOGGED"}</h3>
      {event.achievements.map((a) => <div key={a} className="r-line r-ach"><span>{a}</span></div>)}
      {event.stageUp && <div className="r-line"><span>Workstation stage</span><b>{event.stageUp}</b></div>}
      {event.xp > 0 && <div className="r-line"><span><Icon name="star" size={14} /> Experience</span><b data-testid="reward-xp">+{event.xp} XP</b></div>}
      {event.coins > 0 && <div className="r-line"><span><Icon name="coin" size={14} /> Coins</span><b data-testid="reward-coins">+{event.coins}</b></div>}
      {event.rankUp && <div className="r-line rank-up"><span>New rank</span><b>{event.rankUp}</b></div>}
      {event.units > 0 && <div className="r-line"><span><Icon name="check" size={14} /> Units closed</span><b>+{event.units}</b></div>}
      <div className="meter" aria-hidden style={{ marginTop: ".4rem" }}><i style={{ width: `${frac}%` }} /></div>
      {event.major && <p className="r-ora"><b>ORA</b> · {event.ora}</p>}
    </aside>
  );
}
