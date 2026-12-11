import { useState } from "react";
import { api, errText, type SavePreview, type SaveSummary } from "../api";

const row = (s: SaveSummary) => `${s.globalXp} global XP · ${s.bookXp} book XP · ${s.currency} coins · ${s.tasksCompleted} tasks completed · ${s.workspaceFiles} source file${s.workspaceFiles === 1 ? "" : "s"}`;

/** Export the whole profile to one file, or replace it from a save after an explicit, previewed confirmation. */
export function SavesSection({ onReplaced }: { onReplaced(): void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<SavePreview | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr(null); setMsg(null);
    try { await f(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <section data-testid="saves">
      <h2>Saves</h2>
      <p className="muted small">A save is one file holding your progress, settings, notes and your own source files. It contains no book, no campaign PDF and nothing from outside My Journey. Importing replaces your current progress, so the current state is saved first.</p>
      <div className="row-actions">
        <button className="btn" disabled={busy} onClick={() => run(async () => { const s = await api.saveExport(); setMsg(s ? `Saved: ${row(s)}.` : "Cancelled."); })} data-testid="save-export">Export a save…</button>
        <button className="btn ghost" disabled={busy} onClick={() => run(async () => { setSure(false); const p = await api.savePickImport(); setPreview(p); if (!p) setMsg("Cancelled."); })} data-testid="save-import">Import a save…</button>
      </div>
      {preview && (
        <div className="next-step" role="group" aria-label="Confirm import" data-testid="save-preview">
          <p><b>This save</b> (made {preview.save.createdAt.slice(0, 10)}): {row(preview.save)}</p>
          <p><b>Right now</b>: {row(preview.current)}</p>
          <p className="muted small">Replacing keeps a copy of your current progress in the exports folder first. Source files with the same name are overwritten; nothing else is deleted. Checksums were verified: {preview.archiveSha256.slice(0, 12)}…</p>
          <label className="row"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="save-confirm" /><span>Yes, replace my current progress with this save.</span></label>
          <div className="row-actions">
            <button className="btn danger" disabled={!sure || busy} data-testid="save-apply" onClick={() => run(async () => { const name = await api.saveApplyImport(preview.archiveSha256); setPreview(null); setMsg(`Imported. Your previous state was saved as ${name}.`); onReplaced(); })}>Replace my progress</button>
            <button className="btn ghost" disabled={busy} onClick={() => { setPreview(null); void api.saveCancelImport(); }}>Cancel</button>
          </div>
        </div>
      )}
      {msg && <p role="status" data-testid="save-msg">{msg}</p>}
      {err && <p className="error" role="alert" data-testid="save-error">{err}</p>}
    </section>
  );
}
