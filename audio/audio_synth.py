#!/usr/bin/env python3
"""
Universe — Bespoke 3-Stem IMAX Film Mix Synthesizer & Mastering Engine
======================================================================
Generates a deterministic (SEED = 42), 90.000-second, 48 kHz / 24-bit stereo
PCM WAV master + 3 individual stems + 320 kbps browser MP3 playback parity.

Stems:
  1. Stem 1 — Cinematic Score (D Minor -> D Major emotional arc)
     - 7-9 voice micro-detuned unison bowed strings & warm brass/pipe organ
     - Time-varying zero-phase 24 dB/oct low-pass filter envelopes
     - Warm asymmetric analog tape saturation
     - Descending 6-octave Shepard-tone gravitational tension bend (Act IV)
     - Intimate dark felt-hammered piano & glass overtones (Act V)
     - Tense intimate heartbeat & suspended breath (74.5s - 77.0s)
     - Wide-voicing D-major bloom at 77.0s -> 6-second velvet-noise FFT
       cathedral convolution reverb decaying into pure silence at 90.0s
     - Optional drop-in override: if `audio/score_stem.wav` exists, loads,
       resamples to 48 kHz stereo, trims/pads to 90.0s, and mixes under
       Stem 2 & Stem 3 through the full mastering chain.
  2. Stem 2 — Frame-Accurate Cinematic SFX & Transition Foley
     - 5 continuous transition reverse-reverb risers & sub-booms
       (12.5s, 29.0s, 45.0s, 62.5s, 77.0s)
     - Act III solar wind shimmer (34.0s - 45.0s)
     - Act IV relativistic time-dilating gravitational heartbeat +
       L->R Doppler plasma wind sweep (46.0s - 63.0s)
     - Act V stereo Doppler boulder whooshes (7 staggered pass-bys) +
       delicate crystalline ice-shimmer transients (62.5s - 74.5s)
     - Act VI diamond-ring eclipse solar-flare ignition swell (76.9s - 79.0s)
  3. Stem 3 — Mono-Centered Sub-Bass (28-65 Hz) & Sidechain Ducking
     - Pure phase-coherent mono sub tracking harmonic root
     - Smooth -3.5 dB / 180 ms sidechain ducking triggered by Stem 2 impacts

Mastering:
  - 22 Hz 24 dB/oct subsonic high-pass
  - 280 Hz -2.5 dB (Q=1.2) low-mid mud dip
  - 10 kHz +1.5 dB analog air high-shelf
  - 4x oversampled soft-knee true-peak brickwall limiter (<= -1.1 dBTP)
  - Iterative EBU R128 loudness verification via FFmpeg targeting -14.0 LUFS
    with LRA > 9.5 LU and True Peak <= -1.0 dBTP.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from scipy import ndimage, signal

SEED = 42
SR = 48000
DURATION = 90.0
N_SAMPLES = int(round(SR * DURATION))  # 4,320,000 samples exact

ROOT_DIR = Path(__file__).resolve().parent.parent

# Equal-temperament note frequencies (A4 = 440.0 Hz)
NOTES: Dict[str, float] = {
    "C1": 32.7032,
    "Db1": 34.6478,
    "D1": 36.7081,
    "Eb1": 38.8909,
    "E1": 41.2034,
    "F1": 43.6535,
    "G1": 48.9994,
    "A1": 55.0000,
    "Bb1": 58.2705,
    "C2": 65.4064,
    "D2": 73.4162,
    "Eb2": 77.7817,
    "E2": 82.4069,
    "F2": 87.3071,
    "F#2": 92.4986,
    "G2": 97.9989,
    "A2": 110.0000,
    "Bb2": 116.5409,
    "C3": 130.8128,
    "C#3": 138.5913,
    "D3": 146.8324,
    "Eb3": 155.5635,
    "E3": 164.8138,
    "F3": 174.6141,
    "F#3": 184.9972,
    "G3": 195.9977,
    "A3": 220.0000,
    "Bb3": 233.0819,
    "C4": 261.6256,
    "D4": 293.6648,
    "E4": 329.6276,
    "F4": 349.2282,
    "F#4": 369.9944,
    "G4": 391.9954,
    "A4": 440.0000,
    "Bb4": 466.1638,
    "C5": 523.2511,
    "D5": 587.3295,
    "E5": 659.2551,
    "F5": 698.4565,
    "F#5": 739.9888,
    "A5": 880.0000,
}

TRANSITION_CENTERS = [12.5, 29.0, 45.0, 62.5, 77.0]


def log(msg: str) -> None:
    print(f"[audio_synth] {msg}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# Smooth Envelopes & Utility DSP
# ---------------------------------------------------------------------------

def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    u = np.clip((x - e0) / max(1e-9, (e1 - e0)), 0.0, 1.0)
    return u * u * (3.0 - 2.0 * u)


def smootherstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    u = np.clip((x - e0) / max(1e-9, (e1 - e0)), 0.0, 1.0)
    return u * u * u * (u * (u * 6.0 - 15.0) + 10.0)


def window_env(t: np.ndarray, a0: float, a1: float, r0: float, r1: float) -> np.ndarray:
    return smootherstep(a0, a1, t) * (1.0 - smootherstep(r0, r1, t))


def constant_power_pan(pan: float | np.ndarray) -> Tuple[np.ndarray | float, np.ndarray | float]:
    """Constant-power stereo panning for pan in [-1, +1]."""
    p = np.clip(pan, -1.0, 1.0)
    angle = (p + 1.0) * (math.pi * 0.25)
    return np.cos(angle), np.sin(angle)


def pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    """Exact 1/f spectral pink noise via FFT shaping."""
    w = rng.standard_normal(n)
    spec = np.fft.rfft(w)
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    scale = np.ones_like(freqs)
    nz = freqs > 0.0
    scale[nz] = 1.0 / np.sqrt(np.maximum(freqs[nz], 15.0))
    scale[0] = 0.0
    y = np.fft.irfft(spec * scale, n=n)
    std = np.std(y)
    return (y / max(std, 1e-12)).astype(np.float64)


def brown_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    """Exact 1/f^2 warm brown noise with clean high-pass above 20 Hz."""
    w = rng.standard_normal(n)
    spec = np.fft.rfft(w)
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    scale = np.zeros_like(freqs)
    nz = freqs >= 18.0
    scale[nz] = 1.0 / np.maximum(freqs[nz], 20.0)
    y = np.fft.irfft(spec * scale, n=n)
    std = np.std(y)
    return (y / max(std, 1e-12)).astype(np.float64)


def tape_saturate(stereo: np.ndarray, drive: float = 1.45, asym: float = 0.08) -> np.ndarray:
    """Warm asymmetric analog tape saturation with subtle even harmonics + DC block."""
    x = stereo.astype(np.float64, copy=False)
    driven = drive * (x + asym * (x * x))
    y = (np.tanh(driven) - math.tanh(0.0)) / drive
    # Clean 16 Hz DC block
    sos_dc = signal.butter(2, 16.0 / (SR * 0.5), btype="high", output="sos")
    return signal.sosfilt(sos_dc, y, axis=0)


def time_varying_lpf_24db(
    stereo: np.ndarray,
    cutoff_hz: np.ndarray,
    f_min: float = 110.0,
    f_max: float = 12000.0,
    n_bands: int = 16,
) -> np.ndarray:
    """
    Sample-accurate, click-free time-varying 4-pole (24 dB/oct) zero-phase
    Butterworth low-pass filter via log-spaced `sosfiltfilt` bank crossfade.

    Because `sosfiltfilt(butter(2, fc))` has exact 24 dB/oct slope AND 0.0 deg
    phase shift at every frequency for every cutoff `fc`, crossfading adjacent
    filter outputs per sample produces zero comb-filtering and zero zipper noise.
    """
    n = stereo.shape[0]
    if n < 32:
        return stereo.copy()

    grid = np.geomspace(f_min, min(f_max, SR * 0.44), n_bands)
    log_grid = np.log2(grid)
    fc_clipped = np.clip(cutoff_hz, grid[0], grid[-1])
    log_fc = np.log2(fc_clipped)

    # Fractional index in [0, n_bands - 1]
    step = log_grid[1] - log_grid[0]
    u = np.clip((log_fc - log_grid[0]) / step, 0.0, n_bands - 1.000001)
    idx0 = np.floor(u).astype(np.int32)
    frac = (u - idx0).astype(np.float64)

    # Determine only active bands needed for this segment (huge speedup!)
    active_bands = sorted(set(idx0.tolist()) | set((idx0 + 1).tolist()))
    filtered: Dict[int, np.ndarray] = {}
    padlen = min(n - 1, 150)
    for b in active_bands:
        fc = float(grid[b])
        if fc >= SR * 0.43:
            filtered[b] = stereo
        else:
            sos = signal.butter(2, fc / (SR * 0.5), btype="low", output="sos")
            filtered[b] = signal.sosfiltfilt(sos, stereo, axis=0, padlen=padlen)

    out = np.zeros_like(stereo, dtype=np.float64)
    for b in active_bands:
        m0 = idx0 == b
        if np.any(m0):
            w0 = (1.0 - frac[m0])[:, None]
            out[m0] += filtered[b][m0] * w0
        m1 = (idx0 + 1) == b
        if np.any(m1):
            w1 = frac[m1][:, None]
            out[m1] += filtered[b][m1] * w1
    return out


def biquad_peaking(fc: float, gain_db: float, q: float, sr: int = SR) -> Tuple[np.ndarray, np.ndarray]:
    """RBJ Audio EQ Cookbook peaking EQ biquad."""
    A = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / sr
    alpha = math.sin(w0) / (2.0 * q)
    cos_w0 = math.cos(w0)
    b0 = 1.0 + alpha * A
    b1 = -2.0 * cos_w0
    b2 = 1.0 - alpha * A
    a0 = 1.0 + alpha / A
    a1 = -2.0 * cos_w0
    a2 = 1.0 - alpha / A
    return np.array([b0 / a0, b1 / a0, b2 / a0]), np.array([1.0, a1 / a0, a2 / a0])


def biquad_high_shelf(fc: float, gain_db: float, slope: float = 0.707, sr: int = SR) -> Tuple[np.ndarray, np.ndarray]:
    """RBJ Audio EQ Cookbook high-shelf biquad."""
    A = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / sr
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 * 0.5 * math.sqrt((A + 1.0 / A) * (1.0 / slope - 1.0) + 2.0)
    two_sqrtA_alpha = 2.0 * math.sqrt(A) * alpha
    b0 = A * ((A + 1.0) + (A - 1.0) * cos_w0 + two_sqrtA_alpha)
    b1 = -2.0 * A * ((A - 1.0) + (A + 1.0) * cos_w0)
    b2 = A * ((A + 1.0) + (A - 1.0) * cos_w0 - two_sqrtA_alpha)
    a0 = (A + 1.0) - (A - 1.0) * cos_w0 + two_sqrtA_alpha
    a1 = 2.0 * ((A - 1.0) - (A + 1.0) * cos_w0)
    a2 = (A + 1.0) - (A - 1.0) * cos_w0 - two_sqrtA_alpha
    return np.array([b0 / a0, b1 / a0, b2 / a0]), np.array([1.0, a1 / a0, a2 / a0])


# ---------------------------------------------------------------------------
# Acoustic Instrument Synthesizers (Zero Generic Synth Patches!)
# ---------------------------------------------------------------------------

def _string_harmonic_weights(f0: float, max_h: int = 16, bright: float = 1.0) -> np.ndarray:
    """
    Physically inspired bowed cello/violin harmonic weights with Helmholtz &
    wooden body formant resonances (never a raw sawtooth!).
    """
    ks = np.arange(1, max_h + 1, dtype=np.float64)
    freqs = f0 * ks
    # Natural bowed string roll-off
    w = 1.0 / (ks ** (1.38 - 0.14 * np.clip(bright, 0.0, 1.5)))
    # Wooden body formants (air cavity ~250 Hz, main wood ~560 Hz, bridge ~2100 Hz)
    formant = (
        1.0
        + 0.42 * np.exp(-0.5 * ((freqs - 250.0) / 110.0) ** 2)
        + 0.34 * np.exp(-0.5 * ((freqs - 580.0) / 220.0) ** 2)
        + 0.16 * bright * np.exp(-0.5 * ((freqs - 2100.0) / 650.0) ** 2)
    )
    # Soft Nyquist anti-alias roll-off above 12 kHz
    nyq_roll = 1.0 / (1.0 + (freqs / 11500.0) ** 4)
    w = w * formant * nyq_roll
    w[freqs >= SR * 0.44] = 0.0
    norm = math.sqrt(float(np.sum(w * w)))
    return w / max(norm, 1e-9)


def _brass_organ_harmonic_weights(
    f0: float, mode: str = "horn", max_h: int = 12
) -> np.ndarray:
    """
    Warm orchestral French horn, low trombone/tuba, or cathedral pipe organ
    harmonic recipe — rich fundamental/2nd/3rd, mellow upper roll-off.
    """
    ks = np.arange(1, max_h + 1, dtype=np.float64)
    freqs = f0 * ks
    if mode == "organ":
        # 16' Principal + 8' Diapason + soft 4' Flute + gentle 2-2/3' Nazard
        base = np.array([1.00, 0.82, 0.46, 0.52, 0.20, 0.24, 0.09, 0.13, 0.05, 0.04, 0.025, 0.018])
        w = base[:max_h].copy()
        w *= 1.0 / (1.0 + (freqs / 2800.0) ** 3)
    elif mode == "dark_organ":
        # Deep Interstellar cathedral pedal pipe organ + low tubas (< 1.2 kHz)
        base = np.array([1.00, 0.78, 0.42, 0.36, 0.16, 0.14, 0.06, 0.06, 0.025, 0.02, 0.01, 0.008])
        w = base[:max_h].copy()
        w *= 1.0 / (1.0 + (freqs / 950.0) ** 4)
    else:
        # Warm orchestral French horn ensemble
        base = np.array([1.00, 0.86, 0.62, 0.40, 0.24, 0.14, 0.08, 0.05, 0.03, 0.018, 0.01, 0.006])
        w = base[:max_h].copy()
        # Bell formant around 380-750 Hz
        w *= 1.0 + 0.35 * np.exp(-0.5 * ((freqs - 520.0) / 260.0) ** 2)
        w *= 1.0 / (1.0 + (freqs / 4200.0) ** 3)

    w[freqs >= SR * 0.44] = 0.0
    norm = math.sqrt(float(np.sum(w * w)))
    return w / max(norm, 1e-9)


def add_unison_note(
    bus: np.ndarray,
    t_start: float,
    t_end: float,
    freq: float,
    amp: float,
    rng: np.random.Generator,
    *,
    n_voices: int = 9,
    detune_cents: float = 10.5,
    pan_center: float = 0.0,
    pan_width: float = 0.75,
    atk: float = 1.4,
    rel: float = 1.8,
    timbre: str = "strings",
    bright: float = 1.0,
    vibrato_depth_cents: float = 5.0,
    rosin_level: float = 0.028,
) -> None:
    """
    Synthesize a single lush 7-9 voice unison orchestral note directly into
    the active time slice of `bus` (shape [N_SAMPLES, 2]).
    """
    i0 = max(0, int(round(t_start * SR)))
    i1 = min(N_SAMPLES, int(round(t_end * SR)))
    n = i1 - i0
    if n < 64 or amp <= 1e-7:
        return

    t_local = np.arange(n, dtype=np.float64) / SR
    dur = n / SR

    # Bowed/breath amplitude envelope with organic slow swell
    atk_s = min(atk, dur * 0.48)
    rel_s = min(rel, dur * 0.48)
    env = smootherstep(0.0, max(0.02, atk_s), t_local) * (
        1.0 - smootherstep(max(0.0, dur - rel_s), dur, t_local)
    )
    # Gentle organic musical breathing swell across sustained notes
    breath_rate = 0.18 + 0.14 * rng.random()
    breath_ph = rng.random() * 2.0 * math.pi
    env *= 0.90 + 0.10 * np.sin(2.0 * math.pi * breath_rate * t_local + breath_ph)

    if timbre == "strings":
        h_weights = _string_harmonic_weights(freq, max_h=15, bright=bright)
    elif timbre == "glass_strings":
        # Ethereal sul tasto high string harmonics (airy, delicate, pure)
        ks = np.arange(1, 7, dtype=np.float64)
        h_weights = np.array([1.0, 0.34, 0.16, 0.08, 0.04, 0.02])
        h_weights[freq * ks >= SR * 0.42] = 0.0
        h_weights /= math.sqrt(float(np.sum(h_weights ** 2)))
    elif timbre in ("horn", "organ", "dark_organ"):
        h_weights = _brass_organ_harmonic_weights(freq, mode=timbre, max_h=12)
    else:
        h_weights = _string_harmonic_weights(freq, max_h=12, bright=bright)

    active_k = np.nonzero(h_weights > 1e-4)[0] + 1
    active_w = h_weights[active_k - 1]

    # Symmetric micro-detuned voice spreads across [-detune_cents, +detune_cents]
    if n_voices == 1:
        cents_grid = np.array([0.0])
        pan_grid = np.array([pan_center])
    else:
        base_lin = np.linspace(-1.0, 1.0, n_voices)
        jitter = rng.uniform(-0.07, 0.07, size=n_voices)
        cents_grid = np.clip(base_lin + jitter, -1.05, 1.05) * detune_cents
        # Alternate L/R slightly shuffled for lush orchestral width
        pan_order = np.linspace(-1.0, 1.0, n_voices)
        rng.shuffle(pan_order)
        pan_grid = np.clip(pan_center + pan_order * pan_width, -0.95, 0.95)

    note_l = np.zeros(n, dtype=np.float64)
    note_r = np.zeros(n, dtype=np.float64)
    voice_scale = amp / math.sqrt(float(n_voices))

    # Delayed vibrato onset envelope (real players lean into vibrato after attack)
    vib_env = smootherstep(min(0.4, atk_s * 0.5), min(1.8, atk_s + 0.8), t_local)

    # Build exact 4096-point phase axis once for per-voice band-limited wavetables
    tbl_size = 4096
    tbl_theta = np.linspace(0.0, 2.0 * math.pi, tbl_size, endpoint=False, dtype=np.float64)
    inv_two_pi_tbl = tbl_size / (2.0 * math.pi)

    for v in range(n_voices):
        f_v = freq * (2.0 ** (cents_grid[v] / 1200.0))
        # Slow organic pitch drift (0.18 - 0.52 Hz) + subtle string vibrato
        drift_rate = rng.uniform(0.18, 0.52)
        drift_ph = rng.uniform(0.0, 2.0 * math.pi)
        drift_cents = rng.uniform(1.8, 3.6)

        vib_rate = rng.uniform(4.4, 5.4)
        vib_ph = rng.uniform(0.0, 2.0 * math.pi)

        cents_mod = (
            drift_cents * np.sin(2.0 * math.pi * drift_rate * t_local + drift_ph)
            + vibrato_depth_cents * vib_env * np.sin(2.0 * math.pi * vib_rate * t_local + vib_ph)
        )
        # Integrate instantaneous frequency to phase (exact phase continuity)
        inst_freq = f_v * (1.0 + cents_mod * (math.log(2.0) / 1200.0))
        phase0 = rng.uniform(0.0, 2.0 * math.pi)
        phase = phase0 + (2.0 * math.pi / SR) * np.cumsum(inst_freq)

        # Per-voice band-limited harmonic wavetable with unique randomized harmonic phases
        # (Mathematically identical to additive sin(k*phase + hp) to <-110 dB, 10x faster!)
        h_phases = rng.uniform(0.0, 2.0 * math.pi, size=len(active_k))
        wavetable = np.zeros(tbl_size + 1, dtype=np.float64)
        for k_val, w_val, hp in zip(active_k, active_w, h_phases):
            wavetable[:tbl_size] += w_val * np.sin(k_val * tbl_theta + hp)
        wavetable[tbl_size] = wavetable[0]  # wrap point for exact linear interpolation

        idx_f = (phase * inv_two_pi_tbl) % tbl_size
        idx_i = idx_f.astype(np.int32)
        frac = idx_f - idx_i
        sig = wavetable[idx_i] + (wavetable[idx_i + 1] - wavetable[idx_i]) * frac

        # Tiny per-voice ensemble onset micro-offset (0-18 ms) for organic depth
        delay_samp = int(rng.integers(0, int(0.018 * SR)))
        if delay_samp > 0 and delay_samp < n:
            sig_d = np.empty_like(sig)
            sig_d[:delay_samp] = 0.0
            sig_d[delay_samp:] = sig[:-delay_samp]
            sig = sig_d

        g_l, g_r = constant_power_pan(pan_grid[v])
        note_l += sig * (voice_scale * g_l)
        note_r += sig * (voice_scale * g_r)

    # Subtle rosin bow-hair / organ wind-chest breath layer
    if rosin_level > 0.0 and timbre in ("strings", "glass_strings", "organ", "dark_organ"):
        air_l = pink_noise(n, rng)
        air_r = pink_noise(n, rng)
        if timbre in ("strings", "glass_strings"):
            sos_air = signal.butter(2, [1100.0 / (SR * 0.5), 3600.0 / (SR * 0.5)], btype="band", output="sos")
        else:
            sos_air = signal.butter(2, [160.0 / (SR * 0.5), 620.0 / (SR * 0.5)], btype="band", output="sos")
        air_l = signal.sosfilt(sos_air, air_l)
        air_r = signal.sosfilt(sos_air, air_r)
        g_l, g_r = constant_power_pan(pan_center)
        note_l += air_l * (amp * rosin_level * (0.6 + 0.4 * g_l))
        note_r += air_r * (amp * rosin_level * (0.6 + 0.4 * g_r))

    bus[i0:i1, 0] += note_l * env
    bus[i0:i1, 1] += note_r * env


def add_felt_piano_note(
    bus: np.ndarray,
    t_on: float,
    freq: float,
    amp: float,
    pan: float,
    rng: np.random.Generator,
    decay_tau: float = 3.8,
) -> None:
    """
    Intimate dark felt-hammered piano note (ZERO bright retro FM chimes!).
    3 micro-detuned unison piano strings + soft muted felt hammer thump +
    realistic frequency-dependent harmonic decay (upper partials die quickly).
    """
    dur = min(decay_tau * 3.2, DURATION - t_on)
    if dur < 0.25:
        return
    i0 = max(0, int(round(t_on * SR)))
    i1 = min(N_SAMPLES, int(round((t_on + dur) * SR)))
    n = i1 - i0
    if n < 64:
        return

    t = np.arange(n, dtype=np.float64) / SR
    # Soft felt hammer attack (~16 ms) + smooth release at tail end
    atk = smootherstep(0.0, 0.016, t)
    tail = 1.0 - smootherstep(max(0.0, dur - 0.6), dur, t)

    # 3 unison strings slightly detuned for warm acoustic beating
    unison_cents = [-2.3, 0.0, 2.5]
    # Heavily muted dark felt harmonic recipe (only 1..5, strong roll-off)
    h_amps = [1.0, 0.34, 0.13, 0.045, 0.016]
    # Slight real piano string inharmonicity B
    B_inharm = 0.00018

    sig_l = np.zeros(n, dtype=np.float64)
    sig_r = np.zeros(n, dtype=np.float64)

    for u_idx, c in enumerate(unison_cents):
        f_u = freq * (2.0 ** (c / 1200.0))
        u_sig = np.zeros(n, dtype=np.float64)
        for k, ha in enumerate(h_amps, start=1):
            fk = f_u * k * math.sqrt(1.0 + B_inharm * k * k)
            if fk >= SR * 0.42:
                continue
            tau_k = decay_tau / (k ** 1.28)
            h_env = np.exp(-t / tau_k)
            ph = rng.uniform(0.0, 2.0 * math.pi)
            u_sig += ha * h_env * np.sin(2.0 * math.pi * fk * t + ph)
        # Subtle stereo spread across the 3 unison strings
        gl, gr = constant_power_pan(np.clip(pan + (u_idx - 1) * 0.08, -0.9, 0.9))
        sig_l += u_sig * (gl / 3.0)
        sig_r += u_sig * (gr / 3.0)

    # Soft muted felt hammer thump (warm 120-420 Hz transient, ~22 ms)
    thump_n = min(n, int(0.055 * SR))
    thump = brown_noise(thump_n, rng)
    sos_t = signal.butter(2, [95.0 / (SR * 0.5), 420.0 / (SR * 0.5)], btype="band", output="sos")
    thump = signal.sosfilt(sos_t, thump)
    thump_env = smootherstep(0.0, 0.004, t[:thump_n]) * np.exp(-t[:thump_n] / 0.012)
    gl0, gr0 = constant_power_pan(pan)
    sig_l[:thump_n] += thump * thump_env * (0.10 * gl0)
    sig_r[:thump_n] += thump * thump_env * (0.10 * gr0)

    env = atk * tail * amp
    bus[i0:i1, 0] += sig_l * env
    bus[i0:i1, 1] += sig_r * env


def add_dark_glass_harmonic(
    bus: np.ndarray,
    t_start: float,
    t_end: float,
    freq: float,
    amp: float,
    pan: float,
    rng: np.random.Generator,
) -> None:
    """
    Soft bowed dark glass / celesta overtone swell — slow velvety attack,
    pure crystalline warmth with subtle beating, ZERO retro FM harshness.
    """
    i0 = max(0, int(round(t_start * SR)))
    i1 = min(N_SAMPLES, int(round(t_end * SR)))
    n = i1 - i0
    if n < 64:
        return
    t = np.arange(n, dtype=np.float64) / SR
    dur = n / SR
    env = smootherstep(0.0, min(0.95, dur * 0.35), t) * (
        1.0 - smootherstep(max(0.0, dur - 1.6), dur, t)
    )
    # Slow luminous glass shimmer via 3 ultra-close voices
    sig = np.zeros(n, dtype=np.float64)
    for det in (-1.4, 0.0, 1.5):
        fv = freq * (2.0 ** (det / 1200.0))
        ph1 = rng.uniform(0.0, 2.0 * math.pi)
        ph2 = rng.uniform(0.0, 2.0 * math.pi)
        sig += (0.88 * np.sin(2.0 * math.pi * fv * t + ph1) + 0.12 * np.sin(4.0 * math.pi * fv * t + ph2)) / 3.0
    gl, gr = constant_power_pan(pan)
    bus[i0:i1, 0] += sig * env * (amp * gl)
    bus[i0:i1, 1] += sig * env * (amp * gr)


def synthesize_shepard_descent(
    t_start: float,
    t_end: float,
    amp: float,
    rng: np.random.Generator,
    octaves_per_sec: float = -0.08,
) -> Tuple[int, int, np.ndarray]:
    """
    Act IV Descending Shepard-Tone Gravitational Tension Bend:
    6 octave-spaced warm voices weighted by a smooth log-frequency Gaussian
    bell curve gliding continuously downward at -0.08 octaves/sec for an
    endless relativistic fall sensation.
    """
    i0 = max(0, int(round(t_start * SR)))
    i1 = min(N_SAMPLES, int(round(t_end * SR)))
    n = i1 - i0
    out = np.zeros((n, 2), dtype=np.float64)
    if n < 64:
        return i0, i1, out

    t = np.arange(n, dtype=np.float64) / SR
    dur = n / SR
    env = smootherstep(0.0, 3.2, t) * (1.0 - smootherstep(max(0.0, dur - 2.8), dur, t))

    f_base = 36.7081  # D1 anchor
    n_oct = 6
    center_log2 = math.log2(205.0)
    sigma_log2 = 1.15
    pans = np.linspace(-0.55, 0.55, n_oct)

    for k in range(n_oct):
        # Continuous downward glide wrapped modulo n_oct octaves
        oct_pos = (k + octaves_per_sec * t) % n_oct
        freq_t = f_base * (2.0 ** oct_pos)
        log2_f = np.log2(freq_t)

        # Smooth Gaussian bell weight in log-frequency space
        # Also force smooth zero at wrap boundary (oct_pos near 0 or n_oct)
        bell = np.exp(-0.5 * ((log2_f - center_log2) / sigma_log2) ** 2)
        edge_taper = np.sin(math.pi * (oct_pos / n_oct)) ** 2
        w = bell * edge_taper

        # Exact phase integration of continuous frequency glide
        phase = rng.uniform(0.0, 2.0 * math.pi) + (2.0 * math.pi / SR) * np.cumsum(freq_t)
        # Warm organ-like Shepard voice (fundamental + gentle 2nd harmonic)
        voice = (0.86 * np.sin(phase) + 0.14 * np.sin(2.0 * phase + 0.4)) * w
        gl, gr = constant_power_pan(pans[k])
        out[:, 0] += voice * (gl * amp)
        out[:, 1] += voice * (gr * amp)

    out *= env[:, None]
    return i0, i1, out


# ---------------------------------------------------------------------------
# 6-Second Algorithmic Velvet-Noise Stereo Cathedral Convolution Reverb
# ---------------------------------------------------------------------------

def build_cathedral_velvet_ir(duration_s: float = 6.0, rng: np.random.Generator | None = None) -> np.ndarray:
    """
    Synthesize a lush, dense 6.0-second stereo algorithmic velvet-noise
    cathedral impulse response:
      - Early orchestral hall reflections (12 - 85 ms)
      - Dense decorrelated stereo velvet-noise diffuse late tail (40 ms - 6.0 s)
      - Frequency-dependent air damping (RT60: 6.2s low-mid, 4.8s mid, 2.3s high,
        softly air-damped above 4.5 kHz)
      - Cleanly high-passed above 140 Hz so sub-bass stays razor-tight!
    """
    if rng is None:
        rng = np.random.default_rng(SEED + 777)

    n_ir = int(round(duration_s * SR))
    t = np.arange(n_ir, dtype=np.float64) / SR
    ir = np.zeros((n_ir, 2), dtype=np.float64)

    # 1. Early orchestral hall reflections (12 - 85 ms), asymmetric L/R geometry
    early_times_ms = [
        12.4, 15.8, 19.1, 22.7, 26.3, 30.2, 34.8, 39.1, 43.6, 48.9,
        54.2, 59.7, 65.4, 71.3, 77.8, 84.1,
    ]
    for ch in range(2):
        for idx, ms in enumerate(early_times_ms):
            jitter_ms = rng.uniform(-1.3, 1.3) + (0.9 if ch == 1 else -0.6)
            samp = int(round(max(10.0, ms + jitter_ms) * 0.001 * SR))
            if samp < n_ir:
                sign = 1.0 if rng.random() > 0.5 else -1.0
                atten = 0.55 * math.exp(-ms / 52.0) * rng.uniform(0.72, 1.18)
                ir[samp, ch] += sign * atten

    # 2. Dense diffuse stereo velvet-noise late tail
    # Grid spacing ~ 18 samples (~2666 impulses/sec) — ultra-smooth, echo-free!
    grid_step = 18
    n_pulses = n_ir // grid_step
    for ch in range(2):
        velvet = np.zeros(n_ir, dtype=np.float64)
        offsets = rng.integers(0, grid_step, size=n_pulses)
        positions = np.arange(n_pulses) * grid_step + offsets
        positions = positions[positions < n_ir]
        signs = rng.choice(np.array([-1.0, 1.0]), size=len(positions))
        velvet[positions] = signs

        # Split into 3 frequency bands for realistic frequency-dependent RT60 decay
        sos_lo = signal.butter(3, [140.0 / (SR * 0.5), 900.0 / (SR * 0.5)], btype="band", output="sos")
        sos_mid = signal.butter(3, [900.0 / (SR * 0.5), 3600.0 / (SR * 0.5)], btype="band", output="sos")
        sos_hi = signal.butter(3, [3600.0 / (SR * 0.5), 7200.0 / (SR * 0.5)], btype="band", output="sos")

        b_lo = signal.sosfilt(sos_lo, velvet)
        b_mid = signal.sosfilt(sos_mid, velvet)
        b_hi = signal.sosfilt(sos_hi, velvet)

        # RT60 decays: exp(-6.907755 * t / RT60)
        decay_lo = np.exp(-6.907755 * t / 6.2)
        decay_mid = np.exp(-6.907755 * t / 4.8)
        decay_hi = np.exp(-6.907755 * t / 2.2)

        late_onset = smootherstep(0.018, 0.085, t)
        end_taper = 1.0 - smootherstep(duration_s - 0.45, duration_s, t)
        late = (b_lo * decay_lo * 1.15 + b_mid * decay_mid * 0.92 + b_hi * decay_hi * 0.36) * late_onset * end_taper
        ir[:, ch] += late

    # Air-damping gentle low-pass above 4.5 kHz & clean high-pass above 140 Hz
    sos_air_lp = signal.butter(2, 4500.0 / (SR * 0.5), btype="low", output="sos")
    sos_hp = signal.butter(4, 140.0 / (SR * 0.5), btype="high", output="sos")
    ir = signal.sosfilt(sos_air_lp, ir, axis=0)
    ir = signal.sosfilt(sos_hp, ir, axis=0)

    # Normalize IR energy cleanly
    energy = math.sqrt(float(np.mean(np.sum(ir * ir, axis=0))))
    ir /= max(energy, 1e-9)
    return ir


def convolve_stereo_ir(stereo: np.ndarray, ir: np.ndarray) -> np.ndarray:
    """Full-precision stereo FFT convolution via scipy.signal.fftconvolve."""
    n = stereo.shape[0]
    wet_l = signal.fftconvolve(stereo[:, 0], ir[:, 0], mode="full")[:n]
    wet_r = signal.fftconvolve(stereo[:, 1], ir[:, 1], mode="full")[:n]
    # Subtle cross-channel cathedral spatial bloom (12%)
    out = np.empty((n, 2), dtype=np.float64)
    out[:, 0] = wet_l * 0.88 + wet_r * 0.12
    out[:, 1] = wet_r * 0.88 + wet_l * 0.12
    return out


# ---------------------------------------------------------------------------
# STEM 1 — Cinematic Score (D Minor -> D Major Emotional Arc)
# ---------------------------------------------------------------------------

def synthesize_stem1_score(ir: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    log("Synthesizing Stem 1 (Cinematic Score: 7-9 voice strings, brass, organ, Shepard, felt piano, D-major bloom)...")
    t_all = np.arange(N_SAMPLES, dtype=np.float64) / SR

    # Separate buses so each act gets sculpted time-varying 24 dB/oct filter envelopes!
    bus_act12 = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    bus_act3 = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    bus_act4 = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    bus_act5 = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    bus_act6 = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    bus_tension = np.zeros((N_SAMPLES, 2), dtype=np.float64)

    # -----------------------------------------------------------------------
    # 00:00 - 00:30 | ACT I (Cosmic Web) -> ACT II (Spiral Cathedral)
    # -----------------------------------------------------------------------
    # Whispered vast cosmic opening (0-12.5s) blooming into lush Spiral Cathedral (12.5-30s)
    # Deep bowed cello/contrabass drone (D1, A1, D2)
    for note, amp, pan in [("D1", 0.14, 0.0), ("A1", 0.12, -0.18), ("D2", 0.16, 0.16)]:
        add_unison_note(
            bus_act12, 0.4, 30.8, NOTES[note], amp, rng,
            n_voices=9, detune_cents=9.5, pan_center=pan, pan_width=0.55,
            atk=4.2, rel=3.0, timbre="strings", bright=0.72, vibrato_depth_cents=3.5, rosin_level=0.022,
        )

    # Slow-breathing ethereal high glassy string harmonics (A4, D5, F5, E5)
    act1_harmonics = [
        (2.4, 10.5, "A4", 0.052, -0.45),
        (4.8, 12.6, "D5", 0.046, 0.42),
        (7.5, 14.2, "F5", 0.042, -0.32),
        (10.2, 16.8, "E5", 0.055, 0.36),
    ]
    for ts, te, nt, am, pn in act1_harmonics:
        add_unison_note(
            bus_act12, ts, te, NOTES[nt], am, rng,
            n_voices=7, detune_cents=8.5, pan_center=pn, pan_width=0.45,
            atk=2.6, rel=2.8, timbre="glass_strings", bright=0.8, vibrato_depth_cents=5.0, rosin_level=0.028,
        )

    # Distant evolving fifths & lush Spiral Cathedral unfolding (12.5 - 30.5s)
    act2_chords = [
        # Opening Dm(add9) open fifths as Spiral Cathedral unfolds (12.0 - 21.4s)
        (12.0, 21.4, [("D2", 0.18, 0.0), ("A2", 0.19, -0.30), ("D3", 0.21, 0.28), ("A3", 0.18, -0.48), ("E4", 0.13, 0.46), ("F4", 0.12, -0.22)]),
        # Warm luminous Bbmaj7/D suspension (19.6 - 26.2s)
        (19.6, 26.2, [("Bb1", 0.20, -0.15), ("F2", 0.20, 0.25), ("D3", 0.22, -0.35), ("A3", 0.18, 0.40), ("C4", 0.14, -0.45)]),
        # Suspended A / Dm approach into Pillars of Creation (24.8 - 30.6s)
        (24.8, 30.6, [("A1", 0.22, 0.12), ("E2", 0.21, -0.26), ("D3", 0.20, 0.30), ("A3", 0.22, -0.42), ("E4", 0.16, 0.44)]),
    ]
    for ts, te, chord in act2_chords:
        for nt, am, pn in chord:
            add_unison_note(
                bus_act12, ts, te, NOTES[nt], am, rng,
                n_voices=9, detune_cents=10.5, pan_center=pn, pan_width=0.68,
                atk=2.4, rel=2.6, timbre="strings", bright=0.95, vibrato_depth_cents=5.5, rosin_level=0.026,
            )

    # Smooth 24 dB/oct filter breathing for Act I -> Act II (260 Hz -> 2400 Hz)
    fc_12 = (
        260.0
        + 280.0 * smootherstep(2.0, 11.5, t_all)
        + 1750.0 * smootherstep(12.2, 23.5, t_all)
        + 200.0 * np.sin(2.0 * math.pi * 0.11 * t_all)
    )
    bus_act12[: int(33.0 * SR)] = time_varying_lpf_24db(
        bus_act12[: int(33.0 * SR)], fc_12[: int(33.0 * SR)], f_min=200.0, f_max=3400.0, n_bands=12
    )

    # -----------------------------------------------------------------------
    # 00:30 - 00:46 | ACT III (Pillars of Creation: Dm -> Bbmaj7 -> Csus4)
    # -----------------------------------------------------------------------
    act3_prog = [
        # Dm (29.2 - 36.8s)
        (29.2, 36.8, [
            ("D2", 0.27, -0.15, "organ"),
            ("A2", 0.25, 0.18, "horn"),
            ("D3", 0.27, -0.32, "horn"),
            ("F3", 0.24, 0.34, "strings"),
            ("A3", 0.22, -0.46, "strings"),
            ("D4", 0.18, 0.45, "strings"),
        ]),
        # Bbmaj7 (35.4 - 41.8s) — glorious warm lift
        (35.4, 41.8, [
            ("Bb1", 0.30, 0.0, "organ"),
            ("F2", 0.28, -0.22, "horn"),
            ("Bb2", 0.29, 0.24, "horn"),
            ("D3", 0.28, -0.38, "horn"),
            ("A3", 0.25, 0.40, "strings"),
            ("D4", 0.22, -0.50, "strings"),
            ("F4", 0.17, 0.50, "strings"),
        ]),
        # Csus4 (40.4 - 46.6s) — heroic newborn star clearing dust canyon!
        (40.4, 46.6, [
            ("C2", 0.34, 0.0, "organ"),
            ("G2", 0.32, -0.20, "horn"),
            ("C3", 0.33, 0.22, "horn"),
            ("F3", 0.31, -0.35, "horn"),
            ("G3", 0.31, 0.36, "horn"),
            ("C4", 0.26, -0.48, "strings"),
            ("G4", 0.22, 0.48, "strings"),
        ]),
    ]
    for ts, te, voices in act3_prog:
        for nt, am, pn, tm in voices:
            add_unison_note(
                bus_act3, ts, te, NOTES[nt], am, rng,
                n_voices=7 if tm in ("horn", "organ") else 9,
                detune_cents=9.5 if tm in ("horn", "organ") else 11.0,
                pan_center=pn, pan_width=0.65,
                atk=1.8, rel=2.0, timbre=tm, bright=1.18,
                vibrato_depth_cents=2.5 if tm in ("horn", "organ") else 6.0,
                rosin_level=0.022,
            )

    # Filter opens steadily as newborn star clears dust canyon (520 Hz -> 4800 Hz)
    i3_a, i3_b = int(28.5 * SR), int(48.0 * SR)
    fc_3 = (
        520.0
        + 1350.0 * smootherstep(30.0, 39.0, t_all[i3_a:i3_b])
        + 3000.0 * smootherstep(39.0, 44.8, t_all[i3_a:i3_b])
    )
    bus_act3[i3_a:i3_b] = time_varying_lpf_24db(
        bus_act3[i3_a:i3_b], fc_3, f_min=380.0, f_max=5600.0, n_bands=12
    )

    # -----------------------------------------------------------------------
    # 00:46 - 01:04 | ACT IV (Kerr Black Hole: Warm Cathedral Organ < 1.2 kHz + Shepard)
    # -----------------------------------------------------------------------
    # ZERO harsh buzzing! Monumental warm dark cathedral pipe organ & low brass
    act4_pedals = [
        ("D1", 0.45, 0.00, 45.2, 63.8, "dark_organ"),
        ("A1", 0.40, -0.22, 45.4, 63.8, "dark_organ"),
        ("D2", 0.42, 0.22, 45.6, 63.6, "dark_organ"),
        ("F2", 0.33, -0.38, 46.8, 63.0, "dark_organ"),
        ("A2", 0.26, 0.38, 48.0, 62.2, "horn"),
        # Deep menacing Phrygian gravitational groan (Eb2 -> D2) at closest approach
        ("Eb2", 0.28, -0.32, 52.8, 59.4, "dark_organ"),
        ("D2", 0.30, 0.30, 57.6, 63.4, "horn"),
    ]
    for nt, am, pn, ts, te, tm in act4_pedals:
        add_unison_note(
            bus_act4, ts, te, NOTES[nt], am, rng,
            n_voices=7, detune_cents=9.0, pan_center=pn, pan_width=0.60,
            atk=2.6, rel=2.8, timbre=tm, bright=0.55,
            vibrato_depth_cents=1.8, rosin_level=0.015,
        )

    # Descending 6-octave Shepard-tone gravitational tension bend (-0.08 oct/sec)
    sh_i0, sh_i1, shepard_sig = synthesize_shepard_descent(46.2, 63.4, amp=0.165, rng=rng, octaves_per_sec=-0.08)
    bus_act4[sh_i0:sh_i1] += shepard_sig

    # Sculpt strictly below 1.2 kHz (24 dB/oct sweeping 420 -> 960 -> 540 Hz + brickwall 1120 Hz)
    i4_a, i4_b = int(44.5 * SR), int(65.0 * SR)
    t4 = t_all[i4_a:i4_b]
    fc_4 = (
        420.0
        + 520.0 * window_env(t4, 47.0, 54.5, 58.0, 62.8)
        + 65.0 * np.sin(2.0 * math.pi * 0.16 * t4)
    )
    bus_act4[i4_a:i4_b] = time_varying_lpf_24db(
        bus_act4[i4_a:i4_b], fc_4, f_min=300.0, f_max=1080.0, n_bands=10
    )
    # Hard warm 24 dB/oct ceiling at 1.15 kHz so ZERO upper buzz can ever leak in Act IV
    sos_act4_ceil = signal.butter(4, 1150.0 / (SR * 0.5), btype="low", output="sos")
    bus_act4[i4_a:i4_b] = signal.sosfilt(sos_act4_ceil, bus_act4[i4_a:i4_b], axis=0)

    # -----------------------------------------------------------------------
    # 01:04 - 01:16 | ACT V (Ringed Gas Giant: Dark Felt Piano & Glass Harmonics)
    # -----------------------------------------------------------------------
    # ZERO bright retro FM chimes! Intimate hushed contrast for huge theatrical LRA!
    for nt, am, pn in [("D2", 0.11, -0.18), ("A2", 0.085, 0.20)]:
        add_unison_note(
            bus_act5, 62.8, 74.2, NOTES[nt], am, rng,
            n_voices=7, detune_cents=8.5, pan_center=pn, pan_width=0.50,
            atk=2.2, rel=2.8, timbre="strings", bright=0.50, vibrato_depth_cents=3.5, rosin_level=0.014,
        )

    # Intimate dark felt-hammered piano motif (D3, A3, F4, C5, E5 — tender & cinematic)
    felt_motif = [
        (63.85, "D3", 0.18, -0.25, 4.4),
        (64.75, "A3", 0.16, -0.05, 4.0),
        (65.65, "F4", 0.15, 0.22, 3.8),
        (66.70, "C5", 0.13, 0.38, 3.4),
        (67.65, "E5", 0.115, 0.48, 3.4),
        (68.85, "D3", 0.165, -0.28, 4.2),
        (69.70, "A3", 0.145, -0.08, 3.8),
        (70.55, "F4", 0.135, 0.18, 3.5),
        (71.45, "E5", 0.105, 0.42, 3.0),
        (72.30, "C5", 0.095, 0.28, 2.8),
        (73.10, "A3", 0.10, -0.10, 2.6),
    ]
    for t_on, nt, am, pn, tau in felt_motif:
        add_felt_piano_note(bus_act5, t_on, NOTES[nt], am, pn, rng, decay_tau=tau)

    # Heavily reverbed dark glass / bowed celesta harmonic swells
    glass_swells = [
        (64.8, 70.2, "A4", 0.062, -0.45),
        (66.5, 72.0, "F5", 0.044, 0.48),
        (68.6, 73.6, "D5", 0.052, -0.35),
        (70.2, 74.0, "E5", 0.038, 0.38),
    ]
    for ts, te, nt, am, pn in glass_swells:
        add_dark_glass_harmonic(bus_act5, ts, te, NOTES[nt], am, pn, rng)

    # Filter Act V gently down during 73.0 - 75.0s into warm intimate hush
    i5_a, i5_b = int(62.2 * SR), int(77.2 * SR)
    t5 = t_all[i5_a:i5_b]
    fc_5 = 2400.0 * (1.0 - 0.92 * smootherstep(72.8, 75.0, t5))
    bus_act5[i5_a:i5_b] = time_varying_lpf_24db(
        bus_act5[i5_a:i5_b], fc_5, f_min=170.0, f_max=2800.0, n_bands=10
    )
    # Clean smooth taper out right before 74.8s so tense heartbeat takes center stage
    bus_act5[i5_a:i5_b] *= (1.0 - smootherstep(73.8, 75.2, t5))[:, None]

    # -----------------------------------------------------------------------
    # 74.5s - 77.0s | TENSE INTIMATE ATMOSPHERIC HEARTBEAT & SUSPENDED BREATH
    # (NOT dead silence — keeps dramatic tension alive around -28 to -25 LUFS!)
    # -----------------------------------------------------------------------
    # Quiet suspended atmospheric breath pad (D1/A1 + hushed distant A3)
    for nt, am, pn in [("D2", 0.068, 0.0), ("A2", 0.048, -0.15), ("A3", 0.022, 0.25)]:
        add_unison_note(
            bus_tension, 73.8, 77.2, NOTES[nt], am, rng,
            n_voices=5, detune_cents=7.0, pan_center=pn, pan_width=0.35,
            atk=1.0, rel=0.45, timbre="glass_strings", bright=0.4, vibrato_depth_cents=2.0, rosin_level=0.04,
        )
    # 3 tense intimate muted lub-dub heartbeats at 74.82s, 75.72s, 76.56s
    for beat_idx, t_hb in enumerate([74.82, 75.72, 76.56]):
        hb_scale = 0.20 + 0.04 * beat_idx  # Slightly intensifying into eclipse!
        for sub_off, f_hi, f_lo, sub_amp in [(0.0, 62.0, 38.0, 1.0), (0.145, 54.0, 34.0, 0.62)]:
            i0 = int(round((t_hb + sub_off) * SR))
            n_hb = int(0.32 * SR)
            i1 = min(N_SAMPLES, i0 + n_hb)
            m = i1 - i0
            if m <= 16:
                continue
            th = np.arange(m, dtype=np.float64) / SR
            f_t = f_lo + (f_hi - f_lo) * np.exp(-th / 0.055)
            ph = (2.0 * math.pi / SR) * np.cumsum(f_t)
            env_h = smootherstep(0.0, 0.014, th) * np.exp(-th / 0.085)
            # Soft muted chest thump (fundamental + faint 2nd)
            pulse = (0.85 * np.sin(ph) + 0.15 * np.sin(2.0 * ph)) * env_h * (hb_scale * sub_amp)
            bus_tension[i0:i1, 0] += pulse
            bus_tension[i0:i1, 1] += pulse

    sos_tens_lp = signal.butter(4, 240.0 / (SR * 0.5), btype="low", output="sos")
    i_ta, i_tb = int(73.5 * SR), int(77.4 * SR)
    bus_tension[i_ta:i_tb] = signal.sosfilt(sos_tens_lp, bus_tension[i_ta:i_tb], axis=0)

    # -----------------------------------------------------------------------
    # 01:16 - 01:30 | ACT VI (Diamond-Ring Eclipse -> Wide D-Major Bloom at 77.0s!)
    # -----------------------------------------------------------------------
    # Wide-voicing orchestral/organ D-major chord bloom:
    # D1, A1, D2, A2, F#3, A3, D4, A4, F#5
    # Swells 77.0 -> 81.0s, holds in luminous awe 81.0 -> 84.0s, releases cleanly
    # at 83.8 -> 85.0s so the 6-second cathedral reverb tail decays into pure
    # silence at 90.0s!
    d_major_voicing = [
        ("D1", 0.34, 0.00, "organ", 1.8, 2.2),
        ("A1", 0.30, -0.18, "organ", 2.0, 2.2),
        ("D2", 0.34, 0.18, "organ", 1.8, 2.1),
        ("A2", 0.31, -0.32, "horn", 2.4, 2.0),
        ("F#3", 0.29, 0.34, "strings", 2.6, 2.0),
        ("A3", 0.27, -0.46, "strings", 2.8, 1.9),
        ("D4", 0.26, 0.48, "strings", 3.0, 1.9),
        ("A4", 0.22, -0.58, "strings", 3.3, 1.8),
        ("F#5", 0.18, 0.58, "glass_strings", 3.5, 1.8),
    ]
    for nt, am, pn, tm, atk_s, rel_s in d_major_voicing:
        add_unison_note(
            bus_act6, 76.98, 85.2, NOTES[nt], am, rng,
            n_voices=9 if "strings" in tm else 7,
            detune_cents=10.8 if "strings" in tm else 9.0,
            pan_center=pn, pan_width=0.72,
            atk=atk_s, rel=rel_s, timbre=tm, bright=1.25,
            vibrato_depth_cents=6.0 if "strings" in tm else 2.2,
            rosin_level=0.025,
        )

    # Opening 24 dB/oct filter sweep: 350 Hz -> 5500 Hz over 4 seconds (77.0 - 81.0s),
    # holding bright 81.0 - 84.0s, then softening gently into cathedral reverb tail
    i6_a, i6_b = int(76.8 * SR), N_SAMPLES
    t6 = t_all[i6_a:i6_b]
    fc_6 = (
        350.0
        + 5150.0 * smootherstep(77.0, 81.2, t6) * (1.0 - 0.55 * smootherstep(83.6, 86.0, t6))
    )
    bus_act6[i6_a:i6_b] = time_varying_lpf_24db(
        bus_act6[i6_a:i6_b], fc_6, f_min=280.0, f_max=6000.0, n_bands=14
    )

    # -----------------------------------------------------------------------
    # Combine Dry Orchestral Buses -> Warm Tape Saturation -> 6s Cathedral IR
    # -----------------------------------------------------------------------
    dry_score = bus_act12 + bus_act3 + bus_act4 + bus_act5 + bus_act6
    # Gentle warm analog tape saturation on orchestral score
    dry_score = tape_saturate(dry_score, drive=1.42, asym=0.075)

    # Build tailored reverb send:
    # - Act V dark piano/glass gets rich cathedral send
    # - Act VI D-major bloom gets glorious full 6s cathedral send
    # - Act IV send is already low-passed < 1.15 kHz so cathedral tail stays dark & colossal
    # - Duck reverb send gently during 73.5 - 76.9s so 74.5 - 77.0s tension window breathes
    reverb_send = (
        bus_act12 * 0.58
        + bus_act3 * 0.52
        + bus_act4 * 0.48
        + bus_act5 * 0.82
        + bus_act6 * 0.88
    )
    log("Convolving Stem 1 through 6.0-second algorithmic velvet-noise stereo cathedral IR (FFT)...")
    wet_cathedral = convolve_stereo_ir(reverb_send, ir)

    # Keep Act IV cathedral reverb warmly rolled off below 1.2 kHz too
    sos_rev_a4 = signal.butter(2, 1180.0 / (SR * 0.5), btype="low", output="sos")
    wet_a4_warm = signal.sosfilt(sos_rev_a4, wet_cathedral, axis=0)
    a4_mask = window_env(t_all, 45.5, 47.5, 62.5, 64.5)[:, None]
    wet_cathedral = wet_cathedral * (1.0 - a4_mask) + wet_a4_warm * a4_mask

    # Gentle reverb tail dip during 74.4 - 76.95s so tension heartbeat isn't masked
    tension_duck = 1.0 - 0.78 * window_env(t_all, 73.8, 74.65, 76.82, 77.02)
    wet_cathedral *= tension_duck[:, None]

    # Sum dry + wet cathedral + tense heartbeat breath
    stem1 = dry_score * 0.78 + wet_cathedral * 0.46 + bus_tension

    # Clean fade-in (0.0 - 1.5s) and smooth decay into pure silence at 90.0s (tail rings naturally to 89.8s)
    master_env = smootherstep(0.0, 1.5, t_all) * (1.0 - smootherstep(88.6, 89.94, t_all))
    stem1 *= master_env[:, None]
    return stem1


# ---------------------------------------------------------------------------
# STEM 2 — Frame-Accurate Cinematic SFX & Transition Foley
# ---------------------------------------------------------------------------

def _add_transition_riser_and_boom(
    sfx_bus: np.ndarray,
    sc_trigger: np.ndarray,
    t_center: float,
    root_hz: float,
    boom_amp: float,
    riser_amp: float,
    rng: np.random.Generator,
) -> None:
    """
    1.8s airy reverse-reverb riser leading into `t_center`, culminating in a
    clean, punchy theatrical sub-boom (80 Hz -> 28 Hz exponential pitch drop)
    and sidechain trigger pulse for Stem 3.
    """
    # 1. Reverse-reverb airy riser (t_center - 1.85s -> t_center + 0.04s)
    r_dur = 1.85
    i0 = max(0, int(round((t_center - r_dur) * SR)))
    i1 = min(N_SAMPLES, int(round((t_center + 0.04) * SR)))
    n_r = i1 - i0
    if n_r > 128:
        u = np.linspace(0.0, 1.0, n_r, dtype=np.float64)
        # Exponential reverse-reverb contour cutting cleanly at impact
        r_env = (u ** 2.6) * (1.0 - smootherstep(0.965, 1.0, u))
        n_l = pink_noise(n_r, rng)
        n_r_ch = pink_noise(n_r, rng)
        # Blend subtle harmonic tonal air tuned to target root & fifth
        t_loc = np.arange(n_r, dtype=np.float64) / SR
        tone = (
            0.35 * np.sin(2.0 * math.pi * (root_hz * 4.0) * t_loc + rng.uniform(0, 6.28))
            + 0.25 * np.sin(2.0 * math.pi * (root_hz * 6.0) * t_loc + rng.uniform(0, 6.28))
        )
        raw = np.stack([n_l + tone * 0.45, n_r_ch + tone * 0.45], axis=1)
        # Sweep cutoff upward 240 Hz -> 2100 Hz for silky cinematic suction
        fc_r = 240.0 + 1860.0 * (u ** 1.9)
        swept = time_varying_lpf_24db(raw, fc_r, f_min=180.0, f_max=2600.0, n_bands=10)
        sos_hp = signal.butter(2, 160.0 / (SR * 0.5), btype="high", output="sos")
        swept = signal.sosfilt(sos_hp, swept, axis=0)
        # Stereo width expands as it approaches impact
        mid = 0.5 * (swept[:, 0] + swept[:, 1])
        side = 0.5 * (swept[:, 0] - swept[:, 1]) * (0.35 + 0.65 * u)
        sfx_bus[i0:i1, 0] += (mid + side) * r_env * riser_amp
        sfx_bus[i0:i1, 1] += (mid - side) * r_env * riser_amp

    # 2. Soft theatrical sub-boom (80 Hz -> 28 Hz exponential pitch drop)
    b_dur = 1.65
    b0 = max(0, int(round((t_center - 0.008) * SR)))
    b1 = min(N_SAMPLES, int(round((t_center + b_dur) * SR)))
    n_b = b1 - b0
    if n_b > 128:
        tb = np.arange(n_b, dtype=np.float64) / SR
        # Exponential pitch drop: 80 Hz -> 28 Hz
        f_drop = 28.0 + (80.0 - 28.0) * np.exp(-tb / 0.22)
        ph = (2.0 * math.pi / SR) * np.cumsum(f_drop)
        b_env = smootherstep(0.0, 0.009, tb) * np.exp(-tb / 0.46) * (1.0 - smootherstep(b_dur - 0.35, b_dur, tb))
        # Warm fundamental + gentle soft-saturated body
        boom_mono = np.tanh((np.sin(ph) + 0.18 * np.sin(2.0 * ph)) * 1.25) / 1.25
        boom_mono *= b_env * boom_amp

        # Subtle stereo atmospheric impact tail (140 - 700 Hz)
        tail_l = brown_noise(n_b, rng)
        tail_r = brown_noise(n_b, rng)
        sos_tl = signal.butter(2, [130.0 / (SR * 0.5), 680.0 / (SR * 0.5)], btype="band", output="sos")
        tail_l = signal.sosfilt(sos_tl, tail_l) * b_env * (boom_amp * 0.26)
        tail_r = signal.sosfilt(sos_tl, tail_r) * b_env * (boom_amp * 0.26)

        sfx_bus[b0:b1, 0] += boom_mono + tail_l
        sfx_bus[b0:b1, 1] += boom_mono + tail_r

    # 3. Sidechain ducking trigger envelope (8 ms attack, 180 ms exponential release)
    sc0 = max(0, int(round(t_center * SR)))
    sc1 = min(N_SAMPLES, int(round((t_center + 1.1) * SR)))
    n_sc = sc1 - sc0
    if n_sc > 32:
        ts = np.arange(n_sc, dtype=np.float64) / SR
        trig = smootherstep(0.0, 0.008, ts) * np.exp(-ts / 0.180)
        sc_trigger[sc0:sc1] = np.maximum(sc_trigger[sc0:sc1], trig)


def _add_doppler_boulder_whoosh(
    sfx_bus: np.ndarray,
    t_peak: float,
    dur: float,
    pan_start: float,
    pan_end: float,
    base_fc: float,
    amp: float,
    rng: np.random.Generator,
) -> None:
    """
    Crisp realistic stereo Doppler boulder pass-by:
    Bandpass-swept pink/brown noise with Doppler pitch fall (1.35x -> 0.72x),
    inverse-square proximity swell, rapid L->R or R->L pan sweep, and heavy
    low-end air displacement thump at closest approach.
    """
    i0 = max(0, int(round((t_peak - dur * 0.5) * SR)))
    i1 = min(N_SAMPLES, int(round((t_peak + dur * 0.5) * SR)))
    n = i1 - i0
    if n < 256:
        return

    t = np.arange(n, dtype=np.float64) / SR
    u = t / dur  # 0 .. 1, peak at 0.5
    rel_t = (t - dur * 0.5) / (dur * 0.19)

    # Physical inverse-square proximity envelope with smooth edges
    prox = (1.0 / (1.0 + rel_t * rel_t)) * smootherstep(0.0, 0.14, u) * (1.0 - smootherstep(0.84, 1.0, u))

    # Doppler ratio: 1.35x approaching -> 0.72x receding
    doppler_ratio = 1.35 - (1.35 - 0.72) * smootherstep(0.18, 0.82, u)
    fc_t = base_fc * doppler_ratio

    # Dual pink+brown body noise
    n_body = pink_noise(n, rng) * 0.62 + brown_noise(n, rng) * 0.38
    # Time-varying bandpass via overlapped Hann-windowed 512-sample chunks (click-free!)
    hop = 256
    win_len = 512
    win = np.hanning(win_len)
    bp_out = np.zeros(n, dtype=np.float64)
    w_acc = np.zeros(n, dtype=np.float64)
    for start in range(0, n, hop):
        end = min(n, start + win_len)
        seg_len = end - start
        if seg_len < 32:
            continue
        fc_mid = float(fc_t[min(n - 1, start + seg_len // 2)])
        lo = max(55.0, fc_mid * 0.58)
        hi = min(SR * 0.42, fc_mid * 1.65)
        sos_bp = signal.butter(2, [lo / (SR * 0.5), hi / (SR * 0.5)], btype="band", output="sos")
        seg = signal.sosfilt(sos_bp, n_body[start:end])
        w_loc = win[:seg_len]
        bp_out[start:end] += seg * w_loc
        w_acc[start:end] += w_loc
    bp_out /= np.maximum(w_acc, 1e-6)

    # Heavy air-pressure thump right at pass-by (65 - 125 Hz)
    thump_f = 92.0 * doppler_ratio
    thump_ph = (2.0 * math.pi / SR) * np.cumsum(thump_f)
    thump = np.sin(thump_ph) * np.exp(-0.5 * (rel_t * 1.45) ** 2) * 0.32

    sig = (bp_out * 1.25 + thump) * prox * amp
    pan_t = pan_start + (pan_end - pan_start) * smootherstep(0.08, 0.92, u)
    gl, gr = constant_power_pan(pan_t)
    sfx_bus[i0:i1, 0] += sig * gl
    sfx_bus[i0:i1, 1] += sig * gr


def synthesize_stem2_sfx(ir: np.ndarray, rng: np.random.Generator) -> Tuple[np.ndarray, np.ndarray]:
    log("Synthesizing Stem 2 (Frame-Accurate Cinema SFX: 5 transition booms, solar wind, relativistic pulse, Doppler debris, eclipse ignition)...")
    sfx_bus = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    sfx_wet_send = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    sc_trigger = np.zeros(N_SAMPLES, dtype=np.float64)

    # 1. Five Continuous Transition Threshold Swells & Sub-Impacts
    #    Aligned accurately to 12.5s, 29.0s, 45.0s, 62.5s, 77.0s
    transitions = [
        (12.5, NOTES["D2"], 0.28, 0.10),  # Act I -> II (Spiral Cathedral)
        (29.0, NOTES["D2"], 0.36, 0.13),  # Act II -> III (Pillars of Creation)
        (45.0, NOTES["D1"], 0.52, 0.20),  # Act III -> IV (Kerr Black Hole!)
        (62.5, NOTES["D2"], 0.34, 0.13),  # Act IV -> V (Protoplanetary Ring)
        (77.0, NOTES["D2"], 0.44, 0.13),  # Act V -> VI (Diamond-Ring Eclipse!)
    ]
    for tc, root_hz, b_amp, r_amp in transitions:
        _add_transition_riser_and_boom(sfx_bus, sc_trigger, tc, root_hz, b_amp, r_amp, rng)

    # 2. Act III Solar Wind (34.0s - 45.0s) locked to god-rays clearing pillar crest (39 - 45s)
    sw0, sw1 = int(33.8 * SR), int(45.6 * SR)
    n_sw = sw1 - sw0
    t_sw = np.arange(n_sw, dtype=np.float64) / SR + 33.8
    sw_env = window_env(t_sw, 34.0, 38.8, 44.3, 45.4) * (0.45 + 0.55 * smootherstep(38.5, 44.0, t_sw))
    sw_l = pink_noise(n_sw, rng)
    sw_r = pink_noise(n_sw, rng)
    # Warm harmonic shimmer blended into airy wind
    harm_sw = (
        0.18 * np.sin(2.0 * math.pi * NOTES["D4"] * t_sw)
        + 0.14 * np.sin(2.0 * math.pi * NOTES["A4"] * t_sw + 1.1)
        + 0.10 * np.sin(2.0 * math.pi * NOTES["G4"] * t_sw + 2.3)
    )
    sw_raw = np.stack([sw_l + harm_sw, sw_r + harm_sw * 0.92], axis=1)
    sos_sw_hp = signal.butter(2, 340.0 / (SR * 0.5), btype="high", output="sos")
    sw_raw = signal.sosfilt(sos_sw_hp, sw_raw, axis=0)
    fc_sw = 520.0 + 1850.0 * smootherstep(34.5, 44.2, t_sw)
    sw_filt = time_varying_lpf_24db(sw_raw, fc_sw, f_min=400.0, f_max=2800.0, n_bands=10)
    sw_sig = sw_filt * sw_env[:, None] * 0.145
    sfx_bus[sw0:sw1] += sw_sig
    sfx_wet_send[sw0:sw1] += sw_sig * 0.55

    # 3. Act IV Black Hole Physics (46.0s - 63.0s)
    # 3a. Relativistic Time-Dilating Gravitational Heartbeat/Pulse
    # Integrate instantaneous BPM: 54 BPM -> slows to 28 BPM near closest approach (54-58.5s) -> 48 BPM exit
    beat_times: List[float] = []
    t_cur = 46.6
    while t_cur < 62.6:
        beat_times.append(t_cur)
        # Smooth time-dilation dip centered at 56.2s
        dilation = math.exp(-0.5 * ((t_cur - 56.2) / 3.4) ** 2)
        bpm = 53.0 - 25.5 * dilation - 4.0 * max(0.0, (t_cur - 56.2) / 10.0)
        t_cur += 60.0 / max(24.0, bpm)

    for tb_hit in beat_times:
        # Intensity peaks near closest approach
        prox = 0.65 + 0.35 * math.exp(-0.5 * ((tb_hit - 56.2) / 4.2) ** 2)
        for sub_off, f_hi, f_lo, s_amp in [(0.0, 58.0, 32.0, 1.0), (0.19, 48.0, 30.0, 0.52)]:
            i0 = int(round((tb_hit + sub_off) * SR))
            n_p = int(0.46 * SR)
            i1 = min(N_SAMPLES, i0 + n_p)
            m = i1 - i0
            if m < 32:
                continue
            tp = np.arange(m, dtype=np.float64) / SR
            f_p = f_lo + (f_hi - f_lo) * np.exp(-tp / 0.085)
            ph = (2.0 * math.pi / SR) * np.cumsum(f_p)
            # Smooth end taper guarantees zero high-frequency truncation ticks
            p_env = smootherstep(0.0, 0.024, tp) * np.exp(-tp / 0.125) * (1.0 - smootherstep(0.36, 0.45, tp))
            pulse = (0.88 * np.sin(ph) + 0.12 * np.sin(2.0 * ph)) * p_env * (0.31 * prox * s_amp)
            sfx_bus[i0:i1, 0] += pulse
            sfx_bus[i0:i1, 1] += pulse

    # 3b. Dark Filtered Plasma Wind Panning Smoothly Left-to-Right (-0.75 -> +0.80)
    pw0, pw1 = int(46.2 * SR), int(63.4 * SR)
    n_pw = pw1 - pw0
    t_pw = np.arange(n_pw, dtype=np.float64) / SR + 46.2
    pw_u = (t_pw - 46.2) / (63.4 - 46.2)
    pw_env = window_env(t_pw, 46.5, 49.5, 60.8, 63.1) * (0.62 + 0.38 * np.exp(-0.5 * ((t_pw - 56.8) / 3.8) ** 2))
    pw_raw = np.stack([
        brown_noise(n_pw, rng) * 0.72 + pink_noise(n_pw, rng) * 0.28,
        brown_noise(n_pw, rng) * 0.72 + pink_noise(n_pw, rng) * 0.28,
    ], axis=1)
    # Keep plasma wind dark & warm (< 820 Hz, zero harsh hiss!)
    sos_pw_hp = signal.butter(2, 110.0 / (SR * 0.5), btype="high", output="sos")
    pw_raw = signal.sosfilt(sos_pw_hp, pw_raw, axis=0)
    fc_pw = 340.0 + 420.0 * np.exp(-0.5 * ((t_pw - 56.8) / 3.6) ** 2)
    pw_filt = time_varying_lpf_24db(pw_raw, fc_pw, f_min=220.0, f_max=920.0, n_bands=8)
    # Smooth L -> R pan trajectory (-0.75 -> +0.80) as approaching Doppler limb sweeps frame
    pan_pw = -0.75 + 1.55 * smootherstep(0.05, 0.95, pw_u)
    gl_pw, gr_pw = constant_power_pan(pan_pw)
    pw_mono = 0.5 * (pw_filt[:, 0] + pw_filt[:, 1])
    pw_stereo_diff = 0.25 * (pw_filt[:, 0] - pw_filt[:, 1])
    sfx_bus[pw0:pw1, 0] += (pw_mono * gl_pw + pw_stereo_diff) * pw_env * 0.21
    sfx_bus[pw0:pw1, 1] += (pw_mono * gr_pw - pw_stereo_diff) * pw_env * 0.21

    # 4. Act V Debris Pass-Bys (62.5s - 74.5s)
    # 4a. 7 Crisp Stereo Doppler Boulder Whooshes alternating L->R and R->L
    whoosh_events = [
        (63.2, 1.45, -0.86, +0.86, 360.0, 0.24),
        (65.1, 1.30, +0.88, -0.84, 480.0, 0.27),
        (66.8, 1.55, -0.90, +0.88, 310.0, 0.29),
        (68.4, 1.25, +0.85, -0.88, 540.0, 0.26),
        (70.2, 1.50, -0.88, +0.85, 390.0, 0.28),
        (71.9, 1.35, +0.86, -0.85, 450.0, 0.22),
        (73.4, 1.20, -0.82, +0.80, 340.0, 0.16),
    ]
    for tp, dur, p0, p1, fc_w, am in whoosh_events:
        _add_doppler_boulder_whoosh(sfx_bus, tp, dur, p0, p1, fc_w, am, rng)

    # 4b. Delicate High-Frequency Crystalline Ice-Shimmer Transients (3.5 - 9 kHz, glassy, NOT retro chimes!)
    n_sparkles = 64
    for _ in range(n_sparkles):
        t_sp = float(rng.uniform(63.6, 73.6))
        taper = float(1.0 - smootherstep(71.8, 73.8, np.array([t_sp]))[0])
        if taper < 0.05:
            continue
        sp_dur = float(rng.uniform(0.035, 0.11))
        i0 = int(round(t_sp * SR))
        n_sp = int(round(sp_dur * SR))
        i1 = min(N_SAMPLES, i0 + n_sp)
        m = i1 - i0
        if m < 64:
            continue
        ts = np.arange(m, dtype=np.float64) / SR
        # Ultra-delicate filtered ice-crystal dust micro-glint (3.8 - 8.8 kHz)
        f_sp = float(rng.uniform(3800.0, 8800.0))
        bw_lo = max(3200.0, f_sp * 0.85)
        bw_hi = min(10500.0, f_sp * 1.15)
        noise_grain = rng.standard_normal(m)
        sos_sp = signal.butter(3, [bw_lo / (SR * 0.5), bw_hi / (SR * 0.5)], btype="band", output="sos")
        ice_burst = signal.sosfilt(sos_sp, noise_grain)
        ice_burst /= max(float(np.std(ice_burst)), 1e-9)
        sp_env = smootherstep(0.0, 0.008, ts) * np.exp(-ts / (sp_dur * 0.38))
        pan_sp = float(rng.uniform(-0.88, 0.88))
        gl, gr = constant_power_pan(pan_sp)
        sp_amp = float(rng.uniform(0.012, 0.024)) * taper
        sfx_bus[i0:i1, 0] += ice_burst * sp_env * (sp_amp * gl * 0.45)
        sfx_bus[i0:i1, 1] += ice_burst * sp_env * (sp_amp * gr * 0.45)
        sfx_wet_send[i0:i1, 0] += ice_burst * sp_env * (sp_amp * gl * 1.15)
        sfx_wet_send[i0:i1, 1] += ice_burst * sp_env * (sp_amp * gr * 1.15)

    # 5. Act VI Eclipse Ignition (76.9s - 79.4s): Clean Resonant Solar-Flare Swell & Crystalline Shimmer
    ec0, ec1 = int(76.85 * SR), int(80.2 * SR)
    n_ec = ec1 - ec0
    t_ec = np.arange(n_ec, dtype=np.float64) / SR + 76.85
    # Sharp luminous ignition right at 77.0s, graceful flare decay through 79.2s
    flare_env = smootherstep(76.90, 77.14, t_ec) * np.exp(-np.maximum(0.0, t_ec - 77.12) / 0.85) * (
        1.0 - smootherstep(79.2, 80.1, t_ec)
    )
    ec_noise = np.stack([pink_noise(n_ec, rng), pink_noise(n_ec, rng)], axis=1)
    sos_ec_hp = signal.butter(2, 380.0 / (SR * 0.5), btype="high", output="sos")
    ec_noise = signal.sosfilt(sos_ec_hp, ec_noise, axis=0)
    fc_ec = 450.0 + 4600.0 * smootherstep(76.92, 77.38, t_ec) * (1.0 - 0.55 * smootherstep(77.6, 79.5, t_ec))
    ec_flare = time_varying_lpf_24db(ec_noise, fc_ec, f_min=360.0, f_max=5600.0, n_bands=10)

    # Delicate crystalline diamond-ring high shimmer (D6/A6/F#6 glassy dust)
    sos_shim = signal.butter(3, [3200.0 / (SR * 0.5), 7800.0 / (SR * 0.5)], btype="band", output="sos")
    shim_raw = np.stack([rng.standard_normal(n_ec), rng.standard_normal(n_ec)], axis=1)
    shim_filt = signal.sosfilt(sos_shim, shim_raw, axis=0)
    shim_filt /= max(float(np.std(shim_filt)), 1e-9)
    # Softly tuned D-major diamond sparkle overtone
    d_glint = (
        0.50 * np.sin(2.0 * math.pi * 2349.32 * t_ec)
        + 0.35 * np.sin(2.0 * math.pi * 2959.96 * t_ec + 0.7)
        + 0.25 * np.sin(2.0 * math.pi * 3520.00 * t_ec + 1.9)
    )
    ec_sig = (ec_flare * 0.13 + shim_filt * 0.020 + d_glint[:, None] * 0.018) * flare_env[:, None]
    sos_ec_cap = signal.butter(4, 9200.0 / (SR * 0.5), btype="low", output="sos")
    ec_sig = signal.sosfilt(sos_ec_cap, ec_sig, axis=0)
    sfx_bus[ec0:ec1] += ec_sig
    sfx_wet_send[ec0:ec1] += ec_sig * 0.95

    # Convolve SFX shimmer/wind sends cleanly through the cathedral IR
    sfx_wet = convolve_stereo_ir(sfx_wet_send, ir)
    t_all = np.arange(N_SAMPLES, dtype=np.float64) / SR
    # Keep 74.5 - 76.9s clean so tension heartbeat owns that space
    t_duck = 1.0 - 0.85 * window_env(t_all, 73.9, 74.6, 76.85, 77.0)
    sfx_wet *= t_duck[:, None]

    stem2 = sfx_bus + sfx_wet * 0.42
    # Final silence gate at 90.0s
    stem2 *= (1.0 - smootherstep(88.8, 89.95, t_all))[:, None]
    return stem2, sc_trigger


# ---------------------------------------------------------------------------
# STEM 3 — Mono-Centered Sub-Bass (28 - 65 Hz) & Sidechain Ducking
# ---------------------------------------------------------------------------

def synthesize_stem3_sub(sc_trigger: np.ndarray) -> np.ndarray:
    log("Synthesizing Stem 3 (Strictly Mono 28-65 Hz Sub-Bass with -3.5 dB / 180 ms sidechain ducking)...")
    t = np.arange(N_SAMPLES, dtype=np.float64) / SR

    # Continuous pitch trajectory tracking the harmonic root across all 6 acts:
    # Act I-II: D1 (36.71) -> brief Bb1 (58.27) at 20-25.5s -> A1 (55.0) at 25.5-29.5s
    # Act III:  D1 (36.71) -> Bb1 (58.27) at 36-41s -> C1 (32.70) at 41-46s
    # Act IV:   Massive D1 (36.71) sagging gravitationally down to 34.65 Hz at closest approach (54-58.5s)
    # Act V:    Light D1 (36.71) tapering out by 74.0s
    # Tension:  Hushed D1 (36.71)
    # Act VI:   Tender deep D1 (36.71) blooming at 77.0s -> decaying smoothly into silence by 88.5s
    f_sub = np.full(N_SAMPLES, NOTES["D1"], dtype=np.float64)
    # Act II root movement
    f_sub += (NOTES["Bb1"] - NOTES["D1"]) * window_env(t, 19.6, 20.6, 24.8, 25.6)
    f_sub += (NOTES["A1"] - NOTES["D1"]) * window_env(t, 25.0, 26.0, 29.0, 29.8)
    # Act III root movement (Dm -> Bbmaj7 -> Csus4)
    f_sub += (NOTES["Bb1"] - NOTES["D1"]) * window_env(t, 35.4, 36.2, 40.4, 41.2)
    f_sub += (NOTES["C1"] - NOTES["D1"]) * window_env(t, 40.5, 41.3, 45.2, 46.2)
    # Act IV subtle relativistic gravitational sag at closest approach
    f_sub -= 2.06 * window_env(t, 52.5, 55.2, 57.8, 60.5)

    # Exact continuous phase integration
    phase = (2.0 * math.pi / SR) * np.cumsum(f_sub)
    # Pure fundamental + whisper of warm 2nd harmonic (strictly low-passed at 72 Hz)
    sub_wave = np.sin(phase) + 0.12 * np.sin(2.0 * phase)
    sos_sub_lp = signal.butter(4, 72.0 / (SR * 0.5), btype="low", output="sos")
    sos_sub_hp = signal.butter(4, 26.0 / (SR * 0.5), btype="high", output="sos")
    sub_wave = signal.sosfilt(sos_sub_lp, sub_wave)
    sub_wave = signal.sosfilt(sos_sub_hp, sub_wave)

    # Dynamic emotional sub-bass contour (whispered Act I/V, colossal Act IV, lush Act VI)
    sub_amp = (
        0.095 * window_env(t, 0.5, 4.2, 12.2, 14.0)            # Act I (vast & hushed)
        + 0.23 * window_env(t, 12.4, 15.0, 28.6, 30.2)         # Act II
        + 0.34 * window_env(t, 29.2, 31.8, 44.6, 46.2)         # Act III
        + 0.58 * window_env(t, 45.2, 48.0, 62.0, 64.0)         # Act IV (colossal!)
        + 0.085 * window_env(t, 63.0, 65.0, 72.0, 74.0)        # Act V (intimate)
        + 0.036 * window_env(t, 74.0, 74.7, 76.8, 77.1)        # Tension breath
        + 0.36 * smootherstep(77.0, 79.4, t) * (1.0 - smootherstep(83.8, 88.2, t))  # Act VI
    )

    # Sidechain ducking: -3.5 dB (factor 0.66834) triggered by Stem 2 transition impacts
    duck_depth = 1.0 - 10.0 ** (-3.5 / 20.0)  # ~0.33166
    sc_gain = 1.0 - duck_depth * np.clip(sc_trigger, 0.0, 1.0)

    mono_sub = sub_wave * sub_amp * sc_gain
    # Strictly mono-centered L == R (zero stereo phase cancellation!)
    return np.stack([mono_sub, mono_sub], axis=1)


# ---------------------------------------------------------------------------
# Optional Drop-In Score Override (`audio/score_stem.wav`)
# ---------------------------------------------------------------------------

def load_override_score_stem(path: Path) -> np.ndarray:
    """
    Load an external drop-in score WAV/audio file via FFmpeg -> 48 kHz stereo
    float64 PCM, trimmed or zero-padded cleanly to exact 90.000s (N_SAMPLES).
    """
    log(f"Drop-in score override detected: {path} — decoding & resampling to 48 kHz stereo...")
    cmd = [
        "ffmpeg", "-v", "error", "-i", str(path),
        "-ac", "2", "-ar", str(SR), "-f", "f64le", "pipe:1",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
    raw = np.frombuffer(proc.stdout, dtype=np.float64).reshape(-1, 2)
    out = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    n_copy = min(N_SAMPLES, raw.shape[0])
    out[:n_copy] = raw[:n_copy]
    # Gentle edge fades if trimmed
    if raw.shape[0] > N_SAMPLES:
        t_end = np.linspace(0.0, 1.0, int(0.5 * SR))
        out[-len(t_end):] *= (1.0 - t_end)[:, None]
    return out


# ---------------------------------------------------------------------------
# Mastering Chain, 4x Oversampled True-Peak Limiter & EBU R128 Calibration
# ---------------------------------------------------------------------------

def apply_mastering_eq(stereo: np.ndarray) -> np.ndarray:
    """
    Broadcast IMAX mastering EQ:
      - 22 Hz 24 dB/oct subsonic high-pass
      - 280 Hz -2.5 dB (Q = 1.2) low-mid mud dip
      - 10 kHz +1.5 dB analog air high-shelf
    """
    # 1. Subsonic high-pass (22 Hz, 24 dB/oct)
    sos_hp = signal.butter(4, 22.0 / (SR * 0.5), btype="high", output="sos")
    y = signal.sosfilt(sos_hp, stereo, axis=0)

    # 2. 280 Hz -2.5 dB Q=1.2 mud dip
    b_mud, a_mud = biquad_peaking(280.0, -2.5, 1.2, SR)
    y = signal.lfilter(b_mud, a_mud, y, axis=0)

    # 3. 10 kHz +1.5 dB analog air high-shelf
    b_air, a_air = biquad_high_shelf(10000.0, +1.5, 0.707, SR)
    y = signal.lfilter(b_air, a_air, y, axis=0)
    return y


def true_peak_limiter_4x(
    stereo: np.ndarray,
    ceiling_dbtp: float = -1.20,
    knee_db: float = 1.5,
) -> np.ndarray:
    """
    Clean 4x oversampled stereo-linked soft-knee true-peak brickwall limiter.
    Guarantees True Peak <= -1.1 dBTP with transparent dynamics preservation.
    """
    ceiling = 10.0 ** (ceiling_dbtp / 20.0)
    up = signal.resample_poly(stereo, 4, 1, axis=0)
    sr_up = SR * 4

    # Stereo-linked 4x peak detector: compute exact 4x block peaks at 2 kHz control rate (0.5 ms blocks)
    abs_peak = np.maximum(np.abs(up[:, 0]), np.abs(up[:, 1]))
    block_sz = sr_up // 2000  # 96 samples = 0.5 ms
    n_up = abs_peak.shape[0]
    n_blocks = (n_up + block_sz - 1) // block_sz
    pad_n = n_blocks * block_sz - n_up
    if pad_n > 0:
        padded = np.pad(abs_peak, (0, pad_n), mode="edge")
    else:
        padded = abs_peak
    blk_peak = np.max(padded.reshape(n_blocks, block_sz), axis=1)

    # 2.5 ms lookahead hold (5 blocks) + smooth 20 ms release at 2 kHz (takes < 1 ms!)
    blk_hold = ndimage.maximum_filter1d(blk_peak, size=5, mode="nearest")
    blk_smooth = ndimage.gaussian_filter1d(blk_hold, sigma=28.0, mode="nearest")
    blk_env = np.maximum(blk_hold, blk_smooth)

    # Upsample smooth control envelope to exact 192 kHz sample rate and clamp with sample peak
    idx_blk = np.linspace(0.0, n_blocks - 1.0, n_up)
    env = np.maximum(abs_peak, np.interp(idx_blk, np.arange(n_blocks, dtype=np.float64), blk_env))

    # Soft-knee gain computer in dB
    eps = 1e-12
    env_db = 20.0 * np.log10(np.maximum(env, eps))
    thresh_db = ceiling_dbtp - knee_db * 0.5
    over_db = env_db - thresh_db

    gain_db = np.zeros_like(env_db)
    in_knee = (over_db > 0.0) & (over_db < knee_db)
    above = over_db >= knee_db
    gain_db[in_knee] = -(over_db[in_knee] ** 2) / (2.0 * knee_db)
    gain_db[above] = ceiling_dbtp - env_db[above]

    gain_lin = 10.0 ** (gain_db / 20.0)
    limited_up = up * gain_lin[:, None]

    # Safety soft-clip strictly below ceiling * 1.005 before decimation
    hard_cap = ceiling * 1.004
    limited_up = np.clip(limited_up, -hard_cap, hard_cap)

    out = signal.resample_poly(limited_up, 1, 4, axis=0)
    # Match exact length
    if out.shape[0] > stereo.shape[0]:
        out = out[: stereo.shape[0]]
    elif out.shape[0] < stereo.shape[0]:
        pad = np.zeros((stereo.shape[0] - out.shape[0], 2), dtype=np.float64)
        out = np.vstack([out, pad])

    # Final safety guard in case decimation filter Gibbs ringing touched ceiling
    max_s = float(np.max(np.abs(out)))
    if max_s > ceiling:
        out *= ceiling / max_s
    return out


def write_wav_24bit(path: Path, stereo: np.ndarray, sr: int = SR, dither_rng: Optional[np.random.Generator] = None) -> int:
    """
    Write exact standard 44-byte RIFF/WAVE 24-bit signed little-endian PCM
    (`pcm_s24le`) with TPDF 24-bit dither.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    n_frames = stereo.shape[0]
    scale = 8388607.0  # 2^23 - 1

    x = np.clip(stereo, -1.0, 1.0)
    if dither_rng is not None:
        # 1-LSB TPDF dither
        dither = (dither_rng.random(x.shape) - dither_rng.random(x.shape)) / scale
        x = np.clip(x + dither, -1.0, 1.0)

    ints = np.rint(x * scale).astype("<i4")
    ints = np.clip(ints, -8388608, 8388607)
    # Interleave L, R -> pack lower 3 bytes of each int32 (little-endian 24-bit PCM)
    interleaved = ints.reshape(-1)
    raw_bytes = interleaved.view(np.uint8).reshape(-1, 4)[:, :3].tobytes()

    num_channels = 2
    bits_per_sample = 24
    block_align = num_channels * 3
    byte_rate = sr * block_align
    data_size = len(raw_bytes)
    riff_size = 36 + data_size

    header = (
        b"RIFF"
        + riff_size.to_bytes(4, "little")
        + b"WAVE"
        + b"fmt "
        + (16).to_bytes(4, "little")
        + (1).to_bytes(2, "little")
        + num_channels.to_bytes(2, "little")
        + sr.to_bytes(4, "little")
        + byte_rate.to_bytes(4, "little")
        + block_align.to_bytes(2, "little")
        + bits_per_sample.to_bytes(2, "little")
        + b"data"
        + data_size.to_bytes(4, "little")
    )

    with open(path, "wb") as f:
        f.write(header)
        f.write(raw_bytes)
    return 44 + data_size


def measure_ebur128(wav_path: Path) -> Dict[str, float]:
    """Run FFmpeg EBU R128 loudness & true peak analyzer and parse summary."""
    cmd = [
        "ffmpeg", "-hide_banner", "-nostats", "-i", str(wav_path),
        "-af", "ebur128=peak=true", "-f", "null", "-",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True)
    text = proc.stderr

    # Parse Summary block at end of ebur128 stderr output
    summary_idx = text.rfind("Summary:")
    block = text[summary_idx:] if summary_idx != -1 else text

    m_i = re.search(r"I:\s*([-\d.]+)\s*LUFS", block)
    m_lra = re.search(r"LRA:\s*([-\d.]+)\s*LU", block)
    m_tp = re.search(r"Peak:\s*([-\d.]+)\s*dBFS", block)
    if not (m_i and m_lra and m_tp):
        raise RuntimeError(f"Failed to parse FFmpeg ebur128 output:\n{block}")

    return {
        "integratedLufs": round(float(m_i.group(1)), 2),
        "lraLu": round(float(m_lra.group(1)), 2),
        "truePeakDbtp": round(float(m_tp.group(1)), 2),
    }


def compute_pcm_metrics(stereo: np.ndarray) -> Dict[str, object]:
    """Compute sample peak, RMS, clipping count, silence dip, and per-act RMS."""
    abs_all = np.abs(stereo)
    peak_lin = float(np.max(abs_all))
    clipping_samples = int(np.sum(abs_all >= 0.999))
    rms_lin = float(np.sqrt(np.mean(stereo * stereo)))

    def to_db(v: float) -> float:
        return -120.0 if v <= 1e-12 else round(20.0 * math.log10(v), 3)

    def win_rms_db(t0: float, t1: float) -> float:
        i0 = max(0, int(round(t0 * SR)))
        i1 = min(stereo.shape[0], int(round(t1 * SR)))
        if i1 <= i0:
            return -120.0
        seg = stereo[i0:i1]
        return to_db(float(np.sqrt(np.mean(seg * seg))))

    act_windows = [
        ("act1", 0.0, 14.0),
        ("act2", 14.0, 30.0),
        ("act3", 30.0, 46.0),
        ("act4", 46.0, 64.0),
        ("act5", 64.0, 77.0),
        ("act6", 77.0, 90.0),
    ]
    act_rms = {aid: win_rms_db(a, b) for aid, a, b in act_windows}
    rms_db = to_db(rms_lin)
    silence_dip_db = win_rms_db(74.8, 76.8)

    return {
        "peakLinear": round(peak_lin, 6),
        "peakDbfs": to_db(peak_lin),
        "rmsDbfs": rms_db,
        "clippingSamples": clipping_samples,
        "silenceDipDbfs": silence_dip_db,
        "silenceDropDb": round(rms_db - silence_dip_db, 3),
        "actRmsDbfs": act_rms,
    }


def encode_browser_mp3(wav_path: Path, mp3_path: Path) -> None:
    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-v", "error", "-i", str(wav_path),
        "-c:a", "libmp3lame", "-b:a", "320k", "-ar", str(SR), "-ac", "2",
        str(mp3_path),
    ]
    subprocess.run(cmd, check=True)


# ---------------------------------------------------------------------------
# Main Orchestrator
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description="Universe 3-Stem IMAX Audio Synthesizer & Mastering Engine")
    parser.add_argument("--out", default=str(ROOT_DIR / "dist" / "soundtrack_48k_24bit.wav"))
    parser.add_argument("--stems-dir", default=str(ROOT_DIR / "audio" / "stems"))
    parser.add_argument("--mp3-out", default=str(ROOT_DIR / "public" / "audio" / "soundtrack_48k.mp3"))
    parser.add_argument("--override-score", default=str(ROOT_DIR / "audio" / "score_stem.wav"))
    parser.add_argument("--target-lufs", type=float, default=-14.0)
    args = parser.parse_args()

    t_start = time.perf_counter()
    out_wav = Path(args.out).resolve()
    stems_dir = Path(args.stems_dir).resolve()
    mp3_out = Path(args.mp3_out).resolve()
    override_path = Path(args.override_score).resolve()

    rng_ir = np.random.default_rng(SEED + 101)
    rng_score = np.random.default_rng(SEED + 202)
    rng_sfx = np.random.default_rng(SEED + 303)
    rng_dither = np.random.default_rng(SEED + 404)

    log("Building 6.0-second algorithmic velvet-noise stereo cathedral IR...")
    ir = build_cathedral_velvet_ir(duration_s=6.0, rng=rng_ir)

    # Stem 1: Score (or optional drop-in override)
    used_override = False
    if override_path.is_file():
        stem1 = load_override_score_stem(override_path)
        used_override = True
    else:
        stem1 = synthesize_stem1_score(ir, rng_score)

    # Stem 2: Frame-accurate SFX + sidechain trigger
    stem2, sc_trigger = synthesize_stem2_sfx(ir, rng_sfx)

    # Stem 3: Strictly mono sub-bass with sidechain ducking
    stem3 = synthesize_stem3_sub(sc_trigger)

    # Sum 3 stems & apply broadcast mastering EQ
    log("Applying mastering EQ (22 Hz HPF, 280 Hz -2.5 dB dip, 10 kHz +1.5 dB air)...")
    pre_lim = apply_mastering_eq(stem1 + stem2 + stem3)

    # Enforce exact silence at 0.000s and 90.000s boundaries
    t_all = np.arange(N_SAMPLES, dtype=np.float64) / SR
    boundary = smootherstep(0.0, 0.025, t_all) * (1.0 - smootherstep(89.5, 89.96, t_all))
    pre_lim *= boundary[:, None]

    # Iterative EBU R128 loudness targeting (-14.0 LUFS, TP <= -1.1 dBTP)
    log("Running 4x oversampled true-peak limiter & EBU R128 loudness calibration...")
    total_gain = 1.0
    ceiling_dbtp = -1.25
    ebur = {}
    master = pre_lim

    for it in range(4):
        master = true_peak_limiter_4x(pre_lim * total_gain, ceiling_dbtp=ceiling_dbtp, knee_db=1.5)
        master *= boundary[:, None]
        wav_bytes = write_wav_24bit(out_wav, master, sr=SR, dither_rng=rng_dither)
        ebur = measure_ebur128(out_wav)
        log(
            f"Pass {it + 1}: I={ebur['integratedLufs']:.2f} LUFS, "
            f"LRA={ebur['lraLu']:.2f} LU, TP={ebur['truePeakDbtp']:.2f} dBTP"
        )
        delta_lufs = args.target_lufs - ebur["integratedLufs"]
        if abs(delta_lufs) <= 0.25 and ebur["truePeakDbtp"] <= -1.10:
            break
        if ebur["truePeakDbtp"] > -1.10:
            ceiling_dbtp -= (ebur["truePeakDbtp"] - (-1.25)) + 0.05
        total_gain *= 10.0 ** (delta_lufs / 20.0)

    # Save calibrated 3 stems under audio/stems/
    log(f"Writing 3 calibrated 24-bit stems to {stems_dir}...")
    stems_dir.mkdir(parents=True, exist_ok=True)
    stem1_path = stems_dir / "stem1_score.wav"
    stem2_path = stems_dir / "stem2_sfx.wav"
    stem3_path = stems_dir / "stem3_sub.wav"

    for spath, sbuf in [
        (stem1_path, np.clip(stem1 * total_gain, -0.95, 0.95)),
        (stem2_path, np.clip(stem2 * total_gain, -0.95, 0.95)),
        (stem3_path, np.clip(stem3 * total_gain, -0.95, 0.95)),
    ]:
        write_wav_24bit(spath, sbuf * boundary[:, None], sr=SR, dither_rng=rng_dither)

    # Encode 320 kbps browser playback MP3
    log(f"Encoding 320 kbps browser playback MP3 -> {mp3_out}...")
    encode_browser_mp3(out_wav, mp3_out)

    pcm_metrics = compute_pcm_metrics(master)
    elapsed_ms = round((time.perf_counter() - t_start) * 1000.0, 1)

    telemetry = {
        "outPath": str(out_wav),
        "bytes": wav_bytes,
        "sampleRate": SR,
        "duration": DURATION,
        "seed": SEED,
        "usedScoreOverride": used_override,
        "integratedLufs": ebur["integratedLufs"],
        "lraLu": ebur["lraLu"],
        "truePeakDbtp": ebur["truePeakDbtp"],
        "peakDbfs": pcm_metrics["peakDbfs"],
        "rmsDbfs": pcm_metrics["rmsDbfs"],
        "silenceDipDbfs": pcm_metrics["silenceDipDbfs"],
        "clippingSamples": pcm_metrics["clippingSamples"],
        "stems": {
            "score": str(stem1_path),
            "sfx": str(stem2_path),
            "sub": str(stem3_path),
        },
        "browserMp3": str(mp3_out),
        "renderMs": elapsed_ms,
        "metrics": {
            **pcm_metrics,
            **ebur,
        },
    }

    print(json.dumps(telemetry, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
