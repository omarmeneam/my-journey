import { useState } from "react";
import type { Overview, TaskRow } from "../engine/progression";
import { isDone, rankFraction, globalRankThreshold } from "../engine/progression";
import { LessonList } from "../progress/LessonList";
import { UnitBar } from "../progress/UnitBar";

interface Props {
  overview: Overview | null;
  error: string | null;
  onStart(campaignId: string, taskId: string): void;
  onRead(campaignId: string, pdfPage?: number): void;
  onChanged(): void;
}

const KIND: Record<string, string> = { "knowledge-check": "Knowledge check", challenge: "Challenge", boss: "Boss", "core-game": "Core game", expansion: "Expansion" };
const STATUS: Record<TaskRow["status"], string> = { "not-started": "not started", "in-progress": "in progress", completed: "completed", "self-assessed": "completed (self-assessed)" };

export function QuestLogApp({ overview, error, onStart, onRead, onChanged }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  if (!overview) return <div className="app-pad muted">{error ?? "Loading…"}</div>;
  const g = overview.global;
  const frac = rankFraction(globalRankThreshold(g.rank), g);
  return (
    <div className="app-pad quest-log" data-testid="quest-log">
      <div className="rank-strip" data-testid="rank-strip">
        <span>Global rank <b data-testid="global-rank">{g.rank}</b></span>
        <span className="bar" role="img" aria-label="Progress to the next rank"><i style={{ width: `${Math.round(frac * 100)}%` }} /></span>
        <span className="muted small">{g.xp} XP{g.nextAtXp !== null ? ` · next rank at ${g.nextAtXp}` : ""}</span>
        <span className="muted small">· {overview.currency} coins</span>
      </div>
      {overview.campaigns.length === 0 && <p>No campaign is installed yet. Open the Library to import one.</p>}
      {overview.campaigns.map((c) => (
        <section key={c.id}>
          <h2>{c.title}</h2>
          <p className="muted small" data-testid="loop-totals">Units complete {c.loopTotals.unitsComplete}/{c.loopTotals.unitsTotal} · chapters read {c.loopTotals.readingDone}/{c.loopTotals.readingTotal} · required videos {c.loopTotals.videosRequiredDone}/{c.loopTotals.videosRequiredTotal} · challenges {c.loopTotals.challengesDone}/{c.loopTotals.challengesTotal} · playlist {c.loopTotals.playlistWatched}/{c.loopTotals.playlistAvailable}{c.loopTotals.videosDeferred > 0 ? ` (${c.loopTotals.videosDeferred} deferred)` : ""}{(c.loopTotals.playlistUnresolved ?? 0) > 0 ? ` · ${c.loopTotals.playlistUnresolved} unresolved, not counted` : ""}</p>
          <p className="muted small" data-testid="book-rank">Book rank {c.bookRank.rank} · {c.bookXp} book XP{c.bookRank.nextAtXp !== null ? ` · next rank at ${c.bookRank.nextAtXp}` : ""}</p>
          {c.parts.map((p) => (
            <details key={p.id} open={p.tasksDone > 0 || p === c.parts[0]}>
              <summary><b>{p.title}</b> <span className="muted small">· {p.tasksDone}/{p.tasksTotal} tasks · {p.xpEarned}/{p.xpTotal} XP{p.tasksPendingContent > 0 ? ` · ${p.tasksPendingContent} waiting for verified objectives` : ""}</span></summary>
              <ul className="chapters">
                {c.chapters.filter((ch) => ch.partId === p.id).map((ch) => (
                  <li key={ch.id}>
                    <div className="chapter-row">
                      <button className="link" onClick={() => setOpen(open === ch.id ? null : ch.id)} aria-expanded={open === ch.id}>{ch.number}. {ch.title}</button>
                      <span className="muted small"> · {ch.tasks.filter((t) => isDone(t.status)).length}/{ch.tasks.length} done{ch.lessons.length ? ` · ${ch.lessons.length} lesson${ch.lessons.length === 1 ? "" : "s"}` : ""}</span>
                      <button className="btn small ghost" onClick={() => onRead(c.id, ch.pdfStart)}>Read</button>
                    </div>
                    <div className="chapter-unit"><UnitBar campaignId={c.id} unit={ch.unit} current={c.current?.chapterId === ch.id} onChanged={onChanged} /></div>
                    {open === ch.id && (
                      <>
                        <ul className="tasks-list">
                          {ch.tasks.map((t) => (
                            <li key={t.id} data-testid={`quest-${t.id}`} className={`q-${t.status}`}>
                              <span className={`dot ${isDone(t.status) ? "done" : t.status === "in-progress" ? "wip" : ""}`} aria-hidden="true" />
                              <span className="kind">{KIND[t.kind]}</span> {t.title}
                              <span className="muted small"> · p. {t.printedPage} · {t.xp === null ? "XP ?" : `${t.xp} XP`} · {STATUS[t.status]}{t.assisted ? " (assisted)" : ""}</span>
                              {t.playable ? <button className="btn small ghost" onClick={() => onStart(c.id, t.id)}>{isDone(t.status) ? "Review" : "Start"}</button> : <span className="badge inferred" title="Its objectives have not been verified against the book yet.">objectives pending</span>}
                            </li>
                          ))}
                        </ul>
                        {ch.lessons.length > 0 && <LessonList campaignId={c.id} lessons={ch.lessons} onChanged={onChanged} />}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>
      ))}
    </div>
  );
}
