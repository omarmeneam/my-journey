import { useState } from "react";
import { api, errText } from "../api";
import type { LessonRow } from "../engine/progression";
import { lessonTitle } from "../engine/titles";

interface Props { campaignId: string; lessons: LessonRow[]; onChanged(): void }

/** Lesson links for one chapter: a "watched" checkbox (you tick it yourself) and a button that opens the lesson in the real browser. */
export function LessonList({ campaignId, lessons, onChanged }: Props) {
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => { try { setErr(null); await f(); } catch (e) { setErr(errText(e)); } };
  if (lessons.length === 0) return <p className="muted small">No lessons are mapped to this chapter.</p>;
  return (
    <>
      <ul className="lessons">
        {lessons.map((l) => (
          <li key={l.id} data-testid={`lesson-${l.id}`}>
            <label className="watched"><input type="checkbox" checked={l.watched} disabled={l.availability === "deferred"} onChange={(e) => run(async () => { await api.lessonSetWatched(campaignId, l.id, e.target.checked); onChanged(); })} aria-label={`Mark watched: ${l.title}`} /> watched</label>
            <span className="l-title">{lessonTitle(l.title)}</span>
            {l.durationText && <span className="muted small"> · {l.durationText}</span>}
            <span className={`badge ${l.availability === "deferred" ? "inferred" : l.review || l.role === "supplementary" ? "inferred" : "verified"}`} data-testid={`role-${l.id}`} title={l.rationale ?? ""}>{l.availability === "deferred" ? "deferred" : l.review ? "review" : l.role === "supplementary" ? "optional quest" : "required"}</span>
            <span className={`badge ${l.titleVerified ? "verified" : "inferred"}`} title="The video id and title were checked against the playlist page and the provider's own oEmbed answer.">{l.titleVerified ? "title verified" : "unverified"}</span>
            <span className={`badge ${l.mapping === "verified" ? "verified" : "inferred"}`} title="Which lessons go with which chapter was chosen by topic from the lesson titles.">{l.mapping === "verified" ? "mapping verified" : "mapped by topic"}</span>
            <button className="btn small" onClick={() => run(() => api.videoOpen(campaignId, l.id).then(() => undefined))} data-testid={`watch-${l.id}`}>Watch here</button>
            <button className="btn small ghost" onClick={() => run(() => api.lessonOpen(campaignId, l.id))} data-testid={`open-${l.id}`}>Open in browser</button>
          </li>
        ))}
      </ul>
      {err && <p className="error" role="alert">{err}</p>}
    </>
  );
}
