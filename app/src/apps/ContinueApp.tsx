import { useEffect, useState } from "react";
import { api, errText } from "../api";
import type { Overview } from "../engine/progression";
import { NextStep } from "../progress/NextStep";
import { chapterAtPdfPage, pageLabel, type Campaign } from "../engine/campaign";

interface Props {
  onOpenReader(campaignId: string, pdfPage?: number): void;
  onOpenLibrary(): void;
  refreshKey: number;
  overview: Overview | null;
  onStart(campaignId: string, taskId: string): void;
  onLessonWatched(): void;
}

export function ContinueApp({ onOpenReader, onOpenLibrary, refreshKey, overview, onStart, onLessonWatched }: Props) {
  const [state, setState] = useState<{ campaign: Campaign; pdfPage: number } | "none" | "loading">("loading");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const last = await api.lastRead();
        const campaign = last ? await api.getCampaign(last.bookId) : null;
        setState(last && campaign ? { campaign, pdfPage: last.pdfPage } : "none");
      } catch (e) { setErr(errText(e)); setState("none"); }
    })();
  }, [refreshKey]);

  if (state === "loading") return <div className="app-pad muted">Loading…</div>;
  const next = <NextStep rec={overview?.recommended ?? null} hasCampaign={(overview?.campaigns.length ?? 0) > 0} onStart={onStart} onRead={onOpenReader} onLessonWatched={onLessonWatched} />;
  if (state === "none") {
    return (
      <div className="app-pad" data-testid="continue-empty">
        <h2>Nothing to continue yet</h2>
        <p>Open the Library, link your book and start reading. Your last page is remembered here.</p>
        <button className="btn" onClick={onOpenLibrary}>Open the Library</button>
        {next}
        {err && <p className="error" role="alert">{err}</p>}
      </div>
    );
  }
  const { campaign, pdfPage } = state;
  const ch = chapterAtPdfPage(campaign, pdfPage);
  return (
    <div className="app-pad" data-testid="continue">
      <h2>Continue</h2>
      <p><b>{campaign.title}</b></p>
      <p data-testid="continue-where">Last read: {pageLabel(campaign, pdfPage)} (PDF page {pdfPage}){ch ? `, Chapter ${ch.number}: ${ch.title}` : ""}.</p>
      <button className="btn" onClick={() => onOpenReader(campaign.id, pdfPage)}>Resume reading</button>
      {next}
    </div>
  );
}
