import { useEffect, useState } from "react";
import { api, errText, type KnowledgeQuestion } from "../api";
import type { CheckOutcome } from "./model";
import { GradeView } from "./GradeView";

type Answer = boolean | number | string;

export function Quiz({ campaignId, taskId, disabledNote, onOutcome }: { campaignId: string; taskId: string; disabledNote?: string; onOutcome(o: CheckOutcome): void }) {
  const [qs, setQs] = useState<KnowledgeQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [outcome, setOutcome] = useState<CheckOutcome | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { api.knowledgeQuestions(campaignId, taskId).then(setQs).catch((e) => setErr(errText(e))); }, [campaignId, taskId]);

  const submit = async () => {
    setErr(null);
    try { const o = await api.knowledgeCheck(campaignId, taskId, answers); setOutcome(o); onOutcome(o); } catch (e) { setErr(errText(e)); }
  };
  const set = (id: string, v: Answer) => setAnswers((a) => ({ ...a, [id]: v }));
  const mark = (id: string) => (outcome?.knowledge ? (outcome.knowledge.perQuestion[id] ? "ok" : "error") : "");

  if (!qs) return <div className="app-pad muted">{err ?? "Loading questions…"}</div>;
  return (
    <div className="app-pad quiz" data-testid="quiz">
      {disabledNote && <p className="muted">{disabledNote}</p>}
      {qs.map((q, n) => (
        <fieldset key={q.id} className={`question ${mark(q.id)}`} data-testid={`q-${q.id}`}>
          <legend>{n + 1}. {q.prompt}</legend>
          {q.type === "true-false" && ["true", "false"].map((v) => (
            <label key={v} className="row"><input type="radio" name={q.id} checked={answers[q.id] === (v === "true")} onChange={() => set(q.id, v === "true")} /> {v === "true" ? "True" : "False"}</label>
          ))}
          {q.type === "choice" && (q.options ?? []).map((o, i) => (
            <label key={i} className="row"><input type="radio" name={q.id} checked={answers[q.id] === i} onChange={() => set(q.id, i)} /> {o}</label>
          ))}
          {q.type === "short" && <input type="text" aria-label={`Answer ${n + 1}`} value={typeof answers[q.id] === "string" ? (answers[q.id] as string) : ""} onChange={(e) => set(q.id, e.target.value)} />}
          {outcome?.knowledge && <span className={mark(q.id)}>{outcome.knowledge.perQuestion[q.id] ? "✓ Correct" : "✗ Not right"}</span>}
        </fieldset>
      ))}
      <button className="btn" onClick={submit} data-testid="quiz-submit">Check my answers</button>
      {err && <p className="error" role="alert">{err}</p>}
      {outcome && <GradeView outcome={outcome} />}
    </div>
  );
}
