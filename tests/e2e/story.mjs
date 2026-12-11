// E2E for the M6 "My Story" wall: cards, LinkedIn-style export import with preview, zero rewards.
// Application-scoped WebDriver only, throwaway profile. The export is a synthetic zip written here; no real data is used.
// Usage: node tests/e2e/story.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: story.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-story-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-stwork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();

// A stored (uncompressed) zip: enough to exercise the reader without a zip library.
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), d = Buffer.from(text), c = crc32(d);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(c, 14); lh.writeUInt32LE(d.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(c, 16); ch.writeUInt32LE(d.length, 20); ch.writeUInt32LE(d.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    parts.push(lh, n, d); central.push(ch, n); offset += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const zipPath = join(workDir, "export.zip");
writeFileSync(zipPath, zip([
  ["Positions.csv", "Company Name,Title,Description,Location,Started On,Finished On\nAcme Ltd,Support engineer,\"Fixed things,\nand more\",Remote,Jan 2021,\n"],
  ["Education.csv", "School Name,Start Date,End Date,Notes,Degree Name,Activities\nSome University,2014,2018,,BSc Something,\n"],
  ["Certifications.csv", "Name,Url,Authority,Started On,Finished On,License Number\nSample Cert,https://example.org/cert,Sample Body,2022,,\n"],
  ["Skills.csv", "Name\nC#\nSQL\n"],
  ["Messages.csv", "FROM,TO,CONTENT\nPRIVATE-SENDER,PRIVATE-TO,PRIVATE-MESSAGE-TEXT\n"],
]));
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir, MYJOURNEY_TEST_STORY_ZIP: zipPath });

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const setVal = (s, css, v) => s.js("const i=document.querySelector(arguments[0]); const p=i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:i.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p,'value').set.call(i, arguments[1]); i.dispatchEvent(new Event(i.tagName==='SELECT'?'change':'input',{bubbles:true}))", css, v);
const click = (s, css) => s.js("document.querySelector(arguments[0]).click()", css);
const openApp = async (s, title) => { await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0]).click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
  const before = (await inv(s, "progress_overview")).ok;

  await openApp(s, "My Story");
  await waitFor(() => s.exists("[data-testid=story-add]"), 5000, "story app");
  check("the wall says it gives no rewards and never contacts LinkedIn", /Nothing here gives XP/.test(await text(s, "[data-testid=story-note]")) && /never contacts LinkedIn/.test(await text(s, "[data-testid=story-note]")));

  // ---- typed cards
  await click(s, "[data-testid=story-add]");
  await setVal(s, "[data-testid=story-title]", "My first job <b>bold</b>");
  await setVal(s, "[data-testid=story-body]", "Did <script>alert(1)</script> things");
  await click(s, "[data-testid=story-save]");
  await waitFor(() => s.exists("[data-testid=story-work]"), 5000, "card shown");
  check("a typed card is shown as plain text (no markup is interpreted)", /<b>bold<\/b>/.test(await text(s, "[data-testid=story-work]")) && !(await s.exists("[data-testid=story-work] b b")) && !(await s.exists("[data-testid=story-work] script")));
  check("it is labelled as typed by you", /typed by you/.test(await text(s, "[data-testid=story-work]")));
  const bad = await inv(s, "story_card_save", { id: null, card: { kind: "project", title: "x", org: "", starts: "", ends: "", body: "", url: "javascript:alert(1)" } });
  check("a link that is not https is refused", !!bad.err, bad.err ?? "");
  check("an unknown kind is refused", !!(await inv(s, "story_card_save", { id: null, card: { kind: "hobby", title: "x", org: "", starts: "", ends: "", body: "", url: "" } })).err);

  // ---- import with a preview
  const direct = await inv(s, "debug_story_preview", { path: zipPath });
  check("the export is read: cards from four tables and the unrelated file is not opened", direct.ok?.cards.length === 5 && direct.ok.unopened === 1 && !JSON.stringify(direct.ok).includes("PRIVATE"), JSON.stringify(direct.err ?? { n: direct.ok?.cards.length, u: direct.ok?.unopened }));
  await click(s, "[data-testid=story-import]");
  await waitFor(() => s.exists("[data-testid=story-preview]"), 8000, "preview");
  check("a preview lists what was found before anything is saved", /Support engineer/.test(await text(s, "[data-testid=story-preview]")) && (await inv(s, "story_cards")).ok.length === 1);
  check("the preview says what was not opened and what was missing", /1 other file .* was not opened/.test(await text(s, "[data-testid=story-preview]")) && /Not found: .*Projects/.test(await text(s, "[data-testid=story-preview]")), (await text(s, "[data-testid=story-preview]")).slice(0, 200));
  await s.js("[...document.querySelectorAll('[data-testid=story-preview] input[type=checkbox]')].find((c) => c.closest('li').textContent.includes('SQL')).click()");
  await click(s, "[data-testid=story-commit]");
  await waitFor(() => s.exists("[data-testid=story-msg]"), 5000, "commit message");
  const cards = (await inv(s, "story_cards")).ok;
  check("only the ticked cards were added (4 of 5) and they are labelled as imported", cards.length === 5 && !cards.some((c) => c.title === "SQL") && cards.filter((c) => c.source === "linkedin-export").length === 4, cards.map((c) => c.title).join());
  check("the wall groups cards by kind", (await s.exists("[data-testid=story-education]")) && (await s.exists("[data-testid=story-certificate]")) && (await s.exists("[data-testid=story-skill]")));
  await s.shot("story.png");
  await click(s, "[data-testid=story-import]");
  await waitFor(() => s.exists("[data-testid=story-preview]"), 8000, "second preview");
  await click(s, "[data-testid=story-commit]");
  await waitFor(async () => /already on the wall/.test(await text(s, "[data-testid=story-msg]")), 5000, "dedupe message");
  check("importing the same export again adds only the one card left out before; the other four are skipped", (await inv(s, "story_cards")).ok.length === 6 && /Added 1 card; 4 already on the wall/.test(await text(s, "[data-testid=story-msg]")), await text(s, "[data-testid=story-msg]"));

  // ---- edit and delete
  await s.js("[...document.querySelectorAll('[data-testid=story-work] button')].find((b) => b.textContent === 'Edit').click()");
  await waitFor(() => s.exists("[data-testid=story-form]"), 5000, "edit form");
  await setVal(s, "[data-testid=story-title]", "Renamed");
  await click(s, "[data-testid=story-save]");
  await waitFor(async () => (await inv(s, "story_cards")).ok.some((c) => c.title === "Renamed"), 5000, "renamed");
  check("a card can be edited", true);
  await s.js("[...document.querySelectorAll('[data-testid=story-work] button')].find((b) => b.textContent === 'Delete').click()");
  await waitFor(async () => !(await inv(s, "story_cards")).ok.some((c) => c.title === "Renamed"), 5000, "deleted");
  check("a card can be deleted", true);

  // ---- no rewards
  const after = (await inv(s, "progress_overview")).ok;
  check("nothing on the wall changed XP, coins, rank, skills, achievements or the shelf", JSON.stringify([after.global, after.currency, after.skills, after.achievements.map((a) => a.unlocked), after.shelf]) === JSON.stringify([before.global, before.currency, before.skills, before.achievements.map((a) => a.unlocked), before.shelf]));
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
