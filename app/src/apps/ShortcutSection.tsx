import { useEffect, useState } from "react";
import { api, errText, type ShortcutStatus } from "../api";

/** Shows whether the "My Journey" desktop shortcut exists and points at this app, and puts it back on an explicit click. */
export function ShortcutSection() {
  const [st, setSt] = useState<ShortcutStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.shortcutStatus().then(setSt).catch((e) => setErr(errText(e))); }, []);
  const repair = async () => {
    setBusy(true); setErr(null);
    try { setSt(await api.shortcutRepair()); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const ok = st?.exists && st.pointsHere;
  return (
    <section data-testid="shortcut">
      <h2>Desktop shortcut</h2>
      <p data-testid="shortcut-state" className={ok ? "" : "muted"}>
        {!st ? "Checking…" : ok ? "The “My Journey” shortcut is on your desktop and starts this app."
          : st.exists ? "A “My Journey” shortcut exists but points somewhere else (an older or moved copy)."
          : "There is no “My Journey” shortcut on your desktop."}
      </p>
      {st?.desktop && <p className="muted small">Desktop folder reported by Windows: {st.desktop}</p>}
      <button className="btn ghost" disabled={busy || !st} onClick={repair} data-testid="shortcut-repair">{ok ? "Re-create the shortcut" : "Repair the shortcut"}</button>
      {err && <p className="error" role="alert">{err}</p>}
    </section>
  );
}
