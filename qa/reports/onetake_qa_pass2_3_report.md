# One-Take QA — Pass 2 (review of the Pass 1 fixes) and Pass 3 (re-check after new fixes)

- Date: 2026-12-04
- Harness: `qa/verify_onetake.mjs` (1280×536, 24 fps, QA_FAST, headless Chrome + SwiftShader)
- Pass 2 output: `qa/output/onetake_pass2/` (stills, trans2, trans4, trans5)
- Pass 3 output: `qa/output/onetake_pass3/` (stills, all 5 transitions, audio, shutter)
- Media kept in git: `qa/media/pass3/` (trans 2, 4, 5 clips with audio + 10-frame strips + telemetry)

## Verdict: PASS. Every item scores at least 9.0

| Item | Pass 1 | Pass 2 | Pass 3 (final) | Notes |
| --- | :---: | :---: | :---: | --- |
| Hero stills / shader non-regression | 10.0 | 10.0 | **10.0** | `git diff 94be40d --stat src/shaders/` empty. All 7 hero frames re-rendered from a `94be40d` worktree and from the current code: **pixel-identical** (max diff 0) at t = 4.0, 18.0, 34.0, 51.0, 68.0, 80.5, 85.5 s |
| Trans 1 Web → Galaxy | 9.4 | – | **9.4** | Unchanged look; maxDelta 0.079 |
| Trans 2 Galaxy → Pillars | 7.2 | 9.1 | **9.1** | Fixed (see below) |
| Trans 3 Pillars → Black Hole | 9.7 | – | **9.7** | Unchanged look; maxDelta 0.021 (see note) |
| Trans 4 Black Hole → Gas Giant | 7.3 | **7.5 FAIL** | **9.2** | Pass 1 fix did not work; fixed again in this pass |
| Trans 5 Gas Giant → Earth | 9.2 / gate fail | 9.1 | **9.1** | Black-frame gate now passes |
| 180° shutter (4 sub-frames) | 9.3 | – | **9.3** | t = 68.0: off mean 0.118171, on mean 0.118193, 3.61% px differ |
| 3-stem soundtrack | 9.5 | – | **9.5** | −14.0 LUFS, LRA 14.7 LU, −1.2 dBTP, 0 clipped samples, 48 kHz / 24-bit stereo |

Runtime: 0 console errors, 0 page errors, 0 WebGL errors. `window.__setFrameTime` is deterministic (diff 0 after a 4.0 → 18.0 → 4.0 seek).

## Hard gates (Pass 3, 120 frames per clip)

| Clip | mean Δ | max Δ (< 0.14) | Hard cuts | Max black run (≤ 2) | Max white run (≤ 2) | min p99 luma | Flicker |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| trans 1 (10–15 s) | 0.0501 | 0.0791 | 0 | 0 | 0 | 0.764 | 0 |
| trans 2 (27–32 s) | 0.0347 | 0.0811 | 0 | 0 | 0 | 0.195 | 0 |
| trans 3 (43–48 s) | 0.0140 | 0.0208 | 0 | 0 | 0 | 0.678 | 0 |
| trans 4 (60–65 s) | 0.0357 | 0.0935 | 0 | 0 | 0 | 0.347 | 0 |
| trans 5 (74–79 s) | 0.0223 | 0.0937 | 0 | 0 | 0 | 0.036 | 0 |

## Per-transition review

### Trans 2: Galaxy → Pillars (9.1, PASS)
The camera dives toward the ruby H-II knot. From about 28.2 s a red/amber nebula cloud thickens over the galaxy, and by 29.1 s (f50) the galaxy is gone. Only a few of its stars still show through the cloud, which is physically plausible. Pure cloud fills f52–f57. The pillar rims then show through the parting mist (f58), and the pillars push forward out of the haze until the background clears to black stars by 30.5 s. **No galaxy stars ever show through the pillars.** The Pass 1 defect is gone.
Minor: the cloud is a 2D procedural layer and reads slightly flat for about half a second. The backlit pillar rims appear a few frames before the dark bodies, which matches fog lit from behind.

### Trans 4: Black Hole → Gas Giant (Pass 2: 7.5 FAIL → Pass 3: 9.2 PASS)
**Pass 2 finding:** the Pass 1 "ring-dust wipe" fix still double-exposed. Its matte edge was soft (±0.13 of the wipe coordinate, about 30% of the frame), and the dust band over it was at most 90% opaque. At f66–f72 (62.75–63.0 s) the black hole's photon ring and disk showed through the gas giant's rings and sun glow.

**Pass 3 fix** (`src/transitions.js` `uType == 3`, plus camera hooks in `act4`/`act5`):
- The A/B seam is now narrow (|d| < 0.07). It always sits inside a debris-stream core that is **exactly 100% opaque** for |d| < 0.13, so the two scenes are never mixed where they are visible.
- Both act cameras pan right together (`getTransition4CameraYaw`, 8.5°, smootherstep over the window). The black hole drifts out left while the giant drifts in from the right at the same screen speed. The near-field stream sweeps right → left faster (parallax). The yaw is exactly 0 for Act IV before 61.0 s and for Act V after 64.5 s, with zero angular velocity at both window edges.
- The stream sweep follows the raw window progress and crosses the frame in about 1.2 s, centred on 62.75 s. The earlier version whipped through in about 0.6 s.

Result: the left side is only ever the black hole (plus the stream's soft edge), and the right side is only ever the giant. No ghosting in any frame.

### Trans 5: Gas Giant → Earth (9.1, PASS)
The dark planetary limb sweeps across, and Earth's eclipse crescent fades in only inside the dark area, never over the bright rings. The faint corona halo keeps the darkest frames at p99 luma 0.036 (the gate is 0.015), so there are **0 solid-black frames** (Pass 1 had 5). The diamond ring ignites cleanly at about 77.5 s.

### Note on Trans 3 (not changed)
Through 44.6–45.8 s the black hole and its disk are blended over the pillars as a lensing effect. The disk is emissive and space around the hole is transparent, so this reads as light added on top of the background rather than a double exposure. The shadow is fully carved by about 46 s. Pass 1 approved this; it stays as is.

## Additional defect found and fixed in Pass 3: border brightness jump at every window edge
`sampleSafeHDR` darkened the outer ~1.8% of the frame (about 24 px at 1280 wide) even for in-range samples. So inside every transition window the frame border was darker than outside it, and it jumped in one step when the window opened or closed. The worst case was 64.5 s, where the border Δ was 0.049 against about 0.023 on neighbouring frames.
In-range samples are now returned untouched, and out-of-range samples (Z-warps) are mirrored back into the frame. After the fix the border Δ at every window edge matches its neighbours, e.g. 0.0250 vs 0.0244–0.0248 at 64.5 s.

## Camera speed continuity
The frame-to-frame change in the interior of the frame is flat across every window edge: 0.069 → 0.069 at 27.5 s, 0.0061 → 0.0061 at 31.0 s, 0.0098 → 0.0099 at 61.0 s, and 0.0179 → 0.0179 at 64.5 s. That means no speed reset when the blend starts or ends.
The `maxWithinActStep` spikes in the harness telemetry at f96/f108 are a measurement artefact, not a camera jump. During a window `director.camera` belongs to the outgoing act; after the window it belongs to the incoming act.
