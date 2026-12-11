import { useCallback, useEffect, useState } from "react";
import { api, errText, type BookInfo } from "../api";
import { chaptersOfPart, tasksOfChapter, tasksOfPart, xpTotals, type Campaign, type CampaignSummary, type Task } from "../engine/campaign";

interface Props {
  campaignId: string | null;
  onSelect(id: string): void;
  onOpenReader(campaignId: string, pdfPage?: number): void;
  onOpenEditor(): void;
  onOpenStudio(campaignId: string, taskId: string): void;
  refreshKey: number;
}

const KIND: Record<Task["kind"], string> = {
  "knowledge-check": "Knowledge Check", challenge: "Challenge", boss: "Boss", "core-game": "Core game", expansion: "Expansion",
};

export function LibraryApp({ campaignId, onSelect, onOpenReader, onOpenEditor, onOpenStudio, refreshKey }: Props) {
  const [list, setList] = useState<CampaignSummary[] | null>(null);
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [book, setBook] = useState<BookInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const l = await api.listCampaigns();
      setList(l);
      const id = campaignId ?? l[0]?.id ?? null;
      if (id) {
        const [c, b] = await Promise.all([api.getCampaign(id), api.getBook(id)]);
        setCampaign(c); setBook(b);
        if (!campaignId && c) onSelect(c.id);
      } else { setCampaign(null); setBook(null); }
      setErr(null);
    } catch (e) { setErr(errText(e)); }
  }, [campaignId, onSelect]);
  useEffect(() => { void reload(); }, [reload, refreshKey]);

  const choose = async () => {
    if (!campaign) return;
    try { await api.pickBook(campaign.id, campaign.book.title); await reload(); } catch (e) { setErr(errText(e)); }
  };

  if (!list) return <div className="app-pad muted">{err ?? "Loading…"}</div>;
  if (list.length === 0) {
    return (
      <div className="app-pad" data-testid="library-empty">
        <h2>Library</h2>
        <p>No campaign is installed yet. A campaign maps a book to chapters, tasks and XP.</p>
        <button className="btn" onClick={onOpenEditor}>Open the Campaign Editor to import one</button>
        {err && <p className="error" role="alert">{err}</p>}
      </div>
    );
  }
  const totals = campaign ? xpTotals(campaign.tasks) : null;

  return (
    <div className="app-pad library" data-testid="library">
      <div className="row">
        <label htmlFor="campaign-select">Campaign</label>
        <select id="campaign-select" value={campaign?.id ?? ""} onChange={(e) => onSelect(e.target.value)}>
          {list.map((c) => <option key={c.id} value={c.id}>{c.title} (v{c.version})</option>)}
        </select>
        <button className="btn small ghost" onClick={onOpenEditor}>Campaign Editor</button>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {campaign && totals && (
        <>
          <h2>{campaign.title}</h2>
          <p className="muted" data-testid="library-totals">
            {campaign.chapters.length} chapters, {totals.tasks} tracker entries, {totals.known} book XP printed in the tracker
            {totals.unknownTasks > 0 && ` (${totals.unknownTasks} ${totals.unknownTasks === 1 ? "entry shows" : "entries show"} no readable XP and ${totals.unknownTasks === 1 ? "needs" : "need"} review)`}.
          </p>
          <div className="book-status" data-testid="book-status">
            {book?.available
              ? <>Book linked: <b>{book.fileName}</b> ({(book.sizeBytes / 1048576).toFixed(0)} MB){book.pageCount ? `, ${book.pageCount} pages` : ""}. </>
              : <>{book ? `The linked file ${book.fileName} is missing. ` : "No PDF is linked yet. "}</>}
            <button className="btn small" onClick={choose}>{book ? "Re-link PDF…" : "Choose PDF…"}</button>
            {book?.available && <button className="btn small" onClick={() => onOpenReader(campaign.id)}>Open reader</button>}
          </div>
          <h2>Chapter map</h2>
          {campaign.parts.map((p) => {
            const px = xpTotals(tasksOfPart(campaign, p.id));
            return (
              <details key={p.id} open={p === campaign.parts[0]}>
                <summary><b>{p.title}</b> <span className="muted">· {chaptersOfPart(campaign, p.id).length} chapters · {px.known} XP{px.unknownTasks ? " + unknown" : ""}</span></summary>
                <ul className="chapters">
                  {chaptersOfPart(campaign, p.id).map((ch) => {
                    const ts = tasksOfChapter(campaign, ch.id);
                    const cx = xpTotals(ts);
                    return (
                      <li key={ch.id}>
                        <div className="chapter-row">
                          <button className="link" onClick={() => setOpen(open === ch.id ? null : ch.id)} aria-expanded={open === ch.id}>
                            {ch.number}. {ch.title}
                          </button>
                          <span className="muted"> p. {ch.printedStart}–{ch.printedEnd}{ch.endDerived ? "*" : ""} · {ts.length} {ts.length === 1 ? "task" : "tasks"}{cx.known ? ` · ${cx.known} XP` : ""}</span>
                          {book?.available && <button className="btn small ghost" onClick={() => onOpenReader(campaign.id, ch.printedStart + campaign.book.pageOffset)}>Read</button>}
                        </div>
                        {open === ch.id && (
                          <ul className="tasks-list">
                            {ts.length === 0 && <li className="muted">No tracker entries in this chapter.</li>}
                            {ts.map((t) => (
                              <li key={t.id}>
                                <span className="kind">{KIND[t.kind]}</span> {t.title}
                                <span className="muted"> · p. {t.printedPage} · {t.bookXp === null ? "XP ? (needs review)" : `${t.bookXp} XP`}</span>
                                <span className={`badge ${t.verification}`} title={t.note}>{t.verification}</span>
                                {t.verification === "verified" && t.assessment.adapter !== "unmapped" && <button className="btn small ghost" onClick={() => onOpenStudio(campaign.id, t.id)} data-testid={`start-${t.id}`}>Start</button>}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            );
          })}
          <p className="muted small">* end page derived from the next chapter's start. “inferred” and “unverified” entries are not yet gradable; objectives are verified chapter by chapter before a task can award XP.</p>
        </>
      )}
    </div>
  );
}
