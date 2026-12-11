import { useCallback, useEffect, useState } from "react";
import { api, errText, type StoryCard, type StoryInput, type StoryKind, type StoryPreview } from "../api";

const KINDS: { kind: StoryKind; title: string }[] = [
  { kind: "work", title: "Work" }, { kind: "education", title: "Education" }, { kind: "project", title: "Projects" },
  { kind: "certificate", title: "Certificates" }, { kind: "skill", title: "Skills" }, { kind: "note", title: "Notes" },
];
const BLANK: StoryInput = { kind: "work", title: "", org: "", starts: "", ends: "", body: "", url: "" };
const when = (c: StoryInput) => [c.starts, c.ends].filter(Boolean).join(" – ");

export function MyStoryApp() {
  const [cards, setCards] = useState<StoryCard[]>([]);
  const [form, setForm] = useState<{ id: number | null; card: StoryInput } | null>(null);
  const [preview, setPreview] = useState<{ p: StoryPreview; picked: boolean[] } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { api.storyCards().then(setCards).catch((e) => setErr(errText(e))); }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (f: () => Promise<unknown>) => { setErr(null); setMsg(null); try { await f(); } catch (e) { setErr(errText(e)); } load(); };

  const save = () => run(async () => { if (!form) return; await api.storyCardSave(form.id, form.card); setForm(null); });
  const pick = () => run(async () => { const p = await api.storyImportPick(); if (p) setPreview({ p, picked: p.cards.map(() => true) }); });
  const commit = () => run(async () => {
    if (!preview) return;
    const r = await api.storyImportCommit(preview.p.cards.filter((_, i) => preview.picked[i]));
    setPreview(null); setMsg(`Added ${r.added} card${r.added === 1 ? "" : "s"}${r.skipped ? `; ${r.skipped} already on the wall were skipped` : ""}.`);
  });

  return (
    <div className="app-pad story-app" data-testid="story">
      <h2>My Story</h2>
      <p className="muted small" data-testid="story-note">A wall of cards about your own history: work, study, projects, certificates and skills. You type them or import them from the data export LinkedIn sends you (a .zip you download yourself). <b>Nothing here gives XP, coins, ranks or skills</b>: the wall is for you, and it is separate from what you prove in the app. Every card is your own account of your history: the app does not verify any of it. The app never contacts LinkedIn and does not fetch your public profile; if that is ever added it will ask every single time.</p>
      <div className="row">
        <button className="btn" onClick={() => setForm({ id: null, card: BLANK })} data-testid="story-add">Add a card</button>
        <button className="btn ghost" onClick={pick} data-testid="story-import">Import a LinkedIn data export…</button>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p role="status" className="muted small" data-testid="story-msg">{msg}</p>}

      {preview && (
        <section className="note-form" data-testid="story-preview">
          <h3>Found in the export</h3>
          <p className="muted small">Read: {preview.p.read.join(", ")}.{preview.p.missing.length > 0 && ` Not found: ${preview.p.missing.join(", ")}.`} {preview.p.unopened} other file{preview.p.unopened === 1 ? "" : "s"} in the archive (messages, connections and so on) {preview.p.unopened === 1 ? "was" : "were"} not opened.{preview.p.truncated > 0 && ` The wall holds at most 500 cards, so ${preview.p.truncated} more in the export are not listed.`} Nothing is saved until you press the button, and you choose which cards.</p>
          <ul className="col">
            {preview.p.cards.map((c, i) => (
              <li key={i}><label className="row"><input type="checkbox" checked={preview.picked[i] ?? false} onChange={(e) => setPreview({ ...preview, picked: preview.picked.map((v, k) => (k === i ? e.target.checked : v)) })} /> <span className="badge">{c.kind}</span> <b>{c.title}</b> <span className="muted small">{c.org}{when(c) ? ` · ${when(c)}` : ""}</span></label></li>
            ))}
          </ul>
          <div className="row"><button className="btn" onClick={commit} disabled={!preview.picked.some(Boolean)} data-testid="story-commit">Add the {preview.picked.filter(Boolean).length} chosen</button><button className="btn ghost" onClick={() => setPreview(null)}>Cancel</button></div>
        </section>
      )}

      {form && (
        <fieldset className="note-form" data-testid="story-form">
          <legend>{form.id === null ? "New card" : "Edit card"}</legend>
          <div className="row">
            <select value={form.card.kind} onChange={(e) => setForm({ ...form, card: { ...form.card, kind: e.target.value as StoryKind } })} aria-label="Kind">{KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.title}</option>)}</select>
            <input type="text" maxLength={120} placeholder="Title" value={form.card.title} onChange={(e) => setForm({ ...form, card: { ...form.card, title: e.target.value } })} aria-label="Title" data-testid="story-title" />
            <input type="text" maxLength={120} placeholder="Organisation" value={form.card.org} onChange={(e) => setForm({ ...form, card: { ...form.card, org: e.target.value } })} aria-label="Organisation" />
          </div>
          <div className="row">
            <input type="text" maxLength={30} placeholder="From (any format)" value={form.card.starts} onChange={(e) => setForm({ ...form, card: { ...form.card, starts: e.target.value } })} aria-label="From" />
            <input type="text" maxLength={30} placeholder="To (blank if current)" value={form.card.ends} onChange={(e) => setForm({ ...form, card: { ...form.card, ends: e.target.value } })} aria-label="To" />
            <input type="text" maxLength={300} placeholder="Link (https:// only, shown as text)" value={form.card.url} onChange={(e) => setForm({ ...form, card: { ...form.card, url: e.target.value } })} aria-label="Link" />
          </div>
          <textarea rows={4} maxLength={4000} value={form.card.body} onChange={(e) => setForm({ ...form, card: { ...form.card, body: e.target.value } })} aria-label="Details" data-testid="story-body" />
          <div className="row"><button className="btn" onClick={save} data-testid="story-save">Save</button><button className="btn ghost" onClick={() => setForm(null)}>Cancel</button></div>
        </fieldset>
      )}

      {cards.length === 0 && !preview && !form && <p className="muted">The wall is empty. Add a card or import your LinkedIn export.</p>}
      {KINDS.map(({ kind, title }) => {
        const mine = cards.filter((c) => c.kind === kind);
        if (mine.length === 0) return null;
        return (
          <section key={kind} data-testid={`story-${kind}`}>
            <h3>{title}</h3>
            {kind === "skill" ? (
              <div className="row">{mine.map((c) => <span key={c.id} className="badge" title={c.source === "linkedin-export" ? "From your LinkedIn export" : "Typed by you"}>{c.title} <button className="btn small ghost" aria-label={`Edit ${c.title}`} onClick={() => setForm({ id: c.id, card: { kind: c.kind, title: c.title, org: c.org, starts: c.starts, ends: c.ends, body: c.body, url: c.url } })}>✎</button> <button className="btn small ghost danger" aria-label={`Remove ${c.title}`} onClick={() => run(() => api.storyCardDelete(c.id))}>✕</button></span>)}</div>
            ) : mine.map((c) => (
              <article key={c.id} className="note-card">
                <div className="row"><b>{c.title}</b>{c.org && <span>· {c.org}</span>}<span className="muted small">{when(c)}</span><span className={`badge ${c.source === "manual" ? "" : "inferred"}`}>{c.source === "manual" ? "typed by you" : "from LinkedIn export"}</span></div>
                {c.body && <pre className="plain">{c.body}</pre>}
                {c.url && <div className="muted small">{c.url}</div>}
                <div className="row"><button className="btn small ghost" onClick={() => setForm({ id: c.id, card: { kind: c.kind, title: c.title, org: c.org, starts: c.starts, ends: c.ends, body: c.body, url: c.url } })}>Edit</button><button className="btn small ghost danger" onClick={() => run(() => api.storyCardDelete(c.id))}>Delete</button></div>
              </article>
            ))}
          </section>
        );
      })}
    </div>
  );
}
