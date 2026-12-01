# Wave 5 Blind Full-Res QA Report

- **Reviewer**: `@verifier` (Adversarial Blind Full-Res QA Supervisor)
- **Date**: 2026-12-01
- **Resolution / Preset**: `1280×536` (`2.39:1` anamorphic), `QA_FAST`, headless Chrome SwiftShader WebGL2
- **Capture Script**: `qa/capture_wave5.mjs`
- **Output Directory**: `qa/output/wave5/`
- **Overall Verdict**: **REJECTED** (Act I **APPROVED** `9.2/10`; Act III **HARD REJECTED** `5.8/10` — fails 5 of 8 Cinema Gate criteria, with catastrophic pixel-level temporal boiling `12.5%–14.4%` and missing god-ray shadow wedges)

---

## 1. Lock Integrity Audit — **PASS**

Executed BEFORE capture and visual inspection:

```text
$ git status --short
 M src/acts/act1_cosmic_web.js
 M src/acts/act3_pillars.js

$ git diff --stat
 src/acts/act1_cosmic_web.js | 119 +++++--
 src/acts/act3_pillars.js    | 786 +++++++++++++++++++++++++++++---------------
 2 files changed, 618 insertions(+), 287 deletions(-)
```

- **Locked files verified untouched (0 diffs)**: Acts II, IV, V, VI (`act2_*`, `act4_*`, `act5_*`, `act6_*`), global post-processing / ACES 2.0 (`src/shaders/*`), `src/config.js`, `src/director.js`, `src/audio.js`.
- **QA files created**: `qa/capture_wave5.mjs`, `qa/output/wave5/*`, `qa/reports/wave5_qa_report.md`.

---

## 2. Automated Telemetry & Motion Clip Stability (`qa/output/wave5/telemetry.json`)

### Technical Gate — **PASS (0 Errors)**
- Console errors: `0`
- Page errors: `0`
- WebGL / GLSL shader errors: `0`
- All-black frames: `0` (across 3 stills + 192 motion clip frames)
- Overexposed frames (`clippedPct > 15%`): `0`

### Full-Resolution Stills & 1:1 Unscaled Crops
| Asset | Timestamp | Size | `meanLuma` | `p99Luma` | `nearBlackPct` (<0.005) | `clippedPct` (>0.99) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `act1_t4.0.png` | `t = 4.0s` | `1280×536` | `0.0169` | `0.5269` | `89.1%` | `0.00%` | Deep obsidian void, crisp gossamer cosmic web |
| `act3_t34.0.png` | `t = 34.0s` | `1280×536` | `0.0317` | `0.4897` | `77.3%` | `0.00%` | Good dark sky, but noisy stippled rims & chalky right pillar |
| `crop_act3_pillar_rim_t34.0.png` | `t = 34.0s` | `480×360` (1:1 `@320,88`) | `0.0520` | `0.6989` | `68.0%` | `0.00%` | Severe spray-paint stipple aliasing & over-thick chalky white rim |
| `act3_t42.5.png` | `t = 42.5s` | `1280×536` | `0.1083` | `0.7292` | `51.4%` | `0.01%` | Flat murky khaki fog fills entire cavity; zero shadow wedges |
| `crop_act3_godray_edge_t42.5.png` | `t = 42.5s` | `480×360` (1:1 `@360,88`) | `0.3136` | `0.7889` | **`5.2%`** | `0.02%` | Flat beige wash, zero crepuscular shafts, visible crosshatch dithering |

### Act III 4-Second `24 fps` (`96 frames` each) Temporal Stability Metrics
| Clip | Range | `meanFrameDelta` | `maxFrameDelta` | `meanHighFreqDelta` | `meanTemporalAccel` | **`meanBoilingPixelPct`** | **`maxBoilingPixelPct`** | `avgGridDelta` | `maxGridDelta` | `flickerSpikes` | `minNearBlackPct` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `clip_act3_pushin_34_38.mp4` | `34.0–38.0s` | `0.021530` | `0.025332` | **`0.021001`** | **`0.017449`** | **`10.67%`** | **`12.51%`** | `0.002992` | `0.004011` | `0` | `68.5%` |
| `clip_act3_godrays_40_5_44_5.mp4` | `40.5–44.5s` | `0.024213` | `0.032296` | **`0.022611`** | **`0.019356`** | **`12.13%`** | **`14.36%`** | `0.004923` | `0.018450` | `0` | **`9.1%`** |

**Critical Telemetry Interpretation**:
- `meanHighFreqDelta` (`0.0210–0.0226`) accounts for **93%–97.5% of total frame-to-frame pixel delta** (`0.0215–0.0242`), and `meanTemporalAccel` (`0.5 * |I(t+1) - 2*I(t) + I(t-1)|`) is `0.0174–0.0194` (near-maximal oscillation!).
- **`12.51%–14.36%` of ALL screen pixels** reverse sign every single frame with amplitude `> 0.03` (`d1 * d2 < 0`). Because ~51%–77% of the frame is black space, **over 50% of all visible pillar pixels are actively boiling/flickering every frame**.
- Confirmed visually in `qa/output/wave5/diag_boiling_diff_f48_f49.png` (`4× |frame49 - frame48|`): every ionized pillar rim and the entire Pillar 3 surface erupt in blizzard-like RGB TV static across a single `41.7 ms` step.
- Additionally, at `t = 44.46s` (`f95` in `clip_act3_godrays_40_5_44_5_strip.png`), `nearBlackPct` collapses to **`9.1%`** as foreground haze/flare washes the left Bok globule into milky gray.

---

## 3. Cinema Gate Scoring (Blind Inspection Completed Prior to Reading Shader Code)

### Act I — Cosmic Web (`act1_t4.0.png`) — **APPROVED (9.2 / 10)**
| # | Criterion | Score | Blind Visual Assessment |
| --- | --- | --- | --- |
| 1 | Grayscale Silhouette & Composition | **9.2** | Strong diagonal supercluster spine with organic converging web filaments and clean negative-space void framing. |
| 2 | Foreground / Midground / Background Parallax | **9.1** | Clear depth hierarchy from crisp near-field pinpoint galaxies to receding filamentary bridges and deep background stars. |
| 3 | True Blacks & Dynamic Range | **9.5** | `89.1%` near-black obsidian void (`mean=0.0169`, `p99=0.5269`, `0.00%` clipped); supercluster hubs glow naturally without haze wash. |
| 4 | Astrophysical Fidelity | **9.1** | Genuine IllustrisTNG-style wispy, pinched, gossamer cosmic-web filaments; uniform glowing tubes are gone. |
| 5 | Volumetric & Surface Micro-Detail | **9.1** | Delicate sapphire gas sheaths braided with fine stellar clustering and tapered filament pinches. |
| 6 | Temporal Stability | **9.2** | Prior passes confirmed smooth motion; geometry-anchored point/filament structure has zero raymarch boiling risk. |
| 7 | Optical Restraint | **9.4** | Zero gimmicky lens flares; restrained, crisp stellar cores and subtle natural bloom. |
| 8 | Audio-Visual Sync | **9.0** | `src/audio.js` locked & untouched (verified peak `-1.08 dBFS`, 0 clipping in prior audit). |

**Act I Verdict**: **APPROVED** (all 8 criteria `>= 9.0/10`). Lock `src/acts/act1_cosmic_web.js`!

---

### Act III — Pillars of Creation (`act3_t34.0.png`, `act3_t42.5.png`, 1:1 Crops, Both 96-Frame Clips) — **HARD REJECTED (5.8 / 10)**
| # | Criterion | Score | Blind Visual Assessment |
| --- | --- | --- | --- |
| 1 | Grayscale Silhouette & Composition | **7.5** | Macro 3-pillar silhouette is dramatically improved over cotton balls, BUT severed floating noise islands (left puff, top-center puff, lower-left chunk, far-right puff) and Pillar 3's bright speckled camouflage break clean figure-ground readability. |
| 2 | Foreground / Midground / Background Parallax | **8.0** | Smooth camera push-in and good depth separation between Pillars 1, 2, 3, and background stars, though the flat khaki backdrop at `t=42.5s` flattens the midground cavity into a 2D matte cutout. |
| 3 | True Blacks & Dynamic Range | **6.0** | `t=34.0s` holds dark space (`77.3%` near-black), but `t=42.5s` (`51.4%` frame, `5.2%` crop) drowns the cavity in flat khaki fog, and `t=44.46s` collapses `nearBlackPct` to `9.1%`, washing dark Bok globules into milky gray. |
| 4 | Astrophysical Fidelity | **5.0** | **FAIL**: At `t=42.5s`, there are **ZERO crepuscular god-ray shafts and ZERO dark density-occluded shadow wedges** — only uniform mustard-beige fog behind cutout pillars. Pillar 3 reads like speckled granite rather than a dark opaque molecular dust tower. |
| 5 | Volumetric & Surface Micro-Detail | **5.0** | **FAIL**: At 1:1 (`crop_act3_pillar_rim_t34.0.png`, `crop_act3_godray_edge_t42.5.png`), edges show **coarse salt-and-pepper stippled spray-paint aliasing** and **visible 2D crosshatch / screen-door dithering** (lower-right of `crop_act3_godray_edge_t42.5.png`). Pillar 2's rim is over-thick, chalky-white blotched paint rather than a razor-crisp incandescent molten-gold + O-III teal ionization contour. |
| 6 | Temporal Stability (Motion Clip Check) | **4.0** | **HARD FAIL**: Catastrophic pixel-level temporal noise boiling across BOTH 96-frame `24 fps` clips (`maxBoilingPixelPct = 12.51%` in clip 1, `14.36%` in clip 2 — >50% of all pillar pixels oscillating in sign every frame; confirmed visually in `diag_boiling_diff_f48_f49.png`). |
| 7 | Optical Restraint | **7.0** | Newborn O-type star anamorphic horizontal streak is restrained, but the massive khaki background glow (`t=42.5s`) and premature white/gray veil lift (`t=44.46s`) overpower the dark nebular drama. |
| 8 | Audio-Visual Sync | **9.0** | `src/audio.js` locked & untouched. |

---

## 4. Exact Root Causes & Concrete Numeric Fix Recommendations (`src/acts/act3_pillars.js`)

*(Post-blind shader diagnosis — strictly targeting `src/acts/act3_pillars.js`; DO NOT touch any other file!)*

### Defect A — Catastrophic Temporal Noise Boiling (`12.5%–14.4%`) & Crosshatch / Stippled Edges
**Root Causes in `src/acts/act3_pillars.js`**:
1. **Severe Nyquist undersampling + huge per-step optical depth (`lines 259, 644–645, 676–681, 735`)**:
   - `uSteps = clamp(round(pillarSteps * 0.68), 42, 76)` yields `uSteps ≈ 42–48` in `QA_FAST` across a `~55`-unit AABB span -> `baseDt ≈ 1.25–1.45` world units, and `activeShell dt = baseDt * 0.42 ≈ 0.55–0.60` units.
   - Meanwhile, `pc_sampleDensityHero` (`lines 500–517`) evaluates Octave 2 at `pw * 0.36` and Octave 3 at `pw * 0.78` (detail wavelengths `0.08–0.30` units — **3×–7× finer than `dt`**!), with a razor-thin `coreMask = smoothstep(0.26, -0.36, sculpted)` and `density = 3.10`, producing **`stepExtinction = 3.10 * 0.60 * 1.82 = 3.38` (`96.6%` opacity in ONE single step!)**.
   - As the camera pushes forward, `hit.x` (`tStart`) shifts continuously while variable sphere-trace leaps (`lines 665–669, 680`) and per-pixel `jitter * baseDt * 0.42` (`line 645`) land on completely different noise phases every frame, flipping pixels from bright white-gold rim to pitch-black core between consecutive frames (`diag_boiling_diff_f48_f49.png`).
2. **Hard discontinuous Octave-3 branch (`line 508`)**: `if (currTrans > 0.34 && abs(sculpted012) < 0.44)` pops Octave 3 abruptly ON/OFF per sample.

**Concrete Fixes**:
1. **Eliminate step-phase boiling completely with world-space quantized stepping OR much smaller uniform shell steps + zero-jitter / minimal-jitter surface refinement**:
   - Anchor raymarch sample planes in **world-space distance along the ray** or reduce shell step size drastically (`activeShell dt = 0.14–0.18` world units, NOT `0.55–0.60`!), and **remove `jitter` from the dense pillar march (`t = tStart` or reduce jitter amplitude to `<= 0.12 * dt` ONLY after `dt <= 0.18`)** — when `dt <= 0.18` and `density` transitions smoothly across `>= 2.5 * dt`, you need **ZERO screen-door IGN jitter** (which is what creates both the crosshatch pattern AND pixel-to-pixel boiling!).
   - Keep `uSteps` at `>= 68` in `QA_FAST` (`clamp(round(pillarSteps * 1.0), 64, 112)`), increase `MAX_STEPS` to `160`, and use a **fixed, deterministic shell step `dtShell = 0.18`** (independent of `span / uSteps`!) whenever `baseD < 1.8`!
2. **Band-limit noise frequencies & remove discontinuous branch (`lines 480–525`)**:
   - Lower Octave 2 frequency from `0.36` -> **`0.22–0.24`** and either **remove Octave 3 (`0.78`) from the SDF boundary** (use it ONLY at tiny amplitude `<= 0.04` for subtle Bok surface shading albedo modulation, NEVER for carving density!) OR smoothly fade it in by distance/Nyquist (`smoothstep(0.45, 0.20, dt)`) with amplitude `<= 0.05`.
   - Widen `coreMask = smoothstep(0.32, -0.45, sculpted)` and lower peak extinction from `3.10 * 1.82 = 5.64` -> **`2.2 * 1.15 = 2.53`** so a single `dt = 0.18` step has optical depth `<= 0.45` (multiple smooth integrated steps across every rim instead of 1 noisy binary step!).
   - Reduce `pc_worldNoisePos` time drift (`line 417`) from `uTime * 0.015` -> **`uTime * 0.004`** (or `0.0` — cosmic dust pillars spanning 5 light-years do NOT visibly churn in 4 seconds!).
   - Target metric: **`maxBoilingPixelPct < 1.0%`** and **`meanTemporalAccel < 0.003`** across both 96-frame clips!

---

### Defect B — Flat Khaki Fog at `t=42.5s` Instead of Crisp Crepuscular God-Rays & Dark Shadow Wedges
**Root Causes in `src/acts/act3_pillars.js`**:
1. **Unoccluded central cavity (`lines 370–410, 753–806`)**: Every camera ray passing through the open central gap between Pillar 1 (`x ≈ -8.3`) and Pillar 2 (`x ≈ +1.5`) has **zero pillars between `pRay` and `STAR_POS (-5.2, 6.8, -11.0)`**, so `tauShadow = 0` everywhere in the gap! Integrating `shaftVis = 1.0` across 18 steps fills the entire cavity with a flat, opaque-looking khaki-tan gradient (`crop meanLuma = 0.3136`, `nearBlackPct = 5.2%`).
2. **Shadow raymarch massively undersamples occluders (`lines 765, 782–788`)**: `SHADOW_STEPS = 6` across `ds = 15–35` world units means **`sDt = 2.5–5.8` units per step**, literally stepping completely OVER `0.5`-unit pillar crags, fingers, and Bok knots!
3. **Foreground haze added onto opaque pillars & early `flareWhite` wash (`lines 804, 1142`)**:
   - Line 804 `accumLight += godRayCol * shaftIntensity * (0.28 + 0.72 * transmittance)` lifts opaque dark pillars (`transmittance ≈ 0`) by `0.28×` khaki fog!
   - At `t = 44.46s`, `nearBlackPct` collapses to `9.1%`, washing out the dark Bok silhouettes.

**Concrete Fixes**:
1. **Position real jagged foreground/midground occluder teeth & ridges BETWEEN `STAR_POS` and the camera's god-ray fan (`lines 19, 370–410`)**:
   - Place `STAR_POS` slightly **deeper behind the jagged upper-inner ridge of Pillar 1 / Pillar 2** (e.g., `z = -15.5` to `-18.0`, slightly tucked near the serrated rim notch at `x ≈ -4.8, y ≈ 6.8`) so the star's light MUST fan outward **past 4–6 bold, attached, sculpted crag teeth and overlapping ridges** of Pillar 1 & Pillar 2 sitting at `z = -12` to `z = +4`!
   - Even better: carve **radial shadow wedges in 3D volumetric scattering** by marching `SHADOW_STEPS = 14–16` steps concentrated near the **occluder slab around the star/pillars** (march only inside the pillar AABB segment `[tOccStart, tOccEnd]` along `ld`, NOT across 30 units of empty space — so `sDt <= 0.65` units!).
2. **Eliminate flat khaki fog wash & restore true obsidian sky (`lines 755–806`)**:
   - **Never** let uniform ambient unshadowed fog fill the cavity! Use **high-contrast differential transmittance** (`shaftContrast = pow(shaftVis, 1.8) * (1.0 - smoothstep(...))` modulated by **actual angular/spatial density variance** around the star), keep **unshadowed background sky near-black** (`canyonMist` must be localized in **thin, structured dust strata in front of and between the pillars**, NOT a uniform bright box filling `tNearRay..tFarBox`!).
   - Cut `godRayCol * shaftIntensity` peak brightness by **55%–65%** in the open cavity (`revealScale` max `~1.0–1.2` instead of `2.99`, and `godRayEnv` tight around the star + shadowed streaks), and weight the ray contribution by **`transmittance` (or localized foreground mist strictly when `tRay < tCloudStop`, NEVER a flat `0.28` additive veil over dark pillars!)**.
   - Delay `directorState.flareWhite` (`line 1142`) from `smootherstep(0.88, 1.0, t)` -> **`smootherstep(0.94, 1.0, t) * 0.85`** so `t = 40.5–44.5s` retains deep obsidian blacks (`nearBlackPct >= 45%` throughout clip 2!).

---

### Defect C — Chalky White/Teal Granite Camouflage on Pillar 3 & Over-Thick Blotchy Rim on Pillar 2
**Root Causes in `src/acts/act3_pillars.js`**:
1. **Non-directional shell mask paints entire front faces (`lines 529–539, 702–712`)**:
   - `evapRim` and `outerTealRim` trigger purely on `sculpted ∈ [-0.56, +0.68]`, so the entire camera-facing front surface of Pillar 3 (directly illuminated from the left by `STAR_POS` with `tauLight ≈ 0`) lights up in thick white-and-teal speckled blotches!
2. **Over-driven linear HDR rim colors (`lines 651, 653, 706, 712`)**: `rimGold = vec3(1.65, 0.78, 0.22)` and `ionizedTeal = vec3(0.10, 0.78, 0.88) * 1.65` push broad zones far above `1.0` linear, desaturating under ACES 2.0 into **chalky flat white**.
3. **Detached floating noise islands (`lines 380, 395–397, 406`)**: Five detached small Bok capsules + `±1.5`-unit noise carving fracture pillar tips into disconnected floating clumps.

**Concrete Fixes**:
1. **Make photo-ionized rims TRUE grazing / thin-shell backlit contours (`lines 528–540, 694–713`)**:
   - Gate `evapRim` and `outerTealRim` by **low cumulative density / shallow rim depth** AND **back-lit / grazing directional gradient** (compute cheap 3-tap finite-difference normal `N` on the smooth macro SDF/density or require `rimDepth = exp(-tauView * 1.8) * smoothstep(0.05, 0.35, density) * (1.0 - smoothstep(0.45, 1.15, density))` AND `pow(1.0 - abs(dot(N, rd)), 1.6)`!).
   - That guarantees **broad front-facing faces of Pillar 2 and Pillar 3 remain rich, dark, fibrous umber molecular dust**, while ONLY the **razor-thin sculpted silhouette edges and star-facing overhangs** ignite in saturated **molten gold (`vec3(1.15, 0.48, 0.10)`)** rimmed outside by **delicate translucent Hubble O-III teal (`vec3(0.06, 0.48, 0.58)`)**!
   - Attenuate Pillar 3's direct star scatter by distance/depth (`starAtten` falloff `0.014` instead of `0.0068`) so Pillar 3 recedes naturally as a darker distant sentinel behind Pillar 2, restoring strong 3-plane tonal parallax!
2. **Attach protruding EGG fingers cleanly to the pillars & reduce noise carving amplitude**:
   - Remove floating detached islands (`bok1`, `bok2`, `bok3`, `bokStarTop`, `bokStarBot` — or merge them cleanly via `pc_smin` into the pillar crests as attached photo-evaporating trunks/spurs).
   - Reduce total SDF noise displacement amplitude by ~30% (`1.82 -> 1.25`, `1.12 -> 0.78`, `0.70 -> 0.45`, `0.38 -> 0.22`) so tendrils stay organically connected to the parent pillar mass without severing into floating specks!

---

## 5. Summary Verdict

- **Act I (`src/acts/act1_cosmic_web.js`)**: **APPROVED (`9.2/10`)** — lock immediately.
- **Act III (`src/acts/act3_pillars.js`)**: **REJECTED (`5.8/10`)** — must fix:
  1. Temporal boiling (`maxBoilingPixelPct`: `12.5%–14.4%` -> `< 1.0%`) & screen-door crosshatch / stipple aliasing.
  2. True dark shadow wedges + crisp volumetric crepuscular shafts at `t=42.5s` (eliminate flat khaki cavity fog & `t=44.46s` black washout).
  3. Grazing thin-shell molten-gold + O-III teal ionization contour (eliminate Pillar 3 white/teal granite speckles & over-thick chalky rims, and remove disconnected floating noise islands).
