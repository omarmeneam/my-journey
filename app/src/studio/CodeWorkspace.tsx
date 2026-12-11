import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { editor as MonacoEditorNs } from "@monaco/editor/editor.api.js";
import { api, errText } from "../api";
import { loadMonaco, type MonacoModule } from "./monaco";
import { MONO_FAMILY, monoFontReady } from "../ui/fonts";
import {
  buildTree, languageOf, markersFor, runSummary, sortDiagnostics,
  type CheckOutcome, type Diagnostic, type FileEntry, type Opened, type RunOutcome, type TaskState, type TreeNode,
} from "./model";
import { GradeView } from "./GradeView";
import { GitPanel } from "./GitPanel";

type Ed = MonacoEditorNs.IStandaloneCodeEditor;
type Mdl = MonacoEditorNs.ITextModel;

interface Props {
  campaignId: string;
  opened: Opened;
  onOutcome(o: CheckOutcome): void;
  onState(s: TaskState): void;
}

const EDITABLE = /\.(cs|csproj|json|md|txt|config|props|editorconfig)$/i;
const AUTOSAVE_MS = 700;

declare global { interface Window { __journeyStudio?: unknown } }

export function CodeWorkspace({ campaignId, opened, onOutcome }: Props) {
  const taskId = opened.task.id;
  const box = useRef<HTMLDivElement>(null);
  const mon = useRef<MonacoModule | null>(null);
  const ed = useRef<Ed | null>(null);
  const models = useRef(new Map<string, Mdl>());
  const disk = useRef(new Map<string, string>());
  const timers = useRef(new Map<string, number>());
  const diagnosticsRef = useRef<Diagnostic[]>([]);
  const actions = useRef({ run: () => {}, save: () => {} });

  const [ready, setReady] = useState(false);
  const [files, setFiles] = useState<FileEntry[]>(opened.files);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [busy, setBusy] = useState<null | "run" | "check">(null);
  const [pane, setPane] = useState<"output" | "problems" | "results" | "git">("output");
  const [out, setOut] = useState<RunOutcome | null>(null);
  const [stdin, setStdin] = useState("");
  const [asConsole, setAsConsole] = useState(false);
  const [outcome, setOutcome] = useState<CheckOutcome | null>(null);
  const [diags, setDiags] = useState<Diagnostic[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [editorName, setEditorName] = useState<string | null>(null);

  const applyMarkers = useCallback((list: Diagnostic[]) => {
    const m = mon.current;
    if (!m) return;
    diagnosticsRef.current = list;
    for (const [path, model] of models.current) {
      m.editor.setModelMarkers(model, "build", markersFor(list, path).map((x) => ({ ...x, severity: x.severity === "error" ? m.MarkerSeverity.Error : m.MarkerSeverity.Warning })));
    }
  }, []);

  const refreshDirty = useCallback((path: string) => {
    const model = models.current.get(path);
    if (!model) return;
    setDirty((d) => ({ ...d, [path]: model.getValue() !== disk.current.get(path) }));
  }, []);

  const save = useCallback(async (path: string) => {
    const model = models.current.get(path);
    if (!model) return;
    const text = model.getValue();
    if (text === disk.current.get(path)) { refreshDirty(path); return; }
    try {
      await api.studioWriteFile(campaignId, taskId, path, text);
      disk.current.set(path, text);
      setErr(null);
    } catch (e) { setErr(`Could not save ${path}: ${errText(e)}`); }
    refreshDirty(path);
  }, [campaignId, taskId, refreshDirty]);

  const flush = useCallback(async () => {
    for (const t of timers.current.values()) clearTimeout(t);
    timers.current.clear();
    for (const [path, model] of models.current) if (model.getValue() !== disk.current.get(path)) await save(path);
  }, [save]);

  const openFile = useCallback(async (path: string, line?: number, column?: number) => {
    const m = mon.current, e = ed.current;
    if (!m || !e) return;
    let model = models.current.get(path);
    if (!model) {
      try {
        const text = await api.studioReadFile(campaignId, taskId, path);
        // another open of the same file may have finished while this read was pending
        model = models.current.get(path);
        if (!model) {
          model = m.editor.createModel(text, languageOf(path), m.Uri.parse(`inmemory://task/${encodeURI(path)}`));
          models.current.set(path, model);
          disk.current.set(path, text);
          model.onDidChangeContent(() => {
            refreshDirty(path);
            clearTimeout(timers.current.get(path));
            timers.current.set(path, window.setTimeout(() => { void save(path); }, AUTOSAVE_MS));
          });
          applyMarkers(diagnosticsRef.current);
        }
      } catch (x) { setErr(errText(x)); return; }
    }
    e.setModel(model);
    setTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActive(path);
    if (line) { e.revealLineInCenter(line); e.setPosition({ lineNumber: line, column: column ?? 1 }); }
    e.focus();
  }, [campaignId, taskId, refreshDirty, save, applyMarkers]);

  const closeTab = useCallback(async (path: string) => {
    await save(path);
    const model = models.current.get(path);
    if (model && model.getValue() !== disk.current.get(path)) return; // the save failed: keep the tab so nothing is lost
    model?.dispose();
    models.current.delete(path); disk.current.delete(path);
    setTabs((t) => {
      const rest = t.filter((x) => x !== path);
      if (active === path) {
        const next = rest[rest.length - 1] ?? null;
        setActive(next);
        const nm = next ? models.current.get(next) : null;
        if (nm) ed.current?.setModel(nm);
      }
      return rest;
    });
  }, [save, active]);

  // create the editor once per task
  useEffect(() => {
    let disposed = false;
    const modelsMap = models.current, timersMap = timers.current, diskMap = disk.current;
    Promise.all([loadMonaco(), monoFontReady()]).then(([m]) => {
      if (disposed || !box.current) return;
      mon.current = m;
      const e = m.editor.create(box.current, {
        theme: "journey", automaticLayout: true, fontSize: 14, minimap: { enabled: false }, scrollBeyondLastLine: false, tabSize: 4,
        fontFamily: MONO_FAMILY, ariaLabel: "Code editor", renderWhitespace: "selection",
      });
      ed.current = e;
      // if the font still arrived after the wait (slow disk), measure again so the cursor matches the glyphs
      if (!document.fonts.check("14px 'JetBrains Mono'")) void document.fonts.load("14px 'JetBrains Mono'").then(() => { if (!disposed) m.editor.remeasureFonts(); }, () => undefined);
      e.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => actions.current.save());
      e.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => actions.current.run());
      setReady(true);
    }).catch((x) => setErr(`The code editor could not start: ${errText(x)}`));
    api.studioEnvironment().then((env) => setEditorName(env.editor)).catch(() => {});
    return () => {
      disposed = true;
      for (const t of timersMap.values()) clearTimeout(t);
      timersMap.clear();
      ed.current?.dispose(); ed.current = null;
      for (const model of modelsMap.values()) model.dispose();
      modelsMap.clear(); diskMap.clear();
      delete window.__journeyStudio;
    };
  }, [taskId]);

  // open the main file once the editor is ready
  useEffect(() => {
    if (!ready) return;
    const first = opened.files.find((f) => !f.isDir && f.path === "Program.cs") ?? opened.files.find((f) => !f.isDir && EDITABLE.test(f.path));
    if (first) void openFile(first.path);
  }, [ready]);

  const refreshFiles = useCallback(async () => { try { setFiles(await api.studioListFiles(campaignId, taskId)); } catch { /* ignore */ } }, [campaignId, taskId]);

  // files edited outside (for example in VS Code): reload clean tabs, ask about edited ones
  const syncFromDisk = useCallback(async () => {
    await refreshFiles();
    const clash: string[] = [];
    for (const [path, model] of models.current) {
      let text: string;
      try { text = await api.studioReadFile(campaignId, taskId, path); } catch { continue; }
      if (text === disk.current.get(path)) continue;
      if (model.getValue() === disk.current.get(path)) { model.setValue(text); disk.current.set(path, text); refreshDirty(path); }
      else clash.push(path);
    }
    setConflicts(clash);
  }, [campaignId, taskId, refreshFiles, refreshDirty]);

  useEffect(() => {
    const onFocus = () => { void syncFromDisk(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [syncFromDisk]);

  const showDiags = (list: Diagnostic[]) => { setDiags(list); applyMarkers(list); };

  const run = useCallback(async () => {
    if (busy) return;
    setErr(null); setBusy("run"); setPane("output");
    try {
      await flush();
      const o = await api.studioRun(campaignId, taskId, stdin, asConsole);
      setOut(o);
      showDiags(o.build.diagnostics);
      if (!o.build.success) setPane("problems");
    } catch (e) { setErr(errText(e)); } finally { setBusy(null); void refreshFiles(); }
  }, [busy, flush, campaignId, taskId, stdin, asConsole, refreshFiles]);

  const check = useCallback(async () => {
    if (busy) return;
    setErr(null); setBusy("check");
    try {
      await flush();
      const o = await api.studioCheck(campaignId, taskId);
      setOutcome(o); onOutcome(o);
      showDiags(o.grade?.diagnostics ?? []);
      setPane(o.grade?.status === "compile-error" ? "problems" : "results");
    } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  }, [busy, flush, campaignId, taskId, onOutcome]);

  actions.current = { run: () => { void run(); }, save: () => { if (active) void save(active); } };

  useEffect(() => {
    if (import.meta.env.VITE_TEST !== "1") return;
    window.__journeyStudio = {
      setText: (path: string, text: string) => { const mdl = models.current.get(path); if (!mdl) return false; mdl.setValue(text); return true; },
      getText: (path: string) => models.current.get(path)?.getValue() ?? null,
      open: (path: string) => openFile(path),
      markerCount: (path: string) => { const mdl = models.current.get(path); return mdl && mon.current ? mon.current.editor.getModelMarkers({ resource: mdl.uri }).length : -1; },
      flush,
      /** the character width Monaco measured, to check it measured the code font and not the fallback */
      charWidth: () => (ed.current && mon.current ? ed.current.getOption(mon.current.editor.EditorOption.fontInfo).typicalHalfwidthCharacterWidth : null),
    };
  }, [openFile, flush, ready]);

  const openInEditor = async () => {
    try { await flush(); await api.studioOpenInEditor(campaignId, taskId); } catch (e) { setErr(errText(e)); }
  };

  const keepMine = (path: string) => { const m = models.current.get(path); if (!m) return; api.studioReadFile(campaignId, taskId, path).then((t) => { disk.current.set(path, t); refreshDirty(path); void save(path); }); setConflicts((c) => c.filter((x) => x !== path)); };
  const takeDisk = (path: string) => { api.studioReadFile(campaignId, taskId, path).then((t) => { models.current.get(path)?.setValue(t); disk.current.set(path, t); refreshDirty(path); }); setConflicts((c) => c.filter((x) => x !== path)); };

  const tree = useMemo(() => buildTree(files), [files]);
  const sorted = useMemo(() => sortDiagnostics(diags), [diags]);
  const errors = diags.filter((d) => d.severity === "error").length;

  const renderNode = (n: TreeNode, depth: number): React.ReactNode => (
    <li key={n.path}>
      {n.isDir ? <div className="tree-dir" style={{ paddingLeft: depth * 12 }}>▾ {n.name}</div> : (
        <button className={`tree-file ${active === n.path ? "on" : ""}`} style={{ paddingLeft: depth * 12 + 4 }} disabled={!EDITABLE.test(n.path)}
          onClick={() => openFile(n.path)} data-testid={`file-${n.path}`}>{n.name}{dirty[n.path] ? " ●" : ""}</button>
      )}
      {n.isDir && <ul>{n.children.map((c) => renderNode(c, depth + 1))}</ul>}
    </li>
  );

  return (
    <div className="code-workspace" data-testid="code-workspace">
      <aside className="files" aria-label="Files">
        <div className="files-head">Files <button className="link small" onClick={() => void syncFromDisk()} title="Reload the list from disk">refresh</button></div>
        <ul className="tree">{tree.map((n) => renderNode(n, 0))}</ul>
      </aside>
      <div className="studio-main">
        <div className="toolbar">
          <button className="btn small" onClick={() => void run()} disabled={!!busy || !ready} data-testid="run-btn" title="Build and run (Ctrl+Enter)">▶ Run</button>
          <button className="btn small" onClick={() => void check()} disabled={!!busy || !ready} data-testid="check-btn" title="Build, run the task's checks and record the result">✔ Check my work</button>
          {busy && <button className="btn small danger" onClick={() => void api.studioCancel()} data-testid="stop-btn">■ Stop</button>}
          {busy && <span className="muted small" role="status">{busy === "run" ? "Building and running…" : "Checking…"}</span>}
          <span className="grow" />
          {editorName === "Visual Studio Code" && <button className="btn small ghost" onClick={openInEditor} title="Open this task's folder in VS Code">Open in VS Code</button>}
        </div>
        {conflicts.map((p) => (
          <div key={p} className="warn" role="alert">
            {p} changed outside My Journey while you also edited it.{" "}
            <button className="link" onClick={() => keepMine(p)}>Keep my version</button> · <button className="link" onClick={() => takeDisk(p)}>Load the version on disk</button>
          </div>
        ))}
        {err && <div className="warn error" role="alert">{err}</div>}
        <div className="tabbar" role="tablist">
          {tabs.map((p) => (
            <span key={p} className={`etab ${active === p ? "on" : ""}`}>
              <button role="tab" aria-selected={active === p} onClick={() => openFile(p)}>{p}{dirty[p] ? " ●" : ""}</button>
              <button aria-label={`Close ${p}`} className="x" onClick={() => void closeTab(p)}>✕</button>
            </span>
          ))}
        </div>
        <div className="editor-box" ref={box} data-testid="editor" />
        <div className="bottom">
          <div className="tabs" role="tablist">
            <button role="tab" className={pane === "output" ? "on" : ""} onClick={() => setPane("output")}>Output</button>
            <button role="tab" className={pane === "problems" ? "on" : ""} onClick={() => setPane("problems")} data-testid="problems-tab">Problems{diags.length ? ` (${errors ? `${errors} error${errors === 1 ? "" : "s"}` : `${diags.length} warning${diags.length === 1 ? "" : "s"}`})` : ""}</button>
            <button role="tab" className={pane === "results" ? "on" : ""} onClick={() => setPane("results")} data-testid="results-tab">Results</button>
            <button role="tab" className={pane === "git" ? "on" : ""} onClick={() => setPane("git")} data-testid="git-tab">History</button>
          </div>
          <div className="bottom-body">
            {pane === "output" && (
              <div className="io">
                <div className="io-in"><label htmlFor="prog-in">Input for the program</label><textarea id="prog-in" value={stdin} onChange={(e) => setStdin(e.target.value)} rows={3} spellCheck={false} aria-label="Program input" data-testid="stdin" placeholder="Lines typed here are given to Console.ReadLine, then input ends." />
                  <label className="io-console"><input type="checkbox" checked={asConsole} onChange={(e) => setAsConsole(e.target.checked)} data-testid="as-console" /> Run in a console (for Console.Clear, ReadKey and cursor moves; typed lines act as key presses, and there is no end of input)</label>
                </div>
                <pre className="io-out" data-testid="output" aria-live="polite">{runSummary(out) || "Press Run to build and run your program."}</pre>
              </div>
            )}
            {pane === "problems" && (
              <ul className="problems" data-testid="problems">
                {sorted.length === 0 && <li className="muted">No problems.</li>}
                {sorted.map((d, i) => (
                  <li key={i}>
                    <button className={d.severity === "error" ? "error" : "warning"} onClick={() => d.file && openFile(d.file, d.line ?? undefined, d.column ?? undefined)}>
                      {d.severity === "error" ? "✗" : "⚠"} {d.code} {d.message} {d.file && <span className="muted">({d.file}{d.line ? `:${d.line}` : ""})</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {pane === "git" && <GitPanel campaignId={campaignId} taskId={taskId} flush={flush} />}
            {pane === "results" && (outcome ? <GradeView outcome={outcome} /> : <p className="muted pad">Press “Check my work” to run this task's checks. A passing check records your progress and awards XP once.</p>)}
          </div>
        </div>
      </div>
    </div>
  );
}
