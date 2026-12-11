import { useEffect, useMemo, useState } from "react";
import { api, errText, type QuizQuestion } from "../api";
import type { Overview, RoadmapSettings } from "../engine/progression";
import { MENTOR_LIMITS, localDay, mentorAdvice, type Advice, type DayTotals, type PlanItem } from "../engine/study";

type Answer = boolean | number | string;
interface Props {
  overview: Overview | null; error: string | null; roadmap: RoadmapSettings;
  onStart(campaignId: string, taskId: string): void; onRead(campaignId: string, pdfPage: number): void; onOpenApp(id: string): void; onSetting(key: string, value: string): Promise<void> | void;
}
const LABEL: Record<NonNullable<Advice["action"]>, string> = { study: "Open the task", read: "Read the page", video: "Open the Video Academy", plan: "Open the Calendar", timer: "Open the timer", quiz: "Start a quiz" };

export function MentorApp({ overview, error, roadmap, onStart, onRead, onOpenApp, onSetting }: Props) {
  const [days, setDays] = useState<DayTotals[] | null>(null);
  const [missed, setMissed] = useState<PlanItem[]>([]);
  const [running, setRunning] = useState(false);
  const [quiz, setQuiz] = useState<QuizQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [result, setResult] = useState<Record<string, boolean> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cid = overview?.campaigns[0]?.id ?? null;
  useEffect(() => {
    api.studyDailyTotals(14).then(setDays).catch(() => setDays(null));
    api.studyPlanMissed(localDay(new Date())).then(setMissed).catch(() => setMissed([]));
    api.studyTimerStatus().then((t) => setRunning(t !== null)).catch(() => undefined);
  }, [overview]);
  const advice = useMemo(() => mentorAdvice({ overview, roadmap, now: new Date(), days: days ?? [], missed, timerRunning: running, daysKnown: days !== null }), [overview, roadmap, days, missed, running]);
  if (!overview) return <div className="app-pad muted">{error ?? "Loading…"}</div>;

  const startQuiz = async () => {
    if (!cid) return;
    setErr(null); setResult(null); setAnswers({});
    try { setQuiz(await api.mentorQuiz(cid, 5, Math.floor(Math.random() * 2 ** 31))); } catch (e) { setErr(errText(e)); }
  };
  const act = (a: Advice) => {
    const rec = overview.recommended;
    if (a.action === "study" && a.target) onStart(a.target.campaignId, a.target.taskId);
    else if (a.action === "study" && rec) onStart(rec.campaignId, rec.taskId);
    else if (a.action === "read" && rec) onRead(rec.campaignId, rec.pdfPage);
    else if (a.action === "video") onOpenApp("video");
    else if (a.action === "plan") onOpenApp("calendar");
    else if (a.action === "timer") onOpenApp("timer");
    else if (a.action === "quiz") void startQuiz();
  };
  const apply = async (set: [string, string][]) => {
    setErr(null);
    try { for (const [k, v] of set) await onSetting(k, v); } catch (e) { setErr(errText(e)); }
  };
  const grade = async () => { if (!cid) return; try { setResult(await api.mentorQuizGrade(cid, answers)); } catch (e) { setErr(errText(e)); } };
  const set = (k: string, v: Answer) => setAnswers((a) => ({ ...a, [k]: v }));

  return (
    <div className="app-pad mentor-app" data-testid="mentor">
      <h2>Mentor</h2>
      <p className="muted small" data-testid="mentor-limits">{MENTOR_LIMITS}</p>
      <ul className="advice">
        {advice.map((a) => (
          <li key={a.id} className={`advice-card ${a.tone}`} data-testid={`advice-${a.id}`}>
            <b>{a.title}</b>
            <p>{a.body}</p>
            {a.action && <button className="btn small" onClick={() => act(a)}>{LABEL[a.action]}</button>}
            {a.options?.map((o) => <button key={o.label} className="btn small" data-testid={`apply-${a.id}`} onClick={() => apply(o.set)}>{o.label}</button>)}
          </li>
        ))}
        {advice.length === 0 && <li className="muted">Install a campaign from the Library to get started.</li>}
      </ul>
      {err && <p className="error" role="alert">{err}</p>}
      {quiz && (
        <section className="mentor-quiz" data-testid="mentor-quiz">
          <h3>Practice quiz</h3>
          <p className="muted small">Practice only: no XP, no record of your answers.</p>
          {quiz.length === 0 && <p>Finish a knowledge check first; the quiz uses questions from those.</p>}
          {quiz.map((q, n) => (
            <fieldset key={q.key} className={`question ${result ? (result[q.key] ? "ok" : "error") : ""}`}>
              <legend>{n + 1}. {q.prompt} <span className="muted small">({q.source})</span></legend>
              {q.type === "true-false" && ["true", "false"].map((v) => <label key={v} className="row"><input type="radio" name={q.key} checked={answers[q.key] === (v === "true")} onChange={() => set(q.key, v === "true")} /> {v === "true" ? "True" : "False"}</label>)}
              {q.type === "choice" && (q.options ?? []).map((o, i) => <label key={i} className="row"><input type="radio" name={q.key} checked={answers[q.key] === i} onChange={() => set(q.key, i)} /> {o}</label>)}
              {q.type === "short" && <input type="text" aria-label={`Answer ${n + 1}`} value={typeof answers[q.key] === "string" ? (answers[q.key] as string) : ""} onChange={(e) => set(q.key, e.target.value)} />}
              {result && <span>{result[q.key] ? "✓ Correct" : "✗ Not right"}</span>}
            </fieldset>
          ))}
          {quiz.length > 0 && <div className="row"><button className="btn" onClick={grade} data-testid="quiz-grade">Check</button><button className="btn ghost" onClick={startQuiz}>New quiz</button></div>}
          {result && <p data-testid="quiz-score">{Object.values(result).filter(Boolean).length} of {quiz.length} right.</p>}
        </section>
      )}
    </div>
  );
}
