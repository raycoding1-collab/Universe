import * as THREE from 'three';
import {
  SEED,
  createRng,
  blackbodyRGB,
  clamp,
  lerp,
  smoothstep,
  smootherstep,
  CatmullRomCameraRig,
} from '../config.js';
import {
  GLSL_MATH,
  GLSL_BLACKBODY,
  GLSL_VOLUMETRIC,
} from '../shaders/common.glsl.js';
import { createDeepStarfield } from '../shaders/starfield.glsl.js';

const STAR_POS = new THREE.Vector3(-5.2, 6.8, -11.0);

/**
 * Bakes a seamless tileable 48x48x48 RGBA8 3D volumetric noise texture ONCE at init() (<25ms):
 *   R = multi-octave billowy 3D FBM
 *   G = tileable 3D Worley cellular erosion cavities (genuine Eagle Nebula scalloping at 0 shader ALU cost!)
 *   B = high-frequency crag/filament detail
 *   A = phase-shifted low-frequency curl warp channel
 * Enables hardware/SwiftShader trilinear 3D texture lookups (5x-8x faster than procedural 3D noise loops!).
 */
function bakeTileableNebulaVolume(seed) {
  const N = 48;
  const rng = createRng(seed + 317);

  const makePeriodicGrid = (P) => {
    const g = new Float32Array(P * P * P);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    return g;
  };

  const samplePeriodic = (grid, P, x, y, z) => {
    const gx = ((x % P) + P) % P;
    const gy = ((y % P) + P) % P;
    const gz = ((z % P) + P) % P;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fy = gy - iy;
    const fz = gz - iz;
    const ux = fx * fx * (3.0 - 2.0 * fx);
    const uy = fy * fy * (3.0 - 2.0 * fy);
    const uz = fz * fz * (3.0 - 2.0 * fz);

    const ix1 = (ix + 1) % P;
    const iy1 = (iy + 1) % P;
    const iz1 = (iz + 1) % P;
    const P2 = P * P;

    const c000 = grid[ix + iy * P + iz * P2];
    const c100 = grid[ix1 + iy * P + iz * P2];
    const c010 = grid[ix + iy1 * P + iz * P2];
    const c110 = grid[ix1 + iy1 * P + iz * P2];
    const c001 = grid[ix + iy * P + iz1 * P2];
    const c101 = grid[ix1 + iy * P + iz1 * P2];
    const c011 = grid[ix + iy1 * P + iz1 * P2];
    const c111 = grid[ix1 + iy1 * P + iz1 * P2];

    const x00 = c000 + (c100 - c000) * ux;
    const x10 = c010 + (c110 - c010) * ux;
    const x01 = c001 + (c101 - c001) * ux;
    const x11 = c011 + (c111 - c011) * ux;
    const y0 = x00 + (x10 - x00) * uy;
    const y1 = x01 + (x11 - x01) * uy;
    return y0 + (y1 - y0) * uz;
  };

  const g4 = makePeriodicGrid(4);
  const g8 = makePeriodicGrid(8);
  const g16 = makePeriodicGrid(16);
  const g4Warp = makePeriodicGrid(4);

  // Tileable 6x6x6 3D Worley cell feature points wrapping mod 6
  const WP = 6;
  const worleyPts = new Float32Array(WP * WP * WP * 3);
  for (let i = 0; i < WP * WP * WP; i++) {
    worleyPts[i * 3] = rng();
    worleyPts[i * 3 + 1] = rng();
    worleyPts[i * 3 + 2] = rng();
  }

  const samplePeriodicWorley = (x, y, z) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fy = y - iy;
    const fz = z - iz;
    let minD2 = 9.0;
    for (let dz = -1; dz <= 1; dz++) {
      const cz = ((iz + dz) % WP + WP) % WP;
      for (let dy = -1; dy <= 1; dy++) {
        const cy = ((iy + dy) % WP + WP) % WP;
        for (let dx = -1; dx <= 1; dx++) {
          const cx = ((ix + dx) % WP + WP) % WP;
          const idx = (cx + cy * WP + cz * WP * WP) * 3;
          const px = dx + worleyPts[idx] - fx;
          const py = dy + worleyPts[idx + 1] - fy;
          const pz = dz + worleyPts[idx + 2] - fz;
          const d2 = px * px + py * py + pz * pz;
          if (d2 < minD2) minD2 = d2;
        }
      }
    }
    return clamp(1.0 - Math.sqrt(minD2), 0.0, 1.0);
  };

  const data = new Uint8Array(N * N * N * 4);
  let ptr = 0;
  for (let z = 0; z < N; z++) {
    const uz = z / N;
    for (let y = 0; y < N; y++) {
      const uy = y / N;
      for (let x = 0; x < N; x++) {
        const ux = x / N;
        const n4 = samplePeriodic(g4, 4, ux * 4, uy * 4, uz * 4);
        const n8 = samplePeriodic(g8, 8, ux * 8, uy * 8, uz * 8);
        const n16 = samplePeriodic(g16, 16, ux * 16, uy * 16, uz * 16);
        const wCell = samplePeriodicWorley(ux * WP, uy * WP, uz * WP);
        const warp = samplePeriodic(g4Warp, 4, ux * 4, uy * 4, uz * 4);

        const fbmLow = clamp(n4 * 0.56 + n8 * 0.30 + n16 * 0.14, 0.0, 1.0);
        const fineHi = clamp(n8 * 0.55 + n16 * 0.45, 0.0, 1.0);

        data[ptr++] = Math.round(fbmLow * 255);
        data[ptr++] = Math.round(wCell * 255);
        data[ptr++] = Math.round(fineHi * 255);
        data[ptr++] = Math.round(warp * 255);
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/**
 * High-speed WebGL2 GLSL3 raymarched 3D volumetric molecular cloud ("Pillars of Creation"):
 * - Pre-baked seamless 3D FBM + Worley cellular Data3DTexture (<= 2s/frame on SwiftShader!)
 * - Grid-locked sphere-tracing empty-space leap (zero slicing stripes)
 * - Dual-channel radiative transport with Henyey-Greenstein forward scattering (g = 0.72)
 * - Razor-crisp molten amber-gold + photo-ionized O-III cyan-teal rims vs pitch-black Bok globules
 * - Crisp radial cathedral crepuscular god-ray shafts as hidden newborn O-star clears the ridge
 */
function createVolumetricPillarsQuad(seed, pillarSteps) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const noiseTex = bakeTileableNebulaVolume(seed);

  // Respect QA_FAST (64) -> FINAL_4K (96) step counts cleanly for silky band-free volumetrics
  const steps = clamp(Math.round(Math.max(pillarSteps || 64, 64)), 64, 96);

  const uniforms = {
    uTime: { value: 0.0 },
    uCamPos: { value: new THREE.Vector3() },
    uCamRight: { value: new THREE.Vector3(1, 0, 0) },
    uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    uCamForward: { value: new THREE.Vector3(0, 0, -1) },
    uTanHalfFov: { value: 0.167 },
    uAspect: { value: 3840 / 1608 },
    uStarPos: { value: STAR_POS.clone() },
    uSteps: { value: steps },
    uRevealBoost: { value: 0.0 },
    uNoiseTex: { value: noiseTex },
  };

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    // Exact physical radiative transfer compositing over the background starfield:
    // finalRGB = accumLight + bgStarfield * transmittance (where alpha = 1.0 - transmittance)
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      out vec2 vUv;

      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp sampler3D;

      ${GLSL_MATH}
      ${GLSL_BLACKBODY}
      ${GLSL_VOLUMETRIC}

      uniform float uTime;
      uniform vec3 uCamPos;
      uniform vec3 uCamRight;
      uniform vec3 uCamUp;
      uniform vec3 uCamForward;
      uniform float uTanHalfFov;
      uniform float uAspect;
      uniform vec3 uStarPos;
      uniform int uSteps;
      uniform float uRevealBoost;
      uniform sampler3D uNoiseTex;

      in vec2 vUv;
      out vec4 fragColor;

      float pc_smin(float a, float b, float k) {
        float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
        return mix(b, a, h) - k * h * (1.0 - h);
      }

      float pc_taperedCapsule(vec3 p, vec3 a, vec3 b, float ra, float rb) {
        vec3 ba = b - a;
        vec3 pa = p - a;
        float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
        float r = mix(ra, rb, h);
        return length(pa - ba * h) - r;
      }

      vec2 pc_intersectBox(vec3 ro, vec3 invRd, vec3 bMin, vec3 bMax) {
        vec3 t0 = (bMin - ro) * invRd;
        vec3 t1 = (bMax - ro) * invRd;
        vec3 tMin = min(t0, t1);
        vec3 tMax = max(t0, t1);
        float tNear = max(max(tMin.x, tMin.y), tMin.z);
        float tFar = min(min(tMax.x, tMax.y), tMax.z);
        return vec2(tNear, tFar);
      }

      // Architectural Eagle Nebula 3-pillar SDF + protruding EGG fingers + pitch-black Bok globules
      float pc_basePillarSdf(vec3 p) {
        // Pillar 1: Left-Foreground Jagged Dust Tower (initially eclipses hidden O-star at uStarPos)
        float p1 = pc_taperedCapsule(p, vec3(-13.2, -22.0, 7.4), vec3(-8.3, 6.4, 4.5), 4.8, 2.35);
        float p1Shoulder = length(p - vec3(-11.8, 2.1, 5.1)) - 2.15;
        float p1Crest = pc_taperedCapsule(p, vec3(-8.6, 5.2, 4.6), vec3(-6.4, 7.0, 4.2), 1.9, 1.25);
        p1 = pc_smin(pc_smin(p1, p1Shoulder, 1.5), p1Crest, 1.15);

        // Pillar 2: Towering Central Cathedral Spire with projecting Evaporating Gaseous Globule fingers
        float p2 = pc_taperedCapsule(p, vec3(3.5, -24.0, -4.2), vec3(1.5, 10.5, -7.2), 4.9, 2.15);
        float p2FingerA = pc_taperedCapsule(p, vec3(1.6, 4.2, -6.2), vec3(-1.4, 5.1, -6.4), 1.5, 0.85);
        float p2FingerB = pc_taperedCapsule(p, vec3(1.4, 8.2, -7.0), vec3(-0.8, 9.3, -7.8), 1.3, 0.72);
        p2 = pc_smin(pc_smin(p2, p2FingerA, 1.15), p2FingerB, 1.0);

        // Pillar 3: Receding Right Sentinel Tower
        float p3 = pc_taperedCapsule(p, vec3(15.6, -24.0, -11.8), vec3(11.9, 6.4, -15.2), 4.5, 1.90);

        float d = min(p1, min(p2, p3));

        // Detached pitch-black Bok globule knots suspended in the UV wind (positioned cleanly clear of Pillar 2 & 3 crowns)
        float bok1 = pc_taperedCapsule(p, vec3(-3.1, 10.6, 2.2), vec3(-2.1, 11.1, 1.8), 0.68, 0.42);
        float bok2 = pc_taperedCapsule(p, vec3(7.2, 9.8, -11.4), vec3(9.0, 10.6, -12.2), 0.56, 0.28);
        float bok3 = length(p - vec3(-14.2, 5.2, 2.2)) - 1.02;
        return min(d, min(bok1, min(bok2, bok3)));
      }

      // Single-fetch hardware/trilinear 3D texture shadow density (blazing fast on SwiftShader!)
      float pc_sampleDensityFast(vec3 p) {
        float baseD = pc_basePillarSdf(p);
        if (baseD > 1.85) return 0.0;
        if (baseD < -2.1) return 2.5;
        vec4 n = texture(uNoiseTex, p * 0.072 + vec3(0.0, -uTime * 0.0022, 0.0));
        float sculpted = baseD + (n.r * 2.0 - 1.0) * 1.25 + (0.48 - n.g) * 0.78;
        return smoothstep(0.55, -0.92, sculpted) * 2.30;
      }

      // Three-fetch multi-scale 3D FBM + Worley cellular erosion (razor-crisp Eagle Nebula crags!)
      // Returns vec4(density, photoIonizationRimMask, sculptedDepth, volumetricRelief)
      vec4 pc_sampleDensityHero(vec3 p, float baseD) {
        if (baseD < -2.45) {
          return vec4(2.65, 0.0, baseD, 0.12);
        }

        vec3 drift = vec3(0.0, -uTime * 0.0022, 0.0);
        vec4 lo = texture(uNoiseTex, p * 0.068 + drift);

        // Domain-warped mid-octave Worley cellular scalloping & overhang ledges
        vec3 warpOffset = (vec3(lo.a, lo.r, lo.b) - 0.5) * 0.22;
        vec4 hi = texture(uNoiseTex, p * 0.185 + warpOffset + drift * 1.5);

        // Crisp high-frequency micro-tendril filament breakup (single L2-cached fetch!)
        vec4 micro = texture(uNoiseTex, p * 0.39 + (hi.rgb - 0.5) * 0.16);

        float billow = (lo.r - 0.5) * 2.05;
        float worleyCarve = (0.48 - lo.g) * 1.05 + (0.48 - hi.g) * 0.58;
        float fineCrags = (hi.b - 0.5) * 1.15 + (micro.b - 0.5) * 0.58;
        float sculpted = baseD + billow + worleyCarve + fineCrags;

        // Silky multi-sample sculpted silhouette density ramp (zero sub-step edge stippling)
        float coreMask = smoothstep(0.62, -1.02, sculpted);
        float denseCore = pow(coreMask, 1.24) * 2.55;

        // Velvety photo-ionized O-III cyan-teal outer evaporation skin with smooth inner transition
        // (eliminates isolated rusty freckle dots on sunlit Pillar 3 faces)
        float evapRim = smoothstep(1.12, 0.08, sculpted) * (1.0 - smoothstep(-0.35, -1.75, sculpted));

        // High-definition 3D volumetric ridge-vs-crevice relief:
        // crisp macro billows + mid/fine sculptural crags vs deep carved canyons & Bok pockets
        float protrusion = smoothstep(-0.85, 0.95, baseD - sculpted);
        float billowRidge = smoothstep(0.24, 0.80, lo.r);
        float fineCrest = smoothstep(0.26, 0.82, hi.b * 0.62 + micro.b * 0.38);
        float relief = clamp(protrusion * 0.50 + billowRidge * 0.24 + fineCrest * 0.26, 0.0, 1.0);

        return vec4(denseCore + evapRim * 0.28, evapRim, sculpted, relief);
      }

      // Fast 3-step directional shadow march using single-fetch 3D texture density
      float pc_marchLightShadow(vec3 p, vec3 toStarDir, float distToStar) {
        float tau = 0.0;
        float maxD = min(distToStar, 13.0);
        float prevT = 0.0;
        float st = 0.65;

        for (int i = 0; i < 3; i++) {
          if (st > maxD) break;
          float segLen = st - prevT;
          prevT = st;
          float d = pc_sampleDensityFast(p + toStarDir * st);
          tau += d * segLen * 0.85;
          if (tau > 6.5) break;
          st = st * 2.35 + 0.45;
        }
        return tau;
      }

      // Line-of-sight optical depth from camera to the hidden newborn O-type star
      float pc_starLineOfSightTransmittance(vec3 ro, vec3 starPos) {
        vec3 seg = starPos - ro;
        float totalDist = length(seg);
        vec3 dir = seg / max(totalDist, 1e-4);
        vec3 safeDir = vec3(
          abs(dir.x) < 1e-6 ? 1e-6 : dir.x,
          abs(dir.y) < 1e-6 ? 1e-6 : dir.y,
          abs(dir.z) < 1e-6 ? 1e-6 : dir.z
        );
        vec2 hit = pc_intersectBox(ro, 1.0 / safeDir, vec3(-24.0, -21.0, -22.0), vec3(22.0, 16.0, 14.0));
        if (hit.y < 0.0 || hit.x > hit.y) return 1.0;

        float tStart = max(0.2, hit.x);
        float tEnd = min(totalDist, hit.y);
        if (tStart >= tEnd) return 1.0;

        float tau = 0.0;
        const int LOS_STEPS = 10;
        float dt = (tEnd - tStart) / float(LOS_STEPS);
        for (int i = 0; i < LOS_STEPS; i++) {
          float t = tStart + (float(i) + 0.5) * dt;
          float d = pc_sampleDensityFast(ro + dir * t);
          tau += d * dt * 1.35;
          if (tau > 8.0) return 0.0;
        }
        return exp(-tau);
      }

      void main() {
        vec2 ndc = vUv * 2.0 - 1.0;
        vec3 rd = normalize(
          uCamForward +
          uCamRight * (ndc.x * uTanHalfFov * uAspect) +
          uCamUp * (ndc.y * uTanHalfFov)
        );
        vec3 ro = uCamPos;

        vec3 toStarFromCam = uStarPos - ro;
        float starDistFromCam = length(toStarFromCam);
        vec3 starDirFromCam = toStarFromCam / max(starDistFromCam, 1e-4);
        float viewCosStar = dot(rd, starDirFromCam);

        vec3 boxMin = vec3(-24.0, -21.0, -22.0);
        vec3 boxMax = vec3(22.0, 16.0, 14.0);
        vec3 safeRd = vec3(
          abs(rd.x) < 1e-6 ? 1e-6 : rd.x,
          abs(rd.y) < 1e-6 ? 1e-6 : rd.y,
          abs(rd.z) < 1e-6 ? 1e-6 : rd.z
        );
        vec2 hit = pc_intersectBox(ro, 1.0 / safeRd, boxMin, boxMax);

        vec3 accumLight = vec3(0.0);
        float transmittance = 1.0;

        // Minimal IGN micro-jitter eliminates both slice banding AND diagonal halftone stippling
        float jitter = ignDither(
          gl_FragCoord.xy + vec2(fract(uTime * 7.3) * 19.0, fract(uTime * 5.1) * 13.0)
        );

        if (hit.y > max(hit.x, 0.0)) {
          float tStart = max(0.5, hit.x);
          float tEnd = hit.y;
          float span = tEnd - tStart;

          int stepCount = uSteps;
          float baseDt = span / float(stepCount);
          float t = tStart + jitter * baseDt * 0.28;

          float hgForward = min(phaseHG(viewCosStar, 0.72), 1.65);
          float hgWide = phaseHG(viewCosStar, 0.28);

          // Authentic NASA Hubble / JWST Eagle Nebula dual-tone palette (ZERO neon purple!)
          vec3 rimGold = vec3(1.22, 0.56, 0.14);
          vec3 warmDust = vec3(1.14, 0.64, 0.24);
          vec3 ionizedTeal = vec3(0.08, 0.76, 0.86);
          vec3 smokyUmber = vec3(0.042, 0.024, 0.014);
          vec3 ambientTealFill = vec3(0.008, 0.020, 0.024);

          const int MAX_STEPS = 100;
          for (int i = 0; i < MAX_STEPS; i++) {
            if (i >= stepCount || t >= tEnd || transmittance < 0.020) break;

            vec3 p = ro + rd * t;
            float baseD = pc_basePillarSdf(p);

            // Grid-locked sphere-tracing empty-space leap preserves IGN phase with 0 slicing!
            if (baseD > 2.3) {
              float skipSteps = max(1.0, floor((baseD - 2.0) / baseDt));
              t += skipSteps * baseDt;
              continue;
            }

            vec4 dh = pc_sampleDensityHero(p, baseD);
            float density = dh.x;
            float evapRim = dh.y;
            float sculpted = dh.z;
            float fbmRelief = dh.w;

            if (density > 0.030) {
              vec3 toStar = uStarPos - p;
              float dStar = length(toStar);
              vec3 lDir = toStar / max(dStar, 1e-4);
              float starAtten = 1.0 / (1.0 + dStar * dStar * 0.0062);

              float tauLight = (transmittance > 0.06)
                ? pc_marchLightShadow(p, lDir, dStar)
                : 6.5;

              float directTrans = exp(-tauLight * 2.45);
              float rimTrans = exp(-tauLight * 1.15);
              float bouncePowder = beerPowder(tauLight * 0.24, viewCosStar);

              // Razor-bright molten amber-gold crests backlit by the newborn O-star,
              // smoothly warming sunlit dust interiors without rusty freckle spots
              float goldBoost = directTrans * (0.24 + 0.96 * hgForward);
              vec3 sunlitDustHue = mix(warmDust, rimGold, smoothstep(0.25, 0.85, evapRim));
              vec3 goldScatter = sunlitDustHue * goldBoost * starAtten * (0.72 + 0.76 * evapRim) * 1.24;

              // Distinct photo-ionized O-III cyan-teal rims hugging eroded outer crests
              float uvHeight = smoothstep(-9.0, 8.0, p.y);
              float tealZone = evapRim * smoothstep(0.04, 0.78, rimTrans) * (0.62 + 0.65 * uvHeight);
              float depthTeal = smoothstep(5.0, -14.0, p.z) * 0.50 + 0.62;
              vec3 tealScatter = ionizedTeal * tealZone * depthTeal * (0.82 + 1.40 * hgWide) * starAtten * 1.18;

              // Multi-scattered smoky warm dark-umber volumetric 3D relief on shadowed interiors
              // + faint deep-teal ambient nebular fill on recessed crags (deepest Bok pockets ~0.004-0.012)
              float sculptedDepth = smoothstep(-1.45, 0.50, sculpted);
              float reliefGrad = pow(smoothstep(0.12, 0.92, fbmRelief), 1.15);
              float heightFill = 0.78 + 0.26 * smoothstep(-16.0, 7.5, p.y);
              float gapWrap = 0.72 + 0.42 * smoothstep(-15.0, -3.5, p.x);
              float deepBokPocket = smoothstep(0.26, 0.05, fbmRelief) * smoothstep(-0.20, -0.95, sculpted);

              float umberWeight = (0.12 + 1.25 * reliefGrad) * (0.34 + 0.66 * sculptedDepth)
                                * (0.56 + 0.92 * bouncePowder) * heightFill * gapWrap;
              vec3 umberScatter = smokyUmber * umberWeight * 2.05 * (1.0 - 0.55 * deepBokPocket);

              float cragMask = smoothstep(0.65, 0.15, fbmRelief) * smoothstep(-1.35, 0.55, sculpted);
              vec3 nebularCragFill = ambientTealFill * (0.18 + 0.95 * cragMask)
                                   * (0.52 + 0.58 * bouncePowder) * (1.0 - 0.60 * deepBokPocket);

              vec3 deepScatter = umberScatter + nebularCragFill;

              // Exact analytical Beer-Lambert step integration eliminates sub-step edge aliasing & stippling
              float stepExtinction = density * baseDt * 1.68;
              float stepTrans = exp(-stepExtinction);
              float integFactor = (1.0 - stepTrans) / max(stepExtinction, 1e-4);

              vec3 stepCol = (goldScatter + tealScatter + deepScatter) * density * baseDt * integFactor;
              accumLight += transmittance * stepCol;

              transmittance *= stepTrans;
            }

            t += baseDt;
          }
        }

        // Silky 16-Step Volumetric Crepuscular God-Ray Shafts (zero halftone dot grid!)
        if (viewCosStar > 0.945) {
          float godRayEnv = smoothstep(0.945, 0.998, viewCosStar);
          float hgShaft = min(phaseHG(viewCosStar, 0.78), 2.15);
          float tMinRay = max(10.0, hit.x);
          float tFarRay = min(hit.y, starDistFromCam + 5.0);
          float tMaxRay = mix(min(tMinRay + 12.0, tFarRay), tFarRay, smoothstep(0.02, 0.92, transmittance));

          if (tMaxRay > tMinRay + 1.0) {
            vec3 starOff = rd - starDirFromCam;
            float radialAngle = atan(dot(starOff, uCamUp), dot(starOff, uCamRight));
            float spokeA = 0.5 + 0.5 * sin(radialAngle * 6.0 + 0.8);
            float spokeB = 0.5 + 0.5 * sin(radialAngle * 11.0 - 1.3);
            float radialShaftMask = pow(clamp(spokeA * 0.62 + spokeB * 0.52, 0.0, 1.0), 1.65);

            const int RAY_STEPS = 16;
            float rDt = (tMaxRay - tMinRay) / float(RAY_STEPS);
            float rayAccum = 0.0;

            for (int r = 0; r < RAY_STEPS; r++) {
              float rt = tMinRay + (float(r) + 0.5) * rDt + (jitter - 0.5) * rDt * 0.18;
              vec3 rp = ro + rd * rt;
              vec3 toS = uStarPos - rp;
              float ds = length(toS);
              vec3 ld = toS / max(ds, 1e-4);

              float d1 = pc_basePillarSdf(rp + ld * min(4.8, ds * 0.45));
              float s1 = smoothstep(0.92, -0.58, d1);
              float shaftVis = exp(-s1 * 5.6);

              float prox = exp(-ds * 0.082);
              rayAccum += shaftVis * prox * rDt;
            }

            vec3 godRayCol = vec3(1.18, 0.84, 0.42);
            float revealScale = 0.75 + uRevealBoost * 2.15;
            float shaftIntensity = rayAccum * 0.0028 * godRayEnv * (0.28 + 0.72 * radialShaftMask)
                                 * (0.25 + 1.10 * hgShaft) * revealScale;
            accumLight += godRayCol * shaftIntensity * (0.18 + 0.82 * transmittance);
          }
        }

        // Hidden Newborn O-Type Star (26,000K blue-white-gold core) with exact pillar occlusion
        if (viewCosStar > 0.978) {
          float losTrans = pc_starLineOfSightTransmittance(ro, uStarPos);
          if (losTrans > 0.002) {
            float angDist = acos(clamp(viewCosStar, -1.0, 1.0));
            float starEnv = smoothstep(0.978, 0.9975, viewCosStar);
            vec3 starHue = blackbodyColor(26000.0);
            vec3 warmHaloHue = vec3(1.18, 0.88, 0.54);

            float core = exp(-angDist * angDist * 34000.0) * (3.4 + uRevealBoost * 4.2);
            float innerCorona = exp(-angDist * 125.0) * (0.85 + uRevealBoost * 1.45) * starEnv;
            float outerGlow = exp(-angDist * 64.0) * (0.14 + uRevealBoost * 0.34) * starEnv;

            vec3 starOffset = rd - starDirFromCam;
            float sx = dot(starOffset, uCamRight);
            float sy = dot(starOffset, uCamUp);
            float anamorphicStreak = exp(-abs(sy) * 320.0) * exp(-abs(sx) * 24.0) * starEnv * (0.52 + uRevealBoost * 1.25);
            float diag1 = exp(-abs(sx + sy) * 230.0) * exp(-abs(sx - sy) * 36.0) * starEnv * 0.22;
            float diag2 = exp(-abs(sx - sy) * 230.0) * exp(-abs(sx + sy) * 36.0) * starEnv * 0.22;

            vec3 starCol =
              vec3(1.0) * core +
              mix(warmHaloHue, starHue, 0.45) * (innerCorona + anamorphicStreak + diag1 + diag2) +
              warmHaloHue * outerGlow;

            accumLight += starCol * losTrans;
          }
        }

        float alpha = clamp(1.0 - transmittance, 0.0, 1.0);
        fragColor = vec4(accumLight, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return { mesh, uniforms, geometry, material, noiseTex };
}

/**
 * Foreground Plane (renderOrder = 20-21):
 * Clean soft dark silhouetted foreground dust wisps (ZERO hollow onion-rings!) +
 * backlit golden dust motes & crisp embedded newborn protostars drifting in 3-plane parallax.
 */
function createForegroundNurseryParallax(seed) {
  const rng = createRng(seed + 337);
  const group = new THREE.Group();

  const wispCount = 64;
  const wPos = new Float32Array(wispCount * 3);
  const wSize = new Float32Array(wispCount);
  const wSeed = new Float32Array(wispCount);

  for (let i = 0; i < wispCount; i++) {
    const isLeft = i < wispCount * 0.65;
    wPos[i * 3] = isLeft ? lerp(-24.0, -11.0, rng()) : lerp(9.0, 23.0, rng());
    wPos[i * 3 + 1] = lerp(-10.5, 4.5, rng());
    wPos[i * 3 + 2] = lerp(16.0, 44.0, rng());
    wSize[i] = lerp(2.6, 6.4, Math.pow(rng(), 1.35));
    wSeed[i] = rng();
  }

  const wispGeo = new THREE.BufferGeometry();
  wispGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
  wispGeo.setAttribute('aSize', new THREE.BufferAttribute(wSize, 1));
  wispGeo.setAttribute('aSeed', new THREE.BufferAttribute(wSeed, 1));

  const wispUniforms = {
    uPixelRatio: { value: 1 },
  };

  const wispMat = new THREE.ShaderMaterial({
    uniforms: wispUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aSeed;
      uniform float uPixelRatio;
      varying float vSeed;
      varying float vFade;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.5, -mvPosition.z);
        vSeed = aSeed;
        vFade = smoothstep(3.5, 11.0, dist) * smoothstep(64.0, 28.0, dist);
        gl_PointSize = clamp(aSize * uPixelRatio * (210.0 / dist), 3.0 * uPixelRatio, 120.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vSeed;
      varying float vFade;

      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float ang = vSeed * 6.2831853;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 ruv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
        ruv.y *= 1.48;

        float r2 = dot(ruv, ruv);
        if (r2 > 1.0) discard;

        // Pure monotonic smooth dark silhouette — ZERO bright hollow rings!
        float gaussEnv = exp(-r2 * 3.2) * smoothstep(1.0, 0.32, r2);
        float wispMod = 0.65 + 0.35 * sin(ruv.x * 4.2 + vSeed * 19.0) * cos(ruv.y * 3.8 - vSeed * 27.0);
        float alpha = gaussEnv * wispMod * 0.32 * vFade;
        if (alpha < 0.01) discard;

        gl_FragColor = vec4(vec3(0.010, 0.007, 0.006), alpha);
      }
    `,
  });

  const wispPoints = new THREE.Points(wispGeo, wispMat);
  wispPoints.renderOrder = 20;
  group.add(wispPoints);

  const moteCount = 380;
  const mPos = new Float32Array(moteCount * 3);
  const mCol = new Float32Array(moteCount * 3);
  const mSize = new Float32Array(moteCount);
  const mPhase = new Float32Array(moteCount);

  for (let i = 0; i < moteCount; i++) {
    const isProtostar = i < 26;
    if (isProtostar) {
      mPos[i * 3] = lerp(-16.0, 15.0, rng());
      mPos[i * 3 + 1] = lerp(-7.5, 11.5, rng());
      mPos[i * 3 + 2] = lerp(6.0, 26.0, rng());
      const [cr, cg, cb] = blackbodyRGB(lerp(9500, 28000, rng()));
      const lum = lerp(1.2, 2.6, rng());
      mCol[i * 3] = cr * lum;
      mCol[i * 3 + 1] = cg * lum;
      mCol[i * 3 + 2] = cb * lum;
      mSize[i] = lerp(2.2, 4.4, rng());
    } else {
      mPos[i * 3] = lerp(-24.0, 20.0, rng());
      mPos[i * 3 + 1] = lerp(-10.0, 13.0, rng());
      mPos[i * 3 + 2] = lerp(10.0, 48.0, rng());
      const [cr, cg, cb] = blackbodyRGB(lerp(3400, 5800, rng()));
      const lum = lerp(0.16, 0.62, Math.pow(rng(), 2.2));
      mCol[i * 3] = cr * lum;
      mCol[i * 3 + 1] = cg * lum;
      mCol[i * 3 + 2] = cb * lum;
      mSize[i] = lerp(0.9, 2.6, Math.pow(rng(), 2.0));
    }
    mPhase[i] = rng() * 6.2831853;
  }

  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  moteGeo.setAttribute('aColor', new THREE.BufferAttribute(mCol, 3));
  moteGeo.setAttribute('aSize', new THREE.BufferAttribute(mSize, 1));
  moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(mPhase, 1));

  const moteUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
  };

  const moteMat = new THREE.ShaderMaterial({
    uniforms: moteUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aPhase;

      uniform float uTime;
      uniform float uPixelRatio;

      varying vec3 vColor;

      void main() {
        vec3 p = position + vec3(
          sin(uTime * 0.18 + aPhase) * 0.14,
          cos(uTime * 0.15 + aPhase * 1.3) * 0.12,
          0.0
        );
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        float dist = max(1.5, -mvPosition.z);
        float fade = smoothstep(3.0, 10.0, dist) * smoothstep(66.0, 24.0, dist);
        vColor = aColor * fade;
        gl_PointSize = clamp(aSize * uPixelRatio * (48.0 / dist), 1.1 * uPixelRatio, 7.5 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;

      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        if (r2 > 1.0) discard;
        float g = exp(-r2 * 9.5) * 0.92 + exp(-r2 * 2.5) * 0.22 * (1.0 - r2);
        gl_FragColor = vec4(vColor * g, g);
      }
    `,
  });

  const motePoints = new THREE.Points(moteGeo, moteMat);
  motePoints.renderOrder = 21;
  group.add(motePoints);

  return {
    group,
    wispUniforms,
    moteUniforms,
    geometries: [wispGeo, moteGeo],
    materials: [wispMat, moteMat],
  };
}

export function createAct3() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  let rig = null;
  let deepStars = null;
  let pillarsQuad = null;
  let fgNursery = null;
  let pixelRatio = 1;

  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _forward = new THREE.Vector3();

  function init(seed = SEED, qualityConfig = {}) {
    pixelRatio = qualityConfig.pixelRatio || 1;
    const starCount = qualityConfig.starCount || 85000;
    const pillarSteps = qualityConfig.pillarSteps || 72;

    // 1. Background Plane: Deep Planckian starfield rendered BEFORE the volumetric pillars
    deepStars = createDeepStarfield(seed + 303, {
      count: starCount,
      radius: 320,
      brightness: 0.78,
      minTemp: 3000,
      maxTemp: 26000,
    });
    deepStars.renderOrder = 0;
    scene.add(deepStars);

    // 2. Midground Hero: Ultra-Fast Pre-Baked 3D Texture Volumetric Eagle Nebula Pillars
    pillarsQuad = createVolumetricPillarsQuad(seed, pillarSteps);
    scene.add(pillarsQuad.mesh);

    // 3. Foreground Plane: Clean soft dark dust wisps, golden dust motes & newborn protostars
    fgNursery = createForegroundNurseryParallax(seed);
    fgNursery.wispUniforms.uPixelRatio.value = pixelRatio;
    fgNursery.moteUniforms.uPixelRatio.value = pixelRatio;
    scene.add(fgNursery.group);

    // C2-continuous Catmull-Rom push-in:
    // Hidden O-star starts behind Pillar 1's crest; clears the ridge around normalizedT ~ 0.52
    rig = new CatmullRomCameraRig(
      [
        new THREE.Vector3(-13.8, 2.2, 54.0),
        new THREE.Vector3(-10.2, 3.4, 45.5),
        new THREE.Vector3(-6.0, 5.0, 36.5),
        new THREE.Vector3(-1.8, 6.8, 27.5),
        new THREE.Vector3(-2.8, 7.2, 16.5),
      ],
      [
        new THREE.Vector3(-0.8, 2.2, -5.0),
        new THREE.Vector3(-1.2, 3.0, -6.0),
        new THREE.Vector3(-2.2, 4.4, -7.5),
        new THREE.Vector3(-3.8, 5.8, -9.5),
        new THREE.Vector3(-5.0, 6.8, -11.0),
      ],
      [-0.025, -0.015, 0.005, 0.025, 0.015]
    );
  }

  function update(localT, normalizedT, camera, directorState) {
    const t = clamp(normalizedT, 0, 1);

    const fov = lerp(19.0, 17.0, smootherstep(0.0, 1.0, t));
    camera.fov = fov;
    camera.near = 0.5;
    camera.far = 900.0;
    camera.updateProjectionMatrix();

    if (rig) {
      rig.applyToCamera(camera, t, fov);
    }

    if (deepStars && deepStars.userData && deepStars.userData.uniforms) {
      deepStars.userData.uniforms.uTime.value = localT;
      deepStars.userData.uniforms.uPixelRatio.value = pixelRatio;
    }

    if (pillarsQuad) {
      camera.matrixWorld.extractBasis(_right, _up, _forward);
      _forward.negate();

      const aspect =
        camera.aspect && camera.aspect > 0
          ? camera.aspect
          : directorState && directorState.resolution && directorState.resolution.y > 0
            ? directorState.resolution.x / directorState.resolution.y
            : 3840 / 1608;

      const u = pillarsQuad.uniforms;
      u.uTime.value = localT;
      u.uCamPos.value.copy(camera.position);
      u.uCamRight.value.copy(_right);
      u.uCamUp.value.copy(_up);
      u.uCamForward.value.copy(_forward);
      u.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(fov * 0.5));
      u.uAspect.value = aspect;
      u.uRevealBoost.value = smootherstep(0.50, 0.96, t);
    }

    if (fgNursery) {
      fgNursery.moteUniforms.uTime.value = localT;
    }

    if (directorState) {
      const reveal = smootherstep(0.52, 0.95, t);
      directorState.bloomStrength = lerp(0.32, 0.56, reveal);
      directorState.streakStrength = lerp(0.18, 0.48, reveal);
      directorState.exposureOffset = 0.04;
      directorState.dofStrength = 0.0;
      directorState.fadeBlack = 1.0 - smootherstep(0.0, 0.075, t);
      directorState.flareWhite = smootherstep(0.88, 1.0, t) * 0.92;
    }
  }

  function dispose() {
    if (deepStars && deepStars.userData && typeof deepStars.userData.dispose === 'function') {
      deepStars.userData.dispose();
    }
    if (pillarsQuad) {
      pillarsQuad.geometry.dispose();
      pillarsQuad.material.dispose();
      if (pillarsQuad.noiseTex) pillarsQuad.noiseTex.dispose();
    }
    if (fgNursery) {
      fgNursery.geometries.forEach((g) => g.dispose());
      fgNursery.materials.forEach((m) => m.dispose());
    }
    scene.clear();
  }

  return {
    id: 'act3',
    scene,
    init,
    update,
    dispose,
  };
}

export default createAct3;
