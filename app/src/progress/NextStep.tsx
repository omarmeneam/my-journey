import { useState } from "react";
import { api, errText } from "../api";
import type { Recommended } from "../engine/progression";
import { lessonTitle } from "../engine/titles";

const KIND: Record<string, string> = { "knowledge-check": "Knowledge check", challenge: "Challenge", boss: "Boss battle", "core-game": "Core game", expansion: "Expansion" };
const STEP: Record<string, string> = { read: "Read", watch: "Watch", practice: "Practise" };

interface Props {
  rec: Recommended | null;
  /** True once at least one campaign is installed (so "nothing to recommend" can be told apart from "nothing installed"). */
  hasCampaign: boolean;
  onStart(campaignId: string, taskId: string): void;
  onRead(campaignId: string, pdfPage: number): void;
  onLessonWatched(): void;
  compact?: boolean;
}

/**
 * The current step of the guided loop: the earliest unfinished required activity (read the chapter, watch a lesson, or a
 * challenge), chosen by fixed rules in the Rust core and never by a model. Practising ahead stays possible; what was skipped stays open.
 */
export function NextStep({ rec, hasCampaign, onStart, onRead, onLessonWatched, compact }: Props) {
  const [err, setErr] = useState<string | null>(null);
  if (!rec) {
    return (
      <div className="next-step" data-testid="next-step">
        <h3>Current step</h3>
        <p className="muted">{hasCampaign ? "Every unit is complete: reading marked, required videos watched and required challenges done, and every available supplementary lesson is watched. More appear as objectives are verified against the book." : "Install a campaign in the Library to get a guided next step."}</p>
      </div>
    );
  }
  const run = async (f: () => Promise<void>) => { try { setErr(null); await f(); } catch (e) { setErr(errText(e)); } };
  const u = rec.unit;
  const lesson = rec.lessons.find((l) => l.id === rec.stepLessonId) ?? null;
  const ahead = rec.step !== "practice" && rec.taskId !== "";
  return (
    <div className={`next-step ${compact ? "compact" : ""}`} data-testid="next-step">
      <h3>Current step · {STEP[rec.step]}{rec.stepSupplementary ? " · supplementary" : ""}</h3>
      <p className="ns-title" data-testid="next-step-title"><b>{rec.step === "practice" ? rec.taskTitle : rec.stepTitle}</b></p>
      <p className="muted small">
        Chapter {rec.chapterNumber}: {rec.chapterTitle}
        {rec.step === "practice" && <> · {KIND[rec.kind] ?? rec.kind} · p. {rec.printedPage}{rec.xp !== null ? ` · ${rec.xp} XP` : ""}</>}
      </p>
      <p className="muted small" data-testid="next-step-unit">
        This unit: reading {u.readingDone ? "done" : "open"} · videos {u.videosDone}/{u.videosRequired}{u.videosDeferred > 0 ? ` (+${u.videosDeferred} deferred)` : ""} · challenges {u.challengesDone}/{u.challengesRequired}
        {u.complete ? " · unit complete" : u.challengesComplete ? " · challenges done, unit not complete yet" : ""}
      </p>
      <p className="muted small">{rec.reason}</p>
      <div className="row">
        {rec.step === "read" && (
          <>
            <button className="btn small" onClick={() => onRead(rec.campaignId, rec.pdfPage)} data-testid="next-step-read">Open chapter {rec.chapterNumber} in the Reader</button>
            <button className="btn small ghost" onClick={() => run(async () => { await api.readingSetDone(rec.campaignId, rec.chapterId, true); onLessonWatched(); })} data-testid="next-step-mark-read">Mark chapter read</button>
          </>
        )}
        {rec.step === "watch" && lesson && (
          <>
            <button className="btn small" onClick={() => run(async () => { await api.videoOpen(rec.campaignId, lesson.id); })} data-testid="next-step-watch">Play lesson</button>
            <button className="btn small ghost" onClick={() => run(async () => { await api.lessonSetWatched(rec.campaignId, lesson.id, true); onLessonWatched(); })} data-testid="next-step-mark-watched">Mark watched</button>
          </>
        )}
        {rec.step === "practice" && (
          <>
            <button className="btn small" onClick={() => onStart(rec.campaignId, rec.taskId)} data-testid="next-step-start">Start task</button>
            <button className="btn small ghost" onClick={() => onRead(rec.campaignId, rec.pdfPage)}>Read page {rec.printedPage}</button>
          </>
        )}
        {ahead && <button className="btn small ghost" onClick={() => onStart(rec.campaignId, rec.taskId)} data-testid="next-step-start">Practise ahead: {rec.taskTitle}</button>}
      </div>
      {!compact && rec.outstanding.length > 1 && (
        <div className="ns-lessons" data-testid="next-step-outstanding">
          <div className="muted small">{rec.stepSupplementary ? "Supplementary lessons due before the next part:" : "Still open in this unit:"}</div>
          <ul>{rec.outstanding.map((o) => <li key={`${o.kind}-${o.id}`}><span className="muted small">{STEP[o.kind]}: </span>{lessonTitle(o.title)}</li>)}</ul>
        </div>
      )}
      {!compact && rec.lessons.length > 0 && (
        <div className="ns-lessons">
          <div className="muted small">Lessons for this chapter (a title opens your browser; “Play lesson” uses the in-app player):</div>
          <ul>
            {rec.lessons.map((l) => (
              <li key={l.id}>
                <label><input type="checkbox" checked={l.watched} disabled={l.deferred} onChange={(e) => run(async () => { await api.lessonSetWatched(rec.campaignId, l.id, e.target.checked); onLessonWatched(); })} aria-label={`Mark watched: ${l.title}`} /> </label>
                <button className="link" onClick={() => run(() => api.lessonOpen(rec.campaignId, l.id))}>{lessonTitle(l.title)}</button>
                {l.durationText && <span className="muted small"> · {l.durationText}</span>}
                <span className="muted small"> · {l.deferred ? "deferred (could not be checked)" : l.review ? "review" : l.role === "supplementary" ? "optional" : "required"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  );
}
