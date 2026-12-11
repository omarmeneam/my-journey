// npm run prototype: builds the debug app and starts the v0.2 prototype (new studio room + new Journey OS) on a THROWAWAY sandbox
// profile in the system temp folder. It never reads or writes the installed app's profile, the real data root or real progress.
// Flags: --no-build (reuse the last build), --fresh (wipe the prototype profile first), --test (embed the e2e debug hook).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { makePdf } from "../tests/e2e/make-pdf.mjs";

const root = resolve(".");
const args = new Set(process.argv.slice(2));
const exe = join(root, "src-tauri", "target", "debug", "my-journey.exe");
const sandbox = join(tmpdir(), "myjourney-prototype");
const env = { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")};${process.env.PATH}`, ...(args.has("--test") ? { VITE_TEST: "1" } : {}) };

if (!args.has("--no-build") || !existsSync(exe)) {
  const r = spawnSync("npm", ["run", "tauri", "--", "build", "--debug", "--no-bundle"], { env, stdio: "inherit", shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
if (args.has("--fresh")) rmSync(sandbox, { recursive: true, force: true });
mkdirSync(sandbox, { recursive: true });
const book = join(sandbox, "prototype-book.pdf");
if (!existsSync(book)) makePdf(book, { pages: 40 }); // a synthetic PDF (no real book content)
console.log(`My Journey v0.2 prototype\n  profile: ${sandbox} (throwaway; the installed app and your real progress are not touched)`);
const child = spawn(exe, [], {
  detached: true, stdio: "ignore",
  env: { ...process.env, MYJOURNEY_SANDBOX_DIR: sandbox, MYJOURNEY_PROTOTYPE: "1", MYJOURNEY_PROTOTYPE_BOOK: book, MYJOURNEY_WINDOWED: "1" },
});
child.unref();
