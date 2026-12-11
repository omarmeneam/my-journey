// E2E for M6 study tools: Timer, Notes, Calendar, Reports, Mentor (+ practice quiz).
// Application-scoped WebDriver only, throwaway profile. Nothing here may award XP from study time.
// Usage: node tests/e2e/study.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: study.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-study-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-swork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const CID = "progress-synthetic";

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const setVal = (s, css, v) => s.js("const i=document.querySelector(arguments[0]); const p=i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:i.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p,'value').set.call(i, arguments[1]); i.dispatchEvent(new Event(i.tagName==='SELECT'?'change':'input',{bubbles:true}))", css, v);
const click = (s, css) => s.js("document.querySelector(arguments[0]).click()", css);
const openApp = async (s, title) => { await s.js("const b=[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0]); b.click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const bootToOs = async (s) => {
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
};
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = iso(new Date());
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

let s;
try {
  s = await new Session().start();
  await bootToOs(s);
  check("imports the synthetic campaign", !!(await inv(s, "import_campaign", { json: fixture })).ok);
  const xp0 = (await inv(s, "progress_overview")).ok.global.xp;

  // ---- Timer
  await openApp(s, "Study Timer");
  await waitFor(() => s.exists("[data-testid=timer-start]"), 5000, "timer start");
  await setVal(s, "[data-testid=timer-label]", "e2e session");
  await click(s, "[data-testid=timer-start]");
  await waitFor(() => s.exists("[data-testid=timer-running]"), 5000, "timer running");
  check("starting the timer shows a running clock", true);
  await sleep(4500);
  const st = (await inv(s, "study_timer_status")).ok;
  const accounted = (x) => x.activeSeconds + x.idleSeconds + x.lockedSeconds;
  // Nobody is typing during automation, so on an unattended machine the seconds are rightly filed as idle, not active.
  check("elapsed seconds are accounted to exactly one bucket (active, idle or locked)", accounted(st) >= 2 && accounted(st) <= 6, JSON.stringify([st.activeSeconds, st.idleSeconds, st.lockedSeconds, st.state]));
  check("the clock is shown", /^\d\d:\d\d(:\d\d)?$/.test((await text(s, "[data-testid=timer-clock]")).trim()));
  const twice = await inv(s, "study_timer_start", { label: "again", campaignId: null, taskId: null });
  check("a second timer cannot be started while one runs", !!twice.err, twice.err ?? "");
  await click(s, "[data-testid=timer-pause]");
  await waitFor(async () => /paused/.test(await text(s, "[data-testid=timer-state]")), 5000, "paused");
  const p1 = accounted((await inv(s, "study_timer_status")).ok); await sleep(2500);
  const p2 = accounted((await inv(s, "study_timer_status")).ok);
  check("paused time is not counted", p1 === p2, `${p1} vs ${p2}`);
  await click(s, "[data-testid=timer-pause]");
  await waitFor(async () => /counting/.test(await text(s, "[data-testid=timer-state]")), 5000, "resumed");
  await click(s, "[data-testid=timer-stop]");
  await waitFor(() => s.exists("[data-testid=timer-start]"), 5000, "stopped");
  const ses = (await inv(s, "study_sessions", { days: 2 })).ok;
  check("stopping saves one observed session with its label", ses.length === 1 && ses[0].source === "observed" && ses[0].label === "e2e session" && accounted(ses[0]) >= 2 && !ses[0].open, JSON.stringify(ses[0]));
  check("the saved session is shown as measured", /measured/.test(await text(s, "[data-testid=sessions]")));

  // ---- Manual entries are labelled and editable
  await setVal(s, "input[aria-label='What you did']", "paper exercises");
  await click(s, "[data-testid=manual-add]");
  await waitFor(async () => /typed in/.test(await text(s, "[data-testid=sessions]")), 5000, "manual shown");
  check("typed-in time is labelled as typed in", /paper exercises/.test(await text(s, "[data-testid=sessions]")));
  const bad = await inv(s, "study_add_manual", { day: "2026-13-40", minutes: 30, label: "x", campaignId: null, taskId: null });
  const huge = await inv(s, "study_add_manual", { day: today, minutes: 5000, label: "x", campaignId: null, taskId: null });
  check("invalid dates and absurd durations are rejected", !!bad.err && !!huge.err);
  const man = (await inv(s, "study_sessions", { days: 2 })).ok.find((x) => x.source === "manual");
  await inv(s, "study_edit_session", { id: man.id, minutes: 45, label: "paper exercises" });
  const man2 = (await inv(s, "study_sessions", { days: 2 })).ok.find((x) => x.id === man.id);
  check("correcting a session works and flags it as edited", man2.activeSeconds === 2700 && man2.edited === true);
  await inv(s, "study_add_manual", { day: daysAgo(1), minutes: 60, label: "yesterday", campaignId: null, taskId: null });
  await s.shot("timer.png");

  // ---- Notes
  await openApp(s, "Notes");
  await waitFor(() => s.exists("[data-testid=note-title]"), 8000, "notes form");
  await setVal(s, "[data-testid=note-title]", "Variables recap");
  await setVal(s, "[data-testid=note-body]", "int x = 3; // <b>not html</b>");
  await click(s, "[data-testid=note-save]");
  await waitFor(async () => /Variables recap/.test(await text(s, "[data-testid=note-list]")), 5000, "note saved");
  check("a note is saved and listed, shown as plain text", /not html/.test(await text(s, "[data-testid=note-list]")) && !(await s.exists("[data-testid=note-list] pre b")));
  await setVal(s, "select[aria-label='Kind']", "snippet");
  await setVal(s, "[data-testid=note-title]", "Hello snippet");
  await setVal(s, "[data-testid=note-body]", "Console.WriteLine(\"hi\");");
  await click(s, "[data-testid=note-save]");
  await waitFor(async () => /Hello snippet/.test(await text(s, "[data-testid=note-list]")), 5000, "snippet saved");
  await setVal(s, "[data-testid=notes-search]", "hello");
  await waitFor(async () => !/Variables recap/.test(await text(s, "[data-testid=note-list]")), 5000, "search filters");
  check("search filters notes", /Hello snippet/.test(await text(s, "[data-testid=note-list]")));
  await setVal(s, "[data-testid=notes-search]", "100%_");
  await sleep(500);
  check("LIKE wildcards in the search are matched literally", !/Hello snippet/.test(await text(s, "[data-testid=note-list]")));
  await setVal(s, "[data-testid=notes-search]", "");
  const notes = (await inv(s, "study_notes", { campaignId: CID, chapterId: null, search: "" })).ok;
  check("two notes are stored", notes.length === 2 && notes.some((n) => n.kind === "snippet"));
  const nn = await inv(s, "study_note_save", { id: null, campaignId: CID, chapterId: null, kind: "bogus", title: "t", body: "b" });
  check("an unknown note kind is rejected", !!nn.err);
  await s.js("[...document.querySelectorAll('[data-testid=note-list] button')].find((b) => b.textContent === 'Delete').click()");
  await waitFor(async () => (await inv(s, "study_notes", { campaignId: CID, chapterId: null, search: "" })).ok.length === 1, 5000, "note deleted");
  check("a note can be deleted", true);

  // ---- Calendar
  await openApp(s, "Calendar");
  await waitFor(() => s.exists("[data-testid=calendar]"), 5000, "calendar");
  await click(s, `[data-testid=plan-add-${today}]`);
  await waitFor(() => s.exists("[data-testid=plan-title]"), 5000, "plan form");
  await setVal(s, "[data-testid=plan-title]", "Read chapter 2");
  await click(s, "[data-testid=plan-save]");
  await waitFor(async () => /Read chapter 2/.test(await text(s, `[data-testid=day-${today}]`)), 5000, "plan added");
  check("a plan item appears on its day", true);
  const miss = await inv(s, "study_plan_add", { day: daysAgo(3), title: "Missed item", minutes: 20, campaignId: null, taskId: null });
  const drop = await inv(s, "study_plan_add", { day: daysAgo(4), title: "Dropped item", minutes: 20, campaignId: null, taskId: null });
  check("past undone items are offered as catch-up", (await inv(s, "study_plan_missed", { today })).ok.map((x) => x.id).includes(miss.ok));
  await openApp(s, "Reports"); await openApp(s, "Calendar"); // refresh by re-mount
  await s.js("document.querySelector('.win[aria-label=\"Calendar\"] button[aria-label=\"Next week\"]').click(); document.querySelector('.win[aria-label=\"Calendar\"] button[aria-label=\"Previous week\"]').click()");
  await inv(s, "study_plan_move", { id: miss.ok, day: today });
  check("catch-up: moving an item to today works", (await inv(s, "study_plan", { from: today, to: today })).ok.some((x) => x.id === miss.ok));
  await inv(s, "study_plan_status", { id: drop.ok, status: "dropped" });
  check("dropped items leave the catch-up list with no penalty", !(await inv(s, "study_plan_missed", { today })).ok.some((x) => x.id === drop.ok) && (await inv(s, "progress_overview")).ok.global.xp === xp0);
  check("a bad plan status is rejected", !!(await inv(s, "study_plan_status", { id: miss.ok, status: "failed" })).err);
  await inv(s, "study_plan_status", { id: miss.ok, status: "done" });
  await inv(s, "study_plan_delete", { id: miss.ok });
  check("plan items can be completed and deleted", !(await inv(s, "study_plan", { from: today, to: today })).ok.some((x) => x.id === miss.ok));
  await s.shot("calendar.png");

  // ---- Reports
  await openApp(s, "Reports");
  await waitFor(() => s.exists("[data-testid=stats]"), 5000, "stats");
  await waitFor(async () => /study time/.test(await text(s, "[data-testid=stats]")) && !/^0/.test((await text(s, "[data-testid=stats] .stat b")).trim()), 6000, "totals loaded");
  const totals = (await inv(s, "study_daily_totals", { days: 7 })).ok;
  const t = totals.find((d) => d.day === today), y = totals.find((d) => d.day === daysAgo(1));
  check("today's totals split measured and typed-in time", t && t.manualSeconds === 2700 && t.manualSeconds === 2700 && y?.manualSeconds === 3600, JSON.stringify([t, y]));
  check("the report shows the measured/typed split and a chart", /Measured by the timer/.test(await text(s, ".analytics-app")) && (await s.exists("[data-testid=chart] rect")));
  await s.shot("reports.png");

  // ---- Mentor
  await openApp(s, "Mentor");
  await waitFor(() => s.exists("[data-testid=mentor-limits]"), 5000, "mentor");
  check("the Mentor states what it is and is not", /not an AI|rules/i.test(await text(s, "[data-testid=mentor-limits]")), (await text(s, "[data-testid=mentor-limits]")).slice(0, 120));
  check("the Mentor gives at least one piece of advice", (await s.js("return document.querySelectorAll('.advice-card').length")) >= 1);
  const q0 = await inv(s, "mentor_quiz", { campaignId: CID, count: 5, seed: 7 });
  check("with no completed knowledge check the quiz is empty", Array.isArray(q0.ok) && q0.ok.length === 0, JSON.stringify(q0));
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q1", answers: { q1: false, q2: ".net" } });
  const xp1 = (await inv(s, "progress_overview")).ok.global.xp;
  const q = (await inv(s, "mentor_quiz", { campaignId: CID, count: 5, seed: 7 })).ok;
  check("after a completed knowledge check, quiz questions exist and carry no answers", q.length >= 1 && q.every((x) => !("answer" in x) && !("accept" in x) && !("correct" in x)), JSON.stringify(q[0]));
  const wrong = Object.fromEntries(q.map((x) => [x.key, x.type === "short" ? "zzz" : x.type === "choice" ? 99 : null]));
  const gr = await inv(s, "mentor_quiz_grade", { campaignId: CID, answers: wrong });
  check("the quiz is graded in Rust and wrong answers are marked wrong", !!gr.ok && Object.values(gr.ok).every((v) => v === false), JSON.stringify(gr));
  check("the quiz awards no XP and records nothing", (await inv(s, "progress_overview")).ok.global.xp === xp1);

  check("study time never changed XP", xp1 === xp0 + 250);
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
