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
import { createDeepStarfield } from '../shaders/starfield.glsl.js';
import { applySharedStarfieldSync } from '../transitions.js';
import {
  PLANET_SURFACE_VERT,
  PLANET_SURFACE_FRAG,
  PLANET_CLOUDS_VERT,
  PLANET_CLOUDS_FRAG,
  ATMOSPHERE_VERT,
  ATMOSPHERE_FRAG,
  AURORA_VERT,
  AURORA_FRAG,
} from '../shaders/atmosphere.glsl.js';

// ---------------------------------------------------------------------------
// Act VI — The Pale Blue Threshold (01:17–01:30, 50mm → 35mm, vFov 17.5° → 25.0°)
// Origin-rebased radius: 1–480 units. True-black space.
// Multi-shell terrestrial planet (R = 26.0) emerging from total eclipse:
//   Shell 1: Displaced continental relief, GGX ocean sun-glint, real cloud
//            shadows, and warm golden night-side city light webs.
//   Shell 2: Swirling volumetric cloud deck (R = 26.22).
//   Shell 3: Physical Rayleigh+Mie atmospheric limb cobalt-to-amber + diamond
//            ring forward scattering (R = 27.75).
//   Shell 4: Undulating 3D emerald/violet polar aurora curtain ribbons
//            (both North & South ovals uncropped inside dark night crescent).
// Blazing solar diamond-ring ignition tangent to the exact upper-right limb
// during t = 77.2–81.5s, foreground cratered crescent Moon cleanly framed in
// the lower-left rule-of-thirds with zero edge clipping, reverent C2 pullback
// holding on the fragile pale blue crescent with generous top/bottom cosmic
// breathing room, and slow 3.0-second fade to pure black (t = 87 → 90s).
// ---------------------------------------------------------------------------

const PLANET_RADIUS = 26.0;
const CLOUD_RADIUS = 26.34;
const ATMO_RADIUS = 27.75;
const AURORA_BASE_RADIUS = 26.04;
const AURORA_TOP_RADIUS = 26.52;

const MOON_BASE_POS = new THREE.Vector3(-19.5, -2.4, 146.0);
const MOON_RADIUS = 3.1;

/**
 * Constructs a continuous, gently waving 3D polar aurora ribbon sheet
 * (160 radial × 24 vertical segments) with smooth multi-harmonic sinusoidal
 * curtain folds hugging the planet's upper atmosphere directly from
 * R = 26.04 to R = 26.52 (zero gap between atmosphere and aurora base),
 * aligned with AURORA_FRAG's 11-degree geomagnetic dipole tilt.
 */
function createAuroraCurtainGeometry(hemisphere = 1, magLatDeg = 71.2, radialSegments = 160, heightSegments = 24, phaseOffset = 0.0) {
  const geo = new THREE.BufferGeometry();
  const vertCount = (radialSegments + 1) * (heightSegments + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  // Inverse of AURORA_FRAG's +0.19 rad geomagnetic dipole tilt
  const tilt = -0.19;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);

  const baseLatRad = THREE.MathUtils.degToRad(magLatDeg);
  let ptr = 0;
  let uvPtr = 0;

  for (let iy = 0; iy <= heightSegments; iy++) {
    const v = iy / heightSegments;
    // Slight upward magnetic field-line flare as the curtain rises from 26.18 to 27.15
    const vCurve = Math.pow(v, 0.92);
    const radius = lerp(AURORA_BASE_RADIUS, AURORA_TOP_RADIUS, vCurve);
    // Gentle poleward magnetic dipole convergence with altitude
    const altLatShift = THREE.MathUtils.degToRad(v * 0.55);

    for (let ix = 0; ix <= radialSegments; ix++) {
      const u = ix / radialSegments;
      const lon = u * Math.PI * 2.0;

      // Smooth multi-harmonic sinusoidal curtain folds (continuous flowing sheet, zero pixel-tick jaggedness)
      const foldWaveDeg = 2.4 * Math.sin(lon * 2.0 + hemisphere * 0.7 + phaseOffset)
        + 1.35 * Math.cos(lon * 3.0 - hemisphere * 0.9 + phaseOffset * 1.4)
        + 0.75 * Math.sin(lon * 5.0 + phaseOffset * 2.1 + v * 0.45)
        + 0.35 * Math.cos(lon * 8.0 - v * 0.35);
      const latRad = baseLatRad + altLatShift + THREE.MathUtils.degToRad(foldWaveDeg);

      // Subtle radial drape undulation along the flowing curtain (stays tightly above R = 26.0)
      const drapeR = radius + 0.026 * Math.sin(lon * 4.0 + phaseOffset) * Math.sin(v * Math.PI);

      const cosLat = Math.cos(latRad);
      const sinLat = Math.sin(latRad) * hemisphere;

      const mx = cosLat * Math.cos(lon);
      const my = sinLat;
      const mz = cosLat * Math.sin(lon);

      const ox = mx * cosT - my * sinT;
      const oy = mx * sinT + my * cosT;
      const oz = mz;

      positions[ptr] = ox * drapeR;
      positions[ptr + 1] = oy * drapeR;
      positions[ptr + 2] = oz * drapeR;

      uvs[uvPtr] = u;
      uvs[uvPtr + 1] = v;

      ptr += 3;
      uvPtr += 2;
    }
  }

  const stride = radialSegments + 1;
  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < radialSegments; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  // Smooth continuous surface normals along the undulating curtain folds
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------
// Custom Shaders for Blazing Solar Diamond-Ring Core + Corona,
// Foreground Cratered Crescent Moon, and Ultra-Sparse Orbital Ice Motes
// ---------------------------------------------------------------------------

const DIAMOND_CORE_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DIAMOND_CORE_FRAG = /* glsl */ `
uniform float uIntensity;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float mu = max(dot(N, V), 0.0);
  vec3 col = mix(vec3(1.0, 0.76, 0.42), vec3(1.0, 0.98, 0.95), pow(mu, 0.65));
  gl_FragColor = vec4(col * 11.5 * uIntensity, 1.0);
}
`;

const DIAMOND_CORONA_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DIAMOND_CORONA_FRAG = /* glsl */ `
uniform vec3 uSunCenter;
uniform float uCoreRadius;
uniform float uCoronaRadius;
uniform float uTime;
uniform float uIntensity;

varying vec3 vWorldPos;

${GLSL_MATH}
${GLSL_NOISE}

void main() {
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorldPos - ro);
  vec3 oc = uSunCenter - ro;
  float proj = dot(oc, rd);
  if (proj <= 0.0) discard;

  vec3 closest = ro + rd * proj - uSunCenter;
  float d = length(closest);
  if (d >= uCoronaRadius) discard;

  float rNorm = clamp((d - uCoreRadius * 0.40) / max(uCoronaRadius - uCoreRadius * 0.40, 0.01), 0.0, 1.0);
  vec3 dirPerp = normalize(closest + vec3(1e-5));
  float rays = 0.66 + 0.62 * pow(clamp(fbm3(dirPerp * 3.8 + vec3(uTime * 0.025)) * 0.5 + 0.5, 0.0, 1.0), 1.6);

  // Pinpoint jewel-like blazing HDR diamond-ring core with razor-steep radial exponential falloff
  // (feeds crisp razor-thin anamorphic streak without puffy white ball washout!)
  float edgeFade = smoothstep(1.0, 0.25, rNorm) * smoothstep(1.0, 0.62, rNorm);
  float diamond = exp(-pow(d / max(uCoreRadius, 0.1), 1.55)) * 9.8;
  float innerHalo = exp(-rNorm * 11.5) * 1.55 * edgeFade;
  float outerCorona = exp(-rNorm * 9.0) * 0.42 * rays * edgeFade;

  vec3 tint = mix(vec3(1.0, 0.78, 0.48), vec3(1.0, 0.98, 0.94), exp(-rNorm * 5.8));
  vec3 col = tint * (diamond + innerHalo + outerCorona) * uIntensity;

  gl_FragColor = vec4(col, 1.0);
}
`;

const MOON_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjDir;

void main() {
  vObjDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MOON_FRAG = /* glsl */ `
uniform vec3 uSunDir;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjDir;

${GLSL_MATH}
${GLSL_NOISE}

void main() {
  vec3 p = normalize(vObjDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Soft authentic Apollo lunar maria & fine highland crater variation
  float maria = smoothstep(-0.46, 0.56, fbm3(p * 1.85 + vec3(3.1, -1.4, 2.2)));
  vec2 craters = worley3(p * 13.5);
  float craterRim = smoothstep(0.16, 0.30, craters.x) * (1.0 - smoothstep(0.30, 0.46, craters.x));
  float fineCraters = worley3(p * 30.0).x;

  vec3 highland = vec3(0.24, 0.236, 0.230);
  vec3 mareCol  = vec3(0.135, 0.137, 0.142);
  vec3 albedo = mix(mareCol, highland, maria);
  albedo *= 0.88 + 0.20 * craterRim + 0.10 * fineCraters;

  // Crisp Lommel-Seeliger lunar regolith phase response (bright backlit crescent)
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float regolith = NdotL / max(NdotL + NdotV * 0.62, 0.05);

  vec3 direct = albedo * vec3(1.0, 0.96, 0.90) * regolith * 1.65;
  // Subtle pale blue earthshine on the night-facing hemisphere
  float earthshine = smoothstep(0.15, -0.25, dot(N, L)) * 0.032;
  vec3 nightTint = albedo * vec3(0.24, 0.50, 0.96) * earthshine;

  gl_FragColor = vec4(direct + nightTint, 1.0);
}
`;

const ORBIT_MOTE_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;

uniform float uTime;
uniform float uPixelRatio;

varying float vAlpha;
varying vec3 vWorldPos;

void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.18 + aPhase) * 0.45;
  p.y += cos(uTime * 0.15 + aPhase * 1.4) * 0.30;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;

  vec4 mv = viewMatrix * wp;
  float dist = max(-mv.z, 2.0);
  gl_PointSize = clamp((aSize * uPixelRatio * 34.0) / dist, 1.0, 3.6);
  vAlpha = smoothstep(4.0, 18.0, dist) * smoothstep(240.0, 65.0, dist);
  gl_Position = projectionMatrix * mv;
}
`;

const ORBIT_MOTE_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform float uPlanetRadius;

varying float vAlpha;
varying vec3 vWorldPos;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;
  float soft = exp(-r2 * 20.0);

  vec3 L = normalize(uSunDir);
  float b = dot(vWorldPos, L);
  float lit = 1.0;
  if (b < 0.0) {
    float perp = length(vWorldPos - b * L);
    lit = smoothstep(uPlanetRadius * 0.96, uPlanetRadius * 1.08, perp);
  }

  vec3 V = normalize(cameraPosition - vWorldPos);
  float forward = pow(max(dot(-V, L), 0.0), 2.5);
  vec3 col = mix(vec3(0.55, 0.76, 1.0), vec3(1.0, 0.95, 0.88), forward) * (0.28 + 1.1 * forward) * lit;

  gl_FragColor = vec4(col, soft * vAlpha * 0.48);
}
`;

// ---------------------------------------------------------------------------
// Act VI Factory
// ---------------------------------------------------------------------------

export function createAct6() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const disposables = [];
  let starfield = null;
  let cameraRig = null;

  let planetGroup = null;
  let surfaceMat = null;
  let cloudMat = null;
  let atmoMat = null;
  let auroraMat = null;
  let sunCoreMat = null;
  let sunCoreMesh = null;
  let coronaMat = null;
  let coronaMesh = null;
  let moonMat = null;
  let moonMesh = null;
  let moteMat = null;

  // Reusable math temporaries
  const sunDir = new THREE.Vector3();
  const sunCenter = new THREE.Vector3();
  const toPlanetDir = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const limbTangent = new THREE.Vector3();

  // Reverent C2 orbital pullback & reveal:
  // - Opens at d ~212 (50mm, vFov 17.5°): full dark eclipsed planet sits cleanly
  //   in the right-of-center rule-of-thirds (~70-78% frame height, zero bezel clipping)
  //   with the blazing solar diamond-ring igniting on its upper-right limb!
  // - Pulls back smoothly to d ~236..260 (35mm, vFov 25.0°): by t=85.5s the ENTIRE
  //   pale blue crescent + both polar aurora ovals sit at ~54% frame height with
  //   >22% pure dark starry breathing room top & bottom, framed by the uncropped
  //   cratered crescent Moon in the lower-left third!
  const camPositions = [
    new THREE.Vector3(-14.0, 2.2, 212.0),
    new THREE.Vector3(-7.0, 3.4, 218.0),
    new THREE.Vector3(2.0, 5.2, 224.0),
    new THREE.Vector3(16.0, 8.2, 229.0),
    new THREE.Vector3(34.0, 11.8, 233.0),
    new THREE.Vector3(52.0, 15.6, 241.0),
    new THREE.Vector3(66.0, 18.8, 252.0),
  ];

  const camTargets = [
    new THREE.Vector3(-9.5, 0.4, 0.0),
    new THREE.Vector3(-10.5, 0.4, 0.0),
    new THREE.Vector3(-9.0, 0.3, 0.0),
    new THREE.Vector3(-6.5, 0.1, 0.0),
    new THREE.Vector3(-4.5, 0.0, 0.0),
    new THREE.Vector3(-2.0, 0.0, 0.0),
    new THREE.Vector3(0.0, 0.0, 0.0),
  ];

  const camRolls = [-0.03, -0.025, -0.015, 0.0, 0.01, 0.015, 0.015];

  function init(seed = SEED, qualityConfig = {}) {
    const rng = createRng(seed + 601);
    const starCount = qualityConfig.starCount ?? 85000;
    const pixelRatio = qualityConfig.pixelRatio ?? 1.0;

    // 1. C2-Continuous Orbital Pullback Camera Rig
    cameraRig = new CatmullRomCameraRig(camPositions, camTargets, camRolls);

    // 2. Deep Background Starfield (radius 480 surrounds pullback cleanly inside 500u limit)
    starfield = createDeepStarfield(seed + 606, {
      count: starCount,
      radius: 480,
      brightness: 0.45,
      minTemp: 3000,
      maxTemp: 26000,
    });
    if (starfield.userData.uniforms && starfield.userData.uniforms.uPixelRatio) {
      starfield.userData.uniforms.uPixelRatio.value = pixelRatio;
    }
    scene.add(starfield);

    sunDir.set(0.18, 0.08, -0.98).normalize();

    // 3. Multi-Shell Terrestrial Planet Group centered at (0, 0, 0)
    planetGroup = new THREE.Group();
    planetGroup.name = 'PaleBlueEarthGroup';
    // Tilted gently forward (x=0.26) so BOTH North & South shimmering emerald-to-violet
    // polar aurora ribbons gracefully hug the dark crescent polar limbs!
    planetGroup.rotation.set(0.26, 1.48, -0.22);
    scene.add(planetGroup);

    // Shell 1 — Terrestrial Surface (displaced relief, ocean GGX glint, real elevated cloud drop shadows, city lights)
    const surfaceGeo = new THREE.SphereGeometry(PLANET_RADIUS, 128, 96);
    surfaceMat = new THREE.ShaderMaterial({
      vertexShader: PLANET_SURFACE_VERT,
      fragmentShader: PLANET_SURFACE_FRAG,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
        uTime: { value: 0.0 },
        uCloudCover: { value: 0.52 },
        uCloudShadowStrength: { value: 0.58 },
        uCityLightsStrength: { value: 2.0 },
        uCloudAltitude: { value: 0.028 },
      },
      depthTest: true,
      depthWrite: true,
    });
    const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
    surfaceMesh.name = 'PlanetSurfaceShell';
    surfaceMesh.renderOrder = 1;
    planetGroup.add(surfaceMesh);
    disposables.push(surfaceGeo, surfaceMat);

    // Shell 2 — Elevated Volumetric Cloud Deck (R = 26.34, casting matched offset shadows onto Shell 1)
    const cloudGeo = new THREE.SphereGeometry(CLOUD_RADIUS, 128, 96);
    cloudMat = new THREE.ShaderMaterial({
      vertexShader: PLANET_CLOUDS_VERT,
      fragmentShader: PLANET_CLOUDS_FRAG,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
        uTime: { value: 0.0 },
        uCloudCover: { value: 0.52 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    cloudMesh.name = 'PlanetCloudShell';
    cloudMesh.renderOrder = 2;
    planetGroup.add(cloudMesh);
    disposables.push(cloudGeo, cloudMat);

    // Shell 3 — Physical Rayleigh + Mie Atmospheric Limb (BackSide additive scattering)
    const atmoGeo = new THREE.SphereGeometry(ATMO_RADIUS, 128, 96);
    atmoMat = new THREE.ShaderMaterial({
      vertexShader: ATMOSPHERE_VERT,
      fragmentShader: ATMOSPHERE_FRAG,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
        uPlanetCenter: { value: new THREE.Vector3(0.0, 0.0, 0.0) },
        uPlanetRadius: { value: PLANET_RADIUS },
        uAtmoRadius: { value: ATMO_RADIUS },
        uIntensity: { value: 1.42 },
        uMieG: { value: 0.85 },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    atmoMesh.name = 'PlanetAtmosphereShell';
    atmoMesh.renderOrder = 4;
    scene.add(atmoMesh);
    disposables.push(atmoGeo, atmoMat);

    // Shell 4 — Smooth Continuous Undulating Polar Aurora Curtain Ribbons (160×24, R=26.04..26.52)
    auroraMat = new THREE.ShaderMaterial({
      vertexShader: AURORA_VERT,
      fragmentShader: AURORA_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uSunDir: { value: sunDir.clone() },
        uIntensity: { value: 1.15 },
      },
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    disposables.push(auroraMat);

    const auroraConfigs = [
      { hemi: 1, lat: 70.5, phase: 0.0 },
      { hemi: 1, lat: 72.4, phase: 1.7 },
      { hemi: -1, lat: 70.6, phase: 0.6 },
      { hemi: -1, lat: 72.5, phase: 2.3 },
    ];
    for (let i = 0; i < auroraConfigs.length; i++) {
      const cfg = auroraConfigs[i];
      const aGeo = createAuroraCurtainGeometry(cfg.hemi, cfg.lat, 160, 24, cfg.phase);
      const aMesh = new THREE.Mesh(aGeo, auroraMat);
      aMesh.name = `PolarAuroraCurtain_${cfg.hemi > 0 ? 'N' : 'S'}_${i}`;
      aMesh.renderOrder = 5;
      planetGroup.add(aMesh);
      disposables.push(aGeo);
    }

    // 4. Pinpoint Jewel Solar Diamond-Ring Core + Tight Exponential Corona Shell
    // Positioned at distance 340 along exact limb-tangent sunDir so the solid planet
    // eclipses its inner edge while the outer pinpoint jewel ignites a razor-thin
    // Panavision anamorphic streak & delicate amber-to-cobalt limb refraction (t=77.2–82.0s)!
    const sunCoreGeo = new THREE.SphereGeometry(2.4, 32, 24);
    sunCoreMat = new THREE.ShaderMaterial({
      vertexShader: DIAMOND_CORE_VERT,
      fragmentShader: DIAMOND_CORE_FRAG,
      uniforms: {
        uIntensity: { value: 1.0 },
      },
      depthTest: true,
      depthWrite: true,
    });
    sunCoreMesh = new THREE.Mesh(sunCoreGeo, sunCoreMat);
    sunCoreMesh.name = 'SolarDiamondCore';
    sunCoreMesh.renderOrder = 0;
    scene.add(sunCoreMesh);
    disposables.push(sunCoreGeo, sunCoreMat);

    const coronaRadius = 28.0;
    const coronaGeo = new THREE.SphereGeometry(coronaRadius, 48, 32);
    sunCenter.copy(sunDir).multiplyScalar(340.0);
    coronaMat = new THREE.ShaderMaterial({
      vertexShader: DIAMOND_CORONA_VERT,
      fragmentShader: DIAMOND_CORONA_FRAG,
      uniforms: {
        uSunCenter: { value: sunCenter.clone() },
        uCoreRadius: { value: 2.6 },
        uCoronaRadius: { value: coronaRadius },
        uTime: { value: 0.0 },
        uIntensity: { value: 1.0 },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    coronaMesh = new THREE.Mesh(coronaGeo, coronaMat);
    coronaMesh.name = 'SolarDiamondCorona';
    coronaMesh.position.copy(sunCenter);
    coronaMesh.renderOrder = 3;
    scene.add(coronaMesh);
    disposables.push(coronaGeo, coronaMat);

    // 5. Foreground Parallax: Distant Cratered Crescent Moon Silhouette
    // Framed cleanly in the lower-left rule-of-thirds with zero bottom-edge clipping!
    const moonGeo = new THREE.SphereGeometry(MOON_RADIUS, 48, 32);
    moonMat = new THREE.ShaderMaterial({
      vertexShader: MOON_VERT,
      fragmentShader: MOON_FRAG,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
      },
      depthTest: true,
      depthWrite: true,
    });
    moonMesh = new THREE.Mesh(moonGeo, moonMat);
    moonMesh.name = 'ForegroundCrescentMoon';
    moonMesh.position.copy(MOON_BASE_POS);
    moonMesh.rotation.set(0.3, 1.1, -0.2);
    moonMesh.renderOrder = 6;
    scene.add(moonMesh);
    disposables.push(moonGeo, moonMat);

    // 6. Foreground Parallax: Ultra-Sparse Sunlit Orbital Ice Motes
    const moteCount = 260;
    const motePos = new Float32Array(moteCount * 3);
    const moteSize = new Float32Array(moteCount);
    const motePhase = new Float32Array(moteCount);
    const pathCurve = new THREE.CatmullRomCurve3(camPositions, false, 'centripetal', 0.5);
    const pt = new THREE.Vector3();

    for (let i = 0; i < moteCount; i++) {
      const u = rng() * 0.78;
      pathCurve.getPoint(u, pt);
      motePos[i * 3 + 0] = pt.x + (rng() - 0.5) * 95.0;
      motePos[i * 3 + 1] = pt.y + (rng() - 0.5) * 44.0;
      motePos[i * 3 + 2] = pt.z - 22.0 - rng() * 90.0;

      const rLen = Math.hypot(motePos[i * 3], motePos[i * 3 + 1], motePos[i * 3 + 2]);
      if (rLen < ATMO_RADIUS + 8.0) {
        const push = (ATMO_RADIUS + 14.0) / Math.max(rLen, 1.0);
        motePos[i * 3 + 0] *= push;
        motePos[i * 3 + 1] *= push;
        motePos[i * 3 + 2] *= push;
      }

      moteSize[i] = 0.45 + Math.pow(rng(), 2.4) * 1.45;
      motePhase[i] = rng() * Math.PI * 2.0;
    }

    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute('aSize', new THREE.BufferAttribute(moteSize, 1));
    moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhase, 1));

    moteMat = new THREE.ShaderMaterial({
      vertexShader: ORBIT_MOTE_VERT,
      fragmentShader: ORBIT_MOTE_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uPixelRatio: { value: pixelRatio },
        uSunDir: { value: sunDir.clone() },
        uPlanetRadius: { value: PLANET_RADIUS },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    const motePoints = new THREE.Points(moteGeo, moteMat);
    motePoints.name = 'OrbitalIceMotes';
    motePoints.frustumCulled = false;
    motePoints.renderOrder = 7;
    scene.add(motePoints);
    disposables.push(moteGeo, moteMat);
  }

  function update(localT, normalizedT, camera, directorState) {
    const u = clamp(normalizedT, 0.0, 1.0);
    const uRig = directorState?.allowExtrapolate ? normalizedT : u;

    // Reverent 50mm → 35mm widening pullback: vFov 17.5° → 25.0°
    const targetFov = lerp(17.5, 25.0, smootherstep(0.0, 1.0, u));
    camera.fov = targetFov;
    camera.near = 0.5;
    camera.far = 960.0;
    camera.updateProjectionMatrix();

    if (cameraRig) {
      cameraRig.applyToCamera(camera, uRig, targetFov);
    } else {
      camera.updateMatrixWorld(true);
    }

    // Exact tangent geometry for the iconic solar diamond-ring ignition!
    // During t = 77.0–81.5s (u = 0.0..0.346), sunDir hugs the EXACT visible
    // upper-right limb tangent of the planet (alphaPlanet + tiny emergence offset),
    // then gracefully opens out into a ~28% sunlit pale-blue crescent by t = 85.5s!
    camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    const camDist = camera.position.length();
    toPlanetDir.copy(camera.position).negate().normalize();

    const alphaPlanet = Math.asin(clamp(PLANET_RADIUS / Math.max(camDist, PLANET_RADIUS + 1.0), 0.0, 0.99));

    // Upper-right limb tangent vector (~28° above equator, strictly perpendicular to toPlanetDir)
    limbTangent
      .copy(camRight).multiplyScalar(0.88)
      .addScaledVector(camUp, 0.47)
      .addScaledVector(toPlanetDir, -0.0);
    limbTangent.addScaledVector(toPlanetDir, -limbTangent.dot(toPlanetDir)).normalize();

    // Two-stage solar emergence:
    // - Stage 1 (u ∈ [0.0, 0.34]): ray from camera kisses the EXACT visible upper-right
    //   geometric limb tangent (alphaPlanet + 0.006..0.015 rad), so the blazing solar
    //   diamond-ring jewel sits half-eclipsed right on the planetary horizon at t=77.2–81.5s!
    // - Stage 2 (u ∈ [0.30, 1.0]): smoothly opens to ~64° crescent illumination by t=85.5s.
    const diamondAngle = alphaPlanet + lerp(0.005, 0.013, smootherstep(0.0, 0.34, u));
    const crescentPhase = smootherstep(0.30, 0.72, u);
    const camSunRayAngle = lerp(diamondAngle, 1.12, crescentPhase);

    // Camera-relative ray toward the blazing sun disk, then derive exact world sunCenter & sunDir
    const rayToSun = sunDir
      .copy(toPlanetDir).multiplyScalar(Math.cos(camSunRayAngle))
      .addScaledVector(limbTangent, Math.sin(camSunRayAngle))
      .normalize();

    sunCenter.copy(camera.position).addScaledVector(rayToSun, camDist + 320.0);
    // For planet surface/atmosphere/aurora lighting, sunDir points from planet origin toward sun
    sunDir.copy(sunCenter).normalize();

    // Gentle diurnal rotation of the terrestrial planet (surface, clouds, and aurora together)
    if (planetGroup) {
      planetGroup.rotation.y = 1.48 + localT * 0.011;
    }

    // Gentle orbital parallax drift of the foreground cratered crescent Moon
    // Stays cleanly off-left during opening eclipse, gliding into lower-left rule-of-thirds at t=85.5s
    if (moonMesh) {
      moonMesh.position.set(
        MOON_BASE_POS.x + lerp(-16.0, 8.5, smootherstep(0.0, 0.85, u)),
        MOON_BASE_POS.y + lerp(-1.2, 0.6, u),
        MOON_BASE_POS.z
      );
      moonMesh.rotation.y = 1.1 + localT * 0.015;
    }

    // Blazing diamond-ring ignition peaks across t = 77.2–81.5s (u ∈ [0.015, 0.35])
    const diamondIgnition = smoothstep(0.0, 0.035, u) * (1.0 - smootherstep(0.32, 0.56, u));
    const coronaIntensity = 0.25 + 1.25 * diamondIgnition;

    if (sunCoreMesh && sunCoreMat) {
      sunCoreMesh.position.copy(sunCenter);
      sunCoreMat.uniforms.uIntensity.value = coronaIntensity;
      // Hide opaque core once far off-frame in late crescent phase
      sunCoreMesh.visible = u < 0.58;
    }
    if (coronaMesh && coronaMat) {
      coronaMesh.position.copy(sunCenter);
      coronaMat.uniforms.uSunCenter.value.copy(sunCenter);
      coronaMat.uniforms.uTime.value = localT;
      coronaMat.uniforms.uIntensity.value = coronaIntensity;
      coronaMesh.visible = u < 0.62;
    }

    if (surfaceMat) {
      surfaceMat.uniforms.uSunDir.value.copy(sunDir);
      surfaceMat.uniforms.uTime.value = localT;
    }
    if (cloudMat) {
      cloudMat.uniforms.uSunDir.value.copy(sunDir);
      cloudMat.uniforms.uTime.value = localT;
    }
    if (atmoMat) {
      atmoMat.uniforms.uSunDir.value.copy(sunDir);
      // Delicate refracted cobalt-blue Rayleigh limb adjacent to the jewel diamond ring,
      // transitioning cleanly into warm burnt copper-amber around the eclipsed silhouette (t=80.5s)!
      atmoMat.uniforms.uIntensity.value = lerp(2.25, 1.42, crescentPhase);
      atmoMat.uniforms.uMieG.value = lerp(0.73, 0.80, crescentPhase);
    }
    if (auroraMat) {
      auroraMat.uniforms.uSunDir.value.copy(sunDir);
      auroraMat.uniforms.uTime.value = localT;
    }
    if (moonMat) {
      moonMat.uniforms.uSunDir.value.copy(sunDir);
    }
    if (moteMat) {
      moteMat.uniforms.uSunDir.value.copy(sunDir);
      moteMat.uniforms.uTime.value = localT;
    }
    if (starfield && starfield.userData.uniforms) {
      starfield.userData.uniforms.uTime.value = localT;
      applySharedStarfieldSync(starfield, directorState);
      // Physically authentic astronomical exposure: stars dim strictly to 0.14 during peak
      // solar eclipse glare (t=77.2–82.0s, frame_10) and 0.22 during bright sunlit Earth
      // crescent (t=82.0–86.5s, frame_11), lifting smoothly to 0.42 in final dark pullback (t=86.5–90.0s)!
      // During 74.5-77.0s pre-roll (normalizedT < 0), gently keep faint background stars visible (0.26 -> 0.14).
      const crescentStarPhase = smootherstep(0.35, 0.48, u);
      const quietPullbackLift = smootherstep(0.73, 0.95, u);
      const eclipseToCrescent = lerp(0.14, 0.22, crescentStarPhase);
      const preRollLift = normalizedT < 0.0 ? clamp(-normalizedT / 0.20, 0.0, 1.0) * 0.14 : 0.0;
      starfield.userData.uniforms.uBrightness.value = lerp(eclipseToCrescent, 0.42, quietPullbackLift) + preRollLift;
    }

    // Seamless emergence from Act V orbital limb sweep + closing fade strictly at t = 87.5 → 90.0s
    // Act VI spans 77..90s (13s duration), so t = 87.5s corresponds to u = 10.5/13 ≈ 0.8077.
    const enterBlack = directorState?.suppressInterActFade ? 0.0 : 1.0 - smootherstep(0.0, 0.045, u);
    const finaleFadeBlack = smootherstep(10.5 / 13.0, 1.0, u);

    directorState.exposureOffset = lerp(0.06, -0.02, u) - diamondIgnition * 0.14;
    directorState.bloomStrength = 0.50;
    directorState.streakStrength = 0.12 + 0.34 * diamondIgnition;
    directorState.dofStrength = 0.0;
    directorState.flareWhite = 0.0;
    directorState.fadeBlack = Math.max(enterBlack, finaleFadeBlack);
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
    id: 'act6',
    scene,
    init,
    update,
    dispose,
  };
}

export default createAct6;
