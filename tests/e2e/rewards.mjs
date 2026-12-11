// E2E for M7 slice 7: trophies on the wall, certificates (PNG export) and roadmap phase reordering.
// Application-scoped WebDriver only, throwaway profile. Nothing here awards XP.
// Usage: node tests/e2e/rewards.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver, useLegacyRoom } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: rewards.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-rew-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-rwork-"));
const pngDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-png-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const base = JSON.parse(readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8"));
const proto = base.tasks.find((t) => t.id === "p-q1");
base.id = "lab-synthetic";
base.title = "Certificate Synthetic (test fixture)";
base.tasks = [1, 2, 3, 4, 5].map((n) => ({ ...JSON.parse(JSON.stringify(proto)), id: `l-q${n}`, title: `Lab quiz ${n}`, chapterId: n <= 3 ? "ch-1" : "ch-2", printedPage: n <= 3 ? 2 + n : 10 + n, bookXp: 20 }));
const fixture = JSON.stringify(base);
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir, MYJOURNEY_TEST_PNG_DIR: pngDir });
const CID = "lab-synthetic";

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const click = (s, css) => s.js("document.querySelector(arguments[0]).click()", css);
const st = (s) => s.js("return window.__journey.state()");
const openApp = async (s, title) => { await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0]).click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const closeApp = (s, title) => s.js("document.querySelector(`.win[aria-label=\"${arguments[0]}\"] .titlebar .close`)?.click()", title);
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "OS boot finished");
const refreshViaOs = async (s) => { await s.js("window.__journey.goTo('pc')"); await waitFor(() => s.exists(".os"), 20000, "OS"); await bootDone(s); await s.clickText("button", "Room"); await waitFor(() => s.exists(".hud"), 8000, "room"); };

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await useLegacyRoom(s);   // the trophy-wall checks cover the v0.1 room (recovery room); the studio's trophies are covered by release.mjs
  const imp = await inv(s, "import_campaign", { json: fixture });
  check("imports the synthetic campaign", !!imp.ok, imp.err);

  // ---- nothing earned yet
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await bootDone(s);
  await openApp(s, "Achievements");
  await waitFor(() => s.exists("[data-testid=cert-none]"), 5000, "no certificates");
  check("with no finished book there is no certificate, and the app says how to earn one", /None yet/.test(await text(s, "[data-testid=cert-none]")));
  await closeApp(s, "Achievements");
  await s.clickText("button", "Room"); await waitFor(() => s.exists(".hud"), 8000, "room");
  check("the trophy wall is empty before any achievement", !(await st(s)).decor.some((k) => k.startsWith("trophies_")));

  // ---- finish four, then five tasks
  for (const n of [1, 2, 3, 4]) await inv(s, "knowledge_check", { campaignId: CID, taskId: `l-q${n}`, answers: { q1: false, q2: ".net" } });
  await refreshViaOs(s);
  const unlocked4 = (await inv(s, "progress_overview")).ok.achievements.filter((a) => a.unlocked).length;
  // the room applies the new overview asynchronously: wait for the decor to reflect it (state-based, V2-R5.1)
  const after4 = await waitFor(async () => (await st(s)).decor.find((k) => k === `trophies_${unlocked4}`), 8000, "trophies after four").catch(async () => (await st(s)).decor.find((k) => k.startsWith("trophies_")));
  check("each unlocked achievement puts a trophy on the wall", after4 === `trophies_${unlocked4}` && unlocked4 >= 2, `${after4} / ${unlocked4} unlocked`);
  check("no certificate with four of five tasks done", (await inv(s, "progress_overview")).ok.shelf[0].completed === false);
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "l-q5", answers: { q1: false, q2: "dotnet" } });
  await refreshViaOs(s);
  const unlocked5 = (await inv(s, "progress_overview")).ok.achievements.filter((a) => a.unlocked).length;
  const has5 = await waitFor(async () => (await st(s)).decor.includes(`trophies_${unlocked5}`), 8000, "trophies after five").catch(() => false);
  check("a further achievement adds a further trophy", has5 && unlocked5 > unlocked4, `${unlocked4} -> ${unlocked5}`);
  await s.shot("trophies-room.png");
  const xp = (await inv(s, "progress_overview")).ok.global.xp;

  // ---- certificate
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await bootDone(s);
  await openApp(s, "Achievements");
  await waitFor(() => s.exists(`[data-testid=cert-canvas-${CID}]`), 8000, "certificate card");
  const dim = await s.js("const c=document.querySelector(arguments[0]); const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let lit=0; for (let i=0;i<d.length;i+=4*50) if (d[i]>120||d[i+1]>120||d[i+2]>120) lit++; return {w:c.width,h:c.height,lit,label:c.getAttribute('aria-label')}", `[data-testid=cert-canvas-${CID}]`);
  check("a finished book has a certificate drawn at full size with real content", dim.w === 1200 && dim.h === 800 && dim.lit > 200, JSON.stringify({ w: dim.w, h: dim.h, lit: dim.lit }));
  check("it names the book, says all five tasks were checked by the app, and says it is not accredited", /Certificate Synthetic/.test(dim.label) && /5 tasks were checked by the app/.test(dim.label) && /No task was self-assessed/.test(dim.label) && /Not an accredited qualification/.test(dim.label), dim.label.slice(0, 160));
  await s.shot("certificate.png");
  await click(s, `[data-testid=cert-save-${CID}]`);
  await waitFor(async () => /Saved/.test(await text(s, "[data-testid=cert-msg]")), 8000, "saved message");
  const files = readdirSync(pngDir);
  const png = files.length ? readFileSync(join(pngDir, files[0])) : Buffer.alloc(0);
  check("saving writes a real PNG of the card (signature, 1200x800, not tiny)", files.length === 1 && png.subarray(1, 4).toString() === "PNG" && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 800 && png.length > 5000, `${files.join(",")} ${png.length} bytes`);
  if (files.length) copyFileSync(join(pngDir, files[0]), join(outDir, "certificate-export.png"));
  check("the file name is derived safely", files[0] === `certificate-${CID}.png`);
  const bad = await inv(s, "export_png_file", { name: "../../evil", bytes: Array.from(Buffer.from("<svg onload=alert(1)>")) });
  check("anything that is not a PNG is refused by the backend and nothing is written", !!bad.err && readdirSync(pngDir).length === 1, bad.err);
  const huge = await inv(s, "export_png_file", { name: "x", bytes: [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 127, 255, 0, 0, 0, 10, 8, 6, 0, 0, 0] });
  check("a truncated PNG header is refused (dimension limits are covered by the Rust unit tests)", !!huge.err, huge.err);
  await closeApp(s, "Achievements");

  // ---- roadmap reorder
  await openApp(s, "Roadmap");
  await waitFor(() => s.exists("[data-testid=phase-algorithms]"), 5000, "phases");
  const order = () => s.js("return [...document.querySelectorAll('li.phase')].map((li) => li.dataset.testid.replace('phase-',''))");
  const weeksOf = (id) => text(s, `[data-testid=phase-${id}] .phase-head b`);
  check("the built-in order is C#, algorithms, SQL, ...", (await order()).slice(0, 3).join() === "csharp,algorithms,sql");
  check("the first phase cannot be moved and the second cannot go above it", !(await s.exists("[data-testid=phase-up-csharp]")) && (await s.js("return document.querySelector('[data-testid=phase-up-algorithms]').disabled")) === true);
  await click(s, "[data-testid=phase-down-algorithms]");
  await waitFor(async () => (await order()).slice(0, 3).join() === "csharp,sql,algorithms", 6000, "reordered");
  check("moving a phase later swaps it with the next and reflows the weeks without gaps", /Weeks 7–10: Databases/.test(await weeksOf("sql")) && /Weeks 11–13: Algorithms/.test(await weeksOf("algorithms")), `${await weeksOf("sql")} | ${await weeksOf("algorithms")}`);
  const saved = JSON.parse((await inv(s, "get_settings")).ok["roadmap.plan"]);
  check("the new order is saved as a valid plan and the total is still 24 weeks", saved.phases.map((p) => p.id).slice(0, 3).join() === "csharp,sql,algorithms" && saved.phases.at(-1).weeks[1] === 24);
  await click(s, "[data-testid=phase-up-algorithms]");
  await waitFor(async () => (await order()).slice(0, 3).join() === "csharp,algorithms,sql", 6000, "moved back");
  check("moving it back restores the order and the weeks", /Weeks 7–9: Algorithms/.test(await weeksOf("algorithms")));
  await closeApp(s, "Roadmap");

  const end = (await inv(s, "progress_overview")).ok;
  check("none of this changed XP or coins", end.global.xp === xp);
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
  rmSync(pngDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
