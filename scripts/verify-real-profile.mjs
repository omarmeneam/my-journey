// Read-only check that the owner's real profile is still at its intended initial state (nothing earned, intro not yet seen).
// Never writes. Usage: node scripts/verify-real-profile.mjs [--allow-intro-seen]
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

const db = join(process.env.APPDATA ?? "", "app.myjourney.desktop", "journey.db");
if (!existsSync(db)) { console.log("real profile: no database yet (a fresh profile will be created on first launch)"); process.exit(0); }
const conn = new DatabaseSync(db, { readOnly: true });
const one = (sql) => conn.prepare(sql).get();
const profile = one("select first_run_done as seen from profile where id = 1");
const counts = Object.fromEntries(["book_xp_ledger", "global_xp_ledger", "currency_ledger"].map((t) => [t, one(`select count(*) as n from ${t}`).n]));
const settings = one("select count(*) as n from settings").n;
const allowSeen = process.argv.includes("--allow-intro-seen");
const problems = [];
if (profile.seen && !allowSeen) problems.push("intro already marked as seen");
for (const [t, n] of Object.entries(counts)) if (n) problems.push(`${t} has ${n} entries`);
console.log(`real profile: intro seen=${!!profile.seen}, ledgers=${JSON.stringify(counts)}, saved settings=${settings}`);
console.log(problems.length ? `NOT INITIAL: ${problems.join("; ")}` : "OK: real profile is at its intended initial state");
process.exit(problems.length ? 1 : 0);
