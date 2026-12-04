import * as THREE from 'three';
import {
  SEED,
  createRng,
  clamp,
  lerp,
  smoothstep,
  smootherstep,
  CatmullRomCameraRig,
} from '../config.js';
import { GLSL_MATH, GLSL_NOISE, GLSL_VOLUMETRIC } from '../shaders/common.glsl.js';
import { createDeepStarfield } from '../shaders/starfield.glsl.js';
import { applySharedStarfieldSync, getTransition4CameraYaw } from '../transitions.js';

// ---------------------------------------------------------------------------
// Act V — Genesis of Worlds (01:04–01:17, 100mm shallow DoF, vFov 11.0° → 10.2°)
// Origin-rebased radius: 1–380 units. True-black space.
// Dense glittering protoplanetary ring river (12,500–16,000+ micro-displaced
// boulders with 7.2u camera keep-out corridor and clear 6.8° hero sightline
// cones), massive ringed gas giant with exact mutual analytical ring-planet
// shadows and luminous ring-shine fill, blazing 5,700K eclipsing host star,
// outer-wing 100mm foreground bokeh shards, weaving cleanly into the deep
// pitch-black umbra behind a silhouetted terrestrial planet (Act VI).
// ---------------------------------------------------------------------------

const SUN_POS = new THREE.Vector3(-24.0, 9.5, -230.0);
const GAS_GIANT_POS = new THREE.Vector3(24.0, -7.5, -165.0);
const GAS_GIANT_RADIUS = 34.0;
const GAS_GIANT_OBLATE_Y = 0.91;
const RING_INNER = 44.0;
const RING_OUTER = 92.0;
const GAS_GIANT_EULER = new THREE.Euler(0.34, 0.16, -0.30, 'YXZ');

const TERRA_POS = new THREE.Vector3(-36.0, -1.2, -56.0);
const TERRA_RADIUS = 14.5;

// Shared analytic ring density GLSL used identically by both the gas giant
// surface shadow solver and the concentric ring plane shader.
const GLSL_RING_PROFILE = /* glsl */ `
float evaluateRingDensity(float r, float innerR, float outerR) {
  if (r < innerR || r > outerR) return 0.0;
  float u = (r - innerR) / (outerR - innerR);

  // Broad ring zones: dusty C-ring (0..0.18), dense icy B-ring (0.18..0.52),
  // Cassini Division (0.52..0.585), finely striated A-ring (0.585..0.92),
  // Encke Gap (~0.815..0.832), delicate F-ring filament (0.955..0.985).
  float cRing = smoothstep(0.0, 0.05, u) * (1.0 - smoothstep(0.16, 0.20, u)) * 0.26;
  float bRing = smoothstep(0.17, 0.21, u) * (1.0 - smoothstep(0.505, 0.525, u)) * 0.94;
  float aRing = smoothstep(0.575, 0.595, u) * (1.0 - smoothstep(0.905, 0.93, u)) * 0.72;
  float fRing = exp(-pow((u - 0.97) / 0.011, 2.0)) * 0.46;

  // Encke and Keeler narrow resonant gaps
  float enckeGap = 1.0 - 0.92 * exp(-pow((u - 0.822) / 0.008, 2.0));
  float keelerGap = 1.0 - 0.78 * exp(-pow((u - 0.902) / 0.004, 2.0));
  float bSubGap = 1.0 - 0.42 * exp(-pow((u - 0.36) / 0.010, 2.0));

  // Fine radial resonant density waves / ringlets
  float waves = 0.76
    + 0.14 * sin(u * 145.0)
    + 0.08 * sin(u * 340.0 + 1.3)
    + 0.06 * sin(u * 610.0 - 0.7);

  float density = (cRing + bRing * bSubGap + aRing * enckeGap * keelerGap) * clamp(waves, 0.25, 1.15) + fRing;
  return clamp(density, 0.0, 0.96);
}
`;

/**
 * Procedurally constructs an organic, micro-displaced irregular rocky or icy
 * boulder with softened cleavage planes (sharpness ~0.48) and smooth analytic
 * tangent-plane finite-difference normals (eliminating crude flat low-poly facets).
 */
function createProceduralBoulderGeometry(seed, variant = 'rock', detail = 3) {
  const rng = createRng(seed);
  const geo = new THREE.IcosahedronGeometry(1.0, detail);
  const posAttr = geo.attributes.position;

  const isIce = variant === 'ice';
  const planeCount = isIce ? 12 : 10;
  const planes = [];
  for (let i = 0; i < planeCount; i++) {
    const theta = rng() * Math.PI * 2.0;
    const z = rng() * 2.0 - 1.0;
    const rXY = Math.sqrt(Math.max(0.0, 1.0 - z * z));
    planes.push({
      nx: rXY * Math.cos(theta),
      ny: z,
      nz: rXY * Math.sin(theta),
      dist: isIce ? 0.68 + rng() * 0.28 : 0.70 + rng() * 0.26,
      sharpness: isIce ? 0.52 : 0.46,
    });
  }

  const freqA = [2.2 + rng() * 1.1, 2.6 + rng() * 1.0, 2.0 + rng() * 1.1];
  const freqB = [4.9 + rng() * 1.4, 4.5 + rng() * 1.3, 5.3 + rng() * 1.3];
  const freqC = [8.8 + rng() * 1.6, 8.2 + rng() * 1.5, 9.2 + rng() * 1.6];
  const phaseA = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
  const phaseB = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
  const phaseC = [rng() * 6.28, rng() * 6.28, rng() * 6.28];

  const axisScale = isIce
    ? [1.42, 0.68, 0.88]
    : [1.30, 0.78, 0.96];

  function evalRadius(dx, dy, dz) {
    let radius = 1.0;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const d = dx * pl.nx + dy * pl.ny + dz * pl.nz;
      if (d > 0.14) {
        const cut = pl.dist / d;
        const w = smoothstep(0.14, 0.64, d) * pl.sharpness;
        radius = Math.min(radius, lerp(radius, Math.min(radius, cut), w));
      }
    }

    const n1 = Math.sin(dx * freqA[0] + phaseA[0])
      * Math.cos(dy * freqA[1] + phaseA[1])
      * Math.sin(dz * freqA[2] + phaseA[2]);
    const n2 = Math.sin(dx * freqB[0] + dz * 2.0 + phaseB[0])
      * Math.cos(dy * freqB[1] - dx * 1.8 + phaseB[1]) * 0.5
      + Math.sin(dz * freqB[2] + dy * 2.1 + phaseB[2]) * 0.5;
    const n3 = Math.sin(dx * freqC[0] - dy * 2.2 + phaseC[0])
      * Math.sin(dz * freqC[2] + dx * 2.0 + phaseC[2]);

    const crag = isIce ? (n2 * 0.11 + n3 * 0.04) : (n2 * 0.095 + n3 * 0.035);
    return clamp(radius * (0.94 + n1 * 0.14 + crag), 0.44, 1.32);
  }

  function evalPoint(dx, dy, dz, out) {
    const r = evalRadius(dx, dy, dz);
    out.set(dx * r * axisScale[0], dy * r * axisScale[1], dz * r * axisScale[2]);
    return out;
  }

  const normals = new Float32Array(posAttr.count * 3);
  const v = new THREE.Vector3();
  const upRef = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const eps = 0.022;

  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i).normalize();
    evalPoint(v.x, v.y, v.z, p0);
    posAttr.setXYZ(i, p0.x, p0.y, p0.z);

    if (Math.abs(v.y) > 0.92) {
      upRef.set(1, 0, 0);
    } else {
      upRef.set(0, 1, 0);
    }
    t1.crossVectors(upRef, v).normalize();
    t2.crossVectors(v, t1).normalize();

    const d1x = v.x + t1.x * eps;
    const d1y = v.y + t1.y * eps;
    const d1z = v.z + t1.z * eps;
    const inv1 = 1.0 / Math.hypot(d1x, d1y, d1z);
    evalPoint(d1x * inv1, d1y * inv1, d1z * inv1, p1);

    const d2x = v.x + t2.x * eps;
    const d2y = v.y + t2.y * eps;
    const d2z = v.z + t2.z * eps;
    const inv2 = 1.0 / Math.hypot(d2x, d2y, d2z);
    evalPoint(d2x * inv2, d2y * inv2, d2z * inv2, p2);

    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    norm.crossVectors(e1, e2).normalize();
    if (norm.dot(v) < 0.0) norm.negate();

    normals[i * 3 + 0] = norm.x;
    normals[i * 3 + 1] = norm.y;
    normals[i * 3 + 2] = norm.z;
  }

  posAttr.needsUpdate = true;
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------
// Custom Shaders for Act V
// ---------------------------------------------------------------------------

const BOULDER_VERT = /* glsl */ `
attribute vec3 aAlbedo;
attribute float aRoughness;
attribute vec4 aSpinData; // xyz = normalized spin axis, w = spin speed
attribute float aBokeh;   // 0.0 for sharp ring boulders, 0.35..0.95 for outer-wing foreground bokeh

uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vAlbedo;
varying float vRoughness;
varying float vBokeh;

mat3 axisAngleMatrix(vec3 axis, float angle) {
  float s = sin(angle);
  float c = cos(angle);
  float oc = 1.0 - c;
  return mat3(
    oc * axis.x * axis.x + c,           oc * axis.x * axis.y - axis.z * s,  oc * axis.z * axis.x + axis.y * s,
    oc * axis.x * axis.y + axis.z * s,  oc * axis.y * axis.y + c,           oc * axis.y * axis.z - axis.x * s,
    oc * axis.z * axis.x - axis.y * s,  oc * axis.y * axis.z + axis.x * s,  oc * axis.z * axis.z + c
  );
}

void main() {
  vec3 spinAxis = normalize(aSpinData.xyz + vec3(1e-5, 0.0, 0.0));
  float spinRate = aSpinData.w;
  mat3 spinRot = axisAngleMatrix(spinAxis, uTime * spinRate);

  vec3 spunPos = spinRot * position;
  vec3 spunNorm = spinRot * normal;

  // Gentle orbital drift along the ring stream (kept bounded & verified against keep-out corridor)
  vec4 instWorld = instanceMatrix * vec4(spunPos, 1.0);
  float driftSpeed = 0.24 + 0.14 * fract(abs(spinRate) * 19.37);
  float bokehDamp = 1.0 - 0.65 * step(0.05, aBokeh);
  instWorld.x += uTime * driftSpeed * 0.28 * bokehDamp;
  instWorld.z -= uTime * driftSpeed * 0.12 * bokehDamp;

  vec4 worldPos = modelMatrix * instWorld;
  mat3 worldMat3 = mat3(modelMatrix) * mat3(instanceMatrix);
  vWorldNormal = normalize(worldMat3 * spunNorm);
  vWorldPos = worldPos.xyz;
  vLocalPos = position;
  vAlbedo = aAlbedo;
  vRoughness = aRoughness;
  vBokeh = aBokeh;

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const BOULDER_FRAG = /* glsl */ `
uniform vec3 uSunPos;
uniform vec3 uGasGiantPos;
uniform float uGasGiantRadius;
uniform vec3 uTerraPos;
uniform float uTerraRadius;
uniform float uIsIce;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vAlbedo;
varying float vRoughness;
varying float vBokeh;

${GLSL_MATH}
${GLSL_NOISE}

float computeSphereShadow(vec3 p, vec3 lightDir, vec3 sphereCenter, float sphereRadius) {
  vec3 oc = p - sphereCenter;
  float b = dot(oc, lightDir);
  if (b > 0.0) return 1.0;
  vec3 perp = oc - b * lightDir;
  float d = length(perp);
  return smoothstep(sphereRadius * 0.95, sphereRadius * 1.12, d);
}

// Fast 2-octave continuous 3D micro-cratering / regolith grain
float microSurfaceNoise(vec3 p) {
  return snoise3(p * 4.4) * 0.65 + snoise3(p * 11.2 + vec3(5.3, -2.7, 3.1)) * 0.35;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunPos - vWorldPos);

  float micro = microSurfaceNoise(vLocalPos);
  float craterMask = smoothstep(-0.32, 0.45, micro);
  float grainMod = mix(0.76, 1.24, craterMask);

  // Realistic eclipse shadow occlusion from BOTH the gas giant AND approaching terrestrial planet
  float terraShadow = computeSphereShadow(vWorldPos, L, uTerraPos, uTerraRadius);
  float giantShadow = computeSphereShadow(vWorldPos, L, uGasGiantPos, uGasGiantRadius * 0.94);
  float directVis = terraShadow * giantShadow;

  // Strictly directional host-star irradiance (5,700K warm white-gold)
  vec3 sunColor = vec3(1.0, 0.945, 0.85) * 3.1 * directVis;
  float rawNdotL = dot(N, L);
  float NdotL = max(rawNdotL, 0.0);
  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(L + V);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);

  float rough = clamp(vRoughness + (0.5 - craterMask) * 0.14, 0.16, 0.95);
  float a = rough * rough;
  float a2 = a * a;

  // Oren-Nayar rough diffuse + GGX microfacet specular strictly from host-star L
  float sigma2 = a;
  float orenA = 1.0 - 0.5 * (sigma2 / (sigma2 + 0.33));
  float orenB = 0.45 * (sigma2 / (sigma2 + 0.09));
  vec3 Lperp = normalize(L - N * rawNdotL + vec3(1e-5));
  vec3 Vperp = normalize(V - N * NdotV + vec3(1e-5));
  float cosPhiDiff = max(dot(Lperp, Vperp), 0.0);
  float sinAlpha = sqrt(max(1.0 - min(NdotL, NdotV) * min(NdotL, NdotV), 0.0));
  float tanBeta = sqrt(max(1.0 - max(NdotL, NdotV) * max(NdotL, NdotV), 0.0)) / max(max(NdotL, NdotV), 0.001);
  float orenNayar = (orenA + orenB * cosPhiDiff * sinAlpha * tanBeta);

  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / max(PI * denom * denom, 1e-4);
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
  vec3 F0 = mix(vec3(0.036), vec3(0.085, 0.095, 0.112), uIsIce);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
  vec3 spec = (D * G * F) / max(4.0 * NdotV * NdotL + 0.001, 0.001);

  vec3 albedo = vAlbedo * grainMod;
  // Boost directional sunlit icy specular & edge glint by 1.45x strictly on sunlit facets (dot(N, L) > 0.15)
  float iceSunGate = smoothstep(0.15, 0.48, rawNdotL) * uIsIce;
  float iceGlintBoost = 1.0 + 0.45 * iceSunGate;
  vec3 direct = (albedo * (orenNayar / PI) + spec * 1.15 * iceGlintBoost) * sunColor * NdotL;

  // STRICTLY DIRECTIONAL sunlit grazing sliver ONLY on the thin rim facing the host star
  // (ZERO uniform 360-degree pale-blue Fresnel outline on shadowed faces!)
  float sunSliver = smoothstep(0.0, 0.45, rawNdotL + 0.15);
  float backAlign = pow(max(dot(V, -L), 0.0), 3.0);
  float rimFresnel = pow(1.0 - NdotV, 4.0) * sunSliver * backAlign * directVis;
  vec3 rimTint = mix(vec3(1.0, 0.88, 0.72), vec3(0.95, 0.97, 1.04), uIsIce);
  vec3 rim = rimTint * rimFresnel * mix(0.65, 1.45, uIsIce) * iceGlintBoost * (0.85 + 0.25 * craterMask);

  // Subtle gas-giant bounce fill ONLY when facing the sunlit limb of the gas giant
  // (heavily dimmed when passing in front of the dark unlit face of the planet!)
  vec3 giantToBoulder = normalize(vWorldPos - uGasGiantPos);
  vec3 giantToSun = normalize(uSunPos - uGasGiantPos);
  float giantFaceLit = smoothstep(-0.15, 0.55, dot(giantToBoulder, giantToSun));
  float facingGiant = max(dot(N, -giantToBoulder), 0.0);
  vec3 bounceFill = vec3(0.11, 0.092, 0.072) * albedo * facingGiant * giantFaceLit * 0.35;

  // Authentic deep-space shadow side (ambient <= 0.007 — shadowed rock stays genuinely dark!)
  vec3 ambient = albedo * vec3(0.005, 0.0055, 0.0068);

  vec3 color = direct + rim + bounceFill + ambient;
  gl_FragColor = vec4(color, 1.0);
}
`;

// Ultra-Subtle Circular Radial-Gaussian Camera-Facing Optical Bokeh Discs
// Strictly gated to extreme outer lower-left / lower-right corners (|ndc.x| > 0.78, ndc.y < -0.58),
// smooth exp(-r2 * 4.5) optical profile, max alpha <= 0.16, ZERO polygonal rock outlines!
const BOKEH_SHARD_VERT = /* glsl */ `
attribute vec3 aTint;
attribute vec4 aBokehMeta; // x = world radius, y = max alpha (<= 0.16), z = drift phase, w = drift speed

uniform float uTime;

varying vec2 vQuad;
varying vec3 vWorldPos;
varying vec3 vTint;
varying float vAlpha;

void main() {
  vQuad = position.xy;

  // Instance world center with ultra-gentle orbital parallax drift
  vec4 instCenter = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  instCenter.x += uTime * aBokehMeta.w * 0.06;
  instCenter.y += sin(uTime * 0.24 + aBokehMeta.z) * 0.04;

  vec4 worldCenter = modelMatrix * instCenter;
  vec4 mvCenter = viewMatrix * worldCenter;
  float viewDist = -mvCenter.z;

  // Project center to NDC and strictly confine visibility to extreme outer lower corners
  // (|ndc.x| > 0.78, ndc.y < -0.58) so ZERO bokeh ever touches the gas giant or central 75%!
  vec4 clipCenter = projectionMatrix * mvCenter;
  vec2 ndcCenter = clipCenter.xy / max(clipCenter.w, 1e-4);

  float cornerX = smoothstep(0.78, 0.84, abs(ndcCenter.x)) * (1.0 - smoothstep(1.04, 1.14, abs(ndcCenter.x)));
  float cornerY = smoothstep(-0.58, -0.65, ndcCenter.y) * (1.0 - smoothstep(-1.04, -1.14, ndcCenter.y));
  // Shallow 100mm near-field optical depth gate (fades cleanly before entering lens or distant mid-field)
  float depthGate = smoothstep(2.8, 4.8, viewDist) * smoothstep(15.5, 9.5, viewDist);
  float gate = cornerX * cornerY * depthGate;

  // Camera-facing circular billboard in view space (collapsed cleanly if gated out)
  float rad = aBokehMeta.x * step(0.001, gate);
  vec4 mvPos = mvCenter + vec4(position.xy * rad, 0.0, 0.0);

  vWorldPos = worldCenter.xyz;
  vTint = aTint;
  vAlpha = min(aBokehMeta.y, 0.16) * gate;
  gl_Position = projectionMatrix * mvPos;
}
`;

const BOKEH_SHARD_FRAG = /* glsl */ `
uniform vec3 uSunPos;
uniform vec3 uTerraPos;
uniform float uTerraRadius;

varying vec2 vQuad;
varying vec3 vWorldPos;
varying vec3 vTint;
varying float vAlpha;

void main() {
  if (vAlpha < 0.002) discard;

  float r2 = dot(vQuad, vQuad);
  if (r2 >= 1.0) discard;

  // Smooth radial-Gaussian optical bokeh disc profile (exp(-r2 * 4.5), zero hard edge)
  float gauss = exp(-r2 * 4.5) * smoothstep(1.0, 0.68, r2);

  // Attenuate cleanly inside terrestrial eclipse umbra
  vec3 L = normalize(uSunPos - vWorldPos);
  vec3 oc = vWorldPos - uTerraPos;
  float b = dot(oc, L);
  float terraVis = 1.0;
  if (b < 0.0) {
    float perp = length(oc - b * L);
    terraVis = smoothstep(uTerraRadius * 0.95, uTerraRadius * 1.12, perp);
  }

  float alpha = clamp(gauss * vAlpha * terraVis, 0.0, 0.16);
  if (alpha < 0.0015) discard;

  // Delicate backlit ice-glint tint (additive whisper glow, never milky-grey occlusion!)
  vec3 col = vTint * alpha;
  gl_FragColor = vec4(col, alpha);
}
`;

// Gas Giant surface shader with muted Saturn/Jupiter zonal bands, subtle eddies,
// limb darkening, lifted backlit ring-shine fill, twilight Rayleigh terminator,
// and EXACT analytical concentric ring shadows.
const GAS_GIANT_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;

void main() {
  vLocalPos = position;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const GAS_GIANT_FRAG = /* glsl */ `
uniform vec3 uSunPos;
uniform vec3 uPlanetCenter;
uniform mat4 uInvPlanetMatrix;
uniform float uRingInner;
uniform float uRingOuter;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;

${GLSL_MATH}
${GLSL_NOISE}
${GLSL_RING_PROFILE}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunPos - vWorldPos);

  // Spherical coordinates in planet-local frame for zonal cloud bands
  vec3 dirLocal = normalize(vLocalPos);
  float lat = asin(clamp(dirLocal.y, -1.0, 1.0));
  float lon = atan(dirLocal.z, dirLocal.x);

  // Subtle differential zonal wind shear + soft Kelvin-Helmholtz eddies
  float shear = sin(lat * 11.0) * 0.055 + cos(lat * 23.0) * 0.025;
  vec3 sampleCoord = vec3(
    cos(lon + shear + uTime * 0.004) * 2.2,
    dirLocal.y * 8.5,
    sin(lon + shear + uTime * 0.004) * 2.2
  );
  float eddy = fbm3(sampleCoord * 1.45) * 0.085;
  float fineTurbulence = fbm3(sampleCoord * 4.2 + vec3(eddy * 3.0)) * 0.032;

  float bandLat = lat + eddy + fineTurbulence;

  // Authentic muted Cassini-Huygens Saturn/Jupiter palette (zero neon!)
  vec3 creamZone   = vec3(0.80, 0.72, 0.58);
  vec3 ochreBelt   = vec3(0.58, 0.45, 0.31);
  vec3 umberBand   = vec3(0.32, 0.23, 0.17);
  vec3 slatePolar  = vec3(0.35, 0.40, 0.47);

  float b1 = 0.5 + 0.5 * sin(bandLat * 14.0 + 0.4);
  float b2 = 0.5 + 0.5 * cos(bandLat * 29.0 - 0.8);
  float b3 = 0.5 + 0.5 * sin(bandLat * 54.0 + eddy * 18.0);

  vec3 cloudAlbedo = mix(ochreBelt, creamZone, smoothstep(0.24, 0.78, b1));
  cloudAlbedo = mix(cloudAlbedo, umberBand, smoothstep(0.60, 0.95, b2) * 0.58);
  cloudAlbedo *= 0.88 + 0.18 * b3;

  // Subtle muted storm oval in southern temperate belt
  vec2 stormDelta = vec2(mod(lon + 0.65 + PI, TAU) - PI, lat + 0.34) * vec2(1.0, 2.2);
  float stormMask = exp(-dot(stormDelta, stormDelta) * 28.0);
  cloudAlbedo = mix(cloudAlbedo, vec3(0.72, 0.52, 0.36), stormMask * 0.58);

  // Subtle dusty slate-blue polar haze
  float polarFactor = smoothstep(0.58, 0.96, abs(dirLocal.y));
  cloudAlbedo = mix(cloudAlbedo, slatePolar, polarFactor * 0.72);

  // --- Exact analytical ring shadow cast onto gas giant cloud tops ---
  vec3 pLocal = (uInvPlanetMatrix * vec4(vWorldPos, 1.0)).xyz;
  vec3 lLocal = normalize((uInvPlanetMatrix * vec4(L, 0.0)).xyz);

  float ringShadow = 1.0;
  if (abs(lLocal.y) > 0.0008) {
    float tHit = -pLocal.y / lLocal.y;
    if (tHit > 0.0) {
      vec3 hitPt = pLocal + lLocal * tHit;
      float hitR = length(hitPt.xz);
      float d0 = evaluateRingDensity(hitR, uRingInner, uRingOuter);
      float d1 = evaluateRingDensity(hitR - 0.50, uRingInner, uRingOuter);
      float d2 = evaluateRingDensity(hitR + 0.50, uRingInner, uRingOuter);
      float avgD = (d0 * 0.5 + d1 * 0.25 + d2 * 0.25);
      ringShadow = 1.0 - avgD * 0.92;
    }
  }

  // Physical gas-giant Lommel-Seeliger / Minnaert limb-darkened diffuse shading
  float NdotL = dot(N, L);
  float NdotV = max(dot(N, V), 0.001);
  float lit = smoothstep(-0.10, 0.08, NdotL);
  float minnaert = pow(max(NdotL, 0.0), 0.78) * pow(NdotV, 0.20);

  vec3 sunColor = vec3(1.0, 0.95, 0.87) * 2.45;
  vec3 direct = cloudAlbedo * sunColor * minnaert * ringShadow;

  // Warm burnt-amber twilight band across the terminator
  float terminator = exp(-pow((NdotL - 0.02) / 0.16, 2.0)) * ringShadow;
  vec3 twilightTint = vec3(0.68, 0.38, 0.20) * terminator * 0.36;

  // Luminous backlit upper-atmosphere Rayleigh/Mie crescent scattering
  float limb = pow(1.0 - NdotV, 3.2);
  float limbSun = smoothstep(-0.42, 0.40, NdotL);
  vec3 atmoRim = mix(vec3(0.58, 0.74, 0.96), vec3(0.98, 0.74, 0.46), exp(-max(NdotL, 0.0) * 2.8))
    * limb * limbSun * 1.18;

  // Lifted sunlit ring-shine fill (0.16) so Cassini-inspired zonal cloud bands
  // and crisp dark ring shadows remain gloriously legible across the shadowed hemisphere!
  float ringShine = (1.0 - lit * 0.60) * (0.40 + 0.60 * abs(dirLocal.y)) * (0.42 + 0.58 * ringShadow) * 0.16;
  vec3 nightFill = vec3(0.72, 0.64, 0.54) * cloudAlbedo * ringShine;

  vec3 color = direct + twilightTint + atmoRim + nightFill;
  gl_FragColor = vec4(color, 1.0);
}
`;

// Concentric Gas Giant Ring Plane shader with Cassini/Encke divisions,
// forward-scattered backlit ice translucency, and EXACT oblate planet umbra shadow.
const GAS_RING_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vLocalPos;

void main() {
  vLocalPos = position;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const GAS_RING_FRAG = /* glsl */ `
uniform vec3 uSunPos;
uniform mat4 uInvPlanetMatrix;
uniform float uPlanetRadius;
uniform float uOblateY;
uniform float uRingInner;
uniform float uRingOuter;

varying vec3 vWorldPos;
varying vec3 vLocalPos;

${GLSL_MATH}
${GLSL_VOLUMETRIC}
${GLSL_RING_PROFILE}

void main() {
  float r = length(vLocalPos.xy);
  float density = evaluateRingDensity(r, uRingInner, uRingOuter);
  if (density < 0.004) discard;

  float u = clamp((r - uRingInner) / (uRingOuter - uRingInner), 0.0, 1.0);

  // Subtle radial icy-to-dusty ring coloration
  vec3 cTint = vec3(0.56, 0.50, 0.43);
  vec3 bTint = vec3(0.88, 0.84, 0.77);
  vec3 aTint = vec3(0.75, 0.74, 0.71);
  vec3 ringAlbedo = mix(cTint, bTint, smoothstep(0.14, 0.24, u));
  ringAlbedo = mix(ringAlbedo, aTint, smoothstep(0.54, 0.64, u));

  float az = atan(vLocalPos.y, vLocalPos.x);
  float shimmer = 0.94 + 0.06 * sin(az * 24.0 + u * 80.0);
  ringAlbedo *= shimmer;

  // --- Exact analytical oblate planet umbra shadow cast onto the ring plane ---
  vec3 L = normalize(uSunPos - vWorldPos);
  vec3 pLocal = (uInvPlanetMatrix * vec4(vWorldPos, 1.0)).xyz;
  vec3 lLocal = normalize((uInvPlanetMatrix * vec4(L, 0.0)).xyz);

  vec3 oScaled = vec3(pLocal.x, pLocal.y / uOblateY, pLocal.z);
  vec3 dScaled = normalize(vec3(lLocal.x, lLocal.y / uOblateY, lLocal.z));

  float b = dot(oScaled, dScaled);
  float planetShadow = 1.0;
  float penumbraRed = 0.0;
  if (b < 0.0) {
    vec3 closest = oScaled - b * dScaled;
    float perpDist = length(closest);
    float penumbra = 1.35;
    planetShadow = smoothstep(uPlanetRadius - penumbra, uPlanetRadius + penumbra, perpDist);
    penumbraRed = smoothstep(uPlanetRadius - 2.3, uPlanetRadius, perpDist) * (1.0 - planetShadow);
  }

  // Strong directional Henyey-Greenstein Mie forward scattering (g=0.78) streaming
  // warm-gold sunlight right through the translucent icy Cassini ringlets!
  vec3 V = normalize(cameraPosition - vWorldPos);
  float cosTheta = dot(V, -L);
  float miePeak = clamp(phaseHG(cosTheta, 0.78), 0.0, 5.5);
  float broadScatter = clamp(phaseHG(cosTheta, 0.42), 0.0, 1.8);

  // Translucent thin ringlets transmit peak forward-scattered Mie light (exp(-tau*0.9))
  float transmittance = exp(-density * 0.85) * (0.35 + 0.65 * density);
  vec3 sunColor = vec3(1.0, 0.94, 0.84) * 1.42;
  vec3 mieGoldGlow = vec3(1.0, 0.84, 0.56) * miePeak * transmittance * 2.25 * planetShadow;

  vec3 litColor = ringAlbedo * sunColor * (0.48 + 1.15 * broadScatter) * planetShadow + mieGoldGlow;
  litColor += ringAlbedo * vec3(0.58, 0.24, 0.09) * penumbraRed * 0.45;
  litColor += ringAlbedo * vec3(0.012, 0.013, 0.016) * (1.0 - planetShadow);

  float alpha = clamp(density * (0.76 + 0.24 * (1.0 - planetShadow)), 0.0, 0.95);
  gl_FragColor = vec4(litColor, alpha);
}
`;

// Blazing 5,700K Host Star Photosphere (tight true HDR core peaking ~11.5 linear!)
const HOST_STAR_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;

void main() {
  vLocalPos = position;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const HOST_STAR_FRAG = /* glsl */ `
uniform float uTime;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;

${GLSL_MATH}
${GLSL_NOISE}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float mu = max(dot(N, V), 0.0);

  vec3 p = normalize(vLocalPos) * 7.5 + vec3(uTime * 0.04, -uTime * 0.025, 0.0);
  float gran = fbm3(p);

  // Steep Eddington solar limb darkening -> blazing 11.5 HDR white-gold photosphere core
  float limbDark = mix(0.28, 1.0, pow(mu, 0.65));
  vec3 coreCol = vec3(1.0, 0.97, 0.91);
  vec3 limbCol = vec3(1.0, 0.66, 0.30);
  vec3 col = mix(limbCol, coreCol, pow(mu, 0.72));
  col *= (0.94 + 0.12 * gran) * limbDark * 11.5;

  gl_FragColor = vec4(col, 1.0);
}
`;

// True 3D Tight Radiant Solar Corona Shell (steep exponential HDR core, zero flat pale disc)
const CORONA_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CORONA_FRAG = /* glsl */ `
uniform vec3 uStarCenter;
uniform float uStarRadius;
uniform float uCoronaRadius;
uniform float uTime;

varying vec3 vWorldPos;

${GLSL_MATH}
${GLSL_NOISE}

void main() {
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorldPos - ro);
  vec3 oc = uStarCenter - ro;
  float proj = dot(oc, rd);
  if (proj <= 0.0) discard;

  vec3 closest = ro + rd * proj - uStarCenter;
  float dist = length(closest);
  if (dist >= uCoronaRadius) discard;

  float rNorm = clamp((dist - uStarRadius * 0.72) / max(uCoronaRadius - uStarRadius * 0.72, 0.01), 0.0, 1.0);

  vec3 dirPerp = normalize(closest + vec3(1e-5));
  float streamerNoise = fbm3(dirPerp * 3.8 + vec3(uTime * 0.03, -uTime * 0.02, 0.0)) * 0.5 + 0.5;
  float streamer = 0.65 + 0.65 * pow(clamp(streamerNoise, 0.0, 1.0), 1.7);

  float edgeZero = smoothstep(1.0, 0.25, rNorm) * smoothstep(1.0, 0.60, rNorm);
  float hotCore = exp(-rNorm * 11.5) * 5.8 * edgeZero;
  float midCorona = exp(-rNorm * 4.8) * 1.15 * streamer * edgeZero;

  vec3 col = mix(vec3(1.0, 0.76, 0.44), vec3(1.0, 0.97, 0.92), exp(-rNorm * 6.5));
  col *= (hotCore + midCorona);

  gl_FragColor = vec4(col, 1.0);
}
`;

// Silhouetted Terrestrial Planet (Act V → VI eclipse transition anchor)
const TERRA_SILHOUETTE_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TERRA_SILHOUETTE_FRAG = /* glsl */ `
uniform vec3 uSunPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunPos - vWorldPos);

  float NdotL = dot(N, L);
  float NdotV = max(dot(N, V), 0.0);

  float crescent = smoothstep(-0.04, 0.14, NdotL);
  float rim = pow(1.0 - NdotV, 5.0) * smoothstep(-0.22, 0.25, NdotL);

  vec3 surface = vec3(0.08, 0.12, 0.18) * crescent * 0.45;
  vec3 twilightEdge = mix(vec3(0.92, 0.45, 0.16), vec3(0.28, 0.56, 0.96), smoothstep(-0.05, 0.25, NdotL)) * rim * 1.2;

  gl_FragColor = vec4(surface + twilightEdge, 1.0);
}
`;

const TERRA_ATMO_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TERRA_ATMO_FRAG = /* glsl */ `
uniform vec3 uSunPos;
uniform vec3 uTerraPos;
uniform float uTerraRadius;
uniform float uAtmoRadius;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorldPos - ro);
  vec3 oc = uTerraPos - ro;
  float proj = dot(oc, rd);
  if (proj <= 0.0) discard;

  vec3 closest = ro + rd * proj - uTerraPos;
  float d = length(closest);
  if (d >= uAtmoRadius) discard;

  float h = clamp((d - uTerraRadius) / (uAtmoRadius - uTerraRadius), 0.0, 1.0);
  float shellDensity = exp(-h * 5.0) * smoothstep(1.0, 0.20, h);

  vec3 rimDir = normalize(closest + vec3(1e-5));
  vec3 sunDir = normalize(uSunPos - uTerraPos);
  float sunAlign = dot(rimDir, sunDir);

  float arcMask = smoothstep(-0.42, 0.35, sunAlign);
  vec3 cobalt = vec3(0.20, 0.54, 1.0);
  vec3 amber  = vec3(0.96, 0.46, 0.15);
  vec3 tint = mix(amber, cobalt, smoothstep(-0.18, 0.32, sunAlign));

  float mie = pow(max(dot(rd, sunDir), 0.0), 14.0) * 1.55;
  vec3 col = tint * shellDensity * (arcMask * 1.25 + mie * smoothstep(-0.25, 0.2, sunAlign));

  gl_FragColor = vec4(col, 1.0);
}
`;

// Microscopic forward-scattered ice motes drifting into the terrestrial umbra
const ICE_MOTE_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;

uniform float uTime;
uniform float uPixelRatio;

varying float vAlpha;
varying vec3 vWorldPos;

void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.25 + aPhase) * 0.45 + uTime * 0.16;
  p.y += cos(uTime * 0.21 + aPhase * 1.3) * 0.28;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;

  vec4 mv = viewMatrix * wp;
  float dist = max(-mv.z, 2.5);
  gl_PointSize = clamp((aSize * uPixelRatio * 42.0) / dist, 1.0, 4.5);
  vAlpha = smoothstep(4.0, 12.0, dist) * smoothstep(150.0, 40.0, dist);
  gl_Position = projectionMatrix * mv;
}
`;

const ICE_MOTE_FRAG = /* glsl */ `
uniform vec3 uSunPos;
uniform vec3 uTerraPos;
uniform float uTerraRadius;

varying float vAlpha;
varying vec3 vWorldPos;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;
  float soft = exp(-r2 * 18.0);

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunPos - vWorldPos);
  float forward = pow(max(dot(-V, L), 0.0), 3.0);

  vec3 oc = vWorldPos - uTerraPos;
  float b = dot(oc, L);
  float shadow = 1.0;
  if (b < 0.0) {
    float perp = length(oc - b * L);
    shadow = smoothstep(uTerraRadius * 0.94, uTerraRadius * 1.12, perp);
  }

  vec3 col = mix(vec3(0.64, 0.80, 1.0), vec3(1.0, 0.94, 0.84), forward) * (0.38 + 1.45 * forward) * shadow;
  gl_FragColor = vec4(col, soft * vAlpha * 0.72);
}
`;

// ---------------------------------------------------------------------------
// Act V Factory
// ---------------------------------------------------------------------------

export function createAct5() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const disposables = [];
  let starfield = null;
  let cameraRig = null;

  let rockMat = null;
  let iceMat = null;
  let bokehShardMat = null;
  let gasGiantMat = null;
  let gasRingMat = null;
  let starMat = null;
  let coronaMat = null;
  let terraMat = null;
  let terraAtmoMat = null;
  let iceMoteMat = null;

  let gasGiantGroup = null;
  let gasGiantMesh = null;
  const invPlanetMatrix = new THREE.Matrix4();

  // Camera spline control points:
  // Keeps BOTH the massive ringed gas giant AND blazing 5,700K eclipsing host star
  // heroically framed across t = 64..74s (including t=68.0s & t=73.5s!), then banks
  // smoothly leftward during u ∈ [0.76, 1.0] into the deep umbra behind TERRA_POS!
  const camPositions = [
    new THREE.Vector3(10.0, 3.2, 46.0),
    new THREE.Vector3(5.5, 2.3, 28.0),
    new THREE.Vector3(1.5, 1.4, 10.0),
    new THREE.Vector3(-1.5, 0.7, -6.0),
    new THREE.Vector3(-4.5, 0.1, -16.0),
    new THREE.Vector3(-19.0, -0.7, -28.0),
    new THREE.Vector3(-33.5, -1.1, -39.5),
  ];

  const camTargets = [
    new THREE.Vector3(6.5, -1.2, -165.0),
    new THREE.Vector3(6.8, -1.2, -165.0),
    new THREE.Vector3(7.5, -1.1, -165.0),
    new THREE.Vector3(9.5, -1.0, -165.0),
    new THREE.Vector3(9.0, -1.0, -165.0),
    new THREE.Vector3(-24.0, -1.2, -140.0),
    new THREE.Vector3(-41.0, -1.2, -130.0),
  ];

  const camRolls = [-0.035, -0.02, 0.0, 0.015, 0.025, 0.035, 0.01];

  function init(seed = SEED, qualityConfig = {}) {
    const rng = createRng(seed + 501);
    const starCount = qualityConfig.starCount ?? 85000;
    const totalBoulders = Math.max(12500, qualityConfig.boulderCount ?? 14000);
    const pixelRatio = qualityConfig.pixelRatio ?? 1.0;

    // 1. C2-Continuous Camera Rig
    cameraRig = new CatmullRomCameraRig(camPositions, camTargets, camRolls);

    // 2. Deep Background Starfield
    starfield = createDeepStarfield(seed + 505, {
      count: starCount,
      radius: 380,
      brightness: 0.72,
      minTemp: 3200,
      maxTemp: 24000,
    });
    if (starfield.userData.uniforms && starfield.userData.uniforms.uPixelRatio) {
      starfield.userData.uniforms.uPixelRatio.value = pixelRatio;
    }
    scene.add(starfield);

    // 3. Blazing Tight True-HDR Host Star (3D Photosphere R=3.4 + Tight Radiant Corona)
    const starRadius = 3.4;
    const starGeo = new THREE.SphereGeometry(starRadius, 48, 32);
    starMat = new THREE.ShaderMaterial({
      vertexShader: HOST_STAR_VERT,
      fragmentShader: HOST_STAR_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
      },
      depthWrite: true,
    });
    const starMesh = new THREE.Mesh(starGeo, starMat);
    starMesh.position.copy(SUN_POS);
    scene.add(starMesh);
    disposables.push(starGeo, starMat);

    const coronaRadius = 22.0;
    const coronaGeo = new THREE.SphereGeometry(coronaRadius, 48, 32);
    coronaMat = new THREE.ShaderMaterial({
      vertexShader: CORONA_VERT,
      fragmentShader: CORONA_FRAG,
      uniforms: {
        uStarCenter: { value: SUN_POS.clone() },
        uStarRadius: { value: starRadius },
        uCoronaRadius: { value: coronaRadius },
        uTime: { value: 0.0 },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coronaMesh = new THREE.Mesh(coronaGeo, coronaMat);
    coronaMesh.position.copy(SUN_POS);
    scene.add(coronaMesh);
    disposables.push(coronaGeo, coronaMat);

    // 4. Midground Hero: Massive Oblate Ringed Gas Giant with Mutual Analytical Shadows
    gasGiantGroup = new THREE.Group();
    gasGiantGroup.position.copy(GAS_GIANT_POS);
    gasGiantGroup.rotation.copy(GAS_GIANT_EULER);
    scene.add(gasGiantGroup);
    gasGiantGroup.updateMatrixWorld(true);
    invPlanetMatrix.copy(gasGiantGroup.matrixWorld).invert();

    const giantGeo = new THREE.SphereGeometry(GAS_GIANT_RADIUS, 96, 64);
    gasGiantMat = new THREE.ShaderMaterial({
      vertexShader: GAS_GIANT_VERT,
      fragmentShader: GAS_GIANT_FRAG,
      uniforms: {
        uSunPos: { value: SUN_POS.clone() },
        uPlanetCenter: { value: GAS_GIANT_POS.clone() },
        uInvPlanetMatrix: { value: invPlanetMatrix.clone() },
        uRingInner: { value: RING_INNER },
        uRingOuter: { value: RING_OUTER },
        uTime: { value: 0.0 },
      },
    });
    gasGiantMesh = new THREE.Mesh(giantGeo, gasGiantMat);
    gasGiantMesh.scale.set(1.0, GAS_GIANT_OBLATE_Y, 1.0);
    gasGiantGroup.add(gasGiantMesh);
    disposables.push(giantGeo, gasGiantMat);

    const ringGeo = new THREE.RingGeometry(RING_INNER, RING_OUTER, 192, 6);
    gasRingMat = new THREE.ShaderMaterial({
      vertexShader: GAS_RING_VERT,
      fragmentShader: GAS_RING_FRAG,
      uniforms: {
        uSunPos: { value: SUN_POS.clone() },
        uInvPlanetMatrix: { value: invPlanetMatrix.clone() },
        uPlanetRadius: { value: GAS_GIANT_RADIUS },
        uOblateY: { value: GAS_GIANT_OBLATE_Y },
        uRingInner: { value: RING_INNER },
        uRingOuter: { value: RING_OUTER },
      },
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, gasRingMat);
    ringMesh.rotation.x = -Math.PI * 0.5;
    gasGiantGroup.add(ringMesh);
    disposables.push(ringGeo, gasRingMat);

    // 5. Dense Protoplanetary Ring System (12,500–16,000+ Boulders, Two-Tier Smooth LOD)
    // - Hero near-field & outer-wing bokeh shards: detail = 3 (1,280 tris, silky sculpted!)
    // - Dense glittering protoplanetary river belt: detail = 1 (80 tris, smooth analytic normals!)
    const heroRockCount = 160;
    const heroIceCount = 180;
    const beltTotal = Math.max(12160, totalBoulders - heroRockCount - heroIceCount);
    const beltRockCount = Math.floor(beltTotal * 0.52);
    const beltIceCount = beltTotal - beltRockCount;

    const rockGeoHi = createProceduralBoulderGeometry(seed + 521, 'rock', 3);
    const iceGeoHi = createProceduralBoulderGeometry(seed + 537, 'ice', 3);
    const rockGeoLo = createProceduralBoulderGeometry(seed + 523, 'rock', 1);
    const iceGeoLo = createProceduralBoulderGeometry(seed + 541, 'ice', 1);
    disposables.push(rockGeoHi, iceGeoHi, rockGeoLo, iceGeoLo);

    const commonBoulderUniforms = (isIceVal) => ({
      uTime: { value: 0.0 },
      uSunPos: { value: SUN_POS.clone() },
      uGasGiantPos: { value: GAS_GIANT_POS.clone() },
      uGasGiantRadius: { value: GAS_GIANT_RADIUS },
      uTerraPos: { value: TERRA_POS.clone() },
      uTerraRadius: { value: TERRA_RADIUS },
      uIsIce: { value: isIceVal },
    });

    rockMat = new THREE.ShaderMaterial({
      vertexShader: BOULDER_VERT,
      fragmentShader: BOULDER_FRAG,
      uniforms: commonBoulderUniforms(0.0),
      depthWrite: true,
    });
    iceMat = new THREE.ShaderMaterial({
      vertexShader: BOULDER_VERT,
      fragmentShader: BOULDER_FRAG,
      uniforms: commonBoulderUniforms(1.0),
      depthWrite: true,
    });
    disposables.push(rockMat, iceMat);

    // Pre-sample 120 camera rig frames (pos, forward, right, up, dirToGiant, dirToSun)
    // for rock-solid 7.2u keep-out clearance & 6.8° central hero sightline cones!
    const pathSamples = [];
    const sampleCount = 120;
    const worldUp = new THREE.Vector3(0, 1, 0);
    for (let s = 0; s < sampleCount; s++) {
      const u = s / (sampleCount - 1);
      const { position, target } = cameraRig.sample(u);
      const fwd = new THREE.Vector3().subVectors(target, position).normalize();
      const rt = new THREE.Vector3().crossVectors(fwd, worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(rt, fwd).normalize();
      const toGiant = new THREE.Vector3().subVectors(GAS_GIANT_POS, position).normalize();
      const toSun = new THREE.Vector3().subVectors(SUN_POS, position).normalize();
      pathSamples.push({ u, pos: position.clone(), fwd, rt, up, toGiant, toSun });
    }

    const COS_CONE_LARGE = Math.cos(THREE.MathUtils.degToRad(7.4));
    const COS_CONE_TIGHT = Math.cos(THREE.MathUtils.degToRad(6.2));
    const KEEPOUT_RADIUS = 7.4;
    const KEEPOUT_SQ = KEEPOUT_RADIUS * KEEPOUT_RADIUS;

    function violatesClearance(pt, scale) {
      // Check across full 13s lateral drift envelope (t = 0, 6.5, 13s)
      for (let dtIdx = 0; dtIdx < 3; dtIdx++) {
        const tSim = dtIdx * 6.5;
        const px = pt.x + tSim * 0.11;
        const py = pt.y;
        const pz = pt.z - tSim * 0.05;

        for (let s = 0; s < sampleCount; s += 2) {
          const smp = pathSamples[s];
          const dx = px - smp.pos.x;
          const dy = py - smp.pos.y;
          const dz = pz - smp.pos.z;
          const dSq = dx * dx + dy * dy + dz * dz;

          // 1. Strict 7.2-unit camera keep-out corridor
          if (dSq < KEEPOUT_SQ) return true;

          // 2. Clear central sightline cones toward Gas Giant & Blazing Host Star
          if (smp.u <= 0.78 && dSq < 54.0 * 54.0) {
            const invD = 1.0 / Math.sqrt(dSq);
            const ux = dx * invD;
            const uy = dy * invD;
            const uz = dz * invD;

            const dotGiant = ux * smp.toGiant.x + uy * smp.toGiant.y + uz * smp.toGiant.z;
            const dotSun = ux * smp.toSun.x + uy * smp.toSun.y + uz * smp.toSun.z;

            if (scale > 0.11 && (dotGiant > COS_CONE_LARGE || dotSun > COS_CONE_LARGE)) {
              return true;
            }
            if (scale > 0.065 && (dotGiant > COS_CONE_TIGHT || dotSun > COS_CONE_TIGHT)) {
              return true;
            }
          }
        }
      }
      return false;
    }

    function populateBoulderTier(geo, mat, count, isIce, bokehQuota, isHeroTier) {
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.frustumCulled = false;

      const albedos = new Float32Array(count * 3);
      const roughnesses = new Float32Array(count);
      const spinData = new Float32Array(count * 4);
      const bokehs = new Float32Array(count);

      const dummy = new THREE.Object3D();
      const candidate = new THREE.Vector3();

      for (let i = 0; i < count; i++) {
        let isForegroundBokeh = false;
        let baseScale = 0.05;

        if (i < bokehQuota) {
          // Outer-wing 100mm foreground bokeh shards strictly constrained to
          // abs(ndc.x) ∈ [0.68, 0.96], abs(ndc.y) ∈ [0.42, 0.90] (center 65% untouched!)
          isForegroundBokeh = true;
          const uPath = 0.06 + (i / Math.max(bokehQuota, 1)) * 0.66 + (rng() - 0.5) * 0.04;
          const sIdx = clamp(Math.floor(uPath * (sampleCount - 1)), 0, sampleCount - 1);
          const smp = pathSamples[sIdx];

          const dist = 7.4 + rng() * 6.5;
          const tanHalfV = Math.tan(THREE.MathUtils.degToRad(5.35));
          const tanHalfH = tanHalfV * (3840 / 1608);

          const signX = rng() < 0.5 ? -1.0 : 1.0;
          const signY = rng() < 0.62 ? -1.0 : 1.0;
          const ndcX = signX * lerp(0.68, 0.95, rng());
          const ndcY = signY * lerp(0.42, 0.88, rng());

          candidate
            .copy(smp.pos)
            .addScaledVector(smp.fwd, dist)
            .addScaledVector(smp.rt, ndcX * dist * tanHalfH)
            .addScaledVector(smp.up, ndcY * dist * tanHalfV);

          baseScale = lerp(0.035, 0.085, rng());
          bokehs[i] = 0.48 + rng() * 0.48;
        } else {
          // Sweeping protoplanetary boulder river lanes framing the lower-left and
          // upper-right diagonals around the camera flight path
          const sizeRoll = Math.pow(rng(), 3.8);
          baseScale = isHeroTier
            ? 0.08 + Math.pow(rng(), 2.2) * 0.24
            : 0.025 + sizeRoll * 0.31;

          let placed = false;
          for (let attempt = 0; attempt < 18 && !placed; attempt++) {
            const laneU = rng();
            const z = isHeroTier
              ? lerp(-78.0, 32.0, laneU)
              : lerp(-155.0, 52.0, Math.pow(laneU, 0.94));

            // Graceful diagonal sweeping ring ribbon across lower-left and upper-right
            // (opening a clean celestial window onto the ringed gas giant & host star!)
            const upperLane = rng() < 0.44;
            const g1 = (rng() + rng() + rng() - 1.5) * 0.9;
            const g2 = (rng() + rng() + rng() - 1.5) * 0.9;

            let rx;
            let ry;
            if (upperLane) {
              // Sweeping upper-right ring stream arching cleanly above the gas giant
              rx = lerp(18.0, 42.0, clamp((52.0 - z) / 200.0, 0.0, 1.0)) + g1 * 28.0;
              ry = lerp(3.6, 12.5, clamp((52.0 - z) / 200.0, 0.0, 1.0)) + g2 * 3.8;
            } else {
              // Sweeping lower-left backlit protoplanetary ice river curving past the foreground
              rx = lerp(-24.0, -4.0, clamp((52.0 - z) / 200.0, 0.0, 1.0)) + g1 * 32.0;
              ry = lerp(-3.2, -11.0, clamp((52.0 - z) / 200.0, 0.0, 1.0)) + g2 * 3.6;
            }

            // Add a delicate 18% thin translucent dust-boulder veil across mid-band (tiny boulders only!)
            if (!isHeroTier && baseScale < 0.062 && rng() < 0.18) {
              rx = g1 * 48.0;
              ry = g2 * 10.5 - 1.2;
            }

            candidate.set(rx, ry, z);

            if (candidate.distanceTo(TERRA_POS) < TERRA_RADIUS + 3.5) continue;
            if (candidate.distanceTo(GAS_GIANT_POS) < GAS_GIANT_RADIUS + 12.0) continue;

            if (!violatesClearance(candidate, baseScale)) {
              placed = true;
            }
          }

          // Fallback safely outside central corridor if all attempts collided
          if (!placed) {
            const sideSign = rng() < 0.5 ? -1.0 : 1.0;
            candidate.set(
              sideSign * (24.0 + rng() * 38.0),
              (sideSign > 0 ? 7.0 : -7.5) + (rng() - 0.5) * 6.0,
              lerp(-145.0, 28.0, rng())
            );
          }

          bokehs[i] = 0.0;
        }

        dummy.position.copy(candidate);
        dummy.rotation.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2);
        dummy.scale.set(
          baseScale * (0.78 + rng() * 0.48),
          baseScale * (0.70 + rng() * 0.46),
          baseScale * (0.78 + rng() * 0.48)
        );
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);

        // Authentic carbonaceous chondrite / silicate rock vs frosted water-ice albedos
        if (isIce) {
          const frost = rng();
          albedos[i * 3 + 0] = lerp(0.42, 0.84, frost);
          albedos[i * 3 + 1] = lerp(0.49, 0.90, frost);
          albedos[i * 3 + 2] = lerp(0.56, 0.98, frost);
          roughnesses[i] = 0.20 + rng() * 0.28;
        } else {
          const ironTint = rng();
          const base = 0.070 + rng() * 0.165;
          albedos[i * 3 + 0] = base * lerp(1.02, 1.24, ironTint);
          albedos[i * 3 + 1] = base * lerp(0.98, 1.08, ironTint);
          albedos[i * 3 + 2] = base * lerp(0.95, 0.92, ironTint);
          roughnesses[i] = 0.54 + rng() * 0.34;
        }

        const ax = rng() * 2 - 1;
        const ay = rng() * 2 - 1;
        const az = rng() * 2 - 1;
        const aLen = Math.hypot(ax, ay, az) || 1.0;
        spinData[i * 4 + 0] = ax / aLen;
        spinData[i * 4 + 1] = ay / aLen;
        spinData[i * 4 + 2] = az / aLen;
        const speedMag = isForegroundBokeh ? (0.12 + rng() * 0.18) : (0.04 + rng() * 0.16);
        spinData[i * 4 + 3] = (rng() < 0.5 ? -1.0 : 1.0) * speedMag;
      }

      mesh.instanceMatrix.needsUpdate = true;
      geo.setAttribute('aAlbedo', new THREE.InstancedBufferAttribute(albedos, 3));
      geo.setAttribute('aRoughness', new THREE.InstancedBufferAttribute(roughnesses, 1));
      geo.setAttribute('aSpinData', new THREE.InstancedBufferAttribute(spinData, 4));
      geo.setAttribute('aBokeh', new THREE.InstancedBufferAttribute(bokehs, 1));
      scene.add(mesh);
      return mesh;
    }

    // Hero detail=3 sculpted boulders (solid, crisp directional shading — zero hard near-lens cutouts)
    populateBoulderTier(rockGeoHi, rockMat, heroRockCount, false, 0, true);
    populateBoulderTier(iceGeoHi, iceMat, heroIceCount, true, 0, true);
    // Dense glittering 12,160+ protoplanetary ring stream (smooth analytic normals, fast SwiftShader)
    populateBoulderTier(rockGeoLo, rockMat, beltRockCount, false, 0, false);
    populateBoulderTier(iceGeoLo, iceMat, beltIceCount, true, 0, false);

    // 5b. Ultra-Subtle Smooth Circular Radial-Gaussian Camera-Facing Optical Bokeh Discs
    // Strictly confined to extreme outer lower-left & lower-right corners (|ndc.x| > 0.78, ndc.y < -0.58)
    // with max alpha <= 0.16 and ZERO polygonal outlines — central 75% & gas giant limb stay 100% spotless!
    const cornerBokehSpecs = [
      // Extreme lower-left & lower-right corners across early, mid (t~68s), and late (t~73.5s) beats
      { uPath: 0.14, dist: 6.4, ndcX: -0.86, ndcY: -0.74, radius: 0.095, alpha: 0.13, warm: 0.35 },
      { uPath: 0.18, dist: 7.8, ndcX:  0.88, ndcY: -0.78, radius: 0.110, alpha: 0.12, warm: 0.65 },
      { uPath: 0.28, dist: 6.2, ndcX: -0.88, ndcY: -0.76, radius: 0.092, alpha: 0.14, warm: 0.25 },
      { uPath: 0.30, dist: 7.4, ndcX: -0.82, ndcY: -0.84, radius: 0.075, alpha: 0.11, warm: 0.75 },
      { uPath: 0.31, dist: 6.8, ndcX:  0.87, ndcY: -0.74, radius: 0.098, alpha: 0.13, warm: 0.45 },
      { uPath: 0.33, dist: 8.2, ndcX:  0.91, ndcY: -0.83, radius: 0.088, alpha: 0.11, warm: 0.20 },
      { uPath: 0.46, dist: 6.6, ndcX: -0.86, ndcY: -0.72, radius: 0.090, alpha: 0.13, warm: 0.55 },
      { uPath: 0.50, dist: 7.6, ndcX:  0.86, ndcY: -0.76, radius: 0.102, alpha: 0.12, warm: 0.30 },
      { uPath: 0.68, dist: 6.4, ndcX: -0.87, ndcY: -0.74, radius: 0.094, alpha: 0.14, warm: 0.40 },
      { uPath: 0.72, dist: 7.4, ndcX: -0.83, ndcY: -0.84, radius: 0.078, alpha: 0.11, warm: 0.70 },
      { uPath: 0.73, dist: 7.0, ndcX:  0.88, ndcY: -0.76, radius: 0.096, alpha: 0.13, warm: 0.25 },
      { uPath: 0.76, dist: 8.0, ndcX:  0.90, ndcY: -0.82, radius: 0.084, alpha: 0.10, warm: 0.60 },
    ];
    const bokehCount = cornerBokehSpecs.length;
    const bokehGeo = new THREE.PlaneGeometry(2.0, 2.0);

    bokehShardMat = new THREE.ShaderMaterial({
      vertexShader: BOKEH_SHARD_VERT,
      fragmentShader: BOKEH_SHARD_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uSunPos: { value: SUN_POS.clone() },
        uTerraPos: { value: TERRA_POS.clone() },
        uTerraRadius: { value: TERRA_RADIUS },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    const bokehMesh = new THREE.InstancedMesh(bokehGeo, bokehShardMat, bokehCount);
    bokehMesh.name = 'ForegroundOpticalBokehDiscs';
    bokehMesh.frustumCulled = false;
    bokehMesh.renderOrder = 8;

    const bokehTints = new Float32Array(bokehCount * 3);
    const bokehMeta = new Float32Array(bokehCount * 4);
    const bDummy = new THREE.Object3D();
    const bPos = new THREE.Vector3();
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(5.35));
    const tanHalfH = tanHalfV * (3840 / 1608);

    for (let i = 0; i < bokehCount; i++) {
      const spec = cornerBokehSpecs[i];
      const sIdx = clamp(Math.floor(spec.uPath * (sampleCount - 1)), 0, sampleCount - 1);
      const smp = pathSamples[sIdx];

      bPos
        .copy(smp.pos)
        .addScaledVector(smp.fwd, spec.dist)
        .addScaledVector(smp.rt, spec.ndcX * spec.dist * tanHalfH)
        .addScaledVector(smp.up, spec.ndcY * spec.dist * tanHalfV);

      bDummy.position.copy(bPos);
      bDummy.rotation.set(0, 0, 0);
      bDummy.scale.set(1, 1, 1);
      bDummy.updateMatrix();
      bokehMesh.setMatrixAt(i, bDummy.matrix);

      // Subtle warm solar-gold / cool icy-silver backlit optical bokeh glint tint
      bokehTints[i * 3 + 0] = lerp(0.72, 1.00, spec.warm);
      bokehTints[i * 3 + 1] = lerp(0.84, 0.90, spec.warm);
      bokehTints[i * 3 + 2] = lerp(1.00, 0.72, spec.warm);

      bokehMeta[i * 4 + 0] = spec.radius * (spec.dist / 7.0);
      bokehMeta[i * 4 + 1] = spec.alpha;
      bokehMeta[i * 4 + 2] = rng() * Math.PI * 2.0;
      bokehMeta[i * 4 + 3] = 0.6 + rng() * 0.6;
    }
    bokehMesh.instanceMatrix.needsUpdate = true;
    bokehGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(bokehTints, 3));
    bokehGeo.setAttribute('aBokehMeta', new THREE.InstancedBufferAttribute(bokehMeta, 4));
    scene.add(bokehMesh);
    disposables.push(bokehGeo, bokehShardMat);

    // 6. Microscopic Sunlit Backlit Ice Motes (glittering river dust weaving into the umbra)
    const moteCount = 2200;
    const motePos = new Float32Array(moteCount * 3);
    const moteSizes = new Float32Array(moteCount);
    const motePhases = new Float32Array(moteCount);
    for (let i = 0; i < moteCount; i++) {
      const sIdx = Math.floor(rng() * sampleCount);
      const smp = pathSamples[sIdx];
      motePos[i * 3 + 0] = smp.pos.x + (rng() - 0.5) * 42.0;
      motePos[i * 3 + 1] = smp.pos.y + (rng() - 0.5) * 18.0;
      motePos[i * 3 + 2] = smp.pos.z - 8.0 - rng() * 55.0;
      moteSizes[i] = 0.50 + Math.pow(rng(), 2.2) * 1.65;
      motePhases[i] = rng() * Math.PI * 2.0;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute('aSize', new THREE.BufferAttribute(moteSizes, 1));
    moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhases, 1));

    iceMoteMat = new THREE.ShaderMaterial({
      vertexShader: ICE_MOTE_VERT,
      fragmentShader: ICE_MOTE_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uPixelRatio: { value: pixelRatio },
        uSunPos: { value: SUN_POS.clone() },
        uTerraPos: { value: TERRA_POS.clone() },
        uTerraRadius: { value: TERRA_RADIUS },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const motePoints = new THREE.Points(moteGeo, iceMoteMat);
    motePoints.frustumCulled = false;
    scene.add(motePoints);
    disposables.push(moteGeo, iceMoteMat);

    // 7. Act V → VI Transition Anchor: Dark Silhouetted Terrestrial Planet & Twilight Rim
    const terraGeo = new THREE.SphereGeometry(TERRA_RADIUS, 72, 48);
    terraMat = new THREE.ShaderMaterial({
      vertexShader: TERRA_SILHOUETTE_VERT,
      fragmentShader: TERRA_SILHOUETTE_FRAG,
      uniforms: {
        uSunPos: { value: SUN_POS.clone() },
      },
    });
    const terraMesh = new THREE.Mesh(terraGeo, terraMat);
    terraMesh.position.copy(TERRA_POS);
    scene.add(terraMesh);
    disposables.push(terraGeo, terraMat);

    const terraAtmoRadius = TERRA_RADIUS * 1.064;
    const terraAtmoGeo = new THREE.SphereGeometry(terraAtmoRadius, 72, 48);
    terraAtmoMat = new THREE.ShaderMaterial({
      vertexShader: TERRA_ATMO_VERT,
      fragmentShader: TERRA_ATMO_FRAG,
      uniforms: {
        uSunPos: { value: SUN_POS.clone() },
        uTerraPos: { value: TERRA_POS.clone() },
        uTerraRadius: { value: TERRA_RADIUS },
        uAtmoRadius: { value: terraAtmoRadius },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const terraAtmoMesh = new THREE.Mesh(terraAtmoGeo, terraAtmoMat);
    terraAtmoMesh.position.copy(TERRA_POS);
    scene.add(terraAtmoMesh);
    disposables.push(terraAtmoGeo, terraAtmoMat);
  }

  const _limbVec = new THREE.Vector3();

  function update(localT, normalizedT, camera, directorState) {
    const u = clamp(normalizedT, 0.0, 1.0);
    const uRig = directorState?.allowExtrapolate ? normalizedT : u;

    // 100mm telephoto shallow DoF lens: vFov 11.0° → 10.2°
    const targetFov = lerp(11.0, 10.2, smootherstep(0.0, 1.0, u));
    camera.fov = targetFov;
    camera.near = 0.25;
    camera.far = 650.0;
    camera.updateProjectionMatrix();

    if (cameraRig) {
      if (uRig <= 1.0) {
        cameraRig.applyToCamera(camera, uRig, targetFov);
      } else {
        // Safe orbital limb-sweep post-roll past u=1.0: continue leftward orbital glide
        // strictly outside TERRA_RADIUS + 2.4 so camera never clips inside the shadowed planet!
        cameraRig.applyToCamera(camera, 1.0, targetFov);
        const excess = Math.min(uRig - 1.0, 0.16);
        const sweepAngle = excess * 1.45;
        _limbVec.subVectors(camera.position, TERRA_POS);
        const rOrbit = Math.max(_limbVec.length(), TERRA_RADIUS + 2.4);
        const cs = Math.cos(sweepAngle);
        const sn = Math.sin(sweepAngle);
        const rx = _limbVec.x * cs - _limbVec.z * sn;
        const rz = _limbVec.x * sn + _limbVec.z * cs;
        _limbVec.set(rx, _limbVec.y + excess * 1.8, rz).normalize().multiplyScalar(rOrbit + excess * 6.0);
        camera.position.copy(TERRA_POS).add(_limbVec);
        camera.updateMatrixWorld(true);
      }
    }

    // Transition 4 hook (61.0-64.5 s only): the incoming camera starts yawed left and pans right
    // into the locked Act V framing. yawB is exactly 0 from 64.5 s on, so Act V is unchanged.
    if (directorState?.allowExtrapolate) {
      const { yawB } = getTransition4CameraYaw(directorState.globalTime ?? localT + 64.0);
      if (yawB < -1e-7) {
        camera.rotateY(-yawB);
        camera.updateMatrixWorld(true);
      }
    }

    // Subtle majestic rotation of the ringed gas giant
    if (gasGiantGroup) {
      gasGiantGroup.rotation.y = GAS_GIANT_EULER.y + localT * 0.0045;
      gasGiantGroup.updateMatrixWorld(true);
      invPlanetMatrix.copy(gasGiantGroup.matrixWorld).invert();
      if (gasGiantMat) gasGiantMat.uniforms.uInvPlanetMatrix.value.copy(invPlanetMatrix);
      if (gasRingMat) gasRingMat.uniforms.uInvPlanetMatrix.value.copy(invPlanetMatrix);
    }

    if (rockMat) rockMat.uniforms.uTime.value = localT;
    if (iceMat) iceMat.uniforms.uTime.value = localT;
    if (bokehShardMat) bokehShardMat.uniforms.uTime.value = localT;
    if (gasGiantMat) gasGiantMat.uniforms.uTime.value = localT;
    if (starMat) starMat.uniforms.uTime.value = localT;
    if (coronaMat) coronaMat.uniforms.uTime.value = localT;
    if (iceMoteMat) iceMoteMat.uniforms.uTime.value = localT;
    if (starfield && starfield.userData.uniforms) {
      starfield.userData.uniforms.uTime.value = localT;
      applySharedStarfieldSync(starfield, directorState);
    }

    // Director grading & Act IV→V whip-reveal / Act V→VI orbital horizon transition
    const enterBlack = 1.0 - smootherstep(0.0, 0.065, u);
    const exitUmbraBlack = smootherstep(0.89, 0.992, u);
    const suppressBlackout = Boolean(directorState?.suppressInterActFade);

    directorState.exposureOffset = lerp(-0.08, 0.08, u) - (suppressBlackout ? 0.0 : exitUmbraBlack * 0.45);
    directorState.bloomStrength = 0.50;
    directorState.streakStrength = 0.44 * (1.0 - smootherstep(0.80, 0.94, u));
    directorState.dofStrength = 0.22;
    directorState.flareWhite = 0.0;
    directorState.fadeBlack = suppressBlackout ? 0.0 : Math.max(enterBlack, exitUmbraBlack);
  }

  function dispose() {
    if (starfield && starfield.userData && typeof starfield.userData.dispose === 'function') {
      starfield.userData.dispose();
    }
    for (let i = 0; i < disposables.length; i++) {
      if (disposables[i] && typeof disposables[i].dispose === 'function') {
        disposables[i].dispose();
      }
    }
    disposables.length = 0;
  }

  return {
    id: 'act5',
    scene,
    init,
    update,
    dispose,
  };
}

export default createAct5;
