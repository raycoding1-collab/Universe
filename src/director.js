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
  getTransitionAtTime,
  getGlobalFlightState,
  DUAL_SCENE_TRANSITION_FRAG,
  SHUTTER_ACCUM_FRAG,
} from './transitions.js';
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
    this.shutterAccumTarget = null;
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
    this.transitionMat = null;
    this.shutterAccumMat = null;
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
    this._subState = this._createDefaultDirectorState();
    this._accumState = this._createDefaultDirectorState();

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
      suppressInterActFade: true,
      allowExtrapolate: false,
      sharedStarQuat: null,
      starSyncWeight: 0.0,
      flightMomentum: 1.0,
      starScreenUv: { x: 0.5, y: 0.5 },
    };
  }

  _resetDirectorState(state, t, flight = null, allowExtrapolate = false) {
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
    state.suppressInterActFade = true;
    state.allowExtrapolate = allowExtrapolate;
    state.sharedStarQuat = flight ? flight.sharedStarQuat : null;
    state.starSyncWeight = flight ? flight.starSyncWeight : 0.0;
    state.flightMomentum = flight ? flight.momentum : 1.0;
    state.starScreenUv.x = 0.5;
    state.starScreenUv.y = 0.5;
    return state;
  }

  _zeroAccumState(state, t) {
    state.exposureOffset = 0.0;
    state.bloomStrength = 0.0;
    state.streakStrength = 0.0;
    state.chromaticAberration = 0.0;
    state.grainStrength = 0.0;
    state.vignetteStrength = 0.0;
    state.dofStrength = 0.0;
    state.dofFocusRadius = 0.0;
    state.flareWhite = 0.0;
    state.fadeBlack = 0.0;
    state.resolution = this._resolutionVec;
    state.aspect = this.width / Math.max(1, this.height);
    state.globalTime = t;
    return state;
  }

  _accumulateState(accum, src, weight) {
    accum.exposureOffset += (src.exposureOffset || 0.0) * weight;
    accum.bloomStrength += (src.bloomStrength ?? 0.35) * weight;
    accum.streakStrength += (src.streakStrength ?? 0.22) * weight;
    accum.chromaticAberration += (src.chromaticAberration ?? 0.78) * weight;
    accum.grainStrength += (src.grainStrength ?? 0.025) * weight;
    accum.vignetteStrength += (src.vignetteStrength ?? 0.52) * weight;
    accum.dofStrength += (src.dofStrength ?? 0.0) * weight;
    accum.dofFocusRadius += (src.dofFocusRadius ?? 0.36) * weight;
    accum.flareWhite += (src.flareWhite ?? 0.0) * weight;
    accum.fadeBlack += (src.fadeBlack ?? 0.0) * weight;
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
      this.shutterAccumTarget,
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
    this.shutterAccumTarget = null;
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
    this.shutterAccumTarget = this._createTarget(w, h, false);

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

    this.transitionMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DUAL_SCENE_TRANSITION_FRAG,
      uniforms: {
        uTexA: { value: null },
        uTexB: { value: null },
        uMix: { value: 0.0 },
        uRawProgress: { value: 0.0 },
        uType: { value: 0 },
        uWarpCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uAspect: { value: this.width / Math.max(1, this.height) },
        uMomentum: { value: 1.0 },
        uTime: { value: 0.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.shutterAccumMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: SHUTTER_ACCUM_FRAG,
      uniforms: {
        uTex: { value: null },
        uWeight: { value: 0.25 },
      },
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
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
    // HARD BANS:
    // - ZERO full-screen white-out flashes anywhere in [0, 90s]
    // - ZERO inter-act fades to solid black anywhere in [0.35s, 87.5s]
    // - ONLY permitted fade to black: closing finale 87.5s -> 90.0s
    state.flareWhite = 0.0;

    if (t < 0.35) {
      // Ultra-brief gentle opening lift: starts visibly illuminated at t=0.0s (never solid black!)
      state.fadeBlack = clamp((1.0 - smootherstep(0.0, 0.35, t)) * 0.35, 0.0, 0.35);
    } else if (t < 87.5) {
      state.fadeBlack = 0.0;
    } else {
      state.fadeBlack = smootherstep(87.5, 90.0, t);
    }

    return state;
  }

  /**
   * Renders one linear HDR scene frame at exact timestamp t (either single active Act or
   * simultaneous dual-scene overlapping transition composited in linear HDR before post-processing).
   */
  _renderLinearHdrScene(t, outState) {
    const actInfo = getActAtTime(t);
    const flight = getGlobalFlightState(t);
    const trans = getTransitionAtTime(t);
    const aspect = this.width / Math.max(1, this.height);

    this.camera.aspect = aspect;
    this.cameraB.aspect = aspect;

    this._resetDirectorState(outState, t, flight, Boolean(trans));

    let hdrTexture = this.sceneTarget.texture;

    if (trans) {
      const actAMeta = ACTS[trans.fromAct];
      const actBMeta = ACTS[trans.toAct];
      const actA = this._ensureAct(trans.fromAct);
      const actB = this._ensureAct(trans.toAct);

      // Unclamped local timestamps allow smooth C2 velocity-tangent pre-roll (actB) and
      // post-roll (actA) so NEITHER scene ever sits frozen or dead-hovers during the 3.5s overlap!
      const localTA = t - actAMeta.start;
      const normA = localTA / actAMeta.duration;
      const stateA = this._resetDirectorState(this._stateA, t, flight, true);
      actA.update(localTA, normA, this.camera, stateA);

      this.renderer.setRenderTarget(this.sceneTarget);
      this.renderer.clear(true, true, false);
      this.renderer.render(actA.scene, this.camera);

      const localTB = t - actBMeta.start;
      const normB = localTB / actBMeta.duration;
      const stateB = this._resetDirectorState(this._stateB, t, flight, true);
      actB.update(localTB, normB, this.cameraB, stateB);

      this.renderer.setRenderTarget(this.sceneTargetB);
      this.renderer.clear(true, true, false);
      this.renderer.render(actB.scene, this.cameraB);

      // Composite both linear HDR scenes BEFORE bloom / anamorphic streak / ACES 2.0
      const tu = this.transitionMat.uniforms;
      tu.uTexA.value = this.sceneTarget.texture;
      tu.uTexB.value = this.sceneTargetB.texture;
      tu.uMix.value = trans.mix;
      tu.uRawProgress.value = trans.rawProgress;
      tu.uType.value = trans.type;
      tu.uWarpCenter.value.set(stateA.starScreenUv.x, stateA.starScreenUv.y);
      tu.uAspect.value = aspect;
      tu.uMomentum.value = flight.momentum;
      tu.uTime.value = t;

      this._runPass(this.transitionMat, this.sceneBlendTarget);
      hdrTexture = this.sceneBlendTarget.texture;

      // Smoothly interpolate optical grading parameters across the 3.5s dual-scene overlap
      const m = trans.mix;
      outState.exposureOffset = lerp(stateA.exposureOffset, stateB.exposureOffset, m);
      outState.bloomStrength = lerp(stateA.bloomStrength, stateB.bloomStrength, m);
      outState.streakStrength = lerp(stateA.streakStrength, stateB.streakStrength, m);
      outState.chromaticAberration = lerp(stateA.chromaticAberration, stateB.chromaticAberration, m);
      outState.grainStrength = lerp(stateA.grainStrength, stateB.grainStrength, m);
      outState.vignetteStrength = lerp(stateA.vignetteStrength, stateB.vignetteStrength, m);
      outState.dofStrength = lerp(stateA.dofStrength, stateB.dofStrength, m);
      outState.dofFocusRadius = lerp(stateA.dofFocusRadius, stateB.dofFocusRadius, m);
      outState.flareWhite = 0.0;
      outState.fadeBlack = 0.0;
    } else {
      const { actIndex, localT, normalizedT } = actInfo;
      const activeAct = this._ensureAct(actIndex);
      activeAct.update(localT, normalizedT, this.camera, outState);

      this.renderer.setRenderTarget(this.sceneTarget);
      this.renderer.clear(true, true, false);
      this.renderer.render(activeAct.scene, this.camera);
      hdrTexture = this.sceneTarget.texture;
    }

    this._applySeamlessTransitions(t, outState);
    return { hdrTexture, actInfo, transition: trans };
  }

  /**
   * Executes the locked Wave 5 multi-pass HDR cinema post-processing stack ONCE:
   * Pass 2-3: Soft-knee bloom extraction + 2x separable Gaussian blur
   * Pass 4-5: High-threshold horizontal Panavision anamorphic streak
   * Pass 6:   ACES 2.0 RRT+ODT + corner CA + subtle edge DoF + vignette + 2.5% film grain
   */
  _runPostProcess(hdrSourceTexture, finalState, t, actMeta) {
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
    return totalExposure;
  }

  renderAtTime(tRaw) {
    const t0 = performance.now();
    const t = clamp(Number(tRaw) || 0, 0.0, DURATION);

    this.renderer.info.reset();
    this.renderer.autoClear = true;

    const { hdrTexture, actInfo, transition } = this._renderLinearHdrScene(t, this._finalState);
    const { actIndex, act: actMeta, localT, normalizedT } = actInfo;

    const totalExposure = this._runPostProcess(hdrTexture, this._finalState, t, actMeta);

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
      transitionId: transition ? transition.window.id : null,
      subframes: 1,
      exposure: Number(totalExposure.toFixed(4)),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      renderMs,
    };
  }

  /**
   * 180-degree cinema shutter linear-HDR subframe accumulation BEFORE bloom / anamorphic streaks / ACES 2.0.
   * Integrates `subframes` evenly distributed samples across [t, t + 0.5 / fps] in linear HDR space.
   */
  renderShutterFrame(tRaw, subframes = 4, fps = 24) {
    const nSub = Math.max(1, Math.round(Number(subframes) || 1));
    if (nSub <= 1) {
      return this.renderAtTime(tRaw);
    }

    const t0 = performance.now();
    const baseT = clamp(Number(tRaw) || 0, 0.0, DURATION);
    const baseActInfo = getActAtTime(baseT);
    const baseTrans = getTransitionAtTime(baseT);
    const shutterDuration = 0.5 / Math.max(1, Number(fps) || 24);
    const weight = 1.0 / nSub;

    this.renderer.info.reset();
    this.renderer.autoClear = true;

    // Clear linear-HDR shutter accumulation buffer to exact black ONCE
    this.renderer.setRenderTarget(this.shutterAccumTarget);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear(true, false, false);

    const accumState = this._zeroAccumState(this._accumState, baseT);

    for (let k = 0; k < nSub; k++) {
      const tk = clamp(baseT + ((k + 0.5) * shutterDuration) / nSub, 0.0, DURATION);

      // Render linear HDR subframe cleanly with autoClear enabled
      this.renderer.autoClear = true;
      const { hdrTexture } = this._renderLinearHdrScene(tk, this._subState);

      // Additively accumulate (1 / nSub) of linear HDR subframe into shutterAccumTarget
      this.renderer.autoClear = false;
      this.shutterAccumMat.uniforms.uTex.value = hdrTexture;
      this.shutterAccumMat.uniforms.uWeight.value = weight;
      this._runPass(this.shutterAccumMat, this.shutterAccumTarget);

      this._accumulateState(accumState, this._subState, weight);
    }

    // Restore standard autoClear and run bloom + anamorphic streaks + ACES 2.0 ONCE
    this.renderer.autoClear = true;
    const totalExposure = this._runPostProcess(
      this.shutterAccumTarget.texture,
      accumState,
      baseT,
      baseActInfo.act
    );

    if (this.captureMode && this.gl) {
      this.gl.finish();
    }

    const renderMs = Number((performance.now() - t0).toFixed(2));
    return {
      t: Number(baseT.toFixed(4)),
      actId: baseActInfo.act.id,
      actIndex: baseActInfo.actIndex,
      localT: Number(baseActInfo.localT.toFixed(4)),
      normalizedT: Number(baseActInfo.normalizedT.toFixed(4)),
      transitionId: baseTrans ? baseTrans.window.id : null,
      subframes: nSub,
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
      this.transitionMat,
      this.shutterAccumMat,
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
