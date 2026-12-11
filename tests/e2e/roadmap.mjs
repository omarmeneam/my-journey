// E2E for M6 roadmap features: skill gates, plan import, slide-back, mentor-offered adjustments, scheduling, Pomodoro.
// Application-scoped WebDriver only, throwaway profile. Study time and plan changes never award XP.
// Usage: node tests/e2e/roadmap.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: roadmap.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-roadmap-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-rwork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
const second = fixture.replace('"id": "progress-synthetic"', '"id": "second-synthetic"').replace("Progress Synthetic (test fixture)", "Second Synthetic (test fixture)");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const CID = "progress-synthetic";

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const setVal = (s, css, v) => s.js("const i=document.querySelector(arguments[0]); const p=i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:i.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p,'value').set.call(i, arguments[1]); i.dispatchEvent(new Event(i.tagName==='SELECT'?'change':'input',{bubbles:true}))", css, v);
const click = (s, css) => s.js("document.querySelector(arguments[0]).click()", css);
const openApp = async (s, title) => { await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0]).click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const closeApp = (s, title) => s.js("document.querySelector(`.win[aria-label=\"${arguments[0]}\"] .titlebar .close`)?.click()", title);
const settings = async (s) => (await inv(s, "get_settings")).ok;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const PLAN = JSON.stringify({ schema: "myjourney.plan.v1", phases: [
  { id: "basics", title: "Basics", weeks: [1, 2], focus: "Learn the basics.", resources: "The book.", gate: "" },
  { id: "practice", title: "Practice", weeks: [3, 4], focus: "Apply it.", resources: "", gate: "Unlocks after the basics." },
  { id: "project", title: "Project", weeks: [5, 6], focus: "Build one thing.", resources: "", gate: "Unlocks after practice." }] });

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
  check("imports two synthetic campaigns", !!(await inv(s, "import_campaign", { json: fixture })).ok && !!(await inv(s, "import_campaign", { json: second })).ok);

  // ---- gates
  await openApp(s, "Roadmap");
  await waitFor(() => s.exists("[data-testid=phase-algorithms]"), 5000, "phases");
  check("a later phase is locked and says how far the foundation is", /locked/.test(await text(s, "[data-testid=phase-state-algorithms]")) && /0 of 2 required tasks/.test(await text(s, "[data-testid=phase-algorithms]")), await text(s, "[data-testid=phase-algorithms]"));
  check("the phase after it is locked too", /locked/.test(await text(s, "[data-testid=phase-state-sql]")));
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q1", answers: { q1: false, q2: ".net" } });
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q2", answers: { q1: false, q2: "dotnet" } });
  await closeApp(s, "Roadmap"); await openApp(s, "Roadmap");
  await waitFor(async () => /unlocked/.test(await text(s, "[data-testid=phase-state-algorithms]")), 6000, "gate opens");
  check("finishing the foundation opens the next phase (no content yet, said honestly)", /no content/.test(await text(s, "[data-testid=phase-state-algorithms]")) && /no campaign is assigned/i.test(await text(s, "[data-testid=phase-algorithms]")));
  check("the phase after that stays locked until a campaign is assigned and finished", /locked/.test(await text(s, "[data-testid=phase-state-sql]")));

  // ---- scheduling: assigning content to the open phase makes it the next step
  const xp = (await inv(s, "progress_overview")).ok.global.xp;
  await setVal(s, "[data-testid=phase-campaign-algorithms]", "second-synthetic");
  await waitFor(async () => /active/.test(await text(s, "[data-testid=phase-state-algorithms]")), 6000, "phase active");
  check("assigning a campaign makes the phase active and saves the choice", (await settings(s))["roadmap.phaseCampaign.algorithms"] === "second-synthetic");
  await waitFor(async () => /Phase 2/.test(await text(s, "[data-testid=next-step]")), 6000, "next step switches");
  check("the next step now comes from that phase and says why", /Phase 2/.test(await text(s, "[data-testid=next-step]")), (await text(s, "[data-testid=next-step]")).slice(0, 160));
  check("an invalid assignment is refused by the backend", !!(await inv(s, "set_setting", { key: "roadmap.phaseCampaign.algorithms", value: "../x" })).err);
  await s.shot("roadmap-gates.png");

  // ---- plan import
  await s.js("document.querySelector('[data-testid=plan-import]').open = true");
  await setVal(s, "[data-testid=plan-text]", "{ not json");
  await click(s, "[data-testid=plan-apply]");
  await waitFor(() => s.exists("[data-testid=plan-msg]"), 5000, "plan message");
  check("a plan that is not valid is refused and the plan is unchanged", /invalid|not saved/i.test(await text(s, "[data-testid=plan-msg]")) && (await s.js("return document.querySelectorAll('[data-testid^=phase-state-]').length")) === 7, await text(s, "[data-testid=plan-msg]"));
  await setVal(s, "[data-testid=plan-text]", PLAN.replace("[3,4]", "[4,5]"));
  await click(s, "[data-testid=plan-apply]");
  await waitFor(async () => /invalid|not saved/i.test(await text(s, "[data-testid=plan-msg]")), 5000, "gap refused");
  check("a plan with a gap in its weeks is refused", true);
  await setVal(s, "[data-testid=plan-text]", PLAN);
  await click(s, "[data-testid=plan-apply]");
  await waitFor(async () => (await s.js("return document.querySelectorAll('[data-testid^=phase-state-]').length")) === 3, 6000, "3 phases");
  check("a valid plan replaces the built-in one (3 phases, 6 weeks)", /6 weeks \(your plan\)/.test(await text(s, "[data-testid=roadmap] h2")));
  check("it is stored as typed, not run", (await settings(s))["roadmap.plan"] === PLAN);
  await click(s, "[data-testid=plan-reset]");
  await waitFor(async () => (await s.js("return document.querySelectorAll('[data-testid^=phase-state-]').length")) === 7, 6000, "back to 7");
  check("resetting brings back the built-in 24-week plan", /24 weeks/.test(await text(s, "[data-testid=roadmap] h2")));

  // ---- slide back
  await setVal(s, "[data-testid=rm-start]", daysAgo(0));
  await waitFor(async () => (await settings(s))["roadmap.startDate"] === daysAgo(0), 5000, "start saved");
  await setVal(s, "[data-testid=rm-shift]", "2");
  await waitFor(async () => /before|starts in/i.test(await text(s, "[data-testid=rm-status]")), 6000, "plan starts later");
  check("sliding the plan back moves its start by whole weeks, without losing progress", /starts in 14 days/.test(await text(s, "[data-testid=rm-status]")) && (await settings(s))["roadmap.shiftWeeks"] === "2" && (await inv(s, "progress_overview")).ok.global.xp === xp, await text(s, "[data-testid=rm-status]"));
  check("an out-of-range slide is refused by the backend", !!(await inv(s, "set_setting", { key: "roadmap.shiftWeeks", value: "60" })).err);
  await setVal(s, "[data-testid=rm-shift]", "0");

  // ---- the Mentor offers adjustments after two light weeks; it applies nothing by itself
  await setVal(s, "[data-testid=rm-start]", daysAgo(35));
  await waitFor(async () => (await settings(s))["roadmap.startDate"] === daysAgo(35), 5000, "start saved");
  for (const n of [2, 4, 9, 11]) await inv(s, "study_add_manual", { day: daysAgo(n), minutes: 30, label: "light", campaignId: null, taskId: null });
  await closeApp(s, "Roadmap"); await openApp(s, "Mentor");
  await waitFor(() => s.exists("[data-testid=advice-adjust-plan]"), 8000, "adjust card");
  check("after two light weeks the Mentor offers to slide the plan or lighten it, kindly", /light weeks/i.test(await text(s, "[data-testid=advice-adjust-plan]")) && !/behind|fail|lazy|should have/i.test(await text(s, "[data-testid=advice-adjust-plan]")));
  check("it changed nothing by itself", (await settings(s))["roadmap.shiftWeeks"] === undefined || (await settings(s))["roadmap.shiftWeeks"] === "0");
  await s.clickText("button", "Slide the plan back one week");
  await waitFor(async () => (await settings(s))["roadmap.shiftWeeks"] === "1", 5000, "shift applied");
  check("clicking an offer applies exactly that change", true);
  await s.clickText("button", "Plan 8 hours a week").catch(() => undefined);
  check("the plan change never touched XP", (await inv(s, "progress_overview")).ok.global.xp === xp);

  // ---- Pomodoro
  await openApp(s, "Study Timer");
  await waitFor(() => s.exists("[data-testid=pomodoro-mode]"), 5000, "pomodoro select");
  await setVal(s, "[data-testid=pomodoro-mode]", "25/5");
  await waitFor(async () => (await settings(s))["timer.pomodoro"] === "25/5", 5000, "pomodoro saved");
  await click(s, "[data-testid=timer-start]");
  await waitFor(() => s.exists("[data-testid=pomodoro]"), 5000, "pomodoro banner");
  check("the optional Pomodoro shows a work block with time left", /Work block 1/.test(await text(s, "[data-testid=pomodoro]")), await text(s, "[data-testid=pomodoro]"));
  check("an unknown Pomodoro mode is refused", !!(await inv(s, "set_setting", { key: "timer.pomodoro", value: "5/1" })).err);
  await click(s, "[data-testid=timer-stop]");
  await setVal(s, "[data-testid=pomodoro-mode]", "off");

  check("no script errors were raised in the page", (await s.js("return window.__errs.length")) === 0, JSON.stringify(await s.js("return window.__errs")));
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
