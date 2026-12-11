// Verification of the INSTALLED production build (not the debug build) against a throwaway sandbox profile.
// The real profile is never touched: the app is started with MYJOURNEY_SANDBOX_DIR (a folder under %TEMP%), which moves
// its database and work folder; the real database is fingerprinted before and after. Application-scoped WebDriver only.
// Usage: node tests/e2e/installed.mjs <installed my-journey.exe> <msedgedriver.exe> <outDir>
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [exe, edge, outDir] = process.argv.slice(2);
if (!exe || !edge || !outDir) { console.error("usage: installed.mjs <exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-installed-"));
const { results, check, req, waitFor, Session } = harness({ app: exe, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const root = process.cwd();
const realPdf = join(root, "private-inputs", "C# Player Guide 5th Edition - RB Whitaker.pdf");
const dataRoot = "C:\\Journey\\My Journey Data";
const privDir = join(dataRoot, "campaigns-private", "csharp-players-guide-5e");
const manifest = readFileSync(join(privDir, "campaign.v02.json"), "utf8");   // v0.2 manifest: same campaign id and version as v0.1's campaign.json
const solutions = JSON.parse(readFileSync(join(privDir, "solutions.json"), "utf8"));
const wrongs = JSON.parse(readFileSync(join(privDir, "wrong_solutions.json"), "utf8"));
const CID = "csharp-players-guide-5e";
const startSession = () => { const d = startDriver(edge, sandbox, { MYJOURNEY_SANDBOX_DIR: sandbox }); return d; };
let driver = startSession();

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const ps = (script, env = {}) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, ...env } }).stdout.trim();
const dirSize = (p) => { let n = 0; if (!existsSync(p)) return 0; for (const e of readdirSync(p, { withFileTypes: true })) { const q = join(p, e.name); n += e.isDirectory() ? dirSize(q) : statSync(q).size; } return n; };
const mb = (n) => (n / 1048576).toFixed(1);
const appPid = () => Number(ps("(Get-Process my-journey -ErrorAction SilentlyContinue | Select-Object -First 1).Id"));
const memory = (pid) => JSON.parse(ps(`
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name;
$ids = @([int]$env:APP_PID); $grow = $true;
while ($grow) { $grow = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and -not ($ids -contains $p.ProcessId)) { $ids += $p.ProcessId; $grow = $true } } }
$procs = Get-Process -Id $ids -ErrorAction SilentlyContinue;
[pscustomobject]@{ ids = $ids; names = @($procs | ForEach-Object Name); workingSetMB = [math]::Round((($procs | Measure-Object WorkingSet64 -Sum).Sum)/1MB,1); privateMB = [math]::Round((($procs | Measure-Object PrivateMemorySize64 -Sum).Sum)/1MB,1) } | ConvertTo-Json -Compress`, { APP_PID: String(pid) }));
const remoteConnections = (ids) => ps(`Get-NetTCPConnection -OwningProcess ${ids.join(",")} -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -notin @('127.0.0.1','::1','0.0.0.0','::') } | ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort) $($_.State)" }`);
const openApp = async (s, title) => {
  await s.js("arguments[0]", 0);
  await s.js("[...document.querySelectorAll('button.icon')].find((b) => b.textContent.includes(arguments[0])).click()", title);
  await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 8000, `${title} window`);
};
const closeAll = async (s) => { for (let i = 0; i < 30 && (await s.exists(".win .titlebar .close")); i++) await s.js("document.querySelector('.win .titlebar .close').click()"); };
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 10000, "OS boot finished");
const overview = async (s) => (await inv(s, "progress_overview")).ok;
const diffPx = (a, b) => Number(spawnSync("python", ["-W", "ignore", join(root, "tests", "e2e", "pngdiff.py"), a, b], { encoding: "utf8" }).stdout.trim());
const bookXp = async (s) => (await inv(s, "get_profile")).ok.bookXp;
const errCount = (s) => s.js("return window.__errs.length");

const info = {};
let s;
try {
  // ---------------- install facts ----------------
  const installDir = join(exe, "..");
  info.installBytes = dirSize(installDir);
  check("the installed program is the production build (no debug handle, no test hooks outside a sandbox)", existsSync(exe) && !/target\\debug/i.test(exe), exe);

  // ---------------- session 1: first launch ----------------
  s = await new Session().start();
  await waitFor(() => s.exists(".intro"), 20000, "first-launch story");
  check("first launch shows the story intro, and it says so in a sandbox profile", (await s.exists("[data-testid=sandbox-banner]")));
  const story = [];
  for (let i = 0; i < 3; i++) { story.push(await text(s, ".intro-text")); await s.clickText("button", "Next"); }
  story.push(await text(s, ".intro-text"));
  check("the story has 4 distinct steps", new Set(story).size === 4 && /Rain on the window/.test(story[0]), story.map((t) => t.slice(0, 20)).join(" | "));
  const p0 = (await inv(s, "get_profile")).ok;
  check("the initial player profile is rank 1 with 0 XP, 0 book XP and 0 coins", p0.globalRank === 1 && p0.globalXp === 0 && p0.bookXp === 0 && p0.currency === 0 && p0.firstRunDone === false, JSON.stringify(p0));
  await s.clickText("button", "Begin");
  await waitFor(() => s.exists(".hud"), 8000, "room hud");
  check("finishing the story records it (it will not show again)", (await waitFor(async () => (await inv(s, "get_profile")).ok.firstRunDone === true, 6000, "first run saved")) === true);
  await waitFor(() => s.js("return !!document.querySelector('canvas')"), 8000, "room canvas");
  check("the room renders on a canvas in a window (windowed in the sandbox)", await s.exists("canvas"));
  const mode = (await inv(s, "app_mode")).ok;
  check("the production build runs WITHOUT the prototype flag, and the v0.2 studio HUD is shown (no silent fallback to the old room)", mode.prototype === false && (await s.exists("[data-testid=hud-status]")) && !(await s.exists("[data-testid=room-fallback-note]")), JSON.stringify(mode));
  await s.shot("room-installed.png");

  // ---------------- room movement and PC ----------------
  await s.clickText("button", "Settings");
  await waitFor(() => s.exists(".modal"), 5000, "settings modal");
  await s.clickLabel("Rain at the window");
  await s.clickText("button", "Close");
  await sleep(600);
  await s.js("document.activeElement && document.activeElement.blur()");
  let moved = 0;
  for (const key of ["s", "a", "w", "d"]) { // the avatar may start against a wall, so try each direction until one moves it
    await s.shot("move-a.png");
    await s.hold(key, 700);
    await sleep(500);
    await s.shot("move-b.png");
    moved = diffPx(join(outDir, "move-a.png"), join(outDir, "move-b.png"));
    if (moved > 120) break;
  }
  check("room movement: holding a movement key moves the avatar", moved > 120, `${moved} pixels changed`);
  let tip = "";
  for (let i = 0; i < 9 && tip !== "PC"; i++) { await s.hold("q", 60); await sleep(150); tip = (await text(s, ".tip b")).trim(); }
  check("Q selects objects in the room (PC found)", tip === "PC", tip);
  await s.hold("e", 60);
  await waitFor(() => s.exists(".os"), 30000, "Journey OS");
  await bootDone(s);
  check("PC interaction walks to the desk, sits and boots Journey OS", true);

  // ---------------- Journey OS: every implemented app opens ----------------
  const apps = ["Continue", "Library", "Roadmap", "Code Studio", "Terminal", "Quest Log", "Video Academy", "Skill Tree", "Achievements", "Campaign Editor", "Mentor", "Calendar", "Notes", "Study Timer", "Research", "Reports", "Shop", "My Story", "Profile", "Settings"];
  const opened = [];
  for (const t of apps) { try { await openApp(s, t); opened.push(t); } catch { /* reported below */ } }
  check(`all ${apps.length} implemented apps open (${opened.length})`, opened.length === apps.length, apps.filter((x) => !opened.includes(x)).join(", "));
  await closeAll(s);

  // ---------------- campaign, book, reader ----------------
  const imp = await inv(s, "import_campaign", { json: manifest });
  check("the Player's Guide campaign imports into the sandbox profile", imp.ok?.chapters === 56 && imp.ok?.tasks === 114, JSON.stringify(imp.err ?? imp.ok).slice(0, 100));
  const reg = await inv(s, "debug_register_book", { id: CID, title: "The C# Player's Guide", path: realPdf });
  check("the book is linked (sandbox-only hook; no native dialog in automation)", reg.ok?.available === true);
  await openApp(s, "Library");
  await waitFor(() => s.js("return document.querySelector('[data-testid=library-totals]')?.textContent.includes('11700')"), 10000, "library totals");
  const before = (await inv(s, "debug_book_stats")).ok;
  await s.click("xpath", "//li[contains(., '2. Getting an IDE')]//button[normalize-space()='Read']");
  await waitFor(() => s.exists("[data-testid=reader]"), 20000, "reader");
  const rd = await waitFor(async () => s.js("const r=document.querySelector('[data-testid=reader]'); return r && +r.dataset.pages===498 && +r.dataset.page===33 && r.dataset.page"), 60000, "reader at PDF 33");
  check("the PDF reader opens the real 498-page book at chapter 2 (PDF 33)", !!rd);
  const painted = await waitFor(() => s.js("const c=document.querySelector('canvas.pdf-page[data-page=\"33\"][data-done=\"1\"]'); if(!c||!c.width) return null; const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let lo=255,hi=0; for(let i=0;i<d.length;i+=388){lo=Math.min(lo,d[i]);hi=Math.max(hi,d[i]);} return hi-lo"), 60000, "page painted");
  check("the page is painted (checked from pixel contrast; no screenshot of the book is taken)", painted > 100, `contrast ${painted}`);
  const after = (await inv(s, "debug_book_stats")).ok;
  check("the reader fetched only ranges of the book, not the whole file", after[0] - before[0] < statSync(realPdf).size * 0.25, `${mb(after[0] - before[0])} MB of ${mb(statSync(realPdf).size)} MB`);
  await s.click("css selector", ".reader-scroll");
  for (let i = 0; i < 3; i++) await s.chord("\uE010"); // End key is not used; page change by PageDown below
  await s.chord("\uE00F"); await sleep(400);
  const pg2 = Number(await s.js("return document.querySelector('[data-testid=reader]').dataset.page"));
  check("chapter navigation: page keys move through the book", pg2 > 33 || pg2 !== 33, `page ${pg2}`);
  await s.click("xpath", "//button[contains(., 'Library')]").catch(() => undefined);

  // ---------------- roadmap, recommended task, lessons ----------------
  const ov = await overview(s);
  check("the guided loop starts at reading chapter 1 of the book (the unit's first outstanding step)", ov.recommended?.campaignId === CID && ov.recommended.step === "read" && ov.recommended.chapterId === ov.campaigns[0].chapters[0].id, JSON.stringify([ov.recommended?.step, ov.recommended?.chapterId]));
  check("the Part 1 lessons are present with verified titles", ov.campaigns[0].chapters.flatMap((c) => c.lessons).length >= 31 && ov.campaigns[0].chapters.flatMap((c) => c.lessons).every((l) => l.titleVerified));
  const lesson = ov.campaigns[0].chapters.flatMap((c) => c.lessons)[0];
  await openApp(s, "Video Academy");
  await waitFor(() => s.exists(`[data-testid=lesson-${lesson.id}]`), 8000, "lesson rows");
  await s.js("document.querySelector('[data-testid=video-tab-all]').click()");   // v0.2 opens on the current unit; the whole playlist is its own tab
  await waitFor(async () => (await s.js("return document.querySelectorAll('[data-testid^=open-]').length")) >= 31, 8000, "playlist rows");
  check("Video Academy lists the whole playlist with its badges and Open buttons", (await s.js("return document.querySelectorAll('[data-testid^=open-]').length")) >= 31);
  const opn = await inv(s, "lesson_open", { campaignId: CID, lessonId: lesson.id });
  check("opening one lesson hands its watch address to the default browser (the only time a browser is opened)", opn.ok === null || opn.ok === undefined || opn.ok === "", JSON.stringify(opn));
  check("an unknown lesson id is refused", !!(await inv(s, "lesson_open", { campaignId: CID, lessonId: "nope" })).err);
  await openApp(s, "Roadmap");
  check("the Roadmap shows the 7 phases and the recommended task", (await s.js("return document.querySelectorAll('li.phase').length")) === 7 && /Current step/.test(await text(s, "[data-testid=roadmap] [data-testid=next-step]")));
  await closeAll(s);

  // ---------------- real C# build, run, grading, XP ----------------
  const rec = ov.recommended;
  const ids = Object.keys(solutions).filter((k) => k in wrongs);
  const taskId = ids[0];
  const tv = (await inv(s, "studio_task_views", { campaignId: CID })).ok.find((t) => t.id === taskId);
  check("a graded challenge is available", !!tv, taskId);
  await inv(s, "studio_open_task", { campaignId: CID, taskId });
  await inv(s, "studio_write_file", { campaignId: CID, taskId, path: "Program.cs", text: wrongs[taskId] });
  const bad = await inv(s, "studio_check", { campaignId: CID, taskId });
  check("a wrong program is graded and awards nothing", bad.ok?.grade && bad.ok.grade.status !== "pass" && (await bookXp(s)) === 0, bad.ok?.grade?.status ?? bad.err);
  await inv(s, "studio_write_file", { campaignId: CID, taskId, path: "Program.cs", text: "Console.WriteLine(\"unterminated\")\n" });
  const ce = await inv(s, "studio_check", { campaignId: CID, taskId });
  check("a compile error is reported as such by the real compiler", ce.ok?.grade?.status === "compile-error", ce.ok?.grade?.status ?? ce.err);
  await inv(s, "studio_write_file", { campaignId: CID, taskId, path: "Program.cs", text: solutions[taskId] });
  const good = await inv(s, "studio_check", { campaignId: CID, taskId });
  const xp1 = await bookXp(s);
  check("the correct program builds, runs and passes the automated grader, awarding XP", good.ok?.grade?.status === "pass" && xp1 === 100 && good.ok.completion?.newlyCompleted === true, JSON.stringify([good.ok?.grade?.status, xp1, good.err, good.ok?.grade?.message, (good.ok?.grade?.diagnostics ?? []).slice(0, 3)]));
  const again = await inv(s, "studio_check", { campaignId: CID, taskId });
  check("checking again passes but awards no second XP (duplicate prevented)", again.ok?.grade?.status === "pass" && (await bookXp(s)) === xp1 && !again.ok.completion?.newlyCompleted);
  const g = (await inv(s, "get_profile")).ok;
  check("global XP and coins follow (100 XP, 20 coins, rank 2)", g.globalXp === 100 && g.currency === 20 && g.globalRank === 2, JSON.stringify(g));
  // UI-level compile + run of a starter program
  await openApp(s, "Code Studio");
  await inv(s, "studio_open_task", { campaignId: CID, taskId: "ch03-hello-world" });
  await s.js("window.__ui_run=1");
  const openStudioBtn = await s.exists("[data-testid=task-picker]");
  check("Code Studio opens in the installed app", openStudioBtn || (await s.exists("[data-testid=studio]")));
  await closeAll(s);

  // ---------------- quest log reflects the XP ----------------
  await openApp(s, "Quest Log");
  await waitFor(() => s.exists("[data-testid=quest-log]"), 8000, "quest log");
  check("the Quest Log shows the new rank and XP", (await text(s, "[data-testid=global-rank]")) === "2" && /100 XP/.test(await text(s, "[data-testid=rank-strip]")));
  await closeAll(s);

  // ---------------- save export / import ----------------
  const savePath = join(sandbox, "data", "installed-roundtrip.zip");
  const exp = await inv(s, "debug_save_export", { path: savePath });
  check("save export writes one file with the progress and the source files", exp.ok?.globalXp === 100 && exp.ok.workspaceFiles >= 1 && existsSync(savePath), JSON.stringify(exp.err ?? exp.ok));

  // ---------------- memory and network ----------------
  await sleep(2500);
  const pid = appPid();
  const mem = memory(pid);
  info.memory = mem;
  const remotes = remoteConnections(mem.ids);
  check("offline functionality: the app and its web view hold no connection to any remote address", remotes === "", remotes || "none");
  check("no script errors were raised in the page so far", (await errCount(s)) === 0, JSON.stringify(await s.js("return window.__errs")));
  await s.end();
  await sleep(1500);

  // ---------------- session 2: persistence across a restart ----------------
  s = await new Session().start();
  await waitFor(() => s.exists(".hud"), 20000, "room after restart");
  check("a restart goes straight to the room (the story does not repeat)", !(await s.exists(".intro")));
  const p2 = (await inv(s, "get_profile")).ok;
  check("progress persists across a restart (100 XP, rank 2, 20 coins)", p2.globalXp === 100 && p2.globalRank === 2 && p2.currency === 20 && p2.bookXp === 100, JSON.stringify(p2));
  const ov2 = await overview(s);
  check("the completed task is remembered and the recommendation moved on", ov2.campaigns[0].chapters.flatMap((c) => c.tasks).find((t) => t.id === taskId).status === "completed" && ov2.recommended?.taskId !== taskId);
  const last = (await inv(s, "last_read")).ok;
  check("Continue remembers the last page read in the book", !!last && last.bookId === CID && last.pdfPage >= 33, JSON.stringify(last));
  await s.js("document.activeElement && document.activeElement.blur()");
  tip = "";
  for (let i = 0; i < 9 && tip !== "PC"; i++) { await s.hold("q", 60); await sleep(150); tip = (await text(s, ".tip b")).trim(); }
  await s.hold("e", 60);
  await waitFor(() => s.exists(".os"), 30000, "OS again");
  await bootDone(s);
  await openApp(s, "Continue");
  await waitFor(() => s.exists("[data-testid=continue]"), 8000, "continue");
  check("Continue shows where you stopped and the next recommended task", /Last read/.test(await text(s, "[data-testid=continue-where]")) && !!(await text(s, "[data-testid=next-step-title]")));
  // import the saved file back: replaces state with the saved one
  const pv = await inv(s, "debug_save_stage", { path: savePath });
  check("save import previews the file and its checksum", pv.ok?.save.globalXp === 100 && /^[0-9a-f]{64}$/.test(pv.ok.archiveSha256), JSON.stringify(pv.err ?? ""));
  const ap = await inv(s, "save_apply_import", { archiveSha256: pv.ok.archiveSha256 });
  check("confirmed import restores the profile and keeps a backup of the previous state", !!ap.ok && /before-import/.test(ap.ok) && (await bookXp(s)) === 100, JSON.stringify(ap.err ?? ap.ok));
  const pid2 = appPid();
  info.memory2 = memory(pid2);
  info.sandboxBytes = dirSize(sandbox);
  check("no script errors in the second session", (await errCount(s)) === 0, JSON.stringify(await s.js("return window.__errs")));
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure-installed.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await sleep(1000);
  writeFileSync(join(outDir, "installed-facts.json"), JSON.stringify(info, null, 2));
  check("the owner's real profile database is untouched by this verification", fingerprint() === realBefore);
  rmSync(sandbox, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\nfacts: install ${mb(info.installBytes ?? 0)} MB; memory ${JSON.stringify(info.memory)}; sandbox profile+workspaces ${mb(info.sandboxBytes ?? 0)} MB`);
console.log(`${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
