import { useState } from "react";
import type { CampaignProgress, Overview } from "../engine/progression";
import { LessonList } from "../progress/LessonList";
import { UnitBar } from "../progress/UnitBar";

type View = "current" | "owed" | "all";

export function VideoApp({ overview, error, onChanged }: { overview: Overview | null; error: string | null; onChanged(): void }) {
  const [view, setView] = useState<View>("current");
  if (!overview) return <div className="app-pad muted">{error ?? "Loading…"}</div>;
  const camps = overview.campaigns.filter((c) => c.chapters.some((ch) => ch.lessons.length > 0));
  /** Chapters shown for a view: the current unit; every unit whose required videos are still open ("owed"); or the whole playlist. */
  const chaptersFor = (c: CampaignProgress) => c.chapters.filter((ch) => {
    if (ch.lessons.length === 0) return false;
    if (view === "all") return true;
    if (view === "current") return c.current ? ch.id === c.current.chapterId : false;
    return ch.unit.videosDone < ch.unit.videosRequired;
  });
  return (
    <div className="app-pad video-academy" data-testid="video-academy">
      <h2>Video Academy</h2>
      <div className="tabs" role="tablist" aria-label="Video views">
        {([["current", "Current unit"], ["owed", "Owed"], ["all", "Whole playlist"]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={view === id} className={`btn small ${view === id ? "" : "ghost"}`} onClick={() => setView(id)} data-testid={`video-tab-${id}`}>{label}</button>
        ))}
      </div>
      <p className="muted small">“Watch here” plays the lesson in its own small window (YouTube's privacy-friendly player, which needs the internet); “Open in browser” uses your own browser, which is the fallback if the player shows an error. The app downloads nothing and cannot see playback: tick “watched” yourself. A video that could not be checked is labelled deferred and is never counted. Which lesson goes with which chapter was chosen by topic from the titles, so it is a suggestion.</p>
      {camps.length === 0 && <p>No lessons are mapped for the installed campaigns.</p>}
      {camps.map((c) => {
        const t = c.loopTotals;
        const list = chaptersFor(c);
        return (
          <section key={c.id}>
            <h3>{c.title}</h3>
            <p className="muted small" data-testid="playlist-totals">Playlist {t.playlistWatched}/{t.playlistAvailable} watched · required {t.videosRequiredDone}/{t.videosRequiredTotal} · optional quests {t.supplementaryDone}/{t.supplementaryTotal}{t.videosDeferred > 0 ? ` · ${t.videosDeferred} deferred` : ""}</p>
            {(t.playlistUnresolved ?? 0) > 0 && <p className="muted small" data-testid="playlist-unresolved"><span className="badge unverified">unresolved</span> The playlist page reports {t.playlistUnresolved} more {t.playlistUnresolved === 1 ? "item" : "items"} than it lists. It could not be identified, so it has no lesson here and is not counted in any total.</p>}
            {list.length === 0 && <p className="muted">{view === "current" ? "The current step is not a video chapter. Open the Whole playlist view to browse everything." : view === "owed" ? "No required video is owed." : "No lessons."}</p>}
            {list.map((ch) => (
              <div key={ch.id} className="vid-chapter">
                <h4>Chapter {ch.number}: {ch.title}</h4>
                <div className="chapter-unit"><UnitBar campaignId={c.id} unit={ch.unit} current={c.current?.chapterId === ch.id} onChanged={onChanged} /></div>
                <LessonList campaignId={c.id} lessons={ch.lessons} onChanged={onChanged} />
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
