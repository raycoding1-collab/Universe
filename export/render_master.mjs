#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { renderAudioMaster } from './render_audio.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const FRAME_TIMEOUT_MS = 180000;

function withTimeout(promise, timeoutMs, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`${label} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }),
  ]);
}

function parseArgs(argv) {
  const args = {
    width: 3840,
    height: 1608,
    renderWidth: null,
    renderHeight: null,
    fps: 24,
    start: 0,
    duration: 90,
    quality: 'FINAL_4K',
    workers: 2,
    codec: 'h265',
    crf: 14,
    preset: 'medium',
    shutterSubframes: 1,
    maxSeconds: 0,
    out: path.join(ROOT, 'dist', 'universe_master_4k.mp4'),
    audioOut: path.join(ROOT, 'dist', 'soundtrack_48k_24bit.wav'),
    port: 5199,
    keepFrames: false,
    resume: false,
    framesDir: null,
    reuseAudio: false,
    sharedBrowser: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    switch (k) {
      case '--width': args.width = Number(v); i++; break;
      case '--height': args.height = Number(v); i++; break;
      case '--render-width': args.renderWidth = Number(v); i++; break;
      case '--render-height': args.renderHeight = Number(v); i++; break;
      case '--fps': args.fps = Number(v); i++; break;
      case '--start': args.start = Number(v); i++; break;
      case '--duration': args.duration = Number(v); i++; break;
      case '--quality': args.quality = String(v); i++; break;
      case '--workers': args.workers = Math.max(1, Number(v) | 0); i++; break;
      case '--codec': args.codec = String(v).toLowerCase(); i++; break;
      case '--crf': args.crf = Math.max(0, Math.min(51, Number(v) || 14)); i++; break;
      case '--preset': args.preset = String(v); i++; break;
      case '--shutter-subframes': args.shutterSubframes = Math.max(1, Math.round(Number(v) || 1)); i++; break;
      case '--max-seconds': args.maxSeconds = Math.max(0, Number(v) || 0); i++; break;
      case '--out': args.out = path.resolve(ROOT, v); i++; break;
      case '--audio': args.audioOut = path.resolve(ROOT, v); i++; break;
      case '--port': args.port = Number(v); i++; break;
      case '--keep-frames': args.keepFrames = true; break;
      case '--resume': args.resume = true; break;
      case '--frames-dir': args.framesDir = path.resolve(ROOT, v); i++; break;
      case '--reuse-audio': args.reuseAudio = true; break;
      case '--shared-browser': args.sharedBrowser = true; break;
      default: break;
    }
  }

  if (args.renderWidth == null || Number.isNaN(args.renderWidth)) {
    args.renderWidth = args.width;
  }
  if (args.renderHeight == null || Number.isNaN(args.renderHeight)) {
    args.renderHeight = args.height;
  }

  if ((args.resume || args.maxSeconds > 0) && !args.framesDir) {
    args.framesDir = path.join(ROOT, 'dist', '.frames_4k');
  }

  if (args.codec === 'prores' && args.out.endsWith('.mp4')) {
    args.out = args.out.replace(/\.mp4$/i, '.mov');
  }
  return args;
}

function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          reject(new Error(`Server responded with ${res.statusCode}`));
        } else {
          setTimeout(attempt, 200);
        }
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
        } else {
          setTimeout(attempt, 200);
        }
      });
    };
    attempt();
  });
}

function runViteBuild() {
  const viteBin = path.join(ROOT, 'node_modules', '.bin', 'vite');
  return new Promise((resolve, reject) => {
    const child = spawn(viteBin, ['build'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    child.stdout.on('data', (d) => { logs += d.toString(); });
    child.stderr.on('data', (d) => { logs += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`vite build failed (code ${code}):\n${logs.slice(-2000)}`));
    });
  });
}

function startVitePreviewServer(port) {
  const viteBin = path.join(ROOT, 'node_modules', '.bin', 'vite');
  const child = spawn(viteBin, ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  return {
    child,
    getLogs: () => logs,
    stop: () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    },
  };
}

function buildFfmpegScaleArgs(args) {
  // RGB PNG -> YUV must use the BT.709 matrix the stream is tagged with. Without an explicit
  // out_color_matrix, ffmpeg 6.x converts with BT.601 coefficients, so players that honour the
  // bt709 tag show slightly shifted saturated colours. The trailing format= pins the conversion
  // to this scale instance (no auto-inserted scaler with default settings).
  const pixFmt = args.codec === 'prores' ? 'yuv422p10le' : 'yuv420p10le';
  const resize = args.renderWidth !== args.width || args.renderHeight !== args.height;
  const size = resize ? `${args.width}:${args.height}:` : '';
  return [
    '-vf',
    `scale=${size}flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv,format=${pixFmt}`,
  ];
}

function buildFfmpegCodecArgs(codec, preset = 'medium', crf = 14) {
  if (codec === 'prores') {
    return [
      '-c:v', 'prores_ks',
      '-profile:v', '3',
      '-pix_fmt', 'yuv422p10le',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-colorspace', 'bt709',
      '-c:a', 'pcm_s24le',
      '-ar', '48000',
    ];
  }
  return [
    '-c:v', 'libx265',
    '-pix_fmt', 'yuv420p10le',
    '-crf', String(crf ?? 14),
    '-preset', preset || 'medium',
    '-tag:v', 'hvc1',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-colorspace', 'bt709',
    '-c:a', 'aac',
    '-b:a', '320k',
    '-ar', '48000',
    '-movflags', '+faststart',
  ];
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

async function openCapturePage(browser, url, width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(FRAME_TIMEOUT_MS);
  page.setDefaultNavigationTimeout(FRAME_TIMEOUT_MS);

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      pageErrors.push(msg.text());
    }
  });

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: FRAME_TIMEOUT_MS });
  await page.waitForFunction(() => Boolean(window.__UNIVERSE__ && window.__UNIVERSE__.ready), null, {
    timeout: FRAME_TIMEOUT_MS,
  });

  return { context, page, pageErrors };
}

async function runSequentialPipe({ browser, url, args, totalFrames }) {
  const { context, page, pageErrors } = await openCapturePage(
    browser,
    url,
    args.renderWidth,
    args.renderHeight
  );

  const ffmpegArgs = [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'png',
    '-framerate', String(args.fps),
    '-i', 'pipe:0',
    '-ss', String(args.start),
    '-t', String(args.duration),
    '-i', args.audioOut,
    '-map', '0:v:0',
    '-map', '1:a:0',
    ...buildFfmpegScaleArgs(args),
    ...buildFfmpegCodecArgs(args.codec, args.preset, args.crf),
    '-shortest',
    args.out,
  ];

  const ff = spawn('ffmpeg', ffmpegArgs, { cwd: ROOT, stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  ff.stderr.on('data', (d) => { ffErr += d.toString(); });

  const ffExit = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}:\n${ffErr.slice(-2000)}`));
    });
  });

  const t0 = performance.now();
  let lastLog = t0;

  try {
    for (let f = 0; f < totalFrames; f++) {
      const t = args.start + f / args.fps;
      await withTimeout(
        page.evaluate(
          ({ timeSec, subframes, fps }) => {
            if (subframes > 1 && window.__UNIVERSE__?.renderShutterFrame) {
              return window.__UNIVERSE__.renderShutterFrame(timeSec, subframes, fps);
            }
            return window.__setFrameTime
              ? window.__setFrameTime(timeSec)
              : window.__UNIVERSE__.seek(timeSec);
          },
          { timeSec: t, subframes: args.shutterSubframes, fps: args.fps }
        ),
        FRAME_TIMEOUT_MS,
        `renderFrame(${t.toFixed(3)}s, sub=${args.shutterSubframes})`
      );
      const pngBuffer = await page.screenshot({
        type: 'png',
        animations: 'disabled',
        timeout: FRAME_TIMEOUT_MS,
      });

      if (!ff.stdin.write(pngBuffer)) {
        await new Promise((resolve) => ff.stdin.once('drain', resolve));
      }

      const now = performance.now();
      if (f === totalFrames - 1 || now - lastLog >= 2000) {
        const done = f + 1;
        const elapsed = (now - t0) / 1000;
        const fpsEff = done / Math.max(elapsed, 0.001);
        const eta = (totalFrames - done) / Math.max(fpsEff, 0.001);
        const pct = ((done / totalFrames) * 100).toFixed(1);
        console.log(
          `[render_master] ${done}/${totalFrames} (${pct}%) | t=${t.toFixed(2)}s | ${fpsEff.toFixed(2)} fps | ETA ${formatDuration(eta)}`
        );
        lastLog = now;
      }
    }

    const webglErrors = await page.evaluate(() => window.__UNIVERSE__.getErrors?.() || []);
    if (webglErrors.length || pageErrors.length) {
      console.warn('[render_master] Captured warnings/errors:', [...webglErrors, ...pageErrors]);
    }
  } finally {
    ff.stdin.end();
    await context.close();
  }

  await ffExit;
}

function isValidCompletedFrame(filePath) {
  try {
    return fs.statSync(filePath).size > 1000;
  } catch {
    return false;
  }
}

function launchRenderBrowser(args) {
  return chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--window-size=${args.renderWidth},${args.renderHeight}`,
    ],
  });
}

async function runParallelWorkers({ browser, url, args, totalFrames }) {
  const framesDir = args.framesDir || path.join(ROOT, 'dist', `.frames_tmp_${process.pid}`);
  fs.mkdirSync(framesDir, { recursive: true });

  if (args.resume) {
    let removedTmp = 0;
    for (const entry of fs.readdirSync(framesDir)) {
      if (entry.endsWith('.tmp')) {
        try {
          fs.rmSync(path.join(framesDir, entry), { force: true });
          removedTmp++;
        } catch {
          // ignore
        }
      }
    }
    if (removedTmp > 0) {
      console.log(`[render_master] Resume: cleaned up ${removedTmp} leftover .tmp file(s) in ${framesDir}`);
    }
  }

  // Build chronological work queue, skipping any already-completed valid frames (> 1000 bytes)
  const pendingFrames = [];
  let skipped = 0;
  for (let f = 0; f < totalFrames; f++) {
    const outFile = path.join(framesDir, `frame_${String(f).padStart(6, '0')}.png`);
    if (isValidCompletedFrame(outFile)) {
      skipped++;
    } else {
      pendingFrames.push(f);
    }
  }

  if (skipped > 0) {
    console.log(
      `[render_master] Resume: skipping ${skipped}/${totalFrames} existing valid frames in ${framesDir} (${pendingFrames.length} remaining)`
    );
  }

  const workerCount = Math.min(args.workers, pendingFrames.length);
  let nextQueueIndex = 0;
  let completed = skipped;
  let renderedThisRun = 0;
  let checkpointReached = false;
  const t0 = performance.now();
  let lastLog = t0;

  const logProgress = (latestT) => {
    const now = performance.now();
    if (completed === totalFrames || now - lastLog >= 2000) {
      const elapsed = (now - t0) / 1000;
      const fpsEff = renderedThisRun / Math.max(elapsed, 0.001);
      const remaining = totalFrames - completed;
      const eta = remaining / Math.max(fpsEff, 0.001);
      const pct = ((completed / totalFrames) * 100).toFixed(1);
      console.log(
        `[render_master] ${completed}/${totalFrames} (${pct}%) | t=${latestT.toFixed(2)}s | ${fpsEff.toFixed(2)} fps | ETA ${formatDuration(eta)}`
      );
      lastLog = now;
    }
  };

  let muxSucceeded = false;

  if (workerCount > 0) {
    const tasks = [];
    for (let w = 0; w < workerCount; w++) {
      tasks.push(
        (async () => {
          // All pages of one Chrome share a single GPU process, and SwiftShader renders on one
          // core per GPU process. A private browser per worker lets N workers use N cores.
          const workerBrowser = args.sharedBrowser || w === 0 ? browser : await launchRenderBrowser(args);
          const { context, page, pageErrors } = await openCapturePage(
            workerBrowser,
            url,
            args.renderWidth,
            args.renderHeight
          );
          try {
            // Dynamic round-robin / work-stealing loop so all workers share Act III/IV heavy frames evenly
            while (true) {
              if (args.maxSeconds > 0 && (performance.now() - t0) / 1000 >= args.maxSeconds) {
                checkpointReached = true;
                break;
              }

              const qIdx = nextQueueIndex++;
              if (qIdx >= pendingFrames.length) break;

              const f = pendingFrames[qIdx];
              const outFile = path.join(framesDir, `frame_${String(f).padStart(6, '0')}.png`);
              if (isValidCompletedFrame(outFile)) {
                completed++;
                continue;
              }

              const t = args.start + f / args.fps;
              await withTimeout(
                page.evaluate(
                  ({ timeSec, subframes, fps }) => {
                    if (subframes > 1 && window.__UNIVERSE__?.renderShutterFrame) {
                      return window.__UNIVERSE__.renderShutterFrame(timeSec, subframes, fps);
                    }
                    return window.__setFrameTime
                      ? window.__setFrameTime(timeSec)
                      : window.__UNIVERSE__.seek(timeSec);
                  },
                  { timeSec: t, subframes: args.shutterSubframes, fps: args.fps }
                ),
                FRAME_TIMEOUT_MS,
                `worker ${w} renderFrame(frame ${f}, t=${t.toFixed(3)}s, sub=${args.shutterSubframes})`
              );
              const pngBuffer = await page.screenshot({
                type: 'png',
                animations: 'disabled',
                timeout: FRAME_TIMEOUT_MS,
              });

              const tmpFile = `${outFile}.tmp`;
              fs.writeFileSync(tmpFile, pngBuffer);
              fs.renameSync(tmpFile, outFile);

              completed++;
              renderedThisRun++;
              logProgress(t);
            }

            const webglErrors = await withTimeout(
              page.evaluate(() => window.__UNIVERSE__.getErrors?.() || []),
              FRAME_TIMEOUT_MS,
              `worker ${w} getErrors()`
            );
            if (webglErrors.length || pageErrors.length) {
              console.warn(`[render_master] Worker ${w} errors:`, [...webglErrors, ...pageErrors]);
            }
          } finally {
            await context.close();
            if (workerBrowser !== browser) {
              await workerBrowser.close();
            }
          }
        })()
      );
    }

    await Promise.all(tasks);
  }

  if (checkpointReached && completed < totalFrames) {
    console.log(
      `[render_master] Checkpoint reached (${completed}/${totalFrames} frames). Re-run with --resume to continue.`
    );
    return { checkpointed: true, completed, totalFrames };
  }

  console.log(`[render_master] Muxing ${totalFrames} PNG frames + 48kHz audio -> ${args.out}`);
  const ffmpegArgs = [
    '-y',
    '-framerate', String(args.fps),
    '-i', path.join(framesDir, 'frame_%06d.png'),
    '-ss', String(args.start),
    '-t', String(args.duration),
    '-i', args.audioOut,
    '-map', '0:v:0',
    '-map', '1:a:0',
    ...buildFfmpegScaleArgs(args),
    ...buildFfmpegCodecArgs(args.codec, args.preset, args.crf),
    '-shortest',
    args.out,
  ];

  await new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ffmpegArgs, { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
    let ffErr = '';
    ff.stderr.on('data', (d) => { ffErr += d.toString(); });
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0) {
        muxSucceeded = true;
        resolve();
      } else {
        reject(new Error(`ffmpeg mux failed (code ${code}):\n${ffErr.slice(-2000)}`));
      }
    });
  });

  // Clean up framesDir ONLY when !args.keepFrames AND ffmpeg muxing succeeded with exit code 0
  if (muxSucceeded && !args.keepFrames) {
    fs.rmSync(framesDir, { recursive: true, force: true });
  }

  return { checkpointed: false, completed, totalFrames };
}

async function main() {
  const args = parseArgs(process.argv);
  const totalFrames = Math.max(1, Math.round(args.duration * args.fps));
  fs.mkdirSync(path.dirname(args.out), { recursive: true });

  console.log('[render_master] Configuration:', {
    width: args.width,
    height: args.height,
    renderWidth: args.renderWidth,
    renderHeight: args.renderHeight,
    fps: args.fps,
    start: args.start,
    duration: args.duration,
    totalFrames,
    quality: args.quality,
    workers: args.workers,
    codec: args.codec,
    crf: args.crf,
    preset: args.preset,
    shutterSubframes: args.shutterSubframes,
    maxSeconds: args.maxSeconds,
    resume: args.resume,
    framesDir: args.framesDir || '(auto temp)',
    keepFrames: args.keepFrames,
    out: args.out,
  });

  // 1. Synthesize deterministic 48kHz / 24-bit WAV soundtrack
  if (args.reuseAudio && fs.existsSync(args.audioOut) && fs.statSync(args.audioOut).size > 1000000) {
    console.log(`[render_master] Reusing existing soundtrack (--reuse-audio): ${args.audioOut}`);
  } else {
    console.log('[render_master] Synthesizing 48kHz/24-bit deterministic soundtrack...');
    const audioInfo = renderAudioMaster({ out: args.audioOut, sampleRate: 48000, duration: 90.0 });
    console.log('[render_master] Soundtrack ready:', {
      outPath: audioInfo.outPath,
      peakDbfs: audioInfo.metrics.peakDbfs,
      silenceDipDbfs: audioInfo.metrics.silenceDipDbfs,
      clippingSamples: audioInfo.metrics.clippingSamples,
    });
  }

  // 2. Build static production bundle & boot isolated vite preview server (zero HMR reload risk)
  console.log('[render_master] Building production WebGL bundle...');
  await runViteBuild();
  const server = startVitePreviewServer(args.port);
  const baseUrl = `http://127.0.0.1:${args.port}`;
  const captureUrl = `${baseUrl}/?capture=1&width=${args.renderWidth}&height=${args.renderHeight}&quality=${encodeURIComponent(args.quality)}`;

  let browser = null;
  const tStart = performance.now();

  try {
    await waitForHttp(baseUrl, 30000);
    browser = await launchRenderBrowser(args);

    if (args.workers <= 1 && !args.resume && !args.framesDir && !(args.maxSeconds > 0)) {
      await runSequentialPipe({ browser, url: captureUrl, args, totalFrames });
    } else {
      const result = await runParallelWorkers({ browser, url: captureUrl, args, totalFrames });
      if (result?.checkpointed) {
        return;
      }
    }

    const stat = fs.statSync(args.out);
    const totalSec = ((performance.now() - tStart) / 1000).toFixed(1);
    console.log(
      `[render_master] COMPLETE: ${args.out} (${(stat.size / (1024 * 1024)).toFixed(2)} MB) in ${totalSec}s`
    );
  } finally {
    if (browser) {
      await browser.close();
    }
    server.stop();
  }
}

main().catch((err) => {
  console.error('[render_master] FATAL:', err);
  process.exit(1);
});
