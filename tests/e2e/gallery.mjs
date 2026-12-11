// V2-R5.7 checkpoint gallery (spec §25): the 17 application-scoped screenshots, each taken in the state it claims to show and
// paired with a check that the state is real (not an idle screenshot relabelled). Also intermediate interaction states (§22).
// Application-scoped WebDriver only (screenshots of the app window), throwaway sandbox prototype profile.
// Usage: node tests/e2e/gallery.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver, sleep } from "./lib.mjs";
import { makePdf } from "./make-pdf.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: gallery.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-e2e-gallery-"));
const book = join(sandbox, "book.pdf");
makePdf(book, { pages: 40 });
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const driver = startDriver(edge, sandbox, { MYJOURNEY_SANDBOX_DIR: join(sandbox, "profile"), MYJOURNEY_PROTOTYPE: "1", MYJOURNEY_PROTOTYPE_BOOK: book });

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const st = (s) => s.js("return window.__journey.state()");
const cell = (z) => `${Math.floor(z.px)},${Math.floor(z.py)}`;
const cam = (s, zoom, x, y, z) => s.js("window.__journey.camera(arguments[0], arguments[1], arguments[2], arguments[3])", zoom, x, y, z);
const walk = async (s, x, y) => {
  await s.js("window.__journey.walkTo(arguments[0], arguments[1])", x, y);
  return waitFor(async () => { const z = await st(s); return cell(z) === `${x},${y}` && z.pathLength === 0 && !z.busy ? z : false; }, 15000, `walk to ${x},${y}`);
};
const settle = async (s, phase) => waitFor(async () => { const t = await st(s); return t.phase === phase && t.blend.length === 1 ? t : false; }, 6000, `${phase} light`);
const openApp = async (s, title) => { await s.clickText("button", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 8000, `${title} window`); };
// cleanup only (minimised windows are hidden, so they are closed by script; the room button below is a real click)
const closeAll = async (s) => { await s.js("document.querySelectorAll('.win .titlebar .close').forEach((b) => b.click())"); await waitFor(async () => !(await s.exists(".win")), 5000, "windows closed"); };
const minimiseAll = async (s) => {
  for (let i = 0; i < 10; i++) {
    const ids = await s.js("return [...document.querySelectorAll('.win')].filter((w) => !w.hidden).map((w) => w.getAttribute('aria-label'))");
    if (!ids.length) return;
    await s.click("css selector", `.win[aria-label='${ids[0]}'] .titlebar button[aria-label='Minimize']`);
    await waitFor(async () => s.js("return !!document.querySelector(`.win[aria-label='${arguments[0]}']`)?.hidden", ids[0]), 5000, "minimised");
  }
};
const booted = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 20000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await waitFor(async () => (await st(s))?.studio === true, 30000, "studio scene");

  // ---- 1-3 stages (night, the default camera), 4-5 day and night
  await s.js("window.__journey.setHour(22)"); await settle(s, "night");
  const counts = [];
  for (const [n, name] of [[1, "01_room_early"], [2, "02_room_established"], [3, "03_room_advanced"]]) {
    await s.js(`window.__journey.previewStage(${n})`);
    await sleep(900);
    counts.push((await st(s)).objects.length);
    await s.shot(`${name}.png`);
  }
  check("early, established and advanced stages differ (more sprites at each stage)", counts[0] < counts[1] && counts[1] < counts[2], counts.join(" < "));
  await s.js("window.__journey.previewStage(null)");
  await s.js("window.__journey.setHour(13)"); await settle(s, "day"); await sleep(400);
  await s.shot("04_room_day.png");
  check("daytime lighting state", (await st(s)).phase === "day");
  await s.js("window.__journey.setHour(19.2)"); await sleep(1300);
  await s.shot("04b_room_dusk.png");
  await s.js("window.__journey.setHour(23)"); await settle(s, "night"); await sleep(400);
  await s.shot("05_room_night.png");
  check("night-time lighting state", (await st(s)).phase === "night");

  // ---- 6 main workstation (close-up), 7 walking over floor papers (taken while walking), 8 beside the chair
  await cam(s, 2.6, 5.95, 0.7, 0.9); await sleep(500);
  await s.shot("06_main_workstation.png");
  await cam(s, null);
  await walk(s, 2, 3);
  await cam(s, 2.0, 3.5, 4.0, 0.5);
  await s.js("window.__journey.walkTo(5, 5)");
  const mid = await waitFor(async () => { const q = await st(s); return q.pathLength > 0 && q.px > 3.2 && q.avatarDepth > q.depthOf.floor_papers ? q : false; }, 6000, "mid-walk over the papers");
  await s.shot("07_walking_over_floor_papers.png");
  check("captured mid-walk, with the avatar drawn above the floor papers", mid.pathLength > 0 && mid.avatarDepth > mid.depthOf.floor_papers, `path ${mid.pathLength}, margin ${(mid.avatarDepth - mid.depthOf.floor_papers).toFixed(2)}`);
  await waitFor(async () => (await st(s)).pathLength === 0, 10000, "arrived");
  await cam(s, null);
  const beside = await walk(s, 6, 1);
  await cam(s, 2.6, 6.0, 1.2, 0.7); await sleep(400);
  await s.shot("08_avatar_beside_chair.png");
  check("standing beside the chair: walking avatar and chair sprite both shown", beside.avatarVisible && beside.objects.some((o) => o.endsWith("/chair")));
  await cam(s, null);

  // ---- 10 typing (on the way in), 9 seated at the desk (back from the OS), 11 desktop
  await s.js("window.__journey.goTo('pc')");
  const typing = await waitFor(async () => { const q = await st(s); return q.seatFrame?.startsWith("type") ? q : false; }, 20000, "typing");
  await s.shot("10_avatar_typing.png");
  check("typing frame captured while seated", typing.seated && typing.seatFrame.startsWith("type"), typing.seatFrame);
  await waitFor(() => s.exists(".os"), 25000, "OS"); await booted(s); await sleep(500);
  await s.shot("11_journey_os_desktop.png");
  check("the desktop shows the grouped icons, the Today card and the objective chip", await s.exists("[data-testid=today-objective]") && await s.exists("[data-testid=objective-chip]") && (await s.js("return document.querySelectorAll('.icon-group').length")) === 3);

  // ---- 12 Reader with guided learning (quest bar)
  await s.click("css selector", "[data-testid=today-go]");
  await waitFor(() => s.exists(".win[aria-label='Reader']"), 8000, "Reader");
  await waitFor(() => s.exists("[data-testid=quest-bar]"), 15000, "quest bar");
  await waitFor(() => s.exists("canvas.pdf-page[data-done='1']"), 20000, "page painted").catch(() => undefined);
  await s.shot("12_reader_guided.png");
  check("the Reader shows the quest bar with the current step", /Read/.test(await text(s, "[data-testid=quest-bar]")), (await text(s, "[data-testid=quest-bar]")).slice(0, 80));
  await s.click("css selector", "[data-testid=quest-bar-mark-read]");
  await waitFor(async () => /Watch/.test(await text(s, "[data-testid=objective-chip]")), 8000, "watch step");

  // ---- 13 Video Academy (the current unit's lessons)
  await minimiseAll(s);
  await openApp(s, "Video Academy"); await sleep(800);
  await s.shot("13_video_academy.png");
  check("Video Academy shows the current unit's lessons", await s.exists("[data-testid=lesson-p-1a]"));

  // ---- 15 current objective and Quest Log
  await minimiseAll(s);
  await openApp(s, "Quest Log"); await sleep(800);
  await s.shot("15_objective_and_quest_log.png");
  const chip = await text(s, "[data-testid=objective-chip]");
  check("the objective chip and the Quest Log name the same step", /Watch/.test(chip) && (await text(s, ".win[aria-label='Quest Log']")).length > 0, chip);

  // ---- 14 Code Studio with a real console challenge
  await minimiseAll(s);
  await openApp(s, "Code Studio");
  await waitFor(() => s.exists("[data-testid=pick-ch-1-echo]"), 8000, "task picker");
  await s.click("css selector", "[data-testid=pick-ch-1-echo]");
  await waitFor(() => s.js("return !!window.__journeyStudio && window.__journeyStudio.getText('Program.cs') !== null"), 30000, "editor");
  await sleep(800);
  await s.shot("14_code_studio.png");
  check("Code Studio has the task's Program.cs open in the editor", (await s.js("return window.__journeyStudio.getText('Program.cs')")).length > 0);

  // ---- 17 reward presentation (a real graded award), 16 ORA and skill tree
  await inv(s, "knowledge_check", { campaignId: "prototype-academy", taskId: "ch-1-check", answers: { q1: true } });
  await minimiseAll(s);
  await openApp(s, "Achievements");
  const rewarded = await waitFor(() => s.exists("[data-testid=reward]"), 12000, "reward card").then(() => true, () => false);
  if (rewarded) await s.shot("17_reward_presentation.png");
  check("the reward card appears for a real graded award", rewarded);
  await s.click("css selector", "[data-testid=reward] button").catch(() => undefined);
  await minimiseAll(s);
  await openApp(s, "Design Previews"); await sleep(600);
  await s.js("document.querySelector('.win[aria-label=\"Design Previews\"] .ora-sheet')?.scrollIntoView()");
  await s.shot("16a_ora_design.png");
  await s.js("document.querySelector('.win[aria-label=\"Design Previews\"] .tree-wrap')?.scrollIntoView()");
  await sleep(300);
  await s.shot("16b_skill_tree_design.png");
  check("ORA and the skill tree are shown, labelled as design previews", await s.exists(".ora-sheet") && await s.exists(".tree-wrap") && /Design preview/.test(await text(s, "[data-testid=previews]")));

  // ---- 9 seated at the desk (back from the OS)
  await closeAll(s);
  await s.click("css selector", ".room-btn");
  await waitFor(async () => !(await s.exists(".os")) && !(await st(s)).busy, 8000, "room");
  const seated = await st(s);
  await cam(s, 2.6, 5.95, 1.1, 0.7); await sleep(500);
  await s.shot("09_avatar_seated.png");
  check("seated at the desk: one combined chair+avatar image", seated.seated && seated.seatFrame === "desk" && !seated.avatarVisible);
  await cam(s, null);

  check("the installed app's real profile was not touched", fingerprint() === realBefore);
  const errs = await s.js("return window.__errs || []");
  check("no uncaught errors in the page", errs.length === 0, errs.join(" | ").slice(0, 200));
} catch (e) {
  check("unexpected failure: " + (e instanceof Error ? e.message : String(e)), false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await new Promise((r) => setTimeout(r, 800));
  rmSync(sandbox, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
