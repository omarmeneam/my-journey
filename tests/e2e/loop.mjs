// E2E for the v0.2 guided learning loop (Read, Watch, Practise): one source of truth in the Rust core, shown by Continue,
// Quest Log and Video Academy. Application-scoped WebDriver only, throwaway profile; no video is ever opened.
// Usage: node tests/e2e/loop.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: loop.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-loop-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/loop-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir);
const CID = "loop-synthetic";

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const overview = async (s) => (await inv(s, "progress_overview")).ok;
const openApp = async (s, title) => { await s.clickText("button", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const toOs = async (s) => {
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
};
const kinds = (rec) => rec?.outstanding.map((o) => o.kind).join();

let s;
try {
  s = await new Session().start();
  await toOs(s);
  const imp = await inv(s, "import_campaign", { json: fixture });
  check("a manifest with the new lesson fields imports", !!imp.ok, imp.err ?? "");
  const dupe = JSON.parse(fixture);
  dupe.lessons[1].videoId = dupe.lessons[0].videoId;
  check("a video placed by two lessons is refused", !!(await inv(s, "import_campaign", { json: JSON.stringify(dupe) })).err);

  let ov = await overview(s);
  let rec = ov.recommended;
  check("the first step is reading chapter 1; the open items are read, the two required videos, then the challenge", rec?.step === "read" && rec.chapterId === "ch-1" && kinds(rec) === "read,watch,watch,practice", JSON.stringify(rec?.outstanding?.map((o) => o.kind)));
  check("the deferred and the optional video are not steps", !rec.outstanding.some((o) => o.id === "l-def" || o.id === "l-sup"));
  const unit1 = ov.campaigns[0].chapters[0].unit;
  check("the unit keeps reading, videos and challenges apart", unit1.readingDone === false && unit1.videosRequired === 2 && unit1.videosDeferred === 1 && unit1.supplementaryTotal === 1 && unit1.challengesRequired === 1 && !unit1.complete, JSON.stringify(unit1));

  await openApp(s, "Continue");
  const ct = await waitFor(() => text(s, "[data-testid=next-step]"), 8000, "next step");
  check("Continue shows the read step with a way to mark it", /Current step · Read/.test(ct) && (await s.exists("[data-testid=next-step-mark-read]")), ct.slice(0, 120));

  // ---- practise ahead: XP is awarded at once, but the unit stays open and Continue still points at the reading
  const pass = await inv(s, "knowledge_check", { campaignId: CID, taskId: "l-q1", answers: { q1: false } });
  check("practising ahead passes and awards the book XP immediately", pass.ok?.knowledge?.passed === true && (await overview(s)).global.xp === 100, JSON.stringify(pass.err ?? ""));
  ov = await overview(s);
  const u = ov.campaigns[0].chapters[0].unit;
  check("challenges done does not complete the unit; it is marked as practised ahead", u.challengesComplete === true && u.complete === false && u.practicedAhead === true, JSON.stringify(u));
  check("Continue still points at the earliest outstanding activity (the reading)", ov.recommended.step === "read" && ov.recommended.chapterId === "ch-1" && /practised ahead/.test(ov.recommended.reason), ov.recommended.reason);
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "l-q1", answers: { q1: false } });
  check("repeating the challenge awards no second XP", (await overview(s)).global.xp === 100);
  const t1 = ov.campaigns[0].loopTotals;
  check("totals keep reading, videos, challenges and the playlist apart", t1.challengesDone === 1 && t1.readingDone === 0 && t1.videosRequiredDone === 0 && t1.playlistWatched === 0 && t1.playlistAvailable === 3 && t1.videosDeferred === 1, JSON.stringify(t1));

  // ---- Quest Log shows the unit; marking read moves Continue to the first video
  await openApp(s, "Quest Log");
  await waitFor(() => s.exists("[data-testid=quest-log]"), 8000, "quest log");
  check("Quest Log lists the loop totals", /Units complete 0\/2/.test(await text(s, "[data-testid=loop-totals]")), await text(s, "[data-testid=loop-totals]"));
  check("Quest Log shows chapter 1 as practised ahead", /practised ahead|current unit/.test(await text(s, "[data-testid=unit-state-ch-1]")), await text(s, "[data-testid=unit-state-ch-1]"));
  await s.click("css selector", "[data-testid=mark-read-ch-1]");
  await waitFor(async () => (await overview(s)).campaigns[0].chapters[0].unit.readingDone, 6000, "reading saved");
  ov = await overview(s);
  check("after marking the chapter read, the next step is the first required video", ov.recommended.step === "watch" && ov.recommended.stepLessonId === "l-req", JSON.stringify([ov.recommended.step, ov.recommended.stepLessonId]));
  await s.shot("loop-quest-log.png");

  // ---- Video Academy: current unit, deferred and optional labels, then watch the required ones
  await openApp(s, "Video Academy");
  await waitFor(() => s.exists("[data-testid=video-academy]"), 8000, "video academy");
  await waitFor(() => s.exists("[data-testid=lesson-l-req]"), 6000, "current unit lessons");
  check("the default view is the current unit", (await s.exists("[data-testid=lesson-l-def]")) && /required/.test(await text(s, "[data-testid=role-l-req]")) && /deferred/.test(await text(s, "[data-testid=role-l-def]")) && /optional quest/.test(await text(s, "[data-testid=role-l-sup]")));
  check("a deferred lesson cannot be ticked as watched", await s.js("return document.querySelector('[data-testid=lesson-l-def] input[type=checkbox]').disabled"));
  const forced = await inv(s, "lesson_set_watched", { campaignId: CID, lessonId: "l-def", watched: true });
  check("even marked by hand, a deferred lesson is not counted as watched", (await overview(s)).campaigns[0].loopTotals.playlistWatched === 0 || !!forced.err);
  await s.js("document.querySelector('[data-testid=lesson-l-req] input[type=checkbox]').click()");
  await waitFor(async () => (await overview(s)).campaigns[0].chapters[0].lessons.find((l) => l.id === "l-req").watched, 6000, "l-req saved");
  ov = await overview(s);
  check("the next step moves to the second required video", ov.recommended.step === "watch" && ov.recommended.stepLessonId === "l-shared");
  check("Video Academy totals count required and optional separately", /Playlist 1\/3 watched · required 1\/2 · optional quests 0\/1/.test(await text(s, "[data-testid=playlist-totals]")), await text(s, "[data-testid=playlist-totals]"));
  await s.click("css selector", "[data-testid=video-tab-owed]");
  await waitFor(() => s.exists("[data-testid=lesson-l-shared]"), 5000, "owed view");
  await s.js("document.querySelector('[data-testid=lesson-l-shared] input[type=checkbox]').click()");
  await waitFor(async () => (await overview(s)).campaigns[0].chapters[0].unit.complete, 6000, "unit complete");
  ov = await overview(s);
  check("with reading, both required videos and the challenge done, the unit is complete without the optional video", ov.campaigns[0].chapters[0].unit.complete === true && ov.campaigns[0].chapters[0].unit.supplementaryDone === 0);
  check("Continue moves to chapter 2: reading first; the shared lesson there is only a review", ov.recommended.step === "read" && ov.recommended.chapterId === "ch-2" && ov.recommended.lessons.some((l) => l.id === "l-shared" && l.review) && kinds(ov.recommended) === "read,practice", kinds(ov.recommended));
  check("a shared video is counted once", ov.campaigns[0].loopTotals.videosRequiredDone === 2 && ov.campaigns[0].loopTotals.videosRequiredTotal === 2);
  await s.shot("loop-video-academy.png");

  // ---- restart: everything comes back from the database
  await s.end(); await new Promise((r) => setTimeout(r, 1500));
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui again");
  const ov3 = await overview(s);
  check("after a restart Continue resumes at chapter 2's reading with the same totals", ov3.recommended?.step === "read" && ov3.recommended.chapterId === "ch-2" && ov3.global.xp === 100 && ov3.campaigns[0].loopTotals.unitsComplete === 1, JSON.stringify([ov3.recommended?.step, ov3.recommended?.chapterId, ov3.global.xp]));
  check("marking read twice, or an unknown chapter, is handled", !(await inv(s, "reading_set_done", { campaignId: CID, chapterId: "ch-2", done: true })).err && !(await inv(s, "reading_set_done", { campaignId: CID, chapterId: "ch-2", done: true })).err && !!(await inv(s, "reading_set_done", { campaignId: CID, chapterId: "nope", done: true })).err);
  const pass2 = await inv(s, "knowledge_check", { campaignId: CID, taskId: "l-q2", answers: { q1: false } });
  ov = await overview(s);
  check("finishing the last challenge completes the book's units; the part's supplementary lesson is surfaced next", pass2.ok?.knowledge?.passed === true && ov.campaigns[0].loopTotals.unitsComplete === 2 && ov.global.xp === 120
    && ov.recommended?.step === "watch" && ov.recommended.stepLessonId === "l-sup" && ov.recommended.stepSupplementary === true, JSON.stringify([ov.recommended?.step, ov.recommended?.stepLessonId, ov.global.xp]));
  check("the deferred lesson is never surfaced", !ov.recommended.outstanding.some((o) => o.id === "l-def"));
  // V2-R5.6 review: the Today card marks the supplementary lesson as its own current step, not a finished "Watch"
  await toOs(s);
  const track = await waitFor(() => s.js("const li = document.querySelector('[data-testid=unit-track] li[aria-current=step]'); return li ? li.textContent : null"), 8000, "unit track");
  check("the Today card shows the supplementary lesson as the current 'Extra' step", /^Extra/.test(track), track);
  await inv(s, "lesson_set_watched", { campaignId: CID, lessonId: "l-sup", watched: true });
  ov = await overview(s);
  check("with the supplementary lesson watched nothing is left, and the playlist total counts it", ov.recommended === null && ov.campaigns[0].loopTotals.supplementaryDone === 1 && ov.campaigns[0].loopTotals.playlistWatched === 3 && ov.global.xp === 120,
    JSON.stringify([ov.recommended?.step, ov.campaigns[0].loopTotals]));
  check("no script errors were raised in the page", (await s.js("return window.__errs.length")) === 0, JSON.stringify(await s.js("return window.__errs")));
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await new Promise((r) => setTimeout(r, 800));
  check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
  rmSync(dataDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
