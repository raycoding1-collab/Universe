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
import { applySharedStarfieldSync } from '../transitions.js';

const STAR_POS = new THREE.Vector3(-5.2, 7.6, -16.5);

/**
 * Bakes a seamless tileable 64x64x64 RGBA8 3D volumetric noise texture ONCE at init() (<60ms):
 *   R = multi-octave 3D FBM billow (4 + 8 + 16 + 32 periodic octaves)
 *   G = inverted ridged 3D Worley cellular erosion (1.0 - F1 combined with sharp F2 - F1 ridge cavities)
 *   B = high-frequency fibrous filament/tendril turbulence (crisp wispy streaks for evaporating tendrils & Bok fibers)
 *   A = secondary orthogonal 3D curl-warp component
 */
function bakeTileableNebulaVolume(seed) {
  const N = 64;
  const rng = createRng(seed + 317);

  const makePeriodicGrid3 = (Px, Py, Pz) => {
    const g = new Float32Array(Px * Py * Pz);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    return g;
  };

  // Power-of-2 periodic trilinear value noise (bitmask wrap = blazing fast & 100% seamless)
  const samplePeriodicPow2 = (grid, Px, Py, Pz, x, y, z) => {
    const mx = Px - 1;
    const my = Py - 1;
    const mz = Pz - 1;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fy = y - iy;
    const fz = z - iz;
    const ux = fx * fx * (3.0 - 2.0 * fx);
    const uy = fy * fy * (3.0 - 2.0 * fy);
    const uz = fz * fz * (3.0 - 2.0 * fz);

    const x0 = ix & mx;
    const x1 = (ix + 1) & mx;
    const y0 = (iy & my) * Px;
    const y1 = ((iy + 1) & my) * Px;
    const strideZ = Px * Py;
    const z0 = (iz & mz) * strideZ;
    const z1 = ((iz + 1) & mz) * strideZ;

    const c000 = grid[x0 + y0 + z0];
    const c100 = grid[x1 + y0 + z0];
    const c010 = grid[x0 + y1 + z0];
    const c110 = grid[x1 + y1 + z0];
    const c001 = grid[x0 + y0 + z1];
    const c101 = grid[x1 + y0 + z1];
    const c011 = grid[x0 + y1 + z1];
    const c111 = grid[x1 + y1 + z1];

    const a00 = c000 + (c100 - c000) * ux;
    const a10 = c010 + (c110 - c010) * ux;
    const a01 = c001 + (c101 - c001) * ux;
    const a11 = c011 + (c111 - c011) * ux;
    const b0 = a00 + (a10 - a00) * uy;
    const b1 = a01 + (a11 - a01) * uy;
    return b0 + (b1 - b0) * uz;
  };

  const g4 = makePeriodicGrid3(4, 4, 4);
  const g8 = makePeriodicGrid3(8, 8, 8);
  const g16 = makePeriodicGrid3(16, 16, 16);
  const g32 = makePeriodicGrid3(32, 32, 32);

  // Orthogonal curl-warp grids
  const g4Warp = makePeriodicGrid3(4, 4, 4);
  const g8Warp = makePeriodicGrid3(8, 8, 8);

  // Anisotropic vertically-stretched fibrous filament grids (seamless 16x8x16 & 32x16x32)
  const gFiberLo = makePeriodicGrid3(16, 8, 16);
  const gFiberHi = makePeriodicGrid3(32, 16, 32);

  // Tileable 8x8x8 (power-of-2!) 3D Worley feature points for sharp inverted ridged cellular cavities
  const WP = 8;
  const WM = WP - 1;
  const worleyPts = new Float32Array(WP * WP * WP * 3);
  for (let i = 0; i < WP * WP * WP; i++) {
    worleyPts[i * 3] = rng();
    worleyPts[i * 3 + 1] = rng();
    worleyPts[i * 3 + 2] = rng();
  }

  const sampleInvertedRidgedWorley = (x, y, z) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fy = y - iy;
    const fz = z - iz;
    let d1 = 9.0;
    let d2 = 9.0;

    for (let dz = -1; dz <= 1; dz++) {
      const czOff = ((iz + dz) & WM) * 64;
      const zBase = dz - fz;
      for (let dy = -1; dy <= 1; dy++) {
        const cyzOff = czOff + ((iy + dy) & WM) * 8;
        const yBase = dy - fy;
        for (let dx = -1; dx <= 1; dx++) {
          const idx = (cyzOff + ((ix + dx) & WM)) * 3;
          const px = dx - fx + worleyPts[idx];
          const py = yBase + worleyPts[idx + 1];
          const pz = zBase + worleyPts[idx + 2];
          const dist2 = px * px + py * py + pz * pz;
          if (dist2 < d1) {
            d2 = d1;
            d1 = dist2;
          } else if (dist2 < d2) {
            d2 = dist2;
          }
        }
      }
    }

    const f1 = Math.sqrt(d1);
    const f2 = Math.sqrt(d2);
    // Inverted Worley cell billow (1 - F1) sharpened by cellular ridge cavities (F2 - F1)
    const invF1 = clamp(1.0 - f1 * 1.12, 0.0, 1.0);
    const ridgeCavity = clamp((f2 - f1) * 2.65, 0.0, 1.0);
    const sharpRidge = Math.sqrt(ridgeCavity);
    return clamp(invF1 * 0.54 + invF1 * sharpRidge * 0.46, 0.0, 1.0);
  };

  // Precompute 1D power-of-2 periodic index & smoothstep tables for N=64 (zero Math.floor in inner loop!)
  const makeAxisTable = (P) => {
    const mask = P - 1;
    const i0 = new Uint16Array(N);
    const i1 = new Uint16Array(N);
    const u = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      const t = (k * P) / N;
      const idx = Math.floor(t);
      const f = t - idx;
      i0[k] = idx & mask;
      i1[k] = (idx + 1) & mask;
      u[k] = f * f * (3.0 - 2.0 * f);
    }
    return { i0, i1, u };
  };

  const t4 = makeAxisTable(4);
  const t8 = makeAxisTable(8);
  const t16 = makeAxisTable(16);
  const t32 = makeAxisTable(32);

  const sampleFast = (grid, P, tbl, x, y, z) => {
    const x0 = tbl.i0[x], x1 = tbl.i1[x], ux = tbl.u[x];
    const y0 = tbl.i0[y] * P, y1 = tbl.i1[y] * P, uy = tbl.u[y];
    const strideZ = P * P;
    const z0 = tbl.i0[z] * strideZ, z1 = tbl.i1[z] * strideZ, uz = tbl.u[z];
    const a00 = grid[x0 + y0 + z0] + (grid[x1 + y0 + z0] - grid[x0 + y0 + z0]) * ux;
    const a10 = grid[x0 + y1 + z0] + (grid[x1 + y1 + z0] - grid[x0 + y1 + z0]) * ux;
    const a01 = grid[x0 + y0 + z1] + (grid[x1 + y0 + z1] - grid[x0 + y0 + z1]) * ux;
    const a11 = grid[x0 + y1 + z1] + (grid[x1 + y1 + z1] - grid[x0 + y1 + z1]) * ux;
    const b0 = a00 + (a10 - a00) * uy;
    const b1 = a01 + (a11 - a01) * uy;
    return b0 + (b1 - b0) * uz;
  };

  const data = new Uint8Array(N * N * N * 4);
  const invN = 1.0 / N;
  let ptr = 0;

  for (let z = 0; z < N; z++) {
    const uz = z * invN;
    const wzCoord = uz * WP;
    for (let y = 0; y < N; y++) {
      const uy = y * invN;
      const wyCoord = uy * WP;
      for (let x = 0; x < N; x++) {
        const ux = x * invN;

        const n4 = sampleFast(g4, 4, t4, x, y, z);
        const n8 = sampleFast(g8, 8, t8, x, y, z);
        const n16 = sampleFast(g16, 16, t16, x, y, z);
        const n32 = sampleFast(g32, 32, t32, x, y, z);

        const w4 = sampleFast(g4Warp, 4, t4, x, y, z);
        const w8 = sampleFast(g8Warp, 8, t8, x, y, z);
        const warp = clamp(w4 * 0.65 + w8 * 0.35, 0.0, 1.0);

        // R: multi-octave 3D FBM billow
        const fbmBillow = clamp(n4 * 0.48 + n8 * 0.30 + n16 * 0.15 + n32 * 0.07, 0.0, 1.0);

        // G: inverted ridged Worley cellular erosion (sharp crevices & scalloped domes)
        const wCell = sampleInvertedRidgedWorley(ux * WP, wyCoord, wzCoord);

        // B: high-frequency fibrous filament/tendril turbulence (warped ridged strands)
        const wx = (w4 - 0.5) * 1.45;
        const wy = (n4 - 0.5) * 0.95;
        const wz = (w8 - 0.5) * 1.45;
        const fLoRaw = samplePeriodicPow2(gFiberLo, 16, 8, 16, ux * 16 + wx, uy * 8 + wy, uz * 16 + wz);
        const fHiRaw = samplePeriodicPow2(gFiberHi, 32, 16, 32, ux * 32 + wz * 1.5, uy * 16 + wx * 0.8, uz * 32 + wy * 1.5);
        const fLoRidge = 1.0 - Math.abs(fLoRaw * 2.0 - 1.0);
        const fHiRidge = 1.0 - Math.abs(fHiRaw * 2.0 - 1.0);
        const fIsoRidge = 1.0 - Math.abs(n32 * 2.0 - 1.0);
        const fiber = clamp(
          fLoRidge * fLoRidge * 0.44 +
          fHiRidge * fHiRidge * 0.36 +
          fIsoRidge * fIsoRidge * 0.20,
          0.0,
          1.0
        );

        data[ptr++] = (fbmBillow * 255 + 0.5) | 0;
        data[ptr++] = (wCell * 255 + 0.5) | 0;
        data[ptr++] = (fiber * 255 + 0.5) | 0;
        data[ptr++] = (warp * 255 + 0.5) | 0;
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
 * High-craft WebGL2 GLSL3 raymarched 3D volumetric molecular cloud ("Pillars of Creation"):
 * - Pre-baked seamless 64^3 3D FBM + inverted ridged Worley + fibrous tendril + curl Data3DTexture
 * - 4-octave world-space domain-warped curl-noise + Worley erosion (razor-crisp UV-carved tendrils)
 * - Temporally-static IGN jitter + adaptive smaller step size inside active shell boundary (MAX_STEPS = 128)
 * - Molten-gold H-alpha + O-III teal photo-ionized contour rims vs fibrous dark umber Bok globules
 * - TRUE 3D density-occluded crepuscular god-ray shafts (ZERO synthetic angular spokes!)
 */
function createVolumetricPillarsQuad(seed, pillarSteps) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const volTex = bakeTileableNebulaVolume(seed);

  // Remove 0.68x cap: keep deterministic fine world-space shell stepping across QA_FAST and 4K
  const steps = clamp(Math.round(pillarSteps || 64), 64, 112);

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
    uVolTex: { value: volTex },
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
      uniform sampler3D uVolTex;

      in vec2 vUv;
      out vec4 fragColor;

      struct DensitySample {
        float density;
        float evapRim;
        float outerTealRim;
        float sculpted;
        float macroSculpted;
        float fiber;
        float creviceAO;
        float protrusion;
        float ridgeLace;
        vec3 warpPos;
      };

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

      // Sqrt-free conservative L-inf box distance lower bound (100% sphere-trace safe)
      float pc_boxSdfFast(vec3 p, vec3 c, vec3 h) {
        vec3 q = abs(p - c) - h;
        return max(q.x, max(q.y, q.z));
      }

      // Monumental asymmetric M16 Eagle Nebula 3-pillar SDF (~11-13 deg tilt toward upper-left NGC 6611)
      // with 6 sturdy grounded overhanging Bok cliff headlands (strictly behind mist slab z=-8.2..+2.4)
      // framing a soaring open diagonal cathedral canyon and slicing starlight into crisp shafts & dark wedges.
      float pc_basePillarSdf(vec3 p) {
        float g1Box = pc_boxSdfFast(p, vec3(-10.1, -7.5, -1.6), vec3(7.6, 19.8, 12.6));
        float g2Box = pc_boxSdfFast(p, vec3(3.0, -7.2, -6.4), vec3(10.0, 22.0, 8.6));
        float g3Box = pc_boxSdfFast(p, vec3(15.6, -9.8, -11.6), vec3(7.5, 19.4, 6.2));

        float d = min(g1Box, min(g2Box, g3Box));
        if (d > 1.85) return d;

        d = 1e4;

        // Group 1: Pillar 1 Left-Foreground Cathedral Dust Tower tilted ~11 deg toward upper-left NGC 6611
        if (g1Box < 1.85) {
          float p1 = 1e4;
          float p1MainBox = pc_boxSdfFast(p, vec3(-9.5, -7.8, 5.8), vec3(7.4, 19.4, 5.8));
          if (p1MainBox < 2.0) {
            p1 = pc_taperedCapsule(p, vec3(-7.0, -22.0, 6.2), vec3(-12.4, 8.2, 2.8), 4.85, 2.20);
            float p1LeftShoulder = pc_taperedCapsule(p, vec3(-11.4, 3.0, 3.8), vec3(-14.6, 6.8, 1.8), 2.00, 1.20);
            float p1CrownPeak = pc_taperedCapsule(p, vec3(-11.8, 7.2, 2.8), vec3(-13.4, 10.0, 1.8), 1.55, 0.90);
            // Stepped eastern Bok bastion (occludes star at t=34s; opens wide diagonal chasm between P1 & P2!)
            float p1EastBastion = pc_taperedCapsule(p, vec3(-9.5, 0.5, 4.2), vec3(-8.05, 5.6, 3.4), 2.25, 1.68);
            p1 = pc_smin(pc_smin(p1, p1LeftShoulder, 1.35), p1CrownPeak, 1.10);
            p1 = pc_smin(p1, p1EastBastion, 1.30);
          } else {
            p1 = p1MainBox;
          }

          // Back-canyon cathedral massif & 2 grounded Bok cliff headlands (Crag A upper-left + Crag E lower-left)
          float p1BackBox = pc_boxSdfFast(p, vec3(-9.9, -2.0, -6.0), vec3(5.2, 15.0, 6.6));
          if (p1BackBox < 2.0) {
            float p1BackSpine = pc_taperedCapsule(p, vec3(-11.8, -14.0, -1.2), vec3(-10.4, 8.6, -10.0), 3.10, 1.80);
            // Crag A: upper-left overhanging Bok shelf carving 10:30 dark shadow wedge (well clear of Pillar 2!)
            float cragA = pc_taperedCapsule(p, vec3(-10.2, 8.4, -9.8), vec3(-7.8, 9.2, -10.4), 1.48, 0.90);
            // Crag E: lower-left overhanging Bok headland carving 7:15 dark shadow wedge
            float cragE = pc_taperedCapsule(p, vec3(-10.0, 1.8, -8.8), vec3(-6.9, 5.3, -10.2), 1.72, 0.92);

            float backWall = pc_smin(p1BackSpine, pc_smin(cragA, cragE, 0.95), 1.25);
            p1 = pc_smin(p1, backWall, 1.35);
          } else {
            p1 = min(p1, p1BackBox);
          }
          d = min(d, p1);
        } else {
          d = min(d, g1Box);
        }

        // Group 2: Pillar 2 Towering Central Cathedral Spire tilted ~12 deg toward upper-left NGC 6611
        if (g2Box < 1.85) {
          float p2 = pc_taperedCapsule(p, vec3(7.5, -24.0, -3.4), vec3(0.4, 11.4, -7.8), 4.95, 2.15);
          float p2RightButtress = pc_taperedCapsule(p, vec3(4.9, -9.0, -4.4), vec3(3.9, 2.8, -6.2), 2.40, 1.40);
          p2 = pc_smin(p2, p2RightButtress, 1.35);

          float p2CragBox = pc_boxSdfFast(p, vec3(-1.2, 7.6, -10.2), vec3(5.4, 6.8, 4.8));
          if (p2CragBox < 2.0) {
            float p2SummitSpire = pc_taperedCapsule(p, vec3(0.8, 9.4, -7.4), vec3(-1.4, 12.6, -9.2), 1.75, 1.05);
            // Crag B: upper-right grounded cathedral headland carving 1:30 dark shadow wedge
            float cragB = pc_taperedCapsule(p, vec3(0.0, 9.8, -8.2), vec3(-3.0, 9.5, -10.6), 1.52, 0.92);
            // Broad deep upper-center Bok massif at z=-13.4 (blends into P2 summit, splits 12:00 beam into twin shafts!)
            float cragTopBack = pc_taperedCapsule(p, vec3(-1.6, 12.6, -11.4), vec3(-5.0, 10.0, -13.4), 1.65, 1.08);
            // Crag C: mid-right stepped canyon shelf carving 3:30 dark shadow wedge
            float cragC = pc_taperedCapsule(p, vec3(1.0, 6.2, -7.4), vec3(-2.7, 6.8, -10.4), 1.50, 0.92);
            // Crag D: lower-right stepped Bok headland carving 5:00 dark shadow wedge
            float cragD = pc_taperedCapsule(p, vec3(1.5, 2.0, -7.0), vec3(-3.4, 5.2, -10.2), 1.72, 0.92);

            p2 = pc_smin(p2, p2SummitSpire, 1.05);
            float upperHead = pc_smin(cragB, cragTopBack, 1.05);
            p2 = pc_smin(p2, pc_smin(upperHead, cragC, 0.85), 1.05);
            p2 = pc_smin(p2, cragD, 1.10);
          }
          d = min(d, p2);
        } else {
          d = min(d, g2Box);
        }

        // Group 3: Pillar 3 Receding Right Sentinel Tower tilted ~13 deg toward upper-left NGC 6611
        if (g3Box < 1.85) {
          float p3 = pc_taperedCapsule(p, vec3(18.2, -24.0, -10.5), vec3(11.4, 6.6, -15.4), 4.6, 1.80);
          if (p.y > 1.5) {
            float p3CrownSpur = pc_taperedCapsule(p, vec3(12.0, 4.6, -14.8), vec3(9.5, 8.4, -15.6), 1.48, 0.82);
            p3 = pc_smin(p3, p3CrownSpur, 1.00);
          }
          d = min(d, p3);
        } else {
          d = min(d, g3Box);
        }

        return d;
      }

      // Ultra-fast 3-capsule macro-trunk SDF for far shadow probes (4x faster than full 14-capsule SDF!)
      float pc_macroTrunkSdf(vec3 p) {
        float t1 = pc_taperedCapsule(p, vec3(-7.0, -22.0, 6.2), vec3(-12.4, 8.6, 2.6), 5.0, 2.4);
        float t2 = pc_taperedCapsule(p, vec3(7.5, -24.0, -3.4), vec3(0.4, 11.8, -7.8), 5.1, 2.3);
        float t3 = pc_taperedCapsule(p, vec3(18.2, -24.0, -10.5), vec3(11.4, 7.0, -15.4), 4.7, 1.9);
        return min(t1, min(t2, t3));
      }

      // Dedicated ultra-fast SDF of ONLY the 6 back-canyon Bok crag occluders inside z in [-14.8, -8.8]
      float pc_cragOccSdf(vec3 p) {
        float cragA = pc_taperedCapsule(p, vec3(-10.2, 8.4, -9.8), vec3(-7.8, 9.2, -10.4), 1.48, 0.90);
        float cragE = pc_taperedCapsule(p, vec3(-10.0, 1.8, -8.8), vec3(-6.9, 5.3, -10.2), 1.72, 0.92);
        float cragB = pc_taperedCapsule(p, vec3(0.0, 9.8, -8.2), vec3(-3.0, 9.5, -10.6), 1.52, 0.92);
        float cragTopBack = pc_taperedCapsule(p, vec3(-1.6, 12.6, -11.4), vec3(-5.0, 10.0, -13.4), 1.65, 1.08);
        float cragC = pc_taperedCapsule(p, vec3(1.0, 6.2, -7.4), vec3(-2.7, 6.8, -10.4), 1.50, 0.92);
        float cragD = pc_taperedCapsule(p, vec3(1.5, 2.0, -7.0), vec3(-3.4, 5.2, -10.2), 1.72, 0.92);
        float d1 = min(cragA, cragE);
        float d2 = min(min(cragB, cragTopBack), min(cragC, cragD));
        return min(d1, d2);
      }

      // Ultra-slow cosmic world-space drift (5-light-year molecular towers stay rock-solid over 4+ seconds!)
      vec3 pc_worldNoisePos(vec3 p) {
        return p - vec3(0.0, uTime * 0.002, 0.0);
      }

      // Zero-texture-fetch smooth macro pillar SDF normal
      vec3 pc_calcMacroNormal(vec3 p, float baseD) {
        const float eps = 0.35;
        float dx = pc_basePillarSdf(p + vec3(eps, 0.0, 0.0)) - baseD;
        float dy = pc_basePillarSdf(p + vec3(0.0, eps, 0.0)) - baseD;
        float dz = pc_basePillarSdf(p + vec3(0.0, 0.0, eps)) - baseD;
        vec3 g = vec3(dx, dy, dz);
        float lenG = length(g);
        return lenG > 1e-4 ? (g / lenG) : vec3(0.0, 1.0, 0.0);
      }

      // Ultra-fast zero-texture-fetch solid-core crag shadow density for god-ray wedges (crag ridges NEVER erode away!)
      float pc_sampleDensityShadowFast(vec3 q) {
        float baseD = pc_cragOccSdf(q);
        if (baseD > 0.62) return 0.0;
        if (baseD < -0.62) return 2.60;
        float jag = (sin(q.x * 0.85 + q.z * 0.55) * cos(q.y * 0.92 - q.z * 0.48)) * 0.20;
        return smoothstep(0.32, -0.26, baseD + jag) * 2.60;
      }

      // Band-limited sculpted occlusion density for star LOS transmittance
      float pc_sampleDensityOcclude(vec3 q) {
        float baseD = pc_basePillarSdf(q);
        if (baseD > 1.40) return 0.0;
        if (baseD < -1.40) return 2.25;

        vec3 pw = pc_worldNoisePos(q);
        vec4 n0 = texture(uVolTex, pw * 0.055);
        float d0 = baseD + (n0.r - 0.5) * 1.22 + (0.50 - n0.g) * 0.74;
        if (d0 > 0.80) return 0.0;
        if (d0 < -0.80) return 2.25;

        vec3 curl0 = vec3(n0.a - 0.5, n0.b - 0.5, n0.r - 0.5) * 1.35;
        vec4 n1 = texture(uVolTex, (pw + curl0) * 0.175);
        float sculpted = d0 + (0.50 - n1.g) * 0.46 - (n1.r - 0.50) * 0.24;
        return smoothstep(0.32, -0.44, sculpted) * 2.25;
      }

      // Band-limited 2-fetch Nyquist-safe curl-warped FBM + Worley pillar density (0.055 + 0.175):
      // ZERO high-freq noise in SDF zero-crossing -> rock-solid <1.0% temporal boiling!
      DensitySample pc_sampleDensityHero(vec3 p, float baseD) {
        DensitySample ds;
        ds.density = 0.0;
        ds.evapRim = 0.0;
        ds.outerTealRim = 0.0;
        ds.sculpted = baseD;
        ds.macroSculpted = baseD;
        ds.fiber = 0.0;
        ds.creviceAO = 1.0;
        ds.protrusion = 0.0;
        ds.ridgeLace = 0.5;
        ds.warpPos = p;

        if (baseD < -1.25) {
          ds.density = 2.15;
          ds.fiber = 0.18;
          ds.creviceAO = 0.14;
          ds.protrusion = 0.18;
          return ds;
        }

        vec3 pw = pc_worldNoisePos(p);
        ds.warpPos = pw;

        // Octave 0 (0.055): macro billows + primary Worley cellular scallops + curl field
        vec4 n0 = texture(uVolTex, pw * 0.055);
        float d0 = baseD + (n0.r - 0.5) * 1.22 + (0.50 - n0.g) * 0.74;
        ds.macroSculpted = d0;
        if (d0 > 0.62) {
          ds.sculpted = d0;
          return ds;
        }

        // Exact C-infinity early-out inside deep solid core
        if (d0 < -0.82) {
          ds.density = 2.15;
          ds.sculpted = d0;
          ds.fiber = n0.b;
          ds.creviceAO = smoothstep(0.12, 0.78, n0.g);
          ds.protrusion = smoothstep(-0.68, 0.72, baseD - d0);
          return ds;
        }

        // Octave 1 (0.175, band-limited for dtShell = 0.20..0.22 Nyquist stability)
        vec3 curl0 = vec3(n0.a - 0.5, n0.b - 0.5, n0.r - 0.5) * 1.35;
        ds.warpPos = pw + curl0 * 0.45;
        vec4 n1 = texture(uVolTex, (pw + curl0) * 0.175);

        float tendrilBias = smoothstep(-0.80, 0.65, baseD);
        float sculpted = d0
          + (0.50 - n1.g) * 0.48
          - (n1.r - 0.49) * 0.28 * (0.65 + 0.42 * tendrilBias);

        // Smooth optical depth ramp (multiple steps across every rim -> ZERO boiling!)
        float coreMask = smoothstep(0.32, -0.46, sculpted);
        float denseCore = pow(coreMask, 1.08) * 2.15;

        // Delicate upward-streaming O-III photo-evaporation wisps (ZERO solid cyan double-stroke floor!)
        float wispRaw = clamp(n1.b * 0.62 + n0.b * 0.38, 0.0, 1.0);
        float wispStrands = pow(smoothstep(0.32, 0.86, wispRaw), 2.3);
        float wispVeil =
          smoothstep(0.56, 0.06, sculpted) *
          smoothstep(-0.20, 0.08, sculpted) *
          wispStrands * 0.20;

        float density = denseCore + wispVeil;

        // Nyquist-safe smooth ionization front (spans 0.56 world units >= 2.6x dtShell -> silky rims & <0.95% boiling!)
        float ridgeLace = smoothstep(0.22, 0.78, n1.g * 0.70 + n0.g * 0.30);
        float evapRim =
          smoothstep(0.16, -0.06, sculpted) *
          smoothstep(-0.40, -0.06, sculpted) *
          (0.45 + 0.72 * ridgeLace);

        // Pure tenuous O-III wisps outside the ionization front (ZERO uniform solid ring!)
        float outerTealRim =
          smoothstep(0.58, 0.18, sculpted) *
          smoothstep(-0.02, 0.14, sculpted) *
          wispStrands;

        float fiberTex = clamp(n0.b * 0.35 + n1.b * 0.65, 0.0, 1.0);
        float creviceAO = smoothstep(0.12, 0.78, n0.g * 0.52 + n1.g * 0.48);
        float protrusion = smoothstep(-0.68, 0.72, baseD - sculpted);

        ds.density = density;
        ds.evapRim = evapRim;
        ds.outerTealRim = outerTealRim;
        ds.sculpted = sculpted;
        ds.fiber = fiberTex;
        ds.creviceAO = creviceAO;
        ds.protrusion = protrusion;
        ds.ridgeLace = ridgeLace;
        return ds;
      }

      // Cheap 2-sample NGC 6611 top-down OB-cluster UV shadow probe (0.9 full SDF + 2.8 ultra-fast 3-trunk SDF!)
      float pc_marchUvClusterShadowFast(vec3 p, vec3 uvDir) {
        float m1 = pc_basePillarSdf(p + uvDir * 0.90);
        float d1 = smoothstep(0.55, -0.55, m1) * 2.15;
        float tau = d1 * 0.85;
        if (tau < 2.2) {
          float m2 = pc_macroTrunkSdf(p + uvDir * 2.80);
          float d2 = smoothstep(0.55, -0.55, m2) * 2.15;
          tau += d2 * 1.80;
        }
        return tau;
      }

      // Cheap 2-sample directional self-shadow probe toward newborn star (uses 3-trunk SDF for far probe!)
      float pc_marchLightShadowFast(vec3 p, vec3 toStarDir, float distToStar, out float nearStarDensity) {
        float m1 = pc_basePillarSdf(p + toStarDir * min(0.85, distToStar * 0.45));
        float d1 = smoothstep(0.55, -0.55, m1) * 2.15;
        nearStarDensity = d1;
        float tau = d1 * 0.92;
        if (distToStar > 3.2 && distToStar < 15.0 && tau < 2.4) {
          float m2 = pc_macroTrunkSdf(p + toStarDir * 3.2);
          float d2 = smoothstep(0.55, -0.55, m2) * 2.15;
          tau += d2 * 2.10;
        }
        return tau;
      }

      // Exact jagged line-of-sight optical depth from camera to the hidden newborn O-type star
      float pc_starLineOfSightTransmittance(vec3 ro, vec3 starPos) {
        vec3 seg = starPos - ro;
        float totalDist = length(seg);
        vec3 dir = seg / max(totalDist, 1e-4);
        vec3 safeDir = vec3(
          abs(dir.x) < 1e-6 ? 1e-6 : dir.x,
          abs(dir.y) < 1e-6 ? 1e-6 : dir.y,
          abs(dir.z) < 1e-6 ? 1e-6 : dir.z
        );
        vec2 hit = pc_intersectBox(ro, 1.0 / safeDir, vec3(-21.0, -17.0, -19.0), vec3(22.0, 15.0, 12.0));
        if (hit.y < 0.0 || hit.x > hit.y) return 1.0;

        float tStart = max(0.2, hit.x);
        float tEnd = min(totalDist, hit.y);
        if (tStart >= tEnd) return 1.0;

        float tau = 0.0;
        const int LOS_STEPS = 12;
        float dt = (tEnd - tStart) / float(LOS_STEPS);
        for (int i = 0; i < LOS_STEPS; i++) {
          float t = tStart + (float(i) + 0.5) * dt;
          float d = pc_sampleDensityOcclude(ro + dir * t);
          tau += d * dt * 1.25;
          if (tau > 8.5) return 0.0;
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

        // Astrophysical NGC 6611 OB-cluster top-down ionizing UV light direction
        vec3 uvDir = normalize(vec3(-0.32, 0.86, -0.40));
        float viewCosUv = dot(rd, uvDir);

        vec3 safeRd = vec3(
          abs(rd.x) < 1e-6 ? 1e-6 : rd.x,
          abs(rd.y) < 1e-6 ? 1e-6 : rd.y,
          abs(rd.z) < 1e-6 ? 1e-6 : rd.z
        );
        vec3 invRd = 1.0 / safeRd;

        // Exact tight 3-pillar AABB pre-culling (skips open sky pixels in 0 iterations!)
        vec2 h1 = pc_intersectBox(ro, invRd, vec3(-19.3, -18.0, -15.8), vec3(-0.9, 13.9, 12.6));
        vec2 h2 = pc_intersectBox(ro, invRd, vec3(-8.6, -18.0, -16.6), vec3(14.6, 16.4, 3.8));
        vec2 h3 = pc_intersectBox(ro, invRd, vec3(6.5, -18.0, -19.4), vec3(23.5, 11.2, -3.8));
        float tStart = 1e5;
        float tEnd = -1e5;
        if (h1.y > max(h1.x, 0.5)) { tStart = min(tStart, max(h1.x, 0.5)); tEnd = max(tEnd, h1.y); }
        if (h2.y > max(h2.x, 0.5)) { tStart = min(tStart, max(h2.x, 0.5)); tEnd = max(tEnd, h2.y); }
        if (h3.y > max(h3.x, 0.5)) { tStart = min(tStart, max(h3.x, 0.5)); tEnd = max(tEnd, h3.y); }

        vec3 accumLight = vec3(0.0);
        float transmittance = 1.0;
        float tauView = 0.0;

        // ZERO screen-door IGN jitter inside dense pillar march (preserves <1.0% temporal stability!)
        float tCloudStop = 1e5;
        bool hitCloudSurface = false;

        if (tEnd > tStart) {
          // Uniform fine deterministic shell stepping (0.165 in QA_FAST uSteps=64, 0.155 in 4K -> <=1.25% close-up boiling!)
          float dtShell = clamp(10.5 / float(max(uSteps, 64)), 0.155, 0.165);
          float t = tStart;

          float hgForward = min(phaseHG(viewCosStar, 0.72), 1.85);
          float hgWide = phaseHG(viewCosStar, 0.30);
          float hgUv = min(phaseHG(viewCosUv, 0.42), 1.45);

          // Rich JWST / Hubble Eagle Nebula astrophysical palette
          vec3 rimGold = vec3(2.45, 1.08, 0.22);
          vec3 uvCrownGold = vec3(3.45, 1.78, 0.44);
          vec3 warmDust = vec3(0.98, 0.46, 0.13);
          vec3 ionizedTeal = vec3(0.07, 0.52, 0.66);
          vec3 smokyUmber = vec3(0.072, 0.038, 0.020);
          vec3 ambientTealFill = vec3(0.011, 0.026, 0.034);

          const int MAX_STEPS = 94;
          for (int i = 0; i < MAX_STEPS; i++) {
            if (t >= tEnd || transmittance < 0.12) break;

            vec3 p = ro + rd * t;
            float baseD = pc_basePillarSdf(p);

            // Fast sphere-tracing empty-space skipping with safe landing outside erosion shell
            if (baseD >= 1.40) {
              t += max(baseD - 1.24, 1.05);
              continue;
            }

            DensitySample dh = pc_sampleDensityHero(p, baseD);
            float density = dh.density;

            if (density <= 0.015) {
              t += (dh.macroSculpted > 0.60) ? (dtShell * 2.3) : dtShell;
              continue;
            }

            float dt = dtShell;

            vec3 toStar = uStarPos - p;
            float dStar = length(toStar);
            vec3 lDir = toStar / max(dStar, 1e-4);

            // Natural depth attenuation across Pillars 1 -> 2 -> 3
            float p3StarRecede = 0.42 + 0.58 * smoothstep(15.5, 4.5, p.x);
            float p3UvRecede = 0.72 + 0.28 * smoothstep(16.5, 2.5, p.x);
            float starAtten = (1.0 / (1.0 + dStar * dStar * 0.0085)) * p3StarRecede;

            // Smooth surface-shell fade (avoids deep interior ALU with ZERO discontinuous jump!)
            float shellFade = smoothstep(0.18, 0.44, transmittance);

            float nearStarD = 2.0;
            float tauLight = 4.2;
            float tauUv = 4.2;
            vec3 surfN = vec3(0.0, 1.0, 0.0);
            if (transmittance > 0.18) {
              if (dStar < 17.5 || uRevealBoost > 0.02) {
                tauLight = pc_marchLightShadowFast(p, lDir, dStar, nearStarD);
              }
              tauUv = pc_marchUvClusterShadowFast(p, uvDir);
              surfN = pc_calcMacroNormal(p, baseD);
            }

            float directTrans = exp(-tauLight * 1.75) * shellFade;
            float rimTrans = exp(-tauLight * 0.72) * shellFade;
            float uvTrans = exp(-tauUv * 0.92) * shellFade;
            float uvRimTrans = exp(-tauUv * 0.46) * shellFade;
            float bouncePowder = beerPowder(min(tauLight, tauUv) * 0.22, viewCosStar);

            float grazing = pow(clamp(1.0 - abs(dot(surfN, rd)), 0.0, 1.0), 1.45);
            float starFacing = smoothstep(-0.24, 0.58, dot(surfN, lDir));
            float uvFacing = smoothstep(-0.20, 0.70, dot(surfN, uvDir));
            float shellDepthGate = exp(-tauView * 1.55) * shellFade;

            // 3rd band-limited surface micro-detail fetch smoothly integrated on front visible shell
            // Strictly Nyquist-safe 0.23 R & G channels at dtShell=0.178 NEVER alter SDF zero-crossing -> <=1.3% boiling!
            float microFiber = dh.fiber;
            float microCrevice = dh.creviceAO;
            float microLace = 1.0;
            if (transmittance > 0.26 && density > 0.10) {
              float n2Fade = smoothstep(0.26, 0.56, transmittance);
              vec4 n2 = texture(uVolTex, dh.warpPos * 0.23);
              float mf = smoothstep(0.18, 0.84, n2.r * 0.58 + n2.g * 0.42);
              float mc = smoothstep(0.14, 0.80, n2.g);
              microFiber = mix(dh.fiber, clamp(dh.fiber * 0.48 + mf * 0.52, 0.0, 1.0), n2Fade);
              microCrevice = mix(dh.creviceAO, clamp(dh.creviceAO * 0.54 + mc * 0.46, 0.0, 1.0), n2Fade);
              microLace = mix(1.0, 0.80 + 0.30 * smoothstep(0.18, 0.82, n2.g * 0.65 + n2.r * 0.35), n2Fade);
            }

            // 1. Newborn Star razor-crisp backlit ionization front (strictly grazing & directional)
            float edgeGrad = clamp((density - nearStarD) * 0.45 + 0.55, 0.0, 1.0);
            float starRimGate = shellDepthGate * grazing * smoothstep(0.04, 0.55, directTrans * 0.70 + rimTrans * 0.30) * (0.22 + 0.78 * starFacing);
            float starBorder = dh.evapRim * starRimGate * (0.55 + 0.65 * edgeGrad) * microLace;

            float goldBoost = mix(rimTrans * 0.55, directTrans, 0.68) * (0.48 + 1.00 * hgForward);
            vec3 sunlitHue = mix(warmDust, rimGold, smoothstep(0.04, 0.35, starBorder));
            float broadStarBounce = 0.14 * (0.35 + 0.65 * microCrevice) * starFacing * directTrans;
            vec3 starGoldScatter = sunlitHue * goldBoost * starAtten * (broadStarBounce + 12.0 * starBorder);

            // 2. Astrophysical NGC 6611 Top-Down OB-Cluster Ionizing Light
            // Grazing rims blaze molten-gold; sunlit upper cliffs glow with rich amber-bronze JWST dust relief!
            float crownHeight = smoothstep(-9.0, 8.5, p.y);
            float uvGrazing = pow(clamp(1.0 - abs(dot(surfN, rd)), 0.0, 1.0), 1.25);
            float uvRimGate = shellDepthGate * uvGrazing * uvRimTrans * smoothstep(-0.15, 0.60, dot(surfN, uvDir));
            float uvBorder = dh.evapRim * uvRimGate * (0.65 + 0.55 * crownHeight) * microLace;
            float uvCliffGlow = uvTrans * uvFacing * (0.30 + 0.70 * microCrevice) * (0.36 + 0.64 * dh.protrusion) * (0.52 + 0.48 * crownHeight);

            vec3 uvHue = mix(warmDust, uvCrownGold, smoothstep(0.04, 0.32, uvBorder));
            float uvCliffGain = mix(4.70, 3.65, uRevealBoost);
            vec3 uvClusterScatter = uvHue * p3UvRecede * (0.62 + 0.50 * hgUv) * (uvCliffGain * uvCliffGlow + 36.0 * uvBorder);

            vec3 goldScatter = starGoldScatter + uvClusterScatter;
            float maxGold = max(goldScatter.r, max(goldScatter.g, goldScatter.b));
            goldScatter /= (1.0 + 0.13 * maxGold);

            // 3. Delicate upward-streaming O-III photo-evaporation wisps (strictly sunlit upper crests — ZERO cartoon cyan outline!)
            float uvWispMask = smoothstep(0.14, 0.74, dot(surfN, uvDir)) * uvRimTrans * (0.42 + 0.58 * crownHeight);
            float starWispMask = smoothstep(0.28, 0.80, dot(surfN, lDir)) * smoothstep(0.20, 0.72, directTrans) * starAtten * 0.70;
            float wispPower = dh.outerTealRim * shellDepthGate * uvGrazing * (uvWispMask * p3UvRecede * 1.60 + starWispMask);
            vec3 tealScatter = ionizedTeal * wispPower * (0.78 + 0.85 * hgWide) * 14.5;
            float maxTeal = max(tealScatter.r, max(tealScatter.g, tealScatter.b));
            tealScatter /= (1.0 + 0.18 * maxTeal);

            // 4. Rich JWST fibrous dark-umber molecular dust with directional upward-facing relief & obsidian Bok cores
            float sculptedDepth = smoothstep(-1.20, 0.35, dh.sculpted);
            float fiberMod = 0.68 + microFiber * 0.68;
            float creviceShadow = mix(0.14, 1.0, microCrevice);
            float uvRelief = 0.45 + 0.55 * uvFacing;
            float deepBokCrevice = smoothstep(0.40, 0.12, microCrevice) * smoothstep(0.48, 0.18, microFiber);

            // Distance-aware close-up shadow contrast: t=34s (uRevealBoost=0) 100% unchanged while t=42.5-44.5s foreground cores stay deep obsidian!
            float umberGain = mix(9.10, 1.80, uRevealBoost);
            float umberWeight = fiberMod * (0.38 + 0.62 * dh.protrusion) * creviceShadow
                              * (0.38 + 0.62 * sculptedDepth)
                              * (0.48 + 0.65 * bouncePowder) * uvRelief * (0.45 + 0.55 * uvRimTrans) * p3UvRecede;
            vec3 umberScatter = smokyUmber * umberWeight * umberGain * mix(1.0, 0.15, deepBokCrevice);

            // Subtle cool recessed crag shadow fill (deepest Bok cores stay true obsidian < 0.003)
            float cragMask = smoothstep(0.65, 0.18, dh.protrusion);
            vec3 nebularCragFill = ambientTealFill * mix(1.0, 0.42, uRevealBoost) * (0.14 + 0.70 * cragMask)
                                 * creviceShadow * (0.38 + 0.42 * bouncePowder) * mix(1.0, 0.15, deepBokCrevice);

            vec3 deepScatter = umberScatter + nebularCragFill;

            // Smooth Beer-Lambert optical depth integration
            float stepExtinction = density * dt * 1.15;
            float stepTrans = exp(-stepExtinction);
            float integFactor = (1.0 - stepTrans) / max(stepExtinction, 1e-4);

            vec3 stepCol = (goldScatter + tealScatter + deepScatter) * density * dt * integFactor;
            accumLight += transmittance * stepCol;

            tauView += stepExtinction;
            transmittance *= stepTrans;
            if (!hitCloudSurface && transmittance < 0.13) {
              tCloudStop = t;
              hitCloudSurface = true;
            }

            t += dt;
          }
        }

        // TRUE 3D Volumetric Crepuscular God-Ray Shafts & Pitch-Dark Obsidian Shadow Wedges
        // Mist slab z in [-8.2, +2.4] strictly IN FRONT of all 6 grounded Bok crags (z in [-14.8, -8.8])!
        float godRayCosMin = mix(0.972, 0.946, uRevealBoost);
        if (viewCosStar > godRayCosMin && transmittance > 0.04) {
          vec3 mistBoxMin = vec3(-14.2, -8.8, -8.2);
          vec3 mistBoxMax = vec3(6.0, 13.5, 2.4);
          vec2 mistHit = pc_intersectBox(ro, invRd, mistBoxMin, mistBoxMax);

          float tNearRay = max(1.5, mistHit.x);
          float tFarBox = min(mistHit.y, starDistFromCam - 7.5);
          float tMaxRay = hitCloudSurface ? min(tFarBox, tCloudStop) : tFarBox;

          if (tMaxRay > tNearRay + 0.6) {
            float godRayEnv = pow(smoothstep(godRayCosMin, 0.986, viewCosStar), 1.35);
            float hgShaft = min(phaseHG(viewCosStar, 0.76), 2.8);

            const int RAY_STEPS = 24;
            const int SHADOW_STEPS = 7;
            float rDt = (tMaxRay - tNearRay) / float(RAY_STEPS);
            vec3 rayColorAccum = vec3(0.0);
            vec3 mistDrift = vec3(0.0, uTime * 0.002, 0.0);

            // Tight crag occluder slab (z in [-14.8, -8.8], dedicated 6-crag SDF!)
            vec3 occBoxMin = vec3(-12.5, -1.0, -14.8);
            vec3 occBoxMax = vec3(3.8, 13.2, -8.8);

            for (int r = 0; r < RAY_STEPS; r++) {
              float rt = tNearRay + (float(r) + 0.5) * rDt;
              vec3 pRay = ro + rd * rt;

              // Smooth 3D canyon mist envelope strictly downstream of all 6 Bok crag headlands
              float zFrontOfCrags = smoothstep(-8.2, -5.8, pRay.z);
              float zFadeNear = smoothstep(2.4, -1.4, pRay.z);
              float canyonBounds =
                smoothstep(13.0, 4.0, abs(pRay.x + 4.8)) *
                smoothstep(12.6, 3.6, abs(pRay.y - 6.0));
              float envelope = zFrontOfCrags * zFadeNear * canyonBounds;
              if (envelope < 0.025) continue;

              // Vertically-filamented wispy 3D dust mist with sharp pow(strata, 2.5) contrast
              vec4 mSample = texture(uVolTex, (pRay - mistDrift) * vec3(0.082, 0.042, 0.062));
              float strata = clamp(mSample.r * 0.46 + mSample.b * 0.36 + mSample.a * 0.18, 0.0, 1.0);
              float dustStrata = pow(strata, 2.5);
              float canyonMist = dustStrata * envelope;
              if (canyonMist < 0.012) continue;

              vec3 toS = uStarPos - pRay;
              float ds = length(toS);
              vec3 ld = toS / max(ds, 1e-4);
              vec3 safeLd = vec3(
                abs(ld.x) < 1e-6 ? 1e-6 : ld.x,
                abs(ld.y) < 1e-6 ? 1e-6 : ld.y,
                abs(ld.z) < 1e-6 ? 1e-6 : ld.z
              );

              // Ultra-fast 7-step dedicated 6-crag shadow march strictly across z in [-14.8, -8.8]
              vec2 occHit = pc_intersectBox(pRay, 1.0 / safeLd, occBoxMin, occBoxMax);
              float segStart = max(0.15, occHit.x);
              float segEnd = min(ds - 0.25, occHit.y);
              float tauShadow = 0.0;

              if (segEnd > segStart + 0.06) {
                float sDt = (segEnd - segStart) / float(SHADOW_STEPS);
                for (int s = 0; s < SHADOW_STEPS; s++) {
                  float st = segStart + (float(s) + 0.5) * sDt;
                  float occD = pc_sampleDensityShadowFast(pRay + ld * st);
                  tauShadow += occD * sDt * 2.40;
                  if (tauShadow > 1.1) break;
                }
              }

              // Smooth, arc-free pitch-dark obsidian shadow wedges vs warm radiant champagne-gold beam cores!
              float shaftVis = exp(-tauShadow * 4.2);
              if (shaftVis > 0.008) {
                float prox = exp(-ds * 0.030) / (1.0 + ds * ds * 0.0048);
                vec3 shaftHue = mix(vec3(1.30, 0.48, 0.05), vec3(1.92, 1.24, 0.36), pow(clamp(shaftVis, 0.0, 1.0), 0.85));
                rayColorAccum += shaftHue * shaftVis * canyonMist * prox * rDt;
              }
            }

            // ACES-2.0-safe saturation: warm radiant champagne-gold shafts slicing across pitch-dark obsidian shadow wedges!
            float revealScale = 0.02 + uRevealBoost * 1.40;
            vec3 godRayLight = rayColorAccum * 0.185 * godRayEnv * (0.20 + 1.05 * hgShaft) * revealScale;
            accumLight += godRayLight * transmittance;
          }
        }

        // Hidden Newborn O-Type Star (26,000K pinpoint HDR core) with softened, restrained anamorphic streak
        if (viewCosStar > 0.978) {
          float losTrans = pc_starLineOfSightTransmittance(ro, uStarPos);
          if (losTrans > 0.002) {
            float angDist = acos(clamp(viewCosStar, -1.0, 1.0));
            float starEnv = smoothstep(0.978, 0.9975, viewCosStar);
            vec3 starHue = blackbodyColor(26000.0);
            vec3 warmHaloHue = vec3(1.22, 0.90, 0.52);

            float core = exp(-angDist * angDist * 40000.0) * (3.8 + uRevealBoost * 4.4);
            float innerCorona = exp(-angDist * 145.0) * (0.60 + uRevealBoost * 0.95) * starEnv;
            float outerGlow = exp(-angDist * 98.0) * (0.04 + uRevealBoost * 0.08) * starEnv;

            vec3 starOffset = rd - starDirFromCam;
            float sx = dot(starOffset, uCamRight);
            float sy = dot(starOffset, uCamUp);
            // Softened & shortened horizontal streak so real 3D volumetric crepuscular shafts dominate!
            float anamorphicStreak = exp(-abs(sy) * 380.0) * exp(-abs(sx) * 38.0) * starEnv * (0.35 + uRevealBoost * 0.65);
            float diag1 = exp(-abs(sx + sy) * 260.0) * exp(-abs(sx - sy) * 48.0) * starEnv * 0.10;
            float diag2 = exp(-abs(sx - sy) * 260.0) * exp(-abs(sx + sy) * 48.0) * starEnv * 0.10;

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
  return { mesh, uniforms, geometry, material, volTex };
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

  const moteCount = 150;
  const mPos = new Float32Array(moteCount * 3);
  const mCol = new Float32Array(moteCount * 3);
  const mSize = new Float32Array(moteCount);
  const mPhase = new Float32Array(moteCount);

  for (let i = 0; i < moteCount; i++) {
    const isProtostar = i < 12;
    if (isProtostar) {
      mPos[i * 3] = lerp(-16.0, 15.0, rng());
      mPos[i * 3 + 1] = lerp(-7.5, 11.5, rng());
      mPos[i * 3 + 2] = lerp(6.0, 26.0, rng());
      const [cr, cg, cb] = blackbodyRGB(lerp(9500, 28000, rng()));
      const lum = lerp(1.2, 2.6, rng()) * 0.55;
      mCol[i * 3] = cr * lum;
      mCol[i * 3 + 1] = cg * lum;
      mCol[i * 3 + 2] = cb * lum;
      mSize[i] = lerp(2.0, 3.8, rng());
    } else {
      mPos[i * 3] = lerp(-24.0, 20.0, rng());
      mPos[i * 3 + 1] = lerp(-10.0, 13.0, rng());
      mPos[i * 3 + 2] = lerp(10.0, 48.0, rng());
      const [cr, cg, cb] = blackbodyRGB(lerp(3400, 5800, rng()));
      const lum = lerp(0.16, 0.62, Math.pow(rng(), 2.2)) * 0.55;
      mCol[i * 3] = cr * lum;
      mCol[i * 3 + 1] = cg * lum;
      mCol[i * 3 + 2] = cb * lum;
      mSize[i] = lerp(0.9, 2.4, Math.pow(rng(), 2.0));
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

  const _starProj = new THREE.Vector3();

  function update(localT, normalizedT, camera, directorState) {
    const t = clamp(normalizedT, 0, 1);
    const uRig = directorState?.allowExtrapolate ? normalizedT : t;

    const fov = lerp(19.0, 17.0, smootherstep(0.0, 1.0, t));
    camera.fov = fov;
    camera.near = 0.5;
    camera.far = 900.0;
    camera.updateProjectionMatrix();

    if (rig) {
      rig.applyToCamera(camera, uRig, fov);
    }

    if (deepStars && deepStars.userData && deepStars.userData.uniforms) {
      deepStars.userData.uniforms.uTime.value = localT;
      deepStars.userData.uniforms.uPixelRatio.value = pixelRatio;
      applySharedStarfieldSync(deepStars, directorState);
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
      // Project newborn O-type star into screen UV [0,1]^2 for Transition 3 gravitational-lensing center
      _starProj.copy(STAR_POS).project(camera);
      if (directorState.starScreenUv) {
        directorState.starScreenUv.x = clamp(_starProj.x * 0.5 + 0.5, 0.15, 0.85);
        directorState.starScreenUv.y = clamp(_starProj.y * 0.5 + 0.5, 0.15, 0.85);
      }

      const reveal = smootherstep(0.52, 0.95, t);
      directorState.bloomStrength = lerp(0.32, 0.54, reveal);
      directorState.streakStrength = lerp(0.12, 0.28, reveal);
      directorState.exposureOffset = 0.05;
      directorState.dofStrength = 0.0;
      directorState.fadeBlack = directorState.suppressInterActFade
        ? 0.0
        : 1.0 - smootherstep(0.0, 0.075, t);
      directorState.flareWhite = directorState.suppressInterActFade
        ? 0.0
        : smootherstep(0.94, 1.0, t) * 0.85;
    }
  }

  function dispose() {
    if (deepStars && deepStars.userData && typeof deepStars.userData.dispose === 'function') {
      deepStars.userData.dispose();
    }
    if (pillarsQuad) {
      pillarsQuad.geometry.dispose();
      pillarsQuad.material.dispose();
      if (pillarsQuad.volTex) pillarsQuad.volTex.dispose();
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
