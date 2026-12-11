import { useState } from "react";
import { api, errText } from "../api";
import type { Recommended } from "../engine/progression";
import { Icon } from "./icons";
import { objectiveText } from "./objective";
import { lessonTitle } from "../engine/titles";

interface Props {
  rec: Recommended | null;
  campaignId: string;
  onChanged(): void;
  onOpenApp(id: string): void;
  onStart(campaignId: string, taskId: string): void;
}

const KEY = "journey.questbar.collapsed";

/** A slim strip above the Reader: what the guided loop wants next for this book, with the one action that moves it on. */
export function QuestBar({ rec, campaignId, onChanged, onOpenApp, onStart }: Props) {
  const [err, setErr] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(KEY) === "1");
  const toggle = () => setCollapsed((c) => { localStorage.setItem(KEY, c ? "0" : "1"); return !c; });
  if (!rec || rec.campaignId !== campaignId) return null;
  const o = objectiveText(rec)!;
  const run = async (f: () => Promise<void>) => { try { setErr(null); await f(); } catch (e) { setErr(errText(e)); } };
  const after = rec.outstanding.find((x) => x.kind !== rec.step) ?? rec.outstanding[1];
  if (collapsed) {
    // collapsed: one thin line that still names the step, so the page keeps almost all of its height
    return (
      <button className="quest-bar collapsed" data-testid="quest-bar" onClick={toggle} aria-expanded={false} aria-label={`Current step: ${o.long}. Show the quest bar.`} title="Show the quest bar">
        <i className="qb-dot" aria-hidden /><b>{o.verb}</b><span className="qb-what">{o.what}</span><Icon name="max" size={12} className="qb-chev" />
      </button>
    );
  }
  return (
    <div className="quest-bar" data-testid="quest-bar" role="group" aria-label="Current quest step">
      <span className="qb-step"><i className="qb-dot" aria-hidden /><b>{o.verb}</b><span>{o.what}</span></span>
      {rec.step === "read" && after && <span className="muted small">Next: {after.kind === "watch" ? "watch" : "practise"} {lessonTitle(after.title)}</span>}
      <span className="qb-actions">
        {rec.step === "read" && (
          <button className="btn small primary" data-testid="quest-bar-mark-read" onClick={() => run(async () => { await api.readingSetDone(rec.campaignId, rec.chapterId, true); onChanged(); })}>
            <Icon name="check" size={14} /> Mark chapter read
          </button>
        )}
        {rec.step === "watch" && <button className="btn small primary" data-testid="quest-bar-videos" onClick={() => onOpenApp("video")}><Icon name="video" size={14} /> Open the lesson</button>}
        {rec.step === "practice" && <button className="btn small primary" data-testid="quest-bar-start" onClick={() => onStart(rec.campaignId, rec.taskId)}><Icon name="studio" size={14} /> Start the task</button>}
      </span>
      <button className="qb-toggle" data-testid="quest-bar-collapse" onClick={toggle} aria-expanded aria-label="Collapse the quest bar" title="Collapse the quest bar"><Icon name="min" size={14} /></button>
      {err && <span className="error" role="alert">{err}</span>}
    </div>
  );
}
