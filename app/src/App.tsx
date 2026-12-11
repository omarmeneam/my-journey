import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, inTauri, parseSettings, type Profile, type UiSettings } from "./api";
import { configureAudio, playSound, setMood } from "./audio";
import { JourneyOS } from "./JourneyOS";
import { useOverview } from "./progress/useOverview";
import { RoomHost, type RoomHandle } from "./RoomHost";
import { fetchStudioDef, type StudioDef } from "./room/StudioScene";
import { objectiveText } from "./ui/objective";

/** Verb shown on the interaction prompt above an object the avatar is standing at. */
/** Above this screen y the interaction prompt would sit under the top HUD (rank card, sandbox banner): it is drawn just below that band, under its object, instead. */
const PROMPT_MIN_Y = 96;
const PROMPT_VERB: Record<InteractableId, string> = {
  pc: "Use the PC", bookshelf: "Browse the shelf", whiteboard: "Open the roadmap", clock: "Check the time", trophies: "View trophies", door: "Door", mentor: "Talk to ORA", rack: "Check the rack", bench: "Use the bench", locker: "Open the locker",
};
import { SettingsPanel } from "./apps/SettingsApp";
import { homelabLockedNote, homelabUnlocked, labLook } from "./engine/world";
import { INTERACTABLES, type InteractableId, type LocationId } from "./room/layout";
import type { RoomCallbacks } from "./room/RoomScene";

const STORY = [
  "Rain on the window. A desk lamp. A blank desktop. This is where it starts.",
  "You come from a lot of places: classes, side projects, a company of your own. All of that is real and it keeps its own wall. But at this desk the score starts at zero.",
  "Nobody hands out rank here. You earn it by building things that run, reading until it makes sense, and fixing what breaks.",
  "One book. One small project. One day at a time. Sit down at the PC when you are ready.",
];

function Intro({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const last = i === STORY.length - 1;
  return (
    <div className="intro" role="dialog" aria-label="Welcome">
      <div className="intro-card">
        <p className="intro-text">{STORY[i]}</p>
        <div className="intro-actions">
          <button className="btn ghost" onClick={onDone}>Skip</button>
          <span className="muted">{i + 1} / {STORY.length}</span>
          <button className="btn" autoFocus onClick={() => (last ? onDone() : setI(i + 1))}>{last ? "Begin" : "Next"}</button>
        </div>
      </div>
    </div>
  );
}

/** The prototype runs on a throwaway profile: install its synthetic campaign (and book) so the guided loop has something real to guide. */
let seedOnce: Promise<void> | null = null;   // StrictMode runs the mount effect twice: seed the throwaway profile once
async function seedPrototype(bookPath: string | null) {
  const have = await api.listCampaigns();
  if (!have.some((c) => c.id === "prototype-academy")) {
    const r = await fetch(`${import.meta.env.BASE_URL}prototype/campaign.json`);
    await api.importCampaign(await r.text());
  }
  if (bookPath) await api.debugRegisterBook("prototype-academy", "Prototype Academy (synthetic book)", bookPath);
}

export default function App() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ui, setUi] = useState<UiSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intro, setIntro] = useState(false);
  const [os, setOs] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tip, setTip] = useState<{ id: InteractableId; x: number; y: number } | null>(null);
  const [prompt, setPrompt] = useState<{ id: InteractableId; x: number; y: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [sandbox, setSandbox] = useState(false);
  const [prototype, setPrototype] = useState(false);   // sandbox + MYJOURNEY_PROTOTYPE: synthetic campaign and Design Previews
  const [roomNote, setRoomNote] = useState<string | null>(null);   // why the v0.1 recovery room is showing, if it is
  const [stagePreview, setStagePreview] = useState<number | null>(null);
  // undefined = mode not known yet; null = the v0.1 room; a definition = the v0.2 prototype studio
  const [studio, setStudio] = useState<StudioDef | null | undefined>(undefined);
  const [osStart, setOsStart] = useState<string | undefined>(undefined);
  const [progressKey, setProgressKey] = useState(0);
  const { overview, error: overviewError, reload: reloadOverview } = useOverview(progressKey);
  const overviewRef = useRef(overview);
  overviewRef.current = overview;
  const room = useRef<RoomHandle>(null);
  const hudObjective = useMemo(() => objectiveText(overview?.recommended ?? null), [overview]);
  const studioRef = useRef<StudioDef | null | undefined>(undefined);
  studioRef.current = studio;
  const [roomLocation, setLocation] = useState<LocationId>("study");
  const reducedMotion = ui?.reducedMotion ?? false;
  const rain = ui?.rain ?? true;
  const tier = overview?.tier.tier ?? 1;
  const books = useMemo(() => (overview?.shelf ?? []).filter((s) => s.completed).length, [overview]);
  // keep the last known look while the overview reloads, so the room does not flash back to the starter look
  const lastEquipped = useRef<Record<string, string> | undefined>(undefined);
  if (overview?.equipped) lastEquipped.current = overview.equipped;
  const equipped = lastEquipped.current;
  const look = useMemo(() => ({ accent: equipped?.accent, rug: equipped?.rug, wrist: equipped?.wrist, hand: equipped?.hand, desk: equipped?.desk }), [equipped]);
  const homelab = homelabUnlocked(overview?.achievements ?? []);
  const skills = overview?.skills;
  const lab = useMemo(() => labLook(skills ?? []), [skills]);
  const world = useMemo(() => ({ lab }), [lab]);
  const trophies = useMemo(() => (overview?.achievements ?? []).filter((a) => a.unlocked).length, [overview]);
  const activity = overview?.recommended?.step ?? null;
  const roomOptions = useMemo(() => ({ reducedMotion, rain, tier, books, trophies, look, world, activity }), [reducedMotion, rain, tier, books, trophies, look, world, activity]);
  const hourOverride = useMemo(() => {
    if (!import.meta.env.DEV) return null;
    const h = new URLSearchParams(location.search).get("hour");
    return h === null ? null : Number(h);
  }, []);

  useEffect(() => {
    if (!inTauri) { setError("My Journey must run inside its desktop app (npm run tauri dev, or the installed app)."); return; }
    // The v0.2 studio is the room in every mode. Only the synthetic campaign, the stage-preview buttons and Design Previews are sandbox-only.
    // The v0.1 room stays as a recovery path: it is used when the owner turns it on in Settings (ui.legacyRoom) or when the studio cannot load,
    // and in that second case a banner says so (it never switches silently).
    Promise.all([api.appMode(), api.getSettings()]).then(([m, s]) => {
      setSandbox(m.sandbox);
      setPrototype(m.prototype);
      if (m.prototype) void (seedOnce ??= seedPrototype(m.prototypeBook)).then(() => setProgressKey((k) => k + 1)).catch((e) => setToast(`Could not set up the prototype campaign: ${e}`));
      if (s["ui.legacyRoom"] === "true") { setStudio(null); setRoomNote("Recovery mode: the v0.1 room is on (Settings > Display). Turn it off and restart to return to the new studio."); return; }
      fetchStudioDef().then(setStudio).catch((e) => { setStudio(null); setRoomNote(`The new studio room could not load (${e}). The old v0.1 room is shown as a recovery fallback. Please restart; if this stays, see docs/RELEASE_NOTES.md (Recovery).`); });
    }).catch((e) => { setStudio(null); setRoomNote(`The app mode could not be read (${e}). The old v0.1 room is shown as a recovery fallback.`); });
    Promise.all([api.getProfile(), api.getSettings(), api.isFullscreen()])
      .then(([p, s, fs]) => { setProfile(p); setUi({ ...parseSettings(s), fullscreen: fs }); setIntro(!p.firstRunDone); })
      .catch((e) => setError(String(e)));
  }, []);

  // apply display and audio settings
  useEffect(() => {
    if (!ui) return;
    document.documentElement.style.setProperty("--ui-scale", String(ui.scale));
    document.documentElement.classList.toggle("hc", ui.highContrast);
    document.documentElement.classList.toggle("rm", ui.reducedMotion);
    configureAudio({ volume: ui.masterVolume, music: ui.musicVolume, ambience: ui.ambienceVolume, effects: ui.effectsVolume, muted: ui.muted, quiet: ui.quietMode, roomTrack: ui.roomTrack, focusTrack: ui.focusTrack, ambienceTrack: ui.ambienceTrack });
  }, [ui]);

  const setSetting = useCallback((key: string, value: string) => {
    setUi((cur) => {
      if (!cur) return cur;
      const b = value === "true";
      const next: Record<string, () => UiSettings> = {
        "audio.master": () => ({ ...cur, masterVolume: Number(value) }),
        "audio.music": () => ({ ...cur, musicVolume: Number(value) }),
        "audio.ambience": () => ({ ...cur, ambienceVolume: Number(value) }),
        "audio.effects": () => ({ ...cur, effectsVolume: Number(value) }),
        "audio.roomTrack": () => ({ ...cur, roomTrack: value }),
        "audio.focusTrack": () => ({ ...cur, focusTrack: value }),
        "audio.ambienceTrack": () => ({ ...cur, ambienceTrack: value }),
        "audio.muted": () => ({ ...cur, muted: b }),
        "ui.quietMode": () => ({ ...cur, quietMode: b }),
        "ui.reducedMotion": () => ({ ...cur, reducedMotion: b }),
        "ui.rain": () => ({ ...cur, rain: b }),
        "ui.highContrast": () => ({ ...cur, highContrast: b }),
        "ui.scale": () => ({ ...cur, scale: Number(value) }),
        "display.fullscreen": () => ({ ...cur, fullscreen: b }),
      };
      return next[key]?.() ?? cur;
    });
    if (key !== "display.fullscreen") {
      api.setSetting(key, value).catch((e) => {
        setToast(`Could not save that setting (${e}). Showing the saved value again.`);
        api.getSettings().then((s) => setUi(parseSettings(s))).catch(() => undefined);
      });
    }
  }, []);

  const setFullscreenMode = useCallback((on: boolean) => {
    api.setFullscreen(on)
      .then(() => setSetting("display.fullscreen", String(on)))
      .catch((e) => setToast(`Could not change the display mode: ${e}`));
  }, [setSetting]);

  const toggleFullscreen = useCallback(() => {
    if (ui) setFullscreenMode(!ui.fullscreen);
  }, [ui, setFullscreenMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F11") { e.preventDefault(); toggleFullscreen(); }
      else if (e.ctrlKey && e.key.toLowerCase() === "q") { e.preventDefault(); void api.quit(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleFullscreen]);

  // The prototype has room music while you stand in the room and focus music while Journey OS is open (v0.1 mode stays silent apart from effects).
  useEffect(() => { setMood(studio ? (os ? "focus" : "room") : "off"); }, [studio, os]);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4200); return () => clearTimeout(t); }, [toast]);

  const callbacks: RoomCallbacks = useMemo(() => ({
    onHover: (id, x, y) => setTip(id ? { id, x, y } : null),
    onPrompt: (p) => setPrompt(p),
    onInteract: (id) => {
      const ov = overviewRef.current;
      if (id === "bookshelf") {
        const done = ov?.shelf.filter((s) => s.completed).length ?? 0;
        const slot = ov?.shelf[0];
        setToast(done > 0 ? `${done} book${done === 1 ? "" : "s"} on the shelf.` : slot
          ? `Your shelf is empty. A book is added when every required task in it is completed and checked: ${slot.title} is at ${slot.tasksDone} of ${slot.tasksRequired}${slot.tasksPendingContent ? ` (${slot.tasksPendingContent} more tasks are not verified yet)` : ""}.`
          : "Your shelf is empty. Every book you genuinely complete adds one. Install a campaign in the Library to start.");
      } else if (id === "whiteboard" || id === "trophies" || id === "clock" || id === "mentor") {
        setOsStart(id === "whiteboard" ? "roadmap" : id === "trophies" ? "achievements" : id === "clock" ? "timer" : "mentor");
        setOs(true);
        room.current?.sleep();
      } else if (id === "door") {
        if (studioRef.current) setToast("The Homelab is not in the new studio yet; it returns in a later update. Your Homelab progress is kept (the v0.1 recovery room in Settings still has it).");
        else if (homelabUnlocked(ov?.achievements ?? [])) room.current?.travel("homelab");
        else setToast(homelabLockedNote(ov?.achievements ?? []));
      } else if (id === "rack") {
        setToast(labLook(ov?.skills ?? []).networking ? "The racks hold the gear for the networking skill you have started." : "The racks are empty. Networking hardware appears once you start a networking skill; no networking campaign is installed yet.");
      } else if (id === "bench") {
        setToast("The workbench is clear. Hardware projects need a campaign that has them; none is installed yet.");
      } else if (id === "locker") {
        setToast(labLook(ov?.skills ?? []).security ? "The locker is open: a security skill has been started." : "The locker is locked. The security lab opens once you start a security skill; no security campaign is installed yet.");
      } else setToast(INTERACTABLES[id].unavailable ?? INTERACTABLES[id].label);
    },
    onBoot: () => { setOsStart(undefined); setOs(true); room.current?.sleep(); },
    onSound: (k) => playSound(k),
    onTravel: (to) => { setLocation(to); setToast(to === "homelab" ? "The Homelab. The door back to the study is where you came in." : "Back in the study."); },
  }), []);

  const exitOs = useCallback(() => {
    setOs(false);
    setOsStart(undefined);
    room.current?.wake();
    room.current?.returnFromPc();
    void api.getProfile().then(setProfile).catch(() => undefined);
    setProgressKey((k) => k + 1);
  }, []);

  /** A save replaced the profile: reload everything that was derived from the old one. */
  const dataReplaced = useCallback(() => {
    void reloadOverview();   // at once: any overview request started before the import is now stale and is dropped
    Promise.all([api.getProfile(), api.getSettings()])
      .then(([p, s]) => { setProfile(p); setUi((cur) => ({ ...parseSettings(s), fullscreen: cur?.fullscreen ?? false })); })
      .catch((e) => setToast(`Could not reload after the import: ${e}`));
    setProgressKey((k) => k + 1);
  }, [reloadOverview]);

  if (error) return <main className="fatal"><h1>My Journey</h1><p>{error}</p></main>;
  if (!ui) return <main className="fatal"><p>Loading…</p></main>;

  return (
    <>
      {studio !== undefined && <RoomHost ref={room} callbacks={callbacks} options={roomOptions} hourOverride={hourOverride} inputEnabled={!os && !intro && !settingsOpen} studio={studio} />}
      {!os && !intro && (
        <>
          <div className="hud" role="toolbar" aria-label="Room controls">
            <button className="btn small" onClick={() => setSettingsOpen(true)}>Settings</button>
            <button className="btn small" onClick={toggleFullscreen}>{ui.fullscreen ? "Windowed (F11)" : "Fullscreen (F11)"}</button>
            <button className="btn small danger" onClick={() => void api.quit()}>Quit</button>
          </div>
          {sandbox && studio && (
            <div className="stage-preview" role="group" aria-label="Preview workstation stage (sandbox only)" data-testid="stage-preview">
              <span>Preview stage · sandbox only</span>
              {[1, 2, 3].map((n) => <button key={n} className={`btn small ${stagePreview === n ? "on" : ""}`} aria-pressed={stagePreview === n} onClick={() => { setStagePreview(n); room.current?.previewStage(n); }}>{n === 1 ? "Early" : n === 2 ? "Established" : "Advanced"}</button>)}
              <button className="btn small ghost" onClick={() => { setStagePreview(null); room.current?.previewStage(null); }}>Real progress</button>
            </div>
          )}
          {studio && (
            <button className="hud-status" data-testid="hud-status" onClick={() => { setOsStart(undefined); setOs(true); room.current?.sleep(); }}
              title="Open Journey OS">
              <span className="eyebrow">Rank {overview?.global.rank ?? 1} · {overview?.global.xp ?? 0}{overview?.global.nextAtXp != null ? ` / ${overview.global.nextAtXp}` : ""} XP{" "}</span>
              <span className="hs-meter"><i style={{ width: `${overview?.global.nextAtXp ? Math.min(100, (overview.global.xp / overview.global.nextAtXp) * 100) : 100}%` }} /></span>
              <span className="hs-obj">{hudObjective ? hudObjective.short : "Open the Library to begin"}</span>
            </button>
          )}
          <div className="hint">WASD / arrows or click to move &nbsp;·&nbsp; Q to select an object &nbsp;·&nbsp; E to interact</div>
          {prompt && !os && !settingsOpen && (
            <button className={prompt.y < PROMPT_MIN_Y ? "prompt below" : "prompt"} data-testid="prompt" style={{ left: Math.min(Math.max(prompt.x, 90), innerWidth - 90), top: Math.max(prompt.y, PROMPT_MIN_Y) }} onClick={() => room.current?.interact(prompt.id)}
              aria-label={`${PROMPT_VERB[prompt.id]} (E)`}>
              <kbd>E</kbd><span>{PROMPT_VERB[prompt.id]}</span>
            </button>
          )}
          {tip && tip.id !== prompt?.id && <div className="tip" data-testid="tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>{tip.id === "door" ? (roomLocation === "homelab" ? "Door back to the study" : homelab ? "Door to the Homelab" : "Door (locked)") : <><b>{INTERACTABLES[tip.id].label}</b><span className="tip-act"><kbd>E</kbd> or click: {PROMPT_VERB[tip.id].toLowerCase()}</span></>}</div>}
        </>
      )}
      {sandbox && <div className="sandbox-banner" role="note" data-testid="sandbox-banner">SANDBOX PROFILE: a throwaway test profile. Nothing here touches your real progress.</div>}
      {toast && !os && <div className="toast" role="status">{toast}</div>}
      {settingsOpen && (
        <div className="modal" role="dialog" aria-label="Settings">
          <div className="modal-card">
            <SettingsPanel ui={ui} onChange={setSetting} onFullscreen={setFullscreenMode} onDataReplaced={dataReplaced} />
            <button className="btn" onClick={() => setSettingsOpen(false)}>Close</button>
          </div>
        </div>
      )}
      {intro && <Intro onDone={() => { setIntro(false); api.completeFirstRun().catch((e) => setToast(`Could not record that you saw the intro (${e}).`)); }} />}
      {roomNote && !os && <div className="sandbox-banner" role="alert" data-testid="room-fallback-note">{roomNote}</div>}
      {os && <JourneyOS prototype={prototype} startWith={osStart} overview={overview} overviewError={overviewError} reloadOverview={reloadOverview} onDataReplaced={dataReplaced} onProgress={() => { api.getProfile().then(setProfile).catch(() => {}); }} profile={profile} ui={ui} onSetting={setSetting} onFullscreen={setFullscreenMode} onExit={exitOs} />}
    </>
  );
}
