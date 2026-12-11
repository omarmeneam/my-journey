// V2.1 final deliverable screenshots (1920x1080, app window only). Derived from v21shots.mjs.
// (older header follows) V2.1 targeted screenshots: the three workstation stages (same night camera), the day room, the OS desktop with the new wallpaper and one app
// (Reader) open over it, at 1280x800 and 1920x1080 only (the 27-screenshot matrix of shots.mjs is deliberately not repeated).
// APP-WINDOW screenshots only (WebDriver "take screenshot" of the webview): no desktop capture, no global input.
// Usage: node tests/e2e/shots.mjs <app.exe> <msedgedriver.exe> <outDir>
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";
import { makePdf } from "./make-pdf.mjs";

const [app, edge, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-e2e-shots-"));
const book = join(sandbox, "book.pdf");
makePdf(book, { pages: 40 });
const { results, check, req, waitFor, Session } = harness({ app, outDir });
const driver = startDriver(edge, sandbox, { MYJOURNEY_SANDBOX_DIR: join(sandbox, "profile"), MYJOURNEY_PROTOTYPE: "1", MYJOURNEY_PROTOTYPE_BOOK: book });
const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
let s;
const ready = async () => {
  await waitFor(() => s.exists(".intro, .hud"), 30000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await waitFor(async () => (await s.js("return window.__journey?.state()?.studio")) === true, 30000, "studio");
};
try {
  s = await new Session().start();
  await ready();
  await inv(s, "reading_set_done", { campaignId: "prototype-academy", chapterId: "ch-1", done: true });
  for (const [k, v] of Object.entries({ "ui.highContrast": "false", "ui.reducedMotion": "false" })) await inv(s, "set_setting", { key: k, value: v });
  await req("POST", s.p("/window/rect"), { x: 0, y: 0, width: 1920, height: 1080 });
  await sleep(600); await s.js("location.reload()"); await sleep(1500); await ready();
  const J = (c) => s.js(`window.__journey.${c}`);
  await J("setHour(22.5)"); await sleep(1600);
  for (const n of [1, 2, 3]) { await J(`previewStage(${n})`); await sleep(1500); await s.shot(`final_stage${n}_night.png`); }
  await J("previewStage(3)"); await J("camera(2.1, 5.2, 1.5, 0.8)"); await sleep(900); await s.shot("final_adv_workstation_closeup.png"); await J("camera(null)");
  await J("setHour(13)"); await sleep(1800); await s.shot("final_adv_day.png"); await J("setHour(22.5)"); await sleep(1200);
  await J("goTo('pc')");
  await waitFor(() => s.exists(".os"), 30000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 10000, "boot");
  await sleep(800); await s.shot("final_os_desktop.png");
  await s.click("css selector", "[data-testid=today-go]");
  await waitFor(() => s.exists("[data-testid=quest-bar]"), 15000, "quest bar").catch(() => undefined);
  await sleep(2200); await s.shot("final_os_app.png");
  await s.click("css selector", ".win .titlebar .close");
  await s.click("css selector", ".room-btn");
  await waitFor(async () => !(await s.exists(".os")), 8000, "room");
  await waitFor(async () => { const q = await s.js("return window.__journey.state()"); return !q.busy; }, 8000, "idle");
  await J("previewStage(3)"); await J("camera(2.6, 5.95, 1.1, 0.7)"); await sleep(1200); await s.shot("final_seated_adv.png");
  await J("previewStage(1)"); await sleep(1200); await s.shot("final_seated_early.png");
  await J("camera(null)");
  check("final shots taken", true);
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
