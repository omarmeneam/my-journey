import type { Overview } from "../engine/progression";

const LABEL = { none: "not started", started: "started", solid: "solid progress", complete: "complete" } as const;

export function SkillTreeApp({ overview, error }: { overview: Overview | null; error: string | null }) {
  if (!overview) return <div className="app-pad muted">{error ?? "Loading…"}</div>;
  return (
    <div className="app-pad skill-tree" data-testid="skill-tree">
      <h2>Skill tree</h2>
      <p className="muted small">Each skill counts the tasks you completed in My Journey for the chapters that teach it. It is evidence from graded work, not a claim of mastery, and time spent never raises it.</p>
      {overview.skills.length === 0 && <p>No skills are defined for the installed campaigns yet.</p>}
      <ol className="skills">
        {overview.skills.map((s) => (
          <li key={`${s.campaignId}:${s.name}`} className={`skill ${s.level}`} data-testid={`skill-${s.name}`}>
            <div className="skill-head"><b>{s.name}</b> <span className={`badge lvl-${s.level}`}>{LABEL[s.level]}</span></div>
            <div className="bar" role="img" aria-label={`${s.tasksDone} of ${s.tasksPlayable} tasks`}><i style={{ width: `${s.tasksPlayable ? Math.round((s.tasksDone / s.tasksPlayable) * 100) : 0}%` }} /></div>
            <div className="muted small">{s.tasksDone} of {s.tasksPlayable} tasks done{s.tasksPendingContent > 0 ? ` · ${s.tasksPendingContent} more waiting for verified objectives` : ""}{s.prerequisite ? ` · builds on ${s.prerequisite}` : ""}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}
