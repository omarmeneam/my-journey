import { describe, expect, it } from "vitest";
import { buildTree, hintLabel, languageOf, markersFor, runSummary, sortDiagnostics, taskStatusLabel, type Diagnostic, type RunOutcome } from "./model";

const d = (over: Partial<Diagnostic>): Diagnostic => ({ severity: "error", code: "CS1002", message: "; expected", file: "Program.cs", line: 3, column: 5, ...over });

describe("studio model", () => {
  it("builds a sorted tree with folders first", () => {
    const t = buildTree([
      { path: "Program.cs", isDir: false, size: 1 }, { path: "Models", isDir: true, size: 0 }, { path: "Models/User.cs", isDir: false, size: 1 },
      { path: "Models/Address.cs", isDir: false, size: 1 }, { path: "Program.csproj", isDir: false, size: 1 },
    ]);
    expect(t.map((n) => n.name)).toEqual(["Models", "Program.cs", "Program.csproj"]);
    expect(t[0]!.children.map((n) => n.path)).toEqual(["Models/Address.cs", "Models/User.cs"]);
    expect(t[0]!.isDir && !t[1]!.isDir).toBe(true);
  });

  it("derives the editor language from the extension", () => {
    expect([languageOf("a.cs"), languageOf("p.csproj"), languageOf("x.json"), languageOf("README")]).toEqual(["csharp", "xml", "json", "plaintext"]);
  });

  it("makes markers only for lines in the requested file", () => {
    const ds = [d({}), d({ file: "Other.cs" }), d({ line: null, file: null, code: "MSB1009" })];
    const m = markersFor(ds, "Program.cs");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ startLineNumber: 3, startColumn: 5, severity: "error", code: "CS1002" });
    expect(markersFor([d({ severity: "warning", column: null })], "Program.cs")[0]).toMatchObject({ severity: "warning", startColumn: 1 });
  });

  it("sorts errors before warnings, then by file and line", () => {
    const s = sortDiagnostics([d({ severity: "warning", line: 1 }), d({ line: 9 }), d({ line: 2 }), d({ file: "A.cs", line: 50 })]);
    expect(s.map((x) => `${x.severity}:${x.file}:${x.line}`)).toEqual(["error:A.cs:50", "error:Program.cs:2", "error:Program.cs:9", "warning:Program.cs:1"]);
  });

  it("summarises runs honestly", () => {
    const ok: RunOutcome = { build: { success: true, diagnostics: [], output: "", timedOut: false, elapsedMs: 1, dll: "x" }, run: { status: "exited", exitCode: 0, stdout: "hi\n", stderr: "", truncated: false, elapsedMs: 12 } };
    expect(runSummary(ok)).toContain("hi");
    expect(runSummary(ok)).toContain("exit code 0");
    expect(runSummary({ ...ok, run: { ...ok.run!, status: "timed-out", exitCode: null } })).toContain("ran too long");
    expect(runSummary({ build: { ...ok.build, success: false }, run: null })).toContain("build failed");
    expect(runSummary(null)).toBe("");
  });

  it("explains hint availability", () => {
    expect(hintLabel({ revealed: [], total: 0, attemptsNeeded: 0 })).toMatch(/no hints/);
    expect(hintLabel({ revealed: ["a"], total: 2, attemptsNeeded: 1 })).toBe("Next hint unlocks after 1 more attempt.");
    expect(hintLabel({ revealed: ["a"], total: 3, attemptsNeeded: 2 })).toContain("2 more attempts");
    expect(hintLabel({ revealed: [], total: 2, attemptsNeeded: 0 })).toContain("Hint 1 of 2");
    expect(hintLabel({ revealed: ["a", "b"], total: 2, attemptsNeeded: 0 })).toBe("All hints shown.");
    expect(taskStatusLabel("self-assessed")).toMatch(/self-assessed/);
  });
});
