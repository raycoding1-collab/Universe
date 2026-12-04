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
const TRANSITION_FPS = 24;
const TRANSITION_FRAMES = 120; // 5.0s @ 24fps

const PREVIEW_90S_WIDTH = 480;
const PREVIEW_90S_HEIGHT = 200;
const PREVIEW_90S_FPS = 4;
const PREVIEW_90S_DURATION = 90.0;
const PREVIEW_90S_FRAMES = Math.round(PREVIEW_90S_DURATION * PREVIEW_90S_FPS); // 360 frames

const DEFAULT_AUDIO_REL = 'dist/soundtrack_48k_24bit.wav';

// Hard QA thresholds
const HARD_CUT_DELTA_THRESHOLD = 0.14;
const SOLID_BLACK_P99_THRESHOLD = 0.015;
const SOLID_WHITE_MEAN_THRESHOLD = 0.85;
const SOLID_WHITE_CLIP_THRESHOLD = 0.35;
const MAX_CONSECUTIVE_SOLID_BLACK_ALLOWED = 2;
const MAX_CONSECUTIVE_SOLID_WHITE_ALLOWED = 2;

const AUDIO_TARGET_LUFS = -14.0;
const AUDIO_LUFS_TOLERANCE = 1.5; // -15.5 .. -12.5 LUFS
const AUDIO_MIN_LRA_LU = 9.0;
const AUDIO_MAX_TRUE_PEAK_DBTP = -1.0;

// 7 locked hero stills across all 6 acts
const HERO_STILLS = [
  {
    id: 'hero_act1_t4.0',
    act: 1,
    t: 4.0,
    fileName: 'hero_act1_t4.0.png',
    label: 'Act I — Cosmic Web Establishing (t=4.0s)',
    baselineFallback: {
      source: 'wave5d',
      meanLuma: 0.016861,
      p99Luma: 0.526882,
      srgbMean: 0.037145,
      nearBlackPct: 0.891046,
      clippedPct: 0.000015,
    },
  },
  {
    id: 'hero_act2_t18.0',
    act: 2,
    t: 18.0,
    fileName: 'hero_act2_t18.0.png',
    label: 'Act II — Spiral Cathedral (t=18.0s)',
    baselineFallback: {
      source: 'pass5',
      meanLuma: 0.063656,
      p99Luma: 0.84653,
      srgbMean: 0.124599,
      nearBlackPct: 0.680572,
      clippedPct: 0.000742,
    },
  },
  {
    id: 'hero_act3_t34.0',
    act: 3,
    t: 34.0,
    fileName: 'hero_act3_t34.0.png',
    label: 'Act III — Pillars of Creation (t=34.0s)',
    baselineFallback: {
      source: 'wave5d',
      meanLuma: 0.022706,
      p99Luma: 0.490714,
      srgbMean: 0.064049,
      nearBlackPct: 0.78468,
      clippedPct: 0.0,
    },
  },
  {
    id: 'hero_act4_t51.0',
    act: 4,
    t: 51.0,
    fileName: 'hero_act4_t51.0.png',
    label: 'Act IV — Relativistic Abyss (t=51.0s)',
    baselineFallback: {
      source: 'pass5',
      meanLuma: 0.074435,
      p99Luma: 0.865103,
      srgbMean: 0.12554,
      nearBlackPct: 0.752527,
      clippedPct: 0.0,
    },
  },
  {
    id: 'hero_act5_t68.0',
    act: 5,
    t: 68.0,
    fileName: 'hero_act5_t68.0.png',
    label: 'Act V — Protoplanetary Rings (t=68.0s)',
    baselineFallback: {
      source: 'pass5',
      meanLuma: 0.118171,
      p99Luma: 0.752688,
      srgbMean: 0.239465,
      nearBlackPct: 0.285636,
      clippedPct: 0.0,
    },
  },
  {
    id: 'hero_act6_t80.5',
    act: 6,
    t: 80.5,
    fileName: 'hero_act6_t80.5.png',
    label: 'Act VI — Eclipse Ignition (t=80.5s)',
    baselineFallback: {
      source: 'pass5',
      meanLuma: 0.003675,
      p99Luma: 0.064516,
      srgbMean: 0.007747,
      nearBlackPct: 0.977428,
      clippedPct: 0.000006,
    },
  },
  {
    id: 'hero_act6_t85.5',
    act: 6,
    t: 85.5,
    fileName: 'hero_act6_t85.5.png',
    label: 'Act VI — Pale Blue Crescent (t=85.5s)',
    baselineFallback: {
      source: 'pass5',
      meanLuma: 0.009884,
      p99Luma: 0.368524,
      srgbMean: 0.021346,
      nearBlackPct: 0.945605,
      clippedPct: 0.0,
    },
  },
];

// All 5 continuous transitions (5.0s @ 24fps = 120 frames each)
const TRANSITIONS = [
  {
    key: 'trans1',
    id: 'trans_1_web_to_galaxy_10_15',
    label: 'Transition 1 — Cosmic Web -> Spiral Galaxy (10.0s–15.0s)',
    startTime: 10.0,
    endTime: 15.0,
    fps: TRANSITION_FPS,
    frames: TRANSITION_FRAMES,
  },
  {
    key: 'trans2',
    id: 'trans_2_galaxy_to_pillars_27_32',
    label: 'Transition 2 — Spiral Galaxy -> Pillars of Creation (27.0s–32.0s)',
    startTime: 27.0,
    endTime: 32.0,
    fps: TRANSITION_FPS,
    frames: TRANSITION_FRAMES,
  },
  {
    key: 'trans3',
    id: 'trans_3_pillars_to_bh_43_48',
    label: 'Transition 3 — Pillars of Creation -> Black Hole (43.0s–48.0s)',
    startTime: 43.0,
    endTime: 48.0,
    fps: TRANSITION_FPS,
    frames: TRANSITION_FRAMES,
  },
  {
    key: 'trans4',
    id: 'trans_4_bh_to_giant_60_65',
    label: 'Transition 4 — Black Hole -> Gas Giant Rings (60.0s–65.0s)',
    startTime: 60.0,
    endTime: 65.0,
    fps: TRANSITION_FPS,
    frames: TRANSITION_FRAMES,
  },
  {
    key: 'trans5',
    id: 'trans_5_giant_to_earth_74_79',
    label: 'Transition 5 — Gas Giant -> Pale Blue Earth (74.0s–79.0s)',
    startTime: 74.0,
    endTime: 79.0,
    fps: TRANSITION_FPS,
    frames: TRANSITION_FRAMES,
  },
];

function parseArgs(argv) {
  const opts = {
    pass: null,
    outDir: null,
    only: 'all', // all | stills | transitions | trans1..trans5 | audio | preview90s | shutter | analyze
    resume: true,
    workers: 2,
    quality: 'QA_FAST',
    usePreview: false,
    audioPath: path.join(ROOT_DIR, DEFAULT_AUDIO_REL),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--pass' && argv[i + 1]) {
      opts.pass = argv[++i];
    } else if (arg.startsWith('--pass=')) {
      opts.pass = arg.slice('--pass='.length);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = path.resolve(ROOT_DIR, argv[++i]);
    } else if (arg.startsWith('--out-dir=')) {
      opts.outDir = path.resolve(ROOT_DIR, arg.slice('--out-dir='.length));
    } else if (arg === '--only' && argv[i + 1]) {
      opts.only = argv[++i];
    } else if (arg.startsWith('--only=')) {
      opts.only = arg.slice('--only='.length);
    } else if (arg === '--resume') {
      opts.resume = true;
    } else if (arg === '--no-resume') {
      opts.resume = false;
    } else if (arg === '--workers' && argv[i + 1]) {
      opts.workers = Math.max(1, Math.min(4, Number.parseInt(argv[++i], 10) || 2));
    } else if (arg.startsWith('--workers=')) {
      opts.workers = Math.max(1, Math.min(4, Number.parseInt(arg.slice('--workers='.length), 10) || 2));
    } else if (arg === '--quality' && argv[i + 1]) {
      opts.quality = argv[++i];
    } else if (arg.startsWith('--quality=')) {
      opts.quality = arg.slice('--quality='.length);
    } else if (arg === '--preview') {
      opts.usePreview = true;
    } else if (arg === '--audio-path' && argv[i + 1]) {
      opts.audioPath = path.resolve(ROOT_DIR, argv[++i]);
    } else if (arg.startsWith('--audio-path=')) {
      opts.audioPath = path.resolve(ROOT_DIR, arg.slice('--audio-path='.length));
    }
  }

  if (!opts.outDir) {
    const folder = opts.pass ? `onetake_pass${opts.pass}` : 'onetake';
    opts.outDir = path.join(__dirname, 'output', folder);
  }
  return opts;
}

async function fileExistsNonEmpty(filePath, minBytes = 1) {
  try {
    const st = await fs.stat(filePath);
    return st.isFile() && st.size >= minBytes;
  } catch {
    return false;
  }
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

async function startVite(port, usePreview = false) {
  if (usePreview) {
    console.log('[onetake] Running vite build for preview mode...');
    await runProcess('npx', ['vite', 'build']);
  }
  const viteArgs = usePreview
    ? ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort']
    : ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'];

  const child = spawn('npx', viteArgs, {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });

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

async function runGitDiffAudit() {
  const fullDiff = await runProcess('git', ['diff', '--stat'], { allowFailure: true });
  const shaderDiff = await runProcess('git', ['diff', '--stat', 'src/shaders/'], { allowFailure: true });
  const shaderStatus = await runProcess('git', ['status', '--porcelain', 'src/shaders/'], { allowFailure: true });

  const shaderDiffText = (shaderDiff.stdout || '').trim();
  const shaderStatusText = (shaderStatus.stdout || '').trim();
  const shaderDiffClean = shaderDiff.code === 0 && shaderDiffText.length === 0 && shaderStatusText.length === 0;

  return {
    fullDiffStat: (fullDiff.stdout || '').trim(),
    shaderDiffStat: shaderDiffText,
    shaderStatusPorcelain: shaderStatusText,
    shaderFilesModified: shaderDiffClean ? 0 : Math.max(1, shaderStatusText.split('\n').filter(Boolean).length),
    shaderDiffClean,
  };
}

async function loadLockedBaselines() {
  const baselinesByTime = new Map();

  // Seed with fallback baselines first
  for (const h of HERO_STILLS) {
    baselinesByTime.set(h.t.toFixed(2), { ...h.baselineFallback });
  }

  // Load pass5 telemetry if present
  try {
    const pass5Raw = JSON.parse(
      await fs.readFile(path.join(__dirname, 'output', 'pass5', 'telemetry.json'), 'utf8')
    );
    if (Array.isArray(pass5Raw?.keyframes)) {
      for (const kf of pass5Raw.keyframes) {
        if (typeof kf?.t === 'number') {
          baselinesByTime.set(kf.t.toFixed(2), {
            source: 'pass5',
            meanLuma: kf.meanLuma,
            p99Luma: kf.p99Luma,
            srgbMean: kf.srgbStats?.mean ?? null,
            nearBlackPct: kf.nearBlackPct,
            clippedPct: kf.clippedPct,
          });
        }
      }
    }
  } catch {
    // fallback already seeded
  }

  // Prefer Wave 5d locked baseline where available (t=4.0, t=34.0, t=42.5)
  try {
    const w5dRaw = JSON.parse(
      await fs.readFile(path.join(__dirname, 'output', 'wave5d', 'telemetry.json'), 'utf8')
    );
    if (w5dRaw?.stills && typeof w5dRaw.stills === 'object') {
      for (const st of Object.values(w5dRaw.stills)) {
        if (typeof st?.t === 'number') {
          baselinesByTime.set(st.t.toFixed(2), {
            source: 'wave5d',
            meanLuma: st.meanLuma,
            p99Luma: st.p99Luma,
            srgbMean: st.srgbMean ?? null,
            nearBlackPct: st.nearBlackPct,
            clippedPct: st.clippedPct,
          });
        }
      }
    }
  } catch {
    // fallback already seeded
  }

  return baselinesByTime;
}

async function createCapturePage(browser, targetUrl, viewport, errorSink, label) {
  const context = await browser.newContext({
    viewport,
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

async function setFrameAndWait(page, t) {
  return page.evaluate(async (targetT) => {
    let res = null;
    if (typeof window.__setFrameTime === 'function') {
      res = await window.__setFrameTime(targetT);
    } else if (window.__UNIVERSE__ && typeof window.__UNIVERSE__.seek === 'function') {
      res = await window.__UNIVERSE__.seek(targetT);
    } else {
      throw new Error('Neither window.__setFrameTime nor window.__UNIVERSE__.seek is available');
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return res ?? null;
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
    const camObj = api?.director?.camera?.position || api?.director?.activeCamera?.position || null;
    const camPos =
      rawStats.cameraPos ??
      rawStats.cameraPosition ??
      (camObj
        ? [
            Number(camObj.x.toFixed(4)),
            Number(camObj.y.toFixed(4)),
            Number(camObj.z.toFixed(4)),
          ]
        : null);
    return {
      renderMs: rawStats.renderMs ?? rawStats.frameTimeMs ?? rawStats.lastRenderMs ?? null,
      drawCalls: rawStats.drawCalls ?? rawStats.calls ?? rawStats.renderCalls ?? null,
      triangles: rawStats.triangles ?? rawStats.tris ?? null,
      exposure: rawStats.exposure ?? rawStats.toneMappingExposure ?? null,
      activeAct: rawStats.actId ?? rawStats.act ?? rawStats.actIndex ?? null,
      transitionBlend: rawStats.transitionBlend ?? rawStats.blend ?? null,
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
      isAllBlack: p99Luma < 0.015,
      isSolidWhite: sumLin / totalPixels > 0.85 || clipped / totalPixels > 0.35,
      isOverexposed: clipped / totalPixels > 0.15,
    };
  }, `data:image/png;base64,${b64}`);
}

async function compareTwoPngs(analysisPage, pngPathA, pngPathB) {
  const [b64A, b64B] = await Promise.all([
    fs.readFile(pngPathA).then((b) => b.toString('base64')),
    fs.readFile(pngPathB).then((b) => b.toString('base64')),
  ]);
  return analysisPage.evaluate(
    async ({ urlA, urlB }) => {
      const load = async (u) => {
        const img = new Image();
        img.src = u;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        return { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
      };
      const a = await load(urlA);
      const b = await load(urlB);
      if (a.w !== b.w || a.h !== b.h) {
        return { error: `Dimension mismatch ${a.w}x${a.h} vs ${b.w}x${b.h}` };
      }
      const n = a.w * a.h;
      let sumAbs = 0;
      let maxDiff = 0;
      let diffPixels = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        const dr = Math.abs(a.data[i] - b.data[i]) / 255;
        const dg = Math.abs(a.data[i + 1] - b.data[i + 1]) / 255;
        const db = Math.abs(a.data[i + 2] - b.data[i + 2]) / 255;
        const d = (dr + dg + db) / 3;
        sumAbs += d;
        if (d > maxDiff) maxDiff = d;
        if (d > 0.01) diffPixels++;
      }
      return {
        meanAbsDiff: Number((sumAbs / n).toFixed(6)),
        maxChannelAvgDiff: Number(maxDiff.toFixed(6)),
        diffPixelPct: Number((diffPixels / n).toFixed(6)),
      };
    },
    {
      urlA: `data:image/png;base64,${b64A}`,
      urlB: `data:image/png;base64,${b64B}`,
    }
  );
}

async function analyzeTransitionClip(browser, clip, clipFramesDir, cameraTrack) {
  const ctx = await browser.newContext({ viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  try {
    await page.setContent('<!doctype html><html><body><canvas id="c"></canvas></body></html>');
    await page.evaluate(
      ({ width, height, hardCutThresh, blackP99Thresh, whiteMeanThresh, whiteClipThresh }) => {
        const c = document.getElementById('c');
        c.width = width;
        c.height = height;
        const g = c.getContext('2d', { willReadFrequently: true });
        const srgbToLin = new Float32Array(256);
        for (let i = 0; i < 256; i++) {
          const v = i / 255;
          srgbToLin[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        }
        window.__TRANS_ANALYZER__ = {
          width,
          height,
          ctx: g,
          srgbToLin,
          hardCutThresh,
          blackP99Thresh,
          whiteMeanThresh,
          whiteClipThresh,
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
          hardCutFrames: [],
          lumaFlickerSpikes: 0,
          hfFlickerSpikes: 0,
        };
      },
      {
        width: VIEWPORT_WIDTH,
        height: VIEWPORT_HEIGHT,
        hardCutThresh: HARD_CUT_DELTA_THRESHOLD,
        blackP99Thresh: SOLID_BLACK_P99_THRESHOLD,
        whiteMeanThresh: SOLID_WHITE_MEAN_THRESHOLD,
        whiteClipThresh: SOLID_WHITE_CLIP_THRESHOLD,
      }
    );

    for (let f = 0; f < clip.frames; f++) {
      const pngPath = path.join(clipFramesDir, `frame_${String(f).padStart(4, '0')}.png`);
      const b64 = (await fs.readFile(pngPath)).toString('base64');
      await page.evaluate(
        async ({ frameIndex, t, dataUrl }) => {
          const st = window.__TRANS_ANALYZER__;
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
          const srgbMean = sumSrgb / N;
          const p99Luma = pct(linHist, 0.99);
          const p99Srgb = pct(srgbHist, 0.99);
          const nearBlackPct = nearBlack / N;
          const clippedPct = clipped / N;

          const currGrid = new Float32Array(gridW * gridH);
          for (let i = 0; i < currGrid.length; i++) {
            currGrid[i] = gridCounts[i] > 0 ? gridSums[i] / gridCounts[i] : 0;
          }

          // Spatial high-pass residual (Laplacian)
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

          let frameDelta = 0;
          if (st.prev1Luma) {
            let absDiffSum = 0;
            let hfDiffSum = 0;
            for (let i = 0; i < N; i++) {
              absDiffSum += Math.abs(currLuma[i] - st.prev1Luma[i]);
              hfDiffSum += Math.abs(currHP[i] - st.prev1HP[i]);
            }
            frameDelta = absDiffSum / N;
            st.frameDeltas.push(frameDelta);
            st.hfDeltas.push(hfDiffSum / N);

            if (frameDelta > st.hardCutThresh) {
              st.hardCutFrames.push({
                frame: frameIndex,
                t: Number(t.toFixed(4)),
                frameDelta: Number(frameDelta.toFixed(6)),
              });
            }

            let gridDiffSum = 0;
            for (let i = 0; i < currGrid.length; i++) {
              gridDiffSum += Math.abs(currGrid[i] - st.prev1Grid[i]);
            }
            st.gridDeltas.push(gridDiffSum / currGrid.length);
          }

          let boilingPixelPct = 0;
          if (st.prev2Luma && st.prev1Luma) {
            let accelSum = 0;
            let boilingPixels = 0;
            for (let i = 0; i < N; i++) {
              const d1 = st.prev1Luma[i] - st.prev2Luma[i];
              const d2 = currLuma[i] - st.prev1Luma[i];
              const accel = 0.5 * Math.abs(d2 - d1);
              accelSum += accel;
              if (d1 * d2 < 0 && accel > 0.03) {
                boilingPixels++;
              }
            }
            boilingPixelPct = boilingPixels / N;
            st.temporalAccels.push(accelSum / N);
            st.boilingPcts.push(boilingPixelPct);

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

          const isSolidBlack = p99Luma < st.blackP99Thresh;
          const isSolidWhite = meanLuma > st.whiteMeanThresh || clippedPct > st.whiteClipThresh;

          st.frameMetrics.push({
            f: frameIndex,
            t: Number(t.toFixed(4)),
            meanLuma: Number(meanLuma.toFixed(6)),
            srgbMean: Number(srgbMean.toFixed(6)),
            p99Luma: Number(p99Luma.toFixed(6)),
            p99Srgb: Number(p99Srgb.toFixed(6)),
            clippedPct: Number(clippedPct.toFixed(6)),
            nearBlackPct: Number(nearBlackPct.toFixed(6)),
            frameDelta: Number(frameDelta.toFixed(6)),
            boilingPixelPct: Number(boilingPixelPct.toFixed(6)),
            isSolidBlack,
            isSolidWhite,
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

    const result = await page.evaluate(() => {
      const st = window.__TRANS_ANALYZER__;
      const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
      const max = (arr) => (arr.length ? Math.max(...arr) : 0);

      let maxMeanLumaJump = 0;
      let maxMeanLumaJumpFrame = null;
      for (let i = 1; i < st.frameMetrics.length; i++) {
        const d = Math.abs(st.frameMetrics[i].meanLuma - st.frameMetrics[i - 1].meanLuma);
        if (d > maxMeanLumaJump) {
          maxMeanLumaJump = d;
          maxMeanLumaJumpFrame = st.frameMetrics[i].f;
        }
      }

      let curBlackRun = 0;
      let maxConsecutiveSolidBlack = 0;
      let totalSolidBlackFrames = 0;
      let curWhiteRun = 0;
      let maxConsecutiveSolidWhite = 0;
      let totalSolidWhiteFrames = 0;

      for (const m of st.frameMetrics) {
        if (m.isSolidBlack) {
          totalSolidBlackFrames++;
          curBlackRun++;
          if (curBlackRun > maxConsecutiveSolidBlack) maxConsecutiveSolidBlack = curBlackRun;
        } else {
          curBlackRun = 0;
        }

        if (m.isSolidWhite) {
          totalSolidWhiteFrames++;
          curWhiteRun++;
          if (curWhiteRun > maxConsecutiveSolidWhite) maxConsecutiveSolidWhite = curWhiteRun;
        } else {
          curWhiteRun = 0;
        }
      }

      let peakDeltaFrame = null;
      let maxDeltaVal = 0;
      for (const m of st.frameMetrics) {
        if (m.frameDelta > maxDeltaVal) {
          maxDeltaVal = m.frameDelta;
          peakDeltaFrame = { f: m.f, t: m.t, frameDelta: m.frameDelta };
        }
      }

      return {
        frameCount: st.frameMetrics.length,
        meanFrameDelta: Number(avg(st.frameDeltas).toFixed(6)),
        maxFrameDelta: Number(max(st.frameDeltas).toFixed(6)),
        peakDeltaFrame,
        hardCutCount: st.hardCutFrames.length,
        hardCutFrames: st.hardCutFrames,
        avgGridDelta: Number(avg(st.gridDeltas).toFixed(6)),
        maxGridDelta: Number(max(st.gridDeltas).toFixed(6)),
        meanHighFreqDelta: Number(avg(st.hfDeltas).toFixed(6)),
        maxHighFreqDelta: Number(max(st.hfDeltas).toFixed(6)),
        meanTemporalAccel: Number(avg(st.temporalAccels).toFixed(6)),
        maxTemporalAccel: Number(max(st.temporalAccels).toFixed(6)),
        meanBoilingPixelPct: Number(avg(st.boilingPcts).toFixed(6)),
        maxBoilingPixelPct: Number(max(st.boilingPcts).toFixed(6)),
        maxMeanLumaJump: Number(maxMeanLumaJump.toFixed(6)),
        maxMeanLumaJumpFrame,
        flickerSpikes: st.lumaFlickerSpikes + st.hfFlickerSpikes,
        lumaFlickerSpikes: st.lumaFlickerSpikes,
        highFreqFlickerSpikes: st.hfFlickerSpikes,
        totalSolidBlackFrames,
        maxConsecutiveSolidBlack,
        totalSolidWhiteFrames,
        maxConsecutiveSolidWhite,
        maxClippedPct: Number(Math.max(...st.frameMetrics.map((m) => m.clippedPct)).toFixed(6)),
        minMeanLuma: Number(Math.min(...st.frameMetrics.map((m) => m.meanLuma)).toFixed(6)),
        maxMeanLuma: Number(Math.max(...st.frameMetrics.map((m) => m.meanLuma)).toFixed(6)),
        minP99Luma: Number(Math.min(...st.frameMetrics.map((m) => m.p99Luma)).toFixed(6)),
        maxP99Luma: Number(Math.max(...st.frameMetrics.map((m) => m.p99Luma)).toFixed(6)),
        minNearBlackPct: Number(Math.min(...st.frameMetrics.map((m) => m.nearBlackPct)).toFixed(6)),
        maxNearBlackPct: Number(Math.max(...st.frameMetrics.map((m) => m.nearBlackPct)).toFixed(6)),
        framesSeries: st.frameMetrics,
      };
    });

    // Optional camera continuity check from recorded per-frame runtime telemetry
    let cameraTelemetry = null;
    if (cameraTrack && Object.keys(cameraTrack).length >= 3) {
      let maxStep = 0;
      let maxStepFrame = null;
      const steps = [];
      for (let f = 1; f < clip.frames; f++) {
        const p0 = cameraTrack[String(f - 1)]?.cameraPos;
        const p1 = cameraTrack[String(f)]?.cameraPos;
        const a0 = cameraTrack[String(f - 1)]?.activeAct;
        const a1 = cameraTrack[String(f)]?.activeAct;
        if (Array.isArray(p0) && Array.isArray(p1) && a0 === a1) {
          const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
          steps.push(dist);
          if (dist > maxStep) {
            maxStep = dist;
            maxStepFrame = f;
          }
        }
      }
      const avgStep = steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : 0;
      cameraTelemetry = {
        trackedFrames: Object.keys(cameraTrack).length,
        avgWithinActStep: Number(avgStep.toFixed(5)),
        maxWithinActStep: Number(maxStep.toFixed(5)),
        maxWithinActStepFrame: maxStepFrame,
      };
    }

    const hardFailSolidBlack = result.maxConsecutiveSolidBlack > MAX_CONSECUTIVE_SOLID_BLACK_ALLOWED;
    const hardFailSolidWhite = result.maxConsecutiveSolidWhite > MAX_CONSECUTIVE_SOLID_WHITE_ALLOWED;
    const hardFailCut = result.hardCutCount > 0;

    return {
      ...result,
      cameraTelemetry,
      gates: {
        passNoSolidBlackRun: !hardFailSolidBlack,
        passNoSolidWhiteRun: !hardFailSolidWhite,
        passNoHardCut: !hardFailCut,
        passTransitionHardGates: !hardFailSolidBlack && !hardFailSolidWhite && !hardFailCut,
      },
    };
  } finally {
    await ctx.close();
  }
}

async function buildTemporalStrip10(clipFramesDir, clip, outStripPath, capabilities) {
  // 10 evenly spaced frames across 0..frames-1 (2 rows x 5 cols)
  const sampleIndices = [];
  for (let i = 0; i < 10; i++) {
    sampleIndices.push(Math.round((i * (clip.frames - 1)) / 9));
  }
  const tileW = 384;
  const tileH = 161;
  const inputs = [];
  const filters = [];

  for (let i = 0; i < sampleIndices.length; i++) {
    const idx = sampleIndices[i];
    const t = clip.startTime + idx / clip.fps;
    const frameFile = path.join(clipFramesDir, `frame_${String(idx).padStart(4, '0')}.png`);
    inputs.push('-i', frameFile);
    if (capabilities.hasDrawtext && capabilities.fontFile) {
      const txt = escapeDrawtextText(`f${String(idx).padStart(3, '0')} | t=${t.toFixed(2)}s`);
      filters.push(
        `[${i}:v]scale=${tileW}:${tileH}:flags=lanczos,` +
          `drawbox=x=0:y=${tileH - 22}:w=${tileW}:h=22:color=black@0.72:t=fill,` +
          `drawtext=fontfile='${capabilities.fontFile}':text='${txt}':fontcolor=white:fontsize=12:x=6:y=${tileH - 17}[v${i}]`
      );
    } else {
      filters.push(`[${i}:v]scale=${tileW}:${tileH}:flags=lanczos[v${i}]`);
    }
  }

  const stackInputs = sampleIndices.map((_, i) => `[v${i}]`).join('');
  const coords = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 5; c++) {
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

async function captureFrameSequenceWithWorkers({
  browser,
  targetUrl,
  viewport,
  label,
  frames,
  startTime,
  fps,
  framesDir,
  workers,
  resume,
  recordCameraTrack,
  errorSink,
}) {
  await fs.mkdir(framesDir, { recursive: true });

  const cameraTrackPath = path.join(framesDir, 'camera_track.json');
  let cameraTrack = {};
  if (recordCameraTrack && resume) {
    try {
      cameraTrack = JSON.parse(await fs.readFile(cameraTrackPath, 'utf8')) || {};
    } catch {
      cameraTrack = {};
    }
  }

  const pending = [];
  for (let f = 0; f < frames; f++) {
    const pngPath = path.join(framesDir, `frame_${String(f).padStart(4, '0')}.png`);
    let exists = false;
    if (resume) {
      exists = await fileExistsNonEmpty(pngPath, 1000);
    }
    if (!exists) {
      pending.push({ f, t: startTime + f / fps, pngPath });
    }
  }

  const reusedCount = frames - pending.length;
  console.log(
    `[onetake] ${label}: ${reusedCount}/${frames} cached, ${pending.length} to render with ${workers} worker(s)`
  );

  if (pending.length > 0) {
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
            viewport,
            errorSink,
            `${label}:w${w}`
          );
          try {
            while (true) {
              const idx = cursor++;
              if (idx >= pending.length) break;
              const job = pending[idx];
              await setFrameAndWait(page, job.t);
              await screenshotAtomic(page, job.pngPath);
              if (recordCameraTrack) {
                const rt = await readPageRuntimeTelemetry(page);
                cameraTrack[String(job.f)] = {
                  t: Number(job.t.toFixed(4)),
                  activeAct: rt.activeAct,
                  transitionBlend: rt.transitionBlend,
                  cameraPos: rt.cameraPos,
                };
              }
              completed++;
              if (completed % 15 === 0 || completed === frames) {
                const elapsed = ((Date.now() - startWall) / 1000).toFixed(1);
                console.log(
                  `[onetake] ${label}: ${completed}/${frames} (latest f=${job.f}, t=${job.t.toFixed(2)}s) elapsed=${elapsed}s`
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

  if (recordCameraTrack) {
    await fs.writeFile(cameraTrackPath, JSON.stringify(cameraTrack));
  }
  return cameraTrack;
}

async function encodeClipWithAudio({
  framesDir,
  fps,
  outMp4Path,
  audioPath,
  audioStartSec,
  audioDurationSec,
  crf = 18,
  videoFilter = null,
}) {
  const hasAudio = await fileExistsNonEmpty(audioPath, 1024);
  const args = [
    '-y',
    '-framerate',
    String(fps),
    '-i',
    path.join(framesDir, 'frame_%04d.png'),
  ];

  if (hasAudio) {
    if (typeof audioStartSec === 'number') {
      args.push('-ss', audioStartSec.toFixed(4));
    }
    if (typeof audioDurationSec === 'number') {
      args.push('-t', audioDurationSec.toFixed(4));
    }
    args.push('-i', audioPath);
  }

  if (videoFilter) {
    args.push('-vf', videoFilter);
  }

  if (hasAudio) {
    args.push('-map', '0:v:0', '-map', '1:a:0');
  } else {
    args.push('-map', '0:v:0');
  }

  args.push(
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    String(crf),
    '-movflags',
    '+faststart'
  );

  if (hasAudio) {
    args.push('-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest');
  }

  args.push(outMp4Path);
  await runProcess('ffmpeg', args);
  return { audioMuxed: hasAudio };
}

function parseWavPcmMetrics(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return { error: 'Not a valid RIFF/WAVE file' };
  }

  let offset = 12;
  let audioFormat = null;
  let channels = null;
  let sampleRate = null;
  let bitsPerSample = null;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;
    if (chunkId === 'fmt ' && chunkSize >= 16) {
      audioFormat = buf.readUInt16LE(chunkDataStart);
      channels = buf.readUInt16LE(chunkDataStart + 2);
      sampleRate = buf.readUInt32LE(chunkDataStart + 4);
      bitsPerSample = buf.readUInt16LE(chunkDataStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, buf.length - chunkDataStart);
      break;
    }
    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || !channels || !sampleRate || !bitsPerSample) {
    return { error: 'Incomplete WAV fmt/data chunks' };
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameBytes = bytesPerSample * channels;
  const totalFrames = Math.floor(dataSize / frameBytes);
  const durationSec = totalFrames / sampleRate;

  // Windows for per-act and transition energy inspection
  const windows = [
    { key: 'act1', start: 0, end: 13 },
    { key: 'act2', start: 13, end: 29.5 },
    { key: 'act3', start: 29.5, end: 45.5 },
    { key: 'act4', start: 45.5, end: 62.5 },
    { key: 'act5', start: 62.5, end: 76.5 },
    { key: 'act6', start: 76.5, end: 90.0 },
    { key: 'trans1_10_15', start: 10.0, end: 15.0 },
    { key: 'trans2_27_32', start: 27.0, end: 32.0 },
    { key: 'trans3_43_48', start: 43.0, end: 48.0 },
    { key: 'trans4_60_65', start: 60.0, end: 65.0 },
    { key: 'trans5_74_79', start: 74.0, end: 79.0 },
  ].map((w) => ({
    ...w,
    startFrame: Math.max(0, Math.floor(w.start * sampleRate)),
    endFrame: Math.min(totalFrames, Math.floor(w.end * sampleRate)),
    sumSq: 0,
    count: 0,
    sumMidSq: 0,
    sumSideSq: 0,
  }));

  let peakAbs = 0;
  let clippingSamples = 0;
  let totalSumSq = 0;
  let totalMidSq = 0;
  let totalSideSq = 0;

  const readSample = (pos) => {
    if (bitsPerSample === 24 && audioFormat === 1) {
      const b0 = buf[pos];
      const b1 = buf[pos + 1];
      const b2 = buf[pos + 2];
      let val = b0 | (b1 << 8) | (b2 << 16);
      if (val & 0x800000) val |= ~0xffffff;
      return val / 8388608.0;
    }
    if (bitsPerSample === 16 && audioFormat === 1) {
      return buf.readInt16LE(pos) / 32768.0;
    }
    if (bitsPerSample === 32 && audioFormat === 3) {
      return buf.readFloatLE(pos);
    }
    return 0;
  };

  for (let f = 0; f < totalFrames; f++) {
    const base = dataOffset + f * frameBytes;
    const l = readSample(base);
    const r = channels > 1 ? readSample(base + bytesPerSample) : l;

    const absL = Math.abs(l);
    const absR = Math.abs(r);
    if (absL > peakAbs) peakAbs = absL;
    if (absR > peakAbs) peakAbs = absR;
    if (absL >= 0.9998) clippingSamples++;
    if (channels > 1 && absR >= 0.9998) clippingSamples++;

    const energy = 0.5 * (l * l + r * r);
    const mid = 0.5 * (l + r);
    const side = 0.5 * (l - r);
    totalSumSq += energy;
    totalMidSq += mid * mid;
    totalSideSq += side * side;

    for (let w = 0; w < windows.length; w++) {
      const win = windows[w];
      if (f >= win.startFrame && f < win.endFrame) {
        win.sumSq += energy;
        win.sumMidSq += mid * mid;
        win.sumSideSq += side * side;
        win.count++;
      }
    }
  }

  const toDb = (lin) => (lin > 1e-12 ? Number((20 * Math.log10(lin)).toFixed(3)) : -120.0);
  const windowStats = {};
  for (const win of windows) {
    const rms = win.count > 0 ? Math.sqrt(win.sumSq / win.count) : 0;
    const midRms = win.count > 0 ? Math.sqrt(win.sumMidSq / win.count) : 0;
    const sideRms = win.count > 0 ? Math.sqrt(win.sumSideSq / win.count) : 0;
    windowStats[win.key] = {
      rmsDbfs: toDb(rms),
      stereoSideToMidRatio: midRms > 1e-9 ? Number((sideRms / midRms).toFixed(4)) : 0,
    };
  }

  const overallRms = totalFrames > 0 ? Math.sqrt(totalSumSq / totalFrames) : 0;
  const overallMid = totalFrames > 0 ? Math.sqrt(totalMidSq / totalFrames) : 0;
  const overallSide = totalFrames > 0 ? Math.sqrt(totalSideSq / totalFrames) : 0;

  return {
    audioFormat,
    channels,
    sampleRate,
    bitsPerSample,
    totalFrames,
    durationSec: Number(durationSec.toFixed(3)),
    peakLinear: Number(peakAbs.toFixed(6)),
    peakDbfs: toDb(peakAbs),
    rmsDbfs: toDb(overallRms),
    stereoSideToMidRatio: overallMid > 1e-9 ? Number((overallSide / overallMid).toFixed(4)) : 0,
    clippingSamples,
    windows: windowStats,
  };
}

function parseEbur128Summary(stderrText) {
  const summaryIdx = stderrText.lastIndexOf('Summary:');
  const block = summaryIdx >= 0 ? stderrText.slice(summaryIdx) : stderrText;

  const iMatch = block.match(/Integrated loudness:[\s\S]*?\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/i);
  const lraMatch = block.match(/Loudness range:[\s\S]*?\bLRA:\s*(-?\d+(?:\.\d+)?)\s*LU/i);
  const lraLowMatch = block.match(/\bLRA low:\s*(-?\d+(?:\.\d+)?)\s*LUFS/i);
  const lraHighMatch = block.match(/\bLRA high:\s*(-?\d+(?:\.\d+)?)\s*LUFS/i);
  const tpMatch = block.match(/True peak:[\s\S]*?\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dB(?:FS|TP)/i);

  return {
    integratedLufs: iMatch ? Number(iMatch[1]) : null,
    lraLu: lraMatch ? Number(lraMatch[1]) : null,
    lraLowLufs: lraLowMatch ? Number(lraLowMatch[1]) : null,
    lraHighLufs: lraHighMatch ? Number(lraHighMatch[1]) : null,
    truePeakDbtp: tpMatch ? Number(tpMatch[1]) : null,
    rawSummary: block.trim(),
  };
}

async function runAudioAudit(audioPath, outDir) {
  const exists = await fileExistsNonEmpty(audioPath, 1024);
  if (!exists) {
    return {
      available: false,
      audioPath,
      error: `Missing soundtrack file at ${audioPath}`,
      gates: {
        passAudioExists: false,
        passIntegratedLufs: false,
        passLra: false,
        passTruePeak: false,
        passZeroClipping: false,
        passAudioAll: false,
      },
    };
  }

  console.log(`[onetake] Auditing soundtrack: ${audioPath}`);
  const ebuRes = await runProcess(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-i', audioPath, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { allowFailure: false }
  );
  const ebur128 = parseEbur128Summary(ebuRes.stderr);

  const wavBuf = await fs.readFile(audioPath);
  const pcm = parseWavPcmMetrics(wavBuf);

  const spectrogramPath = path.join(outDir, 'audio_spectrogram.png');
  const waveformPath = path.join(outDir, 'audio_waveform.png');

  console.log('[onetake] Generating 1600x600 log-scale audio spectrogram PNG...');
  await runProcess('ffmpeg', [
    '-y',
    '-i',
    audioPath,
    '-lavfi',
    'showspectrumpic=s=1600x600:legend=1:scale=log:fscale=log',
    '-frames:v',
    '1',
    spectrogramPath,
  ]);

  console.log('[onetake] Generating 1600x400 stereo audio waveform PNG...');
  await runProcess('ffmpeg', [
    '-y',
    '-i',
    audioPath,
    '-lavfi',
    'showwavespic=s=1600x400:split_channels=1:colors=0x38bdf8|0xf59e0b',
    '-frames:v',
    '1',
    waveformPath,
  ]);

  const passIntegratedLufs =
    typeof ebur128.integratedLufs === 'number' &&
    Math.abs(ebur128.integratedLufs - AUDIO_TARGET_LUFS) <= AUDIO_LUFS_TOLERANCE;
  const passLra = typeof ebur128.lraLu === 'number' && ebur128.lraLu > AUDIO_MIN_LRA_LU;
  const passTruePeak =
    typeof ebur128.truePeakDbtp === 'number' && ebur128.truePeakDbtp <= AUDIO_MAX_TRUE_PEAK_DBTP;
  const passZeroClipping = typeof pcm.clippingSamples === 'number' && pcm.clippingSamples === 0;
  const passFormat = pcm.sampleRate === 48000 && pcm.channels === 2 && pcm.bitsPerSample === 24;

  const passAudioAll = passIntegratedLufs && passLra && passTruePeak && passZeroClipping;

  console.log(
    `[onetake] Audio EBU R128: I=${ebur128.integratedLufs} LUFS, LRA=${ebur128.lraLu} LU, ` +
      `TP=${ebur128.truePeakDbtp} dBTP, clip=${pcm.clippingSamples}, fmt=${pcm.sampleRate}Hz/${pcm.bitsPerSample}bit/${pcm.channels}ch`
  );

  return {
    available: true,
    audioPath,
    spectrogramPath,
    waveformPath,
    ebur128,
    pcm,
    gates: {
      passAudioExists: true,
      passFormat48k24bStereo: passFormat,
      passIntegratedLufs,
      passLra,
      passTruePeak,
      passZeroClipping,
      passAudioAll,
    },
  };
}

async function runShutterSpotCheck(browser, analysisPage, targetUrl, outDir, errorSink) {
  const shutterOnPath = path.join(outDir, 'shutter_test_act5_t68.png');
  const shutterOffPath = path.join(outDir, 'shutter_off_act5_t68.png');

  const { context, page } = await createCapturePage(
    browser,
    targetUrl,
    { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
    errorSink,
    'shutter_check'
  );

  try {
    const hasShutterFn = await page.evaluate(
      () => typeof window.__UNIVERSE__?.renderShutterFrame === 'function'
    );
    if (!hasShutterFn) {
      return {
        available: false,
        error: 'window.__UNIVERSE__.renderShutterFrame is not a function',
        pass: false,
      };
    }

    // 1. Subframes = 1 (shutter off)
    const t0Off = Date.now();
    await page.evaluate(async () => {
      await window.__UNIVERSE__.renderShutterFrame(68.0, 1, 24);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await screenshotAtomic(page, shutterOffPath);
    const offWallMs = Date.now() - t0Off;

    // 2. Subframes = 4 (180-degree shutter on)
    const t0On = Date.now();
    await page.evaluate(async () => {
      await window.__UNIVERSE__.renderShutterFrame(68.0, 4, 24);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await screenshotAtomic(page, shutterOnPath);
    const onWallMs = Date.now() - t0On;

    const [statsOff, statsOn, diff] = await Promise.all([
      analyzeSinglePng(analysisPage, shutterOffPath),
      analyzeSinglePng(analysisPage, shutterOnPath),
      compareTwoPngs(analysisPage, shutterOffPath, shutterOnPath),
    ]);

    const pass =
      !statsOn.isAllBlack &&
      !statsOn.isSolidWhite &&
      !statsOff.isAllBlack &&
      typeof diff.meanAbsDiff === 'number' &&
      diff.meanAbsDiff > 0.0001;

    console.log(
      `[onetake] Shutter Spot Check (t=68.0s): offMean=${statsOff.meanLuma} onMean=${statsOn.meanLuma} ` +
        `diffMean=${diff.meanAbsDiff} diffPx=${(diff.diffPixelPct * 100).toFixed(2)}% ` +
        `wallOff=${offWallMs}ms wallOn=${onWallMs}ms pass=${pass}`
    );

    return {
      available: true,
      t: 68.0,
      fps: 24,
      shutterOffPath,
      shutterOnPath,
      offWallMs,
      onWallMs,
      statsOff,
      statsOn,
      diff,
      pass,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = opts.outDir;
  const heroDir = path.join(outDir, 'hero_stills');
  const clipsTmpDir = path.join(outDir, '_transition_frames');
  const preview90sTmpDir = path.join(outDir, '_preview90s_frames');

  await fs.mkdir(outDir, { recursive: true });
  await fs.mkdir(heroDir, { recursive: true });
  await fs.mkdir(clipsTmpDir, { recursive: true });
  await fs.mkdir(preview90sTmpDir, { recursive: true });

  const telemetryPath = path.join(outDir, 'telemetry.json');
  let telemetry = {
    suite: 'onetake_motion_audio_qa',
    pass: opts.pass || 'default',
    timestamp: new Date().toISOString(),
    viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
    quality: opts.quality,
    audioPath: opts.audioPath,
    gitDiff: null,
    windowApiChecks: null,
    heroStills: {},
    transitions: {},
    audio: null,
    preview90s: null,
    shutterSpotCheck: null,
    errors: {
      consoleErrorCount: 0,
      consoleWarningCount: 0,
      pageErrorCount: 0,
      consoleErrors: [],
      consoleWarnings: [],
      pageErrors: [],
      webglMessages: [],
    },
    gates: {},
    summary: {},
  };

  const onlyTokens = new Set(
    String(opts.only || 'all')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  const isAll = onlyTokens.has('all');
  const isAnalyzeOnly = onlyTokens.has('analyze') && onlyTokens.size === 1;

  try {
    const prev = JSON.parse(await fs.readFile(telemetryPath, 'utf8'));
    if (prev && typeof prev === 'object' && !isAll) {
      telemetry = {
        ...telemetry,
        gitDiff: prev.gitDiff || null,
        windowApiChecks: prev.windowApiChecks || null,
        heroStills: prev.heroStills || {},
        transitions: prev.transitions || {},
        audio: prev.audio || null,
        preview90s: prev.preview90s || null,
        shutterSpotCheck: prev.shutterSpotCheck || null,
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

  // Always audit git diff for shader non-regression
  telemetry.gitDiff = await runGitDiffAudit();
  console.log(
    `[onetake] Git shader diff clean: ${telemetry.gitDiff.shaderDiffClean} ` +
      `(shaderFilesModified=${telemetry.gitDiff.shaderFilesModified})`
  );

  const capabilities = await detectFfmpegCapabilities();
  const lockedBaselines = await loadLockedBaselines();

  const shouldRunAudio = isAll || onlyTokens.has('audio');
  const shouldRunStills = isAll || onlyTokens.has('stills');
  const selectedTransitions = TRANSITIONS.filter(
    (tr) =>
      isAll ||
      onlyTokens.has('transitions') ||
      onlyTokens.has(tr.key) ||
      isAnalyzeOnly
  );
  const shouldRunPreview90s = isAll || onlyTokens.has('preview90s');
  const shouldRunShutter = isAll || onlyTokens.has('shutter');

  const needBrowser =
    shouldRunStills || selectedTransitions.length > 0 || shouldRunPreview90s || shouldRunShutter;
  const needVite =
    shouldRunStills ||
    (selectedTransitions.length > 0 && !isAnalyzeOnly) ||
    shouldRunPreview90s ||
    shouldRunShutter;

  // 3a. Audio EBU R128 + Spectrogram + Waveform (runs fast, before heavy video rendering)
  if (shouldRunAudio) {
    telemetry.audio = await runAudioAudit(opts.audioPath, outDir);
  }

  let viteServer = null;
  let browser = null;

  try {
    let port = 0;
    if (needVite) {
      port = await getFreePort();
      console.log(
        `[onetake] Starting Vite on 127.0.0.1:${port} | only=${opts.only} | workers=${opts.workers} | quality=${opts.quality} | preview=${opts.usePreview}`
      );
      viteServer = await startVite(port, opts.usePreview);
    }

    if (needBrowser) {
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

      const targetUrl1280 = `http://127.0.0.1:${port}/?capture=1&width=${VIEWPORT_WIDTH}&height=${VIEWPORT_HEIGHT}&quality=${encodeURIComponent(opts.quality)}`;
      const targetUrl480 = `http://127.0.0.1:${port}/?capture=1&width=${PREVIEW_90S_WIDTH}&height=${PREVIEW_90S_HEIGHT}&quality=${encodeURIComponent(opts.quality)}`;

      const analysisCtx = await browser.newContext({
        viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
      });
      const analysisPage = await analysisCtx.newPage();
      await analysisPage.setContent('<!doctype html><html><body></body></html>');

      try {
        // 1. Visual Non-Regression: window.__setFrameTime check + 7 Hero Stills
        if (shouldRunStills) {
          const { context, page } = await createCapturePage(
            browser,
            targetUrl1280,
            { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
            runErrors,
            'hero_stills'
          );
          try {
            const apiInfo = await page.evaluate(() => ({
              hasSetFrameTime: typeof window.__setFrameTime === 'function',
              hasUniverseSeek: typeof window.__UNIVERSE__?.seek === 'function',
              hasRenderShutterFrame: typeof window.__UNIVERSE__?.renderShutterFrame === 'function',
            }));

            // Verify determinism of window.__setFrameTime(4.0) across non-monotonic seek
            const detPathA = path.join(outDir, '_det_check_a.png');
            const detPathB = path.join(outDir, '_det_check_b.png');
            await setFrameAndWait(page, 4.0);
            await screenshotAtomic(page, detPathA);
            await setFrameAndWait(page, 18.0);
            await setFrameAndWait(page, 4.0);
            await screenshotAtomic(page, detPathB);
            const detDiff = await compareTwoPngs(analysisPage, detPathA, detPathB);
            await Promise.all([fs.rm(detPathA, { force: true }), fs.rm(detPathB, { force: true })]);

            telemetry.windowApiChecks = {
              ...apiInfo,
              determinismDiff: detDiff,
              deterministicPass:
                apiInfo.hasSetFrameTime &&
                typeof detDiff.meanAbsDiff === 'number' &&
                detDiff.meanAbsDiff <= 0.001,
            };
            console.log(
              `[onetake] window.__setFrameTime exists=${apiInfo.hasSetFrameTime}, ` +
                `deterministicDiff=${detDiff.meanAbsDiff}, renderShutterFrame=${apiInfo.hasRenderShutterFrame}`
            );

            for (const still of HERO_STILLS) {
              const destPath = path.join(heroDir, still.fileName);
              const t0 = Date.now();
              await setFrameAndWait(page, still.t);
              await screenshotAtomic(page, destPath);
              const wallMs = Date.now() - t0;
              const rt = await readPageRuntimeTelemetry(page);
              const stats = await analyzeSinglePng(analysisPage, destPath);

              const baseline = lockedBaselines.get(still.t.toFixed(2)) || still.baselineFallback;
              const deltaMeanLuma = Number((stats.meanLuma - baseline.meanLuma).toFixed(6));
              const relMeanLumaDiffPct =
                baseline.meanLuma > 1e-6
                  ? Number((((stats.meanLuma - baseline.meanLuma) / baseline.meanLuma) * 100).toFixed(2))
                  : 0;
              const deltaP99Luma = Number((stats.p99Luma - baseline.p99Luma).toFixed(6));
              const deltaNearBlackPct = Number((stats.nearBlackPct - baseline.nearBlackPct).toFixed(6));

              telemetry.heroStills[still.id] = {
                id: still.id,
                act: still.act,
                t: still.t,
                fileName: still.fileName,
                label: still.label,
                filePath: destPath,
                wallCaptureMs: wallMs,
                ...rt,
                ...stats,
                baseline,
                baselineDelta: {
                  deltaMeanLuma,
                  relMeanLumaDiffPct,
                  deltaP99Luma,
                  deltaNearBlackPct,
                },
              };

              console.log(
                `[onetake] Hero ${still.fileName}: mean=${stats.meanLuma.toFixed(4)} ` +
                  `(base=${baseline.meanLuma.toFixed(4)}, ${relMeanLumaDiffPct >= 0 ? '+' : ''}${relMeanLumaDiffPct}%) ` +
                  `p99=${stats.p99Luma.toFixed(4)} blk=${(stats.nearBlackPct * 100).toFixed(1)}% ` +
                  `clip=${(stats.clippedPct * 100).toFixed(2)}% wall=${wallMs}ms`
              );
            }
          } finally {
            await context.close();
          }
        }

        // 2. All 5 Transition 5-Second 24fps Preview MP4s + 10-frame Temporal Strips + Frame-by-Frame Analysis
        for (const clip of selectedTransitions) {
          const clipDir = path.join(clipsTmpDir, clip.id);
          const mp4Path = path.join(outDir, `${clip.id}.mp4`);
          const stripPath = path.join(outDir, `${clip.id}_strip.png`);
          const tStart = Date.now();

          let cameraTrack = {};
          if (!isAnalyzeOnly) {
            cameraTrack = await captureFrameSequenceWithWorkers({
              browser,
              targetUrl: targetUrl1280,
              viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
              label: clip.id,
              frames: clip.frames,
              startTime: clip.startTime,
              fps: clip.fps,
              framesDir: clipDir,
              workers: opts.workers,
              resume: opts.resume,
              recordCameraTrack: true,
              errorSink: runErrors,
            });
          } else {
            try {
              cameraTrack = JSON.parse(await fs.readFile(path.join(clipDir, 'camera_track.json'), 'utf8'));
            } catch {
              cameraTrack = {};
            }
          }

          console.log(`[onetake] Encoding ${clip.id}.mp4 (24fps + 5s audio slice)...`);
          const encInfo = await encodeClipWithAudio({
            framesDir: clipDir,
            fps: clip.fps,
            outMp4Path: mp4Path,
            audioPath: opts.audioPath,
            audioStartSec: clip.startTime,
            audioDurationSec: clip.endTime - clip.startTime,
            crf: 18,
          });

          console.log(`[onetake] Building 10-frame temporal strip ${clip.id}_strip.png...`);
          await buildTemporalStrip10(clipDir, clip, stripPath, capabilities);

          console.log(`[onetake] Running full-res frame-by-frame transition telemetry for ${clip.id}...`);
          const analysis = await analyzeTransitionClip(browser, clip, clipDir, cameraTrack);
          const wallSec = Number(((Date.now() - tStart) / 1000).toFixed(1));

          telemetry.transitions[clip.id] = {
            key: clip.key,
            id: clip.id,
            label: clip.label,
            startTime: clip.startTime,
            endTime: clip.endTime,
            fps: clip.fps,
            frames: clip.frames,
            mp4Path,
            stripPath,
            audioMuxed: encInfo.audioMuxed,
            wallSec,
            ...analysis,
          };

          console.log(
            `[onetake] ${clip.id} DONE (${wallSec}s): maxDelta=${analysis.maxFrameDelta} ` +
              `hardCuts=${analysis.hardCutCount} maxBlackRun=${analysis.maxConsecutiveSolidBlack} ` +
              `maxWhiteRun=${analysis.maxConsecutiveSolidWhite} maxBoiling=${(analysis.maxBoilingPixelPct * 100).toFixed(3)}% ` +
              `flicker=${analysis.flickerSpikes} PASS=${analysis.gates.passTransitionHardGates}`
          );
        }

        // 3b. Full 90-Second Low-Res Muxed A/V Sync Preview MP4 (480x200 @ 4fps + full 48kHz audio)
        if (shouldRunPreview90s) {
          const tPrevStart = Date.now();
          await captureFrameSequenceWithWorkers({
            browser,
            targetUrl: targetUrl480,
            viewport: { width: PREVIEW_90S_WIDTH, height: PREVIEW_90S_HEIGHT },
            label: 'preview_90s',
            frames: PREVIEW_90S_FRAMES,
            startTime: 0.0,
            fps: PREVIEW_90S_FPS,
            framesDir: preview90sTmpDir,
            workers: opts.workers,
            resume: opts.resume,
            recordCameraTrack: false,
            errorSink: runErrors,
          });

          const previewMp4Path = path.join(outDir, 'preview_90s_av_sync.mp4');
          let tcFilter = null;
          if (capabilities.hasDrawtext && capabilities.fontFile) {
            tcFilter =
              `drawbox=x=4:y=4:w=118:h=20:color=black@0.65:t=fill,` +
              `drawtext=fontfile='${capabilities.fontFile}':text='%{pts\\:hms}':fontcolor=white:fontsize=12:x=8:y=8`;
          }

          console.log('[onetake] Encoding preview_90s_av_sync.mp4 (480x200 @ 4fps + full 48kHz stereo AAC 256k)...');
          const encInfo = await encodeClipWithAudio({
            framesDir: preview90sTmpDir,
            fps: PREVIEW_90S_FPS,
            outMp4Path: previewMp4Path,
            audioPath: opts.audioPath,
            audioStartSec: 0.0,
            audioDurationSec: PREVIEW_90S_DURATION,
            crf: 20,
            videoFilter: tcFilter,
          });

          const wallSec = Number(((Date.now() - tPrevStart) / 1000).toFixed(1));
          telemetry.preview90s = {
            mp4Path: previewMp4Path,
            width: PREVIEW_90S_WIDTH,
            height: PREVIEW_90S_HEIGHT,
            fps: PREVIEW_90S_FPS,
            frames: PREVIEW_90S_FRAMES,
            durationSec: PREVIEW_90S_DURATION,
            audioMuxed: encInfo.audioMuxed,
            wallSec,
          };
          console.log(
            `[onetake] preview_90s_av_sync.mp4 DONE (${wallSec}s, audioMuxed=${encInfo.audioMuxed})`
          );
        }

        // 4. 180-Degree Shutter 4-Subframe Spot Check (Act V t=68.0s)
        if (shouldRunShutter) {
          telemetry.shutterSpotCheck = await runShutterSpotCheck(
            browser,
            analysisPage,
            targetUrl1280,
            outDir,
            runErrors
          );
        }
      } finally {
        await analysisCtx.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    if (viteServer) await viteServer.stop();
  }

  // Merge errors cleanly
  if (isAll || shouldRunStills) {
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

  // Compute global technical gates
  const heroRecords = Object.values(telemetry.heroStills);
  const transRecords = Object.values(telemetry.transitions);
  const webglErrorCount = telemetry.errors.webglMessages.filter((m) => m.type === 'error').length;

  const passShaderNonRegression = Boolean(telemetry.gitDiff?.shaderDiffClean);
  const passSetFrameTime = telemetry.windowApiChecks
    ? Boolean(telemetry.windowApiChecks.deterministicPass)
    : null;
  const passHeroNoBlackOrWhite = heroRecords.every((h) => !h.isAllBlack && !h.isSolidWhite);
  const passAllTransitionsHardGates =
    transRecords.length > 0
      ? transRecords.every((tr) => Boolean(tr.gates?.passTransitionHardGates))
      : null;
  const passAudio = telemetry.audio ? Boolean(telemetry.audio.gates?.passAudioAll) : null;
  const passShutter = telemetry.shutterSpotCheck ? Boolean(telemetry.shutterSpotCheck.pass) : null;
  const passZeroRuntimeErrors =
    telemetry.errors.consoleErrorCount === 0 &&
    telemetry.errors.pageErrorCount === 0 &&
    webglErrorCount === 0;

  const activeGates = [
    passShaderNonRegression,
    passZeroRuntimeErrors,
    heroRecords.length > 0 ? passHeroNoBlackOrWhite : null,
    passSetFrameTime,
    passAllTransitionsHardGates,
    passAudio,
    passShutter,
  ].filter((v) => v !== null);

  const technicalPass = activeGates.every(Boolean);

  telemetry.timestamp = new Date().toISOString();
  telemetry.gates = {
    passShaderNonRegression,
    passZeroRuntimeErrors,
    passSetFrameTime,
    passHeroNoBlackOrWhite,
    passAllTransitionsHardGates,
    passAudio,
    passShutter,
    technicalPass,
  };
  telemetry.summary = {
    heroStillsCaptured: heroRecords.length,
    transitionsCaptured: transRecords.length,
    preview90sCaptured: Boolean(telemetry.preview90s?.mp4Path),
    shutterChecked: Boolean(telemetry.shutterSpotCheck),
    audioAudited: Boolean(telemetry.audio?.available),
    consoleErrorCount: telemetry.errors.consoleErrorCount,
    pageErrorCount: telemetry.errors.pageErrorCount,
    webglErrorCount,
    totalHardCuts: transRecords.reduce((acc, tr) => acc + (tr.hardCutCount || 0), 0),
    worstConsecutiveSolidBlack: transRecords.reduce(
      (acc, tr) => Math.max(acc, tr.maxConsecutiveSolidBlack || 0),
      0
    ),
    worstConsecutiveSolidWhite: transRecords.reduce(
      (acc, tr) => Math.max(acc, tr.maxConsecutiveSolidWhite || 0),
      0
    ),
    technicalPass,
  };

  await fs.writeFile(telemetryPath, JSON.stringify(telemetry, null, 2));
  console.log(`[onetake] Telemetry written to ${telemetryPath}`);
  console.log('[onetake] Gates:', JSON.stringify(telemetry.gates));
  console.log('[onetake] Summary:', JSON.stringify(telemetry.summary));

  if (!technicalPass) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[onetake] FATAL:', err);
  process.exit(1);
});
