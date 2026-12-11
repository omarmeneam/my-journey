// npm run e2e: builds a test-flavoured debug exe (embedded frontend + debug handle) and runs the WebDriver smoke test.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(".");
const exe = join(root, "src-tauri", "target", "debug", "my-journey.exe");
const dataRoot = process.env.MYJOURNEY_DATA_ROOT ?? join(root, "..", "My Journey Data");
const edge = process.env.MSEDGEDRIVER ?? join(dataRoot, "_downloads", "edgedriver", "msedgedriver.exe");
const out = process.env.E2E_OUT ?? join(root, "test-results", "e2e");
const env = { ...process.env, VITE_TEST: "1", PATH: `${join(homedir(), ".cargo", "bin")};${process.env.PATH}` };
if (!existsSync(edge)) { console.error(`msedgedriver not found at ${edge} (set MSEDGEDRIVER)`); process.exit(2); }
let r = spawnSync("npm", ["run", "tauri", "--", "build", "--debug", "--no-bundle"], { env, stdio: "inherit", shell: true });
if (r.status !== 0) process.exit(r.status ?? 1);
let failed = 0;
for (const suite of ["smoke", "reader", "studio", "progress", "loop", "study", "browser", "roadmap", "story", "shop", "homelab", "rewards", "migrate", "a11y", "offline", "room", "identity", "realflow", "prototype", "gallery"]) {
  console.log(`
=== e2e: ${suite} ===`);
  r = spawnSync("node", [`tests/e2e/${suite}.mjs`, exe, edge, join(out, suite)], { env, stdio: "inherit" });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
