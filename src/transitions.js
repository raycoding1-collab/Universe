import * as THREE from 'three';
import { DURATION, clamp, lerp, smoothstep, smootherstep } from './config.js';

/**
 * 5 True Unbroken Single-Take 3.5-second Dual-Scene Overlapping Transition Windows.
 * Every hero still (t = 4.0, 18.0, 26.0, 34.0, 42.5, 51.0, 68.0, 73.5, 80.5, 85.5s)
 * sits strictly outside these windows so locked Wave 5 hero frames remain 100% intact.
 */
export const TRANSITION_WINDOWS = [
  {
    id: 't1_web_to_galaxy',
    type: 0,
    fromAct: 0,
    toAct: 1,
    start: 11.0,
    end: 14.5,
    duration: 3.5,
    name: 'Forward Z-Momentum Cosmic Web → Spiral Galaxy',
  },
  {
    id: 't2_galaxy_to_pillars',
    type: 1,
    fromAct: 1,
    toAct: 2,
    start: 27.5,
    end: 31.0,
    duration: 3.5,
    name: 'Ruby H-II Knot & Carbonaceous Dust Dive → Deep-Z Pillars Emergence',
  },
  {
    id: 't3_pillars_to_blackhole',
    type: 2,
    fromAct: 2,
    toAct: 3,
    start: 43.5,
    end: 47.0,
    duration: 3.5,
    name: 'Newborn Star Gravitational-Lensing Inward Warp → Kerr Photon Ring & Accretion Plane',
  },
  {
    id: 't4_blackhole_to_genesis',
    type: 3,
    fromAct: 3,
    toAct: 4,
    start: 61.0,
    end: 64.5,
    duration: 3.5,
    name: 'Accretion Limb Skim + Streaming Backlit Debris Parallax → Cassini Ringed Gas Giant',
  },
  {
    id: 't5_genesis_to_paleblue',
    type: 4,
    fromAct: 4,
    toAct: 5,
    start: 74.5,
    end: 78.0,
    duration: 3.5,
    name: 'Continuous Dark Planetary Limb Orbital Sweep → Solar Diamond-Ring Ignition',
  },
];

/**
 * Returns active dual-scene transition descriptor at global time t, or null outside overlaps.
 */
export function getTransitionAtTime(t) {
  const ct = clamp(Number(t) || 0, 0.0, DURATION);
  for (let i = 0; i < TRANSITION_WINDOWS.length; i++) {
    const win = TRANSITION_WINDOWS[i];
    if (ct > win.start && ct < win.end) {
      const rawProgress = clamp((ct - win.start) / win.duration, 0.0, 1.0);
      const mix = smootherstep(0.0, 1.0, rawProgress);
      const envelope = Math.sin(mix * Math.PI);
      return {
        window: win,
        index: i,
        type: win.type,
        fromAct: win.fromAct,
        toAct: win.toAct,
        rawProgress,
        mix,
        envelope,
      };
    }
  }
  return null;
}

// Pre-computed C2-smooth global orbital keyframe quaternions spanning t = 0..90s
// in one consistent prograde cosmic flight sense (never snapping or reversing at boundaries).
const FLIGHT_QUAT_KEYS = [
  { t: 0.0, euler: new THREE.Euler(0.0, 0.0, 0.0, 'YXZ') },
  { t: 12.75, euler: new THREE.Euler(0.028, 0.095, -0.018, 'YXZ') },
  { t: 29.25, euler: new THREE.Euler(0.052, 0.215, -0.032, 'YXZ') },
  { t: 45.25, euler: new THREE.Euler(0.072, 0.345, -0.016, 'YXZ') },
  { t: 62.75, euler: new THREE.Euler(0.088, 0.485, 0.014, 'YXZ') },
  { t: 76.25, euler: new THREE.Euler(0.098, 0.595, 0.022, 'YXZ') },
  { t: 90.0, euler: new THREE.Euler(0.106, 0.695, 0.026, 'YXZ') },
].map((k) => ({
  t: k.t,
  q: new THREE.Quaternion().setFromEuler(k.euler),
}));

const _sharedQuatOut = new THREE.Quaternion();
const _identityQuat = new THREE.Quaternion();
const _blendedStarQuat = new THREE.Quaternion();

/**
 * Computes the continuous C2-smooth global forward flight momentum curve in [0.65, 1.35]
 * and synchronized global background starfield quaternion across t ∈ [0, 90].
 * starSyncWeight is strictly 0.0 at all locked hero stills and smoothly ramps to 1.0
 * across all 5 dual-scene transition overlaps so outgoing and incoming starfields
 * rotate coherently in the exact same orbital direction.
 */
export function getGlobalFlightState(t) {
  const ct = clamp(Number(t) || 0, 0.0, DURATION);

  // Smooth forward flight momentum curve ∈ [0.65, 1.35] that carries continuous
  // kinetic energy through every transition without ever stalling at Act boundaries
  let transitionSwell = 0.0;
  let starSyncWeight = 0.0;

  for (let i = 0; i < TRANSITION_WINDOWS.length; i++) {
    const win = TRANSITION_WINDOWS[i];
    const mid = 0.5 * (win.start + win.end);
    const dist = Math.abs(ct - mid);
    // Gentle momentum surge centered on each transition bridge
    transitionSwell += 0.24 * Math.exp(-(dist * dist) / (2.0 * 2.4 * 2.4));

    // Smooth starfield synchronization feather: strictly 0.0 outside [start-0.65, end+0.65]
    // (guarantees 0.0 at t = 4, 18, 26, 34, 42.5, 51, 68, 73.5, 80.5, 85.5s!)
    const wIn = smootherstep(win.start - 0.65, win.start + 0.35, ct);
    const wOut = 1.0 - smootherstep(win.end - 0.35, win.end + 0.65, ct);
    starSyncWeight = Math.max(starSyncWeight, wIn * wOut);
  }

  const baseBreath =
    0.94 +
    0.11 * Math.sin(ct * 0.165 + 0.4) +
    0.06 * Math.cos(ct * 0.31 - 0.8);
  const momentum = clamp(baseBreath + transitionSwell, 0.65, 1.35);

  // Continuous C2-smooth spherical interpolation across global orbital keyframes
  let segIdx = 0;
  for (let i = 0; i < FLIGHT_QUAT_KEYS.length - 1; i++) {
    if (ct >= FLIGHT_QUAT_KEYS[i].t && ct <= FLIGHT_QUAT_KEYS[i + 1].t) {
      segIdx = i;
      break;
    }
  }
  const k0 = FLIGHT_QUAT_KEYS[segIdx];
  const k1 = FLIGHT_QUAT_KEYS[Math.min(segIdx + 1, FLIGHT_QUAT_KEYS.length - 1)];
  const span = Math.max(1e-4, k1.t - k0.t);
  const segU = smoothstep(0.0, 1.0, clamp((ct - k0.t) / span, 0.0, 1.0));
  _sharedQuatOut.slerpQuaternions(k0.q, k1.q, segU);

  // Blend cleanly from identity (at hero frames) to synchronized shared orbital drift (in transitions)
  _blendedStarQuat.slerpQuaternions(_identityQuat, _sharedQuatOut, starSyncWeight * 0.38);

  return {
    t: ct,
    momentum,
    starSyncWeight,
    sharedStarQuat: _blendedStarQuat,
    rawGlobalQuat: _sharedQuatOut,
  };
}

/**
 * Helper to apply subtle synchronized background starfield quaternion ONLY during
 * transition overlaps (strictly identity at all locked hero frames).
 */
export function applySharedStarfieldSync(starObj, directorState) {
  if (!starObj) return;
  if (directorState && directorState.starSyncWeight > 1e-4 && directorState.sharedStarQuat) {
    starObj.quaternion.copy(directorState.sharedStarQuat);
  } else {
    starObj.quaternion.identity();
  }
}

/**
 * Custom Linear-HDR Dual-Scene Overlapping Transition Compositor GLSL Shader.
 * Executes strictly in linear HDR space BEFORE bloom / anamorphic streaks / ACES 2.0.
 *
 * uType = 0: Act I -> II   (Forward Z-Momentum Cosmic Web → Spiral Galaxy)
 * uType = 1: Act II -> III (Ruby H-II Knot & Carbonaceous Dust Dive → Deep-Z Pillars Emergence)
 * uType = 2: Act III -> IV (Newborn Star Gravitational-Lensing Inward Warp → Kerr Photon Ring)
 * uType = 3: Act IV -> V   (Accretion Limb Skim + Streaming Backlit Debris Parallax → Cassini Giant)
 * uType = 4: Act V -> VI   (Continuous Dark Planetary Limb Orbital Sweep → Solar Diamond-Ring)
 */
export const DUAL_SCENE_TRANSITION_FRAG = /* glsl */ `
uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform float uMix;
uniform float uRawProgress;
uniform int uType;
uniform vec2 uWarpCenter;
uniform float uAspect;
uniform float uMomentum;
uniform float uTime;

varying vec2 vUv;

const float PI_VAL = 3.14159265359;
const float HALF_PI = 1.57079632679;

vec3 sampleSafeHDR(sampler2D tex, vec2 uv) {
  // Smooth edge attenuation prevents any border clamp streaking during optical Z-warps
  vec2 d = abs(uv - 0.5);
  float edgeMask = smoothstep(0.505, 0.482, d.x) * smoothstep(0.505, 0.482, d.y);
  vec2 clamped = clamp(uv, vec2(0.001), vec2(0.999));
  return max(texture2D(tex, clamped).rgb, vec3(0.0)) * edgeMask;
}

float lumaHDR(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float tr_hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float tr_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = tr_hash(i);
  float b = tr_hash(i + vec2(1.0, 0.0));
  float c = tr_hash(i + vec2(0.0, 1.0));
  float d = tr_hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float tr_fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * tr_noise(p);
    p = rot * p * 2.03 + vec2(13.7, 7.9);
    a *= 0.5;
  }
  return v;
}

void main() {
  float m = clamp(uMix, 0.0, 1.0);
  float env = sin(m * PI_VAL);
  vec2 centered = vUv - 0.5;
  vec3 result = vec3(0.0);

  if (uType == 0) {
    // --- TRANSITION 1 (11.0-14.5s): Forward Z-Momentum Cosmic Web -> Spiral Galaxy ---
    float zScaleA = 1.0 + m * 0.16 * uMomentum;
    vec2 uvA = 0.5 + centered / zScaleA;

    // Scene B smoothly expands forward from deep scale into 1.00
    float r2 = clamp(dot(centered, centered) * 4.0, 0.0, 1.0);
    float zScaleB = 1.0 + (0.14 * (1.0 - m) * uMomentum) * (1.0 - 0.45 * r2);
    vec2 uvB = 0.5 + centered * zScaleB;

    // Silky tight radial forward-momentum micro-blur (zero discrete triple-star ghosts)
    vec2 radStep = centered * (0.0028 * env * uMomentum);
    vec3 colA = (
      sampleSafeHDR(uTexA, uvA) * 0.52 +
      sampleSafeHDR(uTexA, uvA - radStep) * 0.26 +
      sampleSafeHDR(uTexA, uvA + radStep) * 0.22
    );
    vec3 colB = (
      sampleSafeHDR(uTexB, uvB) * 0.56 +
      sampleSafeHDR(uTexB, uvB + radStep * 0.85) * 0.24 +
      sampleSafeHDR(uTexB, uvB - radStep * 0.85) * 0.20
    );

    float wA = pow(max(cos(m * HALF_PI), 0.0), 1.35);
    float wB = pow(max(sin(m * HALF_PI), 0.0), 1.35);
    result = colA * wA + colB * wB;
  } else if (uType == 1) {
    // --- TRANSITION 2 (27.5-31.0s): Swirling Ruby/Amber H-II Nebula Cloud Dive -> Pillars ---
    // Two-phase opaque volumetric H-II cloud occlusion: Act II is 100% extinguished behind
    // swirling ruby-crimson & backlit amber nebula gas by m = 0.50 BEFORE Act III's opaque
    // Pillars emerge cleanly out of the parting mist (ZERO galaxy stars shining through Pillars!).
    vec2 p = vec2(centered.x * uAspect, centered.y);
    float r = length(p);

    // Forward radial expansion coordinates: nebula layers rush past the lens along forward Z!
    float swirlAng = 0.26 * m;
    float csS = cos(swirlAng);
    float snS = sin(swirlAng);
    vec2 pSwirl = vec2(p.x * csS - p.y * snS, p.x * snS + p.y * csS);
    vec2 pCloudNear = pSwirl / (1.0 + m * 1.95 * uMomentum);
    vec2 pCloudDeep = pSwirl / (0.68 + m * 2.55 * uMomentum);

    float nBroad = tr_fbm(pCloudNear * 2.15 + vec2(1.4, -0.7));
    float nDetail = tr_fbm(pCloudDeep * 4.45 + vec2(-2.3, 3.1) + vec2(nBroad * 0.95, -nBroad * 0.72));
    float nFine = tr_fbm(pCloudDeep * 8.60 + vec2(nDetail * 1.1, -nBroad * 0.9));
    float nDust = tr_fbm(pCloudNear * 3.10 + vec2(5.4, 2.2) - vec2(m * 0.45, m * 0.25));

    float nebulaStruct = clamp(nBroad * 0.48 + nDetail * 0.36 + nFine * 0.16, 0.0, 1.0);
    // Ridged backlit nebula filament crests for crisp volumetric depth inside the H-II cloud
    float ridgedCrest = 1.0 - abs(nDetail * 2.0 - 1.0);
    float ridge = pow(clamp(ridgedCrest * 0.65 + nFine * 0.35, 0.0, 1.0), 2.1);
    float darkFilament = smoothstep(0.32, 0.76, nDust);

    // Rich H-alpha ruby-crimson knot bridging organically into sunlit warm amber dust tendrils
    vec3 dustCore = vec3(0.018, 0.008, 0.007);
    vec3 rubyMist = vec3(0.46, 0.085, 0.055);
    vec3 amberMist = vec3(0.58, 0.265, 0.090);
    vec3 sunlitCrest = vec3(0.95, 0.50, 0.18);

    float phaseWarmth = smoothstep(0.24, 0.76, m);
    vec3 baseMist = mix(rubyMist, amberMist, phaseWarmth);
    vec3 cloudCol = mix(
      dustCore,
      baseMist,
      smoothstep(0.16, 0.80, nebulaStruct) * (1.0 - 0.62 * darkFilament)
    );
    cloudCol += mix(rubyMist * 1.45, sunlitCrest, phaseWarmth) * ridge * 0.92;

    // Phase 1 Act II dive: smooth forward radial push-in + gentle motion softening into the cloud
    float pushA = 1.0 + m * 0.32 * uMomentum;
    vec2 uvA = 0.5 + centered / pushA;
    vec2 blurA = centered * (0.0055 * smoothstep(0.0, 0.46, m) * uMomentum);
    vec3 colA = (
      sampleSafeHDR(uTexA, uvA) * 0.38 +
      sampleSafeHDR(uTexA, uvA - blurA) * 0.22 +
      sampleSafeHDR(uTexA, uvA + blurA) * 0.18 +
      sampleSafeHDR(uTexA, uvA - blurA * 2.0) * 0.12 +
      sampleSafeHDR(uTexA, uvA + blurA * 2.0) * 0.10
    );

    // Phase 2 Act III emergence: Pillars push smoothly forward out of deep Z (0.88 -> 1.00)
    float r2 = clamp(dot(centered, centered) * 4.0, 0.0, 1.0);
    float bProg = smoothstep(0.46, 1.0, m);
    float invScaleB = mix(1.0 / 0.88, 1.0, bProg);
    float effScaleB = 1.0 + (invScaleB - 1.0) * (1.0 - 0.48 * r2);
    vec2 uvB = 0.5 + centered * effScaleB;
    vec3 colB = sampleSafeHDR(uTexB, uvB);

    // Strict non-overlapping two-phase opaque occlusion curtain:
    // - At m = 0.00: visA = 1.0, visB = 0.0, cloudAlpha = 0.0 (exact identity!)
    // - At m >= 0.50: visA = 0.0 EVERYWHERE (Act II completely occluded behind opaque H-II cloud!)
    // - At m <= 0.47: visB = 0.0 EVERYWHERE (Act III waits until galaxy stars are gone!)
    // - At m = 1.00: visA = 0.0, visB = 1.0, cloudAlpha = 0.0 (exact identity!)
    float perturbA = ((nebulaStruct - 0.48) * 0.18 + (r - 0.42) * 0.08) * smoothstep(0.0, 0.14, m);
    float visA = (1.0 - smoothstep(0.02, 0.48, m + perturbA)) * (1.0 - smoothstep(0.40, 0.50, m));

    float perturbB = ((nebulaStruct - 0.48) * 0.16 - r * 0.11) * smoothstep(1.0, 0.84, m);
    float visB = smoothstep(0.48, 0.94, m + perturbB) * smoothstep(0.47, 0.55, m);

    float cloudAlpha = clamp(1.0 - visA - visB, 0.0, 1.0);
    // Subtle sunlit foreground H-II mist wisp parting gently past the emerging Pillars (0 at m=1)
    float partingVeil = smoothstep(0.50, 0.72, m) * (1.0 - smoothstep(0.72, 1.0, m)) * (0.14 * ridge + 0.06 * nebulaStruct);
    result = colA * visA + colB * visB + cloudCol * cloudAlpha + mix(amberMist, sunlitCrest, 0.35) * partingVeil;
  } else if (uType == 2) {
    // --- TRANSITION 3 (43.5-47.0s): Newborn Star Gravitational-Lensing Inward Warp -> Kerr Photon Ring ---
    // ZERO white-out flash! Pure physical gravitational-lensing inward pinch & frame-dragged swirl!
    float centerSlide = smoothstep(0.0, 0.78, m);
    vec2 center = mix(uWarpCenter, vec2(0.5, 0.5), centerSlide);

    vec2 delta = vUv - center;
    vec2 p = vec2(delta.x * uAspect, delta.y);
    float r = length(p);
    vec2 dir = p / max(r, 1e-4);

    // Smooth radial & vertical border guard keeps lensing concentrated around the photon ring
    // and guarantees ZERO rotated rectangular texture borders near top/bottom scope edges!
    float borderGuard = smoothstep(0.495, 0.30, abs(vUv.y - 0.5)) * smoothstep(0.495, 0.34, abs(vUv.x - 0.5));
    float radialSwirlFalloff = exp(-r * r * 6.5) * borderGuard;

    // Physical gravitational-lensing inward deflection: r_l = r - strength * r / (r^2 + 0.035)
    float strengthA = env * (0.052 + 0.068 * m) * (0.25 + 0.75 * borderGuard);
    float rLensedA = max(0.0, r - strengthA * r / (r * r + 0.035));

    // Kerr frame-dragging tangential orbital swirl matching Act IV's prograde spin
    float swirlA = env * (0.48 * m) * radialSwirlFalloff / (r * r + 0.085);
    float csA = cos(swirlA);
    float snA = sin(swirlA);
    vec2 rotDirA = vec2(dir.x * csA - dir.y * snA, dir.x * snA + dir.y * csA);
    vec2 uvA = center + vec2((rotDirA.x * rLensedA) / max(uAspect, 0.5), rotDirA.y * rLensedA);

    // Incoming Act IV Kerr black hole relaxes cleanly out of slight counter-warp into razor focus
    float strengthB = env * (1.0 - m) * 0.028 * borderGuard;
    float rLensedB = max(0.0, r - strengthB * r / (r * r + 0.055));
    float swirlB = -env * (1.0 - m) * 0.16 * radialSwirlFalloff / (r * r + 0.13);
    float csB = cos(swirlB);
    float snB = sin(swirlB);
    vec2 rotDirB = vec2(dir.x * csB - dir.y * snB, dir.x * snB + dir.y * csB);
    vec2 uvB = center + vec2((rotDirB.x * rLensedB) / max(uAspect, 0.5), rotDirB.y * rLensedB);

    vec3 colA = sampleSafeHDR(uTexA, uvA);
    vec3 colB = sampleSafeHDR(uTexB, uvB);

    // Subtle Einstein-ring caustic concentration as Act III's crepuscular light bends into Act IV's photon ring
    float einsteinBand = exp(-pow((r - 0.22) / 0.085, 2.0));
    colA *= (1.0 + 0.24 * einsteinBand * env);

    // Inner event-horizon shadow carving as the newborn star collapses cleanly into the Kerr shadow
    float horizonCarve = 1.0 - smoothstep(0.18, 0.095, r) * smoothstep(0.28, 0.80, m) * 0.94;
    colA *= horizonCarve;

    // Luminance-preserving equal-energy HDR handoff (photon ring & accretion plane emerge seamlessly)
    float lumB = lumaHDR(colB);
    float ringLead = smoothstep(0.18, 1.4, lumB) * env * 0.26;
    float mLocal = clamp(m + ringLead, 0.0, 1.0);
    float wA = pow(max(cos(mLocal * HALF_PI), 0.0), 1.35);
    float wB = pow(max(sin(mLocal * HALF_PI), 0.0), 1.35);
    result = colA * wA + colB * wB;
  } else if (uType == 3) {
    // --- TRANSITION 4 (61.0-64.5s): Directional Orbital Debris & Backlit Ring-Dust Wipe ---
    // Strict spatial matte eliminates Venn-diagram photon-ring ghosting completely:
    // Black Hole accelerates cleanly LEFT out of frame ahead of a rushing diagonal Cassini
    // ring-dust & icy-boulder curtain entering from screen-right, revealing the Gas Giant 100% clean!
    float panLeftA = smoothstep(0.0, 0.92, m) * 0.44;
    vec2 uvA = vec2(0.5 + centered.x / (1.0 + 0.14 * m) + panLeftA, 0.5 + centered.y / (1.0 + 0.12 * m));

    float enterRightB = (1.0 - smoothstep(0.08, 1.0, m)) * 0.06;
    vec2 uvB = vec2(0.5 + centered.x / (1.0 + 0.08 * (1.0 - m)) - enterRightB, 0.5 + centered.y / (1.0 + 0.08 * (1.0 - m)));

    // Subtle horizontal orbital skim on receding black hole plasma ONLY (zero boulder ghosting!)
    vec2 skimStep = vec2(0.0020 * env * uMomentum, 0.0);
    vec3 colA = (
      sampleSafeHDR(uTexA, uvA) * 0.52 +
      sampleSafeHDR(uTexA, uvA + skimStep) * 0.24 +
      sampleSafeHDR(uTexA, uvA - skimStep) * 0.24
    );
    vec3 colB = sampleSafeHDR(uTexB, uvB);

    // Organic turbulence-feathered diagonal wipe sweeping RIGHT -> LEFT matching the Cassini ring plane
    vec2 flowUv = vec2(vUv.x * 4.4 + m * 3.6, vUv.y * 5.0 - m * 0.55);
    float turb = (tr_fbm(flowUv) - 0.5) * 0.26 * env;
    float wipeCoord = (1.0 - vUv.x) * 0.88 + vUv.y * 0.22 + turb;
    float wipeEdge = mix(-0.24, 1.34, smoothstep(0.04, 0.94, m));

    // Strict spatial matte: colA is 0.0 everywhere behind the sweeping ring-dust front!
    float revealB = smoothstep(wipeEdge + 0.13, wipeEdge - 0.13, wipeCoord);

    // Dense backlit Cassini icy ring-dust veil + rushing shallow-DoF dark parallax boulder silhouettes
    // dressing ONLY the narrow moving wipe boundary (strictly 0 at m=0 and m=1)
    float band = exp(-pow((wipeCoord - wipeEdge) / 0.115, 2.0)) * env;
    float dustStreak = tr_fbm(vec2(vUv.x * 2.6 + m * 6.8, vUv.y * 14.0 - vUv.x * 3.2));
    float dustFine = tr_fbm(vec2(vUv.x * 5.8 + m * 9.5, vUv.y * 25.0 - vUv.x * 4.6));
    float boulderNoise = tr_fbm(vec2(vUv.x * 5.2 + m * 8.4, vUv.y * 8.5 + 1.9));
    float boulderCore = smoothstep(0.64, 0.78, boulderNoise);
    float boulderRim = smoothstep(0.58, 0.67, boulderNoise) * (1.0 - smoothstep(0.68, 0.78, boulderNoise));

    vec3 dustCol = mix(vec3(0.62, 0.50, 0.36), vec3(0.74, 0.82, 0.94), dustFine)
                 * (0.28 + 0.68 * dustStreak);
    vec3 boulderCol = vec3(0.032, 0.034, 0.040) + vec3(0.75, 0.68, 0.58) * boulderRim * 0.95;
    vec3 curtainCol = mix(dustCol, boulderCol, boulderCore * 0.82);

    float curtainAlpha = clamp(band * (0.44 + 0.40 * dustStreak + 0.42 * boulderCore), 0.0, 0.90);
    vec3 baseMix = colA * (1.0 - revealB) + colB * revealB;
    result = mix(baseMix, curtainCol, curtainAlpha) + dustCol * (band * 0.22);
  } else {
    // --- TRANSITION 5 (74.5-78.0s): Continuous Dark Planetary Limb Orbital Sweep -> Solar Diamond-Ring ---
    // Keep the practical planetary-limb wipe 100% intact, adding a delicate wide pre-ignition
    // Rayleigh/Mie atmospheric eclipse corona halo across m in [0.06, 0.84] so linear p99Luma
    // stays comfortably >= 0.030 (zero solid-black frames!) while preserving brooding eclipse mood.
    vec2 driftA = vec2(0.042 * m, -0.004 * m);
    vec2 uvA = 0.5 + centered / (1.0 + 0.09 * m) + driftA;

    float r2 = clamp(dot(centered, centered) * 4.0, 0.0, 1.0);
    float scaleB = 1.0 + (0.07 * (1.0 - m)) * (1.0 - 0.45 * r2);
    vec2 driftB = vec2(-0.040 * (1.0 - m), 0.004 * (1.0 - m));
    vec2 uvB = 0.5 + centered * scaleB + driftB;

    vec3 colA = sampleSafeHDR(uTexA, uvA);
    vec3 colB = sampleSafeHDR(uTexB, uvB);

    // Preserve Act VI's delicate refracted cobalt-amber limb & igniting diamond-ring jewel cleanly
    float lumB = lumaHDR(colB);
    float limbLead = smoothstep(0.035, 0.32, lumB) * smoothstep(0.12, 0.82, m) * env * 0.28;
    float mLocal = clamp(m + limbLead, 0.0, 1.0);

    float wA = pow(max(cos(mLocal * HALF_PI), 0.0), 1.32);
    float wB = pow(max(sin(mLocal * HALF_PI), 0.0), 1.32);
    result = colA * wA + colB * wB;

    // Delicate pre-ignition atmospheric Rayleigh/eclipse corona halo strictly inside m in [0.02, 0.82]
    // (identically 0.0 at m=0 and m=1 so t=68.0s and t=80.5s hero stills stay 100% bit-identical!)
    float coronaBell = sin(PI_VAL * clamp((m - 0.02) / 0.80, 0.0, 1.0));
    coronaBell = pow(max(coronaBell, 0.0), 1.20);

    if (coronaBell > 0.001) {
      // Wide soft cobalt Rayleigh + warm pre-solar Mie corona radiating from Earth's peeking upper-right limb
      vec2 sunLimbUv = vec2(0.728, 0.652);
      vec2 dSun = vec2((vUv.x - sunLimbUv.x) * uAspect, vUv.y - sunLimbUv.y);
      float rSun = length(dSun);

      // Keep Earth's dark nightside disc cleanly silhouetted (never fog over Earth's interior!)
      vec2 earthCenterUv = vec2(0.585, 0.495);
      vec2 dEarth = vec2((vUv.x - earthCenterUv.x) * uAspect, vUv.y - earthCenterUv.y);
      float rEarth = length(dEarth);
      float outsideEarthMask = smoothstep(0.372, 0.405, rEarth);

      // Wide Rayleigh cobalt eclipse halo + warm golden-amber crescent scatter hugging the peeking limb
      float wideRayleigh = exp(-rSun * 3.5) * 0.175 * outsideEarthMask;
      float tightAmber = exp(-rSun * 9.0) * 0.30 * outsideEarthMask;
      // Soft atmospheric scatter along the right-facing curved planetary horizon arc
      float limbArc = exp(-abs(rEarth - 0.398) * 14.0) * smoothstep(-0.08, 0.42, dEarth.x) * 0.14;

      vec3 preIgnitionCorona =
        vec3(0.18, 0.30, 0.62) * (wideRayleigh + limbArc) +
        vec3(0.52, 0.31, 0.14) * (tightAmber + limbArc * 0.35);
      result += preIgnitionCorona * coronaBell;
    }
  }

  gl_FragColor = vec4(max(result, vec3(0.0)), 1.0);
}
`;

/**
 * Linear-HDR 180-degree shutter subframe additive accumulation fragment shader.
 * Accumulates 1.0 / subframes of each linear HDR subframe BEFORE bloom/streaks/ACES 2.0.
 */
export const SHUTTER_ACCUM_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform float uWeight;

varying vec2 vUv;

void main() {
  vec3 col = max(texture2D(uTex, vUv).rgb, vec3(0.0));
  gl_FragColor = vec4(col * uWeight, 1.0);
}
`;
