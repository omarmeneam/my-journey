import { STATUS_TEXT, type CheckOutcome } from "./model";

/** Result of a check. Hidden test cases show only pass or fail; answers and expected output of hidden cases never reach this component. */
export function GradeView({ outcome }: { outcome: CheckOutcome }) {
  const g = outcome.grade;
  const k = outcome.knowledge;
  const passed = g ? g.status === "pass" : !!k?.passed;
  const xp = outcome.completion?.newlyCompleted ? outcome.completion.bookXpAwarded : 0;
  return (
    <div className="grade" data-testid="grade" data-attempts={outcome.state.attempts} data-status={g?.status ?? (k?.passed ? "pass" : "wrong-output")}>
      <h3 className={passed ? "ok" : "error"}>{g ? STATUS_TEXT[g.status] : k?.passed ? "Passed" : "Not quite yet"}</h3>
      {g && <p>{g.message}</p>}
      {k && <p>{k.correct} of {k.total} correct.</p>}
      {outcome.completion?.newlyCompleted && (
        <p className="ok" data-testid="xp-awarded">Task complete{xp > 0 ? `: +${xp} book XP` : " (this task's XP is not set yet, so none was awarded)"}.</p>
      )}
      {outcome.completion && !outcome.completion.newlyCompleted && <p className="muted">Already completed earlier, so no XP is added again.</p>}
      {g?.cases.map((c, i) => (
        <details key={i} open={!c.passed && !c.hidden} className="case">
          <summary className={c.passed ? "ok" : "error"}>{c.passed ? "✓" : "✗"} {c.hidden ? "Hidden test" : c.name}</summary>
          {c.hidden ? <p className="muted small">The input and expected output of this test are hidden.</p> : (
            <div className="case-body">
              {c.input !== null && <><div className="muted small">Input</div><pre>{c.input || "(empty)"}</pre></>}
              {c.expected !== null && <><div className="muted small">Expected</div><pre>{c.expected}</pre></>}
              {c.actual !== null && <><div className="muted small">Your program printed</div><pre>{c.actual || "(nothing)"}</pre></>}
            </div>
          )}
          {c.note && <p className="error small">{c.note}</p>}
        </details>
      ))}
      {g && g.rules.length > 0 && (
        <ul className="rules">
          {g.rules.map((r, i) => <li key={i} className={r.passed ? "ok" : "error"}>{r.passed ? "✓" : "✗"} {r.detail}</li>)}
        </ul>
      )}
      {g?.lexicalChecksUsed && <p className="muted small">Some checks read the text of your code (a lexical check that ignores comments and strings), not a full analysis.</p>}
      {k && (
        <p className="muted small">Questions marked below were answered {k.correct === k.total ? "correctly" : "incorrectly or left blank"}; correct answers are not shown.</p>
      )}
    </div>
  );
}
