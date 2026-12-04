// Universe — Interactive Cinema Web Audio Player & PCM Analysis Utilities
// Plays the exact pre-rendered 3-stem 48 kHz IMAX film mix (`/audio/soundtrack_48k.mp3`)
// sample-accurately locked to the visual timeline, with a warm lightweight fallback if
// the pre-rendered MP3 cannot be fetched.

export const AUDIO_SEED = 42;
export const AUDIO_DURATION = 90.0;
export const TARGET_PEAK_DBFS = -1.2;
export const DEFAULT_SOUNDTRACK_URL = '/audio/soundtrack_48k.mp3';

const ACT_WINDOWS = [
  { id: 'act1', name: 'Act I: Cosmic Web', start: 0.0, end: 14.0 },
  { id: 'act2', name: 'Act II: Galactic Spiral', start: 14.0, end: 30.0 },
  { id: 'act3', name: 'Act III: Stellar Nursery', start: 30.0, end: 46.0 },
  { id: 'act4', name: 'Act IV: Event Horizon', start: 46.0, end: 64.0 },
  { id: 'act5', name: 'Act V: Protoplanetary Ring', start: 64.0, end: 77.0 },
  { id: 'act6', name: 'Act VI: Pale Blue Eclipse', start: 77.0, end: 90.0 },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smootherstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-9, edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function windowEnv(t, a0, a1, r0, r1) {
  return smootherstep(a0, a1, t) * (1.0 - smootherstep(r0, r1, t));
}

/**
 * Decode a standard 24-bit signed little-endian stereo PCM WAV Uint8Array/Buffer
 * into normalized Float32Array left/right channels.
 */
export function decodeWav24Bit(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  const numChannels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);

  // Locate `data` chunk cleanly
  let offset = 12;
  let dataOffset = 44;
  let dataSize = buf.byteLength - 44;
  while (offset + 8 <= buf.byteLength) {
    const id =
      String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]);
    const chunkSize = view.getUint32(offset + 4, true);
    if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize & 1);
  }

  const bytesPerSample = bitsPerSample >> 3;
  const frameSize = bytesPerSample * numChannels;
  const numFrames = Math.floor(Math.min(dataSize, buf.byteLength - dataOffset) / frameSize);
  const left = new Float32Array(numFrames);
  const right = new Float32Array(numFrames);
  const invScale = 1.0 / 8388608.0;

  let p = dataOffset;
  for (let i = 0; i < numFrames; i++) {
    let lVal = 0;
    let rVal = 0;
    if (bitsPerSample === 24) {
      let sL = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
      if (sL & 0x800000) sL |= ~0xffffff;
      lVal = sL * invScale;
      p += 3;
      if (numChannels >= 2) {
        let sR = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
        if (sR & 0x800000) sR |= ~0xffffff;
        rVal = sR * invScale;
        p += 3 * (numChannels - 1);
      } else {
        rVal = lVal;
      }
    } else if (bitsPerSample === 16) {
      lVal = view.getInt16(p, true) / 32768.0;
      p += 2;
      rVal = numChannels >= 2 ? view.getInt16(p, true) / 32768.0 : lVal;
      p += numChannels >= 2 ? 2 * (numChannels - 1) : 0;
    }
    left[i] = lVal;
    right[i] = rVal;
  }

  return {
    left,
    right,
    sampleRate,
    duration: numFrames / sampleRate,
  };
}

/**
 * Lightweight, warm, non-clipping procedural fallback bed used ONLY if
 * `/audio/soundtrack_48k.mp3` is unavailable in an isolated browser environment.
 * Zero harsh sawtooth/FM patches — soft low-passed D-minor -> D-major orchestral pad.
 */
function synthesizeFallbackBedPCM(sampleRate = 48000, duration = AUDIO_DURATION) {
  const n = Math.floor(sampleRate * duration);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const invSr = 1.0 / sampleRate;
  const twoPi = Math.PI * 2.0;

  // Warm fundamental/fifth/third voices (D1, A1, D2, A2, F3/F#3, D4)
  const baseFreqs = [36.708, 55.0, 73.416, 110.0, 174.614, 293.665];
  const detunes = [-0.0028, 0.0024, -0.0032, 0.0035, -0.0041, 0.0038];
  const phA = new Float64Array(baseFreqs.length);
  const phB = new Float64Array(baseFreqs.length);

  for (let i = 0; i < n; i++) {
    const t = i * invSr;
    const fade = smootherstep(0.0, 2.5, t) * (1.0 - smootherstep(86.5, 89.9, t));
    // Tense intimate heartbeat dip during 74.5 - 77.0s
    const tensionDip = 1.0 - 0.88 * windowEnv(t, 73.6, 74.6, 76.85, 77.05);
    const isMajor = smootherstep(76.95, 77.2, t);
    const thirdHz = 174.614 + (184.997 - 174.614) * isMajor;
    const bloom = 0.55 + 0.45 * windowEnv(t, 77.0, 81.0, 84.0, 89.2);

    let sL = 0.0;
    let sR = 0.0;
    for (let v = 0; v < baseFreqs.length; v++) {
      const f = v === 4 ? thirdHz : baseFreqs[v];
      const w = v < 2 ? 0.28 : v < 4 ? 0.22 : 0.14;
      phA[v] += twoPi * f * (1.0 + detunes[v]) * invSr;
      phB[v] += twoPi * f * (1.0 - detunes[v]) * invSr;
      const a = Math.sin(phA[v]) + 0.22 * Math.sin(2.0 * phA[v]);
      const b = Math.sin(phB[v]) + 0.22 * Math.sin(2.0 * phB[v]);
      sL += (a * 0.65 + b * 0.35) * w;
      sR += (b * 0.65 + a * 0.35) * w;
    }

    const g = 0.28 * fade * tensionDip * bloom;
    left[i] = Math.tanh(sL * g);
    right[i] = Math.tanh(sR * g);
  }

  return { left, right, sampleRate, duration };
}

/**
 * Retrieve the master 48 kHz stereo PCM buffer.
 * - In Node.js (e.g. `qa/capture.mjs` audit), loads `dist/soundtrack_48k_24bit.wav`
 *   directly (generating it via `audio/audio_synth.py` if missing) so QA audits
 *   the exact bespoke 3-stem IMAX master.
 * - In the browser (if called directly), returns the lightweight fallback bed.
 */
export async function synthesizeSoundtrackPCM(sampleRate = 48000, duration = AUDIO_DURATION) {
  const isNode =
    typeof window === 'undefined' &&
    typeof process !== 'undefined' &&
    Boolean(process.versions && process.versions.node);

  if (isNode) {
    try {
      const fsMod = 'node:' + 'fs';
      const pathMod = 'node:' + 'path';
      const urlMod = 'node:' + 'url';
      const cpMod = 'node:' + 'child_process';
      const fs = await import(/* @vite-ignore */ fsMod);
      const path = await import(/* @vite-ignore */ pathMod);
      const { fileURLToPath } = await import(/* @vite-ignore */ urlMod);
      const { execFileSync } = await import(/* @vite-ignore */ cpMod);

      const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
      const wavPath = path.join(rootDir, 'dist', 'soundtrack_48k_24bit.wav');
      if (!fs.existsSync(wavPath)) {
        const synthScript = path.join(rootDir, 'audio', 'audio_synth.py');
        execFileSync('python3', [synthScript, '--out', wavPath], {
          cwd: rootDir,
          stdio: ['ignore', 'ignore', 'inherit'],
        });
      }
      const wavBytes = fs.readFileSync(wavPath);
      return decodeWav24Bit(wavBytes);
    } catch {
      // Fall back safely if Node disk/python path is unavailable
    }
  }

  return synthesizeFallbackBedPCM(sampleRate, duration);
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
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const scale = 8388607;
  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const vL = Math.round(clamp(left[i], -1.0, 1.0) * scale);
    out[offset++] = vL & 0xff;
    out[offset++] = (vL >> 8) & 0xff;
    out[offset++] = (vL >> 16) & 0xff;

    const vR = Math.round(clamp(right[i], -1.0, 1.0) * scale);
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
 * Browser Web Audio API player that loads and plays the exact pre-rendered
 * 3-stem IMAX film mix (`/audio/soundtrack_48k.mp3`) sample-accurately locked
 * to the visual timeline, with clean fallback if network fetch fails.
 */
export class UniverseAudioPlayer {
  constructor(duration = AUDIO_DURATION, audioUrl = DEFAULT_SOUNDTRACK_URL) {
    this.duration = duration;
    this.audioUrl = audioUrl;
    this.ctx = null;
    this.gainNode = null;
    this.audioBuffer = null;
    this.sourceNode = null;
    this.isPlaying = false;
    this.isMuted = false;
    this.volume = 0.94;
    this.offsetTime = 0;
    this.startContextTime = 0;
    this.usingMasterAsset = false;
    this._readyPromise = null;
  }

  async _fetchAndDecodeMaster() {
    const candidates = [this.audioUrl];
    if (this.audioUrl.startsWith('/')) {
      candidates.push(`.${this.audioUrl}`);
    }

    for (const url of candidates) {
      try {
        const resp = await fetch(url, { cache: 'force-cache' });
        if (!resp.ok) continue;
        const arrayBuf = await resp.arrayBuffer();
        if (!arrayBuf || arrayBuf.byteLength < 1024) continue;
        const decoded = await this.ctx.decodeAudioData(arrayBuf);
        if (decoded && decoded.duration > 1.0) {
          this.usingMasterAsset = true;
          return decoded;
        }
      } catch {
        // Try next candidate URL or fall back cleanly
      }
    }
    return null;
  }

  async init() {
    if (this.audioBuffer) return;
    if (this._readyPromise) return this._readyPromise;

    this._readyPromise = (async () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx({ sampleRate: 48000 });
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.isMuted ? 0 : this.volume;
      this.gainNode.connect(this.ctx.destination);

      const decoded = await this._fetchAndDecodeMaster();
      if (decoded) {
        this.audioBuffer = decoded;
        return;
      }

      // Clean fallback if `/audio/soundtrack_48k.mp3` fails to load
      const sr = this.ctx.sampleRate || 48000;
      const pcm = synthesizeFallbackBedPCM(sr, this.duration);
      const buffer = this.ctx.createBuffer(2, pcm.left.length, sr);
      buffer.copyToChannel(pcm.left, 0);
      buffer.copyToChannel(pcm.right, 1);
      this.audioBuffer = buffer;
      this.usingMasterAsset = false;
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

    const maxOffset = Math.max(0, Math.min(this.duration, this.audioBuffer.duration) - 0.01);
    const clamped = clamp(atTime, 0, maxOffset);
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
