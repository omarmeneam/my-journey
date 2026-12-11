// E2E for M3: Code Studio, real build/run, graders, hints, boss assistance, XP awards and persistence.
// Application-scoped WebDriver only. A throwaway profile (MYJOURNEY_DATA_DIR) and a throwaway work folder
// (MYJOURNEY_WORK_DIR) are used, so neither the owner's profile nor C:\Journey\My Journey Data is touched.
// Usage: node tests/e2e/studio.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: studio.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-studio-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-work-"));
const { results, check, req, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const realWork = "C:\\Journey\\My Journey Data\\workspaces";
const realWorkBefore = existsSync(realWork) ? String(statSync(realWork).mtimeMs) : "absent";
const fixture = readFileSync(new URL("./fixtures/studio-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:e}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const bookXp = async (s) => (await inv(s, "get_profile")).ok.bookXp;
const openApp = async (s, title) => { await s.clickText("button", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const bootToOs = async (s) => {
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 6000);
};
const openTaskFromLibrary = async (s, chapterText, id) => {
  if (!(await s.exists(".win[aria-label='Library']"))) await openApp(s, "Library");
  await waitFor(() => s.exists("[data-testid=library]"), 8000, "library");
  if (!(await s.exists(`[data-testid=start-${id}]`))) await s.clickText("button", chapterText);
  await s.click("css selector", `[data-testid=start-${id}]`);
  await waitFor(() => s.exists("[data-testid=studio]"), 15000, `studio for ${id}`);
};
const backToTasks = async (s) => { await s.clickText("button", "All tasks"); await waitFor(() => s.exists("[data-testid=task-picker]"), 5000, "picker"); };
const pickTask = async (s, id) => { await s.click("css selector", `[data-testid=pick-${id}]`); await waitFor(() => s.exists("[data-testid=studio]"), 15000, `task ${id}`); };
const editorReady = (s) => waitFor(() => s.js("return !!window.__journeyStudio && window.__journeyStudio.getText('Program.cs') !== null"), 30000, "editor with Program.cs");
const setCode = (s, code) => s.js("return window.__journeyStudio.setText('Program.cs', arguments[0])", code);
// A result is "new" when its attempt counter is higher than the one shown before the action.
const attempts = (s) => s.js("return +(document.querySelector('[data-testid=grade]')?.dataset.attempts ?? -1)");
const gradeAfter = async (s, action) => {
  const before = await attempts(s);
  await action();
  return waitFor(async () => ((await attempts(s)) > before ? s.js("return document.querySelector('[data-testid=grade]').dataset.status") : false), 90000, "new grade");
};
const clickCheck = (s) => gradeAfter(s, async () => {
  await waitFor(() => s.js("const b=document.querySelector('[data-testid=check-btn]'); return !!b && !b.disabled"), 30000, "check button enabled");
  await s.click("css selector", "[data-testid=check-btn]");
});
const submitQuiz = (s) => gradeAfter(s, () => s.click("css selector", "[data-testid=quiz-submit]"));

const GREETER = 'Console.WriteLine("The kettle is on.");\nConsole.WriteLine("Who is the tea for?");\nvar who = Console.ReadLine();\nConsole.WriteLine($"Noted: {who} gets tea.");\n';
const DOUBLE = "var n = int.Parse(Console.ReadLine()!);\nConsole.WriteLine(n * 2);\n";

let s;
try {
  s = await new Session().start();
  await bootToOs(s);
  const imp = await inv(s, "import_campaign", { json: fixture });
  check("synthetic studio campaign imports", !!imp.ok && imp.ok.tasks === 5, JSON.stringify(imp.err ?? ""));

  // ---- the interface never receives hidden cases or accepted answers
  const got = JSON.stringify((await inv(s, "get_campaign", { id: "studio-synthetic", version: null })).ok);
  check("campaign sent to the UI hides hidden cases, answers, hints and reference notes", !/Zebulon|accepted|hints|reference|dotnet/.test(got) && /Greet the queue/.test(got));

  // ---- knowledge check
  await openTaskFromLibrary(s, "Basics", "s-quiz");
  check("a verified knowledge check opens in Code Studio", await waitFor(() => s.exists("[data-testid=quiz]"), 8000, "quiz"));
  await s.js("const q=document.querySelectorAll('[data-testid=q-q1] input[type=radio]'); q[0].click()"); // True (wrong)
  const short = await s.find("css selector", "[data-testid=q-q2] input[type=text]");
  await req("POST", s.p(`/element/${short}/value`), { text: "java" });
  check("wrong answers do not pass and award nothing", (await submitQuiz(s)) === "wrong-output" && (await bookXp(s)) === 0);
  check("the quiz does not reveal the correct answers", !/dotnet|dot net|\.net/i.test(await text(s, "[data-testid=quiz]")));
  await s.js("document.querySelectorAll('[data-testid=q-q1] input[type=radio]')[1].click()"); // False (right)
  await req("POST", s.p(`/element/${short}/clear`), {});
  await req("POST", s.p(`/element/${short}/value`), { text: "  .NET " });
  check("correct answers pass and award 25 book XP once", (await submitQuiz(s)) === "pass" && (await bookXp(s)) === 25 && /\+25 book XP/.test(await text(s, "[data-testid=xp-awarded]")));
  await submitQuiz(s);
  check("repeating a completed check never pays twice", (await bookXp(s)) === 25);

  // ---- setup task (real machine checks, real build)
  await backToTasks(s); await pickTask(s, "s-setup");
  check("setup check builds and runs a real project and passes", (await gradeAfter(s, () => s.click("css selector", "[data-testid=setup-btn]"))) === "pass" && (await bookXp(s)) === 100, `xp=${await bookXp(s)}`);

  // ---- console task: editor, diagnostics, run with stdin, graders
  await backToTasks(s); await pickTask(s, "s-greeter");
  await editorReady(s);
  check("Code Studio opens the task's Program.cs in Monaco", (await s.js("return window.__journeyStudio.getText('Program.cs')")).includes("Console"));
  // V2-R5.4: the first editor of the session measured the fallback font before JetBrains Mono had loaded (cursor drift)
  const fw = await s.js("const c = document.createElement('canvas').getContext('2d'); c.font = \"14px 'JetBrains Mono'\"; return { mon: window.__journeyStudio.charWidth(), real: c.measureText('m').width, loaded: document.fonts.check(\"14px 'JetBrains Mono'\") }");
  check("the first editor measured the code font, not the fallback (character width matches JetBrains Mono)", fw.loaded && Math.abs(fw.mon - fw.real) < 0.05, JSON.stringify(fw));
  check("hidden test names are not in the page before checking", !(await text(s, "[data-testid=studio]")).includes("Zebulon"));
  await setCode(s, 'Console.WriteLine("The kettle is on.")\n'); // missing semicolon
  await s.click("css selector", "[data-testid=run-btn]");
  await waitFor(() => s.exists("[data-testid=problems]"), 90000, "problems pane");
  const problems = await text(s, "[data-testid=problems]");
  check("a compile error is listed with its code and location", /CS1002/.test(problems) && /Program\.cs:1/.test(problems), problems.slice(0, 120));
  check("the error is also marked inside the editor", (await waitFor(() => s.js("return window.__journeyStudio.markerCount('Program.cs')"), 5000, "marker")) >= 1);
  await setCode(s, 'Console.WriteLine("Hello " + Console.ReadLine());\n');
  const stdinEl = await s.find("css selector", "[data-testid=stdin]").catch(async () => { await s.clickText("button", "Output"); return s.find("css selector", "[data-testid=stdin]"); });
  await req("POST", s.p(`/element/${stdinEl}/value`), { text: "Ada" });
  await s.click("css selector", "[data-testid=run-btn]");
  const output = await waitFor(async () => { const t = await text(s, "[data-testid=output]"); return /exit code/.test(t) ? t : false; }, 90000, "run output");
  check("Run builds the unsaved editor text and passes the typed input to the program", /Hello Ada/.test(output), output.slice(0, 80));
  check("the editor text was saved to the workspace before running", readFileSync(join(workDir, "workspaces", "studio-synthetic", "s-greeter", "Program.cs"), "utf8").includes("Hello "));

  await setCode(s, GREETER.replace("Noted:", "Got it:"));
  check("a wrong program is graded wrong-output, not passed", (await clickCheck(s)) === "wrong-output" && (await bookXp(s)) === 100);
  const results1 = await text(s, "[data-testid=grade]");
  check("hidden tests show only that they exist, never their input or expected output", /Hidden test/.test(results1) && !/Zebulon/.test(results1));
  check("visible tests show expected and actual output", /The kettle is on/.test(results1) && /Got it: RB/.test(results1));
  await s.click("css selector", "[data-testid=hint-btn]");
  check("the first hint can be requested at once", await waitFor(() => s.exists("[data-testid=hint-text]"), 5000, "hint 1"));
  await s.click("css selector", "[data-testid=hint-btn]");
  check("the second hint unlocks after an attempt", await waitFor(async () => (await s.js("return document.querySelectorAll('[data-testid=hint-text]').length")) === 2, 8000, "second hint"));
  await setCode(s, "int x = 1;\n");
  check("a program that compiles but prints nothing does not pass", (await clickCheck(s)) === "wrong-output");
  await setCode(s, "throw new System.InvalidOperationException(\"kettle broke\");\n");
  check("a crashing program is reported as a runtime error", (await clickCheck(s)) === "runtime-error");
  await setCode(s, GREETER);
  check("the correct program passes and awards 50 book XP", (await clickCheck(s)) === "pass" && (await bookXp(s)) === 150, `xp=${await bookXp(s)}`);
  await s.shot("studio-greeter.png");

  // ---- local git history for the task folder
  await s.click("css selector", "[data-testid=git-tab]");
  check("git history offers to start tracking and explains it is local", await waitFor(async () => /nothing is uploaded/.test(await text(s, "[data-testid=git-uninit]")), 10000, "git uninit"));
  await s.click("css selector", "[data-testid=git-init]");
  await waitFor(() => s.exists("[data-testid=git]"), 15000, "git panel");
  check("after init the new files are listed as changes", /untracked\s*Program\.cs/.test(await text(s, "[data-testid=git]")));
  await s.click("css selector", "[data-testid=git-diff-all]");
  const msgEl = await s.find("css selector", "[data-testid=git-message]");
  await req("POST", s.p(`/element/${msgEl}/value`), { text: "First working greeter" });
  await s.click("css selector", "[data-testid=git-commit]");
  check("a commit asks for confirmation first and nothing is committed yet", await s.exists("[data-testid=git-confirm]") && !(await s.exists("[data-testid=git-note]")));
  await s.click("css selector", "[data-testid=git-confirm]");
  // wait for the outcome, success or error, and report which (state-based, V2-R5.1)
  const commitOut = await waitFor(async () => (await s.exists("[data-testid=git-note]")) ? `note: ${await text(s, "[data-testid=git-note]")}` : (await s.exists("[data-testid=git] [role=alert]")) ? `error: ${await text(s, "[data-testid=git] [role=alert]")}` : false, 30000, "commit outcome").catch((e) => String(e));
  check("the confirmed commit is recorded locally", /^note: .*First working greeter/.test(commitOut), commitOut.slice(0, 160));
  check("the task folder is now a git repository", existsSync(join(workDir, "workspaces", "studio-synthetic", "s-greeter", ".git")));

  // ---- external edit is picked up when the window is focused again
  const programPath = join(workDir, "workspaces", "studio-synthetic", "s-greeter", "Program.cs");
  writeFileSync(programPath, "// edited in another editor\n");
  await s.js("window.dispatchEvent(new Event('focus'))");
  check("a file changed outside the app is reloaded when the editor has no unsaved edits", await waitFor(async () => (await s.js("return window.__journeyStudio.getText('Program.cs')")) === "// edited in another editor\n", 8000, "reload"));

  // ---- boss: independent until 3 real attempts, assisted is deliberate and free
  await backToTasks(s); await pickTask(s, "s-boss");
  await editorReady(s);
  check("a boss starts in independent mode with assistance locked", /Independent/.test(await text(s, "[data-testid=boss-mode]")) && (await s.js("return document.querySelector('[data-testid=assist-btn]').disabled")) === true);
  for (let i = 0; i < 3; i++) { await setCode(s, `Console.WriteLine(${i});\n`); await clickCheck(s); }
  check("after 3 real attempts the assisted switch unlocks", await waitFor(() => s.js("return document.querySelector('[data-testid=assist-btn]')?.disabled === false"), 8000, "assist unlocked"));
  await s.click("css selector", "[data-testid=assist-btn]");
  check("assisted mode is recorded", await waitFor(async () => /Assisted/.test(await text(s, "[data-testid=boss-mode]")), 5000, "assisted label"));
  await setCode(s, DOUBLE);
  check("assisted boss completion still awards the full 250 XP", (await clickCheck(s)) === "pass" && (await bookXp(s)) === 400, `xp=${await bookXp(s)}`);
  const states = (await inv(s, "task_states", { campaignId: "studio-synthetic" })).ok;
  check("the assistance is recorded on the task", states.find((t) => t.taskId === "s-boss")?.assisted === true && states.find((t) => t.taskId === "s-greeter")?.assisted === false);

  // ---- trusted terminal (explicit start, current task folder, real PowerShell)
  await s.minimiseAll();
  await openApp(s, "Terminal");
  check("the terminal warns that it is trusted and unsandboxed, and does not start by itself", /Trusted terminal/.test(await text(s, "[data-testid=terminal-app]")) && !(await s.exists("[data-testid=term-host]")));
  await s.click("css selector", "[data-testid=term-start-task]");
  await waitFor(() => s.exists("[data-testid=term-host]"), 10000, "terminal host");
  check("the terminal starts in the current task's folder", await waitFor(async () => /s-boss/.test(await text(s, "[data-testid=terminal-app] .term-cwd")), 15000, "terminal folder"));
  await waitFor(() => s.js("return !!window.__journeyTerm && /PS .*>/.test(window.__journeyTerm.text())"), 30000, "PowerShell prompt");
  await inv(s, "terminal_write", { data: "Write-Output ('term-' + (6*7))\r" });
  check("typed input reaches the shell and its output is drawn", await waitFor(() => s.js("return /term-42/.test(window.__journeyTerm.text())"), 20000, "terminal output"));
  await s.click("css selector", ".win[aria-label='Terminal'] .titlebar .close");
  check("closing the terminal window ends the shell", await waitFor(async () => (await inv(s, "terminal_write", { data: "x" })).err !== undefined, 8000, "shell closed"));

  // ---- self-assessed task (restore the minimised Code Studio from the taskbar first)
  await s.click("xpath", "//button[contains(@class,'task') and contains(., 'Code Studio')]");
  await waitFor(async () => s.js("return document.querySelector(\".win[aria-label='Code Studio']\")?.hidden === false"), 5000, "Code Studio restored");
  await backToTasks(s); await pickTask(s, "s-rubric");
  check("a rubric task is clearly labelled self-assessed", /self-assessed/i.test(await text(s, "[data-testid=self-assess]")));
  const recordBtn = "//button[contains(., 'Record it')]";
  check("recording is disabled until the learner confirms", (await s.js("return [...document.querySelectorAll('button')].find(b=>b.textContent.includes('Record it')).disabled")) === true);
  await s.click("css selector", "[data-testid=self-assess] input[type=checkbox]");
  await s.click("xpath", recordBtn);
  check("self-assessment earns the printed XP and is labelled", await waitFor(async () => (await bookXp(s)) === 430, 8000, "xp 430") && /self-assessed/i.test(await text(s, "[data-testid=task-status]")));
  await s.shot("studio-done.png");
  await s.end();

  // ---- persistence across a restart
  driver.kill();
  const driver2 = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
  try {
    s = await new Session().start();
    await bootToOs(s);
    check("XP and completed tasks persist after a restart", (await bookXp(s)) === 430 && (await inv(s, "task_states", { campaignId: "studio-synthetic" })).ok.filter((t) => t.status !== "in-progress").length === 5);
    await openTaskFromLibrary(s, "Basics", "s-greeter");
    await editorReady(s);
    check("the learner's code is still there after a restart", (await s.js("return window.__journeyStudio.getText('Program.cs')")).includes("edited in another editor"));
    await setCode(s, GREETER);
    check("a retake passes without awarding XP again", (await clickCheck(s)) === "pass" && (await bookXp(s)) === 430);
    check("the page notes the retake awarded nothing", /Already completed/.test(await text(s, "[data-testid=grade]")));
    check("no script errors were raised in the page", (await s.js("return window.__errs.length")) === 0, JSON.stringify(await s.js("return window.__errs")));
  } finally { driver2.kill(); }
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await new Promise((r) => setTimeout(r, 800));
  const realWorkAfter = existsSync(realWork) ? String(statSync(realWork).mtimeMs) : "absent";
  check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
  check("owner's real data folder (workspaces) is untouched by the tests", realWorkAfter === realWorkBefore);
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(workDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
