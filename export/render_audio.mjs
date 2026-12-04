#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'dist', 'soundtrack_48k_24bit.wav');
const SYNTH_SCRIPT = path.join(ROOT, 'audio', 'audio_synth.py');

function parseArgs(argv) {
  const args = {
    out: DEFAULT_OUT,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--out' && v) {
      args.out = path.resolve(ROOT, v);
      i++;
    }
  }
  return args;
}

/**
 * Render the bespoke 3-stem 48 kHz / 24-bit IMAX audio master via Python DSP engine
 * (`audio/audio_synth.py`) and return parsed EBU R128 + PCM telemetry.
 *
 * Accepts either a string `outPath` or an options object `{ out, outPath }`.
 */
export function renderAudioMaster(outPathOrOptions = 'dist/soundtrack_48k_24bit.wav') {
  let rawOut = 'dist/soundtrack_48k_24bit.wav';
  if (typeof outPathOrOptions === 'string' && outPathOrOptions.trim().length > 0) {
    rawOut = outPathOrOptions;
  } else if (outPathOrOptions && typeof outPathOrOptions === 'object') {
    rawOut = outPathOrOptions.out || outPathOrOptions.outPath || rawOut;
  }

  const resolvedOut = path.isAbsolute(rawOut) ? rawOut : path.resolve(ROOT, rawOut);

  const stdout = execFileSync('python3', [SYNTH_SCRIPT, '--out', resolvedOut], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 16 * 1024 * 1024,
  });

  const jsonStart = stdout.indexOf('{');
  if (jsonStart === -1) {
    throw new Error(`audio_synth.py did not emit JSON telemetry:\n${stdout}`);
  }
  const telemetry = JSON.parse(stdout.slice(jsonStart));

  return {
    outPath: telemetry.outPath,
    bytes: telemetry.bytes,
    sampleRate: telemetry.sampleRate,
    duration: telemetry.duration,
    integratedLufs: telemetry.integratedLufs,
    lraLu: telemetry.lraLu,
    truePeakDbtp: telemetry.truePeakDbtp,
    peakDbfs: telemetry.peakDbfs,
    rmsDbfs: telemetry.rmsDbfs,
    silenceDipDbfs: telemetry.silenceDipDbfs,
    clippingSamples: telemetry.clippingSamples,
    stems: telemetry.stems,
    browserMp3: telemetry.browserMp3,
    renderMs: telemetry.renderMs,
    metrics: telemetry.metrics,
  };
}

// Execute directly when run as CLI script
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv);
  const result = renderAudioMaster(args.out);
  console.log(JSON.stringify(result, null, 2));

  const failures = [];
  if (result.clippingSamples > 0) {
    failures.push(`clippingSamples=${result.clippingSamples} > 0`);
  }
  if (result.truePeakDbtp > -1.0) {
    failures.push(`truePeakDbtp=${result.truePeakDbtp} > -1.0 dBTP`);
  }
  if (result.integratedLufs < -15.0 || result.integratedLufs > -13.0) {
    failures.push(`integratedLufs=${result.integratedLufs} outside [-15.0, -13.0] LUFS`);
  }
  if (result.lraLu <= 9.0) {
    failures.push(`lraLu=${result.lraLu} <= 9.0 LU`);
  }

  if (failures.length > 0) {
    console.error(`AUDIO QA FAILURE: ${failures.join('; ')}`);
    process.exit(1);
  }
}
