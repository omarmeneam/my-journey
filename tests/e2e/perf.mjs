// M8 performance measurement of the RELEASE build (not the debug build) in a throwaway sandbox profile: start-up time,
// memory in the room, with Journey OS and many apps open, after opening and closing apps many times (leak check), during a
// running study timer, and CPU use in the room versus with the OS open (the room's render loop is paused then).
// It records numbers; the limits below are sanity bounds, not promises. Application-scoped WebDriver only.
// Usage: node tests/e2e/perf.mjs <release my-journey.exe> <msedgedriver.exe> <outDir>
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [exe, edge, outDir] = process.argv.slice(2);
if (!exe || !edge || !outDir) { console.error("usage: perf.mjs <exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-perf-"));
const { results, check, waitFor, Session } = harness({ app: exe, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
// PERF_PROTOTYPE=1 measures the v0.2 prototype (studio room, new shell, music and rain ambience) instead of the v0.1 room
const PROTO = process.env.PERF_PROTOTYPE === "1";
const bookPath = join(sandbox, "proto-book.pdf");
if (PROTO) (await import("./make-pdf.mjs")).makePdf(bookPath, { pages: 40 });
const driver = startDriver(edge, sandbox, { MYJOURNEY_SANDBOX_DIR: sandbox, ...(PROTO ? { MYJOURNEY_PROTOTYPE: "1", MYJOURNEY_PROTOTYPE_BOOK: bookPath } : {}) });
const ps = (script, env = {}) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, ...env } }).stdout.trim();
const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const appPid = () => Number(ps("(Get-Process my-journey -ErrorAction SilentlyContinue | Select-Object -First 1).Id"));
// working set and private bytes of the app and every process it started (the WebView2 processes are its children)
const tree = (pid) => JSON.parse(ps(`
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId;
$ids = @([int]$env:APP_PID); $grow = $true;
while ($grow) { $grow = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and -not ($ids -contains $p.ProcessId)) { $ids += $p.ProcessId; $grow = $true } } }
$procs = Get-Process -Id $ids -ErrorAction SilentlyContinue;
[pscustomobject]@{ n = @($procs).Count; workingSetMB = [math]::Round((($procs | Measure-Object WorkingSet64 -Sum).Sum)/1MB,1); privateMB = [math]::Round((($procs | Measure-Object PrivateMemorySize64 -Sum).Sum)/1MB,1); cpuSeconds = [math]::Round((($procs | Measure-Object CPU -Sum).Sum),2) } | ConvertTo-Json -Compress`, { APP_PID: String(pid) }));
// GPU engine utilisation and GPU memory of the app's process tree (Windows performance counters; 5 one-second samples)
const gpu = (pid) => JSON.parse(ps(`
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId;
$ids = @([int]$env:APP_PID); $grow = $true;
while ($grow) { $grow = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and -not ($ids -contains $p.ProcessId)) { $ids += $p.ProcessId; $grow = $true } } }
$mine = { param($path) if ($path -match 'pid_(\\d+)') { $ids -contains [int]$Matches[1] } else { $false } };
$u = (Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval 1 -MaxSamples 5).CounterSamples | Where-Object { & $mine $_.Path };
$util = [math]::Round((($u | Measure-Object CookedValue -Sum).Sum) / 5, 1);
$d = (Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage').CounterSamples | Where-Object { & $mine $_.Path };
$sh = (Get-Counter '\\GPU Process Memory(*)\\Shared Usage').CounterSamples | Where-Object { & $mine $_.Path };
[pscustomobject]@{ utilPct = $util; dedicatedMB = [math]::Round((($d | Measure-Object CookedValue -Sum).Sum)/1MB,1); sharedMB = [math]::Round((($sh | Measure-Object CookedValue -Sum).Sum)/1MB,1) } | ConvertTo-Json -Compress`, { APP_PID: String(pid) }));
const cpuPercent = async (pid, ms) => { const a = tree(pid).cpuSeconds; await sleep(ms); const b = tree(pid).cpuSeconds; return Math.round(((b - a) / (ms / 1000)) * 1000) / 10; };
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 10000, "OS boot finished");
const open = async (s, title) => { await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0])?.click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 8000, title); };
const close = (s, title) => s.js("document.querySelector(`.win[aria-label=\"${arguments[0]}\"] .titlebar .close`)?.click()", title);
const APPS = ["Continue", "Library", "Roadmap", "Code Studio", "Terminal", "Quest Log", "Skill Tree", "Achievements", "Mentor", "Calendar", "Notes", "Study Timer", "Shop", "My Story", "Reports", "Campaign Editor", "Profile", "Settings"];
const m = {};

let s;
try {
  m.exeMB = Math.round((statSync(exe).size / 1048576) * 10) / 10;
  const t0 = Date.now();
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 30000, "first screen");
  m.startupMs = Date.now() - t0;
  if (await s.exists(".intro")) { await s.clickText("button", "Skip"); await waitFor(() => s.exists(".hud"), 8000, "room"); }
  check("the release build has no test handles on the window", await s.js("return typeof window.__journey === 'undefined' && typeof window.__journeyStudio === 'undefined' && typeof window.__journeyTerm === 'undefined'"));
  await inv(s, "import_campaign", { json: fixture });
  await sleep(4000);
  // PERF_STAGE=1|2|3 (prototype only): measure with that workstation stage shown, through the sandbox preview buttons (the release build has no test handles)
  if (PROTO && process.env.PERF_STAGE) { await s.clickText("button", { 1: "Early", 2: "Established", 3: "Advanced" }[process.env.PERF_STAGE]); await sleep(2500); }
  const pid = appPid();
  m.processes = tree(pid).n;
  m.roomIdle = tree(pid);
  m.roomCpuPct = await cpuPercent(pid, 8000);
  m.roomGpu = gpu(pid);
  check("the release build shows its first screen quickly", m.startupMs < 15000, `${m.startupMs} ms (includes the WebDriver session and the webview start)`);
  check("room memory is recorded and plausible", m.roomIdle.workingSetMB > 20 && m.roomIdle.workingSetMB < 900, `${m.roomIdle.workingSetMB} MB working set, ${m.roomIdle.privateMB} MB private, ${m.processes} processes`);

  // into the OS the usual way (keyboard), then with every app open
  let tip = "";
  for (let i = 0; i < 9 && tip !== "PC"; i++) { await s.hold("q", 60); await sleep(150); tip = (await s.js("return document.querySelector('.tip b')?.textContent || ''")).trim(); }
  await s.hold("e", 60);
  await waitFor(() => s.exists(".os"), 30000, "Journey OS");
  await bootDone(s);
  await sleep(3000);
  m.osCpuPct = await cpuPercent(pid, 8000);
  m.osGpu = gpu(pid);
  m.osIdle = tree(pid);
  check("with Journey OS open the room's render loop is paused (CPU is lower than in the room)", m.osCpuPct <= m.roomCpuPct + 1, `room ${m.roomCpuPct}% vs OS ${m.osCpuPct}% of one core`);
  for (const t of APPS) await open(s, t);
  await sleep(2000);
  m.allAppsOpen = tree(pid);
  for (const t of APPS) await close(s, t);
  await sleep(2000);
  m.afterClose = tree(pid);

  // leak check: open and close a handful of heavy apps many times
  const heavy = ["Code Studio", "Terminal", "Library", "Reports", "Notes", "Campaign Editor"];
  for (let round = 0; round < 8; round++) { for (const t of heavy) { await open(s, t); await close(s, t); } }
  await sleep(3000);
  m.afterChurn = tree(pid);
  check("opening and closing six apps eight times does not grow memory without bound", m.afterChurn.privateMB < m.afterClose.privateMB + 250, `${m.afterClose.privateMB} MB -> ${m.afterChurn.privateMB} MB private`);

  // a study session: the timer running with Code Studio open
  await open(s, "Study Timer");
  const started = await s.js("const b=[...document.querySelectorAll('.win button')].find((x) => /^Start/.test(x.textContent.trim())); if (b) { b.click(); return true } return false");
  await open(s, "Code Studio");
  await sleep(20000);
  m.studySession = tree(pid);
  m.studyTimerStarted = started;
  const status = await inv(s, "study_timer_status");
  check("a study timer was really running during the measurement", !!status.ok, JSON.stringify(status.ok ?? status.err).slice(0, 80));
  await s.shot("perf-session.png");
  writeFileSync(join(outDir, "perf.json"), JSON.stringify(m, null, 1));
  console.log("\nMeasurements:\n" + JSON.stringify(m, null, 1));
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await sleep(1000);
  check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
  rmSync(sandbox, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
