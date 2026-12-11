// One command to verify everything that exists so far: npm run check
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const cargoBin = join(homedir(), ".cargo", "bin");
const env = { ...process.env, PATH: `${cargoBin}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` };
const steps = [
  ["typecheck", "npm", ["run", "typecheck"], "."],
  ["lint", "npm", ["run", "lint"], "."],
  ["vitest", "npm", ["test"], "."],
  ["cargo test", "cargo", ["test", "--manifest-path", "src-tauri/Cargo.toml"], "."],
];
if (existsSync("tools/JourneyTools.sln")) {
  steps.push(["dotnet test", "dotnet", ["test", "tools/JourneyTools.sln", "--nologo"], "."]);
}
let failed = 0;
for (const [name, cmd, args, cwd] of steps) {
  console.log(`\n=== ${name} ===`);
  const r = spawnSync(cmd, args, { cwd, env, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) { failed++; console.error(`FAILED: ${name}`); }
}
console.log(failed ? `\n${failed} step(s) failed` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
