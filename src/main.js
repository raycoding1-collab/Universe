import { ACTS, DURATION, QUALITY_PRESETS, clamp, getActAtTime } from './config.js';
import { UniverseDirector } from './director.js';
import { UniverseAudioPlayer } from './audio.js';

function formatTimecode(sec) {
  const s = clamp(sec, 0, DURATION);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.floor((rem - whole) * 100);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

async function bootstrap() {
  const params = new URLSearchParams(window.location.search);
  const captureMode = params.get('capture') === '1' || params.get('capture') === 'true';
  const qualityParam = params.get('quality');
  const initialQuality =
    qualityParam && QUALITY_PRESETS[qualityParam]
      ? qualityParam
      : captureMode
      ? 'QA_FAST'
      : 'PREVIEW';

  const initialT = params.has('t') ? clamp(Number(params.get('t')) || 0, 0, DURATION) : 0.0;

  if (captureMode) {
    document.body.classList.add('capture-mode');
  }

  const canvas = document.getElementById('universe-canvas');
  const stageEl = document.getElementById('stage');
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingStatus = document.getElementById('loading-status');
  const hudEl = document.getElementById('hud');
  const actTitleEl = document.getElementById('act-title');
  const lensBadgeEl = document.getElementById('lens-badge');
  const timecodeEl = document.getElementById('timecode');
  const scrubberEl = document.getElementById('scrubber');
  const scrubberFillEl = document.getElementById('scrubber-fill');
  const scrubberThumbEl = document.getElementById('scrubber-thumb');
  const scrubberTooltipEl = document.getElementById('scrubber-tooltip');
  const actMarkersEl = document.getElementById('act-markers');
  const actPillsEl = document.getElementById('act-pills');
  const btnPlay = document.getElementById('btn-play');
  const playLabel = document.getElementById('play-label');
  const btnMute = document.getElementById('btn-mute');
  const muteLabel = document.getElementById('mute-label');
  const qualitySelect = document.getElementById('quality-select');
  const btnFullscreen = document.getElementById('btn-fullscreen');

  const director = new UniverseDirector(canvas, { captureMode });
  const audioPlayer = captureMode ? null : new UniverseAudioPlayer(DURATION);

  let currentTime = initialT;
  let isPlaying = false;
  let lastFrameNow = performance.now();
  let lastTelemetry = null;
  let isScrubbing = false;
  let hudHideTimer = null;

  // Determine initial render dimensions
  const preset = QUALITY_PRESETS[initialQuality];
  const explicitW = Number(params.get('width')) || 0;
  const explicitH = Number(params.get('height')) || 0;

  function computeInteractiveSize() {
    if (!stageEl) return { width: preset.width, height: preset.height };
    const rect = stageEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const activePreset = QUALITY_PRESETS[director.qualityName] || preset;
    const w = Math.max(320, Math.min(activePreset.width, Math.round(rect.width * dpr)));
    const h = Math.max(134, Math.min(activePreset.height, Math.round(rect.height * dpr)));
    return { width: w, height: h };
  }

  // Expose deterministic API immediately (ready flips true after init)
  const api = {
    ready: false,
    seek(t) {
      currentTime = clamp(Number(t) || 0, 0, DURATION);
      lastTelemetry = director.renderAtTime(currentTime);
      if (!captureMode) {
        updateHud(currentTime);
      }
      return lastTelemetry;
    },
    renderShutterFrame(t, subframes = 4, fps = 24) {
      currentTime = clamp(Number(t) || 0, 0, DURATION);
      lastTelemetry = director.renderShutterFrame(currentTime, subframes, fps);
      if (!captureMode) {
        updateHud(currentTime);
      }
      return lastTelemetry;
    },
    setSize(width, height) {
      const w = Math.max(16, Math.round(Number(width) || preset.width));
      const h = Math.max(16, Math.round(Number(height) || preset.height));
      director.setSize(w, h);
      return { width: w, height: h };
    },
    setQuality(qualityName) {
      director.setQuality(qualityName);
      if (!captureMode && qualitySelect && QUALITY_PRESETS[qualityName]) {
        qualitySelect.value = qualityName;
      }
      lastTelemetry = director.renderAtTime(currentTime);
      return lastTelemetry;
    },
    getTelemetry() {
      return lastTelemetry;
    },
    getErrors() {
      return director.getErrors();
    },
    getActAtTime,
    director,
  };
  window.__UNIVERSE__ = api;
  window.__setFrameTime = (t) => api.seek(t);

  // Build Act timeline markers & quick jump pills for interactive HUD
  const actPillButtons = [];
  if (!captureMode && actMarkersEl && actPillsEl) {
    const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
    ACTS.forEach((act, idx) => {
      if (idx > 0) {
        const tick = document.createElement('div');
        tick.className = 'act-tick';
        tick.style.left = `${(act.start / DURATION) * 100}%`;
        actMarkersEl.appendChild(tick);
      }
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'act-pill';
      pill.textContent = roman[idx] || String(idx + 1);
      pill.title = `${act.title} (${act.start.toFixed(0)}s)`;
      pill.addEventListener('click', () => {
        jumpToTime(act.start + 0.05);
      });
      actPillsEl.appendChild(pill);
      actPillButtons.push(pill);
    });
  }

  function updateHud(t) {
    if (captureMode) return;
    const info = getActAtTime(t);
    const pct = (clamp(t, 0, DURATION) / DURATION) * 100;

    if (actTitleEl) actTitleEl.textContent = info.act.title;
    if (lensBadgeEl) lensBadgeEl.textContent = info.act.focalMm || '';
    if (timecodeEl) timecodeEl.textContent = `${formatTimecode(t)} / ${formatTimecode(DURATION)}`;
    if (scrubberFillEl) scrubberFillEl.style.width = `${pct}%`;
    if (scrubberThumbEl) scrubberThumbEl.style.left = `${pct}%`;
    if (scrubberEl) scrubberEl.setAttribute('aria-valuenow', t.toFixed(2));

    for (let i = 0; i < actPillButtons.length; i++) {
      actPillButtons[i].classList.toggle('active', i === info.actIndex);
    }
  }

  function showHudTemporarily() {
    if (captureMode || !hudEl) return;
    hudEl.classList.remove('hud-hidden');
    clearTimeout(hudHideTimer);
    if (isPlaying) {
      hudHideTimer = setTimeout(() => {
        if (isPlaying && !isScrubbing) {
          hudEl.classList.add('hud-hidden');
        }
      }, 3500);
    }
  }

  async function setPlaying(nextPlaying) {
    if (captureMode) return;
    if (nextPlaying) {
      if (currentTime >= DURATION - 0.05) {
        currentTime = 0.0;
      }
      isPlaying = true;
      lastFrameNow = performance.now();
      if (playLabel) playLabel.textContent = 'Pause';
      if (audioPlayer) {
        try {
          await audioPlayer.play(currentTime);
        } catch {
          // Continue visual playback even if audio is blocked
        }
      }
      showHudTemporarily();
    } else {
      isPlaying = false;
      if (playLabel) playLabel.textContent = 'Play';
      if (audioPlayer) {
        audioPlayer.pause();
      }
      if (hudEl) hudEl.classList.remove('hud-hidden');
      clearTimeout(hudHideTimer);
    }
  }

  function jumpToTime(t) {
    currentTime = clamp(t, 0, DURATION);
    if (audioPlayer) {
      audioPlayer.seek(currentTime);
    }
    lastFrameNow = performance.now();
    lastTelemetry = director.renderAtTime(currentTime);
    updateHud(currentTime);
  }

  // Initialize WebGL2 HDR Director
  if (!captureMode && loadingStatus) {
    loadingStatus.textContent = `Initializing ${initialQuality} HDR Cinema Pipeline…`;
  }

  await director.init(initialQuality);

  if (captureMode) {
    const w = explicitW || preset.width;
    const h = explicitH || preset.height;
    director.setSize(w, h);
  } else {
    if (qualitySelect) qualitySelect.value = initialQuality;
    const sz = explicitW && explicitH ? { width: explicitW, height: explicitH } : computeInteractiveSize();
    director.setSize(sz.width, sz.height);
  }

  // Render initial deterministic frame (and flush in capture mode)
  lastTelemetry = director.renderAtTime(currentTime);
  if (!captureMode) {
    updateHud(currentTime);
    if (loadingOverlay) {
      loadingOverlay.classList.add('hidden');
    }
  }

  api.ready = true;

  // In capture mode, NEVER run a background rAF loop — render strictly on window.__UNIVERSE__.seek(t)
  if (captureMode) {
    return;
  }

  // Interactive HUD bindings
  if (btnPlay) {
    btnPlay.addEventListener('click', () => {
      setPlaying(!isPlaying);
    });
  }

  if (btnMute && audioPlayer) {
    btnMute.addEventListener('click', () => {
      audioPlayer.setMuted(!audioPlayer.isMuted);
      if (muteLabel) muteLabel.textContent = audioPlayer.isMuted ? 'Muted' : 'Audio On';
    });
  }

  if (qualitySelect) {
    qualitySelect.addEventListener('change', () => {
      const nextQ = qualitySelect.value;
      if (!QUALITY_PRESETS[nextQ]) return;
      director.setQuality(nextQ);
      const sz = computeInteractiveSize();
      director.setSize(sz.width, sz.height);
      lastTelemetry = director.renderAtTime(currentTime);
    });
  }

  if (btnFullscreen) {
    btnFullscreen.addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        } else {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore fullscreen rejection
      }
    });
  }

  if (scrubberEl) {
    const pointerToTime = (ev) => {
      const rect = scrubberEl.getBoundingClientRect();
      const u = clamp((ev.clientX - rect.left) / Math.max(rect.width, 1), 0, 1);
      return u * DURATION;
    };

    const updateTooltip = (ev) => {
      if (!scrubberTooltipEl) return;
      const rect = scrubberEl.getBoundingClientRect();
      const x = clamp(ev.clientX - rect.left, 0, rect.width);
      const t = (x / Math.max(rect.width, 1)) * DURATION;
      const info = getActAtTime(t);
      scrubberTooltipEl.style.left = `${x}px`;
      scrubberTooltipEl.textContent = `${info.act.title} • ${formatTimecode(t)}`;
    };

    scrubberEl.addEventListener('pointermove', (ev) => {
      updateTooltip(ev);
      if (isScrubbing) {
        jumpToTime(pointerToTime(ev));
      }
    });

    scrubberEl.addEventListener('pointerdown', (ev) => {
      isScrubbing = true;
      scrubberEl.setPointerCapture(ev.pointerId);
      updateTooltip(ev);
      jumpToTime(pointerToTime(ev));
    });

    scrubberEl.addEventListener('pointerup', (ev) => {
      if (isScrubbing) {
        isScrubbing = false;
        try {
          scrubberEl.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
      }
    });
  }

  // Keyboard shortcuts: Space (Play/Pause), M (Mute), F (Fullscreen), Left/Right (Seek)
  window.addEventListener('keydown', (ev) => {
    if (ev.target && (ev.target.tagName === 'SELECT' || ev.target.tagName === 'INPUT')) return;
    if (ev.code === 'Space') {
      ev.preventDefault();
      setPlaying(!isPlaying);
    } else if (ev.key === 'm' || ev.key === 'M') {
      if (audioPlayer) {
        audioPlayer.setMuted(!audioPlayer.isMuted);
        if (muteLabel) muteLabel.textContent = audioPlayer.isMuted ? 'Muted' : 'Audio On';
      }
    } else if (ev.key === 'f' || ev.key === 'F') {
      btnFullscreen?.click();
    } else if (ev.code === 'ArrowRight') {
      jumpToTime(currentTime + (ev.shiftKey ? 5.0 : 1.0));
    } else if (ev.code === 'ArrowLeft') {
      jumpToTime(currentTime - (ev.shiftKey ? 5.0 : 1.0));
    }
    showHudTemporarily();
  });

  window.addEventListener('mousemove', showHudTemporarily, { passive: true });
  window.addEventListener('resize', () => {
    if (explicitW && explicitH) return;
    const sz = computeInteractiveSize();
    director.setSize(sz.width, sz.height);
    lastTelemetry = director.renderAtTime(currentTime);
  });

  // Interactive playback rAF loop
  function tick(now) {
    requestAnimationFrame(tick);
    if (!isPlaying || isScrubbing) {
      lastFrameNow = now;
      return;
    }

    const dt = Math.min(0.1, Math.max(0, (now - lastFrameNow) / 1000));
    lastFrameNow = now;

    if (audioPlayer && audioPlayer.isPlaying) {
      currentTime = audioPlayer.getCurrentTime();
    } else {
      currentTime += dt;
    }

    if (currentTime >= DURATION) {
      currentTime = DURATION;
      lastTelemetry = director.renderAtTime(currentTime);
      updateHud(currentTime);
      setPlaying(false);
      return;
    }

    lastTelemetry = director.renderAtTime(currentTime);
    updateHud(currentTime);
  }

  requestAnimationFrame(tick);
}

bootstrap().catch((err) => {
  console.error('[UNIVERSE] Bootstrap error:', err);
  const status = document.getElementById('loading-status');
  if (status) status.textContent = `Init Error: ${err?.message || err}`;
});
