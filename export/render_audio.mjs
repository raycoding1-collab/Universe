#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUDIO_DURATION,
  synthesizeSoundtrackPCM,
  encodeWav24Bit,
  analyzeAudioMetrics,
} from '../src/audio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {
    sampleRate: 48000,
    duration: AUDIO_DURATION,
    out: path.join(ROOT, 'dist', 'soundtrack_48k_24bit.wav'),
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--sample-rate' && v) {
      args.sampleRate = Number(v);
      i++;
    } else if (k === '--duration' && v) {
      args.duration = Number(v);
      i++;
    } else if (k === '--out' && v) {
      args.out = path.resolve(ROOT, v);
      i++;
    }
  }
  return args;
}

export function renderAudioMaster(options = {}) {
  const sampleRate = options.sampleRate ?? 48000;
  const duration = options.duration ?? AUDIO_DURATION;
  const outPath = options.out ?? path.join(ROOT, 'dist', 'soundtrack_48k_24bit.wav');

  const t0 = performance.now();
  const pcm = synthesizeSoundtrackPCM(sampleRate, duration);
  const tSynth = performance.now();

  const metrics = analyzeAudioMetrics(pcm.left, pcm.right, sampleRate);
  const wavBytes = encodeWav24Bit(pcm.left, pcm.right, sampleRate);
  const tEncode = performance.now();

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, wavBytes);

  return {
    outPath,
    bytes: wavBytes.byteLength,
    sampleRate,
    duration,
    synthMs: Number((tSynth - t0).toFixed(1)),
    encodeMs: Number((tEncode - tSynth).toFixed(1)),
    metrics,
  };
}

// Execute directly when run as CLI script
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv);
  const result = renderAudioMaster(args);
  console.log(JSON.stringify(result, null, 2));

  if (result.metrics.clippingSamples > 0 || result.metrics.peakDbfs > -1.0) {
    console.error('AUDIO QA FAILURE: Peak exceeds -1.0 dBFS or clipping detected!');
    process.exit(1);
  }
}
