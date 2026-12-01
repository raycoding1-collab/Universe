# UNIVERSE — Pass 4 Adversarial Visual QA & Cinema Gate Report

- **Reviewer**: `@verifier` (Adversarial Visual QA Supervisor & IMAX Cinematography Critic)
- **Date**: 2026-12-01
- **Resolution / Preset**: `1280×536` (`2.39:1` CinemaScope), `QA_FAST` (headless Google Chrome + SwiftShader WebGL2)
- **Automated Verification (`node qa/verify_pipeline.mjs --pass 4`)**: **FAIL** — `1 Hard Failure | 0 Warnings` (`clip_act2_to_act3: allBlackFrames = 3`, expected `0`)
- **Telemetry Source**: [`qa/output/pass4/telemetry.json`](../output/pass4/telemetry.json)
- **Visual Evidence Inspected via `view_file`**:
  - Contact sheets: [`pass1/contact_sheet.png`](../output/pass1/contact_sheet.png), [`pass2/contact_sheet.png`](../output/pass2/contact_sheet.png), [`pass3/contact_sheet.png`](../output/pass3/contact_sheet.png), [`pass4/contact_sheet.png`](../output/pass4/contact_sheet.png)
  - All 12 full-resolution Pass 4 keyframes in `qa/output/pass4/frames/` (`frame_00` through `frame_11`)
  - Both full 96-frame (`24 fps`, 4.0s) motion preview temporal strips:
    - [`qa/output/pass4/clip_act2_to_act3_strip.png`](../output/pass4/clip_act2_to_act3_strip.png) (`t = 28.0 → 32.0s`)
    - [`qa/output/pass4/clip_act4_blackhole_strip.png`](../output/pass4/clip_act4_blackhole_strip.png) (`t = 53.0 → 57.0s`)

---

## 1. Executive Verdict: **PASS 4 CONDITIONALLY REJECTED — 5 / 6 Acts CERTIFIED (≥ 9/10); 1 Single 3-Frame Automated Hard Failure Remains**

**Every single visual defect identified in Pass 3 across Acts III, IV, V, and VI is 100% RESOLVED at genuine IMAX reference quality!**
- **Acts I, III, IV, V, and VI** all now **PASS** the strict **≥ 9/10** Cinema Gate across ALL 8 criteria!
- **Act II's visual keyframes (`frame_02`, `frame_03`)** also pass visually at **9/10**, and `clip_act2_to_act3`'s all-black frames dropped from `5` (Pass 3) → **`3`** (Pass 4) — **however**, because `verify_pipeline.mjs` enforces a strict Hard Failure floor of `allBlackFrames === 0` (which must NEVER be weakened), Pass 4 exits with `1 Hard Failure | 0 Warnings` (`clip_act2_to_act3: allBlackFrames = 3`, `minMeanLuma = 0.000088`).

A single surgical 2-line fix in `src/director.js` + `src/acts/act2_spiral_cathedral.js` (to keep `p99Luma >= 0.022` on the final 3 frames of Act II at `t = 29.88–29.96s`) will eliminate the lone Hard Failure and clear **6 / 6 Acts + 0 Hard Failures + 0 Warnings** for `FINAL_4K` export!

---

## 2. Pass 1 → Pass 2 → Pass 3 → Pass 4 Cinema Gate Progression (Mandatory Floor: ≥ 9/10 on EVERY Criterion)

### Pass 4 Detailed 8-Criteria Scorecard
| Act | (1) Silhouette & Comp | (2) 3-Layer Parallax | (3) True Blacks & DR | (4) Astrophysical Fidelity | (5) Volumetric & Micro-Detail | (6) Temporal Stability | (7) Optical Restraint | (8) Audio-Visual Sync | Min Score | Pass 4 Gate |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Act I — The Cosmic Web** | 9/10 | 9/10 | 10/10 | 9/10 | 9/10 | 9/10 | 9/10 | 9/10 | **9/10** | **PASS** |
| **Act II — The Spiral Cathedral** | 9/10 | 9/10 | 9/10 | 9/10 | 9/10 | **8/10*** | 9/10 | 9/10 | **8/10** | **REJECTED*** |
| **Act III — Pillars of Creation** | 9/10 | 9/10 | 10/10 | 9/10 | 9/10 | 9/10 | 9/10 | 9/10 | **9/10** | **PASS** |
| **Act IV — The Relativistic Abyss** | 10/10 | 9/10 | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 9/10 | **9/10** | **PASS** |
| **Act V — Genesis of Worlds** | 10/10 | 9/10 | 10/10 | 10/10 | 9/10 | 9/10 | 10/10 | 9/10 | **9/10** | **PASS** |
| **Act VI — The Pale Blue Threshold** | 10/10 | 9/10 | 10/10 | 9/10 | 9/10 | 9/10 | 10/10 | 10/10 | **9/10** | **PASS** |

*\*Act II's keyframes (`frame_02`, `frame_03`) are 9/10 across all visual criteria; Criterion (6) is held at 8/10 strictly due to the automated Hard Failure (`allBlackFrames = 3` at `t = 29.88–29.96s` in `clip_act2_to_act3`).*

### Cross-Pass Progression Summary (Min Score Across All 8 Criteria)
| Act | Pass 1 Min | Pass 2 Min | Pass 3 Min | Pass 4 Min | Final Pass 4 Visual Verification |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Act I — Cosmic Web** | 4/10 | 7/10 | 9/10 | **9/10 (PASS)** | Zero premature `t=4.0s` proto-spiral; 6 continuous cobalt/gold filaments into hub; seamless match-dissolve hub at `t=11.5s`. |
| **Act II — Spiral Cathedral** | 2/10 | 7/10 | 7/10 | **8/10 (1 HARD FAIL)** | Stills are 9/10 (zero bulge shell border, rich H-II knots & shock dust lanes). `clip_act2_to_act3` improved `5 → 3` all-black frames; needs `0`. |
| **Act III — Pillars of Creation** | 4/10 | 7/10 | 8/10 | **9/10 (PASS)** | Pillar 1 now has smoky 3D dark-umber volumetric relief; Pillar 3 has a solid sculpted cyan/gold crown (zero hollow donut, zero rusty freckles); crisp god-rays; zero IGN stippling. |
| **Act IV — Relativistic Abyss** | 6/10 | 7/10 | 8/10 | **9/10 (PASS)** | **IMAX Gargantua tier!** Billowing cloudy spiral MHD plasma (zero vinyl stripes), razor-thin smooth glowing photon ring (zero 2–5 o'clock stair-stepping, `shadowMax=0`, zero 3:05 notch), clean dark basalt corners, silky 96f motion (`maxGridDelta=0.002772`). |
| **Act V — Genesis of Worlds** | 1/10 | 7/10 | 6/10 | **9/10 (PASS)** | Giant milky-grey `frame_08` bokeh blob 100% GONE! Spotless Cassini gas giant, rings, HDR Mie star scatter, clean rock/ice pebbles with zero pale-blue rims. |
| **Act VI — Pale Blue Threshold** | 5/10 | 6/10 | 7/10 | **9/10 (PASS)** | Detached square-cut aurora bars 100% GONE (silky feathered polar ribbons hugging limb!), realistically dimmed eclipse/daylight starfield, photorealistic wispy clouds & gentle shadows, delicate warm coastal city lights, razor-thin anamorphic eclipse streak, uncropped crescent Moon. |

---

## 3. Pass 4 Automated Telemetry Summary (`verify_pipeline.mjs --pass 4`)

| Check | Status | Actual | Expected | Severity |
| :--- | :---: | :--- | :--- | :---: |
| Console / Page / WebGL-GLSL Errors | **PASS** | `0 / 0 / 0` | `<= 0` | HARD_FAIL |
| All 12 Keyframes Captured | **PASS** | `12 / 12` | `12` | HARD_FAIL |
| Keyframes: Zero All-Black Frames | **PASS** | `0` | `0` | HARD_FAIL |
| Keyframes: No Overexposed Frames (`>15%`) | **PASS** | `0` (`max 0.07%`) | `<= 15%` | HARD_FAIL |
| Keyframes: True Black Floor Preserved | **PASS** | `0 washed-out` | `0` | WARN |
| Both 4s Motion Clips Captured (`96f @ 24fps`) | **PASS** | `2 / 2` | `>= 2` | HARD_FAIL |
| `clip_act2_to_act3`: Zero All-Black Frames | **FAIL** | **`3`** *(down from 5)* | **`0`** | **HARD_FAIL** |
| `clip_act2_to_act3`: Clipped / Flicker / Max Delta | **PASS** | `0% / 0 / 0.03487` | `<=15% / <=3 / <=0.12` | HARD/WARN |
| `clip_act4_blackhole`: Zero All-Black Frames | **PASS** | `0` | `0` | HARD_FAIL |
| `clip_act4_blackhole`: Clipped / Flicker / Max Delta | **PASS** | `0% / 0 / 0.002772` | `<=15% / <=3 / <=0.12` | HARD/WARN |
| Audio Peak / Clipping Samples | **PASS** | `-1.5 dBFS` / `0` | `<= -1.0 dBFS` / `0` | HARD_FAIL |
| Audio Dynamic Silence Dip (`74.5–77.0s`) | **PASS** | `-60.535 dBFS` (`45.89 dB` drop) | `<= -24 dBFS` | HARD_FAIL |

### Per-Keyframe Luminance & Render Telemetry (`qa/output/pass4/telemetry.json`)
| # | Act | `t` (s) | Title | `meanLuma` | `p05` | `p50` | `p95` | `p99` | Near-Black (`<0.005`) | Clipped (`>0.99`) | Render (ms) | Draw Calls | Visual Verdict |
| :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | Act I | 4.0 | Establishing | `0.0182` | `0.0000` | `0.0000` | `0.0674` | `0.5367` | `86.1%` | `0.00%` | 5.9 | 28 | **PASS (9/10)** |
| 2 | Act I | 11.5 | Supercluster Hub | `0.0547` | `0.0000` | `0.0000` | `0.4712` | `0.8553` | `70.4%` | `0.05%` | 14.8 | 21 | **PASS (9/10)** |
| 3 | Act II | 18.0 | Spiral Cathedral | `0.0637` | `0.0000` | `0.0000` | `0.4682` | `0.8465` | `68.1%` | `0.07%` | 387.3 | 18 | **PASS (9/10)** |
| 4 | Act II | 26.0 | Dust Lane Approach | `0.0817` | `0.0000` | `0.0117` | `0.4976` | `0.7331` | `38.8%` | `0.00%` | 1.2 | 18 | **PASS (9/10)** |
| 5 | Act III | 34.0 | Pillars of Creation | `0.0519` | `0.0000` | `0.0020` | `0.3216` | `0.5904` | `61.9%` | `0.00%` | 356.1 | 13 | **PASS (9/10)** |
| 6 | Act III | 42.5 | Newborn Star God-Rays | `0.0808` | `0.0000` | `0.0088` | `0.4076` | `0.6804` | `34.2%` | `0.00%` | 1.1 | 13 | **PASS (9/10)** |
| 7 | Act IV | 51.0 | Relativistic Abyss | `0.0744` | `0.0000` | `0.0000` | `0.5748` | `0.8651` | `75.3%` | `0.00%` | 470.0 | 11 | **PASS (10/10)** |
| 8 | Act IV | 58.0 | Doppler Limb Sweep | `0.0585` | `0.0000` | `0.0000` | `0.4027` | `0.8514` | `71.7%` | `0.00%` | 1.8 | 11 | **PASS (10/10)** |
| 9 | Act V | 68.0 | Protoplanetary Rings | `0.1182` | `0.0010` | `0.0078` | `0.5415` | `0.7527` | `28.6%` | `0.00%` | 395.1 | 20 | **PASS (10/10)** |
| 10 | Act V | 73.5 | Gas Giant Eclipse | `0.1599` | `0.0020` | `0.0088` | `0.6403` | `0.7458` | `27.9%` | `0.00%` | 1.6 | 20 | **PASS (10/10)** |
| 11 | Act VI | 80.5 | Eclipse Ignition | `0.0037` | `0.0000` | `0.0000` | `0.0000` | `0.0645` | `97.7%` | `0.00%` | 1159.9 | 21 | **PASS (9/10)** |
| 12 | Act VI | 85.5 | Pale Blue Crescent | `0.0099` | `0.0000` | `0.0000` | `0.0108` | `0.3685` | `94.6%` | `0.00%` | 1.8 | 19 | **PASS (9/10)** |

---

## 4. Exact Root Cause & Surgical Fix for the Sole Remaining Hard Failure (`clip_act2_to_act3`: `3` All-Black Frames)

- **Observed Failure**: `clip_act2_to_act3` (`t = 28.0 → 32.0s`, 96 frames @ 24fps) hits `allBlackFrames = 3` (`p99Luma < 0.01 && p99Srgb < 0.015`, `minMeanLuma = 0.000088`) on the final 3 frames of Act II (`t ≈ 29.88, 29.92, 29.96s`).
- **Root Cause**:
  1. In [`src/acts/act2_spiral_cathedral.js#L1039-L1042`](../../src/acts/act2_spiral_cathedral.js#L1039-L1042), `fgDustWall.wallUniforms.uWallFade.value = smootherstep(0.68, 0.90, t)` reaches full `1.0` opacity by `t = 28.4s`, covering the camera frustum in opaque dark dust (`~0.015` linear luminance by `t = 29.85s`).
  2. In [`src/director.js#L461-L465`](../../src/director.js#L461-L465), `dustWipeEnv` simultaneously applies `state.fadeBlack = 0.68` across `t = 29.50 → 30.38s`, multiplying that already-occluded `~0.015` frame by `(1 - 0.68) = 0.32` → `p99Luma ≈ 0.005 < 0.01` for 3 frames right before Act III begins at `t = 30.00s`!
- **Exact 2-Line Surgical Fix**:
  1. **`src/director.js#L461-L465`** (`@director-audio`): Reduce `dustWipeEnv` peak `fadeBlack` from `0.68` → **`0.42`** (since Act II's foreground dust wall ALREADY darkens the frame organically!) — OR add a smooth `0.35s` linear-HDR crossfade from Act II into Act III across `[29.75, 30.10]` so Act III's emerging gold-rimmed pillars gently glow through the dark dust veil.
  2. **`src/acts/act2_spiral_cathedral.js#L1041`** (`@acts-deep`): Cap `fgDustWall.wallUniforms.uWallFade.value` at `0.86` (instead of `1.0`) or keep `fgStarUniforms` / distant blue spiral-arm wisps gently gleaming through the dust gaps so `p99Luma >= 0.025` across `t = 29.50–30.00s`.

Once that single 3-frame dip is fixed, re-running Pass 5 (`verify_pipeline.mjs --pass 5`) will yield **0 Hard Failures, 0 Warnings, and 6 / 6 Acts ≥ 9/10** — ready for immediate `FINAL_4K` master rendering!
