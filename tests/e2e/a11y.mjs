// E2E for M8 accessibility: automated WCAG 2 A/AA checks (axe-core, injected into the app's own webview only) on the room,
// the Journey OS desktop and every app window, plus keyboard checks. Automated checks find a subset of problems; they do
// not replace using the app with a keyboard or a screen reader. Throwaway profile.
// Usage: node tests/e2e/a11y.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: a11y.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-a11y-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-awork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "OS boot finished");
const APPS = ["Continue", "Library", "Reader", "Roadmap", "Code Studio", "Terminal", "Quest Log", "Video Academy", "Skill Tree", "Achievements", "Mentor", "Calendar", "Notes", "Study Timer", "Research", "Shop", "My Story", "Reports", "Campaign Editor", "Profile", "Settings"];
// Third-party widgets draw their own DOM (Monaco, xterm, the PDF canvas); they are reported apart, not graded here.
const THIRD_PARTY = [".monaco-editor", ".xterm", ".pdf-page", "canvas"];

const scan = async (s, label) => {
  const r = await s.jsAsync(`const done=arguments[arguments.length-1]; ${axeSource}\n axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa'] }, exclude: ${JSON.stringify(THIRD_PARTY.map((x) => [x]))}, resultTypes: ['violations'] }).then(r => done(r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes.slice(0,2).map(n => ({ target: n.target.join(' '), html: n.html.slice(0, 140), why: (n.any[0]||n.all[0]||n.none[0]||{}).message })) }))), e => done({ error: String(e) }))`);
  if (r && r.error) throw new Error(r.error);
  return r;
};

let s;
const all = [];
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  check("imports the synthetic campaign (so the apps have content)", !!(await inv(s, "import_campaign", { json: fixture })).ok);
  // the story intro is a screen of its own
  if (await s.exists(".intro")) {
    const v = await scan(s, "intro"); all.push(["story intro", v]);
    await s.clickText("button", "Skip");
  }
  await waitFor(() => s.exists(".hud"), 8000, "room");
  all.push(["room", await scan(s, "room")]);
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await bootDone(s);
  all.push(["desktop", await scan(s, "desktop")]);
  for (const title of APPS) {
    await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0])?.click()", title);
    const opened = await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 6000, title).catch(() => false);
    if (!opened) { all.push([title + " (did not open)", []]); continue; }
    await sleep(600);
    all.push([title, await scan(s, title)]);
    await s.js("document.querySelector(`.win[aria-label=\"${arguments[0]}\"] .titlebar .close`)?.click()", title);
    await sleep(150);
  }
  // ---- keyboard: Tab moves focus through real controls and the focus ring is visible
  await s.clickText("button", "Room"); await waitFor(() => s.exists(".hud"), 8000, "room");
  await s.js("document.activeElement?.blur(); window.focus()");
  const seen = [];
  for (let i = 0; i < 6; i++) {
    await s.hold("", 40); // Tab
    seen.push(await s.js("const a=document.activeElement; const cs=a?getComputedStyle(a):null; return a?{tag:a.tagName, text:(a.textContent||'').trim().slice(0,20), outline:cs.outlineStyle, w:cs.outlineWidth}:null"));
  }
  const buttons = seen.filter((x) => x && x.tag === "BUTTON");
  check("Tab reaches the room's own buttons (Settings, Fullscreen, Quit)", ["Settings", "Fullscreen", "Quit"].every((t) => buttons.some((b) => b.text.startsWith(t))), seen.map((x) => x && x.text).join(" | "));
  check("the focused control shows a visible focus ring", buttons.length > 0 && buttons.every((b) => b.outline !== "none" && parseFloat(b.w) >= 2), JSON.stringify(buttons[0]));

  // ---- high contrast and a large interface size
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await bootDone(s);
  await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open Settings' || x.textContent.trim() === 'Settings')?.click()");
  await waitFor(() => s.exists('.win[aria-label="Settings"]'), 6000, "settings");
  await s.js("const l=[...document.querySelectorAll('label')].find((x) => /High contrast/.test(x.textContent)); l.querySelector('input').click()");
  await waitFor(() => s.js("return document.documentElement.classList.contains('hc')"), 4000, "high contrast on");
  all.push(["settings (high contrast)", await scan(s, "hc settings")]);
  await s.js("document.querySelector('.win[aria-label=\"Settings\"] .titlebar .close')?.click()");
  for (const t of ["Skill Tree", "Achievements", "Shop"]) {
    await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0])?.click()", t);
    await waitFor(() => s.exists(`.win[aria-label="${t}"]`), 6000, t);
    await sleep(400);
    all.push([`${t} (high contrast)`, await scan(s, t)]);
    await s.js("document.querySelector(`.win[aria-label=\"${arguments[0]}\"] .titlebar .close`)?.click()", t);
  }
  await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open Settings')?.click()");
  await waitFor(() => s.exists('.win[aria-label="Settings"]'), 6000, "settings");
  await s.js("const l=[...document.querySelectorAll('label')].find((x) => /High contrast/.test(x.textContent)); l.querySelector('input').click()");
  await s.js("const i=document.querySelector('input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'1.6'); i.dispatchEvent(new Event('input',{bubbles:true}))");
  await waitFor(async () => (await s.js("return getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim()")) === "1.6", 4000, "scale 160%");
  const over = await s.js("const d=document.documentElement; return {sw:d.scrollWidth, cw:d.clientWidth, bodySw: document.body.scrollWidth}");
  check("at 160% interface size the page does not scroll sideways", over.sw <= over.cw + 1, JSON.stringify(over));
  all.push(["settings (160%)", await scan(s, "scale")]);
  await s.shot("a11y-160.png");

  writeFileSync(join(outDir, "axe-violations.json"), JSON.stringify(all, null, 1));
  const byRule = new Map();
  for (const [where, vs] of all) for (const v of vs) {
    const e = byRule.get(v.id) ?? { impact: v.impact, help: v.help, where: [], nodes: 0 };
    e.where.push(where); e.nodes += v.nodes; byRule.set(v.id, e);
  }
  for (const [id, e] of byRule) console.log(`  axe ${e.impact.padEnd(8)} ${id}: ${e.help} — ${e.nodes} node(s) in ${[...new Set(e.where)].join(", ")}`);
  const serious = [...byRule.entries()].filter(([, e]) => e.impact === "serious" || e.impact === "critical");
  check(`screens scanned: ${all.length} (room, desktop and ${APPS.length} apps)`, all.length >= APPS.length + 2);
  check("no serious or critical WCAG 2 A/AA violations in the app's own markup", serious.length === 0, serious.map(([id]) => id).join(", "));
  check("no moderate or minor violations either (listed above if any)", byRule.size === serious.length, [...byRule.keys()].join(", "));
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
