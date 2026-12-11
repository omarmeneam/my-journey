// E2E for M2: campaign import/validation, library, PDF reader (range loading, virtualisation, bookmarks, notes, resume).
// Uses a generated synthetic PDF and a throwaway profile. The owner's private book is only opened (never captured)
// in the optional last section, in the same throwaway profile, and no screenshot is taken of it.
// Usage: node tests/e2e/reader.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const ENTER = "\uE007";
import { grayFor, makePdf } from "./make-pdf.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: reader.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-reader-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-pdf-"));
const { results, check, req, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();

const sample = readFileSync(new URL("../../campaigns/sample-synthetic/campaign.json", import.meta.url), "utf8");
const pdfPath = join(workDir, "synthetic-book.pdf");
const pdfSize = makePdf(pdfPath, { pages: 40 });
const driver = startDriver(edge, dataDir);

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:e}))", cmd, args);
const setManifest = (s, text) => s.js("const t=document.querySelector('#manifest-text'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t, arguments[0]); t.dispatchEvent(new Event('input',{bubbles:true}))", text);
const readerState = (s) => s.js("const r=document.querySelector('[data-testid=reader]'); return r && {page:+r.dataset.page,pages:+r.dataset.pages,fit:r.dataset.fit,zoom:r.dataset.zoom,marked:r.dataset.bookmarked}");
const canvasCount = (s) => s.js("return document.querySelectorAll('canvas.pdf-page').length");
const gray = (s, n) => s.js("const c=document.querySelector(`canvas.pdf-page[data-page=\"${arguments[0]}\"][data-done=\"1\"]`); if(!c||!c.width) return null; const d=c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data; return d[0]", n);
const pageDone = (s, n, label) => waitFor(async () => { const g = await gray(s, n); return g !== null && Math.abs(g - grayFor(n)) <= 12 ? g : false; }, 20000, label ?? `page ${n} rendered`);
const type = async (s, css, text) => { const id = await s.find("css selector", css); await req("POST", s.p(`/element/${id}/clear`), {}); await req("POST", s.p(`/element/${id}/value`), { text }); };
const openApp = async (s, title) => { await s.clickText("button", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const closeAll = async (s) => { while (await s.exists(".win .titlebar .close")) await s.click("css selector", ".win .titlebar .close"); };
const bootToOs = async (s) => {
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 6000);
};

let s;
let realBookOpened = false; // never capture a screenshot once the owner's private book may be on screen
try {
  // ================= session 1 =================
  s = await new Session().start();
  await bootToOs(s);

  // --- Campaign Editor: validation errors are specific, valid manifests import
  await openApp(s, "Campaign Editor");
  const bad = JSON.parse(sample);
  bad.tasks[0].chapterId = "nope";
  bad.tasks[1].assessment = { adapter: "console-io", params: { command: "calc.exe" } };
  await setManifest(s, JSON.stringify(bad));
  await s.clickText("button", "Validate");
  const errs = await waitFor(() => s.js("return document.querySelector('[data-testid=editor-errors]')?.textContent || ''"), 5000, "validation errors");
  check("editor reports a reference to an unknown chapter", /unknown chapter/.test(errs), errs.slice(0, 80));
  check("editor rejects a command key in assessment params", /key not allowed/.test(errs));
  await setManifest(s, "{ not json");
  await s.clickText("button", "Validate");
  check("editor reports malformed JSON", /invalid JSON/i.test(await waitFor(() => s.js("return document.querySelector('[data-testid=editor-errors]')?.textContent || ''"), 5000)));
  await setManifest(s, sample);
  await s.clickText("button", "Validate");
  const ok = await waitFor(() => s.js("return document.querySelector('[data-testid=editor-ok]')?.textContent || ''"), 5000, "valid message");
  check("editor validates the synthetic sample", /Valid: 4 chapters, 6 tasks, 400 book XP printed, 1 with unknown XP/.test(ok), ok.slice(0, 100));
  check("editor shows a preview of parts and chapters", /First Steps/.test(await s.js("return document.querySelector('[data-testid=editor-preview]')?.textContent || ''")));
  check("validating does not import anything", ((await inv(s, "list_campaigns")).ok ?? []).length === 0);
  await s.clickText("button", "Import");
  await waitFor(async () => ((await inv(s, "list_campaigns")).ok ?? []).length === 1, 5000, "campaign imported");
  check("importing stores the campaign in SQLite", true);
  await s.clickText("button", "Import");
  check("re-importing the same version replaces it (still one)", ((await inv(s, "list_campaigns")).ok ?? []).length === 1);
  await closeAll(s);

  // --- Library before a book is linked
  await openApp(s, "Library");
  check("library lists the campaign and its chapter map", await waitFor(() => s.js("return document.querySelector('[data-testid=library]')?.textContent.includes('First Steps')"), 5000, "library"));
  check("library says no PDF is linked yet", /No PDF is linked/.test(await s.js("return document.querySelector('[data-testid=book-status]').textContent")));
  const totals = await s.js("return document.querySelector('[data-testid=library-totals]').textContent");
  check("library totals are the printed values and flag unknown XP", /400 book XP/.test(totals) && /no readable XP/.test(totals), totals.slice(0, 120));
  await s.clickText("button", "1. First Steps");
  const taskText = await s.js("return document.querySelector('.tasks-list').textContent");
  check("expanding a chapter lists its tasks with XP and verification", /Echo Machine/.test(taskText) && /50 XP/.test(taskText) && /verified/.test(taskText));
  await s.click("css selector", "details:nth-of-type(2) summary");
  await s.clickText("button", "3. Going Further");
  check("an unknown XP value is shown as needing review, never guessed", /XP \? \(needs review\)/.test(await s.js("return document.querySelector('.library').textContent")));
  await closeAll(s);

  // --- Reader needs a book
  await openApp(s, "Reader");
  check("reader asks to choose a PDF when none is linked", await s.exists("[data-testid=reader-needs-book]"));
  // wrong id / non-PDF registration is refused
  const txt = join(workDir, "fake.pdf");
  (await import("node:fs")).writeFileSync(txt, "not a pdf");
  check("registering a non-PDF file is refused", !!(await inv(s, "debug_register_book", { id: "sample-synthetic", title: "x", path: txt })).err);
  const reg = await inv(s, "debug_register_book", { id: "sample-synthetic", title: "Synthetic Test Book", path: pdfPath });
  check("a real PDF registers and reports available", reg.ok?.available === true && reg.ok.sizeBytes === pdfSize, JSON.stringify(reg).slice(0, 80));
  await closeAll(s);

  // --- Library -> Read at chapter 2 start (printed 11 -> PDF 15)
  await openApp(s, "Library");
  await waitFor(() => s.js("return document.querySelector('[data-testid=book-status]')?.textContent.includes('Book linked')"), 5000, "book linked");
  check("library shows the linked book", true);
  await s.click("xpath", "//li[contains(., '2. Second Steps')]//button[normalize-space()='Read']");
  await waitFor(() => s.exists("[data-testid=reader]"), 10000, "reader");
  const r15 = await waitFor(async () => { const r = await readerState(s); return r && r.pages === 40 && r.page === 15 && r; }, 20000, "reader at page 15");
  check("opening a chapter lands on its first page (printed 11 = PDF 15)", !!r15);
  check("the right page content rendered (page 15)", !!(await pageDone(s, 15)));
  const statsOpen = (await inv(s, "debug_book_stats")).ok;
  // 30% not 25%: the v0.2 quest bar takes 40 px of reading height, which mounts one more neighbouring page (4 instead of 3 canvases, about 0.45 MB of this 0.5 MB-a-page file); the real book check below stays at 25%
  // the measurement behind the 30 %: which pages were mounted and how much each cost (V2-R5.4 asks for it to be recorded)
  const mountedOpen = await s.js("return document.querySelector('[data-testid=reader-scroll]')?.dataset.mounted ?? ''");
  const barH = await s.js("return Math.round(document.querySelector('[data-testid=quest-bar]')?.getBoundingClientRect().height ?? 0)");
  const nMounted = mountedOpen ? mountedOpen.split(",").length : 0;
  check("opening and showing one page fetched only a small part of the file", statsOpen[0] < pdfSize * 0.3 && statsOpen[1] > 1,
    `${(statsOpen[0] / 1048576).toFixed(1)} MB of ${(pdfSize / 1048576).toFixed(1)} MB in ${statsOpen[1]} requests; mounted pages [${mountedOpen}] (${nMounted}), ${(statsOpen[0] / 1048576 / Math.max(1, nMounted)).toFixed(2)} MB per mounted page; quest bar ${barH} px`);
  check("only a few canvases exist, not one per page", (await canvasCount(s)) <= 8, `${await canvasCount(s)} canvases`);
  const label = await s.js("return document.querySelector('[data-testid=page-of]').textContent");
  check("toolbar shows PDF page, total and chapter", /PDF 15 \/ 40/.test(label) && /Ch\. 2/.test(label), label);

  // navigation
  await s.click("css selector", "button[aria-label='Next page']");
  check("Next page moves to 16", !!(await waitFor(async () => (await readerState(s)).page === 16, 5000)));
  await pageDone(s, 16);
  await type(s, "#page-input", "p. 30" + ENTER);
  check("typing a printed page jumps to PDF 34", !!(await waitFor(async () => (await readerState(s)).page === 34, 5000)));
  await pageDone(s, 34);
  await type(s, "#page-input", "pdf 3" + ENTER);
  check("typing 'pdf 3' jumps to PDF page 3 (front matter)", !!(await waitFor(async () => (await readerState(s)).page === 3, 5000)));
  await pageDone(s, 3);
  await type(s, "#page-input", "999" + ENTER);
  check("an invalid page shows a message and does not move", /no page "999"/.test(await waitFor(() => s.js("return document.querySelector('.warn')?.textContent || ''"), 3000)) && (await readerState(s)).page === 3);
  await s.clickText("button", "Dismiss");

  // zoom and fit
  await s.click("css selector", "button[aria-label='Zoom in']");
  const z1 = await readerState(s);
  check("zoom in switches to a custom zoom of 120%", z1.fit === "custom" && z1.zoom === "1.20", `${z1.fit} ${z1.zoom}`);
  await s.clickText("button", "Page");
  check("fit page works", (await readerState(s)).fit === "page");
  await s.clickText("button", "Width");
  check("fit width works", (await readerState(s)).fit === "width");
  check("changing zoom keeps the same page in view", (await readerState(s)).page === 3, `page ${(await readerState(s)).page}`);
  const sc = await s.rect(".reader-scroll");
  const pw = await s.rect(".reader-slot");
  check("fit width fills the reading area", Math.abs(pw.w - (sc.w - 48 - (await s.js("return document.querySelector('.reader-scroll').offsetWidth - document.querySelector('.reader-scroll').clientWidth")))) < 30, `${pw.w | 0} in ${sc.w | 0}`);

  // keyboard: focus the reading area, PageDown / End
  await s.click("css selector", ".reader-scroll");
  await s.chord("\uE00F"); // PageDown
  check("PageDown key goes to the next page", !!(await waitFor(async () => (await readerState(s)).page === 4, 5000)));
  await s.chord("\uE011"); // Home
  check("Home key goes to page 1", !!(await waitFor(async () => (await readerState(s)).page === 1, 5000)));
  await s.chord("\uE010"); // End
  check("End key goes to the last page", !!(await waitFor(async () => (await readerState(s)).page === 40, 8000)));
  await pageDone(s, 40);
  check("pages are virtualised near the end too", (await canvasCount(s)) <= 8, `${await canvasCount(s)} canvases`);

  // regression: after a chapter jump and a manual scroll, a zoom keeps the page being read (not the old jump target)
  await s.clickText("button", "Chapters");
  await s.click("xpath", "//button[contains(@class,'side-item') and contains(., 'Going Further')]");
  check("a chapter in the side panel jumps to its first page (printed 21 = PDF 25)", !!(await waitFor(async () => (await readerState(s)).page === 25, 5000)));
  await s.js("const sc=document.querySelector('.reader-scroll'); const slot=document.querySelector('.reader-pages').offsetHeight/40; sc.scrollTop = 29*slot");
  await waitFor(async () => (await readerState(s)).page === 30, 5000, "manual scroll to page 30");
  const zoomBefore = (await readerState(s)).zoom;
  await s.click("css selector", "button[aria-label='Zoom out']");
  // state-based (V2-R5.1): wait until the new zoom is applied and the layout settled, instead of a fixed 500 ms
  await waitFor(async () => (await readerState(s)).zoom !== zoomBefore, 5000, "zoom applied");
  await waitFor(() => s.js("return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))"), 2000, "layout settled");
  check("zooming after a manual scroll keeps the page being read", (await readerState(s)).page === 30, `page ${(await readerState(s)).page}`);
  await s.clickText("button", "Width");

  // bookmark + note
  await type(s, "#page-input", "pdf 20" + ENTER);
  await waitFor(async () => (await readerState(s)).page === 20, 5000);
  await s.click("css selector", "button[aria-label='Bookmark this page']");
  check("bookmark toggles on", !!(await waitFor(async () => (await readerState(s)).marked === "1", 3000)));
  check("bookmark is stored", !!(await waitFor(async () => ((await inv(s, "list_bookmarks", { id: "sample-synthetic" })).ok ?? []).some((b) => b.pdfPage === 20), 3000)));
  await s.clickText("button", "Marks");
  check("Marks tab lists the bookmark", /p\. 16/.test(await s.js("return document.querySelector('.side-body').textContent")));
  await s.click("css selector", "button[title='Note for this page']");
  const noteId = await s.find("css selector", "#page-note");
  await req("POST", s.p(`/element/${noteId}/value`), { text: "remember the synthetic detail" });
  check("note is saved to SQLite", !!(await waitFor(async () => ((await inv(s, "list_notes", { id: "sample-synthetic" })).ok ?? []).some((n) => n.pdfPage === 20 && /synthetic detail/.test(n.note)), 5000)));

  await req("POST", s.p(`/element/${noteId}/value`), { text: " + more" });
  await type(s, "#page-input", "pdf 21" + ENTER);
  await waitFor(async () => (await readerState(s)).page === 21, 5000);
  await req("POST", s.p(`/element/${noteId}/value`), { text: "note on the next page" });
  check("notes on two pages edited within a second are both saved", !!(await waitFor(async () => {
    const n = (await inv(s, "list_notes", { id: "sample-synthetic" })).ok ?? [];
    return n.some((x) => x.pdfPage === 20 && /more/.test(x.note)) && n.some((x) => x.pdfPage === 21 && /next page/.test(x.note));
  }, 6000)));

  // thumbnails
  await s.clickText("button", "Pages");
  check("thumbnails render lazily", !!(await waitFor(async () => (await s.js("return document.querySelectorAll('.thumb img').length")) >= 3, 15000, "thumbnails")));
  check("only visible thumbnails are rendered", (await s.js("return document.querySelectorAll('.thumb img').length")) < 40);

  // range loading: far less than the whole 20 MB file has been served
  const stats = (await inv(s, "debug_book_stats")).ok;
  check("after browsing around, the reader still had not read the whole file", stats[0] < pdfSize * 0.9 && stats[1] > 2, `${(stats[0] / 1048576).toFixed(1)} MB of ${(pdfSize / 1048576).toFixed(1)} MB in ${stats[1]} requests`);
  await s.shot("10-reader-synthetic.png");

  // wait until the debounced position save has stored the page on screen (state-based, V2-R5.1), then check what Continue will show
  const onScreen = (await readerState(s)).page;
  const saved = await waitFor(async () => { const r = (await inv(s, "get_reader_state", { id: "sample-synthetic" })).ok; return r?.pdfPage === onScreen ? r : false; }, 10000, "reader position saved").catch(async () => (await inv(s, "get_reader_state", { id: "sample-synthetic" })).ok);
  check("reader position is saved", saved.pdfPage >= 1 && saved.pdfPage <= 40, `page ${saved.pdfPage}`);
  const errs1 = await s.js("return window.__errs");
  check("no uncaught script errors in the reader session", errs1.length === 0, errs1.join(" | ").slice(0, 160));
  await s.js("window.__TAURI_INTERNALS__.invoke('quit_app')");
  await s.gone();
  await s.end();

  // ================= session 2: resume, missing file, wrong edition =================
  s = await new Session().start();
  await bootToOs(s);
  await openApp(s, "Continue");
  const where = await waitFor(() => s.js("return document.querySelector('[data-testid=continue-where]')?.textContent || ''"), 5000, "continue text");
  check("Continue reports the last page read", new RegExp(`PDF page ${saved.pdfPage}\\b`).test(where), where);
  await s.clickText("button", "Resume reading");
  await waitFor(() => s.exists("[data-testid=reader]"), 10000, "reader after resume");
  const resumed = await waitFor(async () => { const r = await readerState(s); return r && r.pages === 40 && r; }, 20000, "reader state");
  check("the reader resumes at the saved page", resumed.page === saved.pdfPage, `${resumed.page} vs ${saved.pdfPage}`);
  await pageDone(s, saved.pdfPage);
  check("the saved fit mode is restored", resumed.fit === "width");
  await s.clickText("button", "Marks");
  check("bookmarks persist across restarts", /p\. 16/.test(await s.js("return document.querySelector('.side-body').textContent")));
  await type(s, "#page-input", "pdf 25" + ENTER);
  await waitFor(async () => (await readerState(s)).page === 25, 5000);
  const savedBeforeClose = await waitFor(async () => { const r = (await inv(s, "get_reader_state", { id: "sample-synthetic" })).ok; return r?.pdfPage === 25 ? r : false; }, 10000, "page 25 saved").catch(async () => (await inv(s, "get_reader_state", { id: "sample-synthetic" })).ok);
  await closeAll(s);
  await openApp(s, "Reader");
  const reopened = await waitFor(async () => { const r = await readerState(s); return r && r.pages === 40 && r; }, 20000, "reader reopened");
  check("reopening the Reader restores the last position, not the earlier Resume jump", reopened.page === 25, `page ${reopened.page}; saved before closing: ${savedBeforeClose.pdfPage}`);
  await closeAll(s);

  // missing file: the app reports it and offers to re-link; nothing crashes
  renameSync(pdfPath, pdfPath + ".moved");
  await openApp(s, "Reader");
  check("a missing book is reported with a re-link option", await waitFor(() => s.js("return document.querySelector('[data-testid=reader-needs-book]')?.textContent.includes('cannot be found')"), 10000, "missing file panel"));
  check("book protocol answers 404 for a missing file", (await s.jsAsync("const done=arguments[arguments.length-1]; fetch('http://book.localhost/sample-synthetic',{headers:{Range:'bytes=0-9'}}).then(r=>done(r.status),()=>done(-1))")) === 404);
  check("book protocol answers 404 for an unknown id", (await s.jsAsync("const done=arguments[arguments.length-1]; fetch('http://book.localhost/not-registered').then(r=>done(r.status),()=>done(-1))")) === 404);
  renameSync(pdfPath + ".moved", pdfPath);
  await inv(s, "debug_register_book", { id: "sample-synthetic", title: "Synthetic Test Book", path: pdfPath });
  check("range request returns 206 with Content-Range", (await s.jsAsync("const done=arguments[arguments.length-1]; fetch('http://book.localhost/sample-synthetic',{headers:{Range:'bytes=0-9'}}).then(r=>done([r.status,r.headers.get('content-range'),r.headers.get('content-length')]),()=>done(null))"))?.[0] === 206);
  check("an out-of-range request returns 416", (await s.jsAsync("const done=arguments[arguments.length-1]; fetch('http://book.localhost/sample-synthetic',{headers:{Range:'bytes=999999999-'}}).then(r=>done(r.status),()=>done(-1))")) === 416);
  check("path tricks in the book id are refused", (await s.jsAsync("const done=arguments[arguments.length-1]; fetch('http://book.localhost/..%5C..%5Cwindows%5Cwin.ini').then(r=>done(r.status),()=>done(-1))")) === 404);
  await closeAll(s);

  // wrong edition: a 10-page PDF against a 40-page campaign
  const small = join(workDir, "small.pdf");
  makePdf(small, { pages: 10, imgW: 64, imgH: 80 });
  await inv(s, "debug_register_book", { id: "sample-synthetic", title: "Synthetic Test Book", path: small });
  await openApp(s, "Reader");
  check("a PDF with the wrong page count triggers a warning", await waitFor(() => s.js("return /has 10 pages but the campaign expects 40/.test(document.querySelector('.reader .warn')?.textContent||'')"), 15000, "mismatch warning"));
  await closeAll(s);

  // ================= optional: the owner's real book (private; opened locally, nothing recorded) =================
  const realPdf = join(process.cwd(), "private-inputs", "C# Player Guide 5th Edition - RB Whitaker.pdf");
  const privateManifest = join(process.env.MYJOURNEY_DATA_ROOT ?? join(process.cwd(), "..", "My Journey Data"), "campaigns-private", "csharp-players-guide-5e", "campaign.json");
  if (existsSync(realPdf) && existsSync(privateManifest)) {
    realBookOpened = true;
    const imp = await inv(s, "import_campaign", { json: readFileSync(privateManifest, "utf8") });
    check("private C# Player's Guide manifest imports", imp.ok?.chapters === 56 && imp.ok?.tasks === 114 && imp.ok?.knownXp === 11700, JSON.stringify(imp).slice(0, 120));
    const breg = await inv(s, "debug_register_book", { id: "csharp-players-guide-5e", title: "The C# Player's Guide", path: realPdf });
    check("the real book registers", breg.ok?.available === true);
    const before = (await inv(s, "debug_book_stats")).ok;
    const t0 = Date.now();
    await s.js("window.__reopen=1");
    await openApp(s, "Library");
    await waitFor(() => s.js("return document.querySelector('[data-testid=book-status]')?.textContent.includes('Book linked')"), 8000);
    await s.click("css selector", "#campaign-select");
    await s.js("const sel=document.querySelector('#campaign-select'); const o=[...sel.options].find(o=>/Player/.test(o.text)); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(sel,o.value); sel.dispatchEvent(new Event('change',{bubbles:true}))");
    await waitFor(() => s.js("return document.querySelector('[data-testid=library-totals]')?.textContent.includes('11700')"), 8000, "real campaign totals");
    check("library shows the tracker total 11700 and one unknown-XP entry", /1 entry shows no readable XP/.test(await s.js("return document.querySelector('[data-testid=library-totals]').textContent")));
    await s.click("xpath", "//li[contains(., '2. Getting an IDE')]//button[normalize-space()='Read']");
    await waitFor(() => s.exists("[data-testid=reader]"), 15000, "real reader");
    const rr = await waitFor(async () => { const r = await readerState(s); return r && r.pages === 498 && r.page === 33 && r; }, 60000, "real book at PDF 33 (printed 11)");
    check("real book opens at 498 pages and chapter 2 (printed 11) starts at PDF 33", !!rr);
    const painted = await waitFor(async () => s.js("const c=document.querySelector('canvas.pdf-page[data-page=\"33\"][data-done=\"1\"]'); if(!c||!c.width) return null; const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let min=255,max=0; for(let i=0;i<d.length;i+=4*97){min=Math.min(min,d[i]);max=Math.max(max,d[i]);} return max-min"), 60000, "real page painted");
    check("the real page rendered with contrast (not blank)", painted > 100, `range ${painted}`);
    const secs = (Date.now() - t0) / 1000;
    const after = (await inv(s, "debug_book_stats")).ok;
    const bookSize = statSync(realPdf).size;
    check("opening the real book fetched only ranges", after[0] - before[0] < bookSize * 0.25, `${((after[0] - before[0]) / 1048576).toFixed(1)} MB of ${(bookSize / 1048576).toFixed(0)} MB in ${after[1] - before[1]} requests, ${secs.toFixed(1)} s`);
    await s.click("css selector", ".reader-scroll");
    await s.chord("\uE010");
    check("the real book scrolls to its last page", !!(await waitFor(async () => (await readerState(s)).page === 498, 30000)));
    check("real book keeps few canvases", (await canvasCount(s)) <= 8, `${await canvasCount(s)}`);
    console.log("INFO  real-book DOM memory: " + JSON.stringify(await s.js("return performance.memory ? {usedMB:(performance.memory.usedJSHeapSize/1048576)|0} : null")));
  } else {
    console.log("SKIP  real book section (private files not present)");
  }
  const errs2 = await s.js("return window.__errs");
  check("no uncaught script errors in session 2", errs2.length === 0, errs2.join(" | ").slice(0, 160));
  await s.end();
} catch (e) {
  check("test run completed without an exception", false, String(e.message ?? e));
  if (s?.id) { if (!realBookOpened) { try { await s.shot("zz-reader-failure.png"); } catch { /* ignore */ } } await s.end(); }
} finally {
  driver.kill();
  try { rmSync(dataDir, { recursive: true, force: true }); rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
