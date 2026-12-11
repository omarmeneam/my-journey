// E2E for M7 slice 5: cosmetic shop. Coins come from real task XP; items change only the look; nothing awards XP.
// Application-scoped WebDriver only, throwaway profile.
// Usage: node tests/e2e/shop.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness, sleep, startDriver, useLegacyRoom } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: shop.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-shop-"));
const workDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-swork-"));
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
const fixture = readFileSync(new URL("./fixtures/progress-campaign.json", import.meta.url), "utf8");
const driver = startDriver(edge, dataDir, { MYJOURNEY_WORK_DIR: workDir, MYJOURNEY_SHOP_OPEN: "1" });   // purchases are paused in normal runs; this suite opens them in its test build (shopgate.mjs covers the paused shop)
const CID = "progress-synthetic";

const inv = (s, cmd, args = {}) => s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done({ok:v}),e=>done({err:String(e)}))", cmd, args);
const text = (s, css) => s.js("return document.querySelector(arguments[0])?.textContent || ''", css);
const click = (s, css) => s.js("document.querySelector(arguments[0]).click()", css);
const openApp = async (s, title) => { await s.js("[...document.querySelectorAll('button')].find((x) => x.title === 'Open ' + arguments[0] || x.textContent.trim() === arguments[0]).click()", title); await waitFor(() => s.exists(`.win[aria-label="${title}"]`), 5000, `${title} window`); };
const look = (s) => s.js("return window.__journey.state().look");
const tex = (s) => s.js("return window.__journey.state().tex");

let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui");
  if (await s.exists(".intro")) await s.clickText("button", "Skip");
  await useLegacyRoom(s);   // the look checks cover the v0.1 room, which is the only room that draws purchases
  await s.js("window.__journey.goTo('pc')");
  await waitFor(() => s.exists(".os"), 20000, "OS");
  await waitFor(async () => !(await s.exists(".os-boot")) || (await s.js("return getComputedStyle(document.querySelector('.os-boot')).visibility")) === "hidden", 8000, "boot");
  check("imports the synthetic campaign", !!(await inv(s, "import_campaign", { json: fixture })).ok);

  // no coins yet: nothing can be bought
  const empty = (await inv(s, "shop_state")).ok;
  check("a new profile has no coins", empty.balance === 0, JSON.stringify(empty.balance));
  const poor = await inv(s, "shop_buy", { itemId: "bracelet" });
  check("buying without coins is refused", !!poor.err && /coins/.test(poor.err), poor.err);

  // earn coins the real way (250 + 20 book XP => 1 coin per 5 XP)
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q1", answers: { q1: false, q2: ".net" } });
  await inv(s, "knowledge_check", { campaignId: CID, taskId: "p-q2", answers: { q1: false, q2: "dotnet" } });
  const earned = (await inv(s, "shop_state")).ok.balance;
  const xp0 = (await inv(s, "progress_overview")).ok.global.xp;
  check("coins come from completed tasks", earned >= 50, `balance ${earned}`);

  // UI
  await openApp(s, "Shop");
  await waitFor(() => s.exists("[data-testid=shop]"), 5000, "shop app");
  await waitFor(async () => Number(await text(s, "[data-testid=shop-balance]")) === earned, 5000, "balance shown");
  check("the shop shows the real balance", true);
  check("the shop says it is cosmetic only", /no effect on XP/i.test(await text(s, "[data-testid=shop]")));
  const plain = await tex(s);
  check("the starting look is plain", !(await look(s))?.accent && plain.shell !== "none" && plain.avatar !== "none", JSON.stringify(plain));

  await click(s, "[data-testid=buy-neon-amber]");
  await waitFor(() => s.exists("[data-testid=wear-neon-amber]"), 5000, "bought");
  check("buying spends the price once", Number(await text(s, "[data-testid=shop-balance]")) === earned - 30, await text(s, "[data-testid=shop-balance]"));
  check("a bought item is not yet worn (room texture unchanged)", (await look(s))?.accent == null && (await tex(s)).shell === plain.shell);
  await click(s, "[data-testid=wear-neon-amber]");
  await waitFor(async () => (await look(s))?.accent === "neon-amber", 6000, "worn in the room");
  const amber = await tex(s);
  check("wearing it rebuilds the room texture with different pixels", amber.shell !== plain.shell && amber.avatar === plain.avatar, `${plain.shell} -> ${amber.shell}`);
  check("it shows as worn", await s.exists("[data-testid=remove-neon-amber]"));

  // overdraw and duplicate
  const dup = await inv(s, "shop_buy", { itemId: "neon-amber" });
  check("buying the same item twice is refused", !!dup.err, dup.err);
  const after = (await inv(s, "shop_state")).ok.balance;
  const over = await inv(s, "shop_buy", { itemId: "desk-console" });
  check("an item that costs more than the balance is refused and spends nothing", after < 40 ? !!over.err && (await inv(s, "shop_state")).ok.balance === after : true, over.err ?? `balance ${after}`);
  check("an unknown item is refused", !!(await inv(s, "shop_buy", { itemId: "nope" })).err);
  check("an unowned item cannot be worn", !!(await inv(s, "shop_equip", { slot: "rug", itemId: "rug-teal" })).err);
  check("an item cannot go in the wrong slot", !!(await inv(s, "shop_equip", { slot: "rug", itemId: "neon-amber" })).err);

  // wearable on the avatar
  await click(s, "[data-testid=buy-bracelet]");
  await waitFor(() => s.exists("[data-testid=wear-bracelet]"), 5000, "bracelet bought");
  await click(s, "[data-testid=wear-bracelet]");
  await waitFor(async () => (await look(s))?.wrist === "bracelet", 6000, "bracelet worn");
  const braceleted = await tex(s);
  check("a worn bracelet rebuilds the avatar frames with different pixels (room unchanged)", braceleted.avatar !== plain.avatar && braceleted.shell === amber.shell, `${plain.avatar} -> ${braceleted.avatar}`);
  await s.shot("shop-worn.png");

  // taking off and persistence
  await click(s, "[data-testid=remove-neon-amber]");
  await waitFor(async () => (await look(s))?.accent == null, 6000, "taken off");
  check("taking an item off restores the starter room pixels and keeps ownership", (await tex(s)).shell === plain.shell && (await inv(s, "shop_state")).ok.items.find((i) => i.id === "neon-amber").owned);
  await click(s, "[data-testid=wear-neon-amber]");
  await waitFor(async () => (await look(s))?.accent === "neon-amber", 6000, "re-worn");

  const ov = (await inv(s, "progress_overview")).ok;
  check("nothing in the shop changed XP", ov.global.xp === xp0, `${xp0} -> ${ov.global.xp}`);
  check("the overview's currency is the spendable balance", ov.currency === (await inv(s, "shop_state")).ok.balance);

  // restart: purchases and worn items persist
  await s.end();
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 15000, "app ui after restart");
  await waitFor(async () => (await look(s))?.accent === "neon-amber" && (await look(s))?.wrist === "bracelet", 8000, "look restored");
  const again = await tex(s);
  check("purchases and worn items survive a restart (and are rebuilt, not just remembered)", again.shell === amber.shell && again.avatar === braceleted.avatar);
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
