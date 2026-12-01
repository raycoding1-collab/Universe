# UNIVERSE — Pass 3 Adversarial Visual QA & Cinema Gate Report

- **Reviewer**: `@verifier` (Adversarial Visual QA Supervisor & IMAX Cinematography Critic)
- **Date**: 2026-12-01
- **Resolution / Preset**: `1280×536` (`2.39:1` CinemaScope), `QA_FAST` (headless Google Chrome + SwiftShader WebGL2)
- **Automated Verification (`node qa/verify_pipeline.mjs --pass 3`)**: **FAIL** — `1 Hard Failure | 0 Warnings` (`clip_act2_to_act3: allBlackFrames = 5`, expected `0`)
- **Telemetry Source**: [`qa/output/pass3/telemetry.json`](../output/pass3/telemetry.json)
- **Visual Evidence Inspected via `view_file`**:
  - Contact sheets: [`pass1/contact_sheet.png`](../output/pass1/contact_sheet.png), [`pass2/contact_sheet.png`](../output/pass2/contact_sheet.png), [`pass3/contact_sheet.png`](../output/pass3/contact_sheet.png)
  - All 12 full-resolution Pass 3 keyframes in `qa/output/pass3/frames/` (`frame_00` through `frame_11`)
  - Both 96-frame (`24 fps`, 4.0s) motion preview temporal strips:
    - [`qa/output/pass3/clip_act2_to_act3_strip.png`](../output/pass3/clip_act2_to_act3_strip.png) (`t = 28.0 → 32.0s`)
    - [`qa/output/pass3/clip_act4_blackhole_strip.png`](../output/pass3/clip_act4_blackhole_strip.png) (`t = 53.0 → 57.0s`)

---

## 1. Executive Verdict: **PASS 3 REJECTED — 1 / 6 Acts Pass the Mandatory 9/10 Cinema Gate (Plus 1 Automated Hard Failure)**

Pass 3 delivered huge visual leaps across the board — **Act I** now cleanly clears the 9/10 Cinema Gate across all 8 criteria, **Act II** completely eliminated its Pass 2 bulge shell border (and would pass visually at 9/10 except for the automated `allBlackFrames = 5` hard failure in `clip_act2_to_act3`), **Act III** eliminated its Pass 2 diagonal checkerboard IGN stippling, **Act IV** completely eliminated shadow stars and the 3:05 o'clock notch with rock-solid motion stability (`maxGridDelta = 0.002406`, `0` flicker spikes), **Act V** eliminated pale-blue boulder cutout rims with a breathtaking ringed gas giant in `frame_09`, and **Act VI** nailed the framing, razor-thin anamorphic eclipse streak, amber-to-cobalt limb, and delicate coastal night-side city lights.

**HOWEVER, strict adversarial inspection reveals 5 concrete, high-visibility defects and 1 automated hard failure that prevent clearing `FINAL_4K` export:**
1. **Automated Hard Failure (`director.js`)**: `clip_act2_to_act3` produces **5 consecutive all-black frames** (`p99Luma < 0.01`, `minMeanLuma = 0.000014`) at `t ≈ 29.75–29.96s` because `dustWipeEnv` (`fadeBlack = 0.92`) stacks on top of Act II's dark dust lane occluder.
2. **Act III (`act3_pillars.js`)**: Left pillar is a **flat pitch-black `#000000` ink cutout** with zero sculpted internal dust relief (`frame_04`, `frame_05`), while the right pillar displays **hollow circular black donut rings** at its peak and **scattered dark rusty-orange freckle spots** across its cyan face (`frame_04`).
3. **Act IV (`blackhole.glsl.js`, `act4_black_hole.js`)**: Accretion arches STILL show **15–20 crisp concentric "vinyl-record" stripes** instead of broad cloudy turbulent MHD plasma, visible **jagged stair-stepping** along the blazing 2–5 o'clock inner photon-ring boundary, and **noisy bright rim speckles** on clipped corner debris shards (`frame_06`, `frame_07`).
4. **Act V (`act5_genesis_worlds.js`)**: A **giant milky-grey polygonal smudge blob** (`BOKEH_SHARD` displaced rock mesh rendered semi-transparently right in front of the 100mm lens) sits directly over the gas giant's lower-center sunlit limb in `frame_08` (`t=68.0s`), severely degrading an otherwise 10/10 hero shot!
5. **Act VI (`atmosphere.glsl.js`, `act6_pale_blue.js`)**: Polar aurora curtains project as **detached flat turquoise bars with abrupt hard vertical square cutoffs** floating above the north pole and below the south pole (`frame_10`, `frame_11`); background starfield remains **far too bright** during eclipse/daylight Earth exposure (`brightness: 0.82`); and sunlit Earth clouds look slightly like **opaque high-contrast brushstroke commas** with harsh dark drop-shadows (`frame_11`).

---

## 2. Pass 1 → Pass 2 → Pass 3 Cinema Gate Progression (Mandatory Floor: ≥ 9/10 on EVERY Criterion)

### Pass 3 Detailed 8-Criteria Scorecard
| Act | (1) Silhouette & Comp | (2) 3-Layer Parallax | (3) True Blacks & DR | (4) Astrophysical Fidelity | (5) Volumetric & Micro-Detail | (6) Temporal Stability | (7) Optical Restraint | (8) Audio-Visual Sync | Min Score | Pass 3 Gate |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Act I — The Cosmic Web** | 9/10 | 9/10 | 10/10 | 9/10 | 9/10 | 9/10 | 9/10 | 9/10 | **9/10** | **PASS** |
| **Act II — The Spiral Cathedral** | 9/10 | 9/10 | 9/10 | 9/10 | 9/10 | **7/10*** | 9/10 | 9/10 | **7/10** | **REJECTED** |
| **Act III — Pillars of Creation** | **8/10** | 9/10 | 9/10 | **8/10** | **8/10** | 9/10 | 9/10 | 9/10 | **8/10** | **REJECTED** |
| **Act IV — The Relativistic Abyss** | 9/10 | 9/10 | 10/10 | **8/10** | **8/10** | 10/10 | 9/10 | 9/10 | **8/10** | **REJECTED** |
| **Act V — Genesis of Worlds** | **6/10** | **6/10** | 9/10 | **8/10** | **6/10** | **8/10** | **6/10** | 9/10 | **6/10** | **REJECTED** |
| **Act VI — The Pale Blue Threshold** | 9/10 | 9/10 | 9/10 | **7/10** | **8/10** | 9/10 | **8/10** | 9/10 | **7/10** | **REJECTED** |

*\*Act II's keyframes (`frame_02`, `frame_03`) both hit 9/10 visually; its 7/10 on Criterion (6) is strictly due to the automated Hard Failure (`5 all-black frames` at `t ≈ 29.75–29.96s` in `clip_act2_to_act3`).*

### Cross-Pass Progression Summary (Min Score Across All 8 Criteria)
| Act | Pass 1 Min | Pass 2 Min | Pass 3 Min | Key Delta (Pass 2 → Pass 3) |
| :--- | :---: | :---: | :---: | :--- |
| **Act I — Cosmic Web** | 4/10 (REJECT) | 7/10 (REJECT) | **9/10 (PASS)** | Premature `t=4.0s` proto-spiral removed; 6–7 continuous cobalt/gold web bridges converge cleanly into hub. |
| **Act II — Spiral Cathedral** | 2/10 (REJECT) | 7/10 (REJECT) | **7/10 (REJECT)** | Bulge oval shell border completely eliminated! Blocked solely by 5 all-black transition frames in `clip_act2_to_act3`. |
| **Act III — Pillars of Creation** | 4/10 (REJECT) | 7/10 (REJECT) | **8/10 (REJECT)** | Diagonal IGN checkerboard stippling resolved; god-rays crisp. Remaining: flat `#000` left pillar cutout, hollow right-peak donut, rusty face freckles. |
| **Act IV — Relativistic Abyss** | 6/10 (REJECT) | 7/10 (REJECT) | **8/10 (REJECT)** | Zero shadow stars, zero 3:05 notch, crisp Doppler contrast & smooth 96f motion. Remaining: concentric vinyl stripes, 2–5 o'clock jagged inner edge, corner shard rim speckles. |
| **Act V — Genesis of Worlds** | 1/10 (REJECT) | 7/10 (REJECT) | **6/10 (REJECT)** | Pale-blue boulder rims fixed & `frame_09` gas giant/rings/Mie star is 10/10, **but** new Pass 3 `BOKEH_SHARD` mesh introduced a giant milky-grey polygonal blob over `frame_08`'s hero limb! |
| **Act VI — Pale Blue Threshold** | 5/10 (REJECT) | 6/10 (REJECT) | **7/10 (REJECT)** | Razor-thin anamorphic eclipse streak, amber-to-cobalt limb, and delicate coastal city lights are major wins. Remaining: hard-edged floating polar aurora bars, overly bright daylight/eclipse starfield, brushstroke cloud edges. |

---

## 3. Pass 3 Automated Telemetry Summary (`verify_pipeline.mjs --pass 3`)

| Check | Status | Actual | Expected | Severity |
| :--- | :---: | :--- | :--- | :---: |
| Console / Page / WebGL-GLSL Errors | **PASS** | `0 / 0 / 0` | `<= 0` | HARD_FAIL |
| All 12 Keyframes Captured | **PASS** | `12 / 12` | `12` | HARD_FAIL |
| Keyframes: Zero All-Black Frames | **PASS** | `0` | `0` | HARD_FAIL |
| Keyframes: No Overexposed Frames (`>15%`) | **PASS** | `0` (`max 0.07%`) | `<= 15%` | HARD_FAIL |
| Keyframes: True Black Floor Preserved | **PASS** | `0 washed-out` | `0` | WARN |
| Both 4s Motion Clips Captured (`96f @ 24fps`) | **PASS** | `2 / 2` | `>= 2` | HARD_FAIL |
| `clip_act2_to_act3`: Zero All-Black Frames | **FAIL** | **`5`** | **`0`** | **HARD_FAIL** |
| `clip_act2_to_act3`: Clipped / Flicker / Max Delta | **PASS** | `0% / 0 / 0.019693` | `<=15% / <=3 / <=0.12` | HARD/WARN |
| `clip_act4_blackhole`: Zero All-Black Frames | **PASS** | `0` | `0` | HARD_FAIL |
| `clip_act4_blackhole`: Clipped / Flicker / Max Delta | **PASS** | `0% / 0 / 0.002406` | `<=15% / <=3 / <=0.12` | HARD/WARN |
| Audio Peak / Clipping Samples | **PASS** | `-1.5 dBFS` / `0` | `<= -1.0 dBFS` / `0` | HARD_FAIL |
| Audio Dynamic Silence Dip (`74.5–77.0s`) | **PASS** | `-60.535 dBFS` (`45.89 dB` drop) | `<= -24 dBFS` | HARD_FAIL |

### Per-Keyframe Luminance & Render Telemetry (`qa/output/pass3/telemetry.json`)
| # | Act | `t` (s) | Title | `meanLuma` | `p05` | `p50` | `p95` | `p99` | Near-Black (`<0.005`) | Clipped (`>0.99`) | Render (ms) | Draw Calls | Visual Verdict |
| :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | Act I | 4.0 | Establishing | `0.0182` | `0.0000` | `0.0000` | `0.0674` | `0.5367` | `86.1%` | `0.00%` | 2.8 | 28 | **PASS (9/10)** — Zero premature proto-spiral; crisp 3D web filaments & true-black voids |
| 2 | Act I | 11.5 | Supercluster Hub | `0.0547` | `0.0000` | `0.0000` | `0.4712` | `0.8553` | `70.4%` | `0.05%` | 29.1 | 21 | **PASS (9/10)** — Clean spiral emergence aligned to Act II scale & pitch |
| 3 | Act II | 18.0 | Spiral Cathedral | `0.0637` | `0.0000` | `0.0000` | `0.4682` | `0.8465` | `68.1%` | `0.07%` | 396.9 | 18 | **PASS (9/10)** — Bulge shell border gone; rich gold core, blue arms, pink H-II knots, dark shock lanes |
| 4 | Act II | 26.0 | Dust Lane Approach | `0.0817` | `0.0000` | `0.0117` | `0.4976` | `0.7331` | `38.8%` | `0.00%` | 1.1 | 18 | **PASS (9/10)** — Sweeping close-up; minor polish: soften 2 thin sharp dark ribbon strokes in lower-center |
| 5 | Act III | 34.0 | Pillars of Creation | `0.0490` | `0.0000` | `0.0000` | `0.3196` | `0.5943` | `68.9%` | `0.00%` | 339.5 | 13 | **REJECT (8/10)** — Left pillar flat `#000` cutout; right pillar has hollow circular donut tip & rusty freckles |
| 6 | Act III | 42.5 | Newborn Star God-Rays | `0.0792` | `0.0000` | `0.0010` | `0.4164` | `0.6657` | `53.7%` | `0.00%` | 1.2 | 13 | **REJECT (8/10)** — Great god-rays & streak, but left 35% foreground pillar is flat featureless black silhouette |
| 7 | Act IV | 51.0 | Relativistic Abyss | `0.0567` | `0.0000` | `0.0000` | `0.4399` | `0.7791` | `76.2%` | `0.00%` | 388.0 | 11 | **REJECT (8/10)** — Zero shadow stars/notch, but concentric vinyl stripes, 2–5 o'clock jagged inner limb, noisy corner shards |
| 8 | Act IV | 58.0 | Doppler Limb Sweep | `0.0550` | `0.0000` | `0.0000` | `0.4233` | `0.7996` | `73.7%` | `0.00%` | 1.6 | 11 | **REJECT (8/10)** — Same concentric vinyl stripes on top/bottom arches + jagged inner shadow boundary |
| 9 | Act V | 68.0 | Protoplanetary Rings | `0.1217` | `0.0020` | `0.0098` | `0.5367` | `0.7527` | `23.5%` | `0.00%` | 425.8 | 20 | **REJECT (6/10)** — Giant milky-grey polygonal `BOKEH_SHARD` smudge covering bottom-center planet limb! |
| 10 | Act V | 73.5 | Gas Giant Eclipse | `0.1599` | `0.0020` | `0.0088` | `0.6403` | `0.7458` | `27.9%` | `0.00%` | 1.4 | 20 | **NEAR-PASS (9/10)** — Stunning Saturn rings & Mie star scatter; minor dark-pebble fill & tiny bottom-right artifact line |
| 11 | Act VI | 80.5 | Eclipse Ignition | `0.0041` | `0.0000` | `0.0000` | `0.0000` | `0.0938` | `97.5%` | `0.00%` | 999.9 | 21 | **REJECT (7/10)** — Great streak/limb/city lights, but detached flat polar aurora bars with hard vertical cutoffs & bright starfield |
| 12 | Act VI | 85.5 | Pale Blue Crescent | `0.0089` | `0.0000` | `0.0000` | `0.0059` | `0.3460` | `94.9%` | `0.00%` | 1.1 | 19 | **REJECT (7/10)** — Floating square-cut bottom aurora ribbon, overly bright daylight starfield, thick brushstroke clouds |

---

## 4. Surgical Defect Diagnostics & Exact Numeric Fixes for Pass 4

### A. `@director-audio` — [`src/director.js`](../../src/director.js)
1. **HARD FAILURE — 5 All-Black Frames in `clip_act2_to_act3` (`t ≈ 29.75–29.96s`)**:
   - **Root Cause**: [`src/director.js#L460-L464`](../../src/director.js#L460-L464) sets `dustWipeEnv = smootherstep(29.35, 29.92, t) * (1.0 - smootherstep(30.08, 30.52, t)) * 0.92`, attenuating the scene by `92%` (`0.08×`) right while Act II's foreground dust occluder wall already darkens the frame to `p99 ≈ 0.04`, crushing 5 consecutive frames below `p99Luma < 0.01` (`minMeanLuma = 0.000014`).
   - **Fix**: Reduce peak `dustWipeEnv` in `src/director.js` line 462 from `0.92` → **`0.74`** (and tighten envelope to `smootherstep(29.48, 29.94, t) * (1.0 - smootherstep(30.04, 30.42, t)) * 0.74`), ensuring faint foreground backlit dust and emerging Act III gold rims maintain `p99Luma >= 0.022` across all 96 frames (`allBlackFrames = 0`).

### B. `@acts-deep` — [`src/acts/act3_pillars.js`](../../src/acts/act3_pillars.js) (and minor polish in [`src/acts/act2_spiral_cathedral.js`](../../src/acts/act2_spiral_cathedral.js))
1. **Act III — Flat `#000000` Left Pillar Cutout (`frame_04`, `frame_05`)**:
   - **Root Cause**: In [`src/acts/act3_pillars.js#L413`](../../src/acts/act3_pillars.js#L413) & [`#L458`](../../src/acts/act3_pillars.js#L458), `charredUmber = vec3(0.0022, 0.0016, 0.0015)` with `deepScatter = charredUmber * (0.30 + 0.45 * powder)` renders Pillar 1's entire camera-facing body (where `tauLight > 6.5` eclipses the O-star) as flat featureless `#000000` black (`~0.001` linear).
   - **Fix**: Lift shadowed multiple-scatter umber/ochre dusty relief on dense pillar fronts: compute a subtle sculptural normal/billow gradient from `lo.r` and `hi.b` inside `pc_sampleDensityHero` (or use `sculpted` depth + vertical UV gradient) so `deepScatter = vec3(0.036, 0.021, 0.014) * (0.35 + 0.65 * powder) * (0.45 + 0.55 * smoothstep(-1.4, 0.4, sculpted))`, revealing rich dark-chocolate 3D dusty folds inside Pillar 1 while keeping space voids pure black (`0.000`).
2. **Act III — Hollow Circular Black Donut Peaks & Rusty Freckles on Right Pillar (`frame_04`)**:
   - **Root Cause**: In [`src/acts/act3_pillars.js#L305-L314`](../../src/acts/act3_pillars.js#L305-L314), `evapRim = smoothstep(1.10, 0.10, sculpted) * (1.0 - smoothstep(-0.14, -0.96, sculpted))` drops abruptly to `0.0` whenever `sculpted < -0.96`, AND strong `worleyCarve` (`1.85 / 1.18`) carves isolated deep spots (`< -0.96`) surrounded by bright white-cyan rings — creating a hollow black circular O-ring at Pillar 3's tip and ~25 small rusty-orange polka-dot pockets on its body.
   - **Fix**: Soften `evapRim`'s inner cutoff to `(1.0 - smoothstep(-0.35, -1.75, sculpted))`, lower `worleyCarve` weights (`1.85, 1.18` → **`1.15, 0.68`**), and blend a continuous warm-gold / soft-teal diffuse surface scatter term (`directTrans * vec3(0.55, 0.42, 0.30) * 0.45`) across dense lit pillar tops (`p3` and `p2`) so peaks read as solid sculpted glowing molecular towers rather than hollow black rings.
3. **Act II (Minor Polish — already 9/10 visually)**: Soften the 2–3 slightly crisp dark wireframe-like inner dust-ribbon lines crossing the lower-center blue spiral arm in `frame_03` (`t=26.0s`) by increasing edge FBM feathering on `createDustLaneRibbons` alpha.

### C. `@core-shaders` & `@acts-close` — Act IV ([`src/shaders/blackhole.glsl.js`](../../src/shaders/blackhole.glsl.js), [`src/acts/act4_black_hole.js`](../../src/acts/act4_black_hole.js))
1. **Persistent Concentric "Vinyl-Record" Stripes (`frame_06`, `frame_07`, `clip_act4_blackhole`)**:
   - **Root Cause**: [`src/shaders/blackhole.glsl.js#L85-L89`](../../src/shaders/blackhole.glsl.js#L85-L89) computes `phi = angle - 1.60 * logR + omegaR * uTime` and evaluates 3D noise at `pSpiral = vec3(r * cos(phi), ..., r * sin(phi))`. Because `r ∈ [2.9, 14.5]`, differential rotation `omegaR * uTime` plus `-1.60 * logR` produces radial shear `r * d(phi)/dr` that stretches 3D noise azimuthally by `6×–10×` into crisp parallel concentric rings!
   - **Fix**: Eliminate unbounded differential windup! Use **dual-phase temporal flow-map advection** (`phase0 = fract(uTime * 0.065)`, `phase1 = fract(uTime * 0.065 + 0.5)`, triangle blend `abs(2.0 * phase0 - 1.0)`) so `omegaR * (phase * 4.0)` NEVER shears past `~0.5 rad`, lower logarithmic spiral pitch (`-1.60 * logR` → **`-0.85 * logR`**), and blend 55% **broad low-frequency isotropic 3D cloud turbulence** sampled directly in `(p.xz * 0.28)` + 45% gently spiraled warped `plasmaFbm` (`scale 0.32`) so the upper and lower Einstein arches read as **broad, billowing, cloudy turbulent MHD plasma** with ZERO concentric vinyl grooves!
2. **Jagged Stair-Stepping Along 2–5 O'clock Inner Photon-Ring Edge (`frame_06`, `frame_07`)**:
   - **Root Cause**: [`src/shaders/blackhole.glsl.js#L318-L325`](../../src/shaders/blackhole.glsl.js#L318-L325) & [`#L378-L387`](../../src/shaders/blackhole.glsl.js#L378-L387) use `stepSpace = 0.052` near `r = 1.5 Rs` with per-pixel `ignDither` on `i == 0` feeding a binary `minR <= 1.515 * RS` capture test, causing pixel-level stairstep teeth right along the blazing blue-white inner shadow limb.
   - **Fix**: Refine photon-sphere step size (`r < 2.6 * RS`: `clamp(0.036 * (r - 0.88 * RS), 0.022, 0.24)`), reduce initial step jitter amplitude (`0.45 + 0.55 * jitter` → **`0.82 + 0.18 * jitter`**), and widen `escBlend = smoothstep(1.505 * RS, 1.625 * RS, minR)` so the inner shadow boundary is razor-smooth and anti-aliased.
3. **Noisy Pixelated Rim Speckles on Corner Debris Shards (`frame_06`, `frame_07`)**:
   - **Fix (`src/acts/act4_black_hole.js`)**: Clamp debris shard grazing Fresnel specular (`<= 0.45`) and nudge bottom-left/bottom-right foreground shards slightly inward or further off-frustum so clipped dark silhouettes never leave bright purple/white sparkle artifacts at the frame borders.

### D. `@acts-close` — Act V ([`src/acts/act5_genesis_worlds.js`](../../src/acts/act5_genesis_worlds.js))
1. **CRITICAL — Giant Milky-Grey Polygonal Smudge Blob Covering Gas Giant Limb (`frame_08` @ `t=68.0s`)**:
   - **Root Cause**: [`src/acts/act5_genesis_worlds.js#L357-L442`](../../src/acts/act5_genesis_worlds.js#L357-L442) (`BOKEH_SHARD_VERT` / `BOKEH_SHARD_FRAG`) renders displaced low-poly 3D rock meshes (`vBoost = 1.35`) right in front of the 100mm telephoto lens with flat milky-grey translucent shading (`alpha` up to `0.72`). At `t=68.0s`, a ~200×180px polygonal grey smudge sits right over the planet's sunlit bottom-center limb (`x ≈ 45–56%, y ≈ 70–100%`), completely shattering photorealism!
   - **Fix**:
     - **Replace** the displaced 3D rock `BOKEH_SHARD` meshes with **true circular/soft-aperture camera-facing billboard bokeh discs** (pure radial Gaussian/Airy falloff `exp(-r2 * 5.0)` from quad UV center — ZERO polygonal rock outlines!), reduce their max opacity (`0.72` → **`0.18–0.26`**), warm-tint them subtly to match sunlit ring dust (`vec3(0.95, 0.86, 0.72)`), and strictly confine them to the extreme lower-left/far-right frame corners (`|ndc.x| > 0.76`, `ndc.y < -0.58`) — NEVER overlapping the center 70% or the gas giant limb!
     - Gently lift dark pebble planet-side bounce fill (`ambient 0.005` → `0.012` warm ochre ring-shine on `facingGiant`) so foreground pebbles in `frame_08`/`frame_09` read as 3D sunlit/ring-lit ice-rock rather than flat black dots, and check the faint 1px horizontal line near bottom-right (`y ≈ 94%`) of `frame_09`.

### E. `@core-shaders` & `@acts-close` — Act VI ([`src/shaders/atmosphere.glsl.js`](../../src/shaders/atmosphere.glsl.js), [`src/acts/act6_pale_blue.js`](../../src/acts/act6_pale_blue.js))
1. **Detached Polar Aurora Bars with Hard Vertical Square Cutoffs (`frame_10`, `frame_11`)**:
   - **Root Cause**: [`src/acts/act6_pale_blue.js#L506-L519`](../../src/acts/act6_pale_blue.js#L506-L519) places 4 conical ring frustums at `lat = ±70.5°..72.5°` reaching `R = 27.15` (`1.15` units outside `PLANET_RADIUS = 26.0`), and [`src/shaders/atmosphere.glsl.js#L568`](../../src/shaders/atmosphere.glsl.js#L568) uses `fresnelSoft = smoothstep(0.02, 0.36, ndotv)`, which stays bright right up to the ring's left/right silhouette folds! Viewed nearly edge-on, both north and south curtains appear as flat turquoise bars hovering detached above/below Earth with abrupt vertical square cutoff ends.
   - **Fix**:
     - Lower aurora shell altitude in `src/acts/act6_pale_blue.js` from `26.18..27.15` → **`26.04..26.55`** (hugging the atmospheric limb tightly instead of floating detached in space!) and increase polar oval radius slightly (`lat = 66.5°..69.5°`) with subtle organic `sin(lon * 2.0)` latitude wave so it drapes organically over the dark polar cap.
     - In `AURORA_FRAG` (`src/shaders/atmosphere.glsl.js` line 568), enforce a silky limb-fold taper (`float fresnelSoft = pow(smoothstep(0.16, 0.72, ndotv), 1.65);`) AND multiply by an organic azimuthal curtain-breakup envelope (`pow(smoothstep(-0.15, 0.80, wave1 * 0.65 + broadDrift * 0.45), 1.7)`) so aurora ribbons feather seamlessly into pure darkness with ZERO hard vertical cutoff edges!
2. **Starfield Too Bright During Solar Eclipse & Sunlit Earth (`frame_10`, `frame_11`)**:
   - **Root Cause**: [`src/acts/act6_pale_blue.js#L403`](../../src/acts/act6_pale_blue.js#L403) initializes `starfield` at `brightness: 0.82` with no daylight/eclipse exposure dimming — making hundreds of bright stars blaze right next to the solar diamond-ring flare and sunlit Earth!
   - **Fix**: Reduce Act VI `starfield` `brightness` from `0.82` → **`0.22`** (and modulate smoothly via `uBrightness` from `0.26` during eclipse `t=77–81s` down to `0.15` during full sunlit Earth crescent `t=83–87s`) so the scene matches authentic orbital Apollo/ISS dynamic range!
3. **Slightly Stylized "Brushstroke Comma" Clouds & Harsh Drop-Shadows (`frame_11`)**:
   - **Fix (`src/shaders/atmosphere.glsl.js` `CLOUD_FRAG` / `SURFACE_FRAG`)**: Soften cloud coverage threshold ramp (wider feathering `smoothstep(0.28, 0.78, ...)` blended with high-frequency wispy stratocumulus/cirrus detail) and soften cloud-shadow attenuation on ocean/continents from near-black drop-shadows to natural atmospheric blue-tinted ambient shadow (`mix(vec3(0.42, 0.48, 0.58), vec3(1.0), cloudShadow)`).

---

## 5. Pass 4 Re-Verification Gate

Once the targeted fixes above are applied by `@director-audio`, `@acts-deep`, `@core-shaders`, and `@acts-close`, `@verifier` will execute **Pass 4** full capture + `verify_pipeline.mjs --pass 4` to confirm **0 Hard Failures, 0 Warnings**, and **≥ 9/10 across ALL 8 Cinema Gate criteria for ALL 6 Acts** before clearing `FINAL_4K` master rendering.
