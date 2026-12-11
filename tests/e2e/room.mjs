// E2E for V2-R1 (interaction correctness in the studio room): no ceiling fixture, floor decor always under the avatar,
// the avatar sorted against furniture by footprint, the seated sequence (chair + avatar rendered together) from several
// approach directions, return from the OS still seated, and standing up again. Close-up evidence shots of the app window only.
// Application-scoped WebDriver only, throwaway sandbox profile. Usage: node tests/e2e/room.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver, sleep } from "./lib.mjs";
import { makePdf } from "./make-pdf.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: room.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-e2e-room-"));
const book = join(sandbox, "book.pdf");
makePdf(book, { pages: 40 });
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const driver = startDriver(edge, sandbox, { MYJOURNEY_SANDBOX_DIR: join(sandbox, "profile"), MYJOURNEY_PROTOTYPE: "1", MYJOURNEY_PROTOTYPE_BOOK: book });

const st = (s) => s.js("return window.__journey.state()");
const cell = (z) => `${Math.floor(z.px)},${Math.floor(z.py)}`;
const closeAll = async (s) => { for (let i = 0; i < 8 && (await s.exists(".win")); i++) await s.click("css selector", ".win .titlebar .close"); };
const walk = async (s, x, y, label) => {
  await s.js("window.__journey.walkTo(arguments[0], arguments[1])", x, y);
  return waitFor(async () => { const z = await st(s); return cell(z) === `${x},${y}` && z.pathLength === 0 && !z.busy ? z : false; }, 15000, label ?? `walk to ${x},${y}`);
};
const waitForBoot = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
const cam = (s, zoom, x, y, z) => s.js("window.__journey.camera(arguments[0], arguments[1], arguments[2], arguments[3])", zoom, x, y, z);

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 20000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await waitFor(async () => (await st(s))?.studio === true, 30000, "studio scene");
  await s.js("window.__journey.setHour(22)");
  await sleep(600);
  let z = await st(s);
  const ids = Object.keys(z.depthOf);

  // ---- R1.1: the ceiling fan and the hanging lamp are gone (sprites and depth entries)
  check("no ceiling fan or hanging lamp sprite in the scene", !ids.some((i) => /fan|hang/.test(i)), ids.filter((i) => /fan|hang/.test(i)).join());
  check("the workstation has a monitor, keyboard, tower and office chair as separate sprites", ["mon_main", "kb_main", "pc_tower", "chair"].every((i) => ids.includes(i)));

  // ---- R1.3: floor decor is on the floor layer, below anything the avatar can be
  check("floor papers are on the floor layer", z.layerOf.floor_papers === "floor", z.layerOf.floor_papers);
  check("no object sprite spans the whole room as one depth (desk clutter grouped per desk)", !ids.includes("desk_papers") && !ids.includes("desk_cans") && !ids.includes("desk_stacks"));

  // ---- walking over the floor papers in four directions: the avatar is always drawn above them
  const legs = [[[2, 3], [5, 5]], [[5, 5], [2, 2]], [[2, 5], [5, 2]], [[5, 3], [2, 5]]];
  let worst = Infinity, samples = 0;
  for (const [[ax, ay], [bx, by]] of legs) {
    await walk(s, ax, ay);
    await s.js("window.__journey.walkTo(arguments[0], arguments[1])", bx, by);
    const t0 = Date.now();
    while (Date.now() - t0 < 4000) {
      const q = await st(s);
      worst = Math.min(worst, q.avatarDepth - q.depthOf.floor_papers); samples++;
      if (q.pathLength === 0 && cell(q) === `${bx},${by}`) break;
      await sleep(60);
    }
  }
  check("while walking over floor papers (4 directions) the avatar is always drawn above them", worst > 0 && samples > 20, `min margin ${worst.toFixed(2)} over ${samples} samples`);
  await walk(s, 4, 4);
  await cam(s, 2.2, 4.4, 4.2, 0.5);
  await sleep(400);
  await s.shot("r1_walk_over_papers.png");
  await cam(s, null);

  // ---- R1.4: sorted against furniture by footprint: in front of the desk and the bookshelf, never under them
  z = await walk(s, 6, 2);
  check("standing in front of the hero desk the avatar is drawn over it", z.avatarDepth > z.depthOf.desk_a, `${z.avatarDepth.toFixed(2)} vs ${z.depthOf.desk_a}`);
  z = await walk(s, 1, 4);
  check("standing in front of the bookshelf the avatar is drawn over it", z.avatarDepth > z.depthOf.bookshelf, `${z.avatarDepth.toFixed(2)} vs ${z.depthOf.bookshelf}`);

  // ---- beside the chair (the entry point of the sit-down)
  z = await walk(s, 6, 1);
  await cam(s, 2.6, 6.0, 1.2, 0.7);
  await sleep(400);
  await s.shot("r1_beside_chair.png");
  check("beside the chair the walking avatar is shown and the chair sprite is visible", z.avatarVisible && z.objects.some((o) => o.endsWith("/chair")));
  await cam(s, 2.6, 5.95, 0.7, 0.9);
  await sleep(300);
  await s.shot("r1_workstation.png");
  await cam(s, null);

  // ---- R1.5-R1.8: sit down from four approach directions, then return from the OS and stand up again
  const ORDER = ["stand", "turn", "back", "lower", "seated", "swivel", "desk"];
  const starts = [[3, 4, "spawn (south-west)"], [1, 3, "trophy shelf (west)"], [7, 2, "clock (east)"], [5, 5, "ORA (south)"]];
  for (const [i, [x, y, name]] of starts.entries()) {
    await walk(s, x, y);
    await s.js("window.__journey.goTo('pc')");
    const seen = [];
    let typed = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      const q = await st(s);
      if (q.seatFrame && seen[seen.length - 1] !== q.seatFrame) seen.push(q.seatFrame);
      if (q.seatFrame?.startsWith("type")) { typed = q; break; }
      await sleep(40);
    }
    const sitPart = seen.filter((f) => !f.startsWith("type"));
    const ordered = sitPart.every((f, k) => k === 0 || ORDER.indexOf(f) > ORDER.indexOf(sitPart[k - 1]));
    check(`from the ${name}: the sit-down plays in order and ends typing`, !!typed && ordered && sitPart.includes("seated"), seen.join(">"));
    check(`from the ${name}: while seated the chair sprite and the walking avatar are hidden (one combined image)`, !!typed && !typed.avatarVisible && !typed.objects.some((o) => o.endsWith("/chair")));
    if (i === 0) await s.shot("r1_typing.png");
    await waitFor(() => s.exists(".os"), 25000, "OS");
    await waitForBoot(s);
    if (i === 0) await s.shot("r1_os_desktop.png");
    await closeAll(s);
    await s.click("css selector", ".room-btn");
    await waitFor(async () => !(await s.exists(".os")), 8000, "back in the room");
    const back = await waitFor(async () => { const q = await st(s); return !q.busy ? q : false; }, 5000, "room idle");
    check(`from the ${name}: back from the OS the avatar is still seated at the desk`, back.seated && back.seatFrame === "desk" && !back.avatarVisible, `${back.seatFrame}`);
    if (i === 0) {
      await cam(s, 2.6, 5.95, 1.1, 0.7);
      await sleep(400);
      await s.shot("r1_seated.png");
      await cam(s, null);
    }
    // stand up by walking away: the sequence plays backwards and leaves the avatar at the entry point, then it walks
    await s.js("window.__journey.walkTo(arguments[0], arguments[1])", 6, 3);
    const up = await waitFor(async () => { const q = await st(s); return !q.seated && q.seatFrame === null ? q : false; }, 6000, "stood up");
    check(`from the ${name}: standing up restores the walking avatar and the chair`, up.avatarVisible && up.objects.some((o) => o.endsWith("/chair")));
    await walk(s, 6, 3, "walk away after standing");
  }

  // ---- keyboard stand-up (a movement key while seated stands up first)
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 25000, "OS");
  await waitForBoot(s);
  await closeAll(s);
  await s.click("css selector", ".room-btn");
  await waitFor(async () => !(await s.exists(".os")) && !(await st(s)).busy, 8000, "room");
  await s.js("document.querySelector('canvas')?.focus()");
  await s.hold("s", 250);
  const kb = await waitFor(async () => { const q = await st(s); return !q.seated ? q : false; }, 6000, "keyboard stand-up");
  check("a movement key while seated stands the avatar up", !kb.seated && kb.avatarVisible);

  // ---- R5.6 review finding: an interaction whose reach was interrupted (Settings opened) must not open its panel later
  await walk(s, 7, 2);
  await s.js("window.__journey.goTo('clock')");
  await waitFor(async () => (await st(s)).busy, 4000, "reaching for the clock").catch(() => null);
  await s.click("css selector", ".hud button");   // Settings: takes room input away during the reach
  await waitFor(() => s.exists(".modal[aria-label=Settings]"), 4000, "settings open");
  await sleep(900);
  await s.click("xpath", "//div[@aria-label='Settings']/div[@class='modal-card']/button[normalize-space()='Close']");
  await waitFor(async () => !(await s.exists(".modal[aria-label=Settings]")), 4000, "settings closed");
  await sleep(900);
  check("an interaction interrupted by Settings does not open its panel afterwards", !(await s.exists(".os")) && !(await st(s)).busy, `os=${await s.exists(".os")}`);

  // ---- R5: adaptive frame rate. Still room -> 10 fps; walking -> 30 fps again
  await walk(s, 4, 4);
  const idle = await waitFor(async () => { const q = await st(s); return q.fpsMode === "idle" ? q : false; }, 6000, "idle frame rate").catch(() => null);
  check("a still room drops to the idle frame rate (10 fps)", idle?.fpsLimit === 10, JSON.stringify([idle?.fpsMode, idle?.fpsLimit]));
  // a quick key tap while idle (100 ms frames) is not lost: Phaser drops a press released before the next frame (R5 regression)
  await s.js("document.querySelector('canvas')?.focus()");
  const hovBefore = (await st(s)).hovered;
  await s.chord("q");
  const tapped = await waitFor(async () => { const q = await st(s); return q.hovered && q.hovered !== hovBefore ? q : false; }, 3000, "Q tap while idle").catch(() => null);
  check("a quick Q tap in the idle room still selects an object", !!tapped, String(tapped?.hovered));
  await waitFor(async () => (await st(s)).fpsMode === "idle", 6000, "idle again").catch(() => null);
  await s.js("window.__journey.walkTo(arguments[0], arguments[1])", 2, 2);
  const act = await waitFor(async () => { const q = await st(s); return q.fpsMode === "active" && q.pathLength > 0 ? q : false; }, 3000, "active frame rate").catch(() => null);
  check("walking returns to the full frame rate (30 fps)", act?.fpsLimit === 30);
  const arrived = await walk(s, 2, 2);
  check("walking after an idle period still arrives where it should (no jump from a long idle frame)", cell(arrived) === "2,2");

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
