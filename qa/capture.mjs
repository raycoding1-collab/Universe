import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 536;
const FPS = 24;
const CLIP_FRAMES = 96; // 4.0 seconds @ 24 fps

export const KEYFRAMES = [
  { index: 0, act: 1, actLabel: 'Act I', t: 4.0, slug: 'act1_establishing', title: 'Act I — Establishing' },
  { index: 1, act: 1, actLabel: 'Act I', t: 11.5, slug: 'act1_supercluster_hub', title: 'Act I — Supercluster Hub' },
  { index: 2, act: 2, actLabel: 'Act II', t: 18.0, slug: 'act2_spiral_cathedral', title: 'Act II — Spiral Cathedral' },
  { index: 3, act: 2, actLabel: 'Act II', t: 26.0, slug: 'act2_dust_lane_approach', title: 'Act II — Dust Lane Approach' },
  { index: 4, act: 3, actLabel: 'Act III', t: 34.0, slug: 'act3_pillars_of_creation', title: 'Act III — Pillars of Creation' },
  { index: 5, act: 3, actLabel: 'Act III', t: 42.5, slug: 'act3_newborn_star_godrays', title: 'Act III — Newborn Star God-Rays' },
  { index: 6, act: 4, actLabel: 'Act IV', t: 51.0, slug: 'act4_relativistic_abyss', title: 'Act IV — Relativistic Abyss' },
  { index: 7, act: 4, actLabel: 'Act IV', t: 58.0, slug: 'act4_doppler_limb_sweep', title: 'Act IV — Doppler Limb Sweep' },
  { index: 8, act: 5, actLabel: 'Act V', t: 68.0, slug: 'act5_protoplanetary_rings', title: 'Act V — Protoplanetary Rings' },
  { index: 9, act: 5, actLabel: 'Act V', t: 73.5, slug: 'act5_gas_giant_eclipse', title: 'Act V — Gas Giant Eclipse' },
  { index: 10, act: 6, actLabel: 'Act VI', t: 80.5, slug: 'act6_eclipse_ignition', title: 'Act VI — Eclipse Ignition' },
  { index: 11, act: 6, actLabel: 'Act VI', t: 85.5, slug: 'act6_pale_blue_crescent', title: 'Act VI — Pale Blue Crescent' },
];

export const MOTION_CLIPS = [
  {
    id: 'clip_act2_to_act3',
    label: 'Act II -> III Dust Lane Occluder',
    startTime: 28.0,
    endTime: 32.0,
    frames: CLIP_FRAMES,
    fps: FPS,
  },
  {
    id: 'clip_act4_blackhole',
    label: 'Act IV Black Hole Orbital Pass',
    startTime: 53.0,
    endTime: 57.0,
    frames: CLIP_FRAMES,
    fps: FPS,
  },
];

function parseArgs(argv) {
  const opts = {
    pass: 1,
    skipClips: false,
    resume: false,
    quality: 'QA_FAST',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--pass' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(parsed) && parsed > 0) opts.pass = parsed;
    } else if (arg.startsWith('--pass=')) {
      const parsed = Number.parseInt(arg.split('=')[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) opts.pass = parsed;
    } else if (arg === '--skip-clips') {
      opts.skipClips = true;
    } else if (arg === '--resume') {
      opts.resume = true;
    } else if (arg === '--quality' && argv[i + 1]) {
      opts.quality = argv[++i];
    } else if (arg.startsWith('--quality=')) {
      opts.quality = arg.split('=')[1];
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
      const port = typeof addr === 'object' && addr ? addr.port : 5179;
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
      // keep polling until ready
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
    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', (err) => {
      if (allowFailure) resolve({ code: -1, stdout, stderr, error: String(err) });
      else reject(err);
    });
    proc.on('close', (code) => {
      if (code === 0 || allowFailure) {
        resolve({ code, stdout, stderr });
      } else {
        reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}\n${stderr}`));
      }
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
      await new Promise((r) => setTimeout(r, 400));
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

async function analyzeFrameInPage(page) {
  return page.evaluate(() => {
    const api = window.__UNIVERSE__;
    const canvas =
      document.querySelector('canvas#universe-canvas') ||
      document.querySelector('canvas');
    if (!canvas) {
      throw new Error('No <canvas> element found in DOM');
    }

    const width = canvas.width || canvas.clientWidth;
    const height = canvas.height || canvas.clientHeight;
    let pixels = null;
    let flipY = false;

    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (gl) {
      const buf = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      // Verify readPixels wasn't cleared if preserveDrawingBuffer is false
      let nonZero = 0;
      for (let i = 0; i < buf.length; i += 400) {
        if (buf[i] > 0 || buf[i + 1] > 0 || buf[i + 2] > 0) {
          nonZero++;
          break;
        }
      }
      if (nonZero > 0) {
        pixels = buf;
        flipY = true;
      }
    }

    if (!pixels) {
      const off = document.createElement('canvas');
      off.width = width;
      off.height = height;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(canvas, 0, 0, width, height);
      pixels = ctx.getImageData(0, 0, width, height).data;
      flipY = false;
    }

    const totalPixels = width * height;
    const srgbHist = new Uint32Array(1024);
    const linHist = new Uint32Array(1024);
    const srgbToLinearLUT = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const c = i / 255;
      srgbToLinearLUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    let sumLin = 0;
    let sumSrgb = 0;
    let maxLin = 0;
    let maxSrgb = 0;
    let nearBlackCount = 0;
    let clippedCount = 0;

    // Downsampled 64x27 grid signature for temporal diffing
    const gridW = 64;
    const gridH = 27;
    const gridSums = new Float32Array(gridW * gridH);
    const gridCounts = new Uint32Array(gridW * gridH);

    for (let y = 0; y < height; y++) {
      const srcY = flipY ? height - 1 - y : y;
      const gy = Math.min(gridH - 1, Math.floor((y * gridH) / height));
      const rowOffset = srcY * width * 4;
      for (let x = 0; x < width; x++) {
        const idx = rowOffset + x * 4;
        const r8 = pixels[idx];
        const g8 = pixels[idx + 1];
        const b8 = pixels[idx + 2];

        const rS = r8 / 255;
        const gS = g8 / 255;
        const bS = b8 / 255;
        const srgbLuma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;

        const rL = srgbToLinearLUT[r8];
        const gL = srgbToLinearLUT[g8];
        const bL = srgbToLinearLUT[b8];
        const linLuma = 0.2126 * rL + 0.7152 * gL + 0.0722 * bL;

        sumLin += linLuma;
        sumSrgb += srgbLuma;
        if (linLuma > maxLin) maxLin = linLuma;
        if (srgbLuma > maxSrgb) maxSrgb = srgbLuma;
        if (linLuma < 0.005) nearBlackCount++;
        if (srgbLuma > 0.99) clippedCount++;

        const sBin = Math.min(1023, Math.floor(srgbLuma * 1023));
        const lBin = Math.min(1023, Math.floor(linLuma * 1023));
        srgbHist[sBin]++;
        linHist[lBin]++;

        const gx = Math.min(gridW - 1, Math.floor((x * gridW) / width));
        const gIdx = gy * gridW + gx;
        gridSums[gIdx] += srgbLuma;
        gridCounts[gIdx]++;
      }
    }

    function percentile(hist, pct) {
      const target = Math.floor(totalPixels * pct);
      let acc = 0;
      for (let i = 0; i < hist.length; i++) {
        acc += hist[i];
        if (acc >= target) return i / 1023;
      }
      return 1.0;
    }

    const p05Luma = percentile(linHist, 0.05);
    const p50Luma = percentile(linHist, 0.50);
    const p95Luma = percentile(linHist, 0.95);
    const p99Luma = percentile(linHist, 0.99);

    const p05Srgb = percentile(srgbHist, 0.05);
    const p50Srgb = percentile(srgbHist, 0.50);
    const p95Srgb = percentile(srgbHist, 0.95);
    const p99Srgb = percentile(srgbHist, 0.99);

    const gridSignature = new Array(gridW * gridH);
    for (let i = 0; i < gridSignature.length; i++) {
      gridSignature[i] = gridCounts[i] > 0 ? Number((gridSums[i] / gridCounts[i]).toFixed(5)) : 0;
    }

    const rawStats =
      (typeof api?.getTelemetry === 'function' ? api.getTelemetry() : null) ||
      (typeof api?.getStats === 'function' ? api.getStats() : null) ||
      api?.stats ||
      {};

    const renderMs =
      rawStats.renderMs ??
      rawStats.frameTimeMs ??
      rawStats.lastRenderMs ??
      null;
    const drawCalls =
      rawStats.drawCalls ??
      rawStats.calls ??
      rawStats.renderCalls ??
      null;
    const triangles =
      rawStats.triangles ??
      rawStats.tris ??
      null;
    const exposure =
      rawStats.exposure ??
      rawStats.toneMappingExposure ??
      null;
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
      width,
      height,
      meanLuma: Number((sumLin / totalPixels).toFixed(6)),
      medianLuma: Number(p50Luma.toFixed(6)),
      p05Luma: Number(p05Luma.toFixed(6)),
      p50Luma: Number(p50Luma.toFixed(6)),
      p95Luma: Number(p95Luma.toFixed(6)),
      p99Luma: Number(p99Luma.toFixed(6)),
      maxLuma: Number(maxLin.toFixed(6)),
      srgbStats: {
        mean: Number((sumSrgb / totalPixels).toFixed(6)),
        p05: Number(p05Srgb.toFixed(6)),
        p50: Number(p50Srgb.toFixed(6)),
        p95: Number(p95Srgb.toFixed(6)),
        p99: Number(p99Srgb.toFixed(6)),
        max: Number(maxSrgb.toFixed(6)),
      },
      nearBlackPct: Number((nearBlackCount / totalPixels).toFixed(6)),
      clippedPct: Number((clippedCount / totalPixels).toFixed(6)),
      isAllBlack: p99Luma < 0.01 && p99Srgb < 0.015,
      isOverexposed: clippedCount / totalPixels > 0.15,
      renderMs: renderMs !== null ? Number(Number(renderMs).toFixed(3)) : null,
      drawCalls,
      triangles,
      exposure: exposure !== null ? Number(Number(exposure).toFixed(4)) : null,
      activeAct: rawStats.actId ?? rawStats.act ?? rawStats.actIndex ?? null,
      cameraPos: camPos,
      gridSignature,
    };
  });
}

async function analyzePngFileInPage(page, pngPath) {
  const b64 = (await fs.readFile(pngPath)).toString('base64');
  return page.evaluate(async (dataUrl) => {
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
    const pixels = ctx.getImageData(0, 0, width, height).data;

    const totalPixels = width * height;
    const srgbHist = new Uint32Array(1024);
    const linHist = new Uint32Array(1024);
    const srgbToLinearLUT = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const c = i / 255;
      srgbToLinearLUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    let sumLin = 0;
    let sumSrgb = 0;
    let maxLin = 0;
    let maxSrgb = 0;
    let nearBlackCount = 0;
    let clippedCount = 0;

    const gridW = 64;
    const gridH = 27;
    const gridSums = new Float32Array(gridW * gridH);
    const gridCounts = new Uint32Array(gridW * gridH);

    for (let y = 0; y < height; y++) {
      const gy = Math.min(gridH - 1, Math.floor((y * gridH) / height));
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x++) {
        const idx = rowOffset + x * 4;
        const r8 = pixels[idx];
        const g8 = pixels[idx + 1];
        const b8 = pixels[idx + 2];
        const srgbLuma = 0.2126 * (r8 / 255) + 0.7152 * (g8 / 255) + 0.0722 * (b8 / 255);
        const linLuma = 0.2126 * srgbToLinearLUT[r8] + 0.7152 * srgbToLinearLUT[g8] + 0.0722 * srgbToLinearLUT[b8];
        sumLin += linLuma;
        sumSrgb += srgbLuma;
        if (linLuma > maxLin) maxLin = linLuma;
        if (srgbLuma > maxSrgb) maxSrgb = srgbLuma;
        if (linLuma < 0.005) nearBlackCount++;
        if (srgbLuma > 0.99) clippedCount++;
        srgbHist[Math.min(1023, Math.floor(srgbLuma * 1023))]++;
        linHist[Math.min(1023, Math.floor(linLuma * 1023))]++;
        const gx = Math.min(gridW - 1, Math.floor((x * gridW) / width));
        const gIdx = gy * gridW + gx;
        gridSums[gIdx] += srgbLuma;
        gridCounts[gIdx]++;
      }
    }

    function percentile(hist, pct) {
      const target = Math.floor(totalPixels * pct);
      let acc = 0;
      for (let i = 0; i < hist.length; i++) {
        acc += hist[i];
        if (acc >= target) return i / 1023;
      }
      return 1.0;
    }

    const p99Luma = percentile(linHist, 0.99);
    const p99Srgb = percentile(srgbHist, 0.99);
    const gridSignature = new Array(gridW * gridH);
    for (let i = 0; i < gridSignature.length; i++) {
      gridSignature[i] = gridCounts[i] > 0 ? Number((gridSums[i] / gridCounts[i]).toFixed(5)) : 0;
    }

    return {
      width,
      height,
      meanLuma: Number((sumLin / totalPixels).toFixed(6)),
      p99Luma: Number(p99Luma.toFixed(6)),
      nearBlackPct: Number((nearBlackCount / totalPixels).toFixed(6)),
      clippedPct: Number((clippedCount / totalPixels).toFixed(6)),
      isAllBlack: p99Luma < 0.01 && p99Srgb < 0.015,
      isOverexposed: clippedCount / totalPixels > 0.15,
      gridSignature,
    };
  }, `data:image/png;base64,${b64}`);
}

async function seekAndWait(page, t) {
  return page.evaluate(async (targetT) => {
    const api = window.__UNIVERSE__;
    if (!api || typeof api.seek !== 'function') {
      throw new Error('window.__UNIVERSE__.seek is missing');
    }
    const seekResult = await api.seek(targetT);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return seekResult || null;
  }, t);
}

async function buildContactSheetWithFfmpeg(framesMeta, outPath, capabilities) {
  const cols = 3;
  const rows = 4;
  const tileW = 640;
  const tileH = 268;
  const inputs = [];
  const filterParts = [];

  for (let i = 0; i < framesMeta.length; i++) {
    const f = framesMeta[i];
    inputs.push('-i', f.filePath);
    const labelText = escapeDrawtextText(
      `${f.actLabel} | t=${f.t.toFixed(1)}s | ${f.title.replace(/^Act\s+[IVX]+\s+—\s+/, '')}`
    );
    const statText = escapeDrawtextText(
      `mean=${f.meanLuma.toFixed(3)} p99=${f.p99Luma.toFixed(3)} blk=${(f.nearBlackPct * 100).toFixed(0)}% clip=${(f.clippedPct * 100).toFixed(2)}%`
    );

    if (capabilities.hasDrawtext && capabilities.fontFile) {
      filterParts.push(
        `[${i}:v]scale=${tileW}:${tileH}:flags=lanczos,` +
          `drawbox=x=0:y=${tileH - 42}:w=${tileW}:h=42:color=black@0.72:t=fill,` +
          `drawtext=fontfile='${capabilities.fontFile}':text='${labelText}':fontcolor=white:fontsize=15:x=10:y=${tileH - 36},` +
          `drawtext=fontfile='${capabilities.fontFile}':text='${statText}':fontcolor=#B8C7E0:fontsize=12:x=10:y=${tileH - 18}[v${i}]`
      );
    } else {
      filterParts.push(`[${i}:v]scale=${tileW}:${tileH}:flags=lanczos[v${i}]`);
    }
  }

  const stackInputs = framesMeta.map((_, i) => `[v${i}]`).join('');
  const layoutParts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      layoutParts.push(`${c * tileW}_${r * tileH}`);
    }
  }
  filterParts.push(`${stackInputs}xstack=inputs=${framesMeta.length}:layout=${layoutParts.join('|')}[out]`);

  await runProcess('ffmpeg', [
    '-y',
    ...inputs,
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[out]',
    '-frames:v',
    '1',
    outPath,
  ]);
}

async function buildContactSheetFallbackHtml(browser, framesMeta, outPath) {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1072 },
    deviceScaleFactor: 1,
  });
  try {
    const cardsHtml = await Promise.all(
      framesMeta.map(async (f) => {
        const b64 = (await fs.readFile(f.filePath)).toString('base64');
        const shortLabel = f.title.replace(/^Act\s+[IVX]+\s+—\s+/, '');
        return `
          <div class="tile">
            <img src="data:image/png;base64,${b64}" />
            <div class="cap">
              <div class="t1">${f.actLabel} | t=${f.t.toFixed(1)}s | ${shortLabel}</div>
              <div class="t2">mean=${f.meanLuma.toFixed(3)} p99=${f.p99Luma.toFixed(3)} blk=${(f.nearBlackPct * 100).toFixed(0)}% clip=${(f.clippedPct * 100).toFixed(2)}%</div>
            </div>
          </div>`;
      })
    );
    await page.setContent(`
      <!doctype html>
      <html>
      <head>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body {
            width: 1920px; height: 1072px; background: #05070b; color: #f4f7fb;
            font-family: 'Liberation Sans', 'DejaVu Sans', sans-serif;
            display: grid; grid-template-columns: repeat(3, 640px); grid-template-rows: repeat(4, 268px);
          }
          .tile { position: relative; width: 640px; height: 268px; overflow: hidden; border: 1px solid #1b2434; }
          .tile img { width: 640px; height: 268px; display: block; object-fit: cover; }
          .cap {
            position: absolute; left: 0; right: 0; bottom: 0; height: 42px;
            background: rgba(4, 6, 12, 0.78); padding: 4px 10px;
            border-top: 1px solid rgba(150, 180, 220, 0.22);
          }
          .t1 { font-size: 14px; font-weight: 700; color: #ffffff; line-height: 17px; }
          .t2 { font-size: 11px; color: #b8c7e0; line-height: 15px; font-family: monospace; }
        </style>
      </head>
      <body>${cardsHtml.join('')}</body>
      </html>
    `);
    await page.screenshot({ path: outPath });
  } finally {
    await page.close();
  }
}

function computeTemporalMetrics(frameStats) {
  const deltas = [];
  let maxDelta = 0;
  let maxMeanLumaJump = 0;
  let flickerSpikes = 0;
  for (let i = 1; i < frameStats.length; i++) {
    const prev = frameStats[i - 1];
    const curr = frameStats[i];
    let diffSum = 0;
    const len = Math.min(prev.gridSignature.length, curr.gridSignature.length);
    for (let k = 0; k < len; k++) {
      diffSum += Math.abs(curr.gridSignature[k] - prev.gridSignature[k]);
    }
    const meanAbsGridDelta = len > 0 ? diffSum / len : 0;
    const meanLumaJump = Math.abs(curr.meanLuma - prev.meanLuma);
    deltas.push(meanAbsGridDelta);
    if (meanAbsGridDelta > maxDelta) maxDelta = meanAbsGridDelta;
    if (meanLumaJump > maxMeanLumaJump) maxMeanLumaJump = meanLumaJump;

    if (i >= 2) {
      const prevPrev = frameStats[i - 2];
      const d1 = prev.meanLuma - prevPrev.meanLuma;
      const d2 = curr.meanLuma - prev.meanLuma;
      // Sign flip with noticeable jump suggests oscillatory flicker
      if (d1 * d2 < 0 && Math.abs(d1) > 0.004 && Math.abs(d2) > 0.004) {
        flickerSpikes++;
      }
    }
  }
  const avgDelta = deltas.length > 0 ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
  return {
    frameCount: frameStats.length,
    avgGridDelta: Number(avgDelta.toFixed(6)),
    maxGridDelta: Number(maxDelta.toFixed(6)),
    maxMeanLumaJump: Number(maxMeanLumaJump.toFixed(6)),
    flickerSpikes,
    allBlackFrames: frameStats.filter((f) => f.isAllBlack).length,
    overexposedFrames: frameStats.filter((f) => f.isOverexposed).length,
    maxClippedPct: Number(Math.max(...frameStats.map((f) => f.clippedPct)).toFixed(6)),
    minMeanLuma: Number(Math.min(...frameStats.map((f) => f.meanLuma)).toFixed(6)),
    maxMeanLuma: Number(Math.max(...frameStats.map((f) => f.meanLuma)).toFixed(6)),
  };
}

async function buildTemporalStrip(clipFramesDir, outStripPath, labelPrefix, capabilities) {
  // Sample 8 evenly spaced frames out of 96: indices 0, 13, 27, 41, 55, 68, 82, 95
  const sampleIndices = [0, 13, 27, 41, 55, 68, 82, 95];
  const tileW = 320;
  const tileH = 134;
  const inputs = [];
  const filters = [];

  for (let i = 0; i < sampleIndices.length; i++) {
    const idx = sampleIndices[i];
    const frameFile = path.join(clipFramesDir, `frame_${String(idx).padStart(4, '0')}.png`);
    inputs.push('-i', frameFile);
    if (capabilities.hasDrawtext && capabilities.fontFile) {
      const txt = escapeDrawtextText(`${labelPrefix} f${idx}`);
      filters.push(
        `[${i}:v]scale=${tileW}:${tileH}:flags=lanczos,` +
          `drawbox=x=0:y=${tileH - 22}:w=${tileW}:h=22:color=black@0.7:t=fill,` +
          `drawtext=fontfile='${capabilities.fontFile}':text='${txt}':fontcolor=white:fontsize=12:x=6:y=${tileH - 17}[v${i}]`
      );
    } else {
      filters.push(`[${i}:v]scale=${tileW}:${tileH}:flags=lanczos[v${i}]`);
    }
  }

  // 4x2 grid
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

async function runAudioAudit() {
  const audioSrcPath = path.join(ROOT_DIR, 'src', 'audio.js');
  try {
    await fs.access(audioSrcPath);
  } catch {
    return {
      available: false,
      error: 'src/audio.js not found',
    };
  }

  try {
    const mod = await import(pathToFileURL(audioSrcPath).href);
    if (typeof mod.synthesizeSoundtrackPCM !== 'function') {
      return {
        available: false,
        error: 'synthesizeSoundtrackPCM export missing in src/audio.js',
      };
    }

    const pcmResult = await mod.synthesizeSoundtrackPCM(48000, 90.0);
    let metrics = null;
    if (typeof mod.analyzeAudioMetrics === 'function') {
      metrics = mod.analyzeAudioMetrics(pcmResult.left, pcmResult.right, pcmResult.sampleRate || 48000);
    } else {
      // Independent fallback PCM analysis
      const left = pcmResult.left || pcmResult.channels?.[0] || pcmResult;
      const right = pcmResult.right || pcmResult.channels?.[1] || left;
      const sr = pcmResult.sampleRate || 48000;
      let peak = 0;
      let clippingSamples = 0;
      for (let i = 0; i < left.length; i++) {
        const aL = Math.abs(left[i]);
        const aR = Math.abs(right[i]);
        if (aL > peak) peak = aL;
        if (aR > peak) peak = aR;
        if (aL >= 0.9999 || aR >= 0.9999) clippingSamples++;
      }
      const peakDbfs = peak > 0 ? 20 * Math.log10(peak) : -120;
      const dipStart = Math.floor(74.5 * sr);
      const dipEnd = Math.min(left.length, Math.floor(77.0 * sr));
      let dipSumSq = 0;
      let dipCount = 0;
      for (let i = dipStart; i < dipEnd; i++) {
        dipSumSq += 0.5 * (left[i] * left[i] + right[i] * right[i]);
        dipCount++;
      }
      const dipRms = dipCount > 0 ? Math.sqrt(dipSumSq / dipCount) : 0;
      const silenceDipDbfs = dipRms > 0 ? 20 * Math.log10(dipRms) : -120;

      const actRanges = [
        [0, 15],
        [15, 31],
        [31, 47],
        [47, 63],
        [63, 77],
        [77, 90],
      ];
      const actRmsDbfs = {};
      for (let idx = 0; idx < actRanges.length; idx++) {
        const [t0, t1] = actRanges[idx];
        const s0 = Math.floor(t0 * sr);
        const s1 = Math.min(left.length, Math.floor(t1 * sr));
        let sumSq = 0;
        let cnt = 0;
        for (let i = s0; i < s1; i++) {
          sumSq += 0.5 * (left[i] * left[i] + right[i] * right[i]);
          cnt++;
        }
        const rms = cnt > 0 ? Math.sqrt(sumSq / cnt) : 0;
        actRmsDbfs[`act${idx + 1}`] = Number((rms > 0 ? 20 * Math.log10(rms) : -120).toFixed(2));
      }

      metrics = {
        peakDbfs: Number(peakDbfs.toFixed(3)),
        clippingSamples,
        silenceDipDbfs: Number(silenceDipDbfs.toFixed(3)),
        actRmsDbfs,
      };
    }

    const peakDbfs = metrics.peakDbfs ?? metrics.maxPeakDbfs ?? null;
    const clippingSamples = metrics.clippingSamples ?? metrics.clippedSamples ?? 0;
    const silenceDipDbfs = metrics.silenceDipDbfs ?? metrics.dipDbfs ?? null;
    const actRmsDbfs = metrics.actRmsDbfs ?? metrics.perActRmsDbfs ?? null;

    return {
      available: true,
      peakDbfs,
      clippingSamples,
      silenceDipDbfs,
      actRmsDbfs,
      rawMetrics: metrics,
      passPeakFloor: peakDbfs !== null ? peakDbfs <= -1.0 : false,
      passNoClipping: clippingSamples === 0,
      passSilenceDip: silenceDipDbfs !== null ? silenceDipDbfs <= -24.0 : false,
    };
  } catch (err) {
    return {
      available: false,
      error: String(err?.stack || err),
    };
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const passDir = path.join(__dirname, 'output', `pass${opts.pass}`);
  const framesDir = path.join(passDir, 'frames');
  const clipsTmpDir = path.join(passDir, '_clip_frames');

  await fs.mkdir(framesDir, { recursive: true });
  await fs.mkdir(clipsTmpDir, { recursive: true });

  const capabilities = await detectFfmpegCapabilities();
  const port = await getFreePort();
  console.log(`[qa:capture] Pass ${opts.pass} | Starting Vite on 127.0.0.1:${port} | quality=${opts.quality} | skipClips=${opts.skipClips}`);

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const webglMessages = [];

  let viteServer = null;
  let browser = null;
  let fatalError = null;

  const telemetry = {
    pass: opts.pass,
    timestamp: new Date().toISOString(),
    viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
    quality: opts.quality,
    skipClips: opts.skipClips,
    capabilities,
    errors: {
      consoleErrorCount: 0,
      consoleWarningCount: 0,
      pageErrorCount: 0,
      consoleErrors,
      consoleWarnings,
      pageErrors,
      webglMessages,
    },
    keyframes: [],
    clips: {},
    audio: null,
  };

  try {
    viteServer = await startVite(port);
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
        webglMessages.push({ type, text });
      }
      if (type === 'error') {
        consoleErrors.push(text);
      } else if (type === 'warning') {
        consoleWarnings.push(text);
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err?.stack || err));
    });

    const targetUrl = `http://127.0.0.1:${port}/?capture=1&width=${VIEWPORT_WIDTH}&height=${VIEWPORT_HEIGHT}&quality=${encodeURIComponent(opts.quality)}`;
    console.log(`[qa:capture] Navigating to ${targetUrl}`);
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__UNIVERSE__ && window.__UNIVERSE__.ready), null, {
      timeout: 60000,
    });

    const telemetryPathExisting = path.join(passDir, 'telemetry.json');
    if (opts.resume) {
      try {
        const prev = JSON.parse(await fs.readFile(telemetryPathExisting, 'utf8'));
        if (Array.isArray(prev.keyframes) && prev.keyframes.length === 12) {
          telemetry.keyframes = prev.keyframes;
        }
        if (prev.clips && typeof prev.clips === 'object') {
          telemetry.clips = { ...prev.clips };
        }
        console.log(
          `[qa:capture] Resuming Pass ${opts.pass}: loaded ${telemetry.keyframes.length} keyframes and ${Object.keys(telemetry.clips).length} completed clip(s)`
        );
      } catch {
        // start fresh if no prior telemetry
      }
    }

    const frameResultsForSheet = [];
    const contactSheetPath = path.join(passDir, 'contact_sheet.png');
    let hasContactSheet = false;
    try {
      await fs.access(contactSheetPath);
      hasContactSheet = true;
    } catch {
      hasContactSheet = false;
    }

    if (opts.resume && telemetry.keyframes.length === 12 && hasContactSheet) {
      console.log(`[qa:capture] Resume: skipping 12 keyframes & contact sheet (already captured)`);
    } else {
      telemetry.keyframes = [];
      for (const kf of KEYFRAMES) {
        const tStart = Date.now();
        await seekAndWait(page, kf.t);
        const tSeekElapsed = Date.now() - tStart;

        const fileName = `frame_${String(kf.index).padStart(2, '0')}_${kf.slug}_t${kf.t.toFixed(1)}.png`;
        const filePath = path.join(framesDir, fileName);
        await page.screenshot({ path: filePath, timeout: 120000, animations: 'disabled' });

        const stats = await analyzeFrameInPage(page);
        const { gridSignature, ...cleanStats } = stats;

        const record = {
          ...kf,
          fileName,
          filePath,
          wallSeekMs: tSeekElapsed,
          ...cleanStats,
        };
        telemetry.keyframes.push(record);
        frameResultsForSheet.push(record);

        console.log(
          `[qa:capture] Frame ${kf.index + 1}/12 (${kf.title} @ t=${kf.t}s): ` +
            `mean=${record.meanLuma.toFixed(4)} p99=${record.p99Luma.toFixed(4)} ` +
            `blk=${(record.nearBlackPct * 100).toFixed(1)}% clip=${(record.clippedPct * 100).toFixed(2)}% ` +
            `renderMs=${record.renderMs ?? 'n/a'} calls=${record.drawCalls ?? 'n/a'}`
        );
      }

      try {
        await buildContactSheetWithFfmpeg(frameResultsForSheet, contactSheetPath, capabilities);
        console.log(`[qa:capture] Contact sheet generated via ffmpeg: ${contactSheetPath}`);
      } catch (err) {
        console.warn(`[qa:capture] ffmpeg contact sheet failed (${err.message}); using HTML canvas fallback`);
        await buildContactSheetFallbackHtml(browser, frameResultsForSheet, contactSheetPath);
        console.log(`[qa:capture] Contact sheet generated via HTML fallback: ${contactSheetPath}`);
      }
    }

    if (!opts.skipClips) {
      for (const clip of MOTION_CLIPS) {
        const mp4Path = path.join(passDir, `${clip.id}.mp4`);
        const stripPath = path.join(passDir, `${clip.id}_strip.png`);
        if (opts.resume && telemetry.clips[clip.id]) {
          let clipFilesExist = false;
          try {
            await fs.access(mp4Path);
            await fs.access(stripPath);
            clipFilesExist = true;
          } catch {
            clipFilesExist = false;
          }
          if (clipFilesExist) {
            console.log(`[qa:capture] Resume: skipping already completed ${clip.id}`);
            continue;
          }
        }

        const clipDir = path.join(clipsTmpDir, clip.id);
        await fs.mkdir(clipDir, { recursive: true });
        const clipFrameStats = [];

        console.log(`[qa:capture] Capturing ${clip.id} (${clip.startTime}s -> ${clip.endTime}s, ${clip.frames} frames @ ${clip.fps}fps)`);
        const clipWallStart = Date.now();
        for (let f = 0; f < clip.frames; f++) {
          const t = clip.startTime + f / clip.fps;
          const pngPath = path.join(clipDir, `frame_${String(f).padStart(4, '0')}.png`);
          let reused = false;
          if (opts.resume) {
            try {
              const stFile = await fs.stat(pngPath);
              if (stFile.size > 1000) {
                const st = await analyzePngFileInPage(page, pngPath);
                clipFrameStats.push({ frame: f, t: Number(t.toFixed(4)), ...st });
                reused = true;
              }
            } catch {
              reused = false;
            }
          }
          if (!reused) {
            await seekAndWait(page, t);
            await page.screenshot({ path: pngPath, timeout: 120000, animations: 'disabled' });
            const st = await analyzeFrameInPage(page);
            clipFrameStats.push({ frame: f, t: Number(t.toFixed(4)), ...st });
          }
          if ((f + 1) % 16 === 0 || f === clip.frames - 1) {
            const elapsedSec = ((Date.now() - clipWallStart) / 1000).toFixed(1);
            console.log(`[qa:capture] ${clip.id}: frame ${f + 1}/${clip.frames} (t=${t.toFixed(2)}s) elapsed=${elapsedSec}s`);
          }
        }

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

        await buildTemporalStrip(clipDir, stripPath, clip.id.replace('clip_', ''), capabilities);

        const temporalSummary = computeTemporalMetrics(clipFrameStats);
        telemetry.clips[clip.id] = {
          label: clip.label,
          startTime: clip.startTime,
          endTime: clip.endTime,
          frames: clip.frames,
          fps: clip.fps,
          mp4Path,
          stripPath,
          temporalSummary,
        };
        console.log(
          `[qa:capture] Clip ${clip.id} complete: avgGridDelta=${temporalSummary.avgGridDelta} ` +
            `maxGridDelta=${temporalSummary.maxGridDelta} flickerSpikes=${temporalSummary.flickerSpikes}`
        );
      }
    }

    // Clean temporary raw clip frame PNGs after encoding mp4 + strip so output stays compact
    await fs.rm(clipsTmpDir, { recursive: true, force: true });

    telemetry.audio = await runAudioAudit();
    console.log('[qa:capture] Audio audit:', JSON.stringify(telemetry.audio));
  } catch (err) {
    fatalError = err;
    console.error('[qa:capture] Fatal error:', err);
  } finally {
    telemetry.errors.consoleErrorCount = consoleErrors.length;
    telemetry.errors.consoleWarningCount = consoleWarnings.length;
    telemetry.errors.pageErrorCount = pageErrors.length;

    const telemetryPath = path.join(passDir, 'telemetry.json');
    await fs.writeFile(telemetryPath, JSON.stringify(telemetry, null, 2), 'utf8');
    console.log(`[qa:capture] Telemetry written to ${telemetryPath}`);

    if (browser) {
      await browser.close().catch(() => {});
    }
    if (viteServer) {
      await viteServer.stop().catch(() => {});
    }
  }

  if (fatalError) {
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main();
}
