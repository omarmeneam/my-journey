import Phaser from "phaser";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { RoomScene, type RoomCallbacks, type RoomOptions } from "./room/RoomScene";
import { StudioScene, type StudioDef } from "./room/StudioScene";
import type { InteractableId, LocationId } from "./room/layout";

export interface RoomHandle {
  returnFromPc(): void;
  sleep(): void;
  wake(): void;
  travel(to: LocationId): void;
  /** Sandbox prototype only: show a workstation stage without earning it (null = follow real progress). */
  previewStage(n: number | null): void;
  /** Use an object as if it were clicked (the prompt plate's click). */
  interact(id: InteractableId): void;
}

interface Props { callbacks: RoomCallbacks; options: RoomOptions; hourOverride: number | null; inputEnabled: boolean; studio?: StudioDef | null }

export const RoomHost = forwardRef<RoomHandle, Props>(function RoomHost({ callbacks, options, hourOverride, inputEnabled, studio }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<Phaser.Game | null>(null);
  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;
  const suspended = useRef(false);
  const optRef = useRef(options);
  optRef.current = options;

  const scene = () => game.current?.scene.getScene(studio ? "studio" : "room") as (RoomScene | StudioScene) | undefined;

  useEffect(() => {
    if (!host.current) return;
    const stable: RoomCallbacks = {
      onHover: (id: InteractableId | null, x, y) => cbRef.current.onHover(id, x, y),
      onInteract: (id) => cbRef.current.onInteract(id),
      onBoot: () => cbRef.current.onBoot(),
      onTravel: (to: LocationId) => cbRef.current.onTravel(to),
      onSound: (k) => cbRef.current.onSound(k),
      onPrompt: (p) => cbRef.current.onPrompt?.(p),
    };
    const g = new Phaser.Game({
      type: Phaser.AUTO,
      parent: host.current,
      backgroundColor: "#0e0b16",
      pixelArt: true,
      roundPixels: true,
      scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
      scene: [],
      audio: { noAudio: true },
      // 30 frames a second is plenty for a slow pixel-art room and halves the cost of leaving it open (measured in M8)
      fps: { target: 30, limit: 30 },
    });
    game.current = g;
    if (studio) g.scene.add("studio", StudioScene, true, { cb: stable, opts: optRef.current, hourOverride, def: studio });
    else g.scene.add("room", RoomScene, true, { cb: stable, opts: optRef.current, hourOverride });
    if (import.meta.env.VITE_TEST === "1") {
      const s = () => g.scene.getScene(studio ? "studio" : "room") as RoomScene | StudioScene;
      (window as unknown as { __journey: unknown }).__journey = {
        state: () => s().debugState(),
        goTo: (id: InteractableId) => s().debugGoTo(id),
        setHour: (h: number | null) => s().setHourOverride(h),
        previewStage: (n: number | null) => { const sc = s(); if ("setStagePreview" in sc) sc.setStagePreview(n); },
        walkTo: (x: number, y: number) => { const sc = s(); if ("debugWalkTo" in sc) sc.debugWalkTo(x, y); },
        camera: (zoom: number | null, x?: number, y?: number, z?: number) => { const sc = s(); if ("debugCamera" in sc) sc.debugCamera(zoom, x, y, z); },
        /** decoded size of every loaded texture (RGBA, 4 bytes a pixel): what the room asks the GPU to hold (V2-R5 profiling) */
        textureBytes: () => { let n = 0, k = 0; for (const key of g.textures.getTextureKeys()) for (const src of g.textures.get(key).source) { n += src.width * src.height * 4; k++; } return { bytes: n, sources: k }; },
        /** pause or resume only the room's render loop, to measure what it costs (V2-R5 profiling) */
        loop: (on: boolean) => (on ? g.loop.wake() : g.loop.sleep()),
      };
    }
    const onVis = () => (document.hidden || suspended.current ? g.loop.sleep() : g.loop.wake());
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      g.destroy(true);
      game.current = null;
    };
    // The game is created once; later option changes go through setOptions below.
  }, []);

  useEffect(() => { scene()?.setOptions(options); }, [options]);
  useEffect(() => { scene()?.setHourOverride(hourOverride); }, [hourOverride]);
  useEffect(() => { scene()?.setInputEnabled(inputEnabled); }, [inputEnabled]);

  useImperativeHandle(ref, () => ({
    returnFromPc: () => scene()?.returnFromPc(),
    travel: (to) => scene()?.travel(to),
    previewStage: (n) => { const sc = scene(); if (sc && "setStagePreview" in sc) sc.setStagePreview(n); },
    interact: (id) => { const sc = scene(); if (sc && "promptInteract" in sc) sc.promptInteract(id); else if (sc && "debugGoTo" in sc) sc.debugGoTo(id); },
    sleep: () => { suspended.current = true; game.current?.loop.sleep(); },
    wake: () => { suspended.current = false; if (!document.hidden) game.current?.loop.wake(); },
  }));

  return <div ref={host} className={studio ? "room-host studio" : "room-host"} data-testid="room-host" />;
});
