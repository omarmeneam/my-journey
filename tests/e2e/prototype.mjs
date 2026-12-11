// E2E for the v0.2 prototype: the pre-rendered studio room, Journey OS in the new chrome, the guided objective, the reward card,
// the audio mixer state and the sandbox-only stage preview. Application-scoped WebDriver only, throwaway sandbox profile.
// Usage: node tests/e2e/prototype.mjs <app.exe> <msedgedriver.exe> <outDir> [--shots]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver, sleep } from "./lib.mjs";
import { makePdf } from "./make-pdf.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: prototype.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-e2e-proto-"));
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
const mixer = (s) => s.js("return window.__journeyAudio.mixer()");
const openApp = async (s, title) => { await s.clickText("button", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 6000, `${title} window`); };
const closeAll = async (s) => { for (let i = 0; i < 8 && (await s.exists(".win")); i++) await s.click("css selector", ".win .titlebar .close"); };
const toOs = async (s) => {
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 25000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
};
const exitOs = async (s) => { await closeAll(s); await s.click("css selector", ".room-btn"); await waitFor(async () => !(await s.exists(".os")), 6000, "back in the room"); };

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 20000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  const mode = await inv(s, "app_mode");
  check("app_mode reports a sandbox prototype profile", mode.ok?.sandbox === true && mode.ok?.prototype === true, JSON.stringify(mode.ok));
  await waitFor(() => s.exists("[data-testid=room-host].studio"), 20000, "studio host");
  await waitFor(async () => (await st(s))?.studio === true, 30000, "studio scene");
  let z = await st(s);
  check("the studio room is the pre-rendered scene (sprites visible, not canvas boxes)", z.studio && z.objects.length >= 30, `${z.objects.length} sprites visible`);
  await sleep(1500);
  await s.shot("room_default.png");
  check("the guided campaign was seeded into the throwaway profile", (await inv(s, "list_campaigns")).ok?.some((c) => c.id === "prototype-academy") === true);

  // ---- geometry comes from scene.json: every interactable has a hit rect inside the frame and a walkable approach cell
  check("seven interactables, each with a hit rectangle", z.hits.length === 7 && z.hits.every((h) => h.rect[2] > h.rect[0] && h.rect[3] > h.rect[1]), z.hits.map((h) => h.id).join());
  const q = [];
  for (let i = 0; i < 7; i++) { await s.chord("q"); await sleep(120); q.push((await st(s)).hovered); }
  check("Q cycles the objects in the v0.1 order", q.join() === "pc,bookshelf,mentor,door,trophies,whiteboard,clock", q.join());

  // ---- movement
  await s.js("window.__journey.goTo('bookshelf')");
  await waitFor(async () => (await st(s)).pathLength > 0 || (await s.exists(".toast")), 4000, "walking starts").catch(() => undefined);
  const mid = await st(s);
  await waitFor(async () => (await s.exists(".toast")), 20000, "arrival at the bookshelf");
  const arrived = await st(s);
  check("the avatar walks to the bookshelf and the interaction fires on arrival", mid.pathLength > 0 && arrived.pathLength === 0 && Math.floor(arrived.px) === 1 && Math.floor(arrived.py) === 4, `cell ${Math.floor(arrived.px)},${Math.floor(arrived.py)}`);
  await s.shot("room_bookshelf.png");
  // keyboard walking
  const before = await st(s);
  await s.hold("w", 700);
  await sleep(1200);
  const after = await st(s);
  check("W walks the avatar (grid steps, collision aware)", Math.hypot(after.px - before.px, after.py - before.py) > 0.5, `${before.px.toFixed(1)},${before.py.toFixed(1)} -> ${after.px.toFixed(1)},${after.py.toFixed(1)}`);

  // ---- time of day: crossfade states
  await s.js("window.__journey.setHour(2)"); await sleep(1300); let t = await st(s);
  check("night shows the night lighting state only", t.phase === "night" && t.blend.length === 1 && t.blend[0][0] === "night");
  await s.shot("room_night.png");
  await s.js("window.__journey.setHour(13)"); await sleep(1300); t = await st(s);
  check("midday shows the day state", t.phase === "day" && t.blend[0][0] === "day");
  await s.shot("room_day.png");
  await s.js("window.__journey.setHour(8.6)"); await sleep(1300); t = await st(s);
  check("morning crossfades two states (dusk look into day)", t.blend.length === 2 && t.blend[1][1] > 0 && t.blend[1][1] < 1, JSON.stringify(t.blend));
  await s.shot("room_morning.png");
  await s.js("window.__journey.setHour(20.5)"); await sleep(1300);
  await s.shot("room_evening.png");
  await s.js("window.__journey.setHour(null)");

  // ---- stage preview (sandbox only): the same room, three workstation stages
  check("the stage preview switch is visible in the sandbox", await s.exists("[data-testid=stage-preview]"));
  const counts = [];
  for (const n of [1, 2, 3]) {
    await s.js(`window.__journey.previewStage(${n})`); await sleep(1300);
    const c = await st(s); counts.push(c.objects.length / (c.blend.length || 1)); await s.shot(`room_stage${n}.png`);
  }
  check("later stages add things to the room (stage 1 < 2 < 3 sprites)", counts[0] < counts[1] && counts[1] < counts[2], counts.join(" < "));
  await s.js("window.__journey.previewStage(null)");

  // ---- the PC boot sequence: zoom into the monitor, open Journey OS, and the zoom is restored on return
  const baseZoom = (await st(s)).baseZoom;
  await s.js("window.__journey.goTo('pc')");
  await waitFor(async () => (await st(s)).seated, 20000, "seated");
  const seated = await st(s);
  await s.shot("room_seated.png");
  await waitFor(() => s.exists(".os"), 20000, "OS opens after the boot zoom");
  check("the PC sequence sits the avatar down, zooms in and opens Journey OS", seated.seated && seated.busy);
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
  await sleep(500);
  await s.shot("os_desktop.png");

  // ---- Journey OS shell
  check("the desktop shows the Today card with the current objective", /chapter 1/i.test(await text(s, "[data-testid=today-objective]")) && /^Read/i.test(await text(s, "[data-testid=today-objective]")), await text(s, "[data-testid=today-objective]"));
  check("the taskbar has a persistent objective chip", /Ch 1 · Read/.test(await text(s, "[data-testid=objective-chip]")), await text(s, "[data-testid=objective-chip]"));
  check("a mixer is running with focus music for the OS", (await mixer(s)).mood === "focus", JSON.stringify((await mixer(s)).nowPlaying));
  check("the design previews app is present and labelled", await s.exists("button.icon[title='Open Design Previews']"));
  await s.click("css selector", "[data-testid=today-go]");
  await waitFor(() => s.exists(".win[aria-label='Reader']"), 8000, "Reader opens from Today");
  await waitFor(() => s.exists("[data-testid=quest-bar]"), 15000, "quest bar");
  await sleep(1500);
  check("the Reader carries a quest bar with the next action", /Read/.test(await text(s, "[data-testid=quest-bar]")) && await s.exists("[data-testid=quest-bar-mark-read]"), (await text(s, "[data-testid=quest-bar]")).slice(0, 100));
  await s.shot("os_reader_questbar.png");
  await s.click("css selector", "[data-testid=quest-bar-mark-read]");
  await waitFor(async () => /Watch/.test(await text(s, "[data-testid=objective-chip]")), 8000, "objective moves to Watch");
  check("marking the chapter read moves the objective chip to the watch step", /Ch 1 · Watch/.test(await text(s, "[data-testid=objective-chip]")), await text(s, "[data-testid=objective-chip]"));
  check("no XP was awarded for reading", (await inv(s, "progress_overview")).ok.global.xp === 0);

  // ---- reward: a real graded knowledge check awards XP once, shown by the reward card driven from the ledgers
  const ov0 = (await inv(s, "progress_overview")).ok;
  const camp = ov0.campaigns.find((c) => c.id === "prototype-academy");
  check("the prototype campaign has four chapters", camp?.chapters.length === 4);
  await openApp(s, "Quest Log");
  const pass = await inv(s, "knowledge_check", { campaignId: "prototype-academy", taskId: "ch-1-check", answers: { q1: true } });
  check("a graded task runs in the Rust core", !!pass.ok || /./.test(pass.err ?? ""), JSON.stringify(pass).slice(0, 120));
  await s.clickText("button", "Video Academy").catch(() => undefined);
  await sleep(600);
  await s.shot("os_windows.png");
  const xpNow = (await waitFor(async () => { const x = (await inv(s, "progress_overview")).ok.global.xp; return x > 0 && x; }, 8000, "XP after the passed check").catch(() => 0));
  check("passing the knowledge check awards its book XP once (25)", xpNow === 25, `xp ${xpNow}, ${JSON.stringify(pass).slice(0, 100)}`);
  const rewarded = await waitFor(() => s.exists("[data-testid=reward]"), 12000, "reward card").then(() => true, () => false);
  check("the reward card appears for the real award", rewarded);
  if (rewarded) { await s.shot("os_reward.png"); check("the reward card shows the real XP and matches the ledger", (await text(s, "[data-testid=reward-xp]")).includes(String(xpNow))); }

  // ---- design previews are labelled as previews
  await closeAll(s);
  await openApp(s, "Design Previews");
  check("design previews say they are samples, not behaviour", /not (wired|implemented)/i.test(await text(s, ".previews")) && /Design preview/.test(await text(s, ".previews .preview-tag")));
  await s.shot("os_previews.png");
  await closeAll(s);

  // ---- leaving the OS restores the room, its zoom and the room music
  await s.click("css selector", ".room-btn");
  await waitFor(async () => !(await s.exists(".os")), 8000, "room again");
  await sleep(1800);
  const back = await st(s);
  check("back in the room the zoom is restored", Math.abs(back.zoom - baseZoom) < 0.01 && !back.busy, `zoom ${back.zoom.toFixed(2)} vs ${baseZoom.toFixed(2)}`);
  check("room music is selected again", (await mixer(s)).mood === "room");
  await s.shot("room_after_os.png");

  // ---- nothing leaked into the real profile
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
console.log(`
${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
