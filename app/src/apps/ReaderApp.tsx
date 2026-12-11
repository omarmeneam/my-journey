import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, bookUrl, errText, type BookInfo, type Bookmark } from "../api";
import { chapterAtPdfPage, chaptersOfPart, pageLabel, parsePageInput, pdfPageOf, printedPageOf, type Campaign } from "../engine/campaign";
import { openPdf, thumbCache, type OpenedPdf } from "../reader/pdf";
import { PageView, Thumb } from "../reader/PageView";
import { QuestBar } from "../ui/QuestBar";
import type { Overview } from "../engine/progression";

export interface ReaderTarget { page: number; nonce: number }
type Fit = "width" | "page" | "custom";
const GAP = 14;
const PAD = 24;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 4;
const MAX_MOUNTED = 8;

interface Props {
  campaignId: string; target: ReaderTarget | null; onTargetUsed(nonce: number): void;
  /** The guided loop, for the quest bar (optional: the Reader works without it). */
  overview?: Overview | null; onChanged?(): void; onOpenApp?(id: string): void; onStart?(campaignId: string, taskId: string): void;
}

export function ReaderApp({ campaignId, target, onTargetUsed, overview, onChanged, onOpenApp, onStart }: Props) {
  const [campaign, setCampaign] = useState<Campaign | null | undefined>(undefined);
  const [book, setBook] = useState<BookInfo | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  /** Bumped whenever the PDF is (re)linked so the viewer reopens it even if id and size are unchanged. */
  const [linkGen, setLinkGen] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([api.getCampaign(campaignId), api.getBook(campaignId)]);
      setCampaign(c); setBook(b); setErr(null);
    } catch (e) { setErr(errText(e)); }
  }, [campaignId]);
  useEffect(() => { void refresh(); }, [refresh]);

  const choose = async () => {
    if (!campaign) return;
    try { if (await api.pickBook(campaignId, campaign.book.title)) setLinkGen((g) => g + 1); await refresh(); } catch (e) { setErr(errText(e)); }
  };

  if (campaign === undefined || book === undefined) return <div className="app-pad muted">{err ?? "Loading…"}</div>;
  if (!campaign) {
    return <div className="app-pad"><h2>No campaign</h2><p>Import a campaign in the Campaign Editor or the Library first.</p>{err && <p className="error">{err}</p>}</div>;
  }
  if (!book || !book.available) {
    return (
      <div className="app-pad" data-testid="reader-needs-book">
        <h2>{campaign.book.title}</h2>
        <p>{book ? `The registered file ${book.fileName} cannot be found. Choose it again to re-link it.` : "No PDF is linked to this campaign yet."}</p>
        <p className="muted">The PDF stays where it is on your disk. My Journey only reads the pages you open and never copies or uploads the file.</p>
        <button className="btn" onClick={choose}>Choose the PDF…</button>
        {err && <p className="error" role="alert">{err}</p>}
      </div>
    );
  }
  return (
    <div className="reader-wrap">
      {overview && onChanged && onOpenApp && onStart && <QuestBar rec={overview.recommended} campaignId={campaignId} onChanged={onChanged} onOpenApp={onOpenApp} onStart={onStart} />}
      <div className="reader-fill"><Viewer key={`${book.id}:${book.sizeBytes}:${linkGen}`} campaign={campaign} book={book} target={target} onTargetUsed={onTargetUsed} onRelink={choose} /></div>
    </div>
  );
}

function Viewer({ campaign, book, target, onTargetUsed, onRelink }: { campaign: Campaign; book: BookInfo; target: ReaderTarget | null; onTargetUsed(nonce: number): void; onRelink(): void }) {
  const [pdf, setPdf] = useState<OpenedPdf | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [pageErr, setPageErr] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const [fit, setFit] = useState<Fit>("width");
  const [zoom, setZoom] = useState(1);
  const [panel, setPanel] = useState<"chapters" | "pages" | "marks" | null>("chapters");
  const [marks, setMarks] = useState<Bookmark[]>([]);
  const [notes, setNotes] = useState<Map<number, string>>(new Map());
  const [noteOpen, setNoteOpen] = useState(false);
  const [pageText, setPageText] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const wantPage = useRef<number | null>(null);
  const lastTarget = useRef(0);
  /** Page at the top of the view as of the last scroll event, so a zoom/resize can keep the same page in view. */
  const anchor = useRef(1);

  // open the document and restore reader state
  useEffect(() => {
    let dead = false;
    let opened: OpenedPdf | null = null;
    (async () => {
      try {
        const o = await openPdf(bookUrl(book.id), (e) => { if (!dead) setLoadErr(e.message); });
        opened = o;
        if (dead) return;
        const [st, m, n] = await Promise.all([api.getReaderState(book.id), api.listBookmarks(book.id), api.listNotes(book.id)]);
        if (dead) return;
        setPdf(o); setMarks(m); setNotes(new Map(n.map((x) => [x.pdfPage, x.note])));
        setFit(st.fit); setZoom(st.zoom);
        wantPage.current = Math.min(Math.max(st.pdfPage, 1), o.numPages);
        void api.setBookPages(book.id, o.numPages).catch(() => undefined);
      } catch (e) { if (!dead) setLoadErr(errText(e)); }
    })();
    return () => { dead = true; if (opened) void opened.task.destroy(); thumbCache.clear(); };
  }, [book.id]);

  // track the scroll area size
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [pdf]);

  const aspect = pdf ? pdf.height / pdf.width : 1.25;
  const innerW = Math.max(size.w - PAD * 2, 200);
  const cssW = useMemo(() => {
    if (!pdf) return innerW;
    if (fit === "page") return Math.max(Math.min(innerW, (Math.max(size.h - PAD * 2, 200)) / aspect), 120);
    return Math.max(innerW * (fit === "custom" ? zoom : 1), 120);
  }, [pdf, fit, zoom, innerW, size.h, aspect]);
  const cssH = cssW * aspect;
  const slot = cssH + GAP;
  const n = pdf?.numPages ?? 0;
  const current = n ? Math.min(Math.max(Math.floor((scrollTop + size.h * 0.3) / slot) + 1, 1), n) : 1;

  const scrollToPage = useCallback((p: number, smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: (p - 1) * slot, behavior: smooth ? "smooth" : "auto" });
  }, [slot]);

  const goTo = useCallback((p: number) => {
    if (!n) return;
    const page = Math.min(Math.max(Math.round(p), 1), n);
    anchor.current = page;
    scrollToPage(page);
  }, [n, scrollToPage]);

  // keep the same page in view after any layout change (zoom, fit, window size) and on first open
  useLayoutEffect(() => {
    if (!pdf || size.w === 0) return;
    const p = wantPage.current ?? anchor.current;
    // Record the page we scroll to right away: a scrollbar appearing re-runs this effect before the scroll event reports it.
    anchor.current = p;
    scrollToPage(p);
    wantPage.current = null;
    restored.current = true;
  }, [pdf, cssW, size.w, size.h]);

  // "open at page" requests from other apps
  useEffect(() => {
    if (!target || target.nonce === lastTarget.current || !pdf) return;
    lastTarget.current = target.nonce;
    goTo(target.page);
    onTargetUsed(target.nonce); // consumed: a later remount must restore the saved position, not replay this jump
  }, [target, pdf, goTo, onTargetUsed]);

  // persist reader state (debounced)
  useEffect(() => {
    if (!pdf || !restored.current) return;
    const t = setTimeout(() => { void api.saveReaderState(book.id, current, zoom, fit).catch(() => undefined); }, 600);
    return () => clearTimeout(t);
  }, [pdf, book.id, current, zoom, fit]);

  useEffect(() => { setPageText(printedPageOf(campaign, current) >= 1 ? String(printedPageOf(campaign, current)) : `pdf ${current}`); }, [current, campaign]);

  const mounted = useMemo(() => {
    if (!n) return [] as number[];
    const first = Math.max(1, Math.floor(scrollTop / slot) + 1 - 1);
    const last = Math.min(n, Math.floor((scrollTop + size.h) / slot) + 1 + 1);
    const all: number[] = [];
    for (let p = first; p <= last; p++) all.push(p);
    if (all.length <= MAX_MOUNTED) return all;
    return all.sort((a, b) => Math.abs(a - current) - Math.abs(b - current)).slice(0, MAX_MOUNTED);
  }, [n, scrollTop, slot, size.h, current]);

  const isMarked = marks.some((m) => m.pdfPage === current);
  const toggleMark = async () => {
    try {
      const label = pageLabel(campaign, current);
      await api.toggleBookmark(book.id, current, label);
      setMarks(await api.listBookmarks(book.id));
    } catch (e) { setPageErr(errText(e)); }
  };

  const noteText = notes.get(current) ?? "";
  const noteTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const pendingNotes = useRef(new Map<number, string>());
  const flushNote = useCallback((page: number) => {
    const t = noteTimers.current.get(page);
    if (t) clearTimeout(t);
    noteTimers.current.delete(page);
    const text = pendingNotes.current.get(page);
    if (text === undefined) return;
    pendingNotes.current.delete(page);
    void api.saveNote(book.id, page, text).catch((e) => setPageErr(errText(e)));
  }, [book.id]);
  const saveNote = (page: number, text: string) => {
    setNotes((m) => { const c = new Map(m); if (text) c.set(page, text); else c.delete(page); return c; });
    pendingNotes.current.set(page, text);
    const old = noteTimers.current.get(page);
    if (old) clearTimeout(old);
    noteTimers.current.set(page, setTimeout(() => flushNote(page), 700));
  };
  // never lose an edit when the reader closes or switches book
  useEffect(() => () => { for (const page of [...pendingNotes.current.keys()]) flushNote(page); }, [flushNote]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const k = e.key;
    if (k === "PageDown" || k === "ArrowRight") goTo(current + 1);
    else if (k === "PageUp" || k === "ArrowLeft") goTo(current - 1);
    else if (k === "Home") goTo(1);
    else if (k === "End") goTo(n);
    else if (k === "+" || k === "=") { setFit("custom"); setZoom((z) => Math.min(MAX_ZOOM, +(z * 1.2).toFixed(3))); }
    else if (k === "-") { setFit("custom"); setZoom((z) => Math.max(MIN_ZOOM, +(z / 1.2).toFixed(3))); }
    else if (k.toLowerCase() === "b") void toggleMark();
    else return;
    e.preventDefault();
  };

  const submitPage = (e: React.FormEvent) => {
    e.preventDefault();
    const p = parsePageInput(campaign, pageText, n);
    if (p) goTo(p); else setPageErr(`There is no page "${pageText}" (the book has ${n} PDF pages).`);
  };

  const onPageError = useCallback((m: string) => setPageErr(m), []);
  if (loadErr) {
    return (
      <div className="app-pad" role="alert">
        <h2>Cannot open the book</h2><p>{loadErr}</p>
        <button className="btn" onClick={onRelink}>Choose the PDF again…</button>
      </div>
    );
  }
  const chapter = chapterAtPdfPage(campaign, current);
  const mismatch = pdf && pdf.numPages !== campaign.book.pdfPages;

  return (
    <div className="reader" data-testid="reader" data-page={current} data-pages={n} data-fit={fit} data-zoom={zoom.toFixed(2)}
      data-bookmarked={isMarked ? "1" : "0"}>
      <div className="reader-bar" role="toolbar" aria-label="Reader controls">
        <button className="btn small" onClick={() => setPanel(panel ? null : "chapters")} aria-pressed={panel !== null} title="Show or hide the side panel">☰</button>
        <button className="btn small" onClick={() => goTo(current - 1)} disabled={current <= 1} aria-label="Previous page">◀</button>
        <form onSubmit={submitPage} className="page-form">
          <label className="sr-only" htmlFor="page-input">Go to page</label>
          <input id="page-input" value={pageText} onChange={(e) => setPageText(e.target.value)} size={7} aria-describedby="page-hint" />
          <span id="page-hint" className="muted" data-testid="page-of">PDF {current} / {n}{chapter ? ` · Ch. ${chapter.number}` : ""}</span>
        </form>
        <button className="btn small" onClick={() => goTo(current + 1)} disabled={current >= n} aria-label="Next page">▶</button>
        <span className="sep" />
        <button className="btn small" onClick={() => { setFit("custom"); setZoom((z) => Math.max(MIN_ZOOM, +(z / 1.2).toFixed(3))); }} aria-label="Zoom out">−</button>
        <span className="muted zoom-label" data-testid="zoom-label">{fit === "width" ? "Fit width" : fit === "page" ? "Fit page" : `${Math.round(zoom * 100)}%`}</span>
        <button className="btn small" onClick={() => { setFit("custom"); setZoom((z) => Math.min(MAX_ZOOM, +(z * 1.2).toFixed(3))); }} aria-label="Zoom in">+</button>
        <button className={`btn small ${fit === "width" ? "on" : ""}`} onClick={() => { setFit("width"); setZoom(1); }}>Width</button>
        <button className={`btn small ${fit === "page" ? "on" : ""}`} onClick={() => setFit("page")}>Page</button>
        <span className="sep" />
        <button className={`btn small ${isMarked ? "on" : ""}`} onClick={toggleMark} aria-pressed={isMarked} aria-label="Bookmark this page" title="Bookmark (B)">{isMarked ? "★" : "☆"}</button>
        <button className={`btn small ${noteOpen ? "on" : ""}`} onClick={() => setNoteOpen(!noteOpen)} aria-pressed={noteOpen} title="Note for this page">✎{noteText ? " •" : ""}</button>
      </div>
      {mismatch && (
        <div className="warn" role="alert">
          This PDF has {pdf.numPages} pages but the campaign expects {campaign.book.pdfPages}. Page numbers may not line up: check you chose the right edition.
        </div>
      )}
      {pageErr && <div className="warn" role="alert">{pageErr} <button className="link" onClick={() => setPageErr(null)}>Dismiss</button></div>}
      <div className="reader-main">
        {panel && (
          <nav className="reader-side" aria-label="Book navigation">
            <div className="tabs" role="tablist">
              {(["chapters", "pages", "marks"] as const).map((t) => (
                <button key={t} role="tab" aria-selected={panel === t} className={panel === t ? "on" : ""} onClick={() => setPanel(t)}>
                  {t === "chapters" ? "Chapters" : t === "pages" ? "Pages" : `Marks${marks.length ? ` (${marks.length})` : ""}`}
                </button>
              ))}
            </div>
            <div className="side-body">
              {panel === "chapters" && campaign.parts.map((p) => (
                <div key={p.id}>
                  <div className="side-part">{p.title}</div>
                  {chaptersOfPart(campaign, p.id).map((ch) => (
                    <button key={ch.id} className={`side-item ${chapter?.id === ch.id ? "on" : ""}`} onClick={() => goTo(pdfPageOf(campaign, ch.printedStart))}>
                      <b>{ch.number}</b> {ch.title}<span className="muted"> p. {ch.printedStart}</span>
                    </button>
                  ))}
                </div>
              ))}
              {panel === "pages" && pdf && Array.from({ length: n }, (_, i) => i + 1).map((p) => (
                <Thumb key={p} doc={pdf.doc} bookId={book.id} pageNum={p} aspect={aspect} active={p === current} label={pageLabel(campaign, p)} onGo={goTo} />
              ))}
              {panel === "marks" && (marks.length === 0
                ? <p className="muted pad">No bookmarks yet. Press B or ☆ to mark a page.</p>
                : marks.map((m) => (
                  <button key={m.pdfPage} className="side-item" onClick={() => goTo(m.pdfPage)}>★ {pageLabel(campaign, m.pdfPage)}{notes.has(m.pdfPage) ? " ✎" : ""}</button>
                )))}
            </div>
          </nav>
        )}
        <div className="reader-scroll" ref={scroller} tabIndex={0} onKeyDown={onKey} onScroll={(e) => { const top = e.currentTarget.scrollTop; anchor.current = Math.min(Math.max(Math.floor((top + size.h * 0.3) / slot) + 1, 1), n); setScrollTop(top); }}
          aria-label="Book pages" data-testid="reader-scroll" data-mounted={mounted.join(",")}>
          {!pdf && <p className="muted pad">Opening the book…</p>}
          {pdf && (
            <div className="reader-pages" style={{ height: n * slot, width: cssW + PAD * 2 }}>
              {mounted.map((p) => (
                <div key={p} className="reader-slot" style={{ top: (p - 1) * slot + GAP / 2, left: PAD, width: cssW, height: cssH }}>
                  <PageView doc={pdf.doc} pageNum={p} width={cssW} height={cssH} onError={onPageError} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {noteOpen && (
        <div className="reader-note">
          <label htmlFor="page-note">Note for {pageLabel(campaign, current)} (saved on this computer)</label>
          <textarea id="page-note" rows={3} value={noteText} maxLength={20000} onChange={(e) => saveNote(current, e.target.value)} />
        </div>
      )}
    </div>
  );
}
