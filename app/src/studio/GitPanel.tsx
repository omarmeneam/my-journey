import { useCallback, useEffect, useState } from "react";
import { api, errText, type GitStatus } from "../api";

/** Local git for the task folder: status, diff and a confirmed commit. There is no remote and no push. */
export function GitPanel({ campaignId, taskId, flush }: { campaignId: string; taskId: string; flush(): Promise<void> }) {
  const [st, setSt] = useState<GitStatus | null>(null);
  const [diff, setDiff] = useState<{ path: string | null; text: string } | null>(null);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try { await flush(); setSt(await api.gitStatus(campaignId, taskId)); setErr(null); } catch (e) { setErr(errText(e)); }
  }, [campaignId, taskId, flush]);
  useEffect(() => { void refresh(); }, [refresh]);

  const wrap = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(errText(e)); } };
  const showDiff = (path: string | null) => wrap(async () => setDiff({ path, text: await api.gitDiff(campaignId, taskId, path) }));

  if (!st) return <p className="muted pad">{err ?? "Loading…"}</p>;
  if (!st.available) return <p className="pad">Git was not found on this computer, so version tracking is unavailable. Everything else works without it.</p>;
  if (!st.initialized) {
    return (
      <div className="pad" data-testid="git-uninit">
        <p>This project is not tracked yet. Tracking keeps a local history of your changes on this computer only: nothing is uploaded and there is no remote.</p>
        <button className="btn small" onClick={() => wrap(async () => { await api.gitInit(campaignId, taskId); await refresh(); })} data-testid="git-init">Start tracking this project</button>
        {err && <p className="error small" role="alert">{err}</p>}
      </div>
    );
  }
  return (
    <div className="git" data-testid="git">
      <div className="row wrap">
        <span className="muted small">Branch {st.branch ?? "?"} · {st.hasCommits ? "has commits" : "no commits yet"} · {st.changes.length} change{st.changes.length === 1 ? "" : "s"}</span>
        <button className="link small" onClick={() => void refresh()}>refresh</button>
        <button className="link small" onClick={() => void showDiff(null)} data-testid="git-diff-all">show all changes</button>
      </div>
      <ul className="problems">
        {st.changes.map((c) => (
          <li key={c.path}><button onClick={() => void showDiff(c.path)}><span className="kind">{c.kind}</span> {c.path}</button></li>
        ))}
        {st.changes.length === 0 && <li className="muted small">No changes since the last commit.</li>}
      </ul>
      {diff && <pre className="diff" data-testid="git-diff">{diff.text}</pre>}
      <div className="row">
        <input type="text" value={message} onChange={(e) => { setMessage(e.target.value); setConfirm(false); }} placeholder="Describe this change" aria-label="Commit message" maxLength={200} data-testid="git-message" />
        {!confirm
          ? <button className="btn small" disabled={st.changes.length === 0 || !message.trim()} onClick={() => setConfirm(true)} data-testid="git-commit">Commit…</button>
          : <><span className="small">Commit {st.changes.length} change{st.changes.length === 1 ? "" : "s"} locally?</span>
              <button className="btn small" onClick={() => wrap(async () => { const line = await api.gitCommit(campaignId, taskId, message, true); setNote(`Committed: ${line}`); setMessage(""); setConfirm(false); setDiff(null); await refresh(); })} data-testid="git-confirm">Yes, commit</button>
              <button className="btn small ghost" onClick={() => setConfirm(false)}>Cancel</button></>}
      </div>
      {note && <p className="ok small" data-testid="git-note">{note}</p>}
      {err && <p className="error small" role="alert">{err}</p>}
    </div>
  );
}
