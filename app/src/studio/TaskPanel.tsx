import { useState } from "react";
import { api, errText } from "../api";
import { hintLabel, taskStatusLabel, type Hints, type Opened, type TaskState } from "./model";

interface Props {
  campaignId: string;
  opened: Opened;
  state: TaskState;
  hints: Hints;
  onState(s: TaskState): void;
  onHints(h: Hints): void;
  onOpenReader(pdfPage: number): void;
}

const KIND_LABEL = { "knowledge-check": "Knowledge Check", challenge: "Challenge", boss: "Boss", "core-game": "Core game", expansion: "Expansion" } as const;

export function TaskPanel({ campaignId, opened, state, hints, onState, onHints, onOpenReader }: Props) {
  const t = opened.task;
  const [err, setErr] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [confirmRef, setConfirmRef] = useState(false);
  const done = state.status === "completed" || state.status === "self-assessed";
  const wrap = async <T,>(f: () => Promise<T>, then: (v: T) => void) => { setErr(null); try { then(await f()); } catch (e) { setErr(errText(e)); } };

  return (
    <section className="task-panel" aria-label="Task">
      <div className="task-head">
        <span className="kind">{KIND_LABEL[t.kind]}</span>
        <span className={`badge ${done ? "verified" : "inferred"}`} data-testid="task-status">{taskStatusLabel(state.status)}</span>
      </div>
      <h3>{t.title}</h3>
      {t.summary && <p>{t.summary}</p>}
      <p className="muted small">
        {t.bookXp === null ? "XP not set (needs review)" : `${t.bookXp} book XP`} · book p. {t.printedPage}
        {state.attempts > 0 && ` · ${state.attempts} attempt${state.attempts === 1 ? "" : "s"}`}
      </p>
      <button className="btn small" onClick={() => onOpenReader(t.pdfPage)}>Open the book page</button>
      {t.reflectionPrompt && <p className="muted small"><b>Reflection (self-assessed, not graded):</b> {t.reflectionPrompt}</p>}

      <h4>Hints</h4>
      {hints.revealed.map((h, i) => <p key={i} className="hint-text" data-testid="hint-text"><b>Hint {i + 1}.</b> {h}</p>)}
      <button className="btn small" disabled={hints.total === 0 || hints.revealed.length >= hints.total || done}
        onClick={() => wrap(() => api.taskHint(campaignId, t.id), onHints)} data-testid="hint-btn">Show next hint</button>
      <div className="muted small">{hintLabel(hints)}</div>

      {t.kind === "boss" && !done && (
        <>
          <h4>Boss mode</h4>
          <p className="small" data-testid="boss-mode">{state.bossMode === "independent" ? "Independent: you are fighting this alone." : "Assisted: recorded, no XP penalty."}</p>
          {state.bossMode === "independent" && (
            <button className="btn small" disabled={state.failedAttempts < 3} data-testid="assist-btn"
              onClick={() => wrap(() => api.taskGoAssisted(campaignId, t.id), onState)}>Switch to assisted mode</button>
          )}
          {state.bossMode === "independent" && <div className="muted small">Unlocks after 3 real attempts ({state.failedAttempts} so far).</div>}
        </>
      )}

      {t.hasReference && !done && (
        <>
          <h4>Reference note</h4>
          {reference ? <p className="hint-text">{reference}</p> : confirmRef ? (
            <div>
              <p className="small">This may spoil the task, and it is recorded as assistance. Show it anyway?</p>
              <button className="btn small" onClick={() => wrap(() => api.taskReference(campaignId, t.id, true), (r) => { setReference(r); setConfirmRef(false); api.taskStates(campaignId).then((all) => { const s = all.find((x) => x.taskId === t.id); if (s) onState(s); }); })}>Yes, show it</button>{" "}
              <button className="btn small ghost" onClick={() => setConfirmRef(false)}>Cancel</button>
            </div>
          ) : <button className="btn small" onClick={() => setConfirmRef(true)}>Show reference note…</button>}
        </>
      )}
      {err && <p className="error small" role="alert">{err}</p>}
    </section>
  );
}
