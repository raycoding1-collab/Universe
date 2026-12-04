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
import { GLSL_MATH, GLSL_NOISE } from '../shaders/common.glsl.js';
import { createBlackHoleMaterial } from '../shaders/blackhole.glsl.js';
import { getTransition4CameraYaw } from '../transitions.js';

// ---------------------------------------------------------------------------
// Act IV — The Relativistic Abyss (00:46–01:04, 85mm telephoto, vFov 12.5° → 11.2°)
// Origin-rebased radius: 1–200 units. Black hole centered at (0, 0, 0), Rs = 1.0.
// Fullscreen adaptive geodesic ray-marched Kerr black hole (Einstein ring,
// bent far-side disk arches, razor photon ring, relativistic Doppler beaming),
// smooth high-subdivision 3D foreground cold basalt/iron tidal debris shards
// strictly framing the outer periphery with continuous 3D FBM micro-pitting
// and dual approaching/receding accretion-disk rim lighting, dynamic -1.2 EV
// exposure pull, and a physical high-res boulder whip-occluder into Act V.
// ---------------------------------------------------------------------------

// Orbital distance parameters tuned so the Schwarzschild shadow, upper/lower
// bent far-side arches, and R_DISK_OUT=13.8 accretion disk frame monumentally
// across the full 2.39:1 width with crisp top/bottom breathing room at 85mm.
const ORBIT_RADIUS_START = 44.5;
const ORBIT_RADIUS_END = 39.0;

/**
 * Procedurally creates a smooth, high-subdivision organic basalt/iron tidal
 * debris shard with softened cleavage planes, multi-octave craggy displacement,
 * and smooth analytic tangent-space finite-difference normals (zero crude
 * flat-shaded low-poly facets).
 */
function createDebrisShardGeometry(seed, detail = 3, elongate = [1.50, 0.62, 0.88]) {
  const rng = createRng(seed);
  const geo = new THREE.IcosahedronGeometry(1.0, detail);
  const posAttr = geo.attributes.position;

  const planes = [];
  const planeCount = 11;
  for (let i = 0; i < planeCount; i++) {
    const theta = rng() * Math.PI * 2.0;
    const z = rng() * 2.0 - 1.0;
    const rXY = Math.sqrt(Math.max(0.0, 1.0 - z * z));
    planes.push({
      nx: rXY * Math.cos(theta),
      ny: z,
      nz: rXY * Math.sin(theta),
      dist: 0.66 + rng() * 0.28,
      sharpness: 0.52,
    });
  }

  const fA = [2.3 + rng() * 1.1, 2.7 + rng() * 1.0, 2.1 + rng() * 1.1];
  const fB = [5.1 + rng() * 1.4, 4.7 + rng() * 1.3, 5.5 + rng() * 1.3];
  const fC = [9.2 + rng() * 1.8, 8.6 + rng() * 1.6, 9.8 + rng() * 1.7];
  const pA = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
  const pB = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
  const pC = [rng() * 6.28, rng() * 6.28, rng() * 6.28];

  function evalRadius(dx, dy, dz) {
    let radius = 1.0;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const d = dx * pl.nx + dy * pl.ny + dz * pl.nz;
      if (d > 0.14) {
        const cut = pl.dist / d;
        // Smooth polynomial blend around cleavage transition (prevents harsh flat polygon seams)
        const weight = smoothstep(0.14, 0.62, d) * pl.sharpness;
        radius = Math.min(radius, lerp(radius, Math.min(radius, cut), weight));
      }
    }

    const n1 = Math.sin(dx * fA[0] + pA[0])
      * Math.cos(dy * fA[1] + pA[1])
      * Math.sin(dz * fA[2] + pA[2]);
    const n2 = Math.sin(dx * fB[0] + dz * 2.1 + pB[0])
      * Math.cos(dy * fB[1] - dx * 1.8 + pB[1]) * 0.5
      + Math.sin(dz * fB[2] + dy * 2.0 + pB[2]) * 0.5;
    const n3 = Math.sin(dx * fC[0] - dy * 2.4 + pC[0])
      * Math.sin(dz * fC[2] + dx * 2.1 + pC[2]);

    return clamp(radius * (0.94 + n1 * 0.14 + n2 * 0.085 + n3 * 0.032), 0.44, 1.32);
  }

  function evalPoint(dx, dy, dz, out) {
    const r = evalRadius(dx, dy, dz);
    out.set(dx * r * elongate[0], dy * r * elongate[1], dz * r * elongate[2]);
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
  const eps = 0.018;

  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i).normalize();
    evalPoint(v.x, v.y, v.z, p0);
    posAttr.setXYZ(i, p0.x, p0.y, p0.z);

    // Analytic smooth surface normal via tangent-plane finite differences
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
// Custom Relativistic Rim-Lit Basalt / Metallic Iron Debris Shaders
// ---------------------------------------------------------------------------

const DEBRIS_INSTANCED_VERT = /* glsl */ `
attribute vec3 aAlbedo;
attribute float aRoughness;
attribute float aMetallic;
attribute vec4 aSpinData; // xyz = normalized axis, w = spin speed
attribute float aOrbitOmega; // prograde Keplerian angular velocity around (0, 0, 0)

uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vAlbedo;
varying float vRoughness;
varying float vMetallic;

mat3 axisAngle(vec3 axis, float angle) {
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
  vec3 axis = normalize(aSpinData.xyz + vec3(1e-5, 0.0, 0.0));
  mat3 rot = axisAngle(axis, uTime * aSpinData.w);

  vec3 spunPos = rot * position;
  vec3 spunNorm = rot * normal;

  // Physically authentic prograde Keplerian orbital motion around the black hole (0, 0, 0)
  // matching the camera's orbital sense with gentle differential parallax
  vec4 instPos = instanceMatrix * vec4(spunPos, 1.0);
  float orbAng = uTime * aOrbitOmega;
  float co = cos(orbAng);
  float so = sin(orbAng);
  vec3 orbPos = vec3(
    instPos.x * co + instPos.z * so,
    instPos.y + sin(uTime * 0.22 + aSpinData.w * 7.0) * 0.035,
    -instPos.x * so + instPos.z * co
  );

  vec3 baseNorm = (mat3(modelMatrix) * mat3(instanceMatrix)) * spunNorm;
  vec3 orbNorm = vec3(
    baseNorm.x * co + baseNorm.z * so,
    baseNorm.y,
    -baseNorm.x * so + baseNorm.z * co
  );

  vec4 wp = modelMatrix * vec4(orbPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(orbNorm);
  vLocalPos = position;
  vAlbedo = aAlbedo;
  vRoughness = aRoughness;
  vMetallic = aMetallic;

  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DEBRIS_HERO_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vAlbedo;
varying float vRoughness;
varying float vMetallic;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vLocalPos = position;
  vAlbedo = vec3(0.032, 0.034, 0.038);
  vRoughness = 0.54;
  vMetallic = 0.38;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DEBRIS_FRAG = /* glsl */ `
uniform vec3 uApproachLimbPos; // Blazing blue-white Doppler-boosted approaching side of disk
uniform vec3 uRecedeLimbPos;   // Warm orange-gold receding side of disk
uniform vec3 uDiskCenter;      // (0, 0, 0) black hole center
uniform float uRimBoost;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vAlbedo;
varying float vRoughness;
varying float vMetallic;

${GLSL_MATH}
${GLSL_NOISE}

vec3 evalDiskLight(vec3 N, vec3 V, vec3 L, vec3 lightCol, vec3 albedo, float rough, float metallic) {
  vec3 H = normalize(L + V);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);

  float a = rough * rough;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / max(PI * denom * denom, 1e-4);
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));

  vec3 F0 = mix(vec3(0.045), albedo * 1.85 + vec3(0.18), metallic);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
  vec3 spec = (D * G * F) / max(4.0 * NdotV * NdotL + 0.001, 0.001);
  vec3 diff = (1.0 - metallic) * albedo / PI;

  vec3 diffTerm = diff * lightCol * NdotL;
  vec3 specTerm = min(spec * lightCol * NdotL, vec3(0.32));
  return diffTerm + specTerm;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Smooth, softened 3D FBM basalt/iron relief (zero high-frequency corner speckle aliasing)
  vec3 pNoise = vLocalPos * 3.1;
  float h0 = fbm3(pNoise);
  float pits = smoothstep(-0.38, 0.48, h0);
  float fineGrain = snoise3(vLocalPos * 8.5) * 0.5 + 0.5;

  // Softened analytic 3D gradient normal perturbation for clean dark basalt silhouettes
  float eps = 0.12;
  vec3 grad = vec3(
    snoise3(pNoise + vec3(eps, 0.0, 0.0)) - snoise3(pNoise - vec3(eps, 0.0, 0.0)),
    snoise3(pNoise + vec3(0.0, eps, 0.0)) - snoise3(pNoise - vec3(0.0, eps, 0.0)),
    snoise3(pNoise + vec3(0.0, 0.0, eps)) - snoise3(pNoise - vec3(0.0, 0.0, eps))
  ) / (2.0 * eps);
  vec3 surfGrad = grad - N * dot(grad, N);
  N = normalize(N - surfGrad * 0.042);

  float NdotV = max(dot(N, V), 0.001);
  vec3 albedo = vAlbedo * mix(0.82, 1.16, pits * 0.75 + fineGrain * 0.25);
  float rough = clamp(vRoughness + (0.5 - pits) * 0.12, 0.40, 0.94);

  // Dual accretion-disk illumination:
  // 1) Approaching relativistic limb: smooth blue-white Doppler fill
  vec3 L_app = normalize(uApproachLimbPos - vWorldPos);
  vec3 colApp = vec3(0.80, 0.92, 1.18) * 2.4;
  vec3 litApp = evalDiskLight(N, V, L_app, colApp, albedo, rough, vMetallic);

  // 2) Receding limb: warm amber-gold gravitational-redshifted fill
  vec3 L_rec = normalize(uRecedeLimbPos - vWorldPos);
  vec3 colRec = vec3(1.12, 0.58, 0.22) * 1.25;
  vec3 litRec = evalDiskLight(N, V, L_rec, colRec, albedo, rough, vMetallic);

  // Strictly directional, smooth grazing rim highlight clamped <= 0.42 (zero white noise speckles!)
  vec3 L_center = normalize(uDiskCenter - vWorldPos);
  float fresnel = pow(1.0 - NdotV, 3.8) * smoothstep(0.0, 0.22, NdotV);
  float backAlign = pow(max(dot(-V, L_center), 0.0), 2.2);
  float appMask = smoothstep(0.08, 0.62, dot(N, L_app));
  float recMask = smoothstep(0.08, 0.62, dot(N, L_rec));

  vec3 rimColor =
    vec3(0.76, 0.90, 1.22) * appMask * 0.95 +
    vec3(1.12, 0.54, 0.18) * recMask * 0.55;
  vec3 rim = min(rimColor * fresnel * (0.10 + 0.88 * backAlign) * uRimBoost, vec3(0.42));

  // Authentic pitch-dark basalt shadow floor (true chiaroscuro contrast, zero flat glow)
  vec3 ambient = albedo * vec3(0.008, 0.010, 0.014);

  vec3 finalCol = min(litApp + litRec, vec3(0.42)) + rim + ambient;
  gl_FragColor = vec4(min(finalCol, vec3(0.56)), 1.0);
}
`;

// ---------------------------------------------------------------------------
// Act IV Factory
// ---------------------------------------------------------------------------

export function createAct4() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const disposables = [];
  let cameraRig = null;
  let bhMat = null;
  let debrisMat = null;
  let whipMat = null;
  let whipMesh = null;
  let bhSteps = 112;

  // Reusable math temporaries (zero per-frame allocations)
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camForward = new THREE.Vector3();
  const approachLimbPos = new THREE.Vector3();
  const recedeLimbPos = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();

  // Build C2-smooth locked-horizon orbital trajectory around (0, 0, 0)
  // Azimuth: -0.45 rad → +0.55 rad
  // Inclination: +8.5° → dips to +3.2° (accentuating upper/lower bent disk arches!) → +6.5°
  const camPositions = [];
  const camTargets = [];
  const camRolls = [];

  const orbitalSamples = 9;
  for (let i = 0; i < orbitalSamples; i++) {
    const t = i / (orbitalSamples - 1);
    const radius = lerp(ORBIT_RADIUS_START, ORBIT_RADIUS_END, smoothstep(0.0, 1.0, t));
    const az = lerp(-0.45, 0.55, t);

    // Smooth dip in elevation from +8.5° down to +3.2° near t = 0.56, rising gently to +6.5°
    const dip = Math.sin(Math.pow(t, 0.92) * Math.PI);
    const baseElDeg = lerp(8.5, 6.5, t);
    const elDeg = baseElDeg - dip * 4.2;
    const elRad = THREE.MathUtils.degToRad(elDeg);

    const x = radius * Math.cos(elRad) * Math.sin(az);
    const y = radius * Math.sin(elRad);
    const z = radius * Math.cos(elRad) * Math.cos(az);
    camPositions.push(new THREE.Vector3(x, y, z));

    // Subtle intentional rule-of-thirds lead on the approaching Doppler limb
    const tx = lerp(-0.34, 0.20, smootherstep(0.0, 1.0, t));
    const ty = lerp(-0.06, 0.04, t);
    camTargets.push(new THREE.Vector3(tx, ty, 0.0));

    // Locked-horizon micro-roll (-0.045..+0.025 rad)
    const roll = lerp(-0.045, 0.025, smoothstep(0.0, 0.85, t));
    camRolls.push(roll);
  }

  function init(seed = SEED, qualityConfig = {}) {
    const rng = createRng(seed + 401);
    bhSteps = qualityConfig.bhSteps ?? 112;

    // 1. C2-Continuous Orbital Camera Rig
    cameraRig = new CatmullRomCameraRig(camPositions, camTargets, camRolls);

    // 2. Fullscreen Adaptive Geodesic Kerr Black Hole Quad (Hero + Lensed Starfield Background)
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    bhMat = createBlackHoleMaterial({ steps: bhSteps });
    bhMat.depthTest = false;
    bhMat.depthWrite = false;

    const bhQuad = new THREE.Mesh(quadGeo, bhMat);
    bhQuad.name = 'BlackHoleGeodesicQuad';
    bhQuad.frustumCulled = false;
    bhQuad.renderOrder = 0;
    scene.add(bhQuad);
    disposables.push(quadGeo, bhMat);

    // 3. 3D Foreground Parallax Layer: 112 High-Subdivision Cold Basalt / Iron Shards
    // Strictly framing the outer left/right & lower corners so the bright Einstein ring
    // arches and central black hole shadow stay 100% unobstructed!
    const shardCount = 112;
    const shardGeo = createDebrisShardGeometry(seed + 419, 3, [1.46, 0.62, 0.88]);
    disposables.push(shardGeo);

    debrisMat = new THREE.ShaderMaterial({
      vertexShader: DEBRIS_INSTANCED_VERT,
      fragmentShader: DEBRIS_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uApproachLimbPos: { value: new THREE.Vector3(5.5, 0.0, 0.0) },
        uRecedeLimbPos: { value: new THREE.Vector3(-5.5, 0.0, 0.0) },
        uDiskCenter: { value: new THREE.Vector3(0.0, 0.0, 0.0) },
        uRimBoost: { value: 1.0 },
      },
      depthTest: true,
      depthWrite: true,
    });
    disposables.push(debrisMat);

    const shardMesh = new THREE.InstancedMesh(shardGeo, debrisMat, shardCount);
    shardMesh.name = 'TidalDebrisShards';
    shardMesh.frustumCulled = false;
    shardMesh.renderOrder = 10;

    const albedos = new Float32Array(shardCount * 3);
    const roughnesses = new Float32Array(shardCount);
    const metallics = new Float32Array(shardCount);
    const spinData = new Float32Array(shardCount * 4);
    const orbitOmegas = new Float32Array(shardCount);

    const dummy = new THREE.Object3D();
    const ptOnOrbit = new THREE.Vector3();
    const toOrigin = new THREE.Vector3();
    const rightVec = new THREE.Vector3();
    const upVec = new THREE.Vector3();
    const worldUp = new THREE.Vector3(0, 1, 0);

    // Pre-sample orbital corridor with exact camera rig poses & FOVs to verify zero shards
    // ever cross the central black-hole shadow, bent arches, or horizontal accretion disk!
    const ACT4_DURATION = 18.0;
    const CAM_ORBIT_OMEGA = 1.0 / ACT4_DURATION; // +0.05556 rad/s matching az: -0.45 -> +0.55
    const orbitSamples = [];
    const sampleSteps = 48;
    const aspectScope = 3840.0 / 1608.0;
    for (let s = 0; s <= sampleSteps; s++) {
      const su = s / sampleSteps;
      const { position, target } = cameraRig.sample(su);
      const fwd = new THREE.Vector3().subVectors(target, position).normalize();
      const rt = new THREE.Vector3().crossVectors(fwd, worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(rt, fwd).normalize();
      const fovDeg = lerp(12.5, 11.2, smootherstep(0.0, 1.0, su));
      const tanHalfV = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
      const tanHalfH = tanHalfV * aspectScope;
      orbitSamples.push({ tSec: su * ACT4_DURATION, p: position.clone(), fwd, rt, up, tanHalfV, tanHalfH });
    }

    function violatesBlackHoleKeepOut(pos0, omega, shardRadius) {
      for (let s = 0; s < orbitSamples.length; s++) {
        const smp = orbitSamples[s];
        const ang = smp.tSec * omega;
        const co = Math.cos(ang);
        const so = Math.sin(ang);
        const px = pos0.x * co + pos0.z * so;
        const py = pos0.y;
        const pz = -pos0.x * so + pos0.z * co;

        const relX = px - smp.p.x;
        const relY = py - smp.p.y;
        const relZ = pz - smp.p.z;
        const zCam = relX * smp.fwd.x + relY * smp.fwd.y + relZ * smp.fwd.z;
        // Black hole quad does not write depth, so check ALL shards in front of camera (no upper zCam skip!)
        if (zCam <= 0.2) continue;
        const xCam = relX * smp.rt.x + relY * smp.rt.y + relZ * smp.rt.z;
        const yCam = relX * smp.up.x + relY * smp.up.y + relZ * smp.up.z;

        // Angular padding for the shard's 3D silhouette extent + gentle vertical bob
        const padH = (shardRadius * 1.45) / (zCam * smp.tanHalfH);
        const padV = (shardRadius * 1.45 + 0.04) / (zCam * smp.tanHalfV);
        const ndcX = xCam / (zCam * smp.tanHalfH);
        const ndcY = yCam / (zCam * smp.tanHalfV);

        // 1) Keep-out band along the horizontal accretion disk (abs(ndc.y) > 0.22 when abs(ndc.x) < 0.85)
        if (Math.abs(ndcX) < 0.85 + padH && Math.abs(ndcY) <= 0.22 + padV) {
          return true;
        }

        // 2) Expanded keep-out ellipse around central Schwarzschild shadow & bent upper/lower Einstein arches
        const rx = Math.max(0.0, Math.abs(xCam) - shardRadius * 1.35) / (zCam * 0.168);
        const ry = Math.max(0.0, Math.abs(yCam) - shardRadius * 1.35) / (zCam * 0.132);
        if (rx * rx + ry * ry < 1.48) {
          return true;
        }
      }
      return false;
    }

    for (let i = 0; i < shardCount; i++) {
      // Refined power-law shard scale chosen up front so keep-out accounts for exact shard silhouette
      const s = 0.024 + Math.pow(rng(), 3.1) * 0.135;
      const sx = s * (0.8 + rng() * 0.5);
      const sy = s * (0.65 + rng() * 0.45);
      const sz = s * (0.8 + rng() * 0.5);
      const shardRadius = Math.max(sx, sy, sz) * 1.45;

      let accepted = false;
      let chosenOmega = CAM_ORBIT_OMEGA;
      for (let attempt = 0; attempt < 96 && !accepted; attempt++) {
        // Anchor target visibility at a sample along the orbit, then back-rotate to t = 0
        const u = clamp(rng() * 0.94, 0.04, 0.94);
        const smpIdx = Math.min(orbitSamples.length - 1, Math.floor(u * sampleSteps));
        const smp = orbitSamples[smpIdx];
        ptOnOrbit.copy(smp.p);
        toOrigin.copy(smp.fwd);
        rightVec.copy(smp.rt);
        upVec.copy(smp.up);

        // Foreground parallax depth: 5.0..13.5 units in front of the orbital arc
        const depth = 5.0 + Math.pow(rng(), 0.85) * 8.5;

        // Place strictly in the outer dark-space corners (above/below horizontal disk & outside arches)
        const sideSign = rng() < 0.5 ? -1.0 : 1.0;
        const isLowerCorner = rng() < 0.62;
        const ndcXTarget = sideSign * (0.72 + rng() * 0.25);
        const ndcYTarget = (isLowerCorner ? -1.0 : 1.0) * (0.42 + rng() * 0.52);
        const offX = ndcXTarget * depth * smp.tanHalfH;
        const offY = ndcYTarget * depth * smp.tanHalfV;

        tmpPos
          .copy(ptOnOrbit)
          .addScaledVector(toOrigin, depth)
          .addScaledVector(rightVec, offX)
          .addScaledVector(upVec, offY);

        // Gentle differential Keplerian angular velocity (closer shards orbit slightly faster!)
        const depthNorm = (depth - 5.0) / 8.5;
        const omega = CAM_ORBIT_OMEGA + lerp(-0.005, 0.007, depthNorm) + (rng() - 0.5) * 0.004;

        // Back-rotate world position from smp.tSec to t = 0 so shader forward-rotation lands here at smp.tSec
        const backAng = -smp.tSec * omega;
        const cb = Math.cos(backAng);
        const sb = Math.sin(backAng);
        const x0 = tmpPos.x * cb + tmpPos.z * sb;
        const z0 = -tmpPos.x * sb + tmpPos.z * cb;
        tmpPos.set(x0, tmpPos.y, z0);

        if (!violatesBlackHoleKeepOut(tmpPos, omega, shardRadius)) {
          accepted = true;
          chosenOmega = omega;
        }
      }

      if (accepted) {
        dummy.position.copy(tmpPos);
        dummy.rotation.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2);
        dummy.scale.set(sx, sy, sz);
      } else {
        // Safely retire any unaccepted candidate far behind camera rather than risking a disk dot
        dummy.position.set(0.0, 220.0, 220.0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(0.0001);
        chosenOmega = 0.0;
      }
      dummy.updateMatrix();
      shardMesh.setMatrixAt(i, dummy.matrix);
      orbitOmegas[i] = chosenOmega;

      // Cold dark basalt & dark gunmetal iron variation
      const ironTone = rng();
      const lum = 0.032 + rng() * 0.058;
      albedos[i * 3 + 0] = lum * lerp(0.95, 1.08, ironTone);
      albedos[i * 3 + 1] = lum * lerp(0.98, 1.04, ironTone);
      albedos[i * 3 + 2] = lum * lerp(1.06, 0.98, ironTone);
      roughnesses[i] = 0.30 + rng() * 0.42;
      metallics[i] = rng() < 0.45 ? 0.52 + rng() * 0.35 : 0.14 + rng() * 0.24;

      const ax = rng() * 2 - 1;
      const ay = rng() * 2 - 1;
      const az = rng() * 2 - 1;
      const aLen = Math.hypot(ax, ay, az) || 1.0;
      spinData[i * 4 + 0] = ax / aLen;
      spinData[i * 4 + 1] = ay / aLen;
      spinData[i * 4 + 2] = az / aLen;
      spinData[i * 4 + 3] = (rng() < 0.5 ? -1.0 : 1.0) * (0.08 + rng() * 0.24);
    }

    shardMesh.instanceMatrix.needsUpdate = true;
    shardGeo.setAttribute('aAlbedo', new THREE.InstancedBufferAttribute(albedos, 3));
    shardGeo.setAttribute('aRoughness', new THREE.InstancedBufferAttribute(roughnesses, 1));
    shardGeo.setAttribute('aMetallic', new THREE.InstancedBufferAttribute(metallics, 1));
    shardGeo.setAttribute('aSpinData', new THREE.InstancedBufferAttribute(spinData, 4));
    shardGeo.setAttribute('aOrbitOmega', new THREE.InstancedBufferAttribute(orbitOmegas, 1));
    scene.add(shardMesh);

    // 4. Act IV → V Whip-Occluder Transition Hero Boulder (detail = 4 smooth sculpted crag)
    const whipGeo = createDebrisShardGeometry(seed + 487, 4, [1.44, 0.92, 1.12]);
    whipMat = new THREE.ShaderMaterial({
      vertexShader: DEBRIS_HERO_VERT,
      fragmentShader: DEBRIS_FRAG,
      uniforms: {
        uApproachLimbPos: { value: new THREE.Vector3(5.5, 0.0, 0.0) },
        uRecedeLimbPos: { value: new THREE.Vector3(-5.5, 0.0, 0.0) },
        uDiskCenter: { value: new THREE.Vector3(0.0, 0.0, 0.0) },
        uRimBoost: { value: 1.35 },
      },
      depthTest: true,
      depthWrite: true,
    });
    whipMesh = new THREE.Mesh(whipGeo, whipMat);
    whipMesh.name = 'Act4WhipOccluderBoulder';
    whipMesh.frustumCulled = false;
    whipMesh.renderOrder = 15;
    whipMesh.visible = false;
    scene.add(whipMesh);
    disposables.push(whipGeo, whipMat);
  }

  function update(localT, normalizedT, camera, directorState) {
    const u = clamp(normalizedT, 0.0, 1.0);
    const uRig = directorState?.allowExtrapolate ? normalizedT : u;

    // 85mm telephoto lens slowly tightening: vFov 12.5° → 11.2°
    const targetFov = lerp(12.5, 11.2, smootherstep(0.0, 1.0, u));
    camera.fov = targetFov;
    camera.near = 0.2;
    camera.far = 300.0;
    camera.updateProjectionMatrix();

    if (cameraRig) {
      cameraRig.applyToCamera(camera, uRig, targetFov);
    } else {
      camera.updateMatrixWorld(true);
    }

    // Transition 4 hook (61.0-64.5 s only): shared rightward camera pan carries the black hole
    // out of frame left. yawA is exactly 0 before 61.0 s, so no frame outside the window changes.
    if (directorState?.allowExtrapolate) {
      const { yawA } = getTransition4CameraYaw(directorState.globalTime ?? localT + 46.0);
      if (yawA > 1e-7) {
        camera.rotateY(-yawA);
        camera.updateMatrixWorld(true);
      }
    }

    // Extract exact orthonormal camera basis vectors from updated world matrix
    camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    camForward.setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize();

    const resX = directorState?.resolution?.x || 1920;
    const resY = directorState?.resolution?.y || 804;
    const aspect = resX / Math.max(resY, 1.0);

    // Update relativistic Kerr black hole shader uniforms
    if (bhMat && bhMat.uniforms) {
      const uni = bhMat.uniforms;
      if (uni.uResolution) uni.uResolution.value.set(resX, resY);
      if (uni.uTime) uni.uTime.value = localT;
      if (uni.uCamPos) uni.uCamPos.value.copy(camera.position);
      if (uni.uCamRight) uni.uCamRight.value.copy(camRight);
      if (uni.uCamUp) uni.uCamUp.value.copy(camUp);
      if (uni.uCamForward) uni.uCamForward.value.copy(camForward);
      if (uni.uFovRad) uni.uFovRad.value = THREE.MathUtils.degToRad(camera.fov);
      if (uni.uAspect) uni.uAspect.value = aspect;
      if (uni.uSteps) uni.uSteps.value = bhSteps;
      if (uni.uSpin) uni.uSpin.value = 0.92;
      if (uni.uDiskTilt) uni.uDiskTilt.value = 0.055;
      if (uni.uExposureScale) uni.uExposureScale.value = 1.0;
      if (uni.uDopplerBoost) uni.uDopplerBoost.value = 1.15;
    }

    // Align dual accretion-disk rim lights with blackhole.glsl.js prograde vOrb = (-p.z, 0, p.x):
    // +camRight is approaching (blue-white Doppler boosted), -camRight is receding (amber-gold)
    approachLimbPos.copy(camRight).multiplyScalar(5.5);
    recedeLimbPos.copy(camRight).multiplyScalar(-5.5);

    if (debrisMat) {
      debrisMat.uniforms.uTime.value = localT;
      debrisMat.uniforms.uApproachLimbPos.value.copy(approachLimbPos);
      debrisMat.uniforms.uRecedeLimbPos.value.copy(recedeLimbPos);
    }

    // Act IV → V backlit hero boulder sweeping across lens during u ∈ [0.88, 1.03]
    if (whipMesh && whipMat) {
      const suppressBlackout = Boolean(directorState?.suppressInterActFade);
      const whipStart = suppressBlackout ? 0.87 : 0.91;
      if (uRig >= whipStart) {
        const w = clamp((uRig - whipStart) / (suppressBlackout ? 0.16 : 0.09), 0.0, 1.0);
        const ease = smootherstep(0.0, 1.0, w);
        whipMesh.visible = true;

        // In unbroken single-take mode, keep boulder slightly off-center in brisk lower-periphery
        // parallax so streaming backlit debris passes the lens without ever blacking out 100% of frame!
        const dist = suppressBlackout ? lerp(7.4, 4.4, ease) : lerp(4.8, 1.85, ease);
        const sweepX = suppressBlackout ? lerp(2.75, -2.55, ease) : lerp(2.15, -0.18, ease);
        const sweepY = suppressBlackout ? lerp(-0.52, -0.34, ease) : lerp(-0.20, 0.02, ease);
        whipMesh.position
          .copy(camera.position)
          .addScaledVector(camForward, dist)
          .addScaledVector(camRight, sweepX)
          .addScaledVector(camUp, sweepY);

        const whipScale = suppressBlackout ? lerp(0.42, 0.58, ease) : lerp(0.95, 1.50, ease);
        whipMesh.scale.setScalar(whipScale);
        whipMesh.rotation.set(0.4 + w * 0.65, -0.7 + w * 1.15, 0.25 - w * 0.45);

        whipMat.uniforms.uApproachLimbPos.value.copy(approachLimbPos);
        whipMat.uniforms.uRecedeLimbPos.value.copy(recedeLimbPos);
      } else {
        whipMesh.visible = false;
      }
    }

    // Dynamic -1.2 EV exposure pull as the intensely bright blue-white approaching
    // Doppler limb sweeps prominently across frame
    const limbPhase = clamp((u - 0.15) / 0.72, 0.0, 1.0);
    const limbWave = Math.sin(limbPhase * Math.PI);
    const dynamicExposure = -1.2 * Math.pow(Math.max(limbWave, 0.0), 1.3);

    directorState.exposureOffset = dynamicExposure;
    directorState.bloomStrength = 0.58;
    directorState.streakStrength = 0.46 * (0.65 + 0.35 * limbWave);
    directorState.dofStrength = 0.14;
    if (directorState.suppressInterActFade) {
      directorState.flareWhite = 0.0;
      directorState.fadeBlack = 0.0;
    } else {
      directorState.flareWhite = (1.0 - smootherstep(0.0, 0.08, u)) * 0.85;
      directorState.fadeBlack = smootherstep(0.94, 0.995, u);
    }
  }

  function dispose() {
    for (let i = 0; i < disposables.length; i++) {
      if (disposables[i] && typeof disposables[i].dispose === 'function') {
        disposables[i].dispose();
      }
    }
    disposables.length = 0;
  }

  return {
    id: 'act4',
    scene,
    init,
    update,
    dispose,
  };
}

export default createAct4;
