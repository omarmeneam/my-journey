import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";
import { api, errText } from "../api";
import { MONO_FAMILY, monoFontReady } from "../ui/fonts";

declare global { interface Window { __journeyTerm?: { text(): string } } }

interface Props { current: { campaignId: string; taskId: string } | null }

/** The trusted terminal. It runs PowerShell with the owner's own permissions; it is not the sandboxed runner. */
export function TerminalApp({ current }: Props) {
  const host = useRef<HTMLDivElement>(null);
  // `request` is set by the Start buttons; the shell is opened only after the terminal widget is listening,
  // because the pseudo-console asks the widget a question at startup and waits for the answer.
  const [request, setRequest] = useState<{ task: boolean } | null>(null);
  const [cwd, setCwd] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!request || !host.current) return;
    const unlisten: Array<() => void> = [];
    let gone = false;
    let teardown = () => {};
    // xterm measures the cell size once: create it only after the code font is available (bounded wait)
    void monoFontReady().then(() => {
      if (gone || !host.current) return;
      const t = new Terminal({ fontFamily: MONO_FAMILY, fontSize: 14, theme: { background: "#080c0f", foreground: "#e9e5db", cursor: "#8cc8dc" }, cursorBlink: true, convertEol: false });
      const f = new FitAddon();
      t.loadAddon(f);
      t.open(host.current);
      f.fit();
      const sub = t.onData((d) => { void api.terminalWrite(d).catch(() => {}); });
      const ro = new ResizeObserver(() => { try { f.fit(); void api.terminalResize(t.rows, t.cols).catch(() => {}); } catch { /* hidden */ } });
      ro.observe(host.current);
      if (import.meta.env.VITE_TEST === "1") {
        window.__journeyTerm = { text: () => { const b = t.buffer.active; let s = ""; for (let i = 0; i < b.length; i++) s += (b.getLine(i)?.translateToString(true) ?? "") + "\n"; return s; } };
      }
      teardown = () => { sub.dispose(); ro.disconnect(); t.dispose(); delete window.__journeyTerm; };
      const session = crypto.randomUUID();
      void (async () => {
        try {
          const a = await listen<{ session: string; data: string }>("terminal-data", (e) => { if (e.payload.session === session) t.write(e.payload.data); });
          const b = await listen<{ session: string }>("terminal-exit", (e) => { if (e.payload.session !== session) return; t.write("\r\n[the shell has ended]\r\n"); setRequest(null); });
          if (gone) { a(); b(); return; }
          unlisten.push(a, b);
          const dir = await api.terminalOpen(session, request.task && current ? current.campaignId : null, request.task && current ? current.taskId : null, t.rows, t.cols);
          if (!gone) setCwd(dir);
        } catch (e) { if (!gone) { setErr(errText(e)); setRequest(null); } }
      })();
    });
    return () => { gone = true; unlisten.forEach((u) => u()); teardown(); };
  }, [request]);

  // closing the window (unmount) ends the shell and everything it started
  useEffect(() => () => { void api.terminalClose().catch(() => {}); }, []);

  return (
    <div className="terminal-app" data-testid="terminal-app">
      <div className="warn" role="note">Trusted terminal: this runs PowerShell with your own permissions, outside the sandboxed runner. Only type commands you trust. Nothing typed or printed here is stored.</div>
      {!request ? (
        <div className="app-pad">
          <p>The terminal starts only when you press a button.</p>
          {current && <button className="btn" onClick={() => { setErr(null); setCwd(null); setRequest({ task: true }); }} data-testid="term-start-task">Start in the current task's folder</button>}{" "}
          <button className="btn" onClick={() => { setErr(null); setCwd(null); setRequest({ task: false }); }} data-testid="term-start">Start in the workspaces folder</button>
          {err && <p className="error" role="alert">{err}</p>}
        </div>
      ) : (
        <>
          <div className="muted small term-cwd">Folder: {cwd ?? "starting…"}</div>
          <div className="term-host" ref={host} data-testid="term-host" />
        </>
      )}
    </div>
  );
}
