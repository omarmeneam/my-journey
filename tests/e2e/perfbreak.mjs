// V2-R5 performance breakdown: what the idle room and the idle Journey OS spend their CPU on, measured by switching one
// thing off at a time (the room's render loop, audio rendering), plus the decoded texture size the room loads.
// Needs test hooks, so run it on a VITE_TEST=1 build: a VITE_TEST release build for numbers comparable with perf.mjs.
// It records measurements; it has no pass/fail limits of its own. Application-scoped WebDriver only, throwaway profile.
// Usage: node tests/e2e/perfbreak.mjs <my-journey.exe built with VITE_TEST=1> <msedgedriver.exe> <outDir>
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";
import { makePdf } from "./make-pdf.mjs";

const [exe, edge, outDir] = process.argv.slice(2);
if (!exe || !edge || !outDir) { console.error("usage: perfbreak.mjs <exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const sandbox = mkdtempSync(join(tmpdir(), "myjourney-perfbreak-"));
const { results, check, waitFor, Session } = harness({ app: exe, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const book = join(sandbox, "proto-book.pdf");
makePdf(book, { pages: 40 });
const driver = startDriver(edge, sandbox, { MYJOURNEY_SANDBOX_DIR: sandbox, MYJOURNEY_PROTOTYPE: "1", MYJOURNEY_PROTOTYPE_BOOK: book });
const ps = (script, env = {}) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, ...env } }).stdout.trim();
const appPid = () => Number(ps("(Get-Process my-journey -ErrorAction SilentlyContinue | Select-Object -First 1).Id"));
const TREE = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId;
$ids = @([int]$env:APP_PID); $grow = $true;
while ($grow) { $grow = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and -not ($ids -contains $p.ProcessId)) { $ids += $p.ProcessId; $grow = $true } } }`;
const tree = (pid) => JSON.parse(ps(`${TREE}
$procs = Get-Process -Id $ids -ErrorAction SilentlyContinue;
[pscustomobject]@{ workingSetMB = [math]::Round((($procs | Measure-Object WorkingSet64 -Sum).Sum)/1MB,1); privateMB = [math]::Round((($procs | Measure-Object PrivateMemorySize64 -Sum).Sum)/1MB,1); cpuSeconds = [math]::Round((($procs | Measure-Object CPU -Sum).Sum),2) } | ConvertTo-Json -Compress`, { APP_PID: String(pid) }));
const gpuMem = (pid) => JSON.parse(ps(`${TREE}
$mine = { param($path) if ($path -match 'pid_(\d+)') { $ids -contains [int]$Matches[1] } else { $false } };
$d = (Get-Counter '\GPU Process Memory(*)\Dedicated Usage').CounterSamples | Where-Object { & $mine $_.Path };
[pscustomobject]@{ dedicatedMB = [math]::Round((($d | Measure-Object CookedValue -Sum).Sum)/1MB,1) } | ConvertTo-Json -Compress`, { APP_PID: String(pid) }));
// three 8 s windows each; the median is reported so one scheduling hiccup does not decide the figure
const cpu = async (pid) => { const v = []; for (let i = 0; i < 3; i++) { const a = tree(pid).cpuSeconds; await sleep(8000); const b = tree(pid).cpuSeconds; v.push(Math.round(((b - a) / 8) * 1000) / 10); } v.sort((x, y) => x - y); return { median: v[1], samples: v }; };
const m = {};

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 30000, "first screen");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await waitFor(async () => (await s.js("return window.__journey.state()"))?.studio === true, 30000, "studio scene");
  await waitFor(async () => (await s.js("return window.__journeyAudio.mixer()")).ambience !== null, 15000, "audio playing").catch(() => null);
  await sleep(4000);
  const pid = appPid();
  m.textures = await s.js("return window.__journey.textureBytes()");
  m.textures.MB = Math.round((m.textures.bytes / 1048576) * 10) / 10;
  m.roomGpu = gpuMem(pid);
  m.roomMem = tree(pid);
  m.roomFps = (await s.js("const q = window.__journey.state(); return [q.fpsMode, q.fpsLimit]"));
  m.room_idle_audio = await cpu(pid);
  await s.js("window.__journeyAudio.suspend(true)");
  m.room_idle_noaudio = await cpu(pid);
  await s.js("window.__journey.loop(false)");
  m.room_loopoff_noaudio = await cpu(pid);
  await s.js("window.__journey.loop(true)");
  await s.js("window.__journeyAudio.suspend(false)");
  // the cost of the full frame rate: keep walking between two cells
  const walking = (async () => { const t0 = Date.now(); let k = 0; while (Date.now() - t0 < 25000) { await s.js("window.__journey.walkTo(arguments[0], arguments[1])", k % 2 ? 2 : 5, 4); k++; await sleep(1500); } })();
  await sleep(1500);
  m.room_walking_audio = await cpu(pid);
  await walking;

  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 30000, "Journey OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 10000, "boot");
  await sleep(3000);
  m.os_loopRunning = await s.js("return window.__journey.state().loopRunning");
  m.os_idle_audio = await cpu(pid);
  await s.js("window.__journeyAudio.suspend(true)");
  m.os_idle_noaudio = await cpu(pid);
  await s.js("window.__journeyAudio.suspend(false)");
  m.osMem = tree(pid);
  m.osGpu = gpuMem(pid);
  check("measurements were taken", typeof m.os_idle_audio.median === "number");
  check("the room's render loop is asleep while Journey OS is open", m.os_loopRunning === false, String(m.os_loopRunning));
  writeFileSync(join(outDir, "perfbreak.json"), JSON.stringify(m, null, 1));
  console.log("\nBreakdown:\n" + JSON.stringify(m, null, 1));
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await sleep(800);
  check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
  rmSync(sandbox, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
