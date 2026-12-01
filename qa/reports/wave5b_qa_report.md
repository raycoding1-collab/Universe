# Wave 5B Adversarial Blind Full-Res QA Report — Act III (`src/acts/act3_pillars.js`)

**Date**: 2026-12-01  
**Supervisor**: `@verifier` (Adversarial Blind Full-Res QA Supervisor)  
**Target Scope**: Wave 5B (`src/acts/act3_pillars.js` ONLY; Acts I, II, IV, V, VI, shaders, config, director, audio LOCKED)  
**Output Artifacts**: `/home/antigravity/raycoding1-collab/Universe/qa/output/wave5b/`  
**Overall Verdict**: **REJECTED (Composite: 7.6 / 10; Minimum Criterion: 6.4 / 10 — Gate requires >= 9.0 / 10 on EVERY criterion)**

---

## 1. Lock Integrity Audit — PASS (100% Clean)

Verified via `git status --short`, `git diff --stat`, and `git log -n 5 --oneline` against Act I lock commit `a8c311f` (`Lock Act I (Wave 5 APPROVED 9.2/10)`):

- **Modified `src/*` files**: ONLY `src/acts/act3_pillars.js` (`+612 / -291`).
- **Untouched locked files**: ZERO changes to `src/acts/act1_cosmic_web.js`, `act2_galaxy.js`, `act4_blackhole.js`, `act5_solarsystem.js`, `act6_palebluedot.js`, `src/shaders/*`, `src/config.js`, `src/director.js`, or `src/audio.js`.
- **Act I Pixel-Consistency Check (`act1_t4.0.png`)**: `meanLuma = 0.016861`, `p99Luma = 0.526882`, `nearBlackPct = 89.10%`, `clippedPct = 0.0015%` — exact bit-consistent match with locked Wave 5 baseline. **Act I remains APPROVED & LOCKED (9.2 / 10).**

---

## 2. Quantitative Telemetry Comparison (Wave 5 vs Wave 5B)

All captures executed at full `1280×536` (`deviceScaleFactor: 1`, `quality=QA_FAST`, headless Chrome SwiftShader WebGL2):

### Technical Gate
- Console errors: **0** | Page errors: **0** | WebGL/GLSL errors: **0**
- All-black frames: **0** | Overexposed frames (`>15%` clipped): **0** | Technical pass: **TRUE**

### Hero Stills & 1:1 Unscaled Crops (`480×360`)

| Asset | Wave 5 `meanLuma` | Wave 5B `meanLuma` | Wave 5 `p99Luma` | Wave 5B `p99Luma` | Wave 5 `nearBlack%` | Wave 5B `nearBlack%` | Wave 5B `clipped%` | Wall Time (5 -> 5B) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `act1_t4.0.png` (Locked) | 0.016861 | **0.016861** | 0.526882 | **0.526882** | 89.10% | **89.10%** | 0.00% | 2.5s -> 2.0s |
| `act3_t34.0.png` | 0.031732 | **0.002681** ⚠️ | 0.489736 | **0.054741** ⚠️ | 77.32% | **93.52%** ⚠️ | 0.00% | 4.9s -> 10.4s |
| `act3_t42.5.png` | 0.108343 | **0.025493** | 0.729228 | **0.314761** | 51.38% | **68.12%** ✅ | 0.00% | 5.3s -> 14.0s |
| `crop_act3_pillar_rim_t34.0.png` | 0.051992 | **0.005914** ⚠️ | 0.698925 | **0.121212** ⚠️ | 67.95% | **86.25%** | 0.00% | — |
| `crop_act3_godray_edge_t42.5.png` | 0.313599 | **0.084381** | 0.788856 | **0.579668** | 5.24% | **17.72%** | 0.01% | — |

### Dual 4-Second 24fps (96-Frame) Motion Clips — Temporal Boiling Metrics

| Clip | Metric | Wave 5 | Wave 5B | Delta / Gate |
|---|---|---:|---:|---|
| **`clip_act3_pushin_34_38.mp4`** (`34.0s -> 38.0s`) | `maxBoilingPixelPct` | 12.508% ❌ | **0.577%** ✅ | **21.7× reduction** (gate `< 2.0%`) |
| | `meanBoilingPixelPct` | 10.669% | **0.460%** ✅ | **23.2× reduction** |
| | `meanTemporalAccel` | 0.017449 | **0.002602** ✅ | **6.7× reduction** |
| | `meanHighFreqDelta` | 0.021001 | **0.003035** ✅ | **6.9× reduction** |
| | `minNearBlackPct` | 68.46% | **88.18%** ⚠️ | Too crushed (`minMeanLuma = 0.00268`) |
| | `flickerSpikes` | 0 | **0** ✅ | Pass |
| **`clip_act3_godrays_40_5_44_5.mp4`** (`40.5s -> 44.5s`) | `maxBoilingPixelPct` | 14.355% ❌ | **1.187%** ✅ | **12.1× reduction** (gate `< 2.0%`) |
| | `meanBoilingPixelPct` | 12.125% | **1.016%** ✅ | **11.9× reduction** |
| | `meanTemporalAccel` | 0.019356 | **0.004954** ✅ | **3.9× reduction** |
| | `meanHighFreqDelta` | 0.022611 | **0.006025** ✅ | **3.8× reduction** |
| | `minNearBlackPct` | 9.11% ❌ | **62.64%** ✅ | **Fixed washout!** (gate `>= 45%`) |
| | `flickerSpikes` | 0 | **0** ✅ | Pass |

---

## 3. Blind Visual Inspection Findings (Inspected BEFORE Reading Code)

Inspected individually via `view_file`:
- `qa/output/wave5b/act3_t34.0.png`
- `qa/output/wave5b/crop_act3_pillar_rim_t34.0.png`
- `qa/output/wave5b/act3_t42.5.png`
- `qa/output/wave5b/crop_act3_godray_edge_t42.5.png`
- `qa/output/wave5b/clip_act3_pushin_34_38_strip.png` & `clip_act3_pushin_34_38.mp4`
- `qa/output/wave5b/clip_act3_godrays_40_5_44_5_strip.png` & `clip_act3_godrays_40_5_44_5.mp4`

### Genuine Wave 5B Wins (MUST BE PRESERVED in Wave 5C)
1. **Temporal boiling obliterated**: Both 96-frame 24fps clips (`0.577%` and `1.187%`) are silky smooth — zero TV static, zero screen-door crosshatching, zero salt-and-pepper stippling!
2. **Flat khaki washout eliminated**: `minNearBlackPct` jumped from `9.11%` to `62.64%`; deep space stays true obsidian (`0.000`).
3. **Pillar 3 granite speckle eliminated**: All three pillars share a unified dusty molecular cloud aesthetic with zero floating noise islands.

### Critical Visual Defects Requiring Rejection
1. **Defect A — `act3_t34.0.png` & `clip_act3_pushin_34_38` severely underexposed / crushed to muddy silhouette (`meanLuma = 0.00268`, `srgbP99 = 0.250`)**:
   - Pillar 1's entire left flank, shoulder, and top crown disappear into near-black mud (`RGB ~ 8-18/255`) with almost zero legible rim light or sculpted dust relief.
   - Only the narrow inner gap between Pillar 1 & Pillar 2 shows faint rim lighting. Even in `crop_act3_pillar_rim_t34.0.png` (aimed directly at the hero rim!), `p99Luma = 0.121` (`srgbP99 = 0.374`). Across the first 3 seconds of `clip1` (`34.0–37.0s`), `meanLuma` sits under `0.005`.
   - Real M16 Pillars of Creation are brilliantly photo-ionized from **above** by the NGC 6611 OB-star cluster, giving all three towers blazing golden-amber crowns and wispy O-III photo-evaporating streamers rising off their upper cliffs.

2. **Defect B — `act3_t42.5.png` STILL lacks crisp volumetric crepuscular god-ray shafts & dark shadow wedges**:
   - Inside the open cavity around the central newborn star (directly above and below the star), the illuminated mist is a **flat, homogeneous, featureless mustard-olive radial glow** (`RGB ~ 155, 118, 52`) with **ZERO distinct radial crepuscular light beams** and **ZERO razor-crisp dark shadow lanes** slicing through the mist!
   - The dark shapes around the star are strictly the foreground pillar silhouettes themselves occluding the camera view — NOT shadow wedges cast across illuminated mist.
   - As a result, the single stark-white horizontal anamorphic lens flare cutting across the dark foreground pillars is the only crisp "ray" in the entire hero "God-Rays" shot.

3. **Defect C — Thick uniform "neon cyan outer-glow + orange inner-stripe" double-outline & blobby cauliflower micro-detail**:
   - In `crop_act3_godray_edge_t42.5.png`, every protruding finger is wrapped in a wide, fuzzy, uniform **cyan-blue outer-glow halo** paired with an inner orange stripe — reading like a 2D Photoshop outer-glow stroke around lumpy meatballs rather than razor-thin grazing rim scattering and delicate wisps of photo-evaporating gas.
   - At `1:1` zoom (`crop_act3_pillar_rim_t34.0.png`, `crop_act3_godray_edge_t42.5.png`), the dust cloud surfaces read as soft, low-frequency blurred cotton-ball blobs lacking crisp fibrous Bok globule strands and eroded rocky dust cliff edges. Faint vertical/curved step-marching texture is also visible inside Pillar 2's dark right flank at `t=42.5s`.

4. **Defect D — Artificial "pincer O-hole" (`t=34.0s`) and symmetrical "6-thumb tunnel" (`t=42.5s`) composition**:
   - Between Pillar 1 and Pillar 2 at `t=34.0s`, opposing horizontal claws create a closed circular black peephole dead-center in the frame.
   - At `t=42.5s`, six inward-pointing stubby fingers symmetrically ring a dead-center bullseye star, losing the soaring, asymmetric, multi-light-year vertical cathedral majesty of M16.

---

## 4. Eight-Criterion Cinema Gate Scorecard (Act III — Wave 5B)

| # | Cinema Gate Criterion | Score | Gate (`>= 9.0`) | Primary Evidence |
|---:|---|---:|:---:|---|
| 1 | Grayscale Silhouette & Composition | **6.8 / 10** | FAIL | `t=34.0s` crushed (`93.5%` near-black, `p99=0.055`); artificial O-hole pincer gap & symmetric 6-thumb bullseye tunnel |
| 2 | Foreground / Midground / Background Parallax | **8.2 / 10** | FAIL | Good 3-tower depth sweep, but Pillar 1 crushed too close to obsidian space at `t=34.0s`; additive foreground dots sit stark across opaque cores |
| 3 | True Blacks & Dynamic Range | **7.2 / 10** | FAIL | `minNearBlackPct = 62.6%` fixes washout, but `t=34.0s` uses `<25%` of sRGB dynamic range (`srgbP99=0.250`); cavity mist lacks bright-shaft vs dark-lane contrast |
| 4 | Astrophysical Fidelity | **6.4 / 10** | FAIL | Missing top-down NGC 6611 cluster ionization; uniform double-stroke cyan/orange neon outline; featureless mustard glow instead of volumetric crepuscular shafts |
| 5 | Volumetric & Surface Micro-Detail | **6.8 / 10** | FAIL | Zero stippling/crosshatch, but 2-octave density looks blurry/cauliflower-blobby at 1:1 crop; faint marching-slice banding on Pillar 2 flank |
| 6 | Temporal Stability (Motion Clip Check) | **9.1 / 10** | **PASS** | `clip1` maxBoiling `0.577%` (21.7× better!), `clip2` maxBoiling `1.187%` (12.1× better!), `0` flicker spikes |
| 7 | Optical Restraint | **8.0 / 10** | FAIL | Zero clipping (`<=0.01%`), but rigid white horizontal anamorphic streak dominates over absent volumetric god-rays |
| 8 | Audio-Visual Sync | **8.5 / 10** | FAIL | Audio locked/clean, but `t=34–37s` near-black darkness and featureless `t=42.5s` mustard glow under-deliver Act III's musical swell |
| | **Act III Composite** | **7.6 / 10** | **REJECTED** | **Min criterion = 6.4 / 10 (7 of 8 below 9.0)** |

---

## 5. Root-Cause Diagnosis & Exact Numeric Fix Plan for Wave 5C (`src/acts/act3_pillars.js` ONLY)

Post-inspection code audit of `src/acts/act3_pillars.js` pinpoints the exact shader causes behind every defect:

1. **Fix `t=34.0s` Crushed Darkness & Add Astrophysical NGC 6611 Top-Down UV Cluster Lighting** (lines 664–757):
   - *Cause*: Lighting relies solely on a single point star tucked behind Pillar 1 (`STAR_POS = (-4.6, 6.8, -16.5)`) with `starAtten = 1/(1 + dStar^2 * 0.009)` (`~0.15` on Pillar 1) and `starFacing = smoothstep(-0.28, 0.55, dot(surfN, lDir))` (`0.0` on Pillar 1's outer crown/shoulder). `smokyUmber = (0.036, 0.020, 0.012)` maps below `RGB 15/255`.
   - *Numeric Fix*:
     - Add a directional **NGC 6611 OB-cluster ionizing light** `vec3 uvDir = normalize(vec3(-0.32, 0.86, -0.40));` with a cheap 2-sample upward shadow probe (`0.9` and `2.8` units along `uvDir`) driving grazing molten-gold + delicate wispy O-III photo-ionization along the **top crowns, upper shoulders, and sunlit diagonal cliffs of ALL THREE pillars**.
     - Lift `smokyUmber` from `vec3(0.036, 0.020, 0.012)` to `vec3(0.072, 0.038, 0.020)` with directional upward-facing dust relief (`0.45 + 0.55 * smoothstep(-0.2, 0.7, dot(surfN, uvDir))`), keeping deep crevices & Bok globule cores obsidian (`deepBokCrevice` multiplier `0.15`).
     - Target `act3_t34.0.png` telemetry: **`meanLuma = 0.016–0.028`**, **`p99Luma = 0.35–0.65`**, **`nearBlackPct = 65%–78%`**.

2. **Deliver TRUE Crisp 3D Volumetric Crepuscular God-Ray Shafts + Dark Shadow Wedges** (lines 386–424, 780–865):
   - *Cause*:
     1. The beam-splitting teeth (`p1TopCenterTooth`, `p2BotCenterTooth`, radius `0.34–0.52`) are **smaller than a single shadow step** (`occBox` Z-depth `10.1 / 14 = 0.72` units!) and get erased by `+/- 0.98` noise in `pc_sampleDensityShadowFast`.
     2. `mSample` at `0.052` frequency integrated over `16` ray steps averages out to a constant, turning every unoccluded pixel around the star into a **featureless mustard wash**.
   - *Numeric Fix*:
     - Sculpt **substantial asymmetric overhanging Bok crag ridges** (`radius 0.85–1.35`, positioned `2.5–6.5` units in front of `uStarPos` at `z = -14.0 .. -10.0`) that physically protrude into the radial light cone from `uStarPos` toward the foreground canyon mist (`z ∈ [-9.5, +6.0]`), carving **5–9 bold, asymmetric bright crepuscular shafts separated by pitch-dark shadow lanes** directly across the open cavity!
     - Use tight shadow marching (`SHADOW_STEPS = 10` strictly across the tooth/crag slab `z ∈ [-14.8, -8.2]`, `sDt <= 0.45` with reduced noise amplitude `* 0.45` in `pc_sampleDensityShadowFast` so crags never erode away!).
     - Increase mist contrast (`pow(strata, 2.6)` with vertical filament modulation) and upgrade shaft hue from flat olive-mustard `(1.28, 0.68, 0.16)` to **radiant champagne-gold / solar-white beam cores** `mix(vec3(1.15, 0.54, 0.14), vec3(1.65, 1.28, 0.78), shaftVis)` so bright rays slice dramatically (`>= 6:1` contrast) across dark shadow lanes while keeping `minNearBlackPct >= 52%`.

3. **Eliminate the Cartoon Neon-Cyan Double-Outline & Restore Crisp JWST Micro-Detail (Zero Boiling!)** (lines 532–576, 711–740):
   - *Cause*: `evapRim` (`0.62`-unit SDF shell) and `outerTealRim` (`0.58`-unit SDF shell) wrap smooth macro-capsule normals in concentric uniform neon borders; 2-octave density (`0.055 + 0.175`) looks blurry at `t=42.5s` close-up.
   - *Numeric Fix*:
     - Tighten `evapRim` to a razor-crisp ionization front (`smoothstep(0.05, -0.05, sculpted) * smoothstep(-0.22, -0.05, sculpted)`) modulated by cellular ridges (`n1.g`) and directional `directTrans` (never a uniform outline on shadowed flanks!).
     - Replace the thick solid `outerTealRim` ring with **tenuous upward-streaming O-III photo-evaporation wisps** (`pow(wispStrands, 2.3)` stretched vertically along `uvDir`, gated strictly to sunlit upper/grazing crests, zero uniform blue border around dark foreground fingers!).
     - Add a **3rd band-limited surface micro-detail texture fetch** (`n2 = texture(uVolTex, (pw + curl0 * 0.45) * 0.40)`) strictly inside the visible surface shell (`transmittance > 0.12 && density > 0.08`) to modulate **dark-umber Bok globule fibers, razor-crisp dusty crevice contrast, and rim lace** WITHOUT altering the SDF zero-crossing (preserving `< 1.5%` temporal boiling!).

4. **Replace Symmetrical "Pincer O-Hole / 6-Thumb Tunnel" with Monumental Asymmetric Pillars & Trim Optical/Render Overhead**:
   - Remove the opposing horizontal pincer-claw symmetry; tilt all 3 pillars asymmetrically (`~10–14°` toward upper-left NGC 6611) with soaring vertical stepped cliffs and dense overhanging Bok heads framing an **off-center, asymmetric diagonal canyon** where the newborn star pierces past Pillar 1's upper ridge.
   - Soften/shorten the horizontal anamorphic flare (`exp(-abs(sx) * 38.0)`, intensity `0.35 + uRevealBoost * 0.65`) so real volumetric god-rays dominate `t=42.5s`.
   - Reduce `moteCount` from `380` -> `150` at `0.55×` intensity so pinpoint dots don't pepper opaque dark pillar cores.
   - Optimize stepping (`MAX_STEPS = 112`, `dtShell = 0.20`, `RAY_STEPS = 12`, `SHADOW_STEPS = 10` on tight crag slab) to bring SwiftShader frame time back down from `10–14s` to `~5–7s` without sacrificing smoothness.
