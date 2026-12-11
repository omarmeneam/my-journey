import { api, type UiSettings } from "../api";
import { AMBIENCES, TRACKS, auditionAmbience, auditionTrack } from "../audio";
import { SavesSection } from "./SavesSection";
import { ShortcutSection } from "./ShortcutSection";

interface Props {
  ui: UiSettings;
  onChange(key: string, value: string): void;
  onFullscreen(on: boolean): void;
  /** Called after a save replaced the profile, so everything shown is reloaded. */
  onDataReplaced(): void;
}

export function SettingsPanel({ ui, onChange, onFullscreen, onDataReplaced }: Props) {
  const bool = (key: string, label: string, value: boolean, help?: string) => (
    <label className="row">
      <input type="checkbox" checked={value} onChange={(e) => onChange(key, String(e.target.checked))} />
      <span>{label}{help && <small className="muted"> {help}</small>}</span>
    </label>
  );
  return (
    <div className="app-pad settings">
      <h2>Display</h2>
      <label className="row">
        <input type="checkbox" checked={ui.fullscreen} onChange={(e) => onFullscreen(e.target.checked)} />
        <span>Fullscreen <small className="muted">(F11 toggles it any time)</small></span>
      </label>
      <label className="row col">
        <span>Interface size: {Math.round(ui.scale * 100)}%</span>
        <input type="range" min="0.8" max="1.6" step="0.05" value={ui.scale} onChange={(e) => onChange("ui.scale", e.target.value)} />
      </label>
      {bool("ui.highContrast", "High contrast", ui.highContrast)}
      {bool("ui.reducedMotion", "Reduced motion", ui.reducedMotion, "(no camera zoom, no bobbing or falling rain)")}
      {bool("ui.rain", "Rain at the window", ui.rain)}
      {bool("ui.legacyRoom", "Recovery: use the old v0.1 room", ui.legacyRoom, "(only if the new studio misbehaves; takes effect after a restart)")}
      <h2>Sound</h2>
      {bool("audio.muted", "Mute everything", ui.muted)}
      {bool("ui.quietMode", "Quiet mode", ui.quietMode, "(no sound effects at all)")}
      {([["audio.master", "Master volume", ui.masterVolume], ["audio.music", "Music", ui.musicVolume], ["audio.ambience", "Ambience (rain, room tone)", ui.ambienceVolume], ["audio.effects", "Effects", ui.effectsVolume]] as const).map(([k, label, v]) => (
        <label className="row col" key={k}>
          <span>{label}: {Math.round(v * 100)}%</span>
          <input type="range" min="0" max="1" step="0.05" value={v} onChange={(e) => onChange(k, e.target.value)} aria-label={label} />
        </label>
      ))}
      <p className="muted small">Room music plays in the studio and focus music while Journey OS is open (not in the old recovery room). Mute, Quiet mode and the volumes above apply. The music is original and synthesised. Room ambience can be the synthesised rain (default) or one of three real field recordings (CC0 / public domain, Wikimedia Commons; see Licences). Whether any of it is enjoyable is for you to judge, so audition it here.</p>
      {(["room", "focus"] as const).map((kind) => (
        <div className="row wrap" key={kind}>
          <label>{kind === "room" ? "Room music" : "Focus music"}{" "}
            <select value={kind === "room" ? ui.roomTrack : ui.focusTrack} onChange={(e) => onChange(kind === "room" ? "audio.roomTrack" : "audio.focusTrack", e.target.value)}>
              <option value="auto">Rotate through all three</option>
              {TRACKS[kind].map((t, i) => <option key={t.file} value={String(i + 1)}>{i + 1}. {t.name}</option>)}
            </select>
          </label>
          {TRACKS[kind].map((t, i) => <button key={t.file} className="btn small ghost" onClick={() => auditionTrack(kind, i + 1)} aria-label={`Play ${kind} track ${i + 1}: ${t.name}`}>▶ {i + 1}</button>)}
        </div>
      ))}
      <div className="row wrap">
        <label>Room ambience{" "}
          <select value={ui.ambienceTrack} onChange={(e) => onChange("audio.ambienceTrack", e.target.value)} data-testid="ambience-select">
            {AMBIENCES.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {AMBIENCES.map((a, i) => <button key={a.id} className="btn small ghost" onClick={() => auditionAmbience(a.id)} aria-label={`Play room ambience ${i + 1}: ${a.name}`}>▶ {i + 1}</button>)}
      </div>
      <SavesSection onReplaced={onDataReplaced} />
      <ShortcutSection />
      <h2>Application</h2>
      <button className="btn danger" onClick={() => void api.quit()}>Quit My Journey</button>
    </div>
  );
}
