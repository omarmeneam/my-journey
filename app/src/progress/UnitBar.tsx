import { useState } from "react";
import { api, errText } from "../api";
import type { UnitStatus } from "../engine/progression";

interface Props { campaignId: string; unit: UnitStatus; current?: boolean; onChanged(): void }

/**
 * One chapter's unit at a glance. Reading, required videos and required challenges are shown apart because they are different
 * kinds of progress; the unit is complete only when all three are done. Reading is a self-report (the app cannot see it).
 */
export function UnitBar({ campaignId, unit: u, current, onChanged }: Props) {
  const [err, setErr] = useState<string | null>(null);
  const toggle = async () => { try { setErr(null); await api.readingSetDone(campaignId, u.chapterId, !u.readingDone); onChanged(); } catch (e) { setErr(errText(e)); } };
  return (
    <span className="unit-bar" data-testid={`unit-${u.chapterId}`}>
      <span className={`badge ${u.readingDone ? "verified" : "inferred"}`} title="Reading is marked by you.">read {u.readingDone ? "✓" : "open"}</span>
      <span className={`badge ${u.videosDone === u.videosRequired ? "verified" : "inferred"}`} title="Required videos you marked as watched. Deferred videos are never counted.">videos {u.videosDone}/{u.videosRequired}{u.videosDeferred > 0 ? ` +${u.videosDeferred} deferred` : ""}</span>
      <span className={`badge ${u.challengesComplete ? "verified" : "inferred"}`} title="Required challenges the app can grade today. Finishing them does not complete the unit by itself.">challenges {u.challengesDone}/{u.challengesRequired}</span>
      {u.challengesPendingContent > 0 && <span className="badge inferred" title="Required tasks whose objectives are not verified against the book yet. They cannot be done yet and are not counted above.">{u.challengesPendingContent} awaiting verified objectives</span>}
      <span className={`badge ${u.complete ? "verified" : "inferred"}`} data-testid={`unit-state-${u.chapterId}`}>{u.complete ? "unit complete" : current ? "current unit" : u.practicedAhead ? "practised ahead" : "unit open"}</span>
      <button className="btn small ghost" onClick={toggle} data-testid={`mark-read-${u.chapterId}`}>{u.readingDone ? "Unmark read" : "Mark read"}</button>
      {err && <span className="error" role="alert"> {err}</span>}
    </span>
  );
}
