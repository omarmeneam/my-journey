import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText, type Bookmark, type PageNote } from "../api";
import type { Overview } from "../engine/progression";
import type { Note } from "../engine/study";

interface Props { overview: Overview | null; campaignId: string | null; onRead(campaignId: string, pdfPage: number): void }
const BLANK = { id: null as number | null, kind: "note" as "note" | "snippet", title: "", body: "", chapterId: "" };

export function NotesApp({ overview, campaignId, onRead }: Props) {
  const campaign = useMemo(() => overview?.campaigns.find((c) => c.id === campaignId) ?? overview?.campaigns[0] ?? null, [overview, campaignId]);
  const [chapter, setChapter] = useState("");
  const [search, setSearch] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [form, setForm] = useState(BLANK);
  const [pageNotes, setPageNotes] = useState<PageNote[]>([]);
  const [marks, setMarks] = useState<Bookmark[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const cid = campaign?.id ?? null;

  const [reload, setReload] = useState(0);
  const load = useCallback(() => setReload((n) => n + 1), []);
  useEffect(() => {
    if (!cid) return;
    let stale = false; // a slower, older answer must not replace the one for the text now in the box
    api.studyNotes(cid, chapter || null, search).then((r) => { if (!stale) { setNotes(r); setErr(null); } }).catch((e) => { if (!stale) setErr(errText(e)); });
    return () => { stale = true; };
  }, [cid, chapter, search, reload]);
  useEffect(() => {
    if (!cid) return;
    api.listNotes(cid).then(setPageNotes).catch(() => setPageNotes([]));
    api.listBookmarks(cid).then(setMarks).catch(() => setMarks([]));
  }, [cid]);

  if (!overview || !campaign) return <div className="app-pad muted">No campaign is installed yet. Open the Library first.</div>;
  const chapterName = (id: string | null) => { const c = campaign.chapters.find((x) => x.id === id); return c ? `Ch. ${c.number} ${c.title}` : "No chapter"; };
  const save = async () => {
    setErr(null);
    try { await api.studyNoteSave(form.id, campaign.id, form.chapterId || null, form.kind, form.title, form.body); setForm(BLANK); load(); } catch (e) { setErr(errText(e)); }
  };

  return (
    <div className="app-pad notes-app" data-testid="notes">
      <h2>Notes and snippets</h2>
      <p className="muted small">Your own notes and code snippets for {campaign.title}, kept on this computer. Text is stored as typed and never run. Page notes and bookmarks made in the Reader are listed below.</p>
      <div className="row">
        <select value={chapter} onChange={(e) => setChapter(e.target.value)} aria-label="Chapter filter">
          <option value="">All chapters</option>
          {campaign.chapters.map((c) => <option key={c.id} value={c.id}>Ch. {c.number} {c.title}</option>)}
        </select>
        <input type="search" placeholder="Search notes" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search notes" data-testid="notes-search" />
      </div>
      <fieldset className="note-form" data-testid="note-form">
        <legend>{form.id === null ? "New note" : "Edit note"}</legend>
        <div className="row">
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as "note" | "snippet" })} aria-label="Kind"><option value="note">Note</option><option value="snippet">Code snippet</option></select>
          <select value={form.chapterId} onChange={(e) => setForm({ ...form, chapterId: e.target.value })} aria-label="Chapter"><option value="">No chapter</option>{campaign.chapters.map((c) => <option key={c.id} value={c.id}>Ch. {c.number} {c.title}</option>)}</select>
          <input type="text" placeholder="Title" maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} aria-label="Title" data-testid="note-title" />
        </div>
        <textarea rows={form.kind === "snippet" ? 6 : 4} className={form.kind === "snippet" ? "mono" : ""} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} aria-label="Text" data-testid="note-body" spellCheck={form.kind !== "snippet"} />
        <div className="row"><button className="btn" onClick={save} data-testid="note-save">Save</button>{form.id !== null && <button className="btn ghost" onClick={() => setForm(BLANK)}>Cancel</button>}</div>
      </fieldset>
      {err && <p className="error" role="alert">{err}</p>}
      <ul className="notes" data-testid="note-list">
        {notes.length === 0 && <li className="muted">Nothing here yet.</li>}
        {notes.map((n) => (
          <li key={n.id} className={`note-card ${n.kind}`}>
            <div className="row"><b>{n.title}</b><span className="badge">{n.kind === "snippet" ? "snippet" : "note"}</span><span className="muted small">{chapterName(n.chapterId)} · {n.updatedAt}</span></div>
            <pre className={n.kind === "snippet" ? "mono" : "plain"}>{n.body}</pre>
            <div className="row">
              <button className="btn small ghost" onClick={() => setForm({ id: n.id, kind: n.kind, title: n.title, body: n.body, chapterId: n.chapterId ?? "" })}>Edit</button>
              {n.kind === "snippet" && <button className="btn small ghost" onClick={() => navigator.clipboard?.writeText(n.body)}>Copy</button>}
              <button className="btn small ghost danger" onClick={() => api.studyNoteDelete(n.id).then(load).catch((e) => setErr(errText(e)))}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      <h2>In the Reader</h2>
      {marks.length === 0 && pageNotes.length === 0 && <p className="muted small">No bookmarks or page notes yet.</p>}
      <ul className="reader-marks">
        {marks.map((b) => <li key={`b${b.pdfPage}`}>Bookmark, PDF page {b.pdfPage}{b.label ? `: ${b.label}` : ""} <button className="btn small ghost" onClick={() => onRead(campaign.id, b.pdfPage)}>Open</button></li>)}
        {pageNotes.map((n) => <li key={`n${n.pdfPage}`}>Page {n.pdfPage}: {n.note.slice(0, 120)}{n.note.length > 120 ? "…" : ""} <button className="btn small ghost" onClick={() => onRead(campaign.id, n.pdfPage)}>Open</button></li>)}
      </ul>
    </div>
  );
}
