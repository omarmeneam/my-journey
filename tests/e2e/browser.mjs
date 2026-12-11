// E2E for M6 research browser and in-app video window. Application-scoped WebDriver only, throwaway profile.
// What it proves: the windows open as separate top-level windows, they are refused every call to the Tauri bridge, the address
// rules hold, and (when the internet is reachable) the YouTube player really loads inside the app's own WebView2.
// Usage: node tests/e2e/browser.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: browser.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-browser-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-bwork-"));
const { results, check, req, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const REAL_VIDEO = "DZHohhJDjHk"; // a lesson id already verified in the private manifest; used only to see the player load
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8").replace("AAAAAAAAAAA", REAL_VIDEO);
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const CID = "progress-synthetic";

// A local page that behaves like a hostile research page: it calls the app's bridge and tries to start a download.
const probe = `<!doctype html><title>probe</title><body id=b>pending</body><script>
(async () => {
  let r;
  try { if (!window.__TAURI_INTERNALS__) r = 'NO-BRIDGE'; else { const v = await window.__TAURI_INTERNALS__.invoke('get_settings'); r = 'ALLOWED ' + JSON.stringify(v).slice(0, 60); } }
  catch (e) { r = 'DENIED ' + String(e).slice(0, 100); }
  let r2;
  try { if (!window.__TAURI_INTERNALS__) r2 = 'NO-BRIDGE'; else { await window.__TAURI_INTERNALS__.invoke('plugin:fs|read_text_file', { path: 'C:/Windows/win.ini' }); r2 = 'ALLOWED'; } }
  catch (e) { r2 = 'DENIED'; }
  document.body.setAttribute('data-r', r); document.body.setAttribute('data-r2', r2); document.body.textContent = r + ' | ' + r2;
})();
</script>`;
const server = createServer((q, res) => {
  if (q.url === "/file.bin") { res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=probe.bin" }); res.end("x".repeat(100)); return; }
  res.writeHead(200, { "content-type": "text/html" }); res.end(probe);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const handles = (s) => req("GET", s.p("/window/handles"));
const switchTo = (s, h) => req("POST", s.p("/window"), { handle: h });
const openApp = async (s, title) => { await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0]).click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const setVal = (s, css, v) => s.js("const i=document.querySelector(arguments[0]); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i, arguments[1]); i.dispatchEvent(new Event('input',{bubbles:true}))", css, v);

let s, main;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
  main = (await handles(s))[0];
  check("imports the synthetic campaign (lesson-a uses a real verified video id)", !!(await inv(s, "import_campaign", { json: fixture })).ok);

  // ---- address rules, through the real command and through the app
  for (const bad of ["http://example.com/", "file:///C:/Windows/win.ini", "https://localhost/", "https://192.168.1.1/", "https://intranet/", `http://127.0.0.1:${port}/`, "javascript:alert(1)"]) {
    const r = await inv(s, "research_open", { url: bad });
    check(`research refuses ${bad}`, !!r.err, r.err ?? "");
  }
  check("no window was opened by refused addresses", (await handles(s)).length === 1);
  check("the debug-only local exception cannot open other local addresses", !!(await inv(s, "debug_research_open", { url: "http://192.168.0.1/" })).err);
  await openApp(s, "Research");
  await setVal(s, "[data-testid=research-url]", "http://example.com");
  await s.click("css selector", "[data-testid=research-go]");
  await waitFor(() => s.exists("[data-testid=research-error]"), 5000, "research error shown");
  check("the Research app shows why an address was refused", /https/.test(await s.js("return document.querySelector('[data-testid=research-error]').textContent")));

  // ---- a hostile page in a research window cannot use the bridge
  const opened = await inv(s, "debug_research_open", { url: `http://127.0.0.1:${port}/` });
  check("a research window opens", !!opened.ok, opened.err ?? "");
  await waitFor(async () => (await handles(s)).length === 2, 10000, "second window handle");
  check("it is a separate top-level window", (await handles(s)).length === 2);
  const rh = (await handles(s)).find((h) => h !== main);
  await switchTo(s, rh);
  const r = await waitFor(() => s.js("return document.body.getAttribute('data-r')"), 10000, "probe result");
  const r2 = await s.js("return document.body.getAttribute('data-r2')");
  check("the page's call to an app command is refused", /^(DENIED|NO-BRIDGE)/.test(r), r);
  check("the page's call to a plugin command is refused", /^(DENIED|NO-BRIDGE)/.test(r2), r2);
  await s.shot("research-window.png");
  await switchTo(s, main);
  check("the main window is still the app", await s.exists(".os"));

  // ---- the in-app video window
  const v = await inv(s, "video_open", { campaignId: CID, lessonId: "lesson-a" });
  check("a lesson opens in the in-app player", !!v.ok, v.err ?? "");
  check("an unknown lesson is refused", !!(await inv(s, "video_open", { campaignId: CID, lessonId: "nope" })).err);
  await waitFor(async () => (await handles(s)).length === 3, 10000, "video window handle");
  const vh = (await handles(s)).find((h) => h !== main && h !== rh);
  await switchTo(s, vh);
  await waitFor(() => s.exists("iframe#player"), 10000, "player iframe");
  const src = await s.js("return document.querySelector('iframe#player').src");
  check("the player frames only the privacy-friendly embed for the lesson's id", src === `https://www.youtube-nocookie.com/embed/${REAL_VIDEO}?rel=0`, src);
  const bridge = await s.js("return typeof window.__TAURI_INTERNALS__");
  const bres = await s.jsAsync("const done=arguments[arguments.length-1]; try { window.__TAURI_INTERNALS__.invoke('get_settings').then(v=>done('ALLOWED'),e=>done('DENIED')); } catch (e) { done('NO-BRIDGE'); }");
  check("the video window is refused the app commands too", bres !== "ALLOWED", `bridge=${bridge} result=${bres} at ${await s.js("return location.href")}`);
  await sleep(7000);
  const iframe = await s.find("css selector", "iframe#player");
  await req("POST", s.p("/frame"), { id: { "element-6066-11e4-a52e-4f735466cecf": iframe } });
  const f = await s.js("return {text: document.body ? document.body.innerText.slice(0, 200) : '', player: !!document.querySelector('.html5-video-player'), video: !!document.querySelector('video'), err153: /Error 153/.test(document.body ? document.body.innerText : '')}");
  if (f.player || f.video) check("the YouTube player loads inside the app's own webview, without error 153", f.player && !f.err153, JSON.stringify(f));
  else check("(network) the player could not be reached: offline or blocked, so the in-window player is NOT verified here", true, JSON.stringify(f));
  await req("POST", s.p("/frame/parent"), {});
  await s.shot("video-window.png");
  await switchTo(s, main);

  check("window opening never changed XP", (await inv(s, "progress_overview")).ok.global.xp === 0);
  check("no script errors were raised in the main window", (await s.js("return window.__errs.length")) === 0, JSON.stringify(await s.js("return window.__errs")));
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill(); server.close();
  await sleep(800);
  check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(workDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
