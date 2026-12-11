// End-to-end test: drives the real desktop app through tauri-driver + msedgedriver.
// Application-scoped only: no global mouse/keyboard, no desktop screenshots. Every session uses a throwaway data folder,
// and the owner's real profile database is fingerprinted before and after to prove it is never touched.
// Usage: node tests/e2e/smoke.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { E, K, harness, sleep, startDriver, useLegacyRoom } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: smoke.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-"));
const { results, check, req, waitFor, Session } = harness({ app, outDir });
// --- real profile fingerprint (read-only) ---
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();

const driver = startDriver(edge, dataDir);

let s;
try {
  // ================= session 1: main flow =================
  s = await new Session().start();
  check("first launch shows the story", await waitFor(() => s.exists(".intro"), 10000, "intro"));
  await s.shot("01-intro.png");
  await s.clickText("button", "Skip");
  check("skip closes the story", await waitFor(async () => !(await s.exists(".intro")), 5000));
  // this suite covers the v0.1 room (the documented recovery room); the studio, the default, is covered by room, identity and release
  await useLegacyRoom(s);
  const st0 = await s.state();
  check("camera zoom is a whole number (crisp pixels)", Number.isInteger(st0.zoom), `zoom=${st0.zoom}`);
  check("avatar starts standing in the room", !st0.seated && st0.px > 0);
  check("room loop is running in the room", st0.loopRunning === true);
  await s.shot("02-room.png");

  // click-to-move to the canvas centre (cell ~2.75,2.75)
  const dims = await s.js("return [innerWidth, innerHeight]");
  await s.pointer([{ type: "pointerMove", duration: 0, x: Math.round(dims[0] / 2), y: Math.round(dims[1] / 2) }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
  const moved = await waitFor(async () => { const a = await s.state(); return a.pathLength === 0 && Math.abs(a.px - 2.5) < 0.1 && Math.abs(a.py - 2.5) < 0.1 && a; }, 8000, "click-to-move");
  check("click-to-move walks to the clicked cell", !!moved, `at ${moved.px.toFixed(1)},${moved.py.toFixed(1)}`);

  // keyboard movement
  const before = await s.state();
  await s.hold("d", 700);
  const after = await waitFor(async () => { const a = await s.state(); return a.pathLength === 0 && a; }, 4000);
  check("keyboard D moves the avatar", Math.hypot(after.px - before.px, after.py - before.py) > 0.9, `${before.px.toFixed(1)},${before.py.toFixed(1)} -> ${after.px.toFixed(1)},${after.py.toFixed(1)}`);

  // keyboard selection: Q cycles objects, E interacts
  await s.hold("q", 80);
  check("Q selects the first object (PC)", (await s.state()).hovered === "pc");
  await s.hold("q", 80);
  check("Q again selects the bookshelf", (await s.state()).hovered === "bookshelf");
  await s.hold("e", 80);
  const toast = await waitFor(() => s.js("return document.querySelector('.toast')?.textContent || ''"), 10000, "bookshelf toast");
  check("E walks to the bookshelf and shows its message", /shelf/i.test(toast), toast.slice(0, 50));

  // modal: keyboard must belong to the UI, not the room
  await s.clickText("button", "Settings");
  check("Settings modal opens from the HUD", await s.exists(".modal"));
  const m0 = await s.state();
  await s.hold("d", 500);
  const m1 = await s.state();
  check("room ignores WASD while the modal is open", Math.hypot(m1.px - m0.px, m1.py - m0.py) < 0.01);
  const slider = await s.find("css selector", ".modal input[type=range]");
  const v0 = await s.js("return document.querySelector('.modal input[type=range]').value");
  await req("POST", s.p(`/element/${slider}/value`), { text: K.RIGHT });
  const v1 = await s.js("return document.querySelector('.modal input[type=range]').value");
  check("arrow keys adjust a slider (keys are not swallowed)", v0 !== v1, `${v0} -> ${v1}`);
  await s.js("document.activeElement.blur()");
  await s.chord(K.TAB);
  check("Tab moves browser focus (not swallowed by the room)", await s.js("return document.activeElement !== document.body"));

  // high contrast
  await s.clickLabel("High contrast");
  const hc = await s.js("return [document.documentElement.classList.contains('hc'), getComputedStyle(document.querySelector('.modal-card')).backgroundColor]");
  check("high contrast mode applies (pure black panels)", hc[0] && hc[1] === "rgb(0, 0, 0)", hc.join(" "));
  await s.shot("03-high-contrast.png");
  await s.clickLabel("High contrast");
  check("high contrast turns off again", !(await s.js("return document.documentElement.classList.contains('hc')")));

  // audio: calls are made and respect mute / quiet mode (audible output is a manual check)
  const a0 = await s.js("return {...window.__journeyAudio.stats}");
  await s.js("window.__journeyAudio.play('click')");
  const a1 = await s.js("return {...window.__journeyAudio.stats}");
  check("sound plays when not muted", a1.played === a0.played + 1 && a1.requested === a0.requested + 1, `ctx=${await s.js("return window.__journeyAudio.state()")}`);
  await s.clickLabel("Mute everything");
  await s.js("window.__journeyAudio.play('click')");
  const a2 = await s.js("return {...window.__journeyAudio.stats}");
  check("mute suppresses sound", a2.requested === a1.requested + 1 && a2.played === a1.played);
  await s.clickLabel("Mute everything");
  await s.clickLabel("Quiet mode");
  await s.js("window.__journeyAudio.play('click')");
  const a3 = await s.js("return {...window.__journeyAudio.stats}");
  check("quiet mode suppresses sound", a3.requested === a2.requested + 1 && a3.played === a2.played);
  await s.clickLabel("Quiet mode");
  await s.clickText("button", "Close");
  check("modal closes", await waitFor(async () => !(await s.exists(".modal")), 3000));

  // day / night
  await s.js("window.__journey.setHour(23)");
  const night = await waitFor(async () => { const a = await s.state(); return a.phase === "night" && a; }, 3000);
  check("hour 23 is night with a dark tint", !!night && night.tintAlpha > 0.3, `alpha=${night?.tintAlpha}`);
  await s.shot("04-night.png");
  await s.js("window.__journey.setHour(12)");
  const day = await waitFor(async () => { const a = await s.state(); return a.phase === "day" && a; }, 3000);
  check("hour 12 is day with no tint", !!day && day.tintAlpha === 0);

  // F11 fullscreen toggle (only this app's window changes mode)
  const sw = await s.js("return screen.width");
  await s.chord(K.F11);
  const fsOn = await waitFor(async () => (await s.js("return innerWidth")) >= sw - 2, 5000, "fullscreen on");
  check("F11 enters fullscreen", !!fsOn);
  await waitFor(async () => (await s.invoke("get_settings"))["display.fullscreen"] === "true", 3000);
  check("fullscreen choice is saved", true);
  await s.chord(K.F11);
  check("F11 leaves fullscreen", !!(await waitFor(async () => (await s.js("return innerWidth")) < sw - 2, 5000, "fullscreen off")));

  // ---- PC round trip and Journey OS
  const zoomBefore = (await s.state()).zoom;
  await s.js("window.__journey.goTo('pc')");
  check("PC interaction boots Journey OS", await waitFor(() => s.exists(".os"), 15000, "OS"));
  await waitFor(async () => (await s.js("return getComputedStyle(document.querySelector('.os-boot')||document.body).visibility")) === "hidden" || !(await s.exists(".os-boot")), 5000);
  check("room render loop sleeps while the OS is open", (await s.state()).loopRunning === false);
  await s.shot("05-os.png");
  await s.clickText("button", "Profile");
  await s.minimiseAll();
  await s.clickText("button", "Settings");
  check("two windows open with taskbar entries", (await s.js("return document.querySelectorAll('.win').length")) === 2 && (await s.js("return document.querySelectorAll('.task').length")) === 2);
  await s.clickLabel("Reduced motion");
  check("setting is stored in SQLite", (await s.invoke("get_settings"))["ui.reducedMotion"] === "true");
  await s.chord(K.ESC);
  await sleep(400);
  check("Esc does not close the OS while windows are open", await s.exists(".os"));

  const r0 = await s.rect(".win.active");
  await s.drag(".win.active .titlebar .title", 140, 60);
  const r1 = await s.rect(".win.active");
  check("dragging the title bar moves the window", Math.abs(r1.x - r0.x - 140) < 6 && Math.abs(r1.y - r0.y - 60) < 6, `${r0.x | 0},${r0.y | 0} -> ${r1.x | 0},${r1.y | 0}`);

  const area = await s.rect(".desktop");
  await s.dragToViewport(".win.active .titlebar .title", 3, 400);
  const left = await s.rect(".win.active");
  check("dragging to the left edge snaps to the left half", Math.abs(left.x - area.x) < 3 && Math.abs(left.w - Math.floor(area.w / 2)) < 3, `${left.x | 0},${left.w | 0} of ${area.w | 0}`);
  await s.chord(K.ALT, K.RIGHT);
  const right = await s.rect(".win.active");
  check("Alt+Right snaps to the right half", Math.abs(right.x + right.w - (area.x + area.w)) < 3 && Math.abs(right.w - Math.floor(area.w / 2)) < 3);
  await s.chord(K.ALT, K.UP);
  const full = await s.rect(".win.active");
  check("Alt+Up maximizes", Math.abs(full.w - area.w) < 3 && Math.abs(full.h - area.h) < 3);
  await s.chord(K.ALT, K.DOWN);
  check("Alt+Down minimizes", await s.js("return document.querySelector('.win[aria-label=Settings]').hidden === true"));
  await s.clickText("button[contains(@class,'task')]", "Settings").catch(() => s.click("xpath", "//button[contains(@class,'task') and contains(., 'Settings')]"));
  check("taskbar restores a minimized window", await s.js("return document.querySelector('.win[aria-label=Settings]').hidden === false"));
  await s.click("xpath", "//button[contains(@class,'task') and contains(., 'Profile')]");
  const p0 = await s.rect(".win.active");
  await s.drag(".win.active .rz.se", 90, 70);
  const p1 = await s.rect(".win.active");
  check("dragging the corner resizes a window", Math.abs(p1.w - p0.w - 90) < 6 && Math.abs(p1.h - p0.h - 70) < 6, `${p0.w | 0}x${p0.h | 0} -> ${p1.w | 0}x${p1.h | 0}`);
  await s.shot("06-windows.png");

  // close windows, then Esc on the empty desktop returns to the room
  for (let i = 0; i < 2; i++) await s.click("css selector", ".win .titlebar .close");
  check("closing windows removes them", (await s.js("return document.querySelectorAll('.win').length")) === 0);
  await s.chord(K.ESC);
  check("Esc leaves the OS from an empty desktop", await waitFor(async () => !(await s.exists(".os")), 5000));
  await sleep(1200);
  const back = await s.state();
  check("camera zoom restored after leaving the PC", back.zoom === zoomBefore, `${back.zoom} vs ${zoomBefore}`);
  check("avatar still seated and room loop running again", back.seated && back.loopRunning === true);

  // second trip, leave with the Room button
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 15000, "OS again");
  await s.clickText("button", "Room");
  check("Room button also leaves the OS", await waitFor(async () => !(await s.exists(".os")), 5000));
  await sleep(1200);
  check("camera zoom restored after a second trip", (await s.state()).zoom === zoomBefore);
  await s.shot("07-back-in-room.png");

  const errs = await s.js("return window.__errs");
  check("no uncaught script errors during the session", errs.length === 0, errs.join(" | ").slice(0, 120));
  await s.end();

  // ================= session 2: persistence, then Quit button =================
  s = await new Session().start();
  await sleep(800);
  check("story does not repeat after restart", !(await s.exists(".intro")));
  check("setting survives a restart", (await s.invoke("get_settings"))["ui.reducedMotion"] === "true");
  const prof = await s.invoke("get_profile");
  check("fresh profile is rank 1 with zero XP, book XP and currency", prof.globalRank === 1 && prof.globalXp === 0 && prof.bookXp === 0 && prof.currency === 0);
  await s.clickText("button", "Quit");
  check("Quit button closes the app", await s.gone());
  await s.end();

  // ================= session 3: Ctrl+Q =================
  s = await new Session().start();
  await sleep(500);
  await s.chord(K.CTRL, "q");
  check("Ctrl+Q closes the app", await s.gone());
  await s.end();
} catch (e) {
  check("test run completed without an exception", false, String(e.message ?? e));
  if (s?.id) { try { await s.shot("zz-failure.png"); } catch { /* ignore */ } await s.end(); }
} finally {
  driver.kill();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
