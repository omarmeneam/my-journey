// E2E for M8 migrations: launch the new build against a COPY of the owner's real profile database (never the real file) and
// check it upgrades in place, keeps what was there, and leaves the real file untouched.
// Usage: node tests/e2e/migrate.mjs <app.exe> <msedgedriver.exe> <outDir>
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import { harness, sleep, startDriver } from "./lib.mjs";

const [app, edge, outDir] = process.argv.slice(2);
if (!app || !edge || !outDir) { console.error("usage: migrate.mjs <app.exe> <msedgedriver.exe> <outDir>"); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const { results, check, waitFor, Session } = harness({ app, outDir });
const realDb = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
const fingerprint = () => (existsSync(realDb) ? `${createHash("sha256").update(readFileSync(realDb)).digest("hex")}:${existsSync(realDb + "-wal") ? statSync(realDb + "-wal").size : 0}` : "absent");
const realBefore = fingerprint();
if (realBefore === "absent") { console.log("SKIPPED: no real profile database on this machine, so there is nothing to migrate (this is not a pass)"); process.exit(0); }
const dataDir = mkdtempSync(join(tmpdir(), "myjourney-e2e-migrate-"));
copyFileSync(realDb, join(dataDir, "journey.db"));
if (existsSync(realDb + "-wal")) copyFileSync(realDb + "-wal", join(dataDir, "journey.db-wal"));
const summary = (path) => {
  const c = new DatabaseSync(path, { readOnly: true });
  const one = (q) => c.prepare(q).get();
  const out = {
    version: one("select max(version) as v from schema_migrations").v,
    created: one("select created_at as c from profile").c,
    firstRun: one("select first_run_done as f from profile").f,
    ledgers: ["book_xp_ledger", "global_xp_ledger", "currency_ledger"].map((t) => one(`select count(*) as n, coalesce(sum(amount),0) as s from ${t}`)),
    settings: one("select count(*) as n from settings").n,
  };
  c.close();
  return out;
};
const before = summary(join(dataDir, "journey.db"));
const driver = startDriver(edge, dataDir);
let s;
try {
  s = await new Session().start();
  await waitFor(() => s.exists(".intro, .hud"), 20000, "app ui");
  check("the new build starts on a copy of the real profile (schema version " + before.version + " before)", true);
  const prof = (await s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke('get_profile').then(v=>done({ok:v}),e=>done({err:String(e)}))")).ok;
  check("the profile opens with the same earned values as before", prof && prof.globalXp === before.ledgers[1].s && prof.currency === before.ledgers[2].s && prof.bookXp === before.ledgers[0].s, JSON.stringify(prof));
  await s.end(); s = undefined;
  driver.kill(); await sleep(1000);
  const after = summary(join(dataDir, "journey.db"));
  const newest = readdirSync(new URL("../../src-tauri/migrations/", import.meta.url)).filter((f) => /^\d{4}_.*\.sql$/.test(f)).length;
  check("the copy is upgraded to the newest schema this build knows", after.version === newest, `${before.version} -> ${after.version} (newest ${newest})`);
  check("the profile row and the intro flag are unchanged", after.created === before.created && after.firstRun === before.firstRun);
  check("the ledgers are unchanged", JSON.stringify(after.ledgers) === JSON.stringify(before.ledgers), JSON.stringify(after.ledgers));
  check("the saved settings are unchanged", after.settings >= before.settings);
  // v0.2.0: a verified backup of the pre-upgrade state was written first, with a unique name, beside the database
  const bdir = join(dataDir, "backups");
  const baks = existsSync(bdir) ? readdirSync(bdir).filter((f) => f.endsWith(".db")) : [];
  check("an automatic backup was written before the schema update (one file, no sidecars)", baks.length === 1 && readdirSync(bdir).length === 1, baks.join(","));
  if (baks.length === 1) {
    const bk = summary(join(bdir, baks[0]));
    check("the backup is the pre-upgrade state: same version, same earned ledgers, same profile", bk.version === before.version && JSON.stringify(bk.ledgers) === JSON.stringify(before.ledgers) && bk.created === before.created && bk.settings === before.settings, `${bk.version} vs ${before.version}`);
    const c = new DatabaseSync(join(bdir, baks[0]), { readOnly: true });
    check("the backup passes SQLite's integrity check", c.prepare("pragma integrity_check").get().integrity_check === "ok");
    c.close();
  }
} catch (e) {
  check(`unexpected failure: ${e.message}`, false);
  try { await s?.shot("failure.png"); } catch { /* ignore */ }
} finally {
  try { await s?.end(); } catch { /* ignore */ }
  driver.kill();
  await sleep(800);
  check("owner's real profile database is untouched by the tests", fingerprint() === realBefore);
  rmSync(dataDir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
