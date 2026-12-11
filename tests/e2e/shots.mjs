// Checkpoint screenshots of the v0.2 prototype: the studio room, Journey OS with the guided objective, the Reader quest bar,
// Code Studio, the reward card and the design previews, at three window sizes and in normal, high-contrast and reduced-motion modes.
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
const SIZES = [[1280, 800], [1920, 1080], [2560, 1440]];
const MODES = { normal: {}, hc: { "ui.highContrast": "true" }, rm: { "ui.reducedMotion": "true" } };
const sizes = {};
let s;
const ready = async () => {
  await waitFor(() => s.exists(".intro, .hud"), 30000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await waitFor(async () => (await s.js("return window.__journey?.state()?.studio")) === true, 30000, "studio");
};
try {
  s = await new Session().start();
  await ready();
  // a little real progress so the screens show something true: reading marked, one required video watched
  await inv(s, "reading_set_done", { campaignId: "prototype-academy", chapterId: "ch-1", done: true });
  await waitFor(async () => ((await inv(s, "list_campaigns")).ok ?? []).some((c) => c.id === "prototype-academy"), 15000, "campaign");
  for (const [mode, settings] of Object.entries(MODES)) {
    for (const [k, v] of Object.entries({ "ui.highContrast": "false", "ui.reducedMotion": "false", ...settings })) await inv(s, "set_setting", { key: k, value: v });
    for (const [w, h] of SIZES) {
      await req("POST", s.p("/window/rect"), { x: 0, y: 0, width: w, height: h });
      await sleep(600);
      await s.js("location.reload()");
      await sleep(1500);
      await ready();
      await s.js("window.__journey.setHour(22.5)");
      await sleep(1600);
      const dims = await s.js("return [innerWidth, innerHeight, devicePixelRatio]");
      sizes[`${mode}_${w}`] = dims;
      await s.shot(`${mode}_${w}_room.png`);
      if (mode === "normal" && w === 1920) {
        // early vs advanced workstation stages, via the sandbox-only preview switch (nothing is earned or saved)
        for (const n of [1, 2, 3]) { await s.js(`window.__journey.previewStage(${n})`); await sleep(900); await s.shot(`stage_${n}_1920_room.png`); }
        await s.js("window.__journey.previewStage(null)");
        await sleep(500);
      }
      await s.js("window.__journey.goTo('pc')");
      await waitFor(() => s.exists(".os"), 30000, "OS");
      await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 10000, "boot");
      await sleep(700);
      await s.shot(`${mode}_${w}_os.png`);
      await s.click("css selector", "[data-testid=today-go]");
      await waitFor(() => s.exists("[data-testid=quest-bar]"), 15000, "quest bar").catch(() => undefined);
      await sleep(2200);
      await s.shot(`${mode}_${w}_reader.png`);
      await s.click("css selector", ".win .titlebar .close");
      await s.click("css selector", ".room-btn");
      await waitFor(async () => !(await s.exists(".os")), 8000, "room");
    }
  }
  check("screenshots were taken at three sizes in three modes", Object.keys(sizes).length === 9, JSON.stringify(sizes));
  writeFileSync(join(outDir, "sizes.json"), JSON.stringify(sizes, null, 1));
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
