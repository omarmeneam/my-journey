// E2E for M7 slice 6: the Homelab. It opens only with the "Five down" achievement, has its own layout and objects,
// derives its upgrades from skill evidence and never awards anything. Throwaway profile, app-scoped WebDriver.
// Usage: node tests/e2e/homelab.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver, useLegacyRoom } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: homelab.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-lab-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-lwork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
// five verified knowledge tasks, cloned from the shared synthetic fixture
const base = JSON.parse(readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8"));
const proto = base.tasks.find((t) => t.id === "p-q1");
base.id = "lab-synthetic";
base.title = "Lab Synthetic (test fixture)";
base.tasks = [1, 2, 3, 4, 5].map((n) => ({ ...JSON.parse(JSON.stringify(proto)), id: `l-q${n}`, title: `Lab quiz ${n}`, chapterId: n <= 3 ? "ch-1" : "ch-2", printedPage: n <= 3 ? 2 + n : 10 + n, bookXp: 20 }));
const fixture = JSON.stringify(base);
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir });
const CID = "lab-synthetic";

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const toast = (s) => s.js("return document.querySelector('.toast')?.textContent || ''");
const st = (s) => s.js("return window.__journey.state()");
const complete = (s, n) => inv(s, "knowledge_check", { campaignId: CID, taskId: `l-q${n}`, answers: { q1: false, q2: ".net" } });
const bootDone = (s) => waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "OS boot finished");
const refreshViaOs = async (s) => { await s.js("window.__journey.goTo('pc')"); await waitFor(() => s.exists(".os"), 20000, "OS"); await bootDone(s); await s.clickText("button", "Room"); await waitFor(() => s.exists(".hud"), 8000, "room"); };

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await useLegacyRoom(s);   // the Homelab exists only in the v0.1 room until it is rebuilt for the studio
  const imp = await inv(s, "import_campaign", { json: fixture });
  check("imports the synthetic campaign", !!imp.ok, imp.err);
  const study = await st(s);
  check("the room starts in the study with its own furniture", study.location === "study" && study.objects.includes("bookshelf") && !study.objects.includes("rack"), study.objects.join(","));

  // locked at the start
  await refreshViaOs(s);
  await s.js("window.__journey.goTo('door')");
  await waitFor(async () => /locked/i.test(await toast(s)), 10000, "locked toast");
  check("the door is locked and names the achievement that opens it", /Five down/.test(await toast(s)), (await toast(s)).slice(0, 120));
  check("the avatar stays in the study", (await st(s)).location === "study");

  // four tasks are not enough
  for (const n of [1, 2, 3, 4]) await complete(s, n);
  await refreshViaOs(s);
  await sleep(4500); // let the first toast fade
  await s.js("window.__journey.goTo('door')");
  await waitFor(async () => /locked/i.test(await toast(s)), 10000, "still locked");
  check("four completed tasks do not open it", (await st(s)).location === "study");
  const xp4 = (await inv(s, "progress_overview")).ok.global.xp;

  // the fifth opens it
  await complete(s, 5);
  const ov = (await inv(s, "progress_overview")).ok;
  check("the fifth task unlocks the Five down achievement", ov.achievements.find((a) => a.id === "five-down")?.unlocked === true);
  await refreshViaOs(s);
  const plainShell = (await st(s)).tex.shell;
  await s.js("window.__journey.goTo('door')");
  await waitFor(async () => (await st(s)).location === "homelab", 12000, "travel to the Homelab");
  await waitFor(async () => { const a = await st(s); return !a.busy; }, 6000, "fade finished");
  const lab = await st(s);
  check("walking through the door takes the avatar to the Homelab", lab.location === "homelab");
  check("the Homelab is built from its own objects: racks, bench, locker and a desk; no bookshelf, no owl perch", ["rack", "bench", "locker", "desk"].every((k) => lab.objects.includes(k)) && !lab.objects.includes("bookshelf") && !lab.objects.includes("perch"), lab.objects.join(","));
  check("its floor and walls are a different texture from the study's", lab.tex.shell !== plainShell, `${plainShell} -> ${lab.tex.shell}`);
  check("the avatar arrives at the door", Math.abs(lab.px - 1.5) < 0.2 && Math.abs(lab.py - 8.5) < 0.2, `${lab.px},${lab.py}`);
  const skills = ov.skills.map((k) => k.level);
  check("the software upgrade follows the skill evidence (a tower appears once a skill is started)", skills.some((l) => l !== "none") && lab.objects.includes("lab_tower"), `${skills.join(",")} / ${lab.objects.join(",")}`);
  await s.shot("homelab.png");

  // locked parts say why, honestly
  for (const [id, re] of [["rack", /empty.*no networking campaign/i], ["locker", /locked.*no security campaign/i], ["bench", /clear.*none is installed/i]]) {
    await sleep(4500);
    await s.js(`window.__journey.goTo('${id}')`);
    await waitFor(async () => re.test(await toast(s)), 10000, `${id} toast`);
    check(`the ${id} explains honestly why it is not populated`, re.test(await toast(s)), (await toast(s)).slice(0, 100));
  }
  // the PC works here too
  await refreshViaOs(s);
  check("the PC in the Homelab opens Journey OS and comes back to the Homelab", (await st(s)).location === "homelab");

  // back
  await s.js("window.__journey.goTo('door')");
  await waitFor(async () => { const a = await st(s); return a.location === "study" && !a.busy; }, 12000, "travel back");
  const back = await st(s);
  check("the door takes the avatar back to the study, which is as it was", back.location === "study" && back.tex.shell === plainShell && back.objects.includes("bookshelf") && !back.objects.includes("rack"));
  const after = (await inv(s, "progress_overview")).ok;
  check("travelling and visiting changed no XP, coins or achievements", after.global.xp === xp4 + 20 && after.currency === ov.currency, `${xp4} + 20 -> ${after.global.xp}`);

  // the room keeps working after a restart: it opens in the study
  await s.end();
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui after restart");
  check("after a restart the room opens in the study and the Homelab is still open", (await st(s)).location === "study");
  await refreshViaOs(s);
  await s.js("window.__journey.goTo('door')");
  await waitFor(async () => (await st(s)).location === "homelab", 12000, "travel after restart");
  check("the Homelab is still unlocked after a restart", true);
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
