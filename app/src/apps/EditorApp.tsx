import { useEffect, useState } from "react";
import { api, errText } from "../api";
import type { Campaign, CampaignSummary } from "../engine/campaign";

const TEMPLATE = JSON.stringify({
  schema: "myjourney.campaign.v1", id: "my-campaign", version: 1, title: "My campaign",
  book: { title: "My book", pdfPages: 100, pageOffset: 0 },
  levels: [{ rank: 1, cumulativeXp: 0 }, { rank: 2, cumulativeXp: 100 }],
  parts: [{ id: "part-1", title: "Part 1" }],
  chapters: [{ id: "ch-1", partId: "part-1", number: "1", title: "Chapter one", printedStart: 1, printedEnd: 10 }],
  tasks: [{ id: "ch-1-task", chapterId: "ch-1", title: "First task", kind: "challenge", printedPage: 2, bookXp: 50,
    assessment: { adapter: "unmapped" }, verification: "unverified" }],
}, null, 2);

interface Props { onImported(id: string): void }

export function EditorApp({ onImported }: Props) {
  const [text, setText] = useState(TEMPLATE);
  const [installed, setInstalled] = useState<CampaignSummary[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [ok, setOk] = useState<string | null>(null);
  const [preview, setPreview] = useState<Campaign | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () => api.listCampaigns().then(setInstalled).catch(() => undefined);
  useEffect(() => { void reload(); }, []);

  const clear = () => { setErrors([]); setOk(null); };

  const validate = async () => {
    clear(); setPreview(null);
    try {
      const s = await api.validateCampaign(text);
      setOk(`Valid: ${s.chapters} chapters, ${s.tasks} tasks, ${s.knownXp} book XP printed${s.unknownXpTasks ? `, ${s.unknownXpTasks} with unknown XP` : ""}, ${s.unverifiedTasks} not yet verified.`);
      setPreview(JSON.parse(text) as Campaign);
    } catch (e) { setErrors(Array.isArray(e) ? e.map(String) : [errText(e)]); }
  };

  const importText = async () => {
    clear(); setBusy(true);
    try {
      const s = await api.importCampaign(text);
      setOk(`Imported "${s.title}" v${s.version}. Earned progress is keyed by version, so existing progress is never changed.`);
      void reload(); onImported(s.id);
    } catch (e) { setErrors(Array.isArray(e) ? e.map(String) : [errText(e)]); }
    setBusy(false);
  };

  const importFile = async () => {
    clear(); setBusy(true);
    try {
      const s = await api.importCampaignFile();
      if (s) { setOk(`Imported "${s.title}" v${s.version} from file.`); void reload(); onImported(s.id); }
    } catch (e) { setErrors(Array.isArray(e) ? e.map(String) : [errText(e)]); }
    setBusy(false);
  };

  const loadInstalled = async (id: string) => {
    if (!id) return;
    clear();
    try { setText(await api.campaignJson(id)); } catch (e) { setErrors([errText(e)]); }
  };

  const exportFile = async (id: string) => {
    clear();
    try { if (await api.exportCampaignFile(id)) setOk("Exported."); } catch (e) { setErrors([errText(e)]); }
  };

  return (
    <div className="app-pad editor" data-testid="editor">
      <div className="row wrap">
        <button className="btn small" onClick={validate}>Validate</button>
        <button className="btn small" onClick={importText} disabled={busy}>Import</button>
        <button className="btn small ghost" onClick={importFile} disabled={busy}>Import from file…</button>
        <button className="btn small ghost" onClick={() => { setText(TEMPLATE); clear(); setPreview(null); }}>New from template</button>
        <label htmlFor="load-installed" className="sr-only">Load an installed campaign</label>
        <select id="load-installed" value="" onChange={(e) => void loadInstalled(e.target.value)}>
          <option value="">Load installed…</option>
          {installed.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <label htmlFor="export-installed" className="sr-only">Export an installed campaign</label>
        <select id="export-installed" value="" onChange={(e) => void exportFile(e.target.value)}>
          <option value="">Export to file…</option>
          {installed.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
      </div>
      <label htmlFor="manifest-text" className="sr-only">Campaign manifest (JSON)</label>
      <textarea id="manifest-text" className="manifest" spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setOk(null); }} />
      {errors.length > 0 && (
        <ul className="errors" role="alert" data-testid="editor-errors">{errors.slice(0, 40).map((m, i) => <li key={i}>{m}</li>)}{errors.length > 40 && <li>…and {errors.length - 40} more</li>}</ul>
      )}
      {ok && <p className="ok" role="status" data-testid="editor-ok">{ok}</p>}
      {preview && (
        <div className="preview" data-testid="editor-preview">
          {preview.parts.map((p) => (
            <div key={p.id}><b>{p.title}</b>: {preview.chapters.filter((c) => c.partId === p.id).map((c) => `${c.number}. ${c.title}`).join(" · ") || "no chapters"}</div>
          ))}
        </div>
      )}
      <p className="muted small">Manifests are plain JSON. They cannot contain commands, scripts or file paths, and the app checks every reference and page range before importing.</p>
    </div>
  );
}
