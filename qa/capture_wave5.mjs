import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 536;
const FPS = 24;
const CLIP_FRAMES = 96; // 4.0s @ 24fps

const STILLS = [
  {
    id: 'act1_t4.0',
    act: 1,
    t: 4.0,
    fileName: 'act1_t4.0.png',
    label: 'Act I — Cosmic Web Establishing (t=4.0s)',
  },
  {
    id: 'act3_t34.0',
    act: 3,
    t: 34.0,
    fileName: 'act3_t34.0.png',
    label: 'Act III — Pillars of Creation (t=34.0s)',
  },
  {
    id: 'act3_t42.5',
    act: 3,
    t: 42.5,
    fileName: 'act3_t42.5.png',
    label: 'Act III — Newborn Star God-Rays (t=42.5s)',
  },
];

const CROPS = [
  {
    id: 'crop_act3_pillar_rim_t34.0',
    sourceFile: 'act3_t34.0.png',
    outFile: 'crop_act3_pillar_rim_t34.0.png',
    w: 480,
    h: 360,
    x: 320,
    y: 88,
    label: 'Act III 1:1 Rim & Bok Globule Crop (t=34.0s)',
  },
  {
    id: 'crop_act3_godray_edge_t42.5',
    sourceFile: 'act3_t42.5.png',
    outFile: 'crop_act3_godray_edge_t42.5.png',
    w: 480,
    h: 360,
    x: 360,
    y: 88,
    label: 'Act III 1:1 Newborn Star & Shadow Wedges Crop (t=42.5s)',
  },
];

const CLIPS = [
  {
    key: 'clip1',
    id: 'clip_act3_pushin_34_38',
    label: 'Act III Push-In (34.0s -> 38.0s)',
    startTime: 34.0,
    endTime: 38.0,
    frames: CLIP_FRAMES,
    fps: FPS,
  },
  {
    key: 'clip2',
    id: 'clip_act3_godrays_40_5_44_5',
    label: 'Act III God-Rays & Shadow Wedges (40.5s -> 44.5s)',
    startTime: 40.5,
    endTime: 44.5,
    frames: CLIP_FRAMES,
    fps: FPS,
  },
];

function parseArgs(argv) {
  const opts = {
    only: 'all', // stills | clip1 | clip2 | all | analyze
    resume: true,
    workers: 2,
    quality: 'QA_FAST',
    outDir: path.join(__dirname, 'output', 'wave5'),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--only' && argv[i + 1]) {
      opts.only = argv[++i];
    } else if (arg.startsWith('--only=')) {
      opts.only = arg.split('=')[1];
    } else if (arg === '--no-resume') {
      opts.resume = false;
    } else if (arg === '--resume') {
      opts.resume = true;
    } else if (arg === '--workers' && argv[i + 1]) {
      opts.workers = Math.max(1, Math.min(4, Number.parseInt(argv[++i], 10) || 1));
    } else if (arg.startsWith('--workers=')) {
      opts.workers = Math.max(1, Math.min(4, Number.parseInt(arg.split('=')[1], 10) || 1));
    } else if (arg === '--quality' && argv[i + 1]) {
      opts.quality = argv[++i];
    } else if (arg.startsWith('--quality=')) {
      opts.quality = arg.split('=')[1];
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = path.resolve(ROOT_DIR, argv[++i]);
    } else if (arg.startsWith('--out-dir=')) {
      opts.outDir = path.resolve(ROOT_DIR, arg.slice('--out-dir='.length));
    }
  }
  return opts;
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 5185;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

function runProcess(cmd, args, { cwd = ROOT_DIR, allowFailure = false } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('error', (err) => {
      if (allowFailure) resolve({ code: -1, stdout, stderr, error: String(err) });
      else reject(err);
    });
    proc.on('close', (code) => {
      if (code === 0 || allowFailure) resolve({ code, stdout, stderr });
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}\n${stderr}`));
    });
  });
}

async function detectFfmpegCapabilities() {
  const res = await runProcess('ffmpeg', ['-filters'], { allowFailure: true });
  const hasDrawtext = res.code === 0 && /\bdrawtext\b/.test(res.stdout);
  const fontCandidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
  ];
  let fontFile = null;
  for (const candidate of fontCandidates) {
    try {
      await fs.access(candidate);
      fontFile = candidate;
      break;
    } catch {
      // continue
    }
  }
  return { hasDrawtext, fontFile };
}

function escapeDrawtextText(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

async function startVite(port) {
  const child = spawn(
    'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    }
  );
  let logs = '';
  child.stdout.on('data', (d) => {
    logs += d.toString();
  });
  child.stderr.on('data', (d) => {
    logs += d.toString();
  });

  const url = `http://127.0.0.1:${port}/`;
  try {
    await waitForServer(url, 30000);
  } catch (err) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    throw new Error(`${err.message}\nVite logs:\n${logs}`);
  }

  return {
    child,
    url,
    stop: async () => {
      if (child.killed) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
      await new Promise((r) => setTimeout(r, 350));
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    },
  };
}

async function createCapturePage(browser, targetUrl, errorSink, label) {
  const context = await browser.newContext({
    viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);

  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (/webgl|glsl|shader|three\.webgl/i.test(text)) {
      errorSink.webglMessages.push({ source: label, type, text });
    }
    if (type === 'error') {
      errorSink.consoleErrors.push(`[${label}] ${text}`);
    } else if (type === 'warning') {
      errorSink.consoleWarnings.push(`[${label}] ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    errorSink.pageErrors.push(`[${label}] ${String(err?.stack || err)}`);
  });

  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => Boolean(window.__UNIVERSE__ && window.__UNIVERSE__.ready), null, {
    timeout: 120000,
  });
  return { context, page };
}

async function seekAndWait(page, t) {
  return page.evaluate(async (targetT) => {
    const api = window.__UNIVERSE__;
    if (!api || typeof api.seek !== 'function') {
      throw new Error('window.__UNIVERSE__.seek is missing');
    }
    const res = await api.seek(targetT);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return res || null;
  }, t);
}

async function readPageRuntimeTelemetry(page) {
  return page.evaluate(() => {
    const api = window.__UNIVERSE__;
    const rawStats =
      (typeof api?.getTelemetry === 'function' ? api.getTelemetry() : null) ||
      (typeof api?.getStats === 'function' ? api.getStats() : null) ||
      api?.stats ||
      {};
    const camPos =
      rawStats.cameraPos ??
      rawStats.cameraPosition ??
      (api?.director?.camera?.position
        ? [
            Number(api.director.camera.position.x.toFixed(3)),
            Number(api.director.camera.position.y.toFixed(3)),
            Number(api.director.camera.position.z.toFixed(3)),
          ]
        : null);
    return {
      renderMs: rawStats.renderMs ?? rawStats.frameTimeMs ?? rawStats.lastRenderMs ?? null,
      drawCalls: rawStats.drawCalls ?? rawStats.calls ?? rawStats.renderCalls ?? null,
      triangles: rawStats.triangles ?? rawStats.tris ?? null,
      exposure: rawStats.exposure ?? rawStats.toneMappingExposure ?? null,
      activeAct: rawStats.actId ?? rawStats.act ?? rawStats.actIndex ?? null,
      cameraPos: camPos,
    };
  });
}

async function screenshotAtomic(page, destPath) {
  const tmpPath = `${destPath}.tmp.png`;
  await page.screenshot({ path: tmpPath, timeout: 120000, animations: 'disabled' });
  await fs.rename(tmpPath, destPath);
}

async function analyzeSinglePng(analysisPage, pngPath) {
  const b64 = (await fs.readFile(pngPath)).toString('base64');
  return analysisPage.evaluate(async (dataUrl) => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;

    const totalPixels = width * height;
    const srgbHist = new Uint32Array(1024);
    const linHist = new Uint32Array(1024);
    const srgbToLin = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const c = i / 255;
      srgbToLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    let sumLin = 0;
    let sumSrgb = 0;
    let maxLin = 0;
    let maxSrgb = 0;
    let nearBlack = 0;
    let clipped = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r8 = data[i];
      const g8 = data[i + 1];
      const b8 = data[i + 2];
      const sLuma = (0.2126 * r8 + 0.7152 * g8 + 0.0722 * b8) / 255;
      const lLuma = 0.2126 * srgbToLin[r8] + 0.7152 * srgbToLin[g8] + 0.0722 * srgbToLin[b8];
      sumLin += lLuma;
      sumSrgb += sLuma;
      if (lLuma > maxLin) maxLin = lLuma;
      if (sLuma > maxSrgb) maxSrgb = sLuma;
      if (lLuma < 0.005) nearBlack++;
      if (sLuma > 0.99) clipped++;
      srgbHist[Math.min(1023, Math.floor(sLuma * 1023))]++;
      linHist[Math.min(1023, Math.floor(lLuma * 1023))]++;
    }

    const pct = (hist, p) => {
      const target = Math.floor(totalPixels * p);
      let acc = 0;
      for (let i = 0; i < hist.length; i++) {
        acc += hist[i];
        if (acc >= target) return i / 1023;
      }
      return 1.0;
    };

    const p05Luma = pct(linHist, 0.05);
    const p50Luma = pct(linHist, 0.50);
    const p95Luma = pct(linHist, 0.95);
    const p99Luma = pct(linHist, 0.99);
    const p99Srgb = pct(srgbHist, 0.99);

    return {
      width,
      height,
      meanLuma: Number((sumLin / totalPixels).toFixed(6)),
      p05Luma: Number(p05Luma.toFixed(6)),
      p50Luma: Number(p50Luma.toFixed(6)),
      p95Luma: Number(p95Luma.toFixed(6)),
      p99Luma: Number(p99Luma.toFixed(6)),
      maxLuma: Number(maxLin.toFixed(6)),
      srgbMean: Number((sumSrgb / totalPixels).toFixed(6)),
      srgbP99: Number(p99Srgb.toFixed(6)),
      srgbMax: Number(maxSrgb.toFixed(6)),
      nearBlackPct: Number((nearBlack / totalPixels).toFixed(6)),
      clippedPct: Number((clipped / totalPixels).toFixed(6)),
      isAllBlack: p99Luma < 0.01 && p99Srgb < 0.015,
      isOverexposed: clipped / totalPixels > 0.15,
    };
  }, `data:image/png;base64,${b64}`);
}

async function analyzeClipSequence(browser, clip, clipFramesDir) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 536 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  try {
    await page.setContent('<!doctype html><html><body><canvas id="c"></canvas></body></html>');
    // Initialize persistent rolling state inside page for exact full-res temporal boiling metrics
    await page.evaluate(
      ({ width, height }) => {
        const c = document.getElementById('c');
        c.width = width;
        c.height = height;
        const g = c.getContext('2d', { willReadFrequently: true });
        const srgbToLin = new Float32Array(256);
        for (let i = 0; i < 256; i++) {
          const v = i / 255;
          srgbToLin[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        }
        window.__ANALYZER__ = {
          width,
          height,
          ctx: g,
          srgbToLin,
          prev2Luma: null,
          prev1Luma: null,
          prev1HP: null,
          prev1Grid: null,
          prev2MeanLuma: null,
          prev1MeanLuma: null,
          prev2HPEnergy: null,
          prev1HPEnergy: null,
          frameMetrics: [],
          frameDeltas: [],
          gridDeltas: [],
          hfDeltas: [],
          temporalAccels: [],
          boilingPcts: [],
          lumaFlickerSpikes: 0,
          hfFlickerSpikes: 0,
        };
      },
      { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT }
    );

    for (let f = 0; f < clip.frames; f++) {
      const pngPath = path.join(clipFramesDir, `frame_${String(f).padStart(4, '0')}.png`);
      const b64 = (await fs.readFile(pngPath)).toString('base64');
      await page.evaluate(
        async ({ frameIndex, t, dataUrl }) => {
          const st = window.__ANALYZER__;
          const img = new Image();
          img.src = dataUrl;
          await img.decode();
          st.ctx.drawImage(img, 0, 0, st.width, st.height);
          const data = st.ctx.getImageData(0, 0, st.width, st.height).data;

          const W = st.width;
          const H = st.height;
          const N = W * H;
          const currLuma = new Float32Array(N);
          const linHist = new Uint32Array(1024);
          const srgbHist = new Uint32Array(1024);

          const gridW = 64;
          const gridH = 27;
          const gridSums = new Float32Array(gridW * gridH);
          const gridCounts = new Uint32Array(gridW * gridH);

          let sumLin = 0;
          let sumSrgb = 0;
          let nearBlack = 0;
          let clipped = 0;

          for (let y = 0; y < H; y++) {
            const gy = Math.min(gridH - 1, Math.floor((y * gridH) / H));
            const rowBase = y * W;
            for (let x = 0; x < W; x++) {
              const pIdx = rowBase + x;
              const dIdx = pIdx * 4;
              const r8 = data[dIdx];
              const g8 = data[dIdx + 1];
              const b8 = data[dIdx + 2];

              const sL = (0.2126 * r8 + 0.7152 * g8 + 0.0722 * b8) / 255;
              const lL =
                0.2126 * st.srgbToLin[r8] + 0.7152 * st.srgbToLin[g8] + 0.0722 * st.srgbToLin[b8];
              currLuma[pIdx] = sL;

              sumLin += lL;
              sumSrgb += sL;
              if (lL < 0.005) nearBlack++;
              if (sL > 0.99) clipped++;
              linHist[Math.min(1023, Math.floor(lL * 1023))]++;
              srgbHist[Math.min(1023, Math.floor(sL * 1023))]++;

              const gx = Math.min(gridW - 1, Math.floor((x * gridW) / W));
              const gIdx = gy * gridW + gx;
              gridSums[gIdx] += sL;
              gridCounts[gIdx]++;
            }
          }

          const pct = (hist, p) => {
            const target = Math.floor(N * p);
            let acc = 0;
            for (let i = 0; i < hist.length; i++) {
              acc += hist[i];
              if (acc >= target) return i / 1023;
            }
            return 1.0;
          };

          const meanLuma = sumLin / N;
          const p99Luma = pct(linHist, 0.99);
          const p99Srgb = pct(srgbHist, 0.99);
          const currGrid = new Float32Array(gridW * gridH);
          for (let i = 0; i < currGrid.length; i++) {
            currGrid[i] = gridCounts[i] > 0 ? gridSums[i] / gridCounts[i] : 0;
          }

          // Spatial high-pass residual (Laplacian) to isolate fine-scale grain/shimmer/boiling
          const currHP = new Float32Array(N);
          let hpEnergySum = 0;
          for (let y = 1; y < H - 1; y++) {
            const row = y * W;
            for (let x = 1; x < W - 1; x++) {
              const i = row + x;
              const lap =
                currLuma[i] -
                0.25 * (currLuma[i - 1] + currLuma[i + 1] + currLuma[i - W] + currLuma[i + W]);
              currHP[i] = lap;
              hpEnergySum += Math.abs(lap);
            }
          }
          const hpEnergy = hpEnergySum / ((W - 2) * (H - 2));

          if (st.prev1Luma) {
            let absDiffSum = 0;
            let hfDiffSum = 0;
            for (let i = 0; i < N; i++) {
              absDiffSum += Math.abs(currLuma[i] - st.prev1Luma[i]);
              hfDiffSum += Math.abs(currHP[i] - st.prev1HP[i]);
            }
            st.frameDeltas.push(absDiffSum / N);
            st.hfDeltas.push(hfDiffSum / N);

            let gridDiffSum = 0;
            for (let i = 0; i < currGrid.length; i++) {
              gridDiffSum += Math.abs(currGrid[i] - st.prev1Grid[i]);
            }
            st.gridDeltas.push(gridDiffSum / currGrid.length);
          }

          if (st.prev2Luma && st.prev1Luma) {
            let accelSum = 0;
            let boilingPixels = 0;
            for (let i = 0; i < N; i++) {
              const d1 = st.prev1Luma[i] - st.prev2Luma[i];
              const d2 = currLuma[i] - st.prev1Luma[i];
              const accel = 0.5 * Math.abs(d2 - d1);
              accelSum += accel;
              // Sign reversal with noticeable amplitude => pixel-level temporal boiling/oscillation
              if (d1 * d2 < 0 && accel > 0.03) {
                boilingPixels++;
              }
            }
            st.temporalAccels.push(accelSum / N);
            st.boilingPcts.push(boilingPixels / N);

            const lm1 = st.prev1MeanLuma - st.prev2MeanLuma;
            const lm2 = meanLuma - st.prev1MeanLuma;
            if (lm1 * lm2 < 0 && Math.abs(lm1) > 0.003 && Math.abs(lm2) > 0.003) {
              st.lumaFlickerSpikes++;
            }
            const hm1 = st.prev1HPEnergy - st.prev2HPEnergy;
            const hm2 = hpEnergy - st.prev1HPEnergy;
            if (hm1 * hm2 < 0 && Math.abs(hm1) > 0.0004 && Math.abs(hm2) > 0.0004) {
              st.hfFlickerSpikes++;
            }
          }

          st.frameMetrics.push({
            frame: frameIndex,
            t: Number(t.toFixed(4)),
            meanLuma: Number(meanLuma.toFixed(6)),
            p99Luma: Number(p99Luma.toFixed(6)),
            nearBlackPct: Number((nearBlack / N).toFixed(6)),
            clippedPct: Number((clipped / N).toFixed(6)),
            hpEnergy: Number(hpEnergy.toFixed(6)),
            isAllBlack: p99Luma < 0.01 && p99Srgb < 0.015,
            isOverexposed: clipped / N > 0.15,
          });

          st.prev2Luma = st.prev1Luma;
          st.prev1Luma = currLuma;
          st.prev1HP = currHP;
          st.prev1Grid = currGrid;
          st.prev2MeanLuma = st.prev1MeanLuma;
          st.prev1MeanLuma = meanLuma;
          st.prev2HPEnergy = st.prev1HPEnergy;
          st.prev1HPEnergy = hpEnergy;
        },
        { frameIndex: f, t: clip.startTime + f / clip.fps, dataUrl: `data:image/png;base64,${b64}` }
      );
    }

    return await page.evaluate(() => {
      const st = window.__ANALYZER__;
      const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
      const max = (arr) => (arr.length ? Math.max(...arr) : 0);

      let maxMeanLumaJump = 0;
      for (let i = 1; i < st.frameMetrics.length; i++) {
        const d = Math.abs(st.frameMetrics[i].meanLuma - st.frameMetrics[i - 1].meanLuma);
        if (d > maxMeanLumaJump) maxMeanLumaJump = d;
      }

      return {
        frameCount: st.frameMetrics.length,
        meanFrameDelta: Number(avg(st.frameDeltas).toFixed(6)),
        maxFrameDelta: Number(max(st.frameDeltas).toFixed(6)),
        avgGridDelta: Number(avg(st.gridDeltas).toFixed(6)),
        maxGridDelta: Number(max(st.gridDeltas).toFixed(6)),
        meanHighFreqDelta: Number(avg(st.hfDeltas).toFixed(6)),
        maxHighFreqDelta: Number(max(st.hfDeltas).toFixed(6)),
        meanTemporalAccel: Number(avg(st.temporalAccels).toFixed(6)),
        maxTemporalAccel: Number(max(st.temporalAccels).toFixed(6)),
        meanBoilingPixelPct: Number(avg(st.boilingPcts).toFixed(6)),
        maxBoilingPixelPct: Number(max(st.boilingPcts).toFixed(6)),
        maxMeanLumaJump: Number(maxMeanLumaJump.toFixed(6)),
        flickerSpikes: st.lumaFlickerSpikes + st.hfFlickerSpikes,
        lumaFlickerSpikes: st.lumaFlickerSpikes,
        highFreqFlickerSpikes: st.hfFlickerSpikes,
        allBlackFrames: st.frameMetrics.filter((m) => m.isAllBlack).length,
        overexposedFrames: st.frameMetrics.filter((m) => m.isOverexposed).length,
        maxClippedPct: Number(Math.max(...st.frameMetrics.map((m) => m.clippedPct)).toFixed(6)),
        minMeanLuma: Number(Math.min(...st.frameMetrics.map((m) => m.meanLuma)).toFixed(6)),
        maxMeanLuma: Number(Math.max(...st.frameMetrics.map((m) => m.meanLuma)).toFixed(6)),
        minNearBlackPct: Number(Math.min(...st.frameMetrics.map((m) => m.nearBlackPct)).toFixed(6)),
        maxNearBlackPct: Number(Math.max(...st.frameMetrics.map((m) => m.nearBlackPct)).toFixed(6)),
      };
    });
  } finally {
    await ctx.close();
  }
}

async function buildTemporalStrip(clipFramesDir, clip, outStripPath, capabilities) {
  const sampleIndices = [0, 13, 27, 41, 55, 68, 82, 95];
  const tileW = 480;
  const tileH = 201;
  const inputs = [];
  const filters = [];

  for (let i = 0; i < sampleIndices.length; i++) {
    const idx = sampleIndices[i];
    const t = clip.startTime + idx / clip.fps;
    const frameFile = path.join(clipFramesDir, `frame_${String(idx).padStart(4, '0')}.png`);
    inputs.push('-i', frameFile);
    if (capabilities.hasDrawtext && capabilities.fontFile) {
      const txt = escapeDrawtextText(`f${String(idx).padStart(2, '0')} | t=${t.toFixed(2)}s`);
      filters.push(
        `[${i}:v]scale=${tileW}:${tileH}:flags=lanczos,` +
          `drawbox=x=0:y=${tileH - 24}:w=${tileW}:h=24:color=black@0.72:t=fill,` +
          `drawtext=fontfile='${capabilities.fontFile}':text='${txt}':fontcolor=white:fontsize=13:x=8:y=${tileH - 18}[v${i}]`
      );
    } else {
      filters.push(`[${i}:v]scale=${tileW}:${tileH}:flags=lanczos[v${i}]`);
    }
  }

  const stackInputs = sampleIndices.map((_, i) => `[v${i}]`).join('');
  const coords = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 4; c++) {
      coords.push(`${c * tileW}_${r * tileH}`);
    }
  }
  filters.push(`${stackInputs}xstack=inputs=${sampleIndices.length}:layout=${coords.join('|')}[out]`);

  await runProcess('ffmpeg', [
    '-y',
    ...inputs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[out]',
    '-frames:v',
    '1',
    outStripPath,
  ]);
}

async function captureClipWithWorkers(browser, targetUrl, clip, clipFramesDir, workers, resume, errorSink) {
  await fs.mkdir(clipFramesDir, { recursive: true });
  const pending = [];
  for (let f = 0; f < clip.frames; f++) {
    const pngPath = path.join(clipFramesDir, `frame_${String(f).padStart(4, '0')}.png`);
    let exists = false;
    if (resume) {
      try {
        const st = await fs.stat(pngPath);
        if (st.size > 2000) exists = true;
      } catch {
        exists = false;
      }
    }
    if (!exists) {
      pending.push({ f, t: clip.startTime + f / clip.fps, pngPath });
    }
  }

  const reusedCount = clip.frames - pending.length;
  console.log(
    `[wave5] ${clip.id}: ${reusedCount}/${clip.frames} cached, ${pending.length} to render with ${workers} worker(s)`
  );

  if (pending.length === 0) return;

  const numWorkers = Math.min(workers, pending.length);
  const startWall = Date.now();
  let completed = reusedCount;
  let cursor = 0;

  const workerRuns = [];
  for (let w = 0; w < numWorkers; w++) {
    workerRuns.push(
      (async () => {
        const { context, page } = await createCapturePage(
          browser,
          targetUrl,
          errorSink,
          `${clip.id}:w${w}`
        );
        try {
          while (true) {
            const idx = cursor++;
            if (idx >= pending.length) break;
            const job = pending[idx];
            await seekAndWait(page, job.t);
            await screenshotAtomic(page, job.pngPath);
            completed++;
            if (completed % 12 === 0 || completed === clip.frames) {
              const elapsed = ((Date.now() - startWall) / 1000).toFixed(1);
              console.log(
                `[wave5] ${clip.id}: ${completed}/${clip.frames} (latest f=${job.f}, t=${job.t.toFixed(2)}s) elapsed=${elapsed}s`
              );
            }
          }
        } finally {
          await context.close();
        }
      })()
    );
  }

  await Promise.all(workerRuns);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = opts.outDir;
  const clipsTmpDir = path.join(outDir, '_clip_frames');
  await fs.mkdir(outDir, { recursive: true });
  await fs.mkdir(clipsTmpDir, { recursive: true });

  const telemetryPath = path.join(outDir, 'telemetry.json');
  let telemetry = {
    wave: path.basename(outDir),
    timestamp: new Date().toISOString(),
    viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
    quality: opts.quality,
    errors: {
      consoleErrorCount: 0,
      consoleWarningCount: 0,
      pageErrorCount: 0,
      consoleErrors: [],
      consoleWarnings: [],
      pageErrors: [],
      webglMessages: [],
    },
    stills: {},
    crops: {},
    clips: {},
    summary: {},
  };

  try {
    const prev = JSON.parse(await fs.readFile(telemetryPath, 'utf8'));
    if (prev && typeof prev === 'object') {
      telemetry = {
        ...telemetry,
        stills: prev.stills || {},
        crops: prev.crops || {},
        clips: prev.clips || {},
        errors: prev.errors || telemetry.errors,
      };
    }
  } catch {
    // fresh telemetry
  }

  const runErrors = {
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    webglMessages: [],
  };

  const capabilities = await detectFfmpegCapabilities();
  const needVite = opts.only !== 'analyze';
  const port = needVite ? await getFreePort() : 0;
  let viteServer = null;
  let browser = null;

  try {
    if (needVite) {
      console.log(`[wave5] Starting Vite on 127.0.0.1:${port} | only=${opts.only} | workers=${opts.workers} | quality=${opts.quality}`);
      viteServer = await startVite(port);
    }

    browser = await chromium.launch({
      executablePath: '/usr/bin/google-chrome',
      headless: true,
      args: [
        '--headless=new',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    });

    const targetUrl = `http://127.0.0.1:${port}/?capture=1&width=${VIEWPORT_WIDTH}&height=${VIEWPORT_HEIGHT}&quality=${encodeURIComponent(opts.quality)}`;

    // Dedicated lightweight page for PNG pixel analysis
    const analysisCtx = await browser.newContext({ viewport: { width: 1280, height: 536 } });
    const analysisPage = await analysisCtx.newPage();
    await analysisPage.setContent('<!doctype html><html><body></body></html>');

    // 1. Stills + 1:1 Crops
    if (opts.only === 'all' || opts.only === 'stills') {
      const { context, page } = await createCapturePage(browser, targetUrl, runErrors, 'stills');
      try {
        for (const still of STILLS) {
          const destPath = path.join(outDir, still.fileName);
          const t0 = Date.now();
          await seekAndWait(page, still.t);
          await screenshotAtomic(page, destPath);
          const wallMs = Date.now() - t0;
          const rt = await readPageRuntimeTelemetry(page);
          const stats = await analyzeSinglePng(analysisPage, destPath);
          telemetry.stills[still.id] = {
            ...still,
            filePath: destPath,
            wallCaptureMs: wallMs,
            ...rt,
            ...stats,
          };
          console.log(
            `[wave5] Still ${still.fileName}: mean=${stats.meanLuma.toFixed(4)} p99=${stats.p99Luma.toFixed(4)} ` +
              `blk=${(stats.nearBlackPct * 100).toFixed(1)}% clip=${(stats.clippedPct * 100).toFixed(2)}% wall=${wallMs}ms`
          );
        }
      } finally {
        await context.close();
      }

      for (const crop of CROPS) {
        const srcPath = path.join(outDir, crop.sourceFile);
        const dstPath = path.join(outDir, crop.outFile);
        await runProcess('ffmpeg', [
          '-y',
          '-i',
          srcPath,
          '-vf',
          `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`,
          '-frames:v',
          '1',
          dstPath,
        ]);
        const stats = await analyzeSinglePng(analysisPage, dstPath);
        telemetry.crops[crop.id] = {
          ...crop,
          filePath: dstPath,
          ...stats,
        };
        console.log(
          `[wave5] Crop ${crop.outFile} (${crop.w}x${crop.h}@${crop.x},${crop.y}): ` +
            `mean=${stats.meanLuma.toFixed(4)} p99=${stats.p99Luma.toFixed(4)} clip=${(stats.clippedPct * 100).toFixed(2)}%`
        );
      }
    }

    // 2. Motion clips
    const selectedClips = CLIPS.filter(
      (c) => opts.only === 'all' || opts.only === c.key || opts.only === 'analyze'
    );
    for (const clip of selectedClips) {
      const clipDir = path.join(clipsTmpDir, clip.id);
      const mp4Path = path.join(outDir, `${clip.id}.mp4`);
      const stripPath = path.join(outDir, `${clip.id}_strip.png`);
      const tClipStart = Date.now();

      if (opts.only !== 'analyze') {
        await captureClipWithWorkers(
          browser,
          targetUrl,
          clip,
          clipDir,
          opts.workers,
          opts.resume,
          runErrors
        );
      }

      console.log(`[wave5] Encoding ${clip.id}.mp4 via ffmpeg...`);
      await runProcess('ffmpeg', [
        '-y',
        '-framerate',
        String(clip.fps),
        '-i',
        path.join(clipDir, 'frame_%04d.png'),
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-crf',
        '18',
        '-movflags',
        '+faststart',
        mp4Path,
      ]);

      console.log(`[wave5] Building temporal strip ${clip.id}_strip.png...`);
      await buildTemporalStrip(clipDir, clip, stripPath, capabilities);

      console.log(`[wave5] Running full-res temporal boiling analysis for ${clip.id}...`);
      const temporal = await analyzeClipSequence(browser, clip, clipDir);
      const wallSec = Number(((Date.now() - tClipStart) / 1000).toFixed(1));

      telemetry.clips[clip.id] = {
        label: clip.label,
        startTime: clip.startTime,
        endTime: clip.endTime,
        fps: clip.fps,
        frames: clip.frames,
        mp4Path,
        stripPath,
        wallSec,
        ...temporal,
      };
      console.log(
        `[wave5] ${clip.id} DONE (${wallSec}s): meanFrameDelta=${temporal.meanFrameDelta} ` +
          `maxFrameDelta=${temporal.maxFrameDelta} meanHFDelta=${temporal.meanHighFreqDelta} ` +
          `meanAccel=${temporal.meanTemporalAccel} maxBoilingPct=${(temporal.maxBoilingPixelPct * 100).toFixed(3)}% ` +
          `flickerSpikes=${temporal.flickerSpikes} black=${temporal.allBlackFrames} overexp=${temporal.overexposedFrames}`
      );
    }

    await analysisCtx.close();
  } finally {
    if (browser) await browser.close();
    if (viteServer) await viteServer.stop();
  }

  // Merge errors cleanly (replace on fresh stills run, append on clip runs)
  if (opts.only === 'stills' || opts.only === 'all') {
    telemetry.errors = {
      consoleErrorCount: runErrors.consoleErrors.length,
      consoleWarningCount: runErrors.consoleWarnings.length,
      pageErrorCount: runErrors.pageErrors.length,
      consoleErrors: runErrors.consoleErrors,
      consoleWarnings: runErrors.consoleWarnings,
      pageErrors: runErrors.pageErrors,
      webglMessages: runErrors.webglMessages,
    };
  } else {
    telemetry.errors.consoleErrors.push(...runErrors.consoleErrors);
    telemetry.errors.consoleWarnings.push(...runErrors.consoleWarnings);
    telemetry.errors.pageErrors.push(...runErrors.pageErrors);
    telemetry.errors.webglMessages.push(...runErrors.webglMessages);
    telemetry.errors.consoleErrorCount = telemetry.errors.consoleErrors.length;
    telemetry.errors.consoleWarningCount = telemetry.errors.consoleWarnings.length;
    telemetry.errors.pageErrorCount = telemetry.errors.pageErrors.length;
  }

  const allStillRecords = Object.values(telemetry.stills);
  const allClipRecords = Object.values(telemetry.clips);
  const allBlackFrames =
    allStillRecords.filter((s) => s.isAllBlack).length +
    allClipRecords.reduce((acc, c) => acc + (c.allBlackFrames || 0), 0);
  const overexposedFrames =
    allStillRecords.filter((s) => s.isOverexposed).length +
    allClipRecords.reduce((acc, c) => acc + (c.overexposedFrames || 0), 0);

  telemetry.timestamp = new Date().toISOString();
  telemetry.summary = {
    stillsCaptured: allStillRecords.length,
    cropsCaptured: Object.keys(telemetry.crops).length,
    clipsCaptured: allClipRecords.length,
    consoleErrorCount: telemetry.errors.consoleErrorCount,
    pageErrorCount: telemetry.errors.pageErrorCount,
    webglErrorCount: telemetry.errors.webglMessages.filter((m) => m.type === 'error').length,
    allBlackFrames,
    overexposedFrames,
    technicalPass:
      telemetry.errors.consoleErrorCount === 0 &&
      telemetry.errors.pageErrorCount === 0 &&
      allBlackFrames === 0 &&
      overexposedFrames === 0,
  };

  await fs.writeFile(telemetryPath, JSON.stringify(telemetry, null, 2));
  console.log(`[wave5] Telemetry written to ${telemetryPath}`);
  console.log(`[wave5] Summary:`, JSON.stringify(telemetry.summary));

  if (!telemetry.summary.technicalPass) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[wave5] FATAL:', err);
  process.exit(1);
});
