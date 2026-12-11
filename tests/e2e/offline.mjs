// E2E for M8 offline behaviour: the main window never reaches the network. Everything it loads comes from the app itself,
// and its CSP refuses remote fetches, images, frames and scripts, so being offline cannot change how it looks or works.
// Research and video windows are the only parts that need the internet and are covered in browser.mjs.
// Throwaway profile, app-scoped WebDriver.
// Usage: node tests/e2e/offline.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: offline.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-off-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-owork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "OS boot finished");
const APPS = ["Continue", "Library", "Reader", "Roadmap", "Code Studio", "Terminal", "Quest Log", "Skill Tree", "Achievements", "Mentor", "Calendar", "Notes", "Study Timer", "Shop", "My Story", "Reports", "Campaign Editor", "Profile", "Settings"];

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  check("imports the synthetic campaign", !!(await inv(s, "import_campaign", { json: fixture })).ok);
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await bootDone(s);
  for (const t of APPS) {
    await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0])?.click()", t);
    await waitFor(() => s.exists(`.win[aria-label="${t}"]`), 6000, t).catch(() => false);
    await sleep(300);
    await s.js("document.querySelector(`.win[aria-label=\"${arguments[0]}\"] .titlebar .close`)?.click()", t);
  }
  const hosts = await s.js("return [...new Set(performance.getEntriesByType('resource').map((e) => new URL(e.name).origin))]");
  const allowed = (o) => /^(https?:\/\/(tauri|ipc|book|asset)\.localhost|tauri:\/\/localhost|blob:|data:)/.test(o) || o === "null";
  check("everything the main window loaded came from the app itself", hosts.every(allowed), hosts.join(", "));

  const probes = await s.jsAsync(`const done=arguments[arguments.length-1];
    const out = {};
    const tryFetch = (url) => fetch(url, { mode: 'no-cors' }).then(() => 'loaded', (e) => 'blocked');
    const tryImg = (url) => new Promise((res) => { const i = new Image(); i.onload = () => res('loaded'); i.onerror = () => res('blocked'); i.src = url; setTimeout(() => res('timeout'), 4000); });
    const tryScript = (url) => new Promise((res) => { const sc = document.createElement('script'); sc.onload = () => res('loaded'); sc.onerror = () => res('blocked'); sc.src = url; document.head.appendChild(sc); setTimeout(() => res('timeout'), 4000); });
    const tryFrame = (url) => new Promise((res) => { const f = document.createElement('iframe'); const on = (e) => { if (e.blockedURI.startsWith('https://example.com')) { document.removeEventListener('securitypolicyviolation', on); f.remove(); res('blocked: ' + e.violatedDirective); } }; document.addEventListener('securitypolicyviolation', on); f.src = url; document.body.appendChild(f); setTimeout(() => { f.remove(); res('no violation reported'); }, 3000); });
    (async () => {
      out.fetch = await tryFetch('https://example.com/');
      out.image = await tryImg('https://example.com/favicon.ico');
      out.script = await tryScript('https://example.com/x.js');
      out.frame = await tryFrame('https://example.com/');
      done(out);
    })();`);
  check("a remote fetch from the main window is refused by the CSP", probes.fetch === "blocked", JSON.stringify(probes));
  check("a remote image is refused", probes.image === "blocked");
  check("a remote script is refused", probes.script === "blocked");
  check("a remote frame is refused (the browser reports the CSP violation)", /^blocked/.test(probes.frame), probes.frame);
  const meta = await s.js("return document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]')?.content || ''");
  check("the document carries no CSP meta that could be edited out of band (the policy comes from the app config)", meta === "" || /default-src 'self'/.test(meta));
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await sleep(800);
  check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(workDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
