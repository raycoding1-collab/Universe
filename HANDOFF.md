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

## 4. QA status — DONE (2026-12-05)
Full results: `qa/reports/onetake_qa_pass2_3_report.md`. Every item scores at least 9.0.
- Hero stills: pixel-identical to renders from `94be40d` (all 7). `src/shaders/*` unchanged.
- Trans 1 9.4 · Trans 2 9.1 (Pass 1 fix confirmed) · Trans 3 9.7 · **Trans 4 9.2** (Pass 1 fix still ghosted; redone: opaque near-field debris stream over the matte seam + shared camera pan, `getTransition4CameraYaw` in act4/act5) · Trans 5 9.1 (0 black frames) · Shutter 9.3 · Audio 9.5.
- Also fixed: 1-frame border brightness pop at every window start/end (`sampleSafeHDR`).
- `render_master.mjs`: one Chrome per worker (about 4x faster on CPU), `--reuse-audio`, and the RGB->YUV conversion now uses BT.709. The old export used BT.601 while tagged 709.

## 5. Deliverables — DONE
- `dist/universe_master_4k.mp4` (not in git, 821 MB): H.265 Main10 yuv420p10le, 3840x1608, 24 fps, 2160 frames, 90.000 s, BT.709, AAC 320k from `dist/soundtrack_48k_24bit.wav`. `ffmpeg -v error ... -f null -` prints nothing.
- H.264 High@5.1 4K, 90.1 MB, same specs, on orphan branch `video-4k`:
  https://github.com/raycoding1-collab/Universe/raw/video-4k/universe_master_4k.mp4
- Re-render: `npm run render:4k -- --workers 4 --resume --keep-frames --reuse-audio [--max-seconds 6300]` (about 2.5 h of rendering + 15 min encoding on a 4-core CPU VM).

## 6. Environment notes / gotchas
- Old VM had no GPU: headless Chrome + SwiftShader (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`). 4K ran ~0.1 fps; 4 sub-frames ≈ 4× slower (would take many hours on CPU). A real GPU machine makes the 4K render practical.
- Commands had a 10-minute cap, so renders use `--resume --keep-frames` checkpoints. Always kill stray `ffmpeg`/`vite`/`chrome` before re-encoding to the same file (an orphaned ffmpeg once corrupted an MP4).
- Rendering is deterministic (SEED=42, bit-identical across runs).
- Python deps: `pip install numpy scipy`; ffmpeg 6.x with libx265/libx264.
