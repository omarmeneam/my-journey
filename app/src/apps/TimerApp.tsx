import { useCallback, useEffect, useState } from "react";
import { api, errText } from "../api";
import type { Overview } from "../engine/progression";
import { POMODORO, fmtClock, fmtDuration, localDay, pomodoroLeft, type ActiveTimer, type Session } from "../engine/study";

const STATE_TEXT: Record<ActiveTimer["state"], string> = { active: "counting", idle: "idle (no keyboard or mouse for 5 minutes)", locked: "the computer is locked", paused: "paused" };

// Kept outside the component so closing and reopening the Timer window does not restart the work block.
let blockMemory = { start: 0, done: 0, for: -1 };

export function TimerApp({ overview, current }: { overview: Overview | null; current: { campaignId: string; taskId: string } | null }) {
  const [timer, setTimer] = useState<ActiveTimer | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [label, setLabel] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [manual, setManual] = useState({ day: localDay(new Date()), minutes: "30", label: "" });
  const [edit, setEdit] = useState<{ id: number; minutes: string; label: string } | null>(null);

  const [pomo, setPomo] = useState("off");
  const [block, setBlockState] = useState(blockMemory);
  const setBlock = (b: typeof blockMemory) => { blockMemory = b; setBlockState(b); };
  useEffect(() => { api.getSettings().then((s) => setPomo(s["timer.pomodoro"] ?? "off")).catch(() => undefined); }, []);
  const choosePomo = (v: string) => api.setSetting("timer.pomodoro", v).then(() => setPomo(v)).catch((e) => setErr(errText(e)));
  const refresh = useCallback(() => {
    api.studyTimerStatus().then(setTimer).catch((e) => setErr(errText(e)));
    api.studySessions(14).then(setSessions).catch((e) => setErr(errText(e)));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  // The backend keeps the time; this only asks for a fresh reading while a timer runs.
  const runningId = timer?.id ?? null;
  useEffect(() => {
    if (runningId === null) return;
    const t = setInterval(() => api.studyTimerStatus().then(setTimer).catch(() => undefined), 1000);
    return () => clearInterval(t);
  }, [runningId]);

  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(errText(e)); } refresh(); };
  const taskTitle = (c: string | null, t: string | null) => overview?.campaigns.find((x) => x.id === c)?.chapters.flatMap((ch) => ch.tasks).find((x) => x.id === t)?.title ?? null;

  return (
    <div className="app-pad timer-app" data-testid="timer">
      <h2>Study timer</h2>
      <p className="muted small">Time is measured only while this timer runs and you are using the computer. It looks at how long since your last key press or mouse move, and whether the computer is locked: nothing you type or see is read or kept. It earns no XP.</p>
      {!timer ? (
        <div className="row">
          <input type="text" placeholder="What are you studying? (optional)" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Session label" data-testid="timer-label" />
          <button className="btn" data-testid="timer-start" onClick={() => run(() => api.studyTimerStart(label, current?.campaignId ?? null, current?.taskId ?? null).then(() => setLabel("")))}>Start</button>
          {current && <span className="muted small">linked to {taskTitle(current.campaignId, current.taskId) ?? current.taskId}</span>}
        </div>
      ) : (
        <div data-testid="timer-running">
          <div className="timer-clock" data-testid="timer-clock">{fmtClock(timer.activeSeconds)}</div>
          <p className="muted small" data-testid="timer-state">{timer.label || "Study session"}: {STATE_TEXT[timer.state]}. Idle {fmtDuration(timer.idleSeconds)}, locked {fmtDuration(timer.lockedSeconds)} (not counted).</p>
          <div className="row">
            <button className="btn" onClick={() => run(() => api.studyTimerPause(!timer.paused))} data-testid="timer-pause">{timer.paused ? "Resume" : "Pause"}</button>
            <button className="btn" onClick={() => run(() => api.studyTimerStop())} data-testid="timer-stop">Stop and save</button>
          </div>
        </div>
      )}
      {timer && POMODORO[pomo] && (() => {
        const cfg = POMODORO[pomo]!;
        // A new session starts a new block; the block counts the timer's own active seconds, so idle and paused time never count.
        const start = block.for === timer.id ? block.start : 0;
        const left = pomodoroLeft(timer.activeSeconds, start, cfg.work);
        return (
          <div className="pomodoro" data-testid="pomodoro" role="status">
            {left > 0
              ? <span>Work block {block.for === timer.id ? block.done + 1 : 1}: {fmtClock(left).slice(3)} left. A break of {cfg.rest} minutes follows.</span>
              : <span><b>Break time.</b> Stand up, drink some water, look away from the screen for {cfg.rest} minutes. The timer keeps running: pause it if you like. <button className="btn small" data-testid="pomodoro-next" onClick={() => setBlock({ start: timer.activeSeconds, done: (block.for === timer.id ? block.done : 0) + 1, for: timer.id })}>Break taken: next block</button></span>}
          </div>
        );
      })()}
      <label className="small">Pomodoro (optional) <select value={pomo} onChange={(e) => void choosePomo(e.target.value)} data-testid="pomodoro-mode" aria-label="Pomodoro">
        <option value="off">Off</option><option value="25/5">25 minutes work, 5 break</option><option value="50/10">50 minutes work, 10 break</option>
      </select></label>
      {err && <p className="error" role="alert">{err}</p>}

      <h2>Add time by hand</h2>
      <p className="muted small">For studying away from the computer (paper, a video on another device). It is saved as typed in by you and shown that way in reports.</p>
      <div className="row">
        <input type="date" min="2000-01-01" max="2100-12-31" value={manual.day} onChange={(e) => setManual({ ...manual, day: e.target.value })} aria-label="Day" />
        <input type="number" min={1} max={1440} value={manual.minutes} onChange={(e) => setManual({ ...manual, minutes: e.target.value })} aria-label="Minutes" style={{ width: "5rem" }} />
        <input type="text" placeholder="What did you do?" maxLength={120} value={manual.label} onChange={(e) => setManual({ ...manual, label: e.target.value })} aria-label="What you did" />
        <button className="btn" data-testid="manual-add" onClick={() => run(() => api.studyAddManual(manual.day, Number(manual.minutes), manual.label, null, null).then(() => setManual({ ...manual, label: "" })))}>Add</button>
      </div>

      <h2>Last 14 days</h2>
      {sessions.length === 0 && <p className="muted">No sessions yet.</p>}
      <ul className="sessions" data-testid="sessions">
        {sessions.map((s) => (
          <li key={s.id}>
            {edit?.id === s.id ? (
              <span className="row">
                <input type="number" min={0} max={1440} value={edit.minutes} onChange={(e) => setEdit({ ...edit, minutes: e.target.value })} aria-label="Minutes" style={{ width: "5rem" }} />
                <input type="text" value={edit.label} maxLength={120} onChange={(e) => setEdit({ ...edit, label: e.target.value })} aria-label="Label" />
                <button className="btn small" onClick={() => run(() => api.studyEditSession(s.id, Number(edit.minutes), edit.label).then(() => setEdit(null)))}>Save</button>
                <button className="btn small ghost" onClick={() => setEdit(null)}>Cancel</button>
              </span>
            ) : (
              <span className="row">
                <b>{s.day}</b> {fmtDuration(s.activeSeconds)}
                <span className={`badge ${s.source === "observed" ? "verified" : "inferred"}`}>{s.source === "observed" ? "measured" : "typed in"}</span>
                {s.edited && <span className="badge inferred">edited</span>}
                {s.open && <span className="badge">running</span>}
                <span className="muted small">{s.label}{s.source === "observed" && s.idleSeconds > 0 ? ` · idle ${fmtDuration(s.idleSeconds)}` : ""}</span>
                {!s.open && <button className="btn small ghost" onClick={() => setEdit({ id: s.id, minutes: String(Math.round(s.activeSeconds / 60)), label: s.label })}>Correct</button>}
                {!s.open && <button className="btn small ghost danger" onClick={() => run(() => api.studyDeleteSession(s.id))}>Delete</button>}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
