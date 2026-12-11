// One command for a reproducible personal release:  npm run release  [-- --skip-checks]
// 1. refuses to build from a dirty tree or with private files tracked,  2. runs the full checks (typecheck, lint,
// vitest, cargo test incl. the private grader harness, dotnet test if present),  3. builds the production NSIS
// installer from the locked dependencies (package-lock.json, Cargo.lock),  4. prints and records size and SHA-256.
// It never installs anything: installing is a separate, explicit step (run the installer).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const skipChecks = process.argv.includes("--skip-checks");
const win = process.platform === "win32";
const env = { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")}${win ? ";" : ":"}${process.env.PATH}` };
const run = (name, cmd, args) => {
  console.log(`\n=== ${name} ===`);
  const r = spawnSync(cmd, args, { env, stdio: "inherit", shell: win });
  if (r.status !== 0) { console.error(`\nRELEASE STOPPED: ${name} failed`); process.exit(1); }
};
const out = (cmd, args) => spawnSync(cmd, args, { env, encoding: "utf8", shell: win }).stdout.trim();

const dirty = out("git", ["status", "--porcelain"]);
if (dirty) { console.error(`RELEASE STOPPED: the working tree has uncommitted changes, so the build would not be reproducible from a commit:\n${dirty}`); process.exit(1); }
const privateTracked = out("git", ["ls-files"]).split(/\r?\n/).filter((f) => /^(private-inputs\/|\.qodo\/|My_Journey_Master_Prompt\.md)|\.pdf$/i.test(f));
if (privateTracked.length) { console.error(`RELEASE STOPPED: private files are tracked:\n${privateTracked.join("\n")}`); process.exit(1); }
const commit = out("git", ["rev-parse", "--short", "HEAD"]);
const version = JSON.parse(readFileSync("package.json", "utf8")).version;

if (!skipChecks) run("full checks", "npm", ["run", "check"]);
run("install locked dependencies", "npm", ["ci", "--no-audit", "--no-fund"]);
run("production build + NSIS installer", "npm", ["run", "tauri", "--", "build"]);

const dir = join("src-tauri", "target", "release", "bundle", "nsis");
const installer = readdirSync(dir).filter((f) => f.endsWith("-setup.exe")).map((f) => join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!installer) { console.error("RELEASE STOPPED: no installer was produced"); process.exit(1); }
const exe = join("src-tauri", "target", "release", "my-journey.exe");
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const info = { version, commit, builtAt: new Date().toISOString(), checksRun: !skipChecks, installer, installerBytes: statSync(installer).size, installerSha256: sha(installer), exeBytes: existsSync(exe) ? statSync(exe).size : null, exeSha256: existsSync(exe) ? sha(exe) : null };
mkdirSync("test-results", { recursive: true });
writeFileSync(join("test-results", "release.json"), JSON.stringify(info, null, 2));
console.log("\nRelease built:\n" + JSON.stringify(info, null, 2));
console.log("\nNot installed. To install for the current user, run the installer; the profile and progress are kept.");
