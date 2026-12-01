import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CINEMA_GATE_CRITERIA = [
  { id: 1, name: 'Grayscale Silhouette & Composition' },
  { id: 2, name: 'Foreground / Midground / Background Parallax' },
  { id: 3, name: 'True Blacks & Dynamic Range' },
  { id: 4, name: 'Astrophysical Fidelity' },
  { id: 5, name: 'Volumetric & Surface Micro-Detail' },
  { id: 6, name: 'Temporal Stability (Motion Clip Check)' },
  { id: 7, name: 'Optical Restraint' },
  { id: 8, name: 'Audio-Visual Sync' },
];

const FLOORS = {
  maxConsoleErrors: 0,
  maxPageErrors: 0,
  maxWebglErrors: 0,
  maxAllBlackFrames: 0,
  maxClippedPctPerFrame: 0.15,
  minNearBlackSpacePct: 0.08, // ensures space isn't washed out grey across the scene
  maxAudioPeakDbfs: -1.0,
  maxAudioClippingSamples: 0,
  maxSilenceDipDbfs: -24.0,
  maxFlickerSpikesPerClip: 3,
  maxGridDeltaPerFrame: 0.12,
};

function parseArgs(argv) {
  const opts = { pass: 1, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--pass' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(parsed) && parsed > 0) opts.pass = parsed;
    } else if (arg.startsWith('--pass=')) {
      const parsed = Number.parseInt(arg.split('=')[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) opts.pass = parsed;
    } else if (arg === '--json') {
      opts.json = true;
    }
  }
  return opts;
}

export function evaluateTelemetry(telemetry) {
  const checks = [];
  const addCheck = (id, label, passed, actual, expected, severity = 'HARD_FAIL') => {
    checks.push({ id, label, passed: Boolean(passed), actual, expected, severity });
  };

  const errObj = telemetry?.errors || {};
  const consoleErrCount = errObj.consoleErrorCount ?? (errObj.consoleErrors?.length || 0);
  const pageErrCount = errObj.pageErrorCount ?? (errObj.pageErrors?.length || 0);
  const webglErrMsgs = (errObj.webglMessages || []).filter((m) => m.type === 'error');

  addCheck('errors.console', 'Zero Console Errors', consoleErrCount <= FLOORS.maxConsoleErrors, consoleErrCount, `<= ${FLOORS.maxConsoleErrors}`);
  addCheck('errors.page', 'Zero Uncaught Page Errors', pageErrCount <= FLOORS.maxPageErrors, pageErrCount, `<= ${FLOORS.maxPageErrors}`);
  addCheck('errors.webgl', 'Zero WebGL/GLSL Errors', webglErrMsgs.length <= FLOORS.maxWebglErrors, webglErrMsgs.length, `<= ${FLOORS.maxWebglErrors}`);

  const keyframes = telemetry?.keyframes || [];
  addCheck('keyframes.count', 'All 12 Keyframes Captured', keyframes.length === 12, keyframes.length, '12');

  const allBlackFrames = keyframes.filter((k) => k.isAllBlack);
  addCheck(
    'keyframes.allBlack',
    'Zero All-Black Frames',
    allBlackFrames.length <= FLOORS.maxAllBlackFrames,
    allBlackFrames.map((k) => k.slug),
    '0 frames'
  );

  const overexposedFrames = keyframes.filter((k) => k.clippedPct > FLOORS.maxClippedPctPerFrame || k.isOverexposed);
  addCheck(
    'keyframes.clipped',
    'No Overexposed Frames (>15% clipped)',
    overexposedFrames.length === 0,
    overexposedFrames.map((k) => `${k.slug}:${(k.clippedPct * 100).toFixed(2)}%`),
    '<= 15.00% clipped'
  );

  const washedOutFrames = keyframes.filter((k) => k.nearBlackPct < FLOORS.minNearBlackSpacePct && k.p05Luma > 0.02);
  addCheck(
    'keyframes.trueBlacks',
    'True Black Floor Preserved (p05 <= 0.02 or >=8% deep space)',
    washedOutFrames.length === 0,
    washedOutFrames.map((k) => `${k.slug}:p05=${k.p05Luma},blk=${(k.nearBlackPct * 100).toFixed(1)}%`),
    '0 washed-out frames',
    'WARN'
  );

  const clips = telemetry?.clips || {};
  const clipEntries = Object.entries(clips);
  if (!telemetry?.skipClips) {
    addCheck('clips.present', 'Both 4s Motion Clips Captured', clipEntries.length >= 2, clipEntries.length, '>= 2');
    for (const [clipId, clipData] of clipEntries) {
      const ts = clipData.temporalSummary || {};
      addCheck(
        `clip.${clipId}.allBlack`,
        `Clip ${clipId}: Zero All-Black Frames`,
        (ts.allBlackFrames ?? 1) === 0,
        ts.allBlackFrames,
        '0'
      );
      addCheck(
        `clip.${clipId}.clipped`,
        `Clip ${clipId}: Max Clipped <= 15%`,
        (ts.maxClippedPct ?? 1) <= FLOORS.maxClippedPctPerFrame,
        ts.maxClippedPct,
        `<= ${FLOORS.maxClippedPctPerFrame}`
      );
      addCheck(
        `clip.${clipId}.flicker`,
        `Clip ${clipId}: Temporal Flicker Spikes <= ${FLOORS.maxFlickerSpikesPerClip}`,
        (ts.flickerSpikes ?? 999) <= FLOORS.maxFlickerSpikesPerClip,
        ts.flickerSpikes,
        `<= ${FLOORS.maxFlickerSpikesPerClip}`,
        'WARN'
      );
      addCheck(
        `clip.${clipId}.delta`,
        `Clip ${clipId}: Max Frame Delta <= ${FLOORS.maxGridDeltaPerFrame}`,
        (ts.maxGridDelta ?? 1) <= FLOORS.maxGridDeltaPerFrame,
        ts.maxGridDelta,
        `<= ${FLOORS.maxGridDeltaPerFrame}`,
        'WARN'
      );
    }
  }

  const audio = telemetry?.audio || {};
  addCheck('audio.available', 'Audio Synthesis Audit Available', Boolean(audio.available), audio.available ? 'ok' : audio.error, 'true');
  if (audio.available) {
    addCheck(
      'audio.peak',
      'Audio Peak <= -1.0 dBFS',
      audio.peakDbfs !== null && audio.peakDbfs <= FLOORS.maxAudioPeakDbfs,
      `${audio.peakDbfs} dBFS`,
      `<= ${FLOORS.maxAudioPeakDbfs} dBFS`
    );
    addCheck(
      'audio.clipping',
      'Zero Clipped Audio Samples',
      audio.clippingSamples <= FLOORS.maxAudioClippingSamples,
      audio.clippingSamples,
      '0'
    );
    addCheck(
      'audio.silenceDip',
      'Dynamic Silence Dip (74.5-77.0s) Present (<= -24 dBFS)',
      audio.silenceDipDbfs !== null && audio.silenceDipDbfs <= FLOORS.maxSilenceDipDbfs,
      `${audio.silenceDipDbfs} dBFS`,
      `<= ${FLOORS.maxSilenceDipDbfs} dBFS`
    );
  }

  const hardFailures = checks.filter((c) => !c.passed && c.severity === 'HARD_FAIL');
  const warnings = checks.filter((c) => !c.passed && c.severity === 'WARN');

  return {
    pass: telemetry?.pass,
    overallAutomatedPass: hardFailures.length === 0,
    hardFailureCount: hardFailures.length,
    warningCount: warnings.length,
    checks,
  };
}

function buildScorecardTemplate(telemetry, evaluation) {
  const lines = [];
  lines.push(`# Pass ${telemetry.pass} — Automated Floor Check & Cinema Gate Scorecard Template`);
  lines.push('');
  lines.push(`- **Automated Hard-Floor Status**: ${evaluation.overallAutomatedPass ? 'PASS (proceed to mandatory human/VLM visual audit)' : 'FAIL (automated hard floor breached)'}`);
  lines.push(`- **Hard Failures**: ${evaluation.hardFailureCount} | **Warnings**: ${evaluation.warningCount}`);
  lines.push(`- **Telemetry Timestamp**: ${telemetry.timestamp}`);
  lines.push('');
  lines.push('## 1. Automated Telemetry Checks');
  lines.push('| Check | Status | Actual | Expected | Severity |');
  lines.push('| :--- | :--- | :--- | :--- | :--- |');
  for (const c of evaluation.checks) {
    const actualStr = Array.isArray(c.actual) ? (c.actual.length ? c.actual.join(', ') : 'none') : String(c.actual);
    lines.push(`| ${c.label} | ${c.passed ? 'PASS' : 'FAIL'} | ${actualStr} | ${c.expected} | ${c.severity} |`);
  }

  lines.push('');
  lines.push('## 2. Per-Keyframe Luminance & Render Telemetry');
  lines.push('| # | Act | t (s) | Title | meanLuma | p05 | p50 | p95 | p99 | Near-Black (<0.005) | Clipped (>0.99) | Render (ms) | Draw Calls |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |');
  for (const kf of telemetry.keyframes || []) {
    lines.push(
      `| ${kf.index + 1} | ${kf.actLabel} | ${kf.t.toFixed(1)} | ${kf.title} | ${kf.meanLuma.toFixed(4)} | ${kf.p05Luma.toFixed(4)} | ${kf.p50Luma.toFixed(4)} | ${kf.p95Luma.toFixed(4)} | ${kf.p99Luma.toFixed(4)} | ${(kf.nearBlackPct * 100).toFixed(1)}% | ${(kf.clippedPct * 100).toFixed(2)}% | ${kf.renderMs ?? 'n/a'} | ${kf.drawCalls ?? 'n/a'} |`
    );
  }

  lines.push('');
  lines.push('## 3. Cinema Gate Visual Audit Scorecard (Mandatory 9/10 Floor Across Every Criterion)');
  lines.push('| Act | (1) Silhouette & Comp | (2) 3-Layer Parallax | (3) True Blacks & DR | (4) Astrophysical Fidelity | (5) Volumetric & Micro-Detail | (6) Temporal Stability | (7) Optical Restraint | (8) Audio-Visual Sync | Min Score | Gate |');
  lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (let act = 1; act <= 6; act++) {
    lines.push(`| Act ${act} | _/10 | _/10 | _/10 | _/10 | _/10 | _/10 | _/10 | _/10 | _/10 | PENDING |`);
  }

  lines.push('');
  lines.push('### Cinema Gate Criteria Reference');
  for (const c of CINEMA_GATE_CRITERIA) {
    lines.push(`${c.id}. **${c.name}**`);
  }

  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const telemetryPath = path.join(__dirname, 'output', `pass${opts.pass}`, 'telemetry.json');

  let raw;
  try {
    raw = await fs.readFile(telemetryPath, 'utf8');
  } catch (err) {
    console.error(`[qa:verify] Could not read ${telemetryPath}: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  const telemetry = JSON.parse(raw);
  const evaluation = evaluateTelemetry(telemetry);

  if (opts.json) {
    console.log(JSON.stringify(evaluation, null, 2));
  } else {
    console.log(buildScorecardTemplate(telemetry, evaluation));
  }

  if (!evaluation.overallAutomatedPass) {
    process.exitCode = 2;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main();
}
