// E2E for V2-R3 (Journey OS identity, HUD and prompts, representative designs, reward hierarchy). Application-scoped
// WebDriver only, throwaway sandbox prototype profile. Usage: node tests/e2e/identity.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver, sleep } from "./lib.mjs";
import { makePdf } from "./make-pdf.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: identity.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-e2e-identity-"));
const book = join(sandbox, "book.pdf");
makePdf(book, { pages: 40 });
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const driver = startDriver(edge, sandbox, { MYJOURNEY_SANDBOX_DIR: join(sandbox, "profile"), MYJOURNEY_PROTOTYPE: "1", MYJOURNEY_PROTOTYPE_BOOK: book });

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const cam = (s, zoom, x, y, z) => s.js("window.__journey.camera(arguments[0], arguments[1], arguments[2], arguments[3])", zoom, x, y, z);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const texts = (s, css) => s.js("return [...document.querySelectorAll(arguments[0])].map((e) => e.textContent.trim())", css);
const st = (s) => s.js("return window.__journey.state()");
const cell = (z) => `${Math.floor(z.px)},${Math.floor(z.py)}`;
const walk = async (s, x, y) => {
  await s.js("window.__journey.walkTo(arguments[0], arguments[1])", x, y);
  return waitFor(async () => { const z = await st(s); return cell(z) === `${x},${y}` && z.pathLength === 0 && !z.busy ? z : false; }, 15000, `walk to ${x},${y}`);
};
const closeAll = async (s) => { for (let i = 0; i < 8 && (await s.exists(".win")); i++) await s.click("css selector", ".win .titlebar .close"); };
const waitForBoot = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 20000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await waitFor(async () => (await st(s))?.studio === true, 30000, "studio scene");
  await s.js("window.__journey.setHour(22)");

  // ---- R3.3 HUD: rank, XP progress and the objective in one plate; the sandbox controls are a separate group
  const hud = await text(s, "[data-testid=hud-status]");
  check("the room HUD shows rank, XP and the current objective", /Rank 1/.test(hud) && /XP/.test(hud) && /Ch 1/.test(hud), hud);
  check("the stage preview (sandbox only) is separate from the HUD", (await s.exists("[data-testid=stage-preview]")) && !(await s.exists("[data-testid=hud-status] [data-testid=stage-preview]")));

  // ---- R3.4 prompts: standing at an object's approach cell shows "E · verb" above it; E (or a click on the prompt) interacts
  await walk(s, 1, 4);
  const p1 = await waitFor(async () => (await s.exists("[data-testid=prompt]")) && (await text(s, "[data-testid=prompt]")), 4000, "prompt at the shelf");
  check("at the bookshelf a prompt names the action and the key", /Browse the shelf/.test(p1) && /E/.test(p1), p1);
  const rect = await s.js("const r=document.querySelector('[data-testid=prompt]').getBoundingClientRect(); return [r.left, r.top, innerWidth, innerHeight]");
  check("the prompt is on screen, near the object", rect[0] > 0 && rect[1] > 0 && rect[0] < rect[2] && rect[1] < rect[3], rect.join());
  await s.shot("r3_prompt_shelf.png");
  await walk(s, 4, 4);
  check("walking away removes the prompt", await waitFor(async () => !(await s.exists("[data-testid=prompt]")), 3000, "prompt gone").then(() => true, () => false));
  await s.js("document.querySelector('canvas')?.focus()");
  await s.hold("q", 60);
  const tip = await waitFor(() => text(s, "[data-testid=tip]"), 3000, "tip after Q");
  check("Q still selects objects, and the tip says what E or a click does", /or click/.test(tip), tip);
  await s.shot("r3_q_tip.png");
  await walk(s, 6, 1);
  const p2 = await waitFor(() => text(s, "[data-testid=prompt]"), 4000, "prompt at the PC");
  check("at the workstation the prompt offers the PC", /Use the PC/.test(p2), p2);
  // V2-R5: near the top edge the prompt flips below its anchor instead of sliding under the HUD and the sandbox banner
  await cam(s, 2.6, 6.0, 1.2, 0.7); await sleep(400);
  const clash = await s.js(`const p = document.querySelector('[data-testid=prompt]').getBoundingClientRect();
    const hit = (sel) => [...document.querySelectorAll(sel)].some((e) => { const r = e.getBoundingClientRect(); return r.width && !(p.right <= r.left || p.left >= r.right || p.bottom <= r.top || p.top >= r.bottom); });
    return { onScreen: p.top >= 0 && p.left >= 0 && p.right <= innerWidth && p.bottom <= innerHeight, hud: hit('.hud') || hit('[data-testid=hud-status]') || hit('.sandbox-banner') || hit('.stage-preview'), top: Math.round(p.top) }`);
  check("zoomed in on the PC, the prompt stays fully on screen and clear of the HUD", clash.onScreen && !clash.hud, JSON.stringify(clash));
  await cam(s, null);
  await s.shot("r3_prompt_pc.png");
  await s.click("css selector", "[data-testid=prompt]");
  await waitFor(() => s.exists(".os"), 25000, "OS after the prompt");
  await waitForBoot(s);
  await closeAll(s);

  // ---- R3.1 OS identity: grouped desktop (study apps large), unit track, taskbar rank meter, readable chrome
  const groups = await texts(s, ".icon-group .group-head");
  check("the desktop groups apps into Study, Progress and Workshop", groups.join() === "Study,Progress,Workshop", groups.join());
  const study = await texts(s, ".g-study .icon > span:last-child");
  check("the study group holds the daily loop apps", ["Continue", "Reader", "Code Studio", "Video Academy", "Quest Log"].every((t) => study.includes(t)), study.join());
  const all = await s.js("return [...document.querySelectorAll('button.icon')].map((b) => b.title)");
  check("every app keeps its 'Open X' launcher (22 in the prototype)", all.length === 22 && all.every((t) => /^Open /.test(t)), `${all.length}`);
  const big = await s.js("const a=document.querySelector('.g-study .icon .glyph').getBoundingClientRect().width, b=document.querySelector('.g-workshop .icon .glyph').getBoundingClientRect().width; return [a, b]");
  check("study apps are drawn larger than tools", big[0] > big[1], big.join(" > "));
  const track = await texts(s, "[data-testid=unit-track] li");
  const now = await s.js("return document.querySelector('[data-testid=unit-track] li[aria-current=step]')?.textContent || ''");
  check("the Today card shows the chapter's read/watch/practise track with the current step marked", track.length === 3 && /Read/.test(now), `${track.join(" | ")} ; now=${now}`);
  check("the taskbar carries a rank meter", /Rank 1/.test(await text(s, ".tb-rank")));
  const bg = await s.js("return getComputedStyle(document.querySelector('.desktop')).backgroundImage");
  check("the desktop uses the workshop wallpaper", /wallpaper\.webp/.test(bg));
  await s.shot("r3_desktop.png");

  // ---- R3.5 / R3.6 representative designs (labelled previews)
  await s.clickText("button", "Design Previews");
  await waitFor(() => s.exists(".previews"), 6000, "previews");
  await s.click("css selector", ".win .titlebar button[aria-label=Maximize]");
  await sleep(300);
  check("previews are labelled as samples", /not wired/.test(await text(s, ".previews")) && /Design preview/.test(await text(s, ".preview-tag")));
  const moods = await texts(s, ".ora-state span");
  check("ORA has five display states", moods.join() === "Idle,Listening,Thinking,Pleased,Concerned", moods.join());
  await s.clickText("button", "Pleased");
  check("choosing a state changes ORA's face", await s.exists(".ora-device .ora-svg.mood-pleased") && (await s.js("return document.querySelector('.ora-state.on')?.textContent")) === "Pleased");
  check("ORA's dialogue says it is rule-based and not an AI", /rule-based/.test(await text(s, ".ora-panel")) && /not an AI/.test(await text(s, ".ora-panel")));
  await s.shot("r3_ora.png");
  const nodes = await s.js("return [...document.querySelectorAll('.tree-prev .node')].map((n) => n.getAttribute('class'))");
  check("the skill tree shows mastered, available and locked nodes in several categories",
    ["s-mastered", "s-available", "s-locked"].every((k) => nodes.some((c) => c.includes(k))) && new Set(nodes.map((c) => /cat-(\w+)/.exec(c)[1])).size >= 5, `${nodes.length} nodes`);
  await s.js("document.querySelector('.tree-prev .node.cat-oop').dispatchEvent(new MouseEvent('click', { bubbles: true }))");
  const det = await text(s, ".tree-detail");
  check("selecting a node shows its prerequisites and evidence", /Classes/.test(det) && /Needs:\s*Arrays, Methods/.test(det) && /Evidence/.test(det), det.slice(0, 120));
  await s.js("document.querySelector('.tree-detail').scrollIntoView()");
  await s.shot("r3_skill_tree.png");
  await closeAll(s);

  // ---- R3.7 reward hierarchy. The first passed check also unlocks the first achievements, so the truthful card is the major one:
  // centred, with an emblem, the achievement titles from the ledger, the real XP and ORA's line. (A plain XP entry, the small slip,
  // is covered by the unit tests in app/src/ui/reward.test.ts: the prototype campaign has only one gradable check without code.)
  const pass = await inv(s, "knowledge_check", { campaignId: "prototype-academy", taskId: "ch-1-check", answers: { q1: true } });
  check("the knowledge check runs", !!pass.ok, JSON.stringify(pass).slice(0, 100));
  await s.clickText("button", "Quest Log");   // opening a window refreshes the overview, as any app does after a grade
  const r = await waitFor(() => s.exists("[data-testid=reward]"), 12000, "reward").then(() => true, () => false);
  const ov = (await inv(s, "progress_overview")).ok;
  const unlocked = ov.achievements.filter((x) => x.unlocked).map((x) => x.title);
  const card = r ? await text(s, "[data-testid=reward]") : "";
  const major = r && await s.js("const e=document.querySelector('[data-testid=reward]'); return e.classList.contains('major') && !!e.querySelector('.r-emblem') && !!e.querySelector('.r-ora')");
  check("an unlocked achievement is a major reward: emblem, the ledger's achievement titles, the real XP and an ORA line",
    major && unlocked.length > 0 && unlocked.every((t) => card.includes(t)) && /\+25\s*XP/.test(card), `${unlocked.join(", ")} | ${card.slice(0, 120)}`);
  await s.shot("r3_reward_major.png");
  await s.click("css selector", "[data-testid=reward] .r-close");
  const again = await waitFor(() => s.exists("[data-testid=reward]"), 2500, "no repeat").then(() => true, () => false);
  check("a dismissed reward does not come back", !again);

  // ---- R4.7/R4.9 room ambience: the synthesised rain stays the default; a field recording can be chosen in Settings
  await closeAll(s);
  await s.clickText("button", "Settings");
  await waitFor(() => s.exists("[data-testid=ambience-select]"), 6000, "ambience selector");
  check("the room ambience defaults to the synthesised rain", (await s.js("return document.querySelector('[data-testid=ambience-select]').value")) === "synth");
  await s.js("const sel=document.querySelector('[data-testid=ambience-select]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(sel,'1'); sel.dispatchEvent(new Event('change',{bubbles:true}))");
  await closeAll(s);
  await s.click("css selector", ".room-btn");
  await waitFor(async () => !(await s.exists(".os")), 8000, "room");
  const amb = await waitFor(async () => { const m = await s.js("return window.__journeyAudio.mixer()"); return m.mood === "room" && m.ambience === "amb_rec1" ? m : false; }, 10000, "room ambience").catch(async () => s.js("return window.__journeyAudio.mixer()"));
  check("choosing recording 1 plays it as the room ambience", amb.ambience === "amb_rec1", JSON.stringify([amb.mood, amb.ambience]));
  const saved = await inv(s, "get_settings");
  check("the choice is saved", saved.ok?.["audio.ambienceTrack"] === "1", JSON.stringify(saved.ok?.["audio.ambienceTrack"] ?? saved.err));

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
