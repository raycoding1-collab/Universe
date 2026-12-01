# UNIVERSE — Pass 1 Adversarial Visual QA & Cinema Gate Report

- **Reviewer**: `@verifier` (Adversarial Visual QA Supervisor & IMAX Cinematography Critic)
- **Date**: 2026-12-01
- **Resolution / Preset**: `1280×536` (`2.39:1` CinemaScope), `QA_FAST` (headless Google Chrome + SwiftShader WebGL2)
- **Telemetry Source**: [`qa/output/pass1/telemetry.json`](../output/pass1/telemetry.json)
- **Visual Evidence Inspected via `view_file`**:
  - [`qa/output/pass1/contact_sheet.png`](../output/pass1/contact_sheet.png)
  - All 12 keyframes in `qa/output/pass1/frames/` (`frame_00` through `frame_11`)
  - Transition & diagnostic stills (`t = 13.5, 14.0, 14.5, 66.5, 70.0, 78.0, 82.5, 86.5s`, plus unobstructed Act V gas giant renders)
  - Motion sequences & strips: `clip_act2_to_act3_partial.mp4` (`t = 28.0–30.6s`, 63 frames @ 24fps + 8-frame strip) and `clip_act4_blackhole_sampled.mp4` (`t = 53.0–57.0s`, 8 evenly spaced frames + strip)

---

## 1. Executive Verdict: **PASS 1 REJECTED — 0 / 6 Acts Pass the 9/10 Cinema Gate**

While the technical foundation compiles cleanly with **0 console errors, 0 page errors, 0 WebGL/GLSL errors, 0 all-black frames, 0 clipped frames (`max clippedPct = 0.01%`), and compliant audio mastering (`peak = -1.5 dBFS`, `0 clipped samples`, `-60.535 dBFS` vacuum silence dip at `74.5–77.0s`)**, **every single Act exhibits critical visual, geometric, shader, or SwiftShader performance defects** that drop it well below the mandatory **9/10** bar across multiple Cinema Gate criteria.

> **Critical Infrastructure Bottleneck Discovered**: SwiftShader CPU wall-clock rendering of **Act III** (`~16.7–17.2s/frame`!) and **Act IV** (`~17.6s/frame`!) caused the full 96-frame clip capture to exceed 300s and hit Playwright's screenshot timeout at frame 63 of Clip 1. This directly threatens both Pass 2 full-clip QA turnaround and `FINAL_4K` (`2,160 frames` @ `3840×1608`) export feasibility. Optimization recommendations are included under `@core-shaders`, `@acts-deep`, and `@acts-close`.

---

## 2. Pass 1 Cinema Gate Score Matrix (Mandatory Floor: ≥ 9/10 on EVERY Criterion)

| Act | (1) Silhouette & Comp | (2) 3-Layer Parallax | (3) True Blacks & DR | (4) Astrophysical Fidelity | (5) Volumetric & Micro-Detail | (6) Temporal Stability | (7) Optical Restraint | (8) Audio-Visual Sync | Min Score | Gate Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Act I — The Cosmic Web** | 4/10 | 5/10 | 7/10 | 5/10 | 4/10 | 7/10 | 6/10 | 8/10 | **4/10** | **REJECTED** |
| **Act II — The Spiral Cathedral** | 3/10 | 4/10 | 4/10 | 3/10 | 2/10 | 5/10 | 5/10 | 8/10 | **2/10** | **REJECTED** |
| **Act III — Pillars of Creation** | 7/10 | 5/10 | 7/10 | 5/10 | 4/10 | 6/10 | 6/10 | 8/10 | **4/10** | **REJECTED** |
| **Act IV — The Relativistic Abyss** | 7/10 | 7/10 | 7/10 | 6/10 | 6/10 | 7/10 | 7/10 | 8/10 | **6/10** | **REJECTED** |
| **Act V — Genesis of Worlds** | 1/10 | 2/10 | 4/10 | 2/10 | 2/10 | 4/10 | 5/10 | 8/10 | **1/10** | **REJECTED** |
| **Act VI — The Pale Blue Threshold** | 5/10 | 6/10 | 7/10 | 7/10 | 6/10 | 7/10 | 7/10 | 8/10 | **5/10** | **REJECTED** |

---

## 3. Automated Telemetry Summary

| Check | Status | Actual | Expected | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Console / Page / GLSL Errors | PASS | `0 / 0 / 0` | `0` | Clean shader compilation across all 6 Acts |
| Keyframes Captured | PASS | `12 / 12` | `12` | `1280×536` |
| All-Black Keyframes (`p99 < 0.01`) | PASS | `0` | `0` | Lowest p99 is `0.0440` (Act II `t=26.0s`) — far too dim, though non-black |
| Overexposed Keyframes (`clipped > 15%`) | PASS | `0` | `0` | Peak clipping is `0.01%` (Act VI `t=85.5s`) |
| Motion Clips (`96f @ 24fps` each) | **FAIL** | Partial (`63f` Clip 1, `8f` sampled Clip 2) | `2 × 96f` | Blocked by ~17s/frame SwiftShader render time in Act III/IV |
| Audio Peak / Clipping | PASS | `-1.50 dBFS` / `0` samples | `<= -1.0 dBFS` / `0` | Clean headroom |
| Audio Silence Dip (`74.5–77.0s`) | PASS | `-60.535 dBFS` (`45.9 dB` drop) | `<= -24 dBFS` | Strong vacuum silence dip before Act VI ignition |

### Per-Keyframe Luminance Telemetry (`telemetry.json`)
| # | Frame | `t` (s) | `meanLuma` | `p50` | `p95` | `p99` | Near-Black (`<0.005`) | Clipped (`>0.99`) | Diagnostic Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | Act I — Establishing | 4.0 | `0.0072` | `0.0000` | `0.0147` | `0.1769` | `90.4%` | `0.00%` | Foreground dark slab covers left 40% with hard diagonal straight-edge & visible triangle polygon artifacts |
| 2 | Act I — Supercluster Hub | 11.5 | `0.0285` | `0.0010` | `0.1046` | `0.5073` | `56.0%` | `0.00%` | Hard circular fuzzy glow sphere (`IcosahedronGeometry` halo) + flat particle ring |
| 3 | Act II — Spiral Cathedral | 18.0 | `0.0029` | `0.0000` | `0.0068` | `0.0508` | `93.2%` | `0.00%` | **Critically underexposed** (`p99 = 0.0508`) & obscured by soap-bubble dust sprites + left-edge floating blob |
| 4 | Act II — Dust Lane Approach | 26.0 | `0.0049` | `0.0010` | `0.0196` | `0.0440` | `75.7%` | `0.00%` | **Severe defect**: hundreds of glowing orange-outlined black polygons ("honeycomb/soap-bubbles") |
| 5 | Act III — Pillars of Creation | 34.0 | `0.0638` | `0.0000` | `0.3939` | `0.6755` | `61.5%` | `0.00%` | Soft airbrushed tan blobs, missing crisp photo-evaporation rims/O-III teal; leftover soap-bubble wisps |
| 6 | Act III — Newborn Star God-Rays | 42.5 | `0.1293` | `0.0215` | `0.5836` | `0.7410` | `34.9%` | `0.00%` | Visible raymarch dither grain noise; crepuscular god-ray shafts too weak/muddy |
| 7 | Act IV — Relativistic Abyss | 51.0 | `0.0329` | `0.0000` | `0.2317` | `0.4927` | `75.9%` | `0.00%` | Strongest Pass 1 frame, but radial step-banding on bent arches, overly thick equatorial slab, faceted shards, stars visible inside BH shadow! |
| 8 | Act IV — Doppler Limb Sweep | 58.0 | `0.0212` | `0.0000` | `0.1554` | `0.3392` | `78.5%` | `0.00%` | Unnatural sharp radial clipping boundary on right Einstein arch; background stars inside black hole shadow! |
| 9 | Act V — Protoplanetary Rings | 68.0 | `0.0445` | `0.0010` | `0.3069` | `0.5288` | `54.7%` | `0.00%` | **Catastrophic occlusion**: low-poly faceted boulders fill 95% of frame; gas giant & sun completely blocked! |
| 10 | Act V — Gas Giant Eclipse | 73.5 | `0.0040` | `0.0000` | `0.0205` | `0.0645` | `93.0%` | `0.00%` | **Catastrophic occlusion**: two giant low-poly rock blocks obscure the entire gas giant eclipse |
| 11 | Act VI — Eclipse Ignition | 80.5 | `0.0059` | `0.0000` | `0.0020` | `0.2874` | `95.8%` | `0.00%` | Planet pushed off far right edge (~12% visible), zero diamond-ring corona flare visible, strange triangular aurora spikes |
| 12 | Act VI — Pale Blue Crescent | 85.5 | `0.0157` | `0.0000` | `0.0293` | `0.5660` | `92.4%` | `0.01%` | Crescent looks great on lit limb, but aurora curtain is clipped at bottom (`y < -1.0`), moon clipped at bottom-left, city lights look like sparse orange triangles |

---

## 4. Detailed Defect Breakdown & Concrete Numeric Fixes by Owning Worker

---

### A. `@acts-deep` (`src/acts/act1_cosmic_web.js`, `src/acts/act2_spiral_cathedral.js`, `src/acts/act3_pillars.js`)

#### Act I — The Cosmic Web (`t = 4.0s`, `t = 11.5s`, Dissolve `12.8–14.3s`)
1. **Hard Diagonal Tube Wall & Visible Triangle Facets (`frame_00`, left 40% of screen)**:
   - *Cause*: `createForegroundSilhouetteFilament()` in `src/acts/act1_cosmic_web.js` (lines 967–986) places a thick `TubeGeometry(..., radius = 5.4)` with vertex displacement too close to the opening camera path (`z = 92 -> 40` while camera starts at `(-25, 17.5, 118)` looking at `(-4, 2, 0)`). The tube spans diagonally across the entire left 40% of the frame with a straight geometric edge and visible dark triangles (`#triangle-artifacts` visible at bottom-left of `frame_00` where `alpha` meets displaced triangles).
   - *Fix*: Move foreground tendril spine further left/out of the central 35% corridor (e.g., `x: -56 -> -24`, `radius: 2.2 -> 2.8`), increase `tubularSegments` to `64` and `radialSegments` to `20`, and modulate `silhouetteAlpha` with high-frequency multi-octave FBM noise (`pow(n, 1.4) * smoothstep(0.35, 0.92, ndv)`) so edges are feathery molecular dust wisps rather than a solid tube wall.
2. **Missing Cosmic Web Filament Network at `t = 4.0s` (`frame_00`) & Spherical Fuzzy Ball at `t = 11.5s` (`frame_01`)**:
   - *Cause*: In `frame_00`, the camera at `(-12.5, 11.1, 81.6)` barely shows 2–3 isolated round cluster puffs (`createSuperclusterNodes` icospheres with `pow(ndv, 2.2)` radial falloff look like glowing fuzzy balls, not interconnected cosmic filaments!). By `t = 11.5s` (`frame_01`), the central hub is a giant smooth tan sphere (`outerHalo = pow(ndv, 2.2)`) with a tiny flat ring of dots (`protoSpiral`) floating inside it — zero filamentary tendrils radiating into the web.
   - *Fix*:
     - In `createSuperclusterNodes` (lines 773–810), modulate `innerCore`/`outerHalo` by 3D directional FBM/simplex noise (`vLocalPos * 2.8`) and dramatically reduce `outerHalo` radius/opacity (`radius = 4.5..7.5`, `outerHalo` power `>= 3.8`, `intensity * 0.45`) so nodes read as anisotropic starry nexus knots instead of smooth circular haze balls.
     - Boost Voronoi filament visibility (`createVoronoiFilamentTubes` alpha from `0.075` → `0.18–0.28`, and boost `webGalaxies` spine concentration + luminosity `1.6x`) and ensure 5–7 prominent curved cosmic-web bridges clearly converge into the central `(0,0,0)` supercluster hub in `frame_00` and `frame_01`.
     - Upgrade `createMatchDissolveProtoSpiral` (lines 820–888): increase point count from `9000` → `22000`, widen radius from `6.8` → `11.5`, match the exact spiral pitch (`SPIRAL_A = 2.85`, 2 major arms + subtle dust contrast) so `t = 13.5s` (`_diag_frames/t_13.5.png`) matches Act II's scale and silhouette rather than snapping from a bright white galaxy at `13.5s` to a dim dark smudge at `14.0s`.

#### Act II — The Spiral Cathedral (`t = 18.0s`, `t = 26.0s`, Transition `28.0–30.0s`)
1. **CRITICAL — "Dark Soap-Bubbles with Glowing Orange Outlines" Artifact (`frame_02`, `frame_03`, `clip_act2_to_act3`)**:
   - *Root Cause*: Both `createDarkDustCloudlets` (lines 708–713) and `createForegroundDustWall` (`puffMat`, line 872) render overlapping `gl_PointCoord` sprites (`380/dist` up to `130px` and `180px`) whose fragment shader computes:
     `float rimMask = smoothstep(0.05, 0.38, mask) * (1.0 - smoothstep(0.38, 0.80, mask));`
     with `darkCore = vec3(0.011, 0.007, 0.005)` and `amberEdge = vec3(0.16, 0.072, 0.024) * rimMask`.
     With `NormalBlending` and `6,800 + 1,600` overlapping sprites, every single particle draws a hollow black blob ringed by an orange perimeter outline! Worse, `createForegroundDustWall`'s `wallConfigs` (`pos: [-72, 7, 12]`, `w: 58`, `h: 32`) sits partially on-screen on the far left of `frame_02` (`t=18s`) as a giant rectangular brown-outlined honeycomb slab (`_diag_frames/t_14.0.png` and `frame_02`)!
   - *Fix*:
     - **Delete the per-sprite `rimMask` / `amberEdge` loop outline completely** from both `createDarkDustCloudlets` and `createForegroundDustWall` (`puffMat`). Dark dust cloudlets must be pure soft Gaussian/FBM absorptive attenuators (`vec3(0.004, 0.003, 0.003)` or multiplicative darkening, smooth bell-curve `alpha` tapering gently to `0` at edges) — NEVER an outline ring!
     - Backlighting of dust lanes should come ONLY from actual luminous spiral-arm stars and bulge behind them, or smoothly computed from global bulge proximity on continuous ribbon meshes (not per-particle silhouette outlines).
     - Reposition `createForegroundDustWall` (`wallConfigs` & `puffPoints`) so it stays strictly outside the opening `t = 14–22s` frustum (e.g., move closer to `x = -76..-86, z = 4..18` or fade visibility smoothly in `u ∈ [0.65, 1.0]`) so no awkward floating rectangle of orange bubbles sits on the left border at `t = 14.0–18.0s`!
2. **CRITICAL — Severely Underexposed & Dim Galaxy (`meanLuma = 0.0029`, `p99 = 0.0508` at `t=18s`)**:
   - *Cause*: In `frame_02`, the grand-design spiral galaxy is barely visible — its golden core and blue spiral arms are crushed under the 6,800 opaque dust sprites (`renderOrder = 11` over `spiralStars` `renderOrder = 4`) and low star brightness (`rawSize = 88/dist`, `diffuseGlow` intensity `0.105`). Meanwhile, `t = 13.5s` (Act I's proto-spiral) is 10x brighter (`meanLuma ~ 0.03`) than `t = 14.5s` (Act II), breaking the match-dissolve completely!
   - *Fix*:
     - Lift `bulgeGlow` HDR luminance (`coreColor: [2.8, 1.85, 0.85]`, `strength: 0.95` inner, `0.65` outer), boost `diffuseGlow` arm ridge intensity (`0.105` → `0.36`, warm inner core `[1.6, 1.0, 0.45]`, cool blue outer arms `[0.42, 0.72, 1.35]`), and boost `spiralStars` luminance (`1.8x–2.4x`) + point scale (`88.0/dist` → `135.0/dist`).
     - Tighten dark dust lane ribbons & cloudlets strictly to narrow inner concave shock lanes (`widthScale` `2.35` → `1.15`, cloudlet `size` `2.8..7.2` → `1.4..3.6`, `op` `0.55..0.78`, `count` along narrow shock angle `gauss() * 0.045`) and **remove the random `z > 0` foreground cloudlets blanket (lines 588–596)** that covered the entire central bulge in spotted holes! Keep `dustCloudlets` localized to the 2 spiral shock lanes so the blazing golden core and crisp blue O/B arms shine unobstructed between dark carved dust filaments!
     - Target `frame_02` (`t=18.0s`) `p99Luma` around `0.55–0.78` and `meanLuma` around `0.025–0.045`.

#### Act III — Pillars of Creation (`t = 34.0s`, `t = 42.5s`, Clip 1 `t = 28.0–32.0s`)
1. **CRITICAL — SwiftShader Performance Bottleneck (`~17s/frame` in `clip_act2_to_act3`)**:
   - *Root Cause*: Even though `renderMs` printed `1.4ms` on subsequent seeks, wall-clock frame completion in SwiftShader was **16.7–17.2 seconds per frame** across all Act III frames (`frame_04`, `frame_05`, and `t = 30.5–32.0s`)! Inside `createVolumetricPillarsQuad` (`src/acts/act3_pillars.js`), every pixel in the AABB marches up to `72` steps calling `pc_sampleDensityHero` (3× `snoise3` curlWarp + 27-cell `worley3` + 3-octave `pc_fbmFast`) + `pc_marchLightShadow` (5×2×`snoise3`), PLUS in empty space (`baseD >= 2.8`) it still runs `2× pc_sampleDensityFast` and advances slowly (`baseDt * 1.25`).
   - *Fix*:
     - **Replace expensive 27-cell 3D `worley3` inside the raymarch loop** with fast analytic ridged/cellular-like 3D `snoise3` octaves (`abs(snoise3(...))`), OR evaluate Worley-style cavity perturbation ONLY at `i < stepCount` when `abs(baseD) < 1.35` (surface shell only!).
     - Increase empty-space step multiplier outside `baseD > 2.4` to `max(baseD * 0.55, baseDt * 2.2)` (sphere-tracing acceleration using `baseD`!). Because `pc_basePillarSdf` is a true SDF, when `baseD > 2.6`, you can safely jump forward by `max(baseD - 2.2, baseDt * 2.0)` in a single step — cutting raymarch iterations by **~60–70%** with ZERO visual loss!
     - Reduce `QA_FAST` `pillarSteps` from `72` → `48` (and `PREVIEW` `80` → `64`, `FINAL_4K` `96` → `80`) once sphere-tracing is active; skip shadow march (`pc_marchLightShadow`) when `transmittance < 0.08` or `density < 0.04`.
     - **Target SwiftShader wall-clock time**: `<= 2.5s/frame` at `1280×536`.
2. **Smooth Airbrushed Blobs & Missing Photo-Evaporation Detail (`frame_04`, `frame_05`)**:
   - *Cause*: In `frame_04`, the three pillars read as smooth airbrushed tan/sepia cotton puffs rather than razor-crisp carved JWST/Hubble Eagle Nebula towers with pitch-black Bok globules, sharp crenellated edges, delicate O-III ionized cyan-teal fringes, and crisp god-ray light shafts. Also, tiny hollow outline rings from `fgNursery` (`wispMat` line 504: `rim = smoothstep(0.04, 0.32, mask) * (1.0 - smoothstep(0.32, 0.70, mask))`) appear as faint floating onion-rings in the dark voids!
   - *Fix*:
     - Remove the hollow `rim` ring formula from `wispMat` (line 504) — make foreground wisps soft solid dark silhouettes (`vec3(0.005, 0.004, 0.004)`).
     - Increase high-frequency SDF erosion detail (`fbm` frequency `0.34` → `0.58` + sharp ridged term `abs(snoise3(pWarp * 1.15))`) and tighten the density ramp (`smoothstep(0.45, -0.95, sculpted)`) so pillars have crisp sculpted edges, dark recessed Bok pockets (`charredUmber` vs `directTrans` contrast), and visible **O-III teal-cyan** ionized rims (`ionizedTeal` boosted `2.2x` on `evapSkin`, shifting `rimGold` toward richer amber-copper `[1.6, 0.68, 0.16]`).
     - Suppress raymarch graininess in `frame_05` (`t=42.5s`): reduce `ignDither` amplitude slightly (`0.55` on dense steps) and ensure `accumLight` steps use mid-point integration + smoother god-ray `shaftPower` (`0.0014` → `0.0038`) with stronger shadow contrast (`s1 * 3.8 + s2 * 5.2`) so crisp radial light beams visibly fan out around the pillar peaks as the newborn star clears the ridge!
     - **Act II → III Transition (`clip_act2_to_act3`, `t=28.0–32.0s`)**: In the partial clip (`frame_0047` / `t=29.96s` → `frame_0058` / `t=30.42s`), the screen goes completely black for ~0.4s (`t=29.8–30.2s`), which is acceptable (<0.95s), *except* before fade-out (`t=28–29.4s`) the viewer sees the ugly orange soap-bubble grid. Fixing Act II dust cloudlets will make `t=28–29.5s` an authentic dark backlit dust plume wipe.

---

### B. `@core-shaders` (`src/shaders/blackhole.glsl.js`, `src/shaders/atmosphere.glsl.js`, `src/shaders/postprocess.glsl.js`, `src/shaders/starfield.glsl.js`, `src/config.js`)

#### Black Hole Raymarch Shader (`src/shaders/blackhole.glsl.js`)
1. **CRITICAL — Background Stars Rendering INSIDE the Black Hole Event Horizon Shadow (`frame_06`, `frame_07`, `clip_act4_blackhole`)**:
   - *Look at `frame_06` and `frame_07`*: Hundreds of tiny white stars and radial streak pixels are **visibly shining INSIDE the circular dark black hole shadow**!
   - *Root Cause*: Look closely at `blackhole.glsl.js` lines 273–281 and 381–384:
     - The black hole shadow for a Schwarzschild/Kerr hole has an **apparent critical impact parameter radius of $b_{crit} = \frac{3\sqrt{3}}{2} R_s \approx 2.598 R_s$**, NOT $1.02 R_s$!
     - Rays with impact parameter $1.5 R_s < b < 2.6 R_s$ skirt outside $r = 1.02 R_s$ if the step size or `uSteps = 112` runs out of steps (`i >= uSteps` at line 266!) BEFORE reaching either `r < 1.02` OR `r > escapeR`!
     - Look at line 381: `if (!captured && transmittance > 0.002)`! When `i` hits `uSteps` (`112`) while the ray is still orbiting near $r \approx 1.5 - 2.6 R_s$ (`captured == false` because it hasn't crossed $1.02 R_s$ yet, and hasn't escaped `escapeR = 48.0`!), the shader falls out of the loop with `captured == false` and calls `sampleLensedBackground(worldEscDir, totalBend)` **right inside the dark shadow silhouette**, creating spurious radial streak stars inside the black hole's event horizon shadow!
   - *Fix*:
     - **NEVER render background stars if the ray failed to escape (`r < escapeR * 0.65 && dot(pos, vel) <= 0.0`) or if `minR <= 1.52 * RS`**! Specifically:
       - If the loop exits because `i >= uSteps` while `r < 10.0` (trapped/orbiting near photon sphere), treat it as `captured = true`!
       - Only evaluate `sampleLensedBackground` when the ray genuinely escaped (`r > escapeR` or `r > 18.0 && dot(pos, vel) > 0.0`) AND `minR > 1.50 * RS`! Inside the critical curve ($b < b_{crit}$), the black hole shadow MUST be **100% pure true black (`0, 0, 0`)** with zero stars!
2. **Radial Step-Banding & Sharp Right-Side Clipping Edge on the Bent Einstein Disk Arches (`frame_06`, `frame_07`, `bh_4_f55.png`)**:
   - *Cause*:
     1. Inside `for (int i = 0; i < MAX_STEPS; i++)`, the bent upper and lower disk arches (`diskCrossings == 1` vs `>= 2` at line 330–347) show faint concentric step ripples AND a noticeably sharp oblique cutoff edge on the upper-right / lower-right side of the halo (visible around 2 o'clock and 4 o'clock in `frame_06` & `frame_07`). Why? Because `evalDiskSample` uses `outerFade = pow(1.0 - smoothstep(0.45, 1.0, rNorm), 1.65)` AND `R_DISK_OUT = 13.8`, plus `if (rNext > R_DISK_IN * 0.90 && rNext < R_DISK_OUT * 1.04 && abs(pos.y) < 0.72)` jumps into volumetric stepping at discrete `stepSpace`, causing a sharp step-edge along `R_DISK_OUT` / `abs(pos.y) < 0.72` and at the `prevPos.y * pos.y <= 0.0` vs volumetric boundary. Also, on the far-right side of the black hole (`R_DISK_OUT` boundary), the Doppler factor `D` drops sharply while the lensed disk image terminates abruptly where rays graze the outer disk edge.
     2. Look at the equatorial disk in `frame_06`/`frame_07`: the foreground equatorial disk spans horizontally as a very uniform, slightly blurry, thick orange tube rather than a razor-thin, finely striated turbulent accretion sheet with crisp bright blue-white inner ISCO core and subtle golden-crimson outer shear.
     3. And `bhSteps = 112` takes **17.6s per frame in SwiftShader**!
   - *Fix*:
     - **Performance (`17.6s` → `< 3.0s` in SwiftShader)**: Fast-advance rays analytically along straight lines up to `R_BOUND = 24.0` (not `46.0`! Beyond `r = 22`, Schwarzschild deflection is negligible, and the disk only goes to `R_DISK_OUT = 13.8`), set `escapeR = 26.0`, increase far-field `stepSpace` (`clamp(0.08 * (r - 0.85 * RS), 0.04, 2.8)`), and reduce `QA_FAST` `bhSteps` from `112` → `84` (still razor-accurate near `r = 1.5 Rs` thanks to adaptive stepping + analytic bounding sphere `R_BOUND = 24.0`).
     - **Sharpness & Visual Fidelity**:
       - Thin out the vertical disk height `halfH`: change `0.045 + 0.032 * pow(rNorm, 1.35)` → `0.022 + 0.024 * pow(rNorm, 1.5)` so the horizontal disk reads as a razor-thin relativistic plasma sheet rather than a thick fuzzy bar.
       - Soften `outerFade` seamlessly (`pow(1.0 - smoothstep(0.28, 1.0, rNorm), 2.4)`) so the bent upper/lower arches taper smoothly into deep black without any hard outer crescent shelf on the right limb.
       - Increase Keplerian filament contrast (`ringWave` + multi-frequency azimuthal streaks `sin(phi1 * 3.0)` + `n1`) and boost the inner ISCO Doppler blue-white temperature shift (`mix(vec3(0.75, 0.88, 1.0), ...)` when `cosAlpha > 0.3`) so the approaching left/upper-left (or right) limb clearly shows **blue-white relativistic shift** contrasting against **warm crimson-amber receding plasma** (right now `frame_06`/`frame_07` look mostly beige/sepia-grey on the bright right side rather than luminous Planckian blue-white vs warm amber).
       - Note on Doppler orientation (`act4_black_hole.js` lines 507–510 vs `blackhole.glsl.js` line 108): In `blackhole.glsl.js`, `vOrb = normalize(vec3(-p.z, 0.0, p.x))`. When camera is at `+Z` looking toward `(0,0,0)`, at the `+X` limb (`p = (5, 0, 0)`), `vOrb = (0, 0, +1)` which points **TOWARD** the camera (`-rayDirUnit ≈ (0, 0, +1)`), so the **RIGHT side (`+X`) is approaching**! Look at `act4_black_hole.js` line 509: it correctly sets `approachLimbPos = +camRight * 5.5`! Ensure the shader's `T_obs` reaches `15,000K–24,000K` (crisp ice-blue-white, not grey!) on that approaching right limb.

#### Planet Surface, Cloud, Atmosphere & Aurora Shaders (`src/shaders/atmosphere.glsl.js`)
1. **Night-Side City Light Webs Look Like Sparse Disconnected Orange Spider-Triangles (`frame_10`, `frame_11`, `_diag_frames/t_82.5.png`, `t_86.5.png`)**:
   - *Cause*: Lines 221–226 in `atmosphere.glsl.js` compute `worley3(objDir * 28.0)` and `webEdge = smoothstep(0.14, 0.0, wCell.y - wCell.x)`, which draws large isolated geometric Voronoi ridge "Y-junction triangles" (`~20px` wide) floating randomly on the dark side instead of realistic tiny clustered metropolitan pinpoint constellations and delicate filamentary coastlines!
   - *Fix*: Increase `worley3` frequency (`28.0` → `85.0` and `160.0`), make `urbanHub = pow(smoothstep(0.18, 0.0, wCell.x), 3.0)` crisp pinpoint star-like city cores, keep `webEdge` ultra-thin (`smoothstep(0.035, 0.0, wCell.y - wCell.x) * 0.35`), mask tightly by a smooth continental coastal/river FBM cluster (`popCluster`), and lift intensity slightly (`1.15` → `1.65`) with warm sodium/LED gold `[1.0, 0.72, 0.32]` so the dark crescent reveals delicate miniature human civilization webs hugging coasts rather than large orange Y-triangles.
2. **Aurora Curtain Looks Like Vertical Pixelated Neon Comb Teeth (`_diag_frames/t_86.5.png` bottom edge)**:
   - *Cause*: In `AURORA_FRAG` (lines 512–515), `fold2 = snoise3(vec3(cos(lon) * 18.0 ..., sin(lon) * 18.0 ..., magLatDeg * 0.35))` combined with `createAuroraCurtainGeometry` extending only to `AURORA_TOP_RADIUS = 27.38` creates thin sharp spiky vertical streaks jutting off the bottom edge of the planet in `t_86.5.png`, looking jagged/aliased rather than silky flowing translucent green/violet geomagnetic ribbons! Also in `t_86.5.png` the aurora sits right on the clipped bottom edge of the frame.
   - *Fix*: Smooth the curtain height falloff (`sin(vUv.y * PI)` vertical fade so bottom & top edges never terminate abruptly), lower high-frequency `fold2` spatial sharpness (`18.0` → `9.5`) and blend smoothly (`smoothstep(-0.35, 0.65, ...)`), reduce `AURORA_TOP_RADIUS` slightly (`27.38` → `27.05`), and coordinate with `@acts-close` to adjust planet axial tilt/latitude so the northern/southern aurora oval sits visibly inside the dark crescent frame rather than clipped at the bottom border!
3. **Atmosphere Render Timing in SwiftShader (`1.55s/frame` at `t=80.5s`)**:
   - *Cause*: `ATMOSPHERE_FRAG` runs `16 * 6 = 96` raymarch evaluations per pixel over the full `ATMO_RADIUS` sphere. Reducing `PRIMARY_STEPS` from `16` → `10` and `LIGHT_STEPS` from `6` → `4` (with IGN dither) cuts Act VI render time by ~55% with identical smooth Rayleigh/Mie scatter.

#### Post-Processing (`src/shaders/postprocess.glsl.js`)
- `CINEMA_COMPOSITE_FRAG` ACES 2.0 + sRGB + grain + corner CA performed cleanly with `0` clipped frames (`<= 0.01%`) and true-black space (`< 0.005` linear). However, verify `uThreshold` for bloom (`1.5`) and streak (`3.0`) after Act II/Act VI brightness fixes so the Act VI diamond ring and Act II golden core trigger restrained optical bloom without clipping.

---

### C. `@acts-close` (`src/acts/act4_black_hole.js`, `src/acts/act5_genesis_worlds.js`, `src/acts/act6_pale_blue.js`)

#### Act IV — The Relativistic Abyss (`t = 51.0s`, `t = 58.0s`)
1. **Flat-Shaded Low-Poly Tidal Debris Shards (`frame_06`, `frame_07`, `bh_7_f95.png`)**:
   - *Cause*: `createDebrisShardGeometry(seed, detail = 2, ...)` uses `IcosahedronGeometry(1.0, 2)` with sharp cleavage plane cuts (`sharpness = 0.82`) and `computeVertexNormals()` — resulting in crude, visibly low-poly faceted triangles on foreground boulders (`bh_7_f95.png` top-left white faceted shard and bottom-right shard). Also, `DEBRIS_FRAG` (line 215) uses `floor(vLocalPos * 28.0)` which creates blocky voxel/stairstep grain rather than natural micro-cratered basalt/iron.
   - *Fix*: Increase `detail` from `2` → `3` (or `4` for close hero shards), soften cleavage `sharpness` (`0.82` → `0.55`) with smoother multi-octave displacement, and replace `floor(vLocalPos * 28.0)` with continuous 3D FBM normal/albedo pitting from `common.glsl.js` (`fbm3` + `worley3`). Also ensure foreground shards never drift right over the bright upper/lower Einstein ring arches (`bh_0_f0.png`, `frame_07`).

#### Act V — Genesis of Worlds (`t = 68.0s`, `t = 73.5s`) — **MOST SEVERE DEFECT IN PASS 1**
1. **CRITICAL — Wall-to-Wall Low-Poly Boulder Occlusion Blocking the Entire Scene (`frame_08`, `frame_09`, `_diag_frames/t_66.5.png`, `t_70.0.png`)**:
   - *Diagnostic Proof*: Look at `frame_08` (`t=68.0s`) and `frame_09` (`t=73.5s`) vs `_diag_frames/act5_no_boulders_t68.0.png` and `act5_no_boulders_t73.5.png`!
     - Behind the boulders (`_diag_frames/act5_no_boulders_t68.0.png`), the ringed gas giant, Cassini/Encke rings, and blazing 5,700K eclipsing host star actually exist and look awesome!
     - **Why are they 100% invisible in `frame_08` and `frame_09`?** Because Act V uses a **100mm telephoto lens (`vFov = 10.8°`, half-height at `d = 15m` is only `1.42m`!)**, while `populateBoulderMesh` spawns `12,500` `IcosahedronGeometry(1, 2)` boulders with `baseScale` up to **`2.27m`** (`sizeRoll * 1.85`) right along the camera flight corridor (`minDistToPath < 2.35m` only!), PLUS `40` `bokehQuota` boulders placed only `3.2–11.4m` directly in front of the lens! Furthermore, `BOULDER_VERT` adds `instWorld.x += uTime * driftSpeed * 0.45`, drifting `2.35m` sideways into the cleared camera corridor by `t=73.5s`!
     - Result: Giant flat-shaded low-poly grey blocks (`15°–37°` angular diameter!) slam directly into the 100mm telephoto lens from `t = 66s` through `t = 74s`, **100% hiding the ringed gas giant, host star, and depth perspective behind ugly PS1-era polygons!**
   - *Concrete Numeric Fixes (Mandatory)*:
     1. **Drastically shrink boulder sizes & enforce a wide conical telephoto frustum keep-out corridor**:
        - Reduce main belt boulder `baseScale` by `5x`: `0.025 + Math.pow(rng(), 3.8) * 0.36` (max radius `~0.38`, not `2.2m`!).
        - Increase camera-path keep-out radius from `2.35` → **`6.5` units** (checked along `120` spline samples AND accounting for `uTime * driftSpeed`!), AND enforce a clear **central line-of-sight cone** toward `GAS_GIANT_POS` and `SUN_POS` (`angToTarget < 5.5°` clear of any boulder > `0.15` scale within `d < 45` units of camera).
        - For `bokehQuota` foreground shards: reduce count (`16 + 24` → `8 + 10`), reduce `scaleBase` (`0.14..0.36` → `0.035..0.085`), and push `radialOffset` strictly to the outer CinemaScope wings (`abs(ndc.x) ∈ [0.68, 0.96]`, `abs(ndc.y) ∈ [0.45, 0.90]`) so they frame the periphery softly without ever occluding the center 65% of the screen!
     2. **Upgrade boulder geometry & shading**:
        - Increase `IcosahedronGeometry(1.0, 2)` → `detail = 3` (or `4` for rock/ice), lower `planeCount` / `sharpness` (`0.85` → `0.48`) so edges look naturally eroded rather than origami polyhedra, and replace `floor(vLocalPos * 26.0)` with smooth 3D `fbm3` + bump-normal perturbation in `BOULDER_FRAG`.
     3. **Camera Framing of Gas Giant + Eclipsing Star (`frame_08` & `frame_09`)**:
        - Looking at `_diag_frames/act5_no_boulders_t68.0.png` and `act5_no_boulders_t73.5.png`: At `t=68s`, the gas giant is nicely framed on the right and the sun peeks over the top-left of its rings, **EXCEPT**: (a) the gas giant is so dark on its night/shadow side (`ambient/nightFill = 0.022`) that its zonal cloud bands are barely readable (`ringShadow` + dark hemisphere cover 85% of the visible disk!), and (b) by `t=73.5s` (`act5_no_boulders_t73.5.png`), the camera pans left toward `TERRA_POS` so the gas giant is pushed almost completely off the right edge (`giantNdc.x = +2.62`!) leaving only a giant black silhouette on the left!
        - *Fix*: Adjust `camTargets` and `GAS_GIANT_POS`/`SUN_POS` so at `t = 68.0s` (`u=0.31`) the sunlit ringed gas giant (showing golden-ochre Cassini bands + crisp ring shadows!) and sun occupy center-right frame with sweeping protoplanetary boulder lanes weaving diagonally from lower-left foreground toward midground, and at `t = 73.5s` (`u=0.73`) the camera still clearly shows the gas giant & host star moving into eclipse behind the giant's limb (or behind the terrestrial planet silhouette entering from the left) instead of staring at a blank black sphere! Also add subtle backlit atmospheric glow + ring-shine fill (`0.022` → `0.075`) on the gas giant's crescent so its zonal bands remain legible!

#### Act VI — The Pale Blue Threshold (`t = 80.5s`, `t = 85.5s`, `_diag_frames/t_78.0, t_82.5, t_86.5`)
1. **Opening Eclipse Framing & Missing Solar Diamond-Ring Ignition (`frame_10` @ `t=80.5s`, `_diag_frames/t_78.0.png`)**:
   - *Cause*: At `t = 78.0s` (`_diag_frames/t_78.0.png`), the frame is 99% pitch-black with only floating yellow triangles (`cityLights`) on the far right! At `t = 80.5s` (`frame_10`), the planet limb is pinned to the **extreme right 12% edge** (`camPositions[1] = (2.0, 4.4, 55.0)` looking at `(4.5, 1.8, 0.0)`, while `camPositions[0] = (-4.5, 2.2, 43.8)` looking at `(6.8, 2.8, 0.0)` puts the planet's center off to the right and puts the `sunDir = (0.46, 0.24, -0.855)` **OUTSIDE the right edge of the 2.39:1 frustum or deeply occluded behind the planet at `dist=220`!**). As a result, the iconic solar **diamond-ring eclipse corona flare** never appears in `t_78.0.png` or `frame_10` (`t=80.5s`)!
   - *Fix*:
     - Center the opening eclipse framing slightly left-of-right-third (`camTargets[0..2]` around `(2.5..1.5, 1.0..0.5, 0.0)`, `camPositions[0..2]` starting around `(-2.0, 1.5, 62.0)` -> `(8.0, 4.0, 74.0)`) so at `t = 78.5–81.0s` the entire backlit circular silhouette of Earth (25–35% of screen width, framed inside the 2.39:1 canvas rather than cropped at the right bezel!) exhibits an unmistakable glowing **360° cobalt-to-amber Rayleigh limb ring** and an intense **diamond-ring coronal ignition** peeking right off the upper-right horizon!
     - Position `sunDir` so the sun disk grazes the exact visible geometric limb of the planet (`dot(camDir, sunDir)` tangent to `PLANET_RADIUS` at `t = 79.0–81.5s`, e.g., aligned right along the upper-right silhouette tangent as seen from `camPositions[1]`), and ensure `coronaMesh` (`renderOrder = 0`) is placed so its coronal halo (`coronaRadius = 42.0`, `uCoreRadius = 7.5`, HDR brightness `> 6.0` for anamorphic streak) visibly ignites past the planet edge!
2. **Cropped Aurora & Moon at Bottom Edge (`frame_11` @ `t=85.5s`, `_diag_frames/t_86.5.png`)**:
   - *Cause*: At `t=85.5s` (`frame_11`), the planet looks gorgeous on its sunlit blue ocean/cloud crescent (ocean GGX sun-glint + swirling cyclones + cobalt atmosphere are genuinely strong!), **but** the south polar aurora (`y ≈ -26`) is cut off right at the very bottom pixel row of the 2.39:1 frame, and the foreground crescent moon (`MOON_POS = (6, -5.8, 72)`) is 75% chopped off at the bottom-left edge!
   - *Fix*:
     - Pull the camera back slightly earlier or frame `camPositions[4..6]` at slightly higher distance (`z = 132..168`, `y = 14..20`) and adjust `planetGroup.rotation` (e.g. `rotation.x = 0.28, rotation.z = -0.26`) so the entire planet disk fits cleanly inside the 2.39:1 vertical height with ~8–10% black-space breathing room top and bottom at `t = 85.5s`, showcasing **both polar aurora ovals** clearly inside the frame!
     - Raise `MOON_POS.y` (`-5.8` → `-2.8` and `x: 6.0` → `-16.0`, `z: 72.0` → `84.0`) so the entire cratered crescent moon sits cleanly in the lower-left rule-of-thirds composition with zero bottom-edge clipping!

---

### D. `@director-audio` (`src/director.js`, `src/audio.js`, `src/main.js`)

1. **Act I → Act II Match-Dissolve Luminance Drop (`_diag_frames/t_13.5.png` → `t_14.0.png` → `t_14.5.png`)**:
   - *Cause*: Look at `t_13.5.png` vs `t_14.0.png`: Act I's `protoSpiral` is bright white-gold (`120°` wide across screen) whereas Act II opens much darker and with a brown dust blob on the left edge, so `DISSOLVE_12_START = 12.8` to `DISSOLVE_12_END = 14.3` dissolves from a bright galaxy into a dim dark smear.
   - *Fix*: Coordinate with `@acts-deep` so Act I's proto-spiral and Act II's opening galactic bulge/arms match in apparent angular diameter (`~45%` of frame width), tilt (`~8°`), and HDR luminance (`meanLuma ~ 0.025–0.035`), and shift `DISSOLVE_12_START/END` (`13.2 → 14.6s`) if needed for seamless match-dissolve alignment.
2. **Audio Telemetry (`src/audio.js`)**:
   - **PASSES all numeric checks** (`peakDbfs = -1.50 dBFS`, `clippingSamples = 0`, `silenceDipDbfs = -60.535 dBFS` in `74.8–76.8s`, per-Act RMS `act1: -19.8, act2: -17.2, act3: -15.7, act4: -10.1, act5: -22.6, act6: -15.3 dBFS`).
   - Minor polish recommendation: Ensure Act VI's diamond-ring chord ignition (`t = 77.05s`) cleanly coincides with the revised Act VI visual diamond-ring ignition peak (`t = 78.5–80.5s`) — right now visual ignition at `t=80.5s` wasn't visible due to camera/sun alignment, while the audio chord hits sharply at `77.0s`. Let the visual diamond ring flare right out of the `77.0s` umbra emergence so picture and sound hit together!

---

## 5. Pass 2 Acceptance Gate Requirements

To pass Pass 2 verification, ALL fixes above must be completed and we will re-run the FULL `node qa/capture.mjs --pass 2` (with **both full 96-frame 24fps motion clips**, which requires Act III & Act IV SwiftShader frame times to drop from `~17s/f` down to `<= 3s/f`!). Every Act must score **>= 9/10 across all 8 Cinema Gate criteria** before clearing `export/render_master.mjs` for 4K rendering.
