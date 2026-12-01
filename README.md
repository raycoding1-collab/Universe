# UNIVERSE — Cinematic 3D Animation (IMAX 2.39:1 Anamorphic)

A museum-grade, physically grounded 90-second 3D animation of the universe spanning cosmic-web scales down to terrestrial atmospheric limb scattering, built with **Three.js (WebGL2) + Custom GLSL + Procedural Web Audio DSP + Playwright/FFmpeg 4K 10-bit Master Export**.

- **Duration:** `90.0 s` (`2,160 frames @ 24 fps`, deterministic `t ∈ [0.0, 90.0]`)
- **Format:** `3840×1608` (2.39:1 CinemaScope) master / `1280×536` QA preview
- **Color Pipeline:** Linear scene-referred `HalfFloatType` HDR → thresholded bloom (`> 1.5`) & full-height horizontal anamorphic streaks (`> 3.6`) → **ACES 2.0 (Hill RRT+ODT)** → corner-only chromatic aberration (`< 1.2 px`) → 2.5% luminance-weighted monochrome film grain
- **Seed:** `42` (strictly deterministic across every procedural shader, starfield, boulder belt, and soundtrack)

---

## Six-Act Logarithmic Choreography (`00:00 – 01:30`)

| Act | Timecode | Focal Eq. | Astrophysical Subject & Transition |
| :--- | :---: | :---: | :--- |
| **Act I — The Cosmic Web** | `00:00–00:14` | `24mm` | 3D Voronoi-ridge dark-matter filament network + supercluster hubs separated by true-black voids; match-dissolves into a resolving spiral core. |
| **Act II — The Spiral Cathedral** | `00:14–00:30` | `35mm` | Density-wave grand-design spiral galaxy (`160,000–220,000+` Planckian stars), golden bulge, O/B blue arms, ruby H-II knots, and opaque carbonaceous dust lanes; sweeps `8°` above the plane into a foreground dust wipe. |
| **Act III — Pillars of Creation** | `00:30–00:46` | `50mm` | Raymarched 3D volumetric molecular cloud carved by curl/Worley cavities with Henyey-Greenstein forward scattering (`g = 0.72`), molten-gold & `O-III` teal photo-evaporation rims, and newborn O-star crepuscular god-rays. |
| **Act IV — The Relativistic Abyss** | `00:46–01:04` | `85mm` | Geodesic raymarched rotating supermassive black hole (`96–128` adaptive steps): Einstein-ring lensed stars, bent far-side disk arches, razor-thin secondary photon ring, turbulent MHD plasma, and blue-white vs. amber-crimson relativistic Doppler beaming (`-1.2 EV` dynamic exposure pull). |
| **Act V — Genesis of Worlds** | `01:04–01:17` | `100mm` | `12,500–16,000+` instanced irregular rock/ice boulders with directional starlight & planet shadow occlusion weaving past a Cassini-banded ringed gas giant and Mie-backlit host star into terrestrial umbra. |
| **Act VI — The Pale Blue Threshold** | `01:17–01:30` | `50→35mm` | Multi-shell terrestrial planet emerging from solar eclipse (diamond-ring ignition, copper-to-cobalt Rayleigh+Mie limb, wispy elevated cloud deck with drop shadows, GGX ocean sun-glint, golden coastal night-side city lights, silky polar aurora ribbons, and crescent Moon), fading to black (`87–90s`). |

---

## Quick Start (1-Command Run / QA / 4K Render)

### 1. Install Dependencies
```bash
npm install
```
*(Requires Node.js 22+, Google Chrome/Chromium at `/usr/bin/google-chrome`, and `ffmpeg` with `libx265` / `prores_ks`.)*

### 2. Interactive Real-Time Cinema Mode
```bash
npm run dev
```
Open the printed local URL in any WebGL2 browser (`Space` play/pause, `1–6` jump to Act, `M` mute/unmute, `F` fullscreen). Append `?capture=1` to hide all HUD overlays and expose the deterministic `window.__UNIVERSE__.seek(t)` API.

### 3. Automated Visual QA Harness (12 Keyframes + 3×4 Contact Sheet + 2×4s Motion Clips)
```bash
npm run qa:capture -- --pass 1
node qa/verify_pipeline.mjs --pass 1
```

### 4. Synthesize Synchronized Procedural Soundtrack (`48kHz / 24-bit` Stereo WAV)
```bash
npm run export:audio
# Output: dist/soundtrack_48k_24bit.wav (peak <= -1.5 dBFS, 2.5s silence dip at 74.5–77.0s)
```

### 5. Render Final `3840×1608 @ 24 fps` 10-Bit Master Video
```bash
# H.265 10-bit (yuv420p10le, BT.709, AAC 320k 48kHz) — supports atomic --resume
npm run export:4k -- --resume --workers 2

# Optional Apple ProRes 422 HQ (yuv422p10le, 24-bit PCM)
node export/render_master.mjs --codec prores --resume --workers 2
```

---

## Repository Architecture

- `src/config.js` — Master 90s timeline, Act boundaries, deterministic Mulberry32 PRNG (`SEED = 42`), Planckian blackbody LUT, centripetal C2 `CatmullRomCameraRig`, and quality presets (`QA_FAST`, `PREVIEW`, `FINAL_4K`).
- `src/shaders/` — Shared GLSL libraries (`common.glsl.js`, `starfield.glsl.js`, `blackhole.glsl.js`, `atmosphere.glsl.js`, `postprocess.glsl.js`).
- `src/acts/` — Isolated, origin-rebased scene modules (`act1_cosmic_web.js` … `act6_pale_blue.js`) implementing `init()`, `update()`, and `dispose()`.
- `src/director.js` & `src/audio.js` — HDR multi-pass cinema composer, seamless Act transitions, and deterministic procedural soundtrack synthesizer.
- `export/` — Offline 24-bit WAV mastering (`render_audio.mjs`) and resumable parallel Playwright + FFmpeg 4K master exporter (`render_master.mjs`).
- `qa/` — Automated visual verification harness (`capture.mjs`, `verify_pipeline.mjs`), multi-pass outputs, and Cinema Gate audit reports (`qa/reports/`).
