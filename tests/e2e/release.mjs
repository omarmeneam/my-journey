// v0.2.0 release-candidate checks in NORMAL mode: no sandbox, no MYJOURNEY_PROTOTYPE, no shop override. The studio must load by itself
// (a real profile must never silently get the old room), the sandbox-only controls must be absent, room music must start and obey
// Mute, the room stage must follow the existing 200 XP tier with Advanced shown as locked, and the Shop must refuse purchases at the
// command boundary. Throwaway data folder (MYJOURNEY_DATA_DIR, debug test build); the real profile is fingerprinted.
// Usage: node tests/e2e/release.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: release.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-rel-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-relw-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const st = (s) => s.js("return window.__journey.state()");
const mixer = (s) => s.js("return window.__journeyAudio.mixer()");
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 10000, "boot");
const openApp = async (s, title) => { await s.js("[...document.querySelectorAll('button.icon')].find((b) => b.textContent.includes(arguments[0])).click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 8000, `${title} window`); };

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 20000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");

  // ---- normal mode loads the studio without any prototype flag
  const mode = (await inv(s, "app_mode")).ok;
  check("normal mode: not a sandbox and not the prototype", mode.sandbox === false && mode.prototype === false, JSON.stringify(mode));
  const z = await waitFor(async () => { const q = await st(s); return q?.studio === true ? q : false; }, 30000, "studio room");
  check("the v0.2 studio loads in normal mode (no MYJOURNEY_PROTOTYPE)", z.studio === true && z.stage === 1, `stage ${z.stage}`);
  check("no silent fallback: no recovery-room notice is shown", !(await s.exists("[data-testid=room-fallback-note]")));
  check("sandbox-only controls are absent: no sandbox banner, no stage-preview buttons", !(await s.exists("[data-testid=sandbox-banner]")) && !(await s.exists("[data-testid=stage-preview]")));
  check("the studio HUD (rank and objective) is shown", await s.exists("[data-testid=hud-status]"));
  check("the synthetic prototype campaign is not installed", !(await inv(s, "list_campaigns")).ok.some((c) => c.id === "prototype-academy"));
  await s.shot("normal-studio.png");

  // ---- room music starts in normal mode and obeys Mute and the volumes
  await s.js("window.dispatchEvent(new Event('pointerdown'))");
  const mx = await waitFor(async () => { const m = await mixer(s); return m.mood === "room" && m.music ? m : false; }, 20000, "room music");
  check("room music is selected in the room and an original track is loaded", mx.mood === "room" && !!mx.music, `${mx.music}`);
  check("the music bus follows the music volume setting", typeof mx.buses.music === "number" && mx.buses.music > 0 && mx.buses.master > 0, JSON.stringify(mx.buses));
  await s.clickText("button", "Settings");
  await waitFor(() => s.exists(".modal"), 5000, "settings");
  await s.clickLabel("Mute everything");
  const muted = await waitFor(async () => { const m = await mixer(s); return m.buses.master === 0 ? m : false; }, 6000, "muted");
  check("Mute everything silences the master bus", !!muted);
  await s.clickLabel("Mute everything");
  const unmuted = await waitFor(async () => { const m = await mixer(s); return m.buses.master > 0 ? m : false; }, 6000, "unmuted");
  check("turning Mute off restores it", !!unmuted);
  check("the recovery room switch is in Settings and off by default", (await s.js("return [...document.querySelectorAll('label.row')].some((l) => l.textContent.includes('Recovery: use the old v0.1 room') && !l.querySelector('input').checked)")) === true);
  await s.clickText("button", "Close");
  await sleep(400);

  // ---- real stage mapping: Early now, Established from 200 XP, Advanced locked
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 30000, "OS");
  await bootDone(s);
  const focus = await waitFor(async () => (await mixer(s)).mood === "focus", 8000, "focus mood").catch(() => false);
  check("Journey OS switches the music to the focus mood", !!focus);
  check("the sandbox-only Design Previews app is not in the launcher", !(await s.js("return [...document.querySelectorAll('button.icon')].some((b) => b.textContent.includes('Design Previews'))")));
  check("importing the synthetic test campaign works", !!(await inv(s, "import_campaign", { json: fixture })).ok);
  await openApp(s, "Profile");
  const p0 = await text(s, "[data-testid=profile-tier]");
  check("at 0 XP the room is the Early workshop and the next stage is named at 200 XP", /Stage 1: Early workshop \(next stage at 200 XP\)/.test(p0), p0.slice(0, 90));
  const ok1 = await inv(s, "knowledge_check", { campaignId: "progress-synthetic", taskId: "p-q1", answers: { q1: false, q2: ".net" } });
  check("a real graded task pays 250 XP", ok1.ok?.knowledge?.passed === true && (await inv(s, "progress_overview")).ok.global.xp === 250);
  await s.js("[...document.querySelectorAll('.win .titlebar .close')].forEach((b) => b.click())");
  await openApp(s, "Profile");
  const p1 = await waitFor(async () => { const t = await text(s, "[data-testid=profile-tier]"); return /Established workshop/.test(t) ? t : false; }, 8000, "profile tier 2");
  check("at 200 XP or more the room becomes the Established workshop", /Stage 2: Established workshop/.test(p1), p1.slice(0, 90));
  check("Advanced is shown as locked, with the reason", /Advanced workshop.*Locked for now/.test(p1), p1.slice(0, 200));
  await s.clickText("button", "Room");
  await waitFor(() => s.exists(".hud"), 8000, "room");
  const z2 = await waitFor(async () => { const q = await st(s); return q.stage === 2 && q.stagePreview === null ? q : false; }, 10000, "stage 2");
  check("the studio room follows genuine progress to stage 2 (no preview involved)", !!z2);
  check("stage 3 can not be reached by XP", z2.stage === 2 && (await inv(s, "progress_overview")).ok.tier.nextAtXp === null);

  // ---- Shop: purchases refused at the command boundary, coins and ownership kept
  const before = (await inv(s, "shop_state")).ok;
  check("the shop reports that purchases are paused", before.purchasesOpen === false && before.balance === 50, JSON.stringify([before.purchasesOpen, before.balance]));
  const buy = await inv(s, "shop_buy", { itemId: "bracelet" });
  check("a direct purchase command is refused with the explanation", /coming in a later update/.test(buy.err ?? ""), (buy.err ?? "").slice(0, 80));
  const after = (await inv(s, "shop_state")).ok;
  check("a refused purchase changes no coins and gives no item", after.balance === 50 && after.items.every((i) => !i.owned));
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 30000, "OS");
  await bootDone(s);
  await openApp(s, "Shop");
  const note = await waitFor(() => text(s, "[data-testid=shop-paused]"), 5000, "shop note");
  check("the Shop explains that purchases are paused", /coming in a later update/.test(note));
  check("every Buy button is disabled", (await s.js("return [...document.querySelectorAll('[data-testid^=buy-]')].every((b) => b.disabled) && document.querySelectorAll('[data-testid^=buy-]').length > 0")) === true);
  check("the coin balance is still shown", (await text(s, "[data-testid=shop-balance]")).trim() === "50");

  const errs = await s.js("return window.__errs");
  check("no uncaught errors in the page", errs.length === 0, errs.join(" | ").slice(0, 160));
} catch (e) {
  check("unexpected failure: " + (e instanceof Error ? e.message : String(e)), false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await new Promise((r) => setTimeout(r, 800));
  check("the owner's real profile database was not touched", fingerprint() === realBefore);
  rmSync(dataDir, { recursive: true, force: true }); rmSync(workDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
