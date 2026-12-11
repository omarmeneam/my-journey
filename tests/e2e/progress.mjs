// E2E for M4 progression: Quest Log, Roadmap, Skill Tree, Achievements, Video Academy, recommended task, room tier, saves.
// Application-scoped WebDriver only, throwaway profile and work folder. Lesson links are never opened here (that would launch
// the owner's real browser); the allow-list and id checks are covered by cargo tests.
// Usage: node tests/e2e/progress.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: progress.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-progress-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-pwork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const CID = "progress-synthetic";

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const overview = async (s) => (await inv(s, "progress_overview")).ok;
const openApp = async (s, title) => { await s.clickText("button", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const bootToOs = async (s) => {
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 6000);
};
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "OS boot finished");
const backToRoom = async (s) => {
  await bootDone(s); await s.clickText("button", "Room"); await waitFor(() => s.exists(".hud"), 8000, "room"); };
const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

let s;
try {
  s = await new Session().start();
  const ov0 = await overview(s);
  check("a fresh profile starts at rank 1, 0 XP, room tier 1, nothing recommended", ov0.global.rank === 1 && ov0.global.xp === 0 && ov0.tier.tier === 1 && ov0.recommended === null && ov0.achievements.every((a) => !a.unlocked));
  await bootToOs(s);
  const imp = await inv(s, "import_campaign", { json: fixture });
  check("synthetic progression campaign imports (skills and lessons validated)", !!imp.ok && imp.ok.tasks === 3, imp.err ?? "");
  const bad = await inv(s, "import_campaign", { json: fixture.replace('"videoId": "AAAAAAAAAAA"', '"videoId": "../../etc"') });
  check("a lesson with a bad video id is rejected at import", !!bad.err);

  const ov1 = await overview(s);
  check("recommended task is the first required, verified, unfinished task in book order", ov1.recommended?.taskId === "p-q1" && ov1.recommended.lessons.length === 2, JSON.stringify(ov1.recommended?.taskId));
  check("skills follow chapter skill names and start at none", ov1.skills.map((k) => `${k.name}:${k.level}`).join() === "Fixture basics:none,Fixture next:none");
  check("an unverified task is listed but is not playable and never recommended", ov1.campaigns[0].chapters[1].tasks.some((t) => t.id === "p-q3" && !t.playable));

  // The guided loop puts reading and the required videos before the challenge: the first step is to read chapter 1.
  check("the current step is reading chapter 1 first, and the challenge is still offered for practising ahead", ov1.recommended?.step === "read" && ov1.recommended.chapterId === "ch-1" && ov1.recommended.outstanding.map((o) => o.kind).join() === "read,watch,watch,practice", JSON.stringify(ov1.recommended?.outstanding?.map((o) => o.kind)));
  await inv(s, "reading_set_done", { campaignId: CID, chapterId: "ch-1", done: true });
  await inv(s, "lesson_set_watched", { campaignId: CID, lessonId: "lesson-a", watched: true });
  await inv(s, "lesson_set_watched", { campaignId: CID, lessonId: "lesson-b", watched: true });
  const ov1b = await overview(s);
  check("after reading and watching, the current step is the first quiz", ov1b.recommended?.step === "practice" && ov1b.recommended.taskId === "p-q1");

  // ---- Continue shows the recommended task
  await openApp(s, "Continue");
  check("Continue shows the recommended next step", (await waitFor(() => text(s, "[data-testid=next-step-title]"), 8000, "next step")).includes("First quiz"));

  // ---- Quest Log
  await openApp(s, "Quest Log");
  await waitFor(() => s.exists("[data-testid=quest-log]"), 8000, "quest log");
  check("Quest Log shows global rank 1 and the campaign", (await text(s, "[data-testid=global-rank]")) === "1" && /Progress Synthetic/.test(await text(s, "[data-testid=quest-log]")));
  await s.click("xpath", "//button[contains(., '1. Basics')]");
  await waitFor(() => s.exists("[data-testid=quest-p-q1]"), 5000, "task row");
  check("a task row shows kind, page and XP", /250 XP/.test(await text(s, "[data-testid=quest-p-q1]")) && /p\. 3/.test(await text(s, "[data-testid=quest-p-q1]")));
  await s.click("xpath", "//button[contains(., '2. ')]").catch(() => undefined);
  const pending = await s.js("return [...document.querySelectorAll('[data-testid=quest-p-q3]')].map(e=>e.textContent).join()");
  check("an unverified task says its objectives are pending", /objectives pending/.test(pending), pending);
  await s.shot("quest-log.png");

  // ---- Roadmap
  await openApp(s, "Roadmap");
  await waitFor(() => s.exists("[data-testid=roadmap]"), 8000, "roadmap");
  check("roadmap lists 7 phases, the C# one active and 6 locked", (await s.js("return document.querySelectorAll('li.phase').length")) === 7 && (await s.js("return document.querySelectorAll('.phase.locked').length")) === 6);
  check("roadmap shows the Part-level progress of the campaign and the recommended task", await s.exists("[data-testid=rm-part-part-1]") && /First quiz/.test(await text(s, "[data-testid=roadmap]")));
  check("without a start date it asks for one", /Pick a start date/.test(await text(s, "[data-testid=rm-status]")));
  await s.js("const i=document.querySelector('[data-testid=rm-start]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i, arguments[0]); i.dispatchEvent(new Event('input',{bubbles:true}))", isoToday());
  await waitFor(async () => /Week 1 of 24/.test(await text(s, "[data-testid=rm-status]")), 6000, "week 1");
  check("a start date of today puts you in week 1 of 24 and marks the C# phase", /Week 1 of 24/.test(await text(s, "[data-testid=rm-status]")) && (await s.exists("[data-testid=phase-csharp].current")));
  const settings = (await inv(s, "get_settings")).ok;
  check("the start date was saved to the profile", settings["roadmap.startDate"] === isoToday());
  check("an out-of-range weekly hours setting is rejected by the backend", !!(await inv(s, "set_setting", { key: "roadmap.hoursPerWeek", value: "99" })).err);

  // ---- Video Academy
  await openApp(s, "Video Academy");
  await waitFor(() => s.exists("[data-testid=lesson-lesson-a]"), 8000, "lessons");
  const la = await text(s, "[data-testid=lesson-lesson-a]"), lb = await text(s, "[data-testid=lesson-lesson-b]");
  check("a lesson shows verified-title and topic-mapping badges and a duration", /title verified/.test(la) && /mapped by topic/.test(la) && /5:00/.test(la), la);
  check("an unverified lesson is labelled as such", /unverified/.test(lb) && /mapping verified/.test(lb), lb);
  check("every lesson has an Open in browser button (not clicked in tests)", await s.exists("[data-testid=open-lesson-a]"));
  await s.js("document.querySelector('[data-testid=lesson-lesson-a] input[type=checkbox]').click()");
  await waitFor(async () => !(await overview(s)).campaigns[0].chapters[0].lessons.find((l) => l.id === "lesson-a").watched, 6000, "unwatched saved");
  await s.js("document.querySelector('[data-testid=lesson-lesson-a] input[type=checkbox]').click()");
  await waitFor(async () => (await overview(s)).campaigns[0].chapters[0].lessons.find((l) => l.id === "lesson-a").watched, 6000, "watched saved");
  check("ticking and unticking 'watched' is saved", true);
  check("opening a lesson that is not in the campaign is refused", !!(await inv(s, "lesson_open", { campaignId: CID, lessonId: "nope" })).err);

  // ---- Skill Tree + Achievements (empty state)
  await openApp(s, "Skill Tree");
  check("Skill Tree lists both skills at 'not started'", (await s.js("return document.querySelectorAll('[data-testid^=skill-]').length")) >= 2 && /not started/.test(await text(s, "[data-testid=skill-tree]")));
  await openApp(s, "Achievements");
  check("Achievements start with none unlocked", /^0 of \d+ unlocked/.test((await text(s, "[data-testid=ach-count]")).trim()));

  // ---- complete the first quiz through the real grader path
  const wrong = await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q1", answers: { q1: true, q2: "java" } });
  check("a wrong quiz awards nothing", wrong.ok?.knowledge?.passed === false && (await overview(s)).global.xp === 0, JSON.stringify(wrong.err ?? wrong.ok?.knowledge));
  const right = await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q1", answers: { q1: false, q2: ".net" } });
  check("the right answers pass", right.ok?.knowledge?.passed === true, JSON.stringify(right.err ?? right.ok));
  const ov2 = await overview(s);
  check("250 book XP gives 250 global XP, 50 coins, rank 3 and room tier 2", ov2.global.xp === 250 && ov2.currency === 50 && ov2.global.rank === 3 && ov2.tier.tier === 2, JSON.stringify([ov2.global, ov2.currency, ov2.tier.tier]));
  check("the finished chapter's skill is complete and the next task is recommended", ov2.skills[0].level === "complete" && ov2.recommended?.taskId === "p-q2");
  check("achievements derived from the ledger unlock (first task, rank, tier)", ov2.achievements.filter((a) => a.unlocked).length >= 2, ov2.achievements.filter((a) => a.unlocked).map((a) => a.id).join());
  check("the shelf stays empty until every required task is done", ov2.shelf[0].completed === false && ov2.shelf[0].tasksDone === 1);
  const again = await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q1", answers: { q1: false, q2: ".net" } });
  check("repeating the check awards nothing more", (await overview(s)).global.xp === 250 && !!again.ok);

  // ---- the room follows the derived tier
  await backToRoom(s);
  await waitFor(async () => (await s.state()).tier === 2, 8000, "room tier 2");
  check("the room switches to tier 2 after the overview reloads", (await s.state()).tier === 2);
  await s.shot("room-tier2.png");
  await s.js("window.__journey.goTo('whiteboard')");
  await waitFor(() => s.exists(".win[aria-label='Roadmap']"), 20000, "whiteboard opens the roadmap");
  check("the whiteboard opens the Roadmap", true);
  await backToRoom(s);
  await s.js("window.__journey.goTo('trophies')");
  await waitFor(() => s.exists(".win[aria-label='Achievements']"), 20000, "trophy wall opens achievements");
  check("the trophy wall opens Achievements", /[1-9]\d* of \d+ unlocked/.test((await text(s, "[data-testid=ach-count]")).trim()), await text(s, "[data-testid=ach-count]"));
  await s.shot("achievements.png");

  // ---- Settings: saves and shortcut sections exist (the shortcut is not re-created here: that would touch the real desktop)
  await s.js("[...document.querySelectorAll('button.icon')].find((b) => b.textContent.includes('Settings')).click()"); // windows already cover the icon
  await waitFor(() => s.exists(".win[aria-label='Settings']"), 5000, "Settings window");
  check("Settings has the Saves and Desktop shortcut sections", await s.exists("[data-testid=saves]") && await waitFor(() => s.exists("[data-testid=shortcut-state]"), 8000, "shortcut state"));
  await waitFor(async () => !/Checking/.test(await text(s, "[data-testid=shortcut-state]")), 8000, "shortcut state loaded");
  check("the shortcut state is reported honestly", /shortcut/i.test(await text(s, "[data-testid=shortcut-state]")));

  // ---- save export / import round trip (debug commands skip the native dialogs; the archive code is the same)
  const savePath = join(workDir, "roundtrip.zip");
  const exp = await inv(s, "debug_save_export", { path: savePath });
  check("a save exports with the current progress", exp.ok?.globalXp === 250 && existsSync(savePath), JSON.stringify(exp.err ?? exp.ok));
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q2", answers: { q1: false, q2: "dotnet" } });
  check("more progress is made after the save", (await overview(s)).global.xp === 270);
  const pv = await inv(s, "debug_save_stage", { path: savePath });
  check("importing previews the save against the current state", pv.ok?.save.globalXp === 250 && pv.ok?.current.globalXp === 270, JSON.stringify(pv.err ?? ""));
  check("applying with a wrong checksum is refused", !!(await inv(s, "save_apply_import", { archiveSha256: "0".repeat(64) })).err);
  await inv(s, "debug_save_stage", { path: savePath });
  const applied = await inv(s, "save_apply_import", { archiveSha256: pv.ok.archiveSha256 });
  check("confirming replaces the profile and keeps a backup of the old state", !!applied.ok && /before-import/.test(applied.ok) && (await overview(s)).global.xp === 250, JSON.stringify(applied.err ?? applied.ok));
  check("the app still works on the restored profile (XP once, still idempotent)", (await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q2", answers: { q1: false, q2: "dotnet" } })).ok?.knowledge?.passed === true && (await overview(s)).global.xp === 270);
  const bytes = readFileSync(savePath); bytes[Math.floor(bytes.length / 2)] ^= 0xff;
  const bad2 = join(workDir, "tampered.zip"); writeFileSync(bad2, bytes);
  const tam = await inv(s, "debug_save_stage", { path: bad2 });
  check("a tampered save is refused and nothing is replaced", !!tam.err && (await overview(s)).global.xp === 270, tam.err ?? "");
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
  rmSync(workDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
