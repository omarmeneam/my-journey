import { useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import { CodeWorkspace } from "../studio/CodeWorkspace";
import { GradeView } from "../studio/GradeView";
import { Quiz } from "../studio/Quiz";
import { TaskPanel } from "../studio/TaskPanel";
import { taskStatusLabel, type CheckOutcome, type Environment, type Hints, type Opened, type TaskState, type TaskView } from "../studio/model";

export interface StudioTarget { taskId: string; nonce: number }

interface Props {
  /** The current quest step (from the guided loop), shown above the task so the editor never loses the thread. */
  objective?: string | null;
  campaignId: string | null;
  target: StudioTarget | null;
  onTargetUsed(nonce: number): void;
  onOpenReader(campaignId: string, pdfPage?: number): void;
  onOpenLibrary(): void;
  /** Called after a check that may have changed XP, so the profile can refresh. */
  onProgress(): void;
  /** The task the learner is working on (the terminal can start in its folder). */
  onTaskOpened(campaignId: string, taskId: string): void;
}

export function StudioApp({ objective, campaignId, target, onTargetUsed, onOpenReader, onOpenLibrary, onProgress, onTaskOpened }: Props) {
  const [taskId, setTaskId] = useState<string | null>(null);

  // a different campaign starts at its own task list (declared before the target effect, so a target for the new campaign still wins)
  useEffect(() => { setTaskId(null); }, [campaignId]);

  useEffect(() => {
    if (target) { setTaskId(target.taskId); onTargetUsed(target.nonce); }
  }, [target, onTargetUsed]);

  useEffect(() => { if (campaignId && taskId) onTaskOpened(campaignId, taskId); }, [campaignId, taskId, onTaskOpened]);

  if (!campaignId) {
    return <div className="app-pad"><h2>Code Studio</h2><p>Choose a campaign in the Library, then start a task.</p><button className="btn" onClick={onOpenLibrary}>Open the Library</button></div>;
  }
  if (!taskId) return <TaskPicker campaignId={campaignId} onPick={setTaskId} />;
  return <TaskShell objective={objective} key={`${campaignId}/${taskId}`} campaignId={campaignId} taskId={taskId} onBack={() => setTaskId(null)} onOpenReader={onOpenReader} onProgress={onProgress} />;
}

function TaskPicker({ campaignId, onPick }: { campaignId: string; onPick(id: string): void }) {
  const [views, setViews] = useState<TaskView[] | null>(null);
  const [states, setStates] = useState<Record<string, TaskState>>({});
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.studioTaskViews(campaignId), api.taskStates(campaignId)])
      .then(([v, s]) => { setViews(v.filter((t) => t.verified && (t.gradable || t.canSelfAssess))); setStates(Object.fromEntries(s.map((x) => [x.taskId, x]))); })
      .catch((e) => setErr(errText(e)));
  }, [campaignId]);
  if (err) return <div className="app-pad error" role="alert">{err}</div>;
  if (!views) return <div className="app-pad muted">Loading…</div>;
  return (
    <div className="app-pad" data-testid="task-picker">
      <h2>Code Studio</h2>
      {views.length === 0 && <p className="muted">No task in this campaign is verified and gradable yet. Tasks become available as chapters are verified against the book.</p>}
      <ul className="picker">
        {views.map((t) => (
          <li key={t.id}>
            <button className="btn" onClick={() => onPick(t.id)} data-testid={`pick-${t.id}`}>{t.title}</button>
            <span className="muted small"> {t.bookXp === null ? "XP ?" : `${t.bookXp} XP`} · {taskStatusLabel(states[t.id]?.status ?? "not-started")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TaskShell({ objective, campaignId, taskId, onBack, onOpenReader, onProgress }: { objective?: string | null; campaignId: string; taskId: string; onBack(): void; onOpenReader(c: string, p?: number): void; onProgress(): void }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [state, setState] = useState<TaskState | null>(null);
  const [hints, setHints] = useState<Hints | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.studioOpenTask(campaignId, taskId).then((o) => { setOpened(o); setState(o.state); setHints(o.hints); }).catch((e) => setErr(errText(e)));
  }, [campaignId, taskId]);

  const onOutcome = useCallback((o: CheckOutcome) => {
    setState(o.state);
    api.studioOpenTask(campaignId, taskId).then((n) => setHints(n.hints)).catch(() => {});
    if (o.completion?.newlyCompleted) onProgress();
  }, [campaignId, taskId, onProgress]);

  if (err) return <div className="app-pad"><p className="error" role="alert">{err}</p><button className="btn" onClick={onBack}>Back to tasks</button></div>;
  if (!opened || !state || !hints) return <div className="app-pad muted">Opening task…</div>;
  const t = opened.task;
  return (
    <div className="studio" data-testid="studio">
      <div className="studio-side">
        {objective && <div className="quest-chip" data-testid="studio-objective"><span className="eyebrow">Quest step</span><span>{objective}</span></div>}
        <button className="link small" onClick={onBack}>◀ All tasks</button>
        <TaskPanel campaignId={campaignId} opened={opened} state={state} hints={hints} onState={setState} onHints={setHints} onOpenReader={(p) => onOpenReader(campaignId, p)} />
      </div>
      <div className="studio-content">
        {t.adapter === "knowledge" && <Quiz campaignId={campaignId} taskId={taskId} onOutcome={onOutcome} />}
        {t.adapter === "setup" && <SetupCheck campaignId={campaignId} taskId={taskId} onOutcome={onOutcome} />}
        {(t.adapter === "console-io" || t.adapter === "source-check") && <CodeWorkspace campaignId={campaignId} opened={opened} onOutcome={onOutcome} onState={setState} />}
        {t.canSelfAssess && <SelfAssess campaignId={campaignId} taskId={taskId} done={state.status !== "in-progress" && state.status !== "not-started"} onOutcome={onOutcome} />}
      </div>
    </div>
  );
}

function SetupCheck({ campaignId, taskId, onOutcome }: { campaignId: string; taskId: string; onOutcome(o: CheckOutcome): void }) {
  const [env, setEnv] = useState<Environment | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<CheckOutcome | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.studioEnvironment().then(setEnv).catch(() => {}); }, []);
  const check = async () => {
    setBusy(true); setErr(null);
    try { const o = await api.studioCheck(campaignId, taskId); setOutcome(o); onOutcome(o); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="app-pad" data-testid="setup-check">
      <h2>Check your setup</h2>
      <p>This checks your real machine: it looks for the .NET SDK and a code editor, then builds and runs a new console project to prove they work together.</p>
      {env && <ul><li>.NET SDK: {env.dotnetSdk ? `found (${env.dotnetSdk})` : "not found"}</li><li>Code editor: {env.editor ?? "not found"}</li></ul>}
      <button className="btn" onClick={check} disabled={busy} data-testid="setup-btn">{busy ? "Checking…" : "Check my setup"}</button>
      {err && <p className="error" role="alert">{err}</p>}
      {outcome && <GradeView outcome={outcome} />}
    </div>
  );
}

function SelfAssess({ campaignId, taskId, done, onOutcome }: { campaignId: string; taskId: string; done: boolean; onOutcome(o: CheckOutcome): void }) {
  const [sure, setSure] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (done) return <div className="app-pad"><p className="ok">Marked complete (self-assessed).</p></div>;
  return (
    <div className="app-pad" data-testid="self-assess">
      <h2>Self-assessment</h2>
      <p>This task can't be graded automatically. It will be recorded as <b>self-assessed</b>, and it is labelled that way everywhere.</p>
      <label className="row"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I completed this task's objectives.</label>
      <button className="btn" disabled={!sure} onClick={() => api.taskSelfAssess(campaignId, taskId, sure).then(onOutcome).catch((e) => setErr(errText(e)))}>Record it</button>
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  );
}
