import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText } from "../api";
import { WEEKDAYS, weekInfo, type RoadmapSettings } from "../engine/progression";
import { addDays, fmtDuration, localDay, studySeconds, type DayTotals, type PlanItem } from "../engine/study";

const startOfWeek = (d: Date) => addDays(d, -d.getDay());

export function CalendarApp({ roadmap }: { roadmap: RoadmapSettings }) {
  const [anchor, setAnchor] = useState(() => startOfWeek(new Date()));
  const [items, setItems] = useState<PlanItem[]>([]);
  const [missed, setMissed] = useState<PlanItem[]>([]);
  const [totals, setTotals] = useState<DayTotals[]>([]);
  const [draft, setDraft] = useState<{ day: string; title: string; minutes: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const today = localDay(new Date());
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(anchor, i)), [anchor]);
  const info = useMemo(() => weekInfo(roadmap, anchor), [roadmap, anchor]);

  const load = useCallback(() => {
    api.studyPlan(localDay(days[0]!), localDay(days[6]!)).then(setItems).catch((e) => setErr(errText(e)));
    api.studyPlanMissed(today).then(setMissed).catch((e) => setErr(errText(e)));
    api.studyDailyTotals(120).then(setTotals).catch(() => setTotals([]));
  }, [days, today]);
  useEffect(() => { load(); }, [load]);
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(errText(e)); } load(); };
  const spent = (day: string) => { const t = totals.find((x) => x.day === day); return t ? studySeconds(t) : 0; };

  return (
    <div className="app-pad calendar-app" data-testid="calendar">
      <h2>Calendar</h2>
      <p className="muted small">Your own plan for the week. Nothing here is a deadline or a penalty: a missed item can be moved, ticked off or dropped.{info.state === "running" ? ` This week is roadmap week ${info.week} of 24.` : ""}</p>
      <div className="row">
        <button className="btn small" onClick={() => setAnchor(addDays(anchor, -7))} aria-label="Previous week">◀</button>
        <button className="btn small" onClick={() => setAnchor(startOfWeek(new Date()))}>This week</button>
        <button className="btn small" onClick={() => setAnchor(addDays(anchor, 7))} aria-label="Next week">▶</button>
        <b data-testid="cal-range">{localDay(days[0]!)} to {localDay(days[6]!)}</b>
      </div>
      {missed.length > 0 && (
        <section className="catch-up" data-testid="catch-up">
          <h3>Catch-up ({missed.length})</h3>
          <p className="muted small">Planned earlier and not marked done. No penalty: choose what suits you.</p>
          <ul>{missed.map((m) => (
            <li key={m.id} className="row"><b>{m.day}</b> {m.title}{m.minutes ? ` (${m.minutes} min)` : ""}
              <button className="btn small" onClick={() => run(() => api.studyPlanMove(m.id, today))}>Move to today</button>
              <button className="btn small ghost" onClick={() => run(() => api.studyPlanMove(m.id, localDay(addDays(new Date(), 1))))}>Tomorrow</button>
              <button className="btn small ghost" onClick={() => run(() => api.studyPlanStatus(m.id, "done"))}>Done</button>
              <button className="btn small ghost danger" onClick={() => run(() => api.studyPlanStatus(m.id, "dropped"))}>Drop</button>
            </li>))}</ul>
        </section>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="week-grid">
        {days.map((d) => {
          const key = localDay(d);
          const rest = roadmap.restDay === d.getDay();
          return (
            <section key={key} className={`day ${key === today ? "today" : ""} ${rest ? "rest" : ""}`} data-testid={`day-${key}`}>
              <h4>{WEEKDAYS[d.getDay()]!.slice(0, 3)} {d.getDate()}/{d.getMonth() + 1}{rest ? " · rest" : ""}</h4>
              <div className="muted small">{spent(key) > 0 ? `studied ${fmtDuration(spent(key))}` : ""}</div>
              <ul>{items.filter((i) => i.day === key).map((i) => (
                <li key={i.id} className={`plan ${i.status}`}>
                  <label><input type="checkbox" checked={i.status === "done"} onChange={() => run(() => api.studyPlanStatus(i.id, i.status === "done" ? "planned" : "done"))} /> {i.title}{i.minutes ? ` (${i.minutes} min)` : ""}</label>
                  <button className="btn small ghost danger" aria-label={`Delete ${i.title}`} onClick={() => run(() => api.studyPlanDelete(i.id))}>✕</button>
                </li>))}</ul>
              {draft?.day === key ? (
                <div className="col">
                  <input type="text" maxLength={120} placeholder="What?" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="Plan title" data-testid="plan-title" />
                  <input type="number" min={0} max={1440} value={draft.minutes} onChange={(e) => setDraft({ ...draft, minutes: e.target.value })} aria-label="Minutes" />
                  <div className="row"><button className="btn small" data-testid="plan-save" onClick={() => run(() => api.studyPlanAdd(key, draft.title, Number(draft.minutes) || 0, null, null).then(() => setDraft(null)))}>Add</button><button className="btn small ghost" onClick={() => setDraft(null)}>Cancel</button></div>
                </div>
              ) : <button className="btn small ghost" data-testid={`plan-add-${key}`} onClick={() => setDraft({ day: key, title: "", minutes: "30" })}>+ Plan</button>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
