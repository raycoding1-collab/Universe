// Procedural 90-second cinematic soundtrack synthesizer + Web Audio player
// Deterministic (SEED = 42), works identically in Node.js (offline 24-bit WAV)
// and in the browser (sample-accurate AudioBuffer playback).

export const AUDIO_SEED = 42;
export const AUDIO_DURATION = 90.0;
export const TARGET_PEAK_DBFS = -1.5;

const ACT_WINDOWS = [
  { id: 'act1', name: 'Act I: Cosmic Web', start: 0.0, end: 14.0 },
  { id: 'act2', name: 'Act II: Galactic Spiral', start: 14.0, end: 30.0 },
  { id: 'act3', name: 'Act III: Stellar Nursery', start: 30.0, end: 46.0 },
  { id: 'act4', name: 'Act IV: Event Horizon', start: 46.0, end: 64.0 },
  { id: 'act5', name: 'Act V: Protoplanetary Ring', start: 64.0, end: 77.0 },
  { id: 'act6', name: 'Act VI: Pale Blue Eclipse', start: 77.0, end: 90.0 },
];

function createMulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function bandEnvelope(t, fadeInStart, fadeInEnd, fadeOutStart, fadeOutEnd) {
  return smoothstep(fadeInStart, fadeInEnd, t) * (1.0 - smoothstep(fadeOutStart, fadeOutEnd, t));
}

// Precompute band-limited wavetables for fast, alias-free synthesis
const TABLE_SIZE = 4096;
const TABLE_MASK = TABLE_SIZE - 1;
const SINE_TABLE = new Float32Array(TABLE_SIZE);
const TRI_TABLE = new Float32Array(TABLE_SIZE);
const SAW_TABLE = new Float32Array(TABLE_SIZE);
const BRASS_TABLE = new Float32Array(TABLE_SIZE);

(function initTables() {
  const TWO_PI = Math.PI * 2;
  for (let i = 0; i < TABLE_SIZE; i++) {
    const p = i / TABLE_SIZE;
    SINE_TABLE[i] = Math.sin(TWO_PI * p);

    // Band-limited triangle (odd harmonics up to 13)
    let tri = 0;
    for (let k = 1; k <= 13; k += 2) {
      const sign = ((k - 1) >> 1) & 1 ? -1 : 1;
      tri += (sign * Math.sin(TWO_PI * k * p)) / (k * k);
    }
    TRI_TABLE[i] = tri * (8 / (Math.PI * Math.PI));

    // Band-limited warm sawtooth with Lanczos sigma smoothing (harmonics 1..24)
    let saw = 0;
    const maxH = 24;
    for (let k = 1; k <= maxH; k++) {
      const x = (Math.PI * k) / (maxH + 1);
      const sigma = Math.sin(x) / x;
      saw += (sigma * Math.sin(TWO_PI * k * p)) / k;
    }
    SAW_TABLE[i] = saw * (2 / Math.PI) * 0.85;

    // Warm cello/brass hybrid wave (rich low harmonics + soft upper rolloff)
    let brass = 0;
    const maxB = 18;
    for (let k = 1; k <= maxB; k++) {
      const roll = 1 / Math.pow(k, 1.18);
      const oddBoost = k % 2 === 1 ? 1.15 : 0.85;
      brass += roll * oddBoost * Math.sin(TWO_PI * k * p + k * 0.17);
    }
    BRASS_TABLE[i] = brass * 0.52;
  }
})();

function sampleTable(table, phase) {
  let p = phase - (phase | 0);
  if (p < 0) p += 1.0;
  const idx = p * TABLE_SIZE;
  const i0 = idx | 0;
  const frac = idx - i0;
  return table[i0] + (table[(i0 + 1) & TABLE_MASK] - table[i0]) * frac;
}

// Schedule deterministic granular cosmic shimmer events
function buildCosmicGrains(sampleRate, duration, seed) {
  const rng = createMulberry32(seed ^ 0x9e3779b9);
  const grains = [];

  // Act I: sparse deep cosmic glints (1.2s - 13.5s)
  const act1Notes = [293.66, 440.0, 587.33, 659.25, 880.0];
  for (let i = 0; i < 42; i++) {
    const startSec = 1.2 + rng() * 12.2;
    const durSec = 0.65 + rng() * 1.45;
    const freq = act1Notes[(rng() * act1Notes.length) | 0] * (1 + (rng() - 0.5) * 0.008);
    const pan = (rng() - 0.5) * 1.6;
    const amp = (0.016 + rng() * 0.022) * smoothstep(0.5, 4.0, startSec);
    grains.push({
      startSample: Math.floor(startSec * sampleRate),
      length: Math.max(64, Math.floor(durSec * sampleRate)),
      freq,
      pan,
      amp,
      harmonicMix: 0.25,
    });
  }

  // Act II: galactic spiral starlight shimmer (14.2s - 29.2s)
  const act2Notes = [293.66, 369.99, 440.0, 587.33, 739.99, 880.0];
  for (let i = 0; i < 72; i++) {
    const startSec = 14.2 + rng() * 15.0;
    const durSec = 0.45 + rng() * 1.25;
    const freq = act2Notes[(rng() * act2Notes.length) | 0] * (1 + (rng() - 0.5) * 0.01);
    const pan = (rng() - 0.5) * 1.8;
    const amp = 0.020 + rng() * 0.028;
    grains.push({
      startSample: Math.floor(startSec * sampleRate),
      length: Math.max(64, Math.floor(durSec * sampleRate)),
      freq,
      pan,
      amp,
      harmonicMix: 0.35,
    });
  }

  // Act III: stellar nursery warm golden scintillation (30.5s - 45.6s)
  const act3Notes = [369.99, 440.0, 587.33, 659.25, 739.99, 1174.66];
  for (let i = 0; i < 88; i++) {
    const startSec = 30.5 + rng() * 15.1;
    const durSec = 0.35 + rng() * 1.1;
    const freq = act3Notes[(rng() * act3Notes.length) | 0] * (1 + (rng() - 0.5) * 0.012);
    const pan = (rng() - 0.5) * 1.75;
    const rise = 0.75 + 0.65 * smoothstep(38.0, 45.2, startSec);
    const amp = (0.022 + rng() * 0.032) * rise;
    grains.push({
      startSample: Math.floor(startSec * sampleRate),
      length: Math.max(64, Math.floor(durSec * sampleRate)),
      freq,
      pan,
      amp,
      harmonicMix: 0.45,
    });
  }

  // Act IV: sparse relativistic high-altitude shimmer (47.0s - 63.0s)
  const act4Notes = [440.0, 523.25, 659.25, 880.0];
  for (let i = 0; i < 36; i++) {
    const startSec = 47.0 + rng() * 16.0;
    const durSec = 0.5 + rng() * 1.4;
    const freq = act4Notes[(rng() * act4Notes.length) | 0] * (1 + (rng() - 0.5) * 0.018);
    const pan = (rng() - 0.5) * 1.9;
    const amp = 0.012 + rng() * 0.018;
    grains.push({
      startSample: Math.floor(startSec * sampleRate),
      length: Math.max(64, Math.floor(durSec * sampleRate)),
      freq,
      pan,
      amp,
      harmonicMix: 0.18,
    });
  }

  // Act V: crystalline icy protoplanetary ring sparkles (64.2s - 73.2s)
  // Carefully ends before the 74.5s - 77.0s vacuum silence window!
  const act5Notes = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66, 1318.51, 1479.98];
  for (let i = 0; i < 96; i++) {
    const startSec = 64.2 + rng() * 8.6;
    const durSec = 0.25 + rng() * 0.85;
    const taper = 1.0 - smoothstep(71.2, 73.4, startSec);
    if (taper <= 0.01) continue;
    const freq = act5Notes[(rng() * act5Notes.length) | 0] * (1 + (rng() - 0.5) * 0.006);
    const pan = (rng() - 0.5) * 1.85;
    const amp = (0.022 + rng() * 0.032) * taper;
    grains.push({
      startSample: Math.floor(startSec * sampleRate),
      length: Math.max(64, Math.floor(durSec * sampleRate)),
      freq,
      pan,
      amp,
      harmonicMix: 0.55,
    });
  }

  // Act VI: delicate crystalline eclipse overtone halo (77.05s - 86.5s)
  const act6Notes = [587.33, 880.0, 1174.66, 1479.98, 1760.0];
  for (let i = 0; i < 40; i++) {
    const startSec = 77.05 + rng() * 8.4;
    const durSec = 1.1 + rng() * 2.2;
    const decay = 1.0 - smoothstep(82.5, 86.2, startSec);
    const freq = act6Notes[(rng() * act6Notes.length) | 0] * (1 + (rng() - 0.5) * 0.004);
    const pan = (rng() - 0.5) * 1.4;
    const amp = (0.016 + rng() * 0.022) * decay;
    grains.push({
      startSample: Math.floor(startSec * sampleRate),
      length: Math.max(64, Math.floor(durSec * sampleRate)),
      freq,
      pan,
      amp,
      harmonicMix: 0.3,
    });
  }

  const totalSamples = Math.floor(duration * sampleRate);
  for (const g of grains) {
    if (g.startSample + g.length > totalSamples) {
      g.length = Math.max(0, totalSamples - g.startSample);
    }
  }
  return grains;
}

/**
 * Deterministic pure-JS procedural stereo soundtrack synthesizer.
 * Returns { left: Float32Array, right: Float32Array, sampleRate, duration }.
 */
export function synthesizeSoundtrackPCM(sampleRate = 48000, duration = AUDIO_DURATION) {
  const totalSamples = Math.floor(sampleRate * duration);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const invSr = 1.0 / sampleRate;
  const rng = createMulberry32(AUDIO_SEED);

  // --- Step 1: Render deterministic cosmic shimmer grains into stereo buffers ---
  const grains = buildCosmicGrains(sampleRate, duration, AUDIO_SEED);
  const grainL = new Float32Array(totalSamples);
  const grainR = new Float32Array(totalSamples);

  for (let gi = 0; gi < grains.length; gi++) {
    const g = grains[gi];
    const len = g.length;
    if (len < 16) continue;
    const start = g.startSample;
    const phaseInc = g.freq * invSr;
    const phaseInc2 = g.freq * 2.002 * invSr;
    const invLen = 1.0 / len;
    const panNorm = (clamp(g.pan, -1, 1) + 1) * 0.5;
    const gainL = g.amp * Math.cos(panNorm * Math.PI * 0.5);
    const gainR = g.amp * Math.sin(panNorm * Math.PI * 0.5);
    const hMix = g.harmonicMix;

    let ph1 = rng();
    let ph2 = rng();

    for (let i = 0; i < len; i++) {
      const u = i * invLen;
      const win = 0.5 * (1.0 - sampleTable(SINE_TABLE, u + 0.25));
      const osc = sampleTable(SINE_TABLE, ph1) + hMix * 0.32 * sampleTable(SINE_TABLE, ph2);
      const val = osc * win;
      const idx = start + i;
      grainL[idx] += val * gainL;
      grainR[idx] += val * gainR;
      ph1 += phaseInc;
      if (ph1 >= 1.0) ph1 -= 1.0;
      ph2 += phaseInc2;
      if (ph2 >= 1.0) ph2 -= 1.0;
    }
  }

  // --- Step 2: Core oscillators, multi-pole SVF lowpass, and Act VI chord ---
  let phSubA = 0.0;
  let phSubB = 0.27;
  let phSubFifth = 0.13;
  let phSubLfo = 0.0;
  let phGravBeat = 0.0;

  const padBaseFreqs = new Float64Array([73.42, 110.0, 146.83, 92.5, 220.0, 164.81]);
  const padDetune = new Float64Array([0.0028, -0.0034, 0.0041, -0.0031, 0.0048, -0.0037]);
  const padPan = new Float32Array([-0.45, 0.42, -0.22, 0.55, -0.62, 0.28]);
  const padPhL = new Float64Array(6);
  const padPhR = new Float64Array(6);
  const padGainL = new Float32Array(6);
  const padGainR = new Float32Array(6);
  const padIncsL = new Float64Array(6);
  const padIncsR = new Float64Array(6);
  const padVoiceWeights = new Float32Array(6);
  for (let v = 0; v < 6; v++) {
    padPhL[v] = rng();
    padPhR[v] = rng();
    const p = (padPan[v] + 1) * 0.5;
    padGainL[v] = Math.cos(p * Math.PI * 0.5);
    padGainR[v] = Math.sin(p * Math.PI * 0.5);
  }

  const eclipseFreqs = new Float64Array([587.33, 880.0, 1174.66, 1479.98, 73.42, 36.71]);
  const eclipseWeights = new Float32Array([0.42, 0.34, 0.22, 0.18]);
  const eclipseGainL = new Float32Array(4);
  const eclipseGainR = new Float32Array(4);
  const eclipsePans = [-0.35, 0.38, -0.55, 0.52];
  const eclipsePhA = new Float64Array(6);
  const eclipsePhB = new Float64Array(6);
  const eclipseIncsA = new Float64Array(6);
  const eclipseIncsB = new Float64Array(6);
  for (let v = 0; v < 6; v++) {
    eclipsePhA[v] = 0.0;
    eclipsePhB[v] = 0.19 * v;
    eclipseIncsA[v] = eclipseFreqs[v] * (v < 4 ? 1.0009 : 1.0) * invSr;
    eclipseIncsB[v] = eclipseFreqs[v] * (v < 4 ? 0.9991 : 1.0012) * invSr;
    if (v < 4) {
      const p = (eclipsePans[v] + 1) * 0.5;
      eclipseGainL[v] = eclipseWeights[v] * (1.0 - p * 0.45);
      eclipseGainR[v] = eclipseWeights[v] * (0.55 + p * 0.45);
    }
  }

  // Cascaded 4-pole stereo SVF lowpass (2x 2-pole SVF stages per channel)
  let lp1L_low = 0, lp1L_band = 0, lp2L_low = 0, lp2L_band = 0;
  let lp1R_low = 0, lp1R_band = 0, lp2R_low = 0, lp2R_band = 0;

  // Band-pass state for relativistic accretion wind noise
  let windL_low = 0, windL_band = 0;
  let windR_low = 0, windR_band = 0;
  let noiseState = (AUDIO_SEED * 1664525 + 1013904223) >>> 0;

  // 4-channel Hadamard FDN Stereo Cathedral Reverb
  const scaleSr = sampleRate / 48000;
  const delayLen0 = Math.max(128, Math.round(1789 * scaleSr));
  const delayLen1 = Math.max(128, Math.round(2371 * scaleSr));
  const delayLen2 = Math.max(128, Math.round(3217 * scaleSr));
  const delayLen3 = Math.max(128, Math.round(4283 * scaleSr));
  const dBuf0 = new Float32Array(delayLen0);
  const dBuf1 = new Float32Array(delayLen1);
  const dBuf2 = new Float32Array(delayLen2);
  const dBuf3 = new Float32Array(delayLen3);
  let dIdx0 = 0, dIdx1 = 0, dIdx2 = 0, dIdx3 = 0;
  let damp0 = 0, damp1 = 0, damp2 = 0, damp3 = 0;

  const erLenL = Math.max(64, Math.round(911 * scaleSr));
  const erLenR = Math.max(64, Math.round(1153 * scaleSr));
  const erBufL = new Float32Array(erLenL);
  const erBufR = new Float32Array(erLenR);
  let erIdxL = 0, erIdxR = 0;

  // DC blocker (~18 Hz)
  const dcR = Math.exp((-2 * Math.PI * 18.0) / sampleRate);
  let dcPrevInL = 0, dcPrevOutL = 0;
  let dcPrevInR = 0, dcPrevOutR = 0;

  const BLOCK = 32;

  for (let blockStart = 0; blockStart < totalSamples; blockStart += BLOCK) {
    const blockEnd = Math.min(blockStart + BLOCK, totalSamples);
    const t = (blockStart + BLOCK * 0.5) * invSr;

    // Act-level envelopes
    const act1 = bandEnvelope(t, 0.0, 3.2, 12.6, 14.6);
    const act2 = bandEnvelope(t, 12.6, 15.2, 28.6, 30.8);
    const act3 = bandEnvelope(t, 29.0, 32.0, 44.8, 46.8);
    const act4 = bandEnvelope(t, 45.2, 48.2, 62.6, 64.6);
    const act5 = bandEnvelope(t, 63.4, 65.5, 71.8, 74.1);
    const act6 = smoothstep(76.95, 77.15, t) * (1.0 - smootherstep(86.8, 89.9, t));

    // Deliberate 2.5-second near-vacuum attenuation (74.5s - 77.0s)
    const silenceDipDown = 1.0 - smootherstep(73.6, 74.65, t);
    const silenceDipUp = smootherstep(76.88, 77.06, t);
    const vacuumGate = clamp(0.004 + 0.996 * Math.max(silenceDipDown, silenceDipUp), 0.004, 1.0);
    // Whisper-quiet -56 dBFS cosmic near-vacuum sub-breath so silence feels alive, not dead digital zero
    const vacuumBreathAmp = 0.0014 * bandEnvelope(t, 74.2, 74.8, 76.7, 77.05);

    const fadeIn = smootherstep(0.0, 2.2, t);
    const fadeOut = 1.0 - smootherstep(87.0, 89.92, t);
    const masterFade = fadeIn * fadeOut;

    const act4Swell = bandEnvelope(t, 46.0, 52.5, 61.5, 64.2);
    const preSilenceCut = 1.0 - smootherstep(72.5, 74.3, t);
    const postEclipseSub = smoothstep(77.3, 79.0, t) * (1.0 - smootherstep(86.5, 89.8, t));

    const subLevel =
      (0.24 * act1 + 0.30 * act2 + 0.34 * act3 + 0.78 * act4 + 0.18 * act5) * preSilenceCut +
      0.24 * postEclipseSub;

    const subFreqMain = 36.71 - 2.9 * act4Swell;
    const subFreqBeat = subFreqMain + 0.21 + 0.34 * act4Swell;
    const subFifthLevel = (0.12 * act1 + 0.16 * act2 + 0.20 * act3 + 0.38 * act4 + 0.08 * act5) * preSilenceCut;
    const subTriAmount = 0.18 + 0.42 * act4Swell;

    const act3Climax = bandEnvelope(t, 38.0, 44.5, 45.4, 46.5);
    const act4Organ = bandEnvelope(t, 47.0, 54.0, 61.8, 64.0);
    const padLevel =
      (0.20 * act1 +
        0.32 * act2 +
        (0.36 + 0.16 * act3Climax) * act3 +
        (0.46 + 0.18 * act4Organ) * act4 +
        0.24 * act5) *
      preSilenceCut;

    padVoiceWeights[0] = 0.95;
    padVoiceWeights[1] = 0.85;
    padVoiceWeights[2] = 0.45 + 0.45 * act2 + 0.55 * act3 + 0.5 * act4 + 0.4 * act5;
    padVoiceWeights[3] = 0.12 * act1 + 0.65 * act2 + 0.72 * act3 + 0.58 * act4 + 0.20 * act5;
    padVoiceWeights[4] = 0.25 * act1 + 0.50 * act2 + 0.75 * act3 + 0.42 * act4 + 0.65 * act5;
    padVoiceWeights[5] = 0.30 * act1 + 0.25 * act2 + 0.48 * act3 + 0.15 * act4 + 0.78 * act5;

    const padThirdFreq = lerp(92.5, 87.31, smoothstep(45.5, 48.5, t) * (1.0 - smoothstep(63.0, 65.5, t)));

    const breathLfo = 0.5 + 0.5 * Math.sin(t * 0.37);
    const cutoffHz =
      210 +
      160 * act1 +
      360 * act2 +
      (580 + 460 * act3Climax) * act3 +
      (780 + 520 * act4Organ) * act4 +
      440 * act5 +
      95 * breathLfo;
    const padCutoffF = clamp(2.0 * Math.sin((Math.PI * clamp(cutoffHz, 80, 3800)) * invSr), 0.005, 0.55);
    const padResQ = 0.72 - 0.18 * act4Organ;

    const windLevel = (0.04 * act3 + 0.14 * act4Swell + 0.03 * act5) * preSilenceCut;
    const shimmerLevel = 1.0 * preSilenceCut + 0.85 * act6;

    const ecAttack = smootherstep(76.96, 77.12, t);
    const ecSustain = 0.45 + 0.55 * Math.exp(-Math.max(0, t - 77.12) * 0.22);
    const ecTail = 1.0 - smootherstep(86.4, 89.7, t);
    const eclipseHighEnv = t >= 76.94 ? ecAttack * ecSustain * ecTail * 0.52 : 0.0;
    const eclipseLowEnv = t >= 77.2 ? smootherstep(77.25, 79.0, t) * ecTail * 0.32 : 0.0;

    const silenceReverbKill = 1.0 - smootherstep(73.4, 74.6, t) * (1.0 - smootherstep(76.85, 77.1, t));
    const reverbWet = 0.36 + 0.14 * act6;
    const reverbFeedback = (0.81 + 0.04 * act6) * (0.18 + 0.82 * silenceReverbKill);

    const subIncA = subFreqMain * invSr;
    const subIncB = subFreqBeat * invSr;
    const subIncFifth = 55.0 * invSr;
    const lfoInc = (0.14 + 0.22 * act4Swell) * invSr;
    const gravInc = (0.38 + 0.55 * act4Swell) * invSr;

    for (let v = 0; v < 6; v++) {
      const f = v === 3 ? padThirdFreq : padBaseFreqs[v];
      padIncsL[v] = f * (1 + padDetune[v]) * invSr;
      padIncsR[v] = f * (1 - padDetune[v]) * invSr;
    }

    const dampCoef = 0.28 + 0.12 * act4Swell;
    const dryMix = 1.0 - reverbWet * 0.35;
    const outGain = vacuumGate * masterFade;

    for (let i = blockStart; i < blockEnd; i++) {
      // 1. Deep Sub-Bass Tectonic Drone (32-55 Hz)
      const gravLfo = 0.85 + 0.15 * sampleTable(SINE_TABLE, phSubLfo);
      const gravPulse = 1.0 + 0.14 * act4Swell * sampleTable(SINE_TABLE, phGravBeat);
      const pm = 0.045 * act4Swell * sampleTable(SINE_TABLE, phGravBeat * 0.5);

      const sSubA = sampleTable(SINE_TABLE, phSubA + pm);
      const sSubB = sampleTable(SINE_TABLE, phSubB - pm * 0.7);
      const sSubTri = sampleTable(TRI_TABLE, phSubA);
      const sSub5 = sampleTable(SINE_TABLE, phSubFifth);

      const subCore =
        ((sSubA * 0.62 + sSubB * 0.38) * (1.0 - subTriAmount * 0.4) + sSubTri * subTriAmount * 0.55) *
        gravLfo *
        gravPulse;
      const subSigL = (subCore * subLevel + sSub5 * subFifthLevel * 0.95) * 0.78;
      const subSigR = (subCore * subLevel + sSub5 * subFifthLevel * 1.05) * 0.78;

      phSubA += subIncA; if (phSubA >= 1.0) phSubA -= 1.0;
      phSubB += subIncB; if (phSubB >= 1.0) phSubB -= 1.0;
      phSubFifth += subIncFifth; if (phSubFifth >= 1.0) phSubFifth -= 1.0;
      phSubLfo += lfoInc; if (phSubLfo >= 1.0) phSubLfo -= 1.0;
      phGravBeat += gravInc; if (phGravBeat >= 1.0) phGravBeat -= 1.0;

      // 2. Warm Evolving Harmonic Fifth Pads
      let rawPadL = 0.0;
      let rawPadR = 0.0;
      if (padLevel > 0.0002) {
        for (let v = 0; v < 6; v++) {
          const w = padVoiceWeights[v];
          if (w <= 0.001) continue;
          const tbl = v < 3 ? BRASS_TABLE : SAW_TABLE;
          const sL = sampleTable(tbl, padPhL[v]);
          const sR = sampleTable(tbl, padPhR[v]);
          rawPadL += (sL * padGainL[v] + sR * 0.25) * w;
          rawPadR += (sR * padGainR[v] + sL * 0.25) * w;
          let pL = padPhL[v] + padIncsL[v];
          if (pL >= 1.0) pL -= 1.0;
          padPhL[v] = pL;
          let pR = padPhR[v] + padIncsR[v];
          if (pR >= 1.0) pR -= 1.0;
          padPhR[v] = pR;
        }
        rawPadL *= padLevel * 0.22;
        rawPadR *= padLevel * 0.22;
      }

      // 4-pole cascaded resonant SVF lowpass filter
      const hp1L = rawPadL - lp1L_low - padResQ * lp1L_band;
      lp1L_band += padCutoffF * hp1L;
      lp1L_low += padCutoffF * lp1L_band;
      const hp2L = lp1L_low - lp2L_low - (padResQ + 0.18) * lp2L_band;
      lp2L_band += padCutoffF * hp2L;
      lp2L_low += padCutoffF * lp2L_band;

      const hp1R = rawPadR - lp1R_low - padResQ * lp1R_band;
      lp1R_band += padCutoffF * hp1R;
      lp1R_low += padCutoffF * lp1R_band;
      const hp2R = lp1R_low - lp2R_low - (padResQ + 0.18) * lp2R_band;
      lp2R_band += padCutoffF * hp2R;
      lp2R_low += padCutoffF * lp2R_band;

      // 3. Relativistic Accretion Air / Filtered Noise Texture
      let windL = 0.0;
      let windR = 0.0;
      if (windLevel > 0.0005) {
        noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
        const nL = noiseState * 4.656612873077393e-10 - 1.0;
        noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
        const nR = noiseState * 4.656612873077393e-10 - 1.0;

        const whL = nL - windL_low - 0.35 * windL_band;
        windL_band += 0.045 * whL;
        windL_low += 0.045 * windL_band;
        windL = windL_band * windLevel * 0.42;

        const whR = nR - windR_low - 0.35 * windR_band;
        windR_band += 0.045 * whR;
        windR_low += 0.045 * windR_band;
        windR = windR_band * windLevel * 0.42;
      }

      // 4. Act VI Single Resonant High Harmonic Chord (77.0s - 90.0s)
      let ecL = 0.0;
      let ecR = 0.0;
      if (eclipseHighEnv > 0.00005 || eclipseLowEnv > 0.00005) {
        for (let v = 0; v < 4; v++) {
          const sA = sampleTable(SINE_TABLE, eclipsePhA[v]);
          const sB = sampleTable(SINE_TABLE, eclipsePhB[v]);
          const tone = (sA * 0.65 + sB * 0.35) * eclipseHighEnv;
          ecL += tone * eclipseGainL[v];
          ecR += tone * eclipseGainR[v];
          let pA = eclipsePhA[v] + eclipseIncsA[v];
          if (pA >= 1.0) pA -= 1.0;
          eclipsePhA[v] = pA;
          let pB = eclipsePhB[v] + eclipseIncsB[v];
          if (pB >= 1.0) pB -= 1.0;
          eclipsePhB[v] = pB;
        }
        const sLow2 = sampleTable(SINE_TABLE, eclipsePhA[4]) * 0.72 + sampleTable(TRI_TABLE, eclipsePhB[4]) * 0.28;
        const sLow1 = sampleTable(SINE_TABLE, eclipsePhA[5]);
        const lowTone = (sLow2 * 0.68 + sLow1 * 0.42) * eclipseLowEnv;
        ecL += lowTone;
        ecR += lowTone;
        eclipsePhA[4] += eclipseIncsA[4]; if (eclipsePhA[4] >= 1.0) eclipsePhA[4] -= 1.0;
        eclipsePhB[4] += eclipseIncsB[4]; if (eclipsePhB[4] >= 1.0) eclipsePhB[4] -= 1.0;
        eclipsePhA[5] += eclipseIncsA[5]; if (eclipsePhA[5] >= 1.0) eclipsePhA[5] -= 1.0;
      }

      const wetSendL = lp2L_low + grainL[i] * shimmerLevel * 1.35 + windL + ecL * 1.15;
      const wetSendR = lp2R_low + grainR[i] * shimmerLevel * 1.35 + windR + ecR * 1.15;

      // 5. Algorithmic Stereo Cathedral Reverb (4-channel Hadamard FDN)
      const erOutL = erBufL[erIdxL];
      const erOutR = erBufR[erIdxR];
      erBufL[erIdxL] = wetSendL;
      erBufR[erIdxR] = wetSendR;
      if (++erIdxL >= erLenL) erIdxL = 0;
      if (++erIdxR >= erLenR) erIdxR = 0;

      const r0 = dBuf0[dIdx0];
      const r1 = dBuf1[dIdx1];
      const r2 = dBuf2[dIdx2];
      const r3 = dBuf3[dIdx3];

      damp0 += dampCoef * (r0 - damp0);
      damp1 += dampCoef * (r1 - damp1);
      damp2 += dampCoef * (r2 - damp2);
      damp3 += dampCoef * (r3 - damp3);

      const h0 = 0.5 * (damp0 + damp1 + damp2 + damp3);
      const h1 = 0.5 * (damp0 - damp1 + damp2 - damp3);
      const h2 = 0.5 * (damp0 + damp1 - damp2 - damp3);
      const h3 = 0.5 * (damp0 - damp1 - damp2 + damp3);

      const inL = wetSendL * 0.45 + erOutR * 0.25;
      const inR = wetSendR * 0.45 + erOutL * 0.25;

      dBuf0[dIdx0] = inL + h0 * reverbFeedback;
      dBuf1[dIdx1] = inR + h1 * reverbFeedback;
      dBuf2[dIdx2] = inL * 0.7 - inR * 0.3 + h2 * reverbFeedback;
      dBuf3[dIdx3] = inR * 0.7 - inL * 0.3 + h3 * reverbFeedback;

      if (++dIdx0 >= delayLen0) dIdx0 = 0;
      if (++dIdx1 >= delayLen1) dIdx1 = 0;
      if (++dIdx2 >= delayLen2) dIdx2 = 0;
      if (++dIdx3 >= delayLen3) dIdx3 = 0;

      const revL = (r0 + r2) * 0.42 + erOutL * 0.16;
      const revR = (r1 + r3) * 0.42 + erOutR * 0.16;

      // Subtle near-vacuum cosmic breath during 74.5-77.0s
      const vacBreath = vacuumBreathAmp * sSubA;

      const outL = (subSigL + wetSendL * dryMix + revL * reverbWet) * outGain + vacBreath;
      const outR = (subSigR + wetSendR * dryMix + revR * reverbWet) * outGain + vacBreath;

      const dcL = outL - dcPrevInL + dcR * dcPrevOutL;
      dcPrevInL = outL;
      dcPrevOutL = dcL;

      const dcRVal = outR - dcPrevInR + dcR * dcPrevOutR;
      dcPrevInR = outR;
      dcPrevOutR = dcRVal;

      left[i] = Math.tanh(dcL * 0.92);
      right[i] = Math.tanh(dcRVal * 0.92);
    }
  }

  // --- Step 3: Exact Peak Normalization strictly to -1.5 dBFS (zero clipping!) ---
  let peak = 0.0;
  for (let i = 0; i < totalSamples; i++) {
    const aL = Math.abs(left[i]);
    const aR = Math.abs(right[i]);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }

  const targetPeak = Math.pow(10, TARGET_PEAK_DBFS / 20); // ~0.841395
  if (peak > 1e-9) {
    const normGain = targetPeak / peak;
    for (let i = 0; i < totalSamples; i++) {
      left[i] *= normGain;
      right[i] *= normGain;
    }
  }

  return { left, right, sampleRate, duration };
}

/**
 * Encode stereo Float32Array PCM into a standard 24-bit signed little-endian PCM WAV Uint8Array.
 */
export function encodeWav24Bit(left, right, sampleRate = 48000) {
  const numFrames = Math.min(left.length, right.length);
  const numChannels = 2;
  const bitsPerSample = 24;
  const bytesPerSample = 3;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);

  function writeAscii(offset, str) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const scale = 8388607; // 2^23 - 1
  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const sL = clamp(left[i], -1.0, 1.0);
    const vL = Math.round(sL * scale);
    out[offset++] = vL & 0xff;
    out[offset++] = (vL >> 8) & 0xff;
    out[offset++] = (vL >> 16) & 0xff;

    const sR = clamp(right[i], -1.0, 1.0);
    const vR = Math.round(sR * scale);
    out[offset++] = vR & 0xff;
    out[offset++] = (vR >> 8) & 0xff;
    out[offset++] = (vR >> 16) & 0xff;
  }

  return out;
}

/**
 * Compute detailed audio mastering & dynamic-range telemetry.
 */
export function analyzeAudioMetrics(left, right, sampleRate = 48000) {
  const n = Math.min(left.length, right.length);
  let peakLinear = 0;
  let sumSq = 0;
  let clippingSamples = 0;

  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > peakLinear) peakLinear = al;
    if (ar > peakLinear) peakLinear = ar;
    if (al >= 0.999) clippingSamples++;
    if (ar >= 0.999) clippingSamples++;
    sumSq += l * l + r * r;
  }

  const toDbfs = (val) => (val <= 1e-12 ? -120.0 : 20.0 * Math.log10(val));
  const peakDbfs = Number(toDbfs(peakLinear).toFixed(3));
  const rmsLinear = Math.sqrt(sumSq / Math.max(1, n * 2));
  const rmsDbfs = Number(toDbfs(rmsLinear).toFixed(3));

  function windowRmsDbfs(startSec, endSec) {
    const s0 = clamp(Math.floor(startSec * sampleRate), 0, n);
    const s1 = clamp(Math.floor(endSec * sampleRate), 0, n);
    if (s1 <= s0) return -120.0;
    let acc = 0;
    for (let i = s0; i < s1; i++) {
      acc += left[i] * left[i] + right[i] * right[i];
    }
    const rms = Math.sqrt(acc / ((s1 - s0) * 2));
    return Number(toDbfs(rms).toFixed(3));
  }

  // Core of the 74.5s - 77.0s deliberate vacuum silence window
  const silenceDipDbfs = windowRmsDbfs(74.8, 76.8);
  const actRmsDbfs = {};
  for (const act of ACT_WINDOWS) {
    actRmsDbfs[act.id] = windowRmsDbfs(act.start, act.end);
  }
  const silenceDropDb = Number((rmsDbfs - silenceDipDbfs).toFixed(3));

  return {
    peakLinear: Number(peakLinear.toFixed(6)),
    peakDbfs,
    rmsDbfs,
    clippingSamples,
    silenceDipDbfs,
    silenceDropDb,
    actRmsDbfs,
  };
}

/**
 * Browser Web Audio API player backed by the deterministic synthesized PCM buffer,
 * providing sample-accurate live playback, seeking, pause, and mute synced to the visual timeline.
 */
export class UniverseAudioPlayer {
  constructor(duration = AUDIO_DURATION) {
    this.duration = duration;
    this.ctx = null;
    this.gainNode = null;
    this.audioBuffer = null;
    this.sourceNode = null;
    this.isPlaying = false;
    this.isMuted = false;
    this.volume = 0.92;
    this.offsetTime = 0;
    this.startContextTime = 0;
    this._readyPromise = null;
  }

  async init() {
    if (this.audioBuffer) return;
    if (this._readyPromise) return this._readyPromise;

    this._readyPromise = (async () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.isMuted ? 0 : this.volume;
      this.gainNode.connect(this.ctx.destination);

      // Synthesize at native sample rate (or 48000 Hz) so zero resampling artifacts occur
      const sr = this.ctx.sampleRate || 48000;
      const pcm = synthesizeSoundtrackPCM(sr, this.duration);
      const buffer = this.ctx.createBuffer(2, pcm.left.length, sr);
      buffer.copyToChannel(pcm.left, 0);
      buffer.copyToChannel(pcm.right, 1);
      this.audioBuffer = buffer;
    })();

    return this._readyPromise;
  }

  _stopSource() {
    if (this.sourceNode) {
      try {
        this.sourceNode.onended = null;
        this.sourceNode.stop();
        this.sourceNode.disconnect();
      } catch {
        // Ignore already-stopped source errors
      }
      this.sourceNode = null;
    }
  }

  async play(atTime = this.offsetTime) {
    await this.init();
    if (!this.ctx || !this.audioBuffer) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this._stopSource();

    const clamped = clamp(atTime, 0, Math.max(0, this.duration - 0.01));
    const src = this.ctx.createBufferSource();
    src.buffer = this.audioBuffer;
    src.connect(this.gainNode);

    const now = this.ctx.currentTime;
    this.gainNode.gain.cancelScheduledValues(now);
    this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
    this.gainNode.gain.linearRampToValueAtTime(this.isMuted ? 0 : this.volume, now + 0.02);

    src.start(now, clamped);
    this.sourceNode = src;
    this.offsetTime = clamped;
    this.startContextTime = now;
    this.isPlaying = true;
  }

  pause() {
    if (!this.isPlaying) return;
    this.offsetTime = this.getCurrentTime();
    if (this.ctx && this.gainNode) {
      const now = this.ctx.currentTime;
      this.gainNode.gain.cancelScheduledValues(now);
      this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
      this.gainNode.gain.linearRampToValueAtTime(0.0, now + 0.015);
    }
    this._stopSource();
    this.isPlaying = false;
  }

  seek(timeSec) {
    const clamped = clamp(timeSec, 0, this.duration);
    this.offsetTime = clamped;
    if (this.isPlaying) {
      this.play(clamped);
    }
  }

  setMuted(muted) {
    this.isMuted = Boolean(muted);
    if (this.ctx && this.gainNode) {
      const now = this.ctx.currentTime;
      this.gainNode.gain.cancelScheduledValues(now);
      this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
      this.gainNode.gain.linearRampToValueAtTime(this.isMuted ? 0 : this.volume, now + 0.025);
    }
  }

  getCurrentTime() {
    if (!this.isPlaying || !this.ctx) {
      return this.offsetTime;
    }
    return clamp(this.offsetTime + (this.ctx.currentTime - this.startContextTime), 0, this.duration);
  }

  dispose() {
    this._stopSource();
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
    }
    this.audioBuffer = null;
    this.gainNode = null;
  }
}
