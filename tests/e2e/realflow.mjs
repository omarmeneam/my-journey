// E2E for V2-R4.1/R4.3: representative flows of the owner's REAL C# campaign (private manifest) in a throwaway profile and work
// directory. Skips (exit 0) when the private files are absent. Never touches the real profile; nothing private is printed.
// Usage: node tests/e2e/realflow.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: realflow.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
const priv = join(process.env.MYJOURNEY_DATA_ROOT ?? join(process.cwd(), "..", "My Journey Data"), "campaigns-private", "csharp-players-guide-5e");
const manifestPath = join(priv, "campaign.v02.json"), solutionsPath = join(priv, "solutions.json");
if (!existsSync(manifestPath) || !existsSync(solutionsPath)) { console.log("SKIP  real campaign flow (private manifest not present)"); process.exit(0); }
mkdirSync(outDir, { recursive: true });
const manifest = readFileSync(manifestPath, "utf8");
const M = JSON.parse(manifest), SOL = JSON.parse(readFileSync(solutionsPath, "utf8"));
const CID = M.id;
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-real-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-realwork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const ov = async (s) => (await inv(s, "progress_overview")).ok;
const camp = (o) => o.campaigns.find((c) => c.id === CID);
const openApp = async (s, title) => { await s.clickText("button", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 6000, `${title} window`); };
const closeAll = async (s) => { for (let i = 0; i < 10 && (await s.exists(".win")); i++) await s.click("css selector", ".win .titlebar .close"); };
const bootToOs = async (s) => {
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
};
const T = Object.fromEntries(M.tasks.map((t) => [t.id, t]));
const chNum = (id) => M.chapters.find((c) => c.id === id).number;

let s;
try {
  s = await new Session().start();
  await bootToOs(s);
  const imp = await inv(s, "import_campaign", { json: manifest });
  check("the real v0.2 manifest imports in the throwaway profile", !!imp.ok && imp.ok.chapters === 56 && imp.ok.tasks === 114, (imp.err ?? "").slice(0, 120));
  await s.js("window.__reopen=1");
  await openApp(s, "Library"); await closeAll(s);   // any window refreshes the overview

  // ---- the starting state, from the real data
  let o = await ov(s); let c = camp(o); let r = o.recommended;
  check("the first step is reading chapter 1 of the real book", r?.campaignId === CID && r.step === "read" && r.chapterId === M.chapters[0].id, JSON.stringify([r?.step, r?.chapterId]));
  const t = c.loopTotals;
  check("playlist totals come from the audited inventory: 59 available (45 required + 14 supplementary), 1 unresolved and not counted",
    t.playlistAvailable === 59 && t.videosRequiredTotal === 45 && t.supplementaryTotal === 14 && t.playlistUnresolved === 1 && t.playlistWatched === 0, JSON.stringify(t));
  check("book and playlist progress are separate totals", t.readingTotal === 56 && t.challengesTotal > 0 && t.playlistAvailable !== t.readingTotal);

  // ---- R4.3 one source of truth: the objective chip, the Today card, Continue, Quest Log and the Mentor name the same step
  const chip = await text(s, "[data-testid=objective-chip]");
  const today = await text(s, "[data-testid=today-objective]");
  await openApp(s, "Continue");
  const cont = await waitFor(() => text(s, "[data-testid=next-step]"), 8000, "Continue next step");
  await openApp(s, "Mentor");
  const mentor = await waitFor(() => text(s, ".win[aria-label=Mentor]"), 8000, "Mentor");
  await openApp(s, "Quest Log");
  const quest = await waitFor(() => text(s, `[data-testid=unit-state-${r.chapterId}]`), 8000, "Quest Log unit state");
  const title = r.chapterTitle;
  check("chip, Today card, Continue and Mentor all show reading chapter 1", /Ch 1 · Read/.test(chip) && today.includes(title) && /Current step · Read/.test(cont) && cont.includes(title) && mentor.includes(`read chapter 1`), [chip, today.slice(0, 60)].join(" | "));
  check("Quest Log marks chapter 1 as the current unit", /current unit/.test(quest), quest.slice(0, 80));
  await s.shot("real_desktop.png");
  await closeAll(s);

  // ---- practise ahead: the real chapter 1 knowledge check pays its book XP immediately and once, the unit stays open
  const kc = M.tasks.find((x) => x.chapterId === M.chapters[0].id && x.assessment.adapter === "knowledge");
  const answers = Object.fromEntries(kc.assessment.params.questions.map((q) => [q.id, "answer" in q ? q.answer : q.accepted[0]]));
  const pass = await inv(s, "knowledge_check", { campaignId: CID, taskId: kc.id, answers });
  o = await ov(s); c = camp(o);
  check(`practising ahead passes the real knowledge check and pays ${kc.bookXp} book XP at once`, pass.ok?.knowledge?.passed === true && c.bookXp === kc.bookXp, JSON.stringify([pass.ok?.knowledge?.passed, c.bookXp]));
  check("the unit is not complete: its reading and video are still open, and Continue still points at the reading",
    c.chapters[0].unit.challengesComplete === true && c.chapters[0].unit.complete === false && o.recommended.step === "read" && o.recommended.chapterId === M.chapters[0].id);
  await inv(s, "knowledge_check", { campaignId: CID, taskId: kc.id, answers });
  check("passing it again pays nothing", camp(await ov(s)).bookXp === kc.bookXp);

  // ---- read, then watch: the step follows the real placement
  await inv(s, "reading_set_done", { campaignId: CID, chapterId: M.chapters[0].id, done: true });
  o = await ov(s);
  const first = M.lessons.find((l) => l.playlistPosition === 1);
  check("after the reading, the step is the real first lesson of the playlist", o.recommended.step === "watch" && o.recommended.stepLessonId === first.id, JSON.stringify([o.recommended.step, o.recommended.stepLessonId]));
  await inv(s, "lesson_set_watched", { campaignId: CID, lessonId: first.id, watched: true });
  o = await ov(s); c = camp(o);
  check("with reading, video and challenge done, chapter 1 is complete and the next step is chapter 2's reading",
    c.chapters[0].unit.complete === true && o.recommended.step === "read" && o.recommended.chapterId === M.chapters[1].id && c.loopTotals.playlistWatched === 1);

  // ---- a real C# challenge, built and graded by the runner in the throwaway work directory
  const codeId = Object.keys(SOL).find((k) => T[k]?.assessment.adapter === "console-io" && T[k].required !== false && !(T[k].prerequisites ?? []).length);
  const ct = T[codeId];
  await openApp(s, "Library");
  await waitFor(() => s.exists("[data-testid=library]"), 8000, "library");
  await s.js("const sel=document.querySelector('#campaign-select'); if (sel) { const o=[...sel.options].find(o=>o.value===arguments[0]); if (o) { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(sel,o.value); sel.dispatchEvent(new Event('change',{bubbles:true})); } }", CID);
  if (!(await s.exists(`[data-testid=start-${codeId}]`))) await s.click("xpath", `//button[contains(normalize-space(.), '${chNum(ct.chapterId)}.')]`).catch(() => undefined);
  await waitFor(() => s.exists(`[data-testid=start-${codeId}]`), 8000, "real task in the Library");
  await s.click("css selector", `[data-testid=start-${codeId}]`);
  await waitFor(() => s.exists("[data-testid=studio]"), 15000, "Code Studio");
  await waitFor(() => s.js("return !!window.__journeyStudio && window.__journeyStudio.getText('Program.cs') !== null"), 30000, "editor");
  await s.js("return window.__journeyStudio.setText('Program.cs', arguments[0])", SOL[codeId]);
  const before = await s.js("return +(document.querySelector('[data-testid=grade]')?.dataset.attempts ?? -1)");
  await waitFor(() => s.js("const b=document.querySelector('[data-testid=check-btn]'); return !!b && !b.disabled"), 30000, "check enabled");
  await s.click("css selector", "[data-testid=check-btn]");
  const status = await waitFor(async () => ((await s.js("return +(document.querySelector('[data-testid=grade]')?.dataset.attempts ?? -1)")) > before ? s.js("return document.querySelector('[data-testid=grade]').dataset.status") : false), 180000, "grade");
  const xp2 = camp(await ov(s)).bookXp;
  check(`a real chapter ${chNum(ct.chapterId)} console challenge builds, passes the hidden cases and pays its ${ct.bookXp} XP`, status === "pass" && xp2 === kc.bookXp + ct.bookXp, JSON.stringify([status, xp2]));
  o = await ov(s);
  check("practising that far ahead does not move the step: Continue stays at chapter 2's reading", o.recommended.step === "read" && o.recommended.chapterId === M.chapters[1].id);
  await closeAll(s);

  // ---- release readiness: the whole manifest is represented, and re-importing it (a version bump or a repair) keeps progress and creates no rewards
  const shape = (cp) => JSON.stringify({
    parts: cp.parts.map((p) => p.id), chapters: cp.chapters.map((x) => x.id),
    tasks: cp.chapters.flatMap((x) => x.tasks.map((k) => [k.id, k.verified, k.playable, k.required, k.xp])),
    lessons: cp.chapters.flatMap((x) => x.lessons.map((l) => [x.id, l.id, l.role, l.availability, l.playlistPosition, l.review])),
  });
  const o0 = await ov(s); const c0 = camp(o0); const global0 = o0.global.xp, coins0 = o0.currency;
  const allTasks = c0.chapters.flatMap((x) => x.tasks), allLessons = c0.chapters.flatMap((x) => x.lessons.filter((l) => !l.review));
  check("all 5 parts, 56 chapters and 114 tasks are represented", c0.parts.length === 5 && c0.chapters.length === 56 && allTasks.length === 114, JSON.stringify([c0.parts.length, c0.chapters.length, allTasks.length]));
  check("113 tasks are verified and playable, and the unverified one is flagged not playable (shown as 'objectives pending')", allTasks.filter((k) => k.verified).length === 113 && allTasks.filter((k) => !k.verified).every((k) => !k.playable) && allTasks.filter((k) => !k.verified).length === 1, `${allTasks.filter((k) => k.verified).length} verified`);
  check("59 available lessons keep their mapping, with required and supplementary tracked apart", allLessons.filter((l) => l.availability === "available").length === 59 && allLessons.filter((l) => l.role === "required").length === 45 && allLessons.filter((l) => l.role === "supplementary").length === 14, JSON.stringify([allLessons.length]));
  const shapeBefore = shape(c0);
  const re = await inv(s, "import_campaign", { json: manifest });
  check("re-importing the same manifest is accepted", !!re.ok && re.ok.chapters === 56 && re.ok.tasks === 114, (re.err ?? "").slice(0, 120));
  await openApp(s, "Library"); await closeAll(s);
  const o1 = await ov(s); const c1 = camp(o1);
  check("after the re-import every part, chapter, task and lesson id, mapping and verification flag is identical", shape(c1) === shapeBefore);
  check("after the re-import XP, coins and ranks are unchanged and nothing was awarded twice", o1.global.xp === global0 && o1.currency === coins0 && c1.bookXp === c0.bookXp && o1.global.rank === o0.global.rank, JSON.stringify([o1.global.xp, global0, o1.currency, coins0]));
  check("after the re-import the reading mark, watched lesson, completed tasks and the current step are kept", c1.loopTotals.readingDone === c0.loopTotals.readingDone && c1.loopTotals.playlistWatched === c0.loopTotals.playlistWatched && c1.chapters.flatMap((x) => x.tasks).filter((k) => k.status === "completed").length === allTasks.filter((k) => k.status === "completed").length && o1.recommended?.chapterId === o0.recommended?.chapterId && o1.recommended?.step === o0.recommended?.step);
  check("book page references still resolve (every chapter keeps its PDF start page)", c1.chapters.every((x, i) => x.pdfStart === c0.chapters[i].pdfStart && x.pdfStart > 0 && x.printedStart === M.chapters[i].printedStart), "printed and PDF start pages are unchanged and match the manifest");

  // ---- restart: everything comes back from the database
  await s.end(); await new Promise((res) => setTimeout(res, 1500));
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui again");
  o = await ov(s); c = camp(o);
  check("after a restart the step, XP, reading and watched marks are the same", o.recommended?.step === "read" && o.recommended.chapterId === M.chapters[1].id && c.bookXp === xp2 && c.loopTotals.readingDone === 1 && c.loopTotals.playlistWatched === 1,
    JSON.stringify([o.recommended?.step, o.recommended?.chapterId, c.bookXp]));
  const errs = await s.js("return window.__errs || []");
  check("no uncaught errors in the page", errs.length === 0, errs.join(" | ").slice(0, 200));
} catch (e) {
  check("unexpected failure: " + (e instanceof Error ? e.message : String(e)), false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await new Promise((res) => setTimeout(res, 800));
  check("the installed app's real profile was not touched", fingerprint() === realBefore);
  rmSync(dataDir, { recursive: true, force: true }); rmSync(workDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
