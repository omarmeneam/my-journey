import { useEffect, useMemo, useState } from "react";
import { api, errText } from "../api";
import { csvDays, fmtDuration, lastTwoWeeks, reportMarkdown, studySeconds, totals, type DayTotals, type Session } from "../engine/study";

const PERIODS = [7, 14, 30, 90] as const;

export function AnalyticsApp() {
  const [span, setSpan] = useState<(typeof PERIODS)[number]>(14);
  const [days, setDays] = useState<DayTotals[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    api.studyDailyTotals(span).then(setDays).catch((e) => setMsg(errText(e)));
    api.studySessions(span).then(setSessions).catch(() => setSessions([]));
  }, [span]);
  const t = useMemo(() => totals(days), [days]);
  const weeks = useMemo(() => lastTwoWeeks(days), [days]);
  const max = Math.max(1, ...days.map(studySeconds));
  const exportAs = async (kind: "md" | "csv") => {
    setMsg(null);
    try {
      const ok = await api.exportReportFile(`my-journey-${kind === "md" ? "report" : "days"}-${span}d`, kind, kind === "md" ? reportMarkdown(`Study report, last ${span} days`, days, sessions) : csvDays(days));
      setMsg(ok ? "Saved." : "Export cancelled.");
    } catch (e) { setMsg(errText(e)); }
  };
  return (
    <div className="app-pad analytics-app" data-testid="analytics">
      <h2>Reports and analytics</h2>
      <p className="muted small">Counted from this computer only. Study time is split into measured (the timer) and typed in by you. These numbers describe your habits; they never change XP, ranks or rewards.</p>
      <div className="row">{PERIODS.map((p) => <button key={p} className={`btn small ${p === span ? "on" : ""}`} onClick={() => setSpan(p)} aria-pressed={p === span}>{p} days</button>)}
        <button className="btn small" onClick={() => exportAs("md")} data-testid="export-report">Save report…</button>
        <button className="btn small ghost" onClick={() => exportAs("csv")} data-testid="export-csv">Save as CSV…</button></div>
      {msg && <p role="status" className="muted small">{msg}</p>}
      <div className="stat-row" data-testid="stats">
        <div className="stat"><b>{fmtDuration(t.seconds)}</b><span>study time</span></div>
        <div className="stat"><b>{t.studyDays}</b><span>study days of {days.length}</span></div>
        <div className="stat"><b>{t.tasksCompleted}</b><span>tasks completed</span></div>
        <div className="stat"><b>{t.meaningfulAttempts}</b><span>meaningful attempts</span></div>
      </div>
      <p className="muted small">Measured by the timer: {fmtDuration(t.observedSeconds)}. Typed in by hand: {fmtDuration(t.manualSeconds)}.{span >= 14 ? ` Last 7 days: ${fmtDuration(weeks.thisWeek.seconds)}; the 7 before: ${fmtDuration(weeks.lastWeek.seconds)}.` : ""}</p>
      <svg role="img" aria-label="Study minutes per day" viewBox={`0 0 ${Math.max(days.length, 1) * 12} 60`} className="chart" preserveAspectRatio="none" data-testid="chart">
        {days.map((d, i) => {
          const h = (d.observedSeconds / max) * 56, m = (d.manualSeconds / max) * 56;
          return <g key={d.day}><title>{d.day}: {fmtDuration(studySeconds(d))}</title>
            <rect x={i * 12 + 2} y={58 - h} width={8} height={h} className="obs" /><rect x={i * 12 + 2} y={58 - h - m} width={8} height={m} className="man" /></g>;
        })}
      </svg>
      <div className="muted small"><span className="swatch obs" /> measured <span className="swatch man" /> typed in</div>
      <table className="day-table"><thead><tr><th>Day</th><th>Study time</th><th>Tasks</th><th>Attempts</th></tr></thead>
        <tbody>{[...days].reverse().map((d) => <tr key={d.day}><td>{d.day}</td><td>{fmtDuration(studySeconds(d))}</td><td>{d.tasksCompleted}</td><td>{d.attempts}</td></tr>)}</tbody></table>
    </div>
  );
}
