import * as THREE from 'three';
import {
  SEED,
  DURATION,
  ACTS,
  QUALITY_PRESETS,
  clamp,
  lerp,
  smootherstep,
  getActAtTime,
} from './config.js';
import {
  FULLSCREEN_VERT,
  BRIGHT_PASS_FRAG,
  BLUR_FRAG,
  ANAMORPHIC_BLUR_FRAG,
  CINEMA_COMPOSITE_FRAG,
} from './shaders/postprocess.glsl.js';
import { createAct1 } from './acts/act1_cosmic_web.js';
import { createAct2 } from './acts/act2_spiral_cathedral.js';
import { createAct3 } from './acts/act3_pillars.js';
import { createAct4 } from './acts/act4_black_hole.js';
import { createAct5 } from './acts/act5_genesis_worlds.js';
import { createAct6 } from './acts/act6_pale_blue.js';

const ACT_FACTORIES = [
  createAct1,
  createAct2,
  createAct3,
  createAct4,
  createAct5,
  createAct6,
];

// Inline linear-HDR optical match-dissolve shader for Act I -> Act II crossfade
const HDR_CROSSFADE_FRAG = /* glsl */ `
uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform float uMix;

varying vec2 vUv;

void main() {
  vec3 colA = max(texture2D(uTexA, vUv).rgb, vec3(0.0));
  vec3 colB = max(texture2D(uTexB, vUv).rgb, vec3(0.0));
  // Perceptual equal-luminance cross-envelope in linear HDR space:
  // exact 1.0/0.0 endpoints (zero seam at 12.8s & 14.3s) and zero midpoint dip
  float m = clamp(uMix, 0.0, 1.0);
  float c = cos(m * 1.57079633);
  float s = sin(m * 1.57079633);
  float wA = pow(max(c, 0.0), 1.42);
  float wB = pow(max(s, 0.0), 1.42);
  vec3 blended = colA * wA + colB * wB;
  gl_FragColor = vec4(blended, 1.0);
}
`;

// Optical match-dissolve window between Act I (0..14s) and Act II (14..30s)
const DISSOLVE_12_START = 12.8;
const DISSOLVE_12_END = 14.3;

export class UniverseDirector {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.captureMode = Boolean(options.captureMode);
    this.seed = options.seed ?? SEED;
    this.qualityName = 'QA_FAST';
    this.qualityConfig = { ...QUALITY_PRESETS.QA_FAST };

    this.width = this.qualityConfig.width;
    this.height = this.qualityConfig.height;

    this.renderer = null;
    this.gl = null;
    this.hdrType = THREE.HalfFloatType;
    this.errors = [];

    this.camera = null;
    this.cameraB = null;

    // Multi-pass HDR render targets
    this.sceneTarget = null;
    this.sceneTargetB = null;
    this.sceneBlendTarget = null;
    this.brightBloomTarget = null;
    this.blurA = null;
    this.blurB = null;
    this.brightStreakTarget = null;
    this.streakA = null;
    this.streakB = null;

    // Fullscreen post-processing quad & materials
    this.postScene = null;
    this.postCamera = null;
    this.postQuad = null;
    this.postQuadGeo = null;
    this.crossfadeMat = null;
    this.brightBloomMat = null;
    this.blurMat = null;
    this.brightStreakMat = null;
    this.anamorphicMat = null;
    this.compositeMat = null;

    // Cached Act instances (lazy initialized, cleanly rebuilt on setQuality)
    this.acts = new Array(ACT_FACTORIES.length).fill(null);

    // Reusable per-frame state objects (zero per-frame allocations)
    this._resolutionVec = new THREE.Vector2(this.width, this.height);
    this._stateA = this._createDefaultDirectorState();
    this._stateB = this._createDefaultDirectorState();
    this._finalState = this._createDefaultDirectorState();

    this._onContextLost = (ev) => {
      ev.preventDefault();
      this.errors.push('WebGL context lost');
    };
  }

  _createDefaultDirectorState() {
    return {
      exposureOffset: 0.0,
      bloomStrength: 0.35,
      streakStrength: 0.22,
      chromaticAberration: 0.78,
      grainStrength: 0.025,
      vignetteStrength: 0.52,
      dofStrength: 0.0,
      dofFocusRadius: 0.36,
      flareWhite: 0.0,
      fadeBlack: 0.0,
      resolution: this._resolutionVec,
      aspect: this.width / Math.max(1, this.height),
      globalTime: 0.0,
    };
  }

  _resetDirectorState(state, t) {
    state.exposureOffset = 0.0;
    state.bloomStrength = 0.35;
    state.streakStrength = 0.22;
    state.chromaticAberration = 0.78;
    state.grainStrength = 0.025;
    state.vignetteStrength = 0.52;
    state.dofStrength = 0.0;
    state.dofFocusRadius = 0.36;
    state.flareWhite = 0.0;
    state.fadeBlack = 0.0;
    state.resolution = this._resolutionVec;
    state.aspect = this.width / Math.max(1, this.height);
    state.globalTime = t;
    return state;
  }

  async init(qualityName = 'QA_FAST') {
    const resolvedQuality = QUALITY_PRESETS[qualityName] ? qualityName : 'QA_FAST';
    this.qualityName = resolvedQuality;
    this.qualityConfig = { ...QUALITY_PRESETS[resolvedQuality] };
    this.width = this.qualityConfig.width;
    this.height = this.qualityConfig.height;
    this._resolutionVec.set(this.width, this.height);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = true;
    this.renderer.info.autoReset = false;
    this.renderer.setSize(this.width, this.height, false);

    // Collect every GLSL compile / link error cleanly
    this.renderer.debug.checkShaderErrors = true;
    this.renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      const vertLog = vertexShader ? gl.getShaderInfoLog(vertexShader) : '';
      const fragLog = fragmentShader ? gl.getShaderInfoLog(fragmentShader) : '';
      const progLog = program ? gl.getProgramInfoLog(program) : '';
      const msg = `[ShaderError] ${progLog || ''} ${vertLog || ''} ${fragLog || ''}`.trim();
      this.errors.push(msg);
      console.error(msg);
    };

    this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);

    this.gl = this.renderer.getContext();
    this._detectHdrSupport();

    const aspect = this.width / Math.max(1, this.height);
    this.camera = new THREE.PerspectiveCamera(35.4, aspect, 0.25, 900.0);
    this.cameraB = new THREE.PerspectiveCamera(25.0, aspect, 0.25, 900.0);

    this._initPostPipeline();
    this._allocateRenderTargets(this.width, this.height);

    // Pre-warm Act I so frame 0 renders instantaneously
    this._ensureAct(0);
  }

  _detectHdrSupport() {
    const gl = this.gl;
    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    if (!isWebGL2) {
      this.errors.push('WebGL2 context unavailable; falling back to WebGL1.');
    }

    const hasColorBufferFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    const hasColorBufferHalfFloat = Boolean(gl.getExtension('EXT_color_buffer_half_float'));
    gl.getExtension('OES_texture_float_linear');
    gl.getExtension('OES_texture_half_float_linear');

    if (isWebGL2 && (hasColorBufferFloat || hasColorBufferHalfFloat)) {
      this.hdrType = THREE.HalfFloatType;
    } else if (hasColorBufferHalfFloat) {
      this.hdrType = THREE.HalfFloatType;
    } else {
      this.hdrType = THREE.UnsignedByteType;
      this.errors.push('HDR HalfFloat render target extension unavailable; using UnsignedByteType.');
    }
  }

  _createTarget(width, height, depthBuffer = false) {
    const rt = new THREE.WebGLRenderTarget(Math.max(2, width), Math.max(2, height), {
      type: this.hdrType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
    return rt;
  }

  _disposeRenderTargets() {
    const targets = [
      this.sceneTarget,
      this.sceneTargetB,
      this.sceneBlendTarget,
      this.brightBloomTarget,
      this.blurA,
      this.blurB,
      this.brightStreakTarget,
      this.streakA,
      this.streakB,
    ];
    for (const rt of targets) {
      if (rt) rt.dispose();
    }
    this.sceneTarget = null;
    this.sceneTargetB = null;
    this.sceneBlendTarget = null;
    this.brightBloomTarget = null;
    this.blurA = null;
    this.blurB = null;
    this.brightStreakTarget = null;
    this.streakA = null;
    this.streakB = null;
  }

  _allocateRenderTargets(width, height) {
    this._disposeRenderTargets();

    const w = Math.max(16, Math.round(width));
    const h = Math.max(16, Math.round(height));
    const halfW = Math.max(2, Math.floor(w / 2));
    const halfH = Math.max(2, Math.floor(h / 2));
    // Full vertical resolution (1:1 vertically) + half horizontal resolution for razor-thin
    // optically sharp horizontal Panavision anamorphic streaks with zero vertical thickening
    const streakW = halfW;
    const streakH = h;

    this.sceneTarget = this._createTarget(w, h, true);
    this.sceneTargetB = this._createTarget(w, h, true);
    this.sceneBlendTarget = this._createTarget(w, h, false);

    this.brightBloomTarget = this._createTarget(halfW, halfH, false);
    this.blurA = this._createTarget(halfW, halfH, false);
    this.blurB = this._createTarget(halfW, halfH, false);

    this.brightStreakTarget = this._createTarget(streakW, streakH, false);
    this.streakA = this._createTarget(streakW, streakH, false);
    this.streakB = this._createTarget(streakW, streakH, false);
  }

  _initPostPipeline() {
    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postQuadGeo = new THREE.PlaneGeometry(2, 2);

    this.crossfadeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: HDR_CROSSFADE_FRAG,
      uniforms: {
        uTexA: { value: null },
        uTexB: { value: null },
        uMix: { value: 0.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.brightBloomMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_PASS_FRAG,
      uniforms: {
        uTex: { value: null },
        uThreshold: { value: 1.5 },
        uKnee: { value: 0.55 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: {
        uTex: { value: null },
        uResolution: { value: new THREE.Vector2(640, 268) },
        uDirection: { value: new THREE.Vector2(1, 0) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.brightStreakMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_PASS_FRAG,
      uniforms: {
        uTex: { value: null },
        uThreshold: { value: 3.6 },
        uKnee: { value: 0.4 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.anamorphicMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ANAMORPHIC_BLUR_FRAG,
      uniforms: {
        uTex: { value: null },
        uResolution: { value: new THREE.Vector2(320, 134) },
        uStepScale: { value: 1.8 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CINEMA_COMPOSITE_FRAG,
      uniforms: {
        uSceneTex: { value: null },
        uBloomTex: { value: null },
        uStreakTex: { value: null },
        uResolution: { value: new THREE.Vector2(this.width, this.height) },
        uTime: { value: 0.0 },
        uExposure: { value: 0.0 },
        uBloomStrength: { value: 0.35 },
        uStreakStrength: { value: 0.22 },
        uChromaticAberration: { value: 0.78 },
        uGrainStrength: { value: 0.025 },
        uVignetteStrength: { value: 0.52 },
        uFadeBlack: { value: 0.0 },
        uFlareWhite: { value: 0.0 },
        uDofStrength: { value: 0.0 },
        uDofFocusRadius: { value: 0.36 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.postQuad = new THREE.Mesh(this.postQuadGeo, this.compositeMat);
    this.postQuad.frustumCulled = false;
    this.postScene.add(this.postQuad);
  }

  _ensureAct(actIndex) {
    if (actIndex < 0 || actIndex >= ACT_FACTORIES.length) return null;
    if (!this.acts[actIndex]) {
      const act = ACT_FACTORIES[actIndex]();
      act.init(this.seed, this.qualityConfig);
      this.acts[actIndex] = act;
    }
    return this.acts[actIndex];
  }

  _disposeActs() {
    for (let i = 0; i < this.acts.length; i++) {
      if (this.acts[i]) {
        try {
          this.acts[i].dispose();
        } catch (err) {
          this.errors.push(`Act ${i + 1} dispose error: ${err?.message || err}`);
        }
        this.acts[i] = null;
      }
    }
  }

  setSize(width, height) {
    const w = Math.max(16, Math.round(width));
    const h = Math.max(16, Math.round(height));
    if (w === this.width && h === this.height && this.sceneTarget) {
      return;
    }

    this.width = w;
    this.height = h;
    this._resolutionVec.set(w, h);

    if (this.renderer) {
      this.renderer.setSize(w, h, false);
    }
    const aspect = w / Math.max(1, h);
    if (this.camera) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    if (this.cameraB) {
      this.cameraB.aspect = aspect;
      this.cameraB.updateProjectionMatrix();
    }
    this._allocateRenderTargets(w, h);
  }

  setQuality(qualityName) {
    if (!QUALITY_PRESETS[qualityName]) {
      return;
    }
    if (this.qualityName === qualityName) {
      return;
    }
    this.qualityName = qualityName;
    this.qualityConfig = { ...QUALITY_PRESETS[qualityName] };

    // Cleanly dispose & rebuild acts with updated particle/step budgets
    this._disposeActs();
    this.setSize(this.qualityConfig.width, this.qualityConfig.height);
    this._ensureAct(0);
  }

  _runPass(material, target) {
    this.postQuad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.postScene, this.postCamera);
  }

  _applySeamlessTransitions(t, state) {
    // Act II -> Act III dark carbonaceous dust-lane wipe (29.50s -> 30.35s):
    // Peak fadeBlack lowered to 0.38 (<= 0.42 cap) so Act II's foreground uWallFade dust cloud
    // + director fade never crush frames below p99Luma >= 0.03 (zero all-black frames)
    if (t >= 28.5 && t <= 31.3) {
      const dustWipeEnv =
        smootherstep(29.50, 29.92, t) * (1.0 - smootherstep(30.02, 30.35, t)) * 0.38;
      state.fadeBlack = clamp(dustWipeEnv, 0.0, 0.42);
    }

    // Act III -> Act IV crepuscular god-ray flare bridge right across t = 46.0s
    if (t >= 44.8 && t <= 47.0) {
      const bridgeFlare = Math.exp(-Math.pow((t - 46.0) / 0.28, 2)) * 0.90;
      state.flareWhite = Math.max(state.flareWhite, bridgeFlare);
    }

    // Act IV -> Act V debris whip-occluder guard (strictly <= 0.78 so zero crushed black frames)
    if (t >= 62.9 && t <= 64.9) {
      const whipDip = Math.exp(-Math.pow((t - 64.0) / 0.24, 2)) * 0.78;
      state.fadeBlack = clamp(Math.max(state.fadeBlack * 0.76, whipDip), 0.0, 0.78);
    }

    // Act V -> Act VI terrestrial umbra into total solar eclipse diamond-ring ignition:
    // Deep umbra across 76.15..77.0s (strictly <= 0.78), lifting cleanly to 0.0 by t = 77.20s
    // so the igniting diamond-ring crescent (77.2..80.5s) locks with the Act VI chord at 77.05s
    if (t >= 75.5 && t <= 77.9) {
      if (t < 77.0) {
        const umbraIn = smootherstep(76.15, 76.92, t) * 0.78;
        state.fadeBlack = clamp(Math.max(state.fadeBlack * 0.76, umbraIn), 0.0, 0.78);
      } else {
        const eclipseLift = (1.0 - smootherstep(76.96, 77.20, t)) * 0.78;
        state.fadeBlack = clamp(Math.min(state.fadeBlack, eclipseLift), 0.0, 0.78);
      }
    }

    // Reverent 3-second final fade to pure black (87.0s -> 90.0s)
    if (t >= 87.0) {
      const finaleFade = smootherstep(87.0, 89.95, t);
      state.fadeBlack = clamp(Math.max(state.fadeBlack, finaleFade), 0.0, 1.0);
    }

    return state;
  }

  renderAtTime(tRaw) {
    const t0 = performance.now();
    const t = clamp(Number(tRaw) || 0, 0.0, DURATION);
    const actInfo = getActAtTime(t);
    const { actIndex, act: actMeta, localT, normalizedT } = actInfo;

    const aspect = this.width / Math.max(1, this.height);
    this.camera.aspect = aspect;
    this.cameraB.aspect = aspect;

    this.renderer.info.reset();

    let hdrSourceTexture = this.sceneTarget.texture;
    const finalState = this._resetDirectorState(this._finalState, t);

    // Check Act I -> Act II optical match-dissolve window [12.8, 14.3]
    const inDissolve12 = t > DISSOLVE_12_START && t < DISSOLVE_12_END;

    if (inDissolve12) {
      const mixAlpha = smootherstep(DISSOLVE_12_START, DISSOLVE_12_END, t);
      const act1Meta = ACTS[0];
      const act2Meta = ACTS[1];

      const act1 = this._ensureAct(0);
      const act2 = this._ensureAct(1);

      const localT1 = clamp(t - act1Meta.start, 0.0, act1Meta.duration);
      const norm1 = clamp(localT1 / act1Meta.duration, 0.0, 1.0);
      const state1 = this._resetDirectorState(this._stateA, t);
      act1.update(localT1, norm1, this.camera, state1);

      this.renderer.setRenderTarget(this.sceneTarget);
      this.renderer.clear(true, true, false);
      this.renderer.render(act1.scene, this.camera);

      // Act II opens smoothly at localT >= 0 while dissolving in from Act I's resolved proto-spiral
      const localT2 = clamp(t - act2Meta.start, 0.0, act2Meta.duration);
      const norm2 = clamp(localT2 / act2Meta.duration, 0.0, 1.0);
      const state2 = this._resetDirectorState(this._stateB, t);
      act2.update(localT2, norm2, this.cameraB, state2);

      this.renderer.setRenderTarget(this.sceneTargetB);
      this.renderer.clear(true, true, false);
      this.renderer.render(act2.scene, this.cameraB);

      // Optical match-dissolve in linear HDR before bloom/streak/ACES
      this.crossfadeMat.uniforms.uTexA.value = this.sceneTarget.texture;
      this.crossfadeMat.uniforms.uTexB.value = this.sceneTargetB.texture;
      this.crossfadeMat.uniforms.uMix.value = mixAlpha;
      this._runPass(this.crossfadeMat, this.sceneBlendTarget);
      hdrSourceTexture = this.sceneBlendTarget.texture;

      // Smoothly interpolate optical grading across the match-dissolve
      finalState.exposureOffset = lerp(state1.exposureOffset, state2.exposureOffset, mixAlpha);
      finalState.bloomStrength = lerp(state1.bloomStrength, state2.bloomStrength, mixAlpha);
      finalState.streakStrength = lerp(state1.streakStrength, state2.streakStrength, mixAlpha);
      finalState.dofStrength = lerp(state1.dofStrength, state2.dofStrength, mixAlpha);
      finalState.dofFocusRadius = lerp(state1.dofFocusRadius, state2.dofFocusRadius, mixAlpha);
      finalState.flareWhite = lerp(state1.flareWhite, state2.flareWhite, mixAlpha);
      finalState.fadeBlack = 0.0;
    } else {
      const activeAct = this._ensureAct(actIndex);
      activeAct.update(localT, normalizedT, this.camera, finalState);

      this.renderer.setRenderTarget(this.sceneTarget);
      this.renderer.clear(true, true, false);
      this.renderer.render(activeAct.scene, this.camera);
      hdrSourceTexture = this.sceneTarget.texture;
    }

    this._applySeamlessTransitions(t, finalState);

    // --- Pass 2: Bright-pass extraction for Bloom (threshold 1.5, half-res) ---
    this.brightBloomMat.uniforms.uTex.value = hdrSourceTexture;
    this.brightBloomMat.uniforms.uThreshold.value = 1.5;
    this.brightBloomMat.uniforms.uKnee.value = 0.55;
    this._runPass(this.brightBloomMat, this.brightBloomTarget);

    // --- Pass 3: 2x Ping-pong separable Gaussian blur (H1 -> V1 -> H2 -> V2) ---
    this.blurMat.uniforms.uResolution.value.set(this.blurA.width, this.blurA.height);

    // Iteration 1 (radius 1.0)
    this.blurMat.uniforms.uTex.value = this.brightBloomTarget.texture;
    this.blurMat.uniforms.uDirection.value.set(1.0, 0.0);
    this._runPass(this.blurMat, this.blurA);

    this.blurMat.uniforms.uTex.value = this.blurA.texture;
    this.blurMat.uniforms.uDirection.value.set(0.0, 1.0);
    this._runPass(this.blurMat, this.blurB);

    // Iteration 2 (wider smooth cinema halation radius 2.0)
    this.blurMat.uniforms.uTex.value = this.blurB.texture;
    this.blurMat.uniforms.uDirection.value.set(2.0, 0.0);
    this._runPass(this.blurMat, this.blurA);

    this.blurMat.uniforms.uTex.value = this.blurA.texture;
    this.blurMat.uniforms.uDirection.value.set(0.0, 2.0);
    this._runPass(this.blurMat, this.blurB);

    // --- Pass 4: Bright-pass extraction for Anamorphic Streak (threshold 3.6, knee 0.4, full vertical res) ---
    this.brightStreakMat.uniforms.uTex.value = hdrSourceTexture;
    this.brightStreakMat.uniforms.uThreshold.value = 3.6;
    this.brightStreakMat.uniforms.uKnee.value = 0.4;
    this._runPass(this.brightStreakMat, this.brightStreakTarget);

    // --- Pass 5: 2x Purely Horizontal Wide Anamorphic Optical Streak passes (zero vertical blur) ---
    this.anamorphicMat.uniforms.uResolution.value.set(this.streakA.width, this.streakA.height);

    this.anamorphicMat.uniforms.uTex.value = this.brightStreakTarget.texture;
    this.anamorphicMat.uniforms.uStepScale.value = 2.2;
    this._runPass(this.anamorphicMat, this.streakA);

    this.anamorphicMat.uniforms.uTex.value = this.streakA.texture;
    this.anamorphicMat.uniforms.uStepScale.value = 4.8;
    this._runPass(this.anamorphicMat, this.streakB);

    // --- Pass 6: Final Cinema Composite (ACES 2.0 + corner CA + 2.5% film grain + vignette + DoF) ---
    const totalExposure = (actMeta.exposureBase || 0.0) + (finalState.exposureOffset || 0.0);
    const cu = this.compositeMat.uniforms;
    cu.uSceneTex.value = hdrSourceTexture;
    cu.uBloomTex.value = this.blurB.texture;
    cu.uStreakTex.value = this.streakB.texture;
    cu.uResolution.value.set(this.width, this.height);
    cu.uTime.value = t;
    cu.uExposure.value = totalExposure;
    cu.uBloomStrength.value = clamp(finalState.bloomStrength ?? 0.35, 0.0, 1.5);
    // Subtle restrained optical streak intensity (0.14..0.22 nominal peak)
    const rawStreak = clamp(finalState.streakStrength ?? 0.22, 0.0, 1.0);
    cu.uStreakStrength.value = rawStreak <= 0.001 ? 0.0 : clamp(0.11 + rawStreak * 0.22, 0.0, 0.22);
    cu.uChromaticAberration.value = clamp(finalState.chromaticAberration ?? 0.78, 0.0, 1.15);
    cu.uGrainStrength.value = clamp(finalState.grainStrength ?? 0.025, 0.0, 0.05);
    cu.uVignetteStrength.value = clamp(finalState.vignetteStrength ?? 0.52, 0.0, 1.0);
    cu.uFadeBlack.value = clamp(finalState.fadeBlack ?? 0.0, 0.0, 1.0);
    cu.uFlareWhite.value = clamp(finalState.flareWhite ?? 0.0, 0.0, 1.0);
    cu.uDofStrength.value = clamp(finalState.dofStrength ?? 0.0, 0.0, 1.0);
    cu.uDofFocusRadius.value = clamp(finalState.dofFocusRadius ?? 0.36, 0.05, 1.0);

    this._runPass(this.compositeMat, null);

    // Guarantee GPU/SwiftShader command completion before screenshot in capture mode
    if (this.captureMode && this.gl) {
      this.gl.finish();
    }

    const renderMs = Number((performance.now() - t0).toFixed(2));
    return {
      t: Number(t.toFixed(4)),
      actId: actMeta.id,
      actIndex,
      localT: Number(localT.toFixed(4)),
      normalizedT: Number(normalizedT.toFixed(4)),
      exposure: Number(totalExposure.toFixed(4)),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      renderMs,
    };
  }

  getErrors() {
    return this.errors.slice();
  }

  dispose() {
    this._disposeActs();
    this._disposeRenderTargets();

    const mats = [
      this.crossfadeMat,
      this.brightBloomMat,
      this.blurMat,
      this.brightStreakMat,
      this.anamorphicMat,
      this.compositeMat,
    ];
    for (const m of mats) {
      if (m) m.dispose();
    }
    if (this.postQuadGeo) this.postQuadGeo.dispose();

    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this._onContextLost, false);
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
