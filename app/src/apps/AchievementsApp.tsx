import { useEffect, useMemo, useRef, useState } from "react";
import { api, errText } from "../api";
import { certificates, utcStampToLocalDay, type Certificate } from "../engine/certificates";
import type { Overview } from "../engine/progression";
import { canvasPng, drawCertificate } from "./certificate";

function CertificateCard({ cert }: { cert: Certificate }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ref.current) drawCertificate(ref.current, cert); }, [cert]);
  const save = async () => {
    if (busy || !ref.current) return;
    setMsg(null);
    setBusy(true);
    try {
      const ok = await api.exportPngFile(`certificate-${cert.campaignId}`, await canvasPng(ref.current));
      setMsg(ok ? "Saved." : "Save cancelled.");
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  return (
    <li className="cert" data-testid={`cert-${cert.campaignId}`}>
      <canvas ref={ref} className="cert-canvas" role="img" aria-label={cert.lines.join(" ")} data-testid={`cert-canvas-${cert.campaignId}`} />
      <div className="row">
        <button className="btn small" onClick={save} disabled={busy} data-testid={`cert-save-${cert.campaignId}`}>Save as PNG…</button>
        {msg && <span role="status" className="muted small" data-testid="cert-msg">{msg}</span>}
      </div>
    </li>
  );
}

export function AchievementsApp({ overview, error }: { overview: Overview | null; error: string | null }) {
  const certs = useMemo(() => certificates(overview?.shelf ?? []), [overview]);
  if (!overview) return <div className="app-pad muted">{error ?? "Loading…"}</div>;
  const got = overview.achievements.filter((a) => a.unlocked).length;
  return (
    <div className="app-pad" data-testid="achievements">
      <h2>Achievements</h2>
      <p className="muted small" data-testid="ach-count">{got} of {overview.achievements.length} unlocked. Achievements are facts about work you completed here; none can be bought. The unlocked ones stand on the trophy wall in your room.</p>
      <ul className="ach-grid">
        {overview.achievements.map((a) => (
          <li key={a.id} className={`ach ${a.unlocked ? "on" : "off"}`} data-testid={`ach-${a.id}`}>
            <div className="ach-title">{a.unlocked ? "★" : "☆"} {a.title}</div>
            <div className="muted small">{a.description}</div>
            {a.unlocked && a.unlockedAt && <div className="muted small">Unlocked {utcStampToLocalDay(a.unlockedAt)}</div>}
          </li>
        ))}
      </ul>
      <h3>Certificates</h3>
      <p className="muted small">One for each book whose every required task is finished here. It says how the work was judged and that it is <b>not accredited</b>; it is a picture for you to keep.</p>
      {certs.length === 0 && <p className="muted" data-testid="cert-none">None yet. Finishing every required task of a book earns its certificate.</p>}
      <ul className="col">{certs.map((c) => <CertificateCard key={c.campaignId} cert={c} />)}</ul>
    </div>
  );
}
