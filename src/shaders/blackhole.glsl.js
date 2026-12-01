import * as THREE from 'three';
import { GLSL_MATH, GLSL_BLACKBODY, GLSL_NOISE } from './common.glsl.js';

export const BLACK_HOLE_VERT = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const BLACK_HOLE_FRAG = /* glsl */ `
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uFovRad;
uniform float uAspect;
uniform int uSteps;
uniform float uSpin;
uniform float uDiskTilt;
uniform float uExposureScale;
uniform float uDopplerBoost;

varying vec2 vUv;

${GLSL_MATH}
${GLSL_BLACKBODY}
${GLSL_NOISE}

const float RS = 1.0;
const float R_DISK_IN = 2.08;
const float R_DISK_OUT = 13.8;
const float R_BOUND = 20.5;
const float ESCAPE_R = 21.5;
const int MAX_STEPS = 140;

// Rotate vector around X axis by angle (tilts the black hole spin axis cleanly)
vec3 rotX(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}

// Fast, smooth 3-octave billowy isotropic 3D cloud fBM (zero sub-pixel aliasing, <= 2.4s/f SwiftShader)
float cloudFbm3(vec3 p) {
  float sum = 0.58 * snoise3(p);
  p = _FBM_ROT * (p * 1.92 + vec3(13.7, 29.3, 7.1));
  sum += 0.28 * snoise3(p);
  p = _FBM_ROT * (p * 1.96 + vec3(-9.4, 17.8, 21.3));
  sum += 0.14 * snoise3(p);
  return sum;
}

// Deferred analytical thin-sheet accretion disk shading evaluated AFTER the geodesic loop.
// Combines 55% broad billowy isotropic 3D cloud turbulence with 45% dual-phase cross-fading
// flow-map spiral plasma wisps (strictly bounded differential shear -> ZERO vinyl-record rings)
// + dramatic relativistic Doppler beaming.
void evalDiskCrossing(
  vec3 p,
  vec3 rayDirUnit,
  float r,
  out vec3 emission,
  out float opacity
) {
  float rNorm = clamp((r - R_DISK_IN) / (R_DISK_OUT - R_DISK_IN), 0.0, 1.0);

  // Strict zero density at r <= R_DISK_IN + silky +0.95 inner feather identical across all crossings
  float innerFade = smoothstep(R_DISK_IN, R_DISK_IN + 0.95, r);
  float uOut = 1.0 - smoothstep(0.16, 1.0, rNorm);
  float outerFade = pow(uOut, 2.7);
  float radialEnv = innerFade * outerFade;

  if (radialEnv < 0.0012) {
    emission = vec3(0.0);
    opacity = 0.0;
    return;
  }

  // 1) Broad, billowy isotropic 3D cloud turbulence (55% weight) with zero-shear rigid orbital rotation
  // Rigid rotation advects plasma clouds smoothly over time without EVER winding into concentric stripes.
  vec2 xzRigid = rot2(uTime * 0.12) * p.xz;
  vec3 pIso = vec3(xzRigid.x * 0.28, p.y * 0.8 + uTime * 0.025, xzRigid.y * 0.28);
  float isoCloud = cloudFbm3(pIso);

  // 2) Dual-phase cross-fading flow-map advection (45% weight) for broad swirling spiral plasma wisps
  // Bounded (phase - 0.5) * 1.4 advection resets seamlessly every cycle -> ZERO concentric groove windup.
  float angle = atan(p.z, p.x);
  float invSqrtR = inversesqrt(max(r, 1.4));
  float logR = log(max(r, 1.0));

  float phase0 = fract(uTime * 0.08);
  float phase1 = fract(uTime * 0.08 + 0.5);
  float flowBlend = abs(2.0 * phase0 - 1.0);

  float keplerScale = 0.65 + 0.55 * invSqrtR;
  float phiBase = angle - 0.36 * logR;
  float phi0 = phiBase + (phase0 - 0.5) * 1.4 * keplerScale;
  float phi1 = phiBase + (phase1 - 0.5) * 1.4 * keplerScale;

  vec3 cloudWarp = vec3(isoCloud * 0.72, 0.16 * isoCloud, -isoCloud * 0.64);
  vec3 pFlow0 = vec3(r * cos(phi0) * 0.34, (phase0 - 0.5) * 0.48, r * sin(phi0) * 0.34);
  vec3 pFlow1 = vec3(r * cos(phi1) * 0.34, (phase1 - 0.5) * 0.48 + 11.7, r * sin(phi1) * 0.34);

  float wisp0 = snoise3(pFlow0 + cloudWarp);
  float wisp1 = snoise3(pFlow1 + cloudWarp);
  float spiralWisp = mix(wisp0, wisp1, flowBlend);

  // Blend 55% billowy isotropic 3D clouds + 45% sweeping spiral plasma wisps & smooth turbulent gaps
  float combinedNoise = 0.55 * isoCloud + 0.45 * spiralWisp;
  float turbulentGaps = smoothstep(-0.32, 0.34, combinedNoise);
  float billow = clamp(0.48 + 0.72 * combinedNoise, 0.0, 1.0);
  float plasmaClouds = pow(billow, 1.48) * (0.16 + 0.84 * turbulentGaps);

  // Soft organically modulated inner plasma crest (broad cloud modulation, zero concentric ring)
  float dIn = (r - (R_DISK_IN + 1.10)) * 0.58;
  float innerHot = exp(-dIn * dIn) * (0.30 + 0.70 * smoothstep(-0.28, 0.46, combinedNoise)) * 0.62;

  // Analytical path length through razor-thin flared Gargantua sheet
  float halfH = 0.020 + 0.020 * (rNorm * sqrt(rNorm));
  float pathFactor = clamp(halfH / max(abs(rayDirUnit.y), 0.095), 0.14, 0.65);

  float density = radialEnv * (0.16 + 2.65 * plasmaClouds + innerHot) * (0.45 + 1.45 * pathFactor);

  // Relativistic Keplerian orbital velocity & Doppler beaming
  vec2 xz = p.xz;
  float xzLen = max(length(xz), 1e-4);
  vec3 vOrb = vec3(-xz.y / xzLen, 0.0, xz.x / xzLen);

  float beta = clamp(sqrt(0.55 * RS / max(r - 0.45 * RS, 0.52)) * (0.78 + 0.22 * uSpin), 0.16, 0.66);
  float gamma = inversesqrt(max(1.0 - beta * beta, 0.14));
  float cosAlpha = dot(vOrb, -rayDirUnit);

  float D = 1.0 / (gamma * (1.0 - beta * cosAlpha));
  float D_eff = mix(1.0, D, clamp(uDopplerBoost, 0.0, 1.5));

  // Unmistakable relativistic beaming contrast: bright blue-white approaching vs deep crimson receding
  float beaming = clamp(pow(D_eff, 3.15), 0.10, 6.6);
  float gravRedshift = sqrt(max(1.0 - RS / max(r, RS * 1.04), 0.06));

  // Intrinsic Planckian temperature shifted dramatically by Doppler factor
  float T_emit = mix(10600.0, 2450.0, pow(rNorm, 0.56)) * (0.74 + 0.48 * plasmaClouds);
  float T_obs = clamp(T_emit * pow(D_eff, 1.18) * gravRedshift, 1750.0, 32000.0);

  float approachBias = smoothstep(0.12, 0.85, cosAlpha);
  float recedeBias = smoothstep(-0.12, -0.85, cosAlpha);
  float dopplerAmt = clamp(uDopplerBoost, 0.0, 1.0);
  T_obs = mix(T_obs, max(T_obs, 14800.0 + 11000.0 * (1.0 - rNorm)), approachBias * 0.70 * dopplerAmt);
  T_obs = mix(T_obs, min(T_obs, 3400.0 - 1250.0 * rNorm), recedeBias * 0.72 * dopplerAmt);

  vec3 bbColor = blackbodyColor(T_obs);

  float lumScale = (0.82 + 1.32 * (1.0 - rNorm)) * beaming * uExposureScale;
  emission = bbColor * density * lumScale;
  opacity = clamp(1.0 - exp(-density * 0.95), 0.0, 0.94);
}

// Fast gnomonic cube-face direction reconstruction (zero tan/atan overhead)
vec3 cubeGnomonicToDir(int face, vec2 t) {
  if (face == 0) return normalize(vec3( 1.0,  t.y, -t.x));
  if (face == 1) return normalize(vec3(-1.0,  t.y,  t.x));
  if (face == 2) return normalize(vec3( t.x,  1.0, -t.y));
  if (face == 3) return normalize(vec3( t.x, -1.0,  t.y));
  if (face == 4) return normalize(vec3( t.x,  t.y,  1.0));
  return normalize(vec3(-t.x,  t.y, -1.0));
}

// Fast 2x2 nearest-quad analytic spherical star layer (4 taps, zero trig, crisp tangential Einstein arcs)
vec3 evalLensedStarLayerFast(vec3 dir, int face, vec2 faceUv, float gridScale, float densityCut, float brightness) {
  vec2 cellF = faceUv * gridScale;
  vec2 baseCell = floor(cellF - 0.5);
  vec3 accum = vec3(0.0);

  for (int dy = 0; dy <= 1; dy++) {
    for (int dx = 0; dx <= 1; dx++) {
      vec2 cell = baseCell + vec2(float(dx), float(dy));
      vec3 rnd = hash33(vec3(cell + 137.0, float(face) * 19.37 + gridScale));
      if (rnd.z > densityCut) continue;

      vec2 starUv = (cell + 0.20 + 0.60 * rnd.xy) / gridScale;
      vec3 starDir = cubeGnomonicToDir(face, starUv);
      vec3 diff = dir - starDir;
      float ang2 = dot(diff, diff);

      float magU = fract(rnd.z * 91.73);
      float lumPow = magU * magU * magU * sqrt(magU);
      float starRadius = (0.00062 + lumPow * 0.00148) * (36.0 / gridScale);
      float exponent = ang2 / max(starRadius * starRadius, 1e-9);
      if (exponent > 5.8) continue;

      float profile = exp(-exponent);
      float temp = mix(3100.0, 22000.0, pow(fract(rnd.x * 53.19 + rnd.y * 17.7), 1.65));
      vec3 col = blackbodyColor(temp);
      accum += col * profile * ((0.20 + lumPow * 4.4) * brightness);
    }
  }
  return accum;
}

// Lensed deep space background: true-black space (<0.001) + crisp lensed Einstein-ring stars
vec3 sampleLensedBackground(vec3 worldDir, float totalBend) {
  vec3 a = abs(worldDir);
  int face;
  vec2 proj;
  if (a.x >= a.y && a.x >= a.z) {
    face = worldDir.x > 0.0 ? 0 : 1;
    proj = worldDir.x > 0.0 ? vec2(-worldDir.z, worldDir.y) / a.x : vec2(worldDir.z, worldDir.y) / a.x;
  } else if (a.y >= a.x && a.y >= a.z) {
    face = worldDir.y > 0.0 ? 2 : 3;
    proj = worldDir.y > 0.0 ? vec2(worldDir.x, -worldDir.z) / a.y : vec2(worldDir.x, worldDir.z) / a.y;
  } else {
    face = worldDir.z > 0.0 ? 4 : 5;
    proj = worldDir.z > 0.0 ? vec2(worldDir.x, worldDir.y) / a.z : vec2(-worldDir.x, worldDir.y) / a.z;
  }

  float lensBoost = 1.0 + smoothstep(0.18, 1.35, totalBend) * 0.60;
  vec3 stars = evalLensedStarLayerFast(worldDir, face, proj, 26.0, 0.36, 1.25 * lensBoost);

  // Fast 1-tap dense faint deep-sky layer
  vec2 faintCell = floor(proj * 68.0);
  vec3 frnd = hash33(vec3(faintCell + 41.0, float(face) * 29.1));
  if (frnd.z < 0.38) {
    vec2 fUv = (faintCell + 0.22 + 0.56 * frnd.xy) / 68.0;
    vec3 fDir = cubeGnomonicToDir(face, fUv);
    vec3 fd = worldDir - fDir;
    float e2 = dot(fd, fd) * 2.2e6;
    if (e2 < 5.5) {
      vec3 fCol = mix(vec3(1.0, 0.78, 0.56), vec3(0.72, 0.85, 1.0), frnd.x);
      stars += fCol * exp(-e2) * (0.45 * lensBoost);
    }
  }

  // Ultra-subtle dust-darkened Milky Way band (stays < 0.001 true black off-band)
  vec3 galDir = rotX(worldDir, 0.62);
  float galBand = exp(-abs(galDir.y) * 8.0);
  vec3 mwColor = vec3(0.0);
  if (galBand > 0.02) {
    float wave = 0.5 + 0.5 * sin(galDir.x * 7.5 + sin(galDir.z * 5.2) * 2.1);
    float dust = 0.4 + 0.6 * cos(galDir.y * 19.0 + galDir.x * 4.0);
    mwColor = vec3(0.0045, 0.0062, 0.0095) * galBand * wave * max(dust, 0.0);
  }

  return vec3(0.0004, 0.0005, 0.0008) + mwColor + stars;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float tanHalfFov = tan(uFovRad * 0.5);

  vec3 worldRayDir = normalize(
    uCamForward +
    uCamRight * (ndc.x * tanHalfFov * uAspect) +
    uCamUp * (ndc.y * tanHalfFov)
  );

  // Transform camera ray into black hole spin frame
  vec3 pos = rotX(uCamPos, uDiskTilt);
  vec3 camDirSpin = normalize(pos);
  vec3 vel = rotX(worldRayDir, uDiskTilt);
  vec3 initDir = vel;

  // Analytically fast-advance straight to tight R_BOUND = 23.0 before geodesic integration
  float rStart = length(pos);
  if (rStart > R_BOUND) {
    float bProj = dot(pos, vel);
    float cTerm = dot(pos, pos) - R_BOUND * R_BOUND;
    float disc = bProj * bProj - cTerm;
    if (disc <= 0.0 || bProj > 0.0) {
      gl_FragColor = vec4(sampleLensedBackground(worldRayDir, 0.0), 1.0);
      return;
    }
    float tEntry = max(-bProj - sqrt(disc), 0.0);
    pos += vel * tEntry;
  }

  // Conserved specific angular momentum squared h^2 for exact Schwarzschild null geodesic
  vec3 L0 = cross(pos, vel);
  float h2 = dot(L0, L0);
  float gravCoeff = -1.5 * RS * h2;
  float kerrCoeff = uSpin * 0.22 * RS * RS;

  bool captured = false;
  bool escaped = false;
  bool enteredInnerZone = false;
  float minR = 1e9;
  float closestDotOrb = 0.0;

  // Deferred equatorial crossing slots (up to 3 crossings: front disk, bent arch, secondary ring)
  int hitCount = 0;
  vec3 hitP0 = vec3(0.0), hitD0 = vec3(0.0);
  float hitR0 = 0.0;
  vec3 hitP1 = vec3(0.0), hitD1 = vec3(0.0);
  float hitR1 = 0.0;
  vec3 hitP2 = vec3(0.0), hitD2 = vec3(0.0);
  float hitR2 = 0.0;

  for (int i = 0; i < MAX_STEPS; i++) {
    if (i >= uSteps) break;

    float r2 = dot(pos, pos);
    float invR = inversesqrt(r2);
    float r = r2 * invR;
    minR = min(minR, r);

    // Event horizon capture -> pure true black shadow
    if (r < RS * 1.02) {
      captured = true;
      break;
    }

    // Once a ray plunges inside the critical photon sphere, prohibit any post-plunge horizon crossings
    if (r < 1.505 * RS) {
      enteredInnerZone = true;
    }

    // Ray cleanly escaped gravitational well
    if (r > ESCAPE_R && dot(pos, vel) > 0.0) {
      escaped = true;
      break;
    }

    // Smooth jitter-free adaptive geodesic step:
    // Fast in weak field (r > 4.2 Rs), smooth mid-field (2.8..4.2 Rs), and ultra-refined
    // near the photon sphere (r < 2.8 Rs: min step 0.022 Rs) for razor-smooth inner limb contour!
    float stepSpace;
    if (r > 4.2 * RS) {
      stepSpace = clamp(0.30 * (r - 0.85 * RS), 0.54, 4.8);
    } else if (r >= 2.8 * RS) {
      stepSpace = clamp(0.18 * (r - 0.85 * RS), 0.32, 0.54);
    } else {
      float photonDist = abs(r - 1.5 * RS);
      stepSpace = clamp(0.022 * RS + photonDist * 0.34, 0.022 * RS, 0.38 * RS);
    }

    float invSpeed = inversesqrt(max(dot(vel, vel), 1.0));
    float dt = stepSpace * invSpeed;

    // Ultra-lean symplectic Leapfrog geodesic step (exact photon sphere & Einstein ring bending)
    float invR2 = invR * invR;
    float invR4 = invR2 * invR2;
    vec3 accel = pos * (gravCoeff * invR4 * invR) + vec3(-pos.z, 0.0, pos.x) * (kerrCoeff * invR4);

    vec3 prevPos = pos;
    vel += accel * dt;
    pos += vel * dt;

    // Track exact segment-interpolated closest approach & Doppler orientation near photon sphere
    if (r < 2.6 * RS) {
      vec3 seg = pos - prevPos;
      float tSeg = clamp(-dot(prevPos, seg) / max(dot(seg, seg), 1e-8), 0.0, 1.0);
      vec3 closestPt = prevPos + seg * tSeg;
      float segR2 = dot(closestPt, closestPt);
      if (segR2 < minR * minR) {
        minR = sqrt(segR2);
        float xzL = max(length(closestPt.xz), 1e-4);
        vec3 orbDir = vec3(-closestPt.z / xzL, 0.0, closestPt.x / xzL);
        closestDotOrb = dot(orbDir, -vel * invSpeed);
      }
    }

    // Record genuine equatorial disk crossings (strictly r >= R_DISK_IN, never inside shadow plunge)
    if (!enteredInnerZone && prevPos.y * pos.y <= 0.0 && abs(prevPos.y - pos.y) > 1e-6) {
      float frac = abs(prevPos.y) / (abs(prevPos.y) + abs(pos.y));
      vec3 crossP = mix(prevPos, pos, frac);
      float crossR = length(crossP);

      if (crossR >= R_DISK_IN && crossR <= R_DISK_OUT * 1.01) {
        vec3 crossDir = vel * inversesqrt(max(dot(vel, vel), 1e-6));
        if (hitCount == 0) {
          hitP0 = crossP; hitD0 = crossDir; hitR0 = crossR; hitCount = 1;
        } else if (hitCount == 1) {
          hitP1 = crossP; hitD1 = crossDir; hitR1 = crossR; hitCount = 2;
        } else if (hitCount == 2) {
          hitP2 = crossP; hitD2 = crossDir; hitR2 = crossR; hitCount = 3;
        }
      }
    }
  }

  float finalR = length(pos);
  vec3 finalUnitDir = normalize(vel);
  float totalBend = acos(clamp(dot(initDir, finalUnitDir), -1.0, 1.0));

  // CRITICAL SHADOW INTEGRITY: Any ray that fails to escape, plunges inside critical curve
  // (minR <= 1.505 Rs), or stalls inside the well is strictly captured -> ZERO leaked stars or rings!
  if (!escaped || minR <= 1.505 * RS || finalR < ESCAPE_R * 0.65) {
    captured = true;
  }

  // Deferred accretion disk shading outside the geodesic loop (zero loop SIMD stalls)
  // Smooth anti-aliased escBlend (1.505..1.625 Rs) produces a 2+ pixel silky-smooth boundary
  // along the blazing 2-5 o'clock blue-white inner edge with ZERO stair-stepping while keeping
  // captured shadow interior strictly pure black (shadowInteriorMax8bit === 0)!
  vec3 accumLight = vec3(0.0);
  float transmittance = 1.0;
  float escBlend = (!captured && escaped) ? smoothstep(1.505 * RS, 1.625 * RS, minR) : 0.0;

  if (hitCount >= 1) {
    float w0 = max(escBlend, smoothstep(0.15, 1.15, dot(hitP0, camDirSpin)));
    if (w0 > 0.001) {
      vec3 em0; float op0;
      evalDiskCrossing(hitP0, hitD0, hitR0, em0, op0);
      accumLight += transmittance * em0 * w0;
      transmittance *= (1.0 - op0 * 0.74 * w0);
    }
  }
  if (hitCount >= 2 && transmittance > 0.015) {
    float w1 = max(escBlend, smoothstep(0.15, 1.15, dot(hitP1, camDirSpin)));
    if (w1 > 0.001) {
      vec3 em1; float op1;
      evalDiskCrossing(hitP1, hitD1, hitR1, em1, op1);
      accumLight += transmittance * em1 * w1;
      transmittance *= (1.0 - op1 * 0.74 * w1);
    }
  }
  if (hitCount >= 3 && transmittance > 0.015) {
    float w2 = max(escBlend, smoothstep(0.15, 1.15, dot(hitP2, camDirSpin)));
    if (w2 > 0.001) {
      vec3 em2; float op2;
      evalDiskCrossing(hitP2, hitD2, hitR2, em2, op2);
      accumLight += transmittance * em2 * w2;
      transmittance *= (1.0 - op2 * 0.74 * w2);
    }
  }

  // Crisp, razor-thin secondary photon ring with smooth anti-aliased inner/outer falloff
  // Gleams brightest white-blue on approaching right limb and warm amber on receding left limb
  if (escaped && !captured && minR > 1.505 * RS && minR < 2.35 * RS) {
    float ringZ = (minR - 1.595 * RS) / (0.036 * RS);
    float ringInnerAA = smoothstep(1.505 * RS, 1.610 * RS, minR);
    float ringOuterAA = smoothstep(1.88 * RS, 1.64 * RS, minR);
    float photonRing = exp(-ringZ * ringZ) * ringInnerAA * ringOuterAA * smoothstep(0.95, 2.05, totalBend);
    float ringAsym = clamp(closestDotOrb * 0.5 + 0.5, 0.0, 1.0);
    float ringDoppler = mix(0.45, 2.55, ringAsym);
    float ringTemp = clamp(mix(3000.0, 20000.0, ringAsym), 2200.0, 24000.0);
    vec3 ringCol = blackbodyColor(ringTemp) * photonRing * ringDoppler * 3.8 * uExposureScale;
    accumLight += transmittance * ringCol;
  }

  // ONLY cleanly escaped rays outside the critical curve sample lensed background stars
  if (escaped && !captured && minR > 1.505 * RS && transmittance > 0.002) {
    vec3 worldEscDir = rotX(finalUnitDir, -uDiskTilt);
    accumLight += transmittance * escBlend * sampleLensedBackground(worldEscDir, totalBend);
  }

  gl_FragColor = vec4(max(accumLight, vec3(0.0)), 1.0);
}
`;

/**
 * Creates the full-screen geodesic Kerr-inspired supermassive black hole ShaderMaterial.
 */
export function createBlackHoleMaterial(options = {}) {
  const {
    width = 1280,
    height = 536,
    steps = 96,
    spin = 0.92,
    diskTilt = 0.0,
    exposureScale = 1.0,
    dopplerBoost = 1.0,
    fovRad = THREE.MathUtils.degToRad(12.5),
    aspect = 3840 / 1608
  } = options;

  return new THREE.ShaderMaterial({
    vertexShader: BLACK_HOLE_VERT,
    fragmentShader: BLACK_HOLE_FRAG,
    uniforms: {
      uResolution: { value: new THREE.Vector2(width, height) },
      uTime: { value: 0.0 },
      uCamPos: { value: new THREE.Vector3(0, 2.6, 30.0) },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uFovRad: { value: fovRad },
      uAspect: { value: aspect },
      uSteps: { value: steps },
      uSpin: { value: spin },
      uDiskTilt: { value: diskTilt },
      uExposureScale: { value: exposureScale },
      uDopplerBoost: { value: dopplerBoost }
    },
    depthWrite: false,
    depthTest: false
  });
}
