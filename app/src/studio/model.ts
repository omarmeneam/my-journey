/** Pure helpers for Code Studio (mirrors of the Rust result types plus view logic). */

export interface FileEntry { path: string; isDir: boolean; size: number }
export interface Diagnostic { severity: string; code: string; message: string; file: string | null; line: number | null; column: number | null }
export interface BuildResult { success: boolean; diagnostics: Diagnostic[]; output: string; timedOut: boolean; elapsedMs: number; dll: string | null }
export type RunStatus = "exited" | "timed-out" | "output-limit" | "cancelled";
export interface RunResult { status: RunStatus; exitCode: number | null; stdout: string; stderr: string; truncated: boolean; elapsedMs: number }
export interface RunOutcome { build: BuildResult; run: RunResult | null }

export type GradeStatus = "pass" | "compile-error" | "runtime-error" | "timeout" | "output-limit" | "wrong-output" | "missing-objective" | "needs-self-assessment" | "error";
export interface CaseResult { name: string; passed: boolean; hidden: boolean; input: string | null; expected: string | null; actual: string | null; note: string | null }
export interface RuleResult { rule: string; passed: boolean; detail: string }
export interface Grade { status: GradeStatus; message: string; cases: CaseResult[]; rules: RuleResult[]; diagnostics: Diagnostic[]; lexicalChecksUsed: boolean }
export interface KnowledgeResult { passed: boolean; correct: number; total: number; perQuestion: Record<string, boolean> }

export interface TaskState {
  taskId: string; status: "not-started" | "in-progress" | "completed" | "self-assessed";
  attempts: number; failedAttempts: number; hintsUsed: number; bossMode: "independent" | "assisted";
  assisted: boolean; referenceRevealed: boolean; completedAt: string | null;
}
export interface Hints { revealed: string[]; total: number; attemptsNeeded: number }
export interface Completion { newlyCompleted: boolean; bookXpAwarded: number }
export interface CheckOutcome { grade: Grade | null; knowledge: KnowledgeResult | null; state: TaskState; completion: Completion | null }

export type Adapter = "knowledge" | "setup" | "console-io" | "source-check" | "unit-test" | "manual-rubric" | "free-form" | "unmapped";
export type Kind = "knowledge-check" | "challenge" | "boss" | "core-game" | "expansion";
export interface TaskView {
  id: string; title: string; kind: Kind; adapter: Adapter; summary: string | null; printedPage: number; pdfPage: number;
  bookXp: number | null; required: boolean; verified: boolean; prerequisites: string[]; gradable: boolean;
  canSelfAssess: boolean; reflectionPrompt: string | null; hasReference: boolean;
}
export interface Opened { task: TaskView; files: FileEntry[]; state: TaskState; hints: Hints; tfm: string; langVersion: string }
export interface Environment { dotnetSdk: string | null; editor: string | null }

export interface TreeNode { name: string; path: string; isDir: boolean; children: TreeNode[] }

/** Nested tree from a flat, slash-separated path list (folders first, then files, each alphabetical). */
export function buildTree(files: FileEntry[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", isDir: true, children: [] };
  for (const f of files) {
    const parts = f.path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      const last = i === parts.length - 1;
      let child = node.children.find((c) => c.name === part);
      if (!child) { child = { name: part, path, isDir: !last || f.isDir, children: [] }; node.children.push(child); }
      node = child;
    });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

export function languageOf(path: string): string {
  if (path.endsWith(".cs")) return "csharp";
  if (/\.(csproj|config|props|targets|xml)$/.test(path)) return "xml";
  if (path.endsWith(".json")) return "json";
  return "plaintext";
}

export interface Marker { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number; message: string; severity: "error" | "warning"; code: string }

/** Diagnostics of one file as editor markers. Diagnostics without a line are shown in the Problems list only. */
export function markersFor(diags: Diagnostic[], file: string): Marker[] {
  return diags
    .filter((d) => d.file === file && d.line !== null)
    .map((d) => ({
      startLineNumber: d.line!, startColumn: d.column ?? 1, endLineNumber: d.line!, endColumn: (d.column ?? 1) + 1,
      message: d.message, severity: d.severity === "error" ? "error" : "warning", code: d.code,
    }));
}

/** Errors first, then warnings; each group by file and line. */
export function sortDiagnostics(diags: Diagnostic[]): Diagnostic[] {
  const rank = (d: Diagnostic) => (d.severity === "error" ? 0 : 1);
  return [...diags].sort((a, b) => rank(a) - rank(b) || (a.file ?? "").localeCompare(b.file ?? "") || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0));
}

export const STATUS_TEXT: Record<GradeStatus, string> = {
  "pass": "Passed",
  "compile-error": "Does not compile",
  "runtime-error": "Crashed while running",
  "timeout": "Ran too long",
  "output-limit": "Printed too much",
  "wrong-output": "Output not right yet",
  "missing-objective": "Objective not met yet",
  "needs-self-assessment": "Needs your self-assessment",
  "error": "Could not check",
};

export function taskStatusLabel(s: TaskState["status"]): string {
  return { "not-started": "Not started", "in-progress": "In progress", completed: "Completed", "self-assessed": "Completed (self-assessed)" }[s];
}

/** Text for the run output pane. */
export function runSummary(o: RunOutcome | null): string {
  if (!o) return "";
  if (!o.build.success) return o.build.timedOut ? "The build took too long and was stopped." : "The build failed. See Problems.";
  if (!o.run) return "";
  const r = o.run;
  const end = r.status === "timed-out" ? "\n[stopped: the program ran too long]" : r.status === "output-limit" ? "\n[stopped: too much output]" : r.status === "cancelled" ? "\n[stopped]" : `\n[exit code ${r.exitCode ?? "?"} · ${r.elapsedMs} ms]`;
  return r.stdout + (r.stderr ? `\n--- error output ---\n${r.stderr}` : "") + (r.truncated ? "\n[output truncated]" : "") + end;
}

/** Hint availability message under the hint button. */
export function hintLabel(h: Hints): string {
  if (h.total === 0) return "This task has no hints.";
  if (h.revealed.length >= h.total) return "All hints shown.";
  return h.attemptsNeeded > 0 ? `Next hint unlocks after ${h.attemptsNeeded} more attempt${h.attemptsNeeded === 1 ? "" : "s"}.` : `Hint ${h.revealed.length + 1} of ${h.total} is available.`;
}
