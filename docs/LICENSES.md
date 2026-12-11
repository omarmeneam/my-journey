# License and provenance inventory

Updated at every dependency or asset addition. Direct dependencies only; transitive licenses are checked at M8 with `cargo` and `npm` license tooling.

| Component | Version | License | Notes |
|---|---|---|---|
| Tauri / @tauri-apps/api / cli | 2.13 | MIT or Apache-2.0 | |
| React / react-dom | 19.3.1 | MIT | |
| Vite / @vitejs/plugin-react / Vitest | 8.4.1 / 6.3.1 / 5.1.2 | MIT | dev only |
| TypeScript | 5.9.3 | Apache-2.0 | dev only |
| ESLint / typescript-eslint | 10.16 / 8.74 | MIT | dev only |
| Rust toolchain | 1.100.1 | MIT or Apache-2.0 | |
| Default Tauri app icons (`src-tauri/icons`) | generated | Tauri project, MIT/Apache-2.0 | **Placeholder; replaced by original icon before release (M4)** |

Art assets: none yet. Planned: original programmatic pixel art (generator in `tools/art`); any third-party asset must be CC0/OFL or equivalent and logged here with source URL and license text before use.
Book content: the owner's personal PDF is referenced locally and never committed or redistributed.

## v0.2 art pipeline (added 2026-12-07)
| Component | Use | Licence | Notes |
|---|---|---|---|
| Blender 4.5.17 LTS (portable, `C:\Journey\My Journey Data\_tools`) | Offline rendering and scripted modelling, development only, not shipped | GPL-3.0 (tool) | zip SHA-256 `282b9bfc14065d6341c0d70d83992f80bde09d99e0099bff260c94bbec93803d` from download.blender.org |
| Poly Haven models and textures | Props and surface materials baked into rendered sprites | CC0 1.0 | Each asset, author and file hash in `tools/art3d/sources.lock.json`; the rendered sprites are derivative art, the source files are not distributed |
| Scripted props, screens, avatar | Original | Owner's project | `tools/art3d/scripts` |
| Fonts: IBM Plex Sans, IBM Plex Sans Condensed, JetBrains Mono (npm `@fontsource/*` 5.x, Latin subsets, bundled by Vite) | UI, headings, code | SIL OFL 1.1 | Added in V2. Each package carries its own OFL text in `node_modules`; no font is loaded from the network. |
| Journey OS icon set (`app/src/ui/icons.tsx`) | 21 app icons and interface glyphs | Original, owner's project | Drawn for this project as plain SVG shapes; no third-party artwork. |
| Desktop wallpaper (`app/public/os/wallpaper.webp`) | Journey OS background | Original, owner's project | Procedural (`tools/art3d/scripts/gen_wallpaper_night_shift.py`, V2.1): "The Last Light" (V2.1 final): a sleeping rooftop district at night (dark facades, rain, haze) with one lit bay window in the centre-right building showing a seated, curly-haired silhouette at a cyan monitor with a warm lamp; exterior safety lights are faint. The figure is drawn procedurally, not from any photo. The previous window-wall wallpaper (`gen_wallpaper.py`, V2-R3) stays in the repository history. No third-party pixels. |
| V2.1 room dressing (props, notebook pages, pinned cards, pinboard, decals) | Room art, three workstation stages | Original, owner's project | Props are scripted Blender primitives (`render_scene.py` kit kinds block/cyl/notebook/card, placed by `gen_layout_v21.py`); pages, cards, pinboard and decals are procedural PNGs (`gen_screens.py`, kept in `My Journey Data/art-src/generated`, not in git). Baked haze/bloom/screen-spill layers are derived in `export_runtime.py`. No new third-party assets were added in V2.1. |
| Prototype room sprites (`app/public/art/study`) | The v0.2 studio room and avatar | Derived from CC0 sources plus original scripted models | Rendered by `tools/art3d` from `layout/study_v2.json`; the CC0 inputs are listed in `sources.lock.json`. |
| Music: three room tracks, three focus tracks (`app/public/audio/room*.opus`, `focus*.opus`) | Prototype score | Original, owner's project | Synthesised by `tools/audio/gen_score.py` (oscillators, FM bells, plucked strings, noise, reverb): no samples, nothing downloaded. **Quality is unaudited: it is for the owner to judge by ear.** |
| Ambience: rain on glass, room tone (`rain.opus`, `roomtone.opus`) | Prototype ambience | Original, owner's project | Synthesised noise and droplet impulses, **not field recordings**. Licensed CC0 recordings can replace them. |
| Room ambience 1 (`app/public/audio/amb_rec1.opus`) | "Rain against the window", field recording by cori, 2008 ([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Rain_against_the_window.ogg)) | **Public domain** (as marked on Commons) | Source SHA-256 `85be295e9936fbf0...`. Excerpt, looped with a 3 s crossfade, loudness matched (-30 LUFS), Opus 64 kb/s, by `tools/audio/field_recordings.py`. Original kept in the data folder, not in git. |
| Room ambience 2 (`app/public/audio/amb_rec2.opus`) | "Light Rain Distant Thunder July 5th 2016", field recording by kvgarlic ([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Light_Rain_Distant_Thunder_July_5th_2016.wav)) | **CC0 1.0** | Source SHA-256 `aa85a4aa26b261b8...`. Same processing. |
| Room ambience 3 (`app/public/audio/amb_rec3.opus`) | "Urban Street on a Rainy Afternoon", field recording by Extemporalist, 2015 ([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Urban_Street_on_a_Rainy_Afternoon.flac)) | **CC0 1.0** | Source SHA-256 `ef0511593b1bb0ba...`. The steadiest 100 s excerpt (from 7:18) of a 30 min take. |
| Sound effects | UI, reward and level-up sounds | Original | Synthesised at run time by `app/src/audio.ts`; no files. |
| Prototype campaign (`app/public/prototype/campaign.json`) | A synthetic four-chapter campaign for the sandbox prototype | Original | Maps to no real book; its video ids are placeholders (`PROTOTYP...`), clearly marked synthetic. |
Reference artwork R01 to R12 is third-party, private, gitignored and never bundled.
