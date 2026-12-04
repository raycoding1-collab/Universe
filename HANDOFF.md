# HANDOFF — Universe One-Take IMAX Upgrade (WIP)

Repo: https://github.com/raycoding1-collab/Universe (branch `main`)
Status date: 2026-12-04. Work was stopped mid-way through QA Pass 2 at the user's request.

## 1. What this project is
A 90-second (2160 frames @ 24 fps) procedural 3D "Universe" short film built with Three.js r172 + Vite 6 + custom GLSL.
Six acts: I Cosmic Web → II Spiral Galaxy → III Pillars of Creation (god-rays) → IV Kerr Black Hole →
V Ringed Gas Giant + boulders → VI Diamond-Ring Eclipse / Pale Blue Earth. ACES 2.0 tone mapping.

## 2. Baseline (LOCKED — do not change the look)
- Commit `94be40d`: all 6 acts visually certified (>= 9.1/10 over multiple adversarial QA passes).
- `src/shaders/*` must stay byte-identical to `94be40d` (`git diff 94be40d --stat src/shaders/` must be empty).
- Hero frames used for non-regression: t = 4.0, 18.0, 34.0, 51.0, 68.0, 80.5, 85.5 s.
- Earlier 4K H.264 render (OLD version, with hard cut / white flash / blackouts) is on orphan branch `video-4k`:
  https://github.com/raycoding1-collab/Universe/raw/video-4k/universe_master_4k.mp4

## 3. What the upgrade added (this commit)
Goal: turn the "6 connected clips" edit into ONE unbroken camera take + replace the generic synth audio with a 3-stem film mix.

### Director / visuals
| File | Change |
| --- | --- |
| `src/transitions.js` (NEW) | 5 transition windows (11.0–14.5, 27.5–31.0, 43.5–47.0, 61.0–64.5, 74.5–78.0 s), global C2 momentum curve, shared starfield quaternion sync, Dual-Scene Linear-HDR compositor GLSL (`uType` 0–4, one per transition), 4-subframe shutter accumulation shader |
| `src/director.js` | Renders BOTH acts into half-float targets during overlaps, composites before bloom/ACES; forces no white flash, no inter-act fade to black (only final fade 87.5–90 s); `renderShutterFrame(t, subframes, fps)` |
| `src/config.js` | `CatmullRomCameraRig.sample(u)` gets C2 pre-roll (u<0) / post-roll (u>1); u∈[0,1] unchanged |
| `src/main.js` | `window.__setFrameTime(t)` deterministic clock + `window.__UNIVERSE__.renderShutterFrame` |
| `src/acts/act1..act6` | Non-destructive hooks only (unclamped localT, starfield sync, `suppressInterActFade`, Act II tail steer into ruby H-II knot, Act III star screen-UV export, Act IV boulder kept off full-screen, Act V/VI limb-sweep safety) |
| `export/render_master.mjs` | `--shutter-subframes N` (default 1), `--crf N`; libx265 10-bit yuv420p10le, bt709, +faststart, AAC 320k |
| `package.json` | `npm run render:4k` = `node export/render_master.mjs --shutter-subframes 4` |

### Audio
| File | Change |
| --- | --- |
| `audio/audio_synth.py` (NEW) | numpy/scipy offline DSP, SEED=42. Stem 1 score (D minor → D major, 7–9 voice unison, 24 dB/oct LPF, tape saturation, 6 s velvet-noise cathedral IR via fftconvolve), Stem 2 SFX (5 transition sub-booms at 12.5/29/45/62.5/77 s, solar wind, BH pulse + L→R plasma, Doppler boulder whooshes, eclipse flare), Stem 3 mono 28–65 Hz sub with sidechain; mastering + EBU R128. Optional `audio/score_stem.wav` override |
| `audio/stems/*.wav` | Rendered stems (48 kHz/24-bit) |
| `dist/soundtrack_48k_24bit.wav` | Master: -14.0 LUFS, LRA 14.7 LU, -1.2 dBTP, 0 clipped samples |
| `public/audio/soundtrack_48k.mp3` | Browser playback (320 kbps) |
| `src/audio.js` | Plays the pre-rendered MP3 in browser; Node helpers decode the WAV |
| `export/render_audio.mjs` | `renderAudioMaster(outPath)` → runs `python3 audio/audio_synth.py --out <path>`, returns loudness telemetry |

### QA
| File | Purpose |
| --- | --- |
| `qa/verify_onetake.mjs` (NEW) | Resumable harness: `--pass N --resume --workers 2 --only <stills,trans1..trans5,audio,preview90s,shutter,analyze>`. Output → `qa/output/onetake_pass<N>/` (gitignored) |
| `qa/reports/onetake_qa_report.md` | Pass 1 full report with scores + fix tickets |
| `qa/media/pass1/` | Pass 1 transition clips (5 s, 24 fps, with audio), strips, spectrogram, waveform, shutter on/off, 90 s A/V preview, telemetry |
| `qa/media/pass2/` | Pass 2 re-renders of trans 4 and trans 5 (after fixes) + telemetry. Trans 2 and stills were NOT finished |

## 4. QA status
Pass 1 (before fixes):
| Item | Score |
| --- | --- |
| Shader / hero non-regression | 10.0 PASS |
| Trans 1 Web→Galaxy | 9.4 PASS (locked) |
| Trans 2 Galaxy→Pillars | 7.2 FAIL (galaxy stars showed through opaque pillars — additive double exposure) |
| Trans 3 Pillars→Black Hole | 9.7 PASS (locked) |
| Trans 4 Black Hole→Gas Giant | 7.3 FAIL (photon ring ghosted over gas giant) |
| Trans 5 Gas Giant→Earth | 9.2 visual, but auto-gate fail: 5 frames (75.75–75.92 s) with linear p99 luma < 0.015 |
| 180° shutter | 9.3 PASS |
| 3-stem soundtrack | 9.5 PASS (locked) |

Fixes then applied in `src/transitions.js` only (author self-check, NOT independently verified yet):
- D1 (Trans 2, `uType==1`): opaque ruby/amber H-II nebula cloud dive — Act II fully occluded by m=0.50, Pillars revealed as mist parts.
- D2 (Trans 4, `uType==3`): directional ring-dust/debris wipe with hard spatial matte; black hole pans out left.
- D3 (Trans 5, `uType==4`): subtle Rayleigh/eclipse corona halo inside the window; p99 now >= 0.0378.

Pass 2 was interrupted (QA agent ran out of quota): trans4 + trans5 clips were rendered (in `qa/media/pass2/`) but NOT reviewed; trans2 and stills not rendered.

## 5. What still needs to be done
1. Run Pass 2 QA:
   ```
   npm install
   node qa/verify_onetake.mjs --pass 2 --resume --only stills
   node qa/verify_onetake.mjs --pass 2 --resume --only trans2
   node qa/verify_onetake.mjs --pass 2 --resume --only trans4,trans5
   node qa/verify_onetake.mjs --pass 2 --resume --only analyze
   ```
   Watch all 3 clips. Gates: no hard cuts (frameDelta > 0.14), no > 2 consecutive solid black/white frames, no ghosting, no momentum reset, every item >= 9.0/10.
2. If anything fails, fix only in `src/transitions.js` (or act tail hooks). Never touch `src/shaders/*`.
3. Commit, then final 4K render: `npm run render:4k` → 3840×1608, 24 fps, 2160 frames, H.265 10-bit, AAC 320k from `dist/soundtrack_48k_24bit.wav`. Check: `ffmpeg -v error -i dist/universe_master_4k.mp4 -f null -` prints nothing; ffprobe shows 2160 frames / 90.000 s.
4. Also make a < 100 MB H.264 4K version and force-push it to orphan branch `video-4k` as `universe_master_4k.mp4` (keeps the download link working). GitHub Releases uploads did not work from the old VM (uploads.github.com 401).

## 6. Environment notes / gotchas
- Old VM had no GPU: headless Chrome + SwiftShader (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`). 4K ran ~0.1 fps; 4 sub-frames ≈ 4× slower (would take many hours on CPU). A real GPU machine makes the 4K render practical.
- Commands had a 10-minute cap, so renders use `--resume --keep-frames` checkpoints. Always kill stray `ffmpeg`/`vite`/`chrome` before re-encoding to the same file (an orphaned ffmpeg once corrupted an MP4).
- Rendering is deterministic (SEED=42, bit-identical across runs).
- Python deps: `pip install numpy scipy`; ffmpeg 6.x with libx265/libx264.
