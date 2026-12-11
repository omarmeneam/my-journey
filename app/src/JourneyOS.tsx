import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, errText, type Profile, type UiSettings } from "./api";
import type { Overview } from "./engine/progression";
import { parseRoadmap, DEFAULT_ROADMAP, type RoadmapSettings } from "./engine/progression";
import { scheduled } from "./engine/roadmap";
import { QuestLogApp } from "./apps/QuestLogApp";
import { RoadmapApp } from "./apps/RoadmapApp";
import { SkillTreeApp } from "./apps/SkillTreeApp";
import { AchievementsApp } from "./apps/AchievementsApp";
import { MentorApp } from "./apps/MentorApp";
import { TimerApp } from "./apps/TimerApp";
import { ResearchApp } from "./apps/ResearchApp";
import { MyStoryApp } from "./apps/MyStoryApp";
import { ShopApp } from "./apps/ShopApp";
import { NotesApp } from "./apps/NotesApp";
import { CalendarApp } from "./apps/CalendarApp";
import { AnalyticsApp } from "./apps/AnalyticsApp";
import { VideoApp } from "./apps/VideoApp";
import { APPS, GROUPS, type AppDef } from "./apps/registry";
import { ProfileApp } from "./apps/ProfileApp";
import { SettingsPanel } from "./apps/SettingsApp";
import { ReaderApp, type ReaderTarget } from "./apps/ReaderApp";
import { LibraryApp } from "./apps/LibraryApp";
import { ContinueApp } from "./apps/ContinueApp";
import { EditorApp } from "./apps/EditorApp";
import { StudioApp, type StudioTarget } from "./apps/StudioApp";
import { TerminalApp } from "./apps/TerminalApp";
import * as wm from "./os/windowManager";
import { playSound } from "./audio";
import { Icon } from "./ui/icons";
import { PreviewsApp } from "./apps/PreviewsApp";
import { RewardCard, useReward } from "./ui/RewardCard";
import { objectiveText } from "./ui/objective";

type Action =
  | { t: "open"; app: AppDef }
  | { t: "focus" | "minimize" | "close" | "max"; id: string }
  | { t: "move"; id: string; x: number; y: number }
  | { t: "resize"; id: string; rect: wm.Rect }
  | { t: "snap"; id: string; to: "left" | "right" | "max" }
  | { t: "area"; area: { w: number; h: number } };

function reducer(s: wm.WmState, a: Action): wm.WmState {
  switch (a.t) {
    case "open": return wm.open(s, a.app.id, a.app.title, a.app.size ? { size: a.app.size } : {});
    case "focus": return wm.focus(s, a.id);
    case "minimize": return wm.minimize(s, a.id);
    case "close": return wm.close(s, a.id);
    case "max": return wm.toggleMaximize(s, a.id);
    case "move": return wm.move(s, a.id, a.x, a.y);
    case "resize": return wm.resize(s, a.id, a.rect);
    case "snap": return wm.snap(s, a.id, a.to);
    case "area": return wm.setArea(s, a.area);
  }
}

interface Props {
  profile: Profile | null;
  ui: UiSettings;
  onSetting(key: string, value: string): void;
  onFullscreen(on: boolean): void;
  onExit(): void;
  startWith?: string;
  /** The v0.2 prototype (sandbox only): shows the labelled design previews. */
  prototype?: boolean;
  /** Called when XP may have changed (a task was completed), so the profile can refresh. */
  onProgress?(): void;
  /** Derived progression (ranks, recommended task, skills, achievements) and a way to reload it. */
  overview: Overview | null;
  overviewError: string | null;
  reloadOverview(): void;
  onDataReplaced(): void;
}

export function JourneyOS({ profile, ui, onSetting, onFullscreen, onExit, startWith, prototype, onProgress, overview: rawOverview, overviewError, reloadOverview, onDataReplaced }: Props) {
  const desktop = useRef<HTMLDivElement>(null);
  const [state, dispatch] = useReducer(reducer, wm.initial({ w: 1200, h: 700 }));
  const [booting, setBooting] = useState(!ui.reducedMotion);
  const [note, setNote] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());
  const [snapHint, setSnapHint] = useState<"left" | "right" | "max" | null>(null);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [readerTarget, setReaderTarget] = useState<ReaderTarget | null>(null);
  const [libraryKey, setLibraryKey] = useState(0);
  const [studioTarget, setStudioTarget] = useState<StudioTarget | null>(null);
  const [roadmap, setRoadmap] = useState<RoadmapSettings>(DEFAULT_ROADMAP);
  const [currentTask, setCurrentTask] = useState<{ campaignId: string; taskId: string } | null>(null);

  useEffect(() => { api.getSettings().then((s) => setRoadmap(parseRoadmap(s))).catch(() => undefined); }, []);
  // Every screen shows the next step the roadmap schedules (foundation first, then later phases, then the book's later parts).
  const overview = useMemo(() => scheduled(rawOverview, roadmap), [rawOverview, roadmap]);

  useEffect(() => {
    if (!booting) return;
    const t = setTimeout(() => setBooting(false), 1300);
    return () => clearTimeout(t);
  }, [booting]);

  useEffect(() => {
    const el = desktop.current;
    if (!el) return;
    const ro = new ResizeObserver(() => dispatch({ t: "area", area: { w: el.clientWidth, h: el.clientHeight } }));
    ro.observe(el);
    dispatch({ t: "area", area: { w: el.clientWidth, h: el.clientHeight } });
    return () => ro.disconnect();
  }, []);

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);

  const launch = useCallback((app: AppDef) => {
    playSound("click");
    if (app.unavailable) { setNote(app.unavailable); return; }
    setNote(null);
    dispatch({ t: "open", app });
  }, []);

  const openApp = useCallback((id: string) => {
    const app = APPS.find((a) => a.id === id);
    if (app && !app.unavailable) dispatch({ t: "open", app });
  }, []);
  const openReader = useCallback((cid: string, pdfPage?: number) => {
    setCampaignId(cid);
    if (pdfPage) setReaderTarget((t) => ({ page: pdfPage, nonce: (t?.nonce ?? 0) + 1 }));
    else setReaderTarget(null);
    openApp("reader");
  }, [openApp]);
  const onTargetUsed = useCallback((nonce: number) => setReaderTarget((t) => (t && t.nonce === nonce ? null : t)), []);
  const openLibrary = useCallback(() => openApp("library"), [openApp]);
  const openStudio = useCallback((cid: string, taskId: string) => {
    setCampaignId(cid);
    setStudioTarget((t) => ({ taskId, nonce: (t?.nonce ?? 0) + 1 }));
    openApp("studio");
  }, [openApp]);
  const onStudioTargetUsed = useCallback((nonce: number) => setStudioTarget((t) => (t && t.nonce === nonce ? null : t)), []);
  const onTaskOpened = useCallback((c: string, t: string) => setCurrentTask((cur) => (cur && cur.campaignId === c && cur.taskId === t ? cur : { campaignId: c, taskId: t })), []);
  const progressed = useCallback(() => { setLibraryKey((k) => k + 1); onProgress?.(); reloadOverview(); }, [onProgress, reloadOverview]);
  // Roadmap settings are saved first and shown only once the backend accepted them, so the screen never disagrees with the profile.
  const setRoadmapSetting = useCallback((key: string, value: string) => {
    return api.setSetting(key, value)
      .then(() => api.getSettings().then((s) => setRoadmap(parseRoadmap(s))))
      .catch((e) => { setNote(`That setting was not saved: ${errText(e)}`); throw e; });
  }, []);
  // After a save replaced the profile, everything this window manager cached is stale.
  const [dataEpoch, setDataEpoch] = useState(0);
  const dataReplacedHere = useCallback(() => {
    setDataEpoch((n) => n + 1);   // the next overview is a new baseline, not a reward
    onDataReplaced();
    setCampaignId(null); setReaderTarget(null); setStudioTarget(null); setCurrentTask(null);
    api.getSettings().then((s) => setRoadmap(parseRoadmap(s))).catch(() => undefined);
  }, [onDataReplaced]);
  const readTask = useCallback((cid: string, pdfPage: number) => openReader(cid, pdfPage), [openReader]);
  const openEditor = useCallback(() => openApp("editor"), [openApp]);
  const onImported = useCallback((id: string) => { setCampaignId(id); setLibraryKey((k) => k + 1); reloadOverview(); }, [reloadOverview]);

  useEffect(() => {
    const first = APPS.find((a) => a.id === startWith);
    if (first) dispatch({ t: "open", app: first });
  }, [startWith]);

  // The overview is derived from the database, so refresh it when the OS opens (the Today card must not show what was true
  // before the last session) and whenever a window is opened or closed (cheap, and never stale after an import).
  const windowCount = state.windows.length;
  useEffect(() => { reloadOverview(); }, [windowCount, reloadOverview]);

  const active = wm.activeId(state);
  const reward = useReward(rawOverview, dataEpoch);
  const rec = overview?.recommended ?? null;
  const objective = objectiveText(rec);
  const rankInfo = overview?.global;
  /** Take the learner to the earliest outstanding required activity (the same step Continue shows). */
  const goToObjective = useCallback(() => {
    if (!rec) { openApp("continue"); return; }
    if (rec.step === "read") openReader(rec.campaignId, rec.pdfPage);
    else if (rec.step === "watch") openApp("video");
    else openStudio(rec.campaignId, rec.taskId);
  }, [rec, openApp, openReader, openStudio]);

  // keyboard: Ctrl+Tab cycles windows; Alt+arrows snap/maximize/minimize the focused window; Esc on the bare desktop returns to the room
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        const id = wm.nextInCycle(state, e.shiftKey ? -1 : 1);
        if (id) dispatch({ t: "focus", id });
      } else if (e.altKey && active) {
        if (e.key === "ArrowLeft") dispatch({ t: "snap", id: active, to: "left" });
        else if (e.key === "ArrowRight") dispatch({ t: "snap", id: active, to: "right" });
        else if (e.key === "ArrowUp") dispatch({ t: "snap", id: active, to: "max" });
        else if (e.key === "ArrowDown") dispatch({ t: "minimize", id: active });
        else return;
        e.preventDefault();
      } else if (e.key === "Escape" && state.windows.length === 0) {
        onExit(); // Esc only leaves from an empty desktop, so open windows are never lost by accident
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, active, onExit]);

  const startDrag = (e: React.PointerEvent, id: string) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const w = state.windows.find((x) => x.id === id)!;
    dispatch({ t: "focus", id });
    if (w.maximized) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const ox = e.clientX - w.rect.x, oy = e.clientY - w.rect.y;
    const bounds = desktop.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      dispatch({ t: "move", id, x: ev.clientX - ox, y: ev.clientY - oy });
      setSnapHint(wm.snapTarget(state.area, ev.clientX - bounds.left, ev.clientY - bounds.top));
    };
    const cleanup = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("lostpointercapture", cancel);
      setSnapHint(null);
    };
    const up = (ev: PointerEvent) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      const to = wm.snapTarget(state.area, ev.clientX - bounds.left, ev.clientY - bounds.top);
      cleanup();
      if (to) dispatch({ t: "snap", id, to });
    };
    const cancel = () => cleanup();
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("lostpointercapture", cancel);
  };

  const startResize = (e: React.PointerEvent, id: string, edge: "e" | "s" | "se") => {
    e.stopPropagation();
    const w = state.windows.find((x) => x.id === id)!;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY;
    const move = (ev: PointerEvent) => {
      dispatch({ t: "resize", id, rect: {
        ...w.rect,
        w: edge === "s" ? w.rect.w : w.rect.w + (ev.clientX - sx),
        h: edge === "e" ? w.rect.h : w.rect.h + (ev.clientY - sy),
      } });
    };
    const cleanup = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cleanup);
      el.removeEventListener("lostpointercapture", cleanup);
    };
    const up = () => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      cleanup();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cleanup);
    el.addEventListener("lostpointercapture", cleanup);
  };

  const body = (app: string) => {
    if (app === "profile") return <ProfileApp profile={profile} overview={overview} />;
    if (app === "settings") return <SettingsPanel ui={ui} onChange={onSetting} onFullscreen={onFullscreen} onDataReplaced={dataReplacedHere} />;
    if (app === "library") return <LibraryApp campaignId={campaignId} onSelect={setCampaignId} onOpenReader={openReader} onOpenEditor={openEditor} onOpenStudio={openStudio} refreshKey={libraryKey} />;
    if (app === "reader") return campaignId
      ? <ReaderApp key={campaignId} campaignId={campaignId} target={readerTarget} onTargetUsed={onTargetUsed} overview={overview} onChanged={reloadOverview} onOpenApp={openApp} onStart={openStudio} />
      : <div className="app-pad"><h2>Reader</h2><p>Choose a campaign in the Library first.</p><button className="btn" onClick={openLibrary}>Open the Library</button></div>;
    if (app === "continue") return <ContinueApp onOpenReader={openReader} onOpenLibrary={openLibrary} refreshKey={libraryKey} overview={overview} onStart={openStudio} onLessonWatched={reloadOverview} />;
    if (app === "roadmap") return <RoadmapApp overview={overview} error={overviewError} settings={roadmap} onSetting={setRoadmapSetting} onStart={openStudio} onRead={readTask} onChanged={reloadOverview} />;
    if (app === "quests") return <QuestLogApp overview={overview} error={overviewError} onStart={openStudio} onRead={openReader} onChanged={reloadOverview} />;
    if (app === "skills") return <SkillTreeApp overview={overview} error={overviewError} />;
    if (app === "achievements") return <AchievementsApp overview={overview} error={overviewError} />;
    if (app === "video") return <VideoApp overview={overview} error={overviewError} onChanged={reloadOverview} />;
    if (app === "mentor") return <MentorApp overview={overview} error={overviewError} roadmap={roadmap} onStart={openStudio} onRead={readTask} onOpenApp={openApp} onSetting={setRoadmapSetting} />;
    if (app === "shop") return <ShopApp onChanged={reloadOverview} />;
    if (app === "story") return <MyStoryApp />;
    if (app === "browser") return <ResearchApp />;
    if (app === "timer") return <TimerApp overview={overview} current={currentTask} />;
    if (app === "notes") return <NotesApp overview={overview} campaignId={campaignId} onRead={readTask} />;
    if (app === "calendar") return <CalendarApp roadmap={roadmap} />;
    if (app === "analytics") return <AnalyticsApp />;
    if (app === "editor") return <EditorApp onImported={onImported} />;
    if (app === "studio") return <StudioApp objective={objective ? objective.short : null} campaignId={campaignId} target={studioTarget} onTargetUsed={onStudioTargetUsed} onOpenReader={openReader} onOpenLibrary={openLibrary} onProgress={progressed} onTaskOpened={onTaskOpened} />;
    if (app === "terminal") return <TerminalApp current={currentTask} />;
    if (app === "previews") return <PreviewsApp />;
    return null;
  };

  return (
    <div className="os" role="application" aria-label="Journey OS">
      {booting && (
        <div className="os-boot" aria-live="polite">
          <div className="boot-logo">JOURNEY&nbsp;OS</div>
          <div className="boot-bar"><i /></div>
          <div className="muted">Starting your workspace</div>
        </div>
      )}
      <div className="desktop" ref={desktop} onPointerDown={(e) => { if (e.target === e.currentTarget) setNote(null); }}>
        <nav className="icons" aria-label="Apps">
          {GROUPS.map((g) => (
            <div key={g.id} className={`icon-group g-${g.id}`} role="group" aria-label={g.title}>
              <div className="group-head">{g.title}</div>
              <div className="group-items">
                {APPS.filter((a) => (a.group ?? "workshop") === g.id && (prototype || a.id !== "previews")).map((a) => (
                  <button key={a.id} className={`icon ${a.unavailable ? "off" : ""}`} onClick={() => launch(a)} onDoubleClick={() => launch(a)}
                    aria-disabled={a.unavailable ? true : undefined} title={a.unavailable ?? `Open ${a.title}`}>
                    <span className="glyph"><Icon name={a.id} size={g.id === "study" ? 30 : 24} /></span>
                    <span>{a.title}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <aside className="today" data-testid="today-card" aria-label="Today">
          <div className="today-rank">
            <span className="eyebrow">Rank {rankInfo?.rank ?? 1}</span>
            <span className="today-xp">{rankInfo?.xp ?? 0} XP{rankInfo?.nextAtXp != null ? ` / ${rankInfo.nextAtXp}` : ""}</span>
          </div>
          <div className="meter" role="progressbar" aria-label="Progress to the next rank" aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={rankInfo?.nextAtXp ? Math.round(Math.min(1, rankInfo.xp / rankInfo.nextAtXp) * 100) : 100}><i style={{ width: `${rankInfo?.nextAtXp ? Math.min(100, (rankInfo.xp / rankInfo.nextAtXp) * 100) : 100}%` }} /></div>
          <div className="eyebrow">Current objective</div>
          <p className="today-obj" data-testid="today-objective">{objective ? objective.long : "Install a campaign in the Library to begin."}</p>
          {overview?.recommended && (() => {
            const r = overview.recommended; const u = r.unit;
            const steps: Array<[string, string, boolean, string]> = [
              ["read", "Read", u.readingDone, u.readingDone ? "done" : "to do"],
              ["watch", "Watch", u.videosRequired === 0 || u.videosDone + u.videosDeferred >= u.videosRequired, u.videosRequired ? `${u.videosDone}/${u.videosRequired}` : "none"],
              ["practice", "Practise", u.challengesComplete, u.challengesRequired ? `${u.challengesDone}/${u.challengesRequired}` : "none"],
            ];
            // a supplementary lesson is due: the required steps are all done, so it gets its own current entry (V2-R5.6 review)
            if (r.stepSupplementary) steps.push(["extra", "Extra", false, `${u.supplementaryDone}/${u.supplementaryTotal}`]);
            const now = r.stepSupplementary ? "extra" : r.step;
            return (
              <ol className="unit-track" aria-label={`Chapter ${r.chapterNumber} steps`} data-testid="unit-track">
                {steps.map(([k, label, done, n]) => (
                  <li key={k} className={`${done ? "done" : ""} ${now === k ? "now" : ""}`} aria-current={now === k ? "step" : undefined}>
                    <span className="ut-pip">{done ? <Icon name="check" size={12} /> : null}</span><span className="ut-label">{label}</span><span className="ut-n">{n}</span>
                  </li>
                ))}
              </ol>
            );
          })()}
          <button className="btn primary" onClick={goToObjective} data-testid="today-go"><Icon name="arrow" size={16} /> {objective ? `${objective.verb} now` : "Open the Library"}</button>
        </aside>
        {note && <div className="note" role="status">{note} <button className="link" onClick={() => setNote(null)}>Dismiss</button></div>}
        {snapHint && <div className={`snap-hint ${snapHint}`} />}
        {state.windows.map((w) => (
          <section key={w.id} className={`win ${w.id === active ? "active" : ""}`} hidden={w.minimized} aria-label={w.title}
            style={{ left: w.rect.x, top: w.rect.y, width: w.rect.w, height: w.rect.h, zIndex: w.z }}
            onPointerDown={() => dispatch({ t: "focus", id: w.id })}>
            <header className="titlebar" onPointerDown={(e) => startDrag(e, w.id)} onDoubleClick={() => dispatch({ t: "max", id: w.id })}>
              <Icon name={w.app} size={16} className="title-ico" />
              <span className="title">{w.title}</span>
              <button aria-label="Minimize" title="Minimize (Alt+Down)" onClick={() => dispatch({ t: "minimize", id: w.id })}><Icon name="min" size={16} /></button>
              <button aria-label={w.maximized ? "Restore" : "Maximize"} title="Maximize (Alt+Up)" onClick={() => dispatch({ t: "max", id: w.id })}><Icon name={w.maximized ? "restore" : "max"} size={16} /></button>
              <button aria-label="Close" className="close" onClick={() => dispatch({ t: "close", id: w.id })}><Icon name="close" size={16} /></button>
            </header>
            <div className="win-body" tabIndex={0} role="region" aria-label={`${w.title} content`}>{body(w.app)}</div>
            {!w.maximized && (<>
              <div className="rz e" onPointerDown={(e) => startResize(e, w.id, "e")} />
              <div className="rz s" onPointerDown={(e) => startResize(e, w.id, "s")} />
              <div className="rz se" onPointerDown={(e) => startResize(e, w.id, "se")} />
            </>)}
          </section>
        ))}
      </div>
      {reward.event && <RewardCard event={reward.event} onClose={reward.dismiss} overview={rawOverview} reducedMotion={ui.reducedMotion} />}
      <footer className="taskbar">
        <button className="room-btn" onClick={onExit} title="Back to the room (Esc)"><Icon name="room" size={16} /> Room</button>
        <button className="objective" onClick={goToObjective} data-testid="objective-chip" title={objective ? `Current objective: ${objective.long}. Click to go there.` : "No objective yet"}
          aria-label={objective ? `Objective ${objective.short}. Activate to go there.` : "Objective Nothing yet"}>
          <span className="eyebrow">Objective</span>{" "}<span className="obj-text">{objective ? objective.short : "Nothing yet"}</span>
        </button>
        <div className="tasks">
          {state.windows.map((w) => (
            <button key={w.id} className={`task ${w.id === active ? "on" : ""} ${w.minimized ? "min" : ""}`}
              onClick={() => dispatch({ t: w.id === active ? "minimize" : "focus", id: w.id })}><Icon name={w.app} size={14} className="task-ico" />{w.title}</button>
          ))}
        </div>
        {rankInfo && (
          <div className="tb-rank" title={`Rank ${rankInfo.rank}: ${rankInfo.xp} XP${rankInfo.nextAtXp != null ? ` of ${rankInfo.nextAtXp} for the next rank` : ""}`}>
            <span className="eyebrow">Rank {rankInfo.rank}</span>
            <span className="tb-meter"><i style={{ width: `${rankInfo.nextAtXp ? Math.min(100, (rankInfo.xp / rankInfo.nextAtXp) * 100) : 100}%` }} /></span>
          </div>
        )}
        <div className="clock" title={now.toDateString()}>{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div>
      </footer>
    </div>
  );
}
