import { useMemo, useState } from "react";
import { errText } from "../api";
import type { Overview } from "../engine/progression";
import { DEFAULT_PHASES, WEEKDAYS, hoursPerStudyDay, movePhase, planJson, totalWeeks, weekInfo, type RoadmapSettings } from "../engine/progression";
import { phaseStates } from "../engine/roadmap";
import { NextStep } from "../progress/NextStep";

interface Props {
  overview: Overview | null;
  error: string | null;
  settings: RoadmapSettings;
  onSetting(key: string, value: string): Promise<void> | void;
  onStart(campaignId: string, taskId: string): void;
  onRead(campaignId: string, pdfPage: number): void;
  onChanged(): void;
}

const fmt = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });

export function RoadmapApp({ overview, error, settings, onSetting, onStart, onRead, onChanged }: Props) {
  // The date is kept as typed and saved only when it is a full, plausible date, so half-typed years never reach the profile.
  const [draftStart, setDraftStart] = useState<string | null>(null);
  const [planText, setPlanText] = useState<string | null>(null);
  const [planMsg, setPlanMsg] = useState<string | null>(null);
  const info = useMemo(() => weekInfo(settings, new Date()), [settings]);
  const states = useMemo(() => phaseStates(overview, settings), [overview, settings]);
  const total = totalWeeks(settings.phases);
  const custom = settings.phases !== DEFAULT_PHASES;
  // A refused value is already shown as a note by the window manager; here it only must not become an unhandled rejection.
  const set = (key: string, value: string) => { Promise.resolve(onSetting(key, value)).catch(() => undefined); };
  if (!overview) return <div className="app-pad muted">{error ?? "Loading…"}</div>;
  const csharp = overview.campaigns[0];
  const move = async (i: number, d: -1 | 1) => {
    const next = movePhase(settings.phases, i, d);
    if (next) await applyPlan(planJson(next));
  };
  const applyPlan = async (text: string) => {
    setPlanMsg(null);
    try { await onSetting("roadmap.plan", text); setPlanText(null); setPlanMsg(text === "" ? "Back to the built-in plan." : "Plan imported."); } catch (e) { setPlanMsg(errText(e)); }
  };
  return (
    <div className="app-pad roadmap" data-testid="roadmap">
      <h2>Roadmap: {total} weeks{custom ? " (your plan)" : ""}</h2>
      <p className="muted small">A plan, not a deadline. Later phases unlock when you have shown the skills before them, not on a date. Nothing is lost if you skip a day or the rest day.</p>
      <div className="rm-settings">
        <label>Start date <input type="date" min="2000-01-01" max="2100-12-31" value={draftStart ?? settings.startDate ?? ""} onChange={(e) => { const v = e.target.value; setDraftStart(v); if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= "2000-01-01" && v <= "2100-12-31") { set("roadmap.startDate", v); setDraftStart(null); } }} data-testid="rm-start" /></label>
        <label>Hours per week <input type="number" min={1} max={40} value={settings.hoursPerWeek} onChange={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= 40) set("roadmap.hoursPerWeek", String(v)); }} data-testid="rm-hours" /></label>
        <label>Rest day <select value={settings.restDay === null ? "none" : String(settings.restDay)} onChange={(e) => set("roadmap.restDay", e.target.value)} data-testid="rm-rest">
          {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}<option value="none">No rest day</option>
        </select></label>
        <label>Slid back by <select value={settings.shiftWeeks} onChange={(e) => set("roadmap.shiftWeeks", e.target.value)} data-testid="rm-shift" aria-label="Weeks the plan is slid back">
          {Array.from({ length: 53 }, (_, n) => <option key={n} value={n}>{n} week{n === 1 ? "" : "s"}</option>)}
        </select></label>
      </div>
      <p data-testid="rm-status" className="rm-status">
        {info.state === "unset" && "Pick a start date to see which week you are in."}
        {info.state === "before" && `Your plan starts in ${info.daysUntilStart} day${info.daysUntilStart === 1 ? "" : "s"}.`}
        {info.state === "running" && `Week ${info.week} of ${total} (${fmt(info.weekStart!)} to ${fmt(info.weekEnd!)}).${info.isRestDay ? " Today is your rest day." : ""}`}
        {info.state === "past" && `The ${total} weeks are over. Your progress is kept: slide the plan back or set a new start date, and carry on.`}
        {settings.shiftWeeks > 0 && ` The plan is slid back by ${settings.shiftWeeks} week${settings.shiftWeeks === 1 ? "" : "s"}.`}
        {" "}About {hoursPerStudyDay(settings.hoursPerWeek, settings.restDay).toFixed(1)} hours on each study day.
      </p>
      <NextStep rec={overview.recommended} hasCampaign={overview.campaigns.length > 0} onStart={onStart} onRead={onRead} onLessonWatched={onChanged} />
      <ol className="phases">
        {settings.phases.map((p, i) => {
          const st = states[i] ?? { state: "locked" as const, why: "" };
          const active = st.state === "active";
          const current = info.phaseId === p.id;
          const assigned = settings.phaseCampaigns[p.id] ?? "";
          return (
            <li key={p.id} className={`phase ${active ? "active" : st.state === "open" ? "open" : "locked"} ${current ? "current" : ""}`} data-testid={`phase-${p.id}`}>
              <div className="phase-head"><b>Weeks {p.weeks[0]}–{p.weeks[1]}: {p.title}</b> {i > 0 && (
                  <span className="phase-move">
                    <button className="btn small ghost" aria-label={`Move ${p.title} earlier`} disabled={i < 2} onClick={() => void move(i, -1)} data-testid={`phase-up-${p.id}`}>▲</button>
                    <button className="btn small ghost" aria-label={`Move ${p.title} later`} disabled={i >= settings.phases.length - 1} onClick={() => void move(i, 1)} data-testid={`phase-down-${p.id}`}>▼</button>
                  </span>
                )}
                <span className={`badge ${active ? "verified" : "inferred"}`} data-testid={`phase-state-${p.id}`}>{active ? "active" : st.state === "open" ? "unlocked, no content" : "locked"}</span>{current && <span className="badge verified">you are here</span>}</div>
              <div className="muted small">{p.focus}</div>
              <div className="muted small">{p.resources}</div>
              {i > 0 && <div className="muted small">{st.why}</div>}
              {i > 0 && st.state !== "locked" && (
                <label className="small">Content for this phase <select value={assigned} onChange={(e) => set(`roadmap.phaseCampaign.${p.id}`, e.target.value)} data-testid={`phase-campaign-${p.id}`}>
                  <option value="">None assigned</option>
                  {overview.campaigns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select></label>
              )}
              {i === 0 && active && csharp && (
                <div className="phase-books">
                  <div className="small">Foundation first: Parts 1 and 2 of {csharp.title}. The full book is still the goal: its later parts are scheduled after the foundation block, whenever no later phase has content to study.</div>
                  {csharp.parts.map((pt, k) => (
                    <div key={pt.id} className="part-line small" data-testid={`rm-part-${pt.id}`}>
                      <span>{pt.title}{k < 2 ? " · foundation" : " · later"}</span>
                      <span className="bar"><i style={{ width: `${pt.tasksTotal ? Math.round((pt.tasksDone / pt.tasksTotal) * 100) : 0}%` }} /></span>
                      <span className="muted">{pt.tasksDone}/{pt.tasksTotal} tasks{pt.tasksPendingContent ? ` · ${pt.tasksPendingContent} not verified yet` : ""}</span>
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <details className="plan-import" data-testid="plan-import">
        <summary>Import or export the plan</summary>
        <p className="muted small">A plan is a short list of phases in plain JSON (schema myjourney.plan.v1): an id, a title, the weeks it covers, and three lines of text. It is only shown on this screen, never run. Phases must follow each other from week 1.</p>
        <textarea rows={8} className="mono" value={planText ?? (custom ? planJson(settings.phases) : "")} onChange={(e) => setPlanText(e.target.value)} placeholder="Paste a plan here" aria-label="Plan JSON" data-testid="plan-text" />
        <div className="row">
          <button className="btn small" onClick={() => void applyPlan(planText ?? "")} disabled={planText === null || planText.trim() === ""} data-testid="plan-apply">Check and use this plan</button>
          <button className="btn small ghost" onClick={() => setPlanText(planJson(settings.phases))} data-testid="plan-load-current">Show the current plan</button>
          {custom && <button className="btn small ghost" onClick={() => void applyPlan("")} data-testid="plan-reset">Back to the built-in plan</button>}
        </div>
        {planMsg && <p role="status" className="small" data-testid="plan-msg">{planMsg}</p>}
      </details>
    </div>
  );
}
