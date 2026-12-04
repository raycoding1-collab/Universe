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
  GLSL_NOISE,
} from '../shaders/common.glsl.js';
import { createDeepStarfield } from '../shaders/starfield.glsl.js';
import { applySharedStarfieldSync } from '../transitions.js';

const SPIRAL_A = 2.85;
const SPIRAL_R0 = 5.5;

function spiralAngle(r, armOffset) {
  return SPIRAL_A * Math.log(Math.max(r, 1.0) / SPIRAL_R0) + armOffset;
}

/**
 * True 3D oblate volumetric golden de Vaucouleurs bulge glow (NOT a flat 2D billboard).
 * HDR-calibrated so the warm golden core shines radiantly behind crisp dark dust lanes.
 */
function createGalacticBulgeGlow() {
  const group = new THREE.Group();
  const sphereGeo = new THREE.IcosahedronGeometry(1.0, 4);

  const uniforms = {
    uTime: { value: 0 },
  };

  const makeMat = (coreColor, outerColor, power, strength, scaleVec) =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: uniforms.uTime,
        uCoreColor: { value: new THREE.Vector3(...coreColor) },
        uOuterColor: { value: new THREE.Vector3(...outerColor) },
        uPower: { value: power },
        uStrength: { value: strength },
        uScale: { value: new THREE.Vector3(...scaleVec) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;

        void main() {
          vLocalPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uCoreColor;
        uniform vec3 uOuterColor;
        uniform float uPower;
        uniform float uStrength;
        uniform vec3 uScale;

        varying vec3 vLocalPos;

        void main() {
          // Exact affine-invariant silhouette Fresnel in unit-sphere local space:
          // ndv is IDENTICALLY 0.0 along the entire geometric silhouette of the oblate ellipsoid!
          vec3 localCam = cameraPosition / uScale;
          vec3 localView = normalize(localCam - vLocalPos);
          float ndv = clamp(abs(dot(normalize(vLocalPos), localView)), 0.0, 1.0);

          float edgeFade = smoothstep(0.08, 0.58, ndv);
          float profile = pow(ndv, uPower) * edgeFade;
          float inner = pow(ndv, uPower * 1.65);
          vec3 col = mix(uOuterColor, uCoreColor, inner);
          float alpha = profile * uStrength;

          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
    });

  // Flattened oblate outer shell (scale.y / scale.x = 0.20) with exact unit-sphere Fresnel decay:
  // melts seamlessly into the starry spiral disk with ZERO visible elliptical shell border!
  const outerScale = [34.0, 6.8, 34.0];
  const outerMat = makeMat([2.30, 1.52, 0.70], [0.92, 0.50, 0.19], 5.2, 0.96, outerScale);
  const outerBulge = new THREE.Mesh(sphereGeo, outerMat);
  outerBulge.scale.set(...outerScale);
  outerBulge.renderOrder = 2;
  group.add(outerBulge);

  const innerScale = [15.0, 3.8, 15.0];
  const innerMat = makeMat([3.10, 2.06, 0.96], [1.98, 1.26, 0.56], 6.0, 1.18, innerScale);
  const innerBulge = new THREE.Mesh(sphereGeo, innerMat);
  innerBulge.scale.set(...innerScale);
  innerBulge.renderOrder = 2;
  group.add(innerBulge);

  return { group, uniforms, geometry: sphereGeo, materials: [outerMat, innerMat] };
}

/**
 * Luminous Unresolved Spiral-Arm Starlight Disk:
 * Warm amber-gold inner arms transitioning seamlessly into radiant young O/B blue-white
 * outer spiral ridges, with flocculent FBM texture and dark inter-arm lanes.
 */
function createSpiralDiffuseGlow() {
  const geo = new THREE.RingGeometry(2.0, 96.0, 160, 24);
  geo.rotateX(-Math.PI / 2);

  const uniforms = {
    uTime: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_MATH}
      ${GLSL_NOISE}

      uniform float uTime;
      varying vec3 vLocalPos;

      void main() {
        float r = length(vLocalPos.xz);
        float theta = atan(vLocalPos.z, vLocalPos.x) - uTime * (0.042 / (1.0 + r * 0.055));

        float logPhase = 2.85 * log(max(r, 1.0) / 5.5);
        float arm2 = cos(2.0 * (theta - logPhase));
        // Broad luminous spiral arm shoulders + crisp O/B shock spine
        float armShoulder = pow(clamp(arm2 * 0.5 + 0.5, 0.0, 1.0), 2.3);
        float armSpine = pow(clamp(arm2 * 0.5 + 0.5, 0.0, 1.0), 5.2) * 0.55;
        float armRidge = armShoulder + armSpine;

        // Dual feathery secondary spiral spurs branching organically between the main arms
        float spurPhaseA = 3.35 * log(max(r, 1.0) / 5.5) + 1.45;
        float spurPhaseB = 2.35 * log(max(r, 1.0) / 5.5) - 1.05;
        float spurA = pow(clamp(cos(2.0 * (theta - spurPhaseA)) * 0.5 + 0.5, 0.0, 1.0), 3.8) * 0.44;
        float spurB = pow(clamp(cos(2.0 * (theta - spurPhaseB)) * 0.5 + 0.5, 0.0, 1.0), 4.2) * 0.32;

        // Flocculent interstellar starlight variation + wispy feather breakup
        float n = fbm3(vec3(vLocalPos.xz * 0.058, 1.7)) * 0.5 + 0.5;
        float fine = ridgedFbm3(vec3(vLocalPos.xz * 0.125, 4.3));
        float radialEnv = smoothstep(2.4, 11.5, r) * smoothstep(95.5, 28.0, r);

        // Lush unresolved milky golden-to-sapphire inter-arm starlight sheet (Hubble M51 / Andromeda feel)
        float interArmHaze = exp(-r * 0.021) * (0.28 + 0.24 * n) * radialEnv;
        float armGlow = (armRidge * (0.48 + 0.65 * n + 0.28 * fine)
                      + (spurA + spurB) * (0.35 + 0.85 * fine)) * radialEnv;

        // Warm champagne-gold inner disk transitioning to radiant young O/B sapphire outer arms
        vec3 warmInner = vec3(1.62, 1.06, 0.50);
        vec3 blueArm = vec3(0.46, 0.77, 1.50);
        vec3 armCol = mix(warmInner, blueArm, smoothstep(13.0, 44.0, r));

        vec3 milkyGold = vec3(1.26, 0.88, 0.48);
        vec3 milkySapphire = vec3(0.38, 0.64, 1.22);
        vec3 hazeCol = mix(milkyGold, milkySapphire, smoothstep(16.0, 56.0, r));

        vec3 finalCol = armCol * (armGlow * 0.40) + hazeCol * (interArmHaze * 0.54);
        float alpha = clamp(armGlow * 0.40 + interArmHaze * 0.54, 0.0, 1.0);
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  return { mesh, uniforms, geometry: geo, material: mat };
}

/**
 * 160,000+ Procedural Spiral Galaxy Stars via Density Wave Theory:
 * - ~25% Central Oblate Bulge (de Vaucouleurs profile, warm 3,100K–5,200K)
 * - ~68% Logarithmic Spiral Arms & Disk (young O/B blue-white shock ridges + older F/G/K disk)
 * - ~7%  Sparse Ruby H-II Star-Forming Knots (deep H-alpha crimson [1.15, 0.14, 0.10], zero magenta)
 */
function createGrandDesignSpiralStars(seed, targetCount) {
  const rng = createRng(seed + 211);
  const count = Math.max(160000, targetCount);

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const radii = new Float32Array(count);

  const gauss = () => {
    const u1 = Math.max(1e-6, rng());
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(6.2831853 * rng());
  };

  const bulgeCount = Math.floor(count * 0.25);
  const spiralEnd = Math.floor(count * 0.93);

  const hiiKnots = [];
  for (let k = 0; k < 62; k++) {
    const arm = k % 2;
    const r = lerp(13.0, 76.0, Math.pow(rng(), 0.85));
    const baseTheta = spiralAngle(r, arm * Math.PI);
    const theta = baseTheta + (rng() - 0.45) * 0.12;
    hiiKnots.push({
      x: Math.cos(theta) * r,
      y: (rng() - 0.5) * 0.75,
      z: Math.sin(theta) * r,
      r,
      radius: lerp(0.85, 2.2, rng()),
    });
  }

  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    let r = 0;
    let cr = 1;
    let cg = 1;
    let cb = 1;
    let lum = 1.0;
    let ptSize = 1.4;

    if (i < bulgeCount) {
      const u = rng();
      r = Math.pow(u, 2.15) * 24.5;
      const theta = rng() * Math.PI * 2;
      const cosPhi = rng() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));

      const barStretch = 1.0 + 0.22 * Math.exp(-r / 12.0);
      const bx = r * sinPhi * Math.cos(theta) * barStretch;
      const bz = r * sinPhi * Math.sin(theta) / Math.sqrt(barStretch);
      const barAng = 0.42;
      x = bx * Math.cos(barAng) - bz * Math.sin(barAng);
      z = bx * Math.sin(barAng) + bz * Math.cos(barAng);
      y = r * cosPhi * (0.30 * Math.exp(-r / 22.0) + 0.10);

      const tempK = lerp(3200, 5400, Math.pow(rng(), 0.82));
      [cr, cg, cb] = blackbodyRGB(tempK);
      lum = lerp(1.05, 3.25, Math.pow(rng(), 1.65)) * (1.28 - 0.42 * (r / 24.5));
      ptSize = lerp(1.1, 3.1, Math.pow(rng(), 2.6));
    } else if (i < spiralEnd) {
      const popRoll = rng();
      const isInterArmSheet = popRoll < 0.20;
      const isSpur = !isInterArmSheet && popRoll < 0.42;
      const armIdx = rng() < 0.5 ? 0 : 1;

      r = 6.5 + Math.pow(rng(), 0.80) * 88.0;
      let theta;
      let isRidgeOB = false;
      let dTheta = 0;

      if (isInterArmSheet) {
        // Lush milky inter-arm disk stars giving authentic Hubble M51 / Andromeda density
        theta = rng() * Math.PI * 2;
      } else if (isSpur) {
        // Feathered secondary spiral spurs branching off main arms at two pitch angles
        const branchA = rng() < 0.58;
        const spurPitch = branchA
          ? (3.35 * Math.log(Math.max(r, 1.0) / SPIRAL_R0) + armIdx * Math.PI + 1.45)
          : (2.35 * Math.log(Math.max(r, 1.0) / SPIRAL_R0) + armIdx * Math.PI - 1.05);
        dTheta = gauss() * (0.20 + 0.14 * (r / 90.0));
        theta = spurPitch + dTheta;
      } else {
        const baseTheta = spiralAngle(r, armIdx * Math.PI);
        isRidgeOB = rng() < 0.52;
        if (isRidgeOB) {
          const gVal = gauss();
          dTheta = gVal * (0.11 + 0.08 * (r / 90.0)) + Math.abs(gVal) * 0.048;
        } else {
          dTheta = gauss() * (0.38 + 0.22 * (r / 90.0));
        }
        theta = baseTheta + dTheta;
      }

      x = Math.cos(theta) * r;
      z = Math.sin(theta) * r;

      const scaleH = isRidgeOB
        ? (0.42 + 0.30 * (r / 90.0))
        : (1.15 * Math.exp(-r / 55.0) + 0.50);
      y = gauss() * scaleH;

      let tempK;
      if (isRidgeOB) {
        tempK = lerp(12000, 28000, Math.pow(rng(), 0.72));
        lum = lerp(1.45, 3.95, Math.pow(rng(), 1.8));
        ptSize = lerp(1.2, 3.8, Math.pow(rng(), 2.4));
      } else if (isSpur && Math.abs(dTheta) < 0.22 && rng() < 0.55) {
        tempK = lerp(8200, 16500, rng());
        lum = lerp(0.85, 2.35, Math.pow(rng(), 1.95));
        ptSize = lerp(1.05, 2.9, Math.pow(rng(), 2.5));
      } else if (isInterArmSheet) {
        tempK = lerp(4300, 8600, Math.pow(rng(), 1.15));
        lum = lerp(0.45, 1.45, Math.pow(rng(), 2.1));
        ptSize = lerp(0.95, 2.35, Math.pow(rng(), 2.7));
      } else if (Math.abs(dTheta) < 0.24 && rng() < 0.48) {
        tempK = lerp(7400, 13000, rng());
        lum = lerp(0.95, 2.55, Math.pow(rng(), 2.0));
        ptSize = lerp(1.1, 2.9, Math.pow(rng(), 2.6));
      } else {
        tempK = lerp(4400, 6800, rng());
        lum = lerp(0.55, 1.95, Math.pow(rng(), 2.2));
        ptSize = lerp(1.0, 2.5, Math.pow(rng(), 2.9));
      }
      [cr, cg, cb] = blackbodyRGB(tempK);

      const edgeFade = 1.0 - smoothstep(76.0, 95.0, r);
      lum *= 0.38 + 0.62 * edgeFade;
    } else {
      // Sparse deep ruby H-II star-forming knots (H-alpha 656.3nm crimson — NEVER magenta!)
      const knot = hiiKnots[Math.floor(rng() * hiiKnots.length)];
      const spread = knot.radius * (0.32 + 0.65 * Math.pow(rng(), 0.7));
      x = knot.x + gauss() * spread;
      y = knot.y + gauss() * (spread * 0.30);
      z = knot.z + gauss() * spread;
      r = Math.hypot(x, z);

      if (rng() < 0.16) {
        [cr, cg, cb] = blackbodyRGB(lerp(22000, 32000, rng()));
        lum = lerp(1.8, 3.4, rng());
        ptSize = lerp(1.4, 3.2, rng());
      } else {
        cr = 1.15;
        cg = lerp(0.11, 0.17, rng());
        cb = lerp(0.08, 0.12, rng());
        lum = lerp(0.95, 2.55, Math.pow(rng(), 1.55));
        ptSize = lerp(1.5, 4.2, Math.pow(rng(), 1.95));
      }
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    colors[i * 3] = cr * lum;
    colors[i * 3 + 1] = cg * lum;
    colors[i * 3 + 2] = cb * lum;

    sizes[i] = ptSize;
    radii[i] = r;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aRadius;

      uniform float uTime;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vEnergy;

      void main() {
        float ang = uTime * (0.042 / (1.0 + aRadius * 0.055));
        float ca = cos(ang);
        float sa = sin(ang);
        vec3 p = vec3(
          ca * position.x - sa * position.z,
          position.y,
          sa * position.x + ca * position.z
        );

        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        float dist = max(1.2, -mvPosition.z);

        // Sub-pixel anti-aliased size clamping with area-energy conservation (zero shimmer)
        float rawSize = aSize * uPixelRatio * (136.0 / dist);
        float clampedSize = clamp(rawSize, 1.15 * uPixelRatio, 7.6 * uPixelRatio);
        float ratio = clamp(rawSize / max(clampedSize, 0.001), 0.16, 1.0);

        float nearFade = smoothstep(2.0, 7.5, dist);
        vColor = aColor * nearFade;
        vEnergy = ratio * ratio;

        gl_PointSize = clampedSize;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vEnergy;

      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        if (r2 > 1.0) discard;

        float core = exp(-r2 * 10.0) * 0.94;
        float halo = exp(-r2 * 2.5) * 0.26 * (1.0 - r2);
        float intensity = (core + halo) * vEnergy;

        gl_FragColor = vec4(vColor * intensity, intensity);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.renderOrder = 4;
  points.frustumCulled = false;
  return { points, uniforms, geometry, material };
}

/**
 * Sleek, Narrow OPAQUE Dark Carbonaceous Dust Lanes (Twisted 3D Volumetric Ribbons)
 * Woven tightly along the INNER concave edge of the spiral arms and carving cleanly
 * across the golden core — PURE dark carbonaceous absorber (ZERO orange rim outlines!).
 */
function createCarbonaceousDustRibbons(seed) {
  const rng = createRng(seed + 241);
  const positions = [];
  const uvs = [];
  const indices = [];
  let vertOffset = 0;

  const addRibbon = (rStart, rEnd, armOffset, thetaShift, widthScale, heightTilt, segs) => {
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = lerp(rStart, rEnd, t);
      const theta = spiralAngle(r, armOffset) + thetaShift;

      const cx = Math.cos(theta) * r;
      const cz = Math.sin(theta) * r;
      const cy = Math.sin(t * 8.5 + armOffset) * 0.35;

      const radX = Math.cos(theta);
      const radZ = Math.sin(theta);
      const halfW = widthScale * (0.55 + 0.55 * Math.sin(t * Math.PI)) * (1.0 + r * 0.018);
      const halfH = heightTilt * (0.65 + 0.45 * Math.sin(t * Math.PI));

      positions.push(cx - radX * halfW, cy - halfH, cz - radZ * halfW);
      uvs.push(t, 0.0);

      positions.push(cx + radX * halfW, cy + halfH, cz + radZ * halfW);
      uvs.push(t, 1.0);
    }

    for (let s = 0; s < segs; s++) {
      const a = vertOffset + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
    vertOffset += (segs + 1) * 2;
  };

  const addFeatheredSpur = (rStart, rEnd, armOffset, thetaStart, thetaDrift, widthScale, heightTilt, segs) => {
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = lerp(rStart, rEnd, t);
      const theta = spiralAngle(r, armOffset) + thetaStart + thetaDrift * Math.pow(t, 1.15);

      const cx = Math.cos(theta) * r;
      const cz = Math.sin(theta) * r;
      const cy = Math.sin(t * 7.0 + armOffset) * 0.28;

      const radX = Math.cos(theta);
      const radZ = Math.sin(theta);
      const halfW = widthScale * Math.sin(t * Math.PI) * (0.85 + r * 0.014);
      const halfH = heightTilt * (0.55 + 0.45 * Math.sin(t * Math.PI));

      positions.push(cx - radX * halfW, cy - halfH, cz - radZ * halfW);
      uvs.push(t, 0.0);

      positions.push(cx + radX * halfW, cy + halfH, cz + radZ * halfW);
      uvs.push(t, 1.0);
    }

    for (let s = 0; s < segs; s++) {
      const a = vertOffset + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
    vertOffset += (segs + 1) * 2;
  };

  for (let arm = 0; arm < 2; arm++) {
    const off = arm * Math.PI;
    // Sleek, rich inner concave dark dust filament
    addRibbon(6.2, 85.0, off, -0.14, 1.45, 0.78, 108);
    // Feathered secondary dark dust tendrils branching outward off the main concave shock lane
    for (let sp = 0; sp < 6; sp++) {
      const r0 = lerp(11.5, 56.0, sp / 5.4 + rng() * 0.08);
      const r1 = r0 + lerp(11.0, 22.0, rng());
      const drift = lerp(0.18, 0.42, rng());
      addFeatheredSpur(r0, r1, off, -0.12, drift, lerp(0.72, 1.12, rng()), 0.46, 32);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  const uniforms = {
    uTime: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        float r = length(position.xz);
        float ang = uTime * (0.042 / (1.0 + r * 0.055));
        float ca = cos(ang);
        float sa = sin(ang);
        vec3 p = vec3(
          ca * position.x - sa * position.z,
          position.y,
          sa * position.x + ca * position.z
        );
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_MATH}
      ${GLSL_NOISE}

      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        float across = pow(sin(vUv.y * PI), 1.35);
        float ends = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.88, vUv.x);

        vec3 nCoord = vec3(vWorldPos.xz * 0.13, vWorldPos.y * 0.42);
        float f = fbm3(nCoord) * 0.5 + 0.5;
        float fine = ridgedFbm3(nCoord * 2.1 + vec3(4.2, 1.9, 7.1));

        float density = across * ends * smoothstep(0.22, 0.76, f * 0.65 + fine * 0.45);
        float alpha = clamp(density * 0.90, 0.0, 0.92);
        if (alpha < 0.01) discard;

        // Pure dark carbonaceous absorber — ZERO orange outline artifacts!
        gl_FragColor = vec4(vec3(0.004, 0.003, 0.0025), alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  return { mesh, uniforms, geometry, material };
}

/**
 * 3,800 Refined Dark Carbonaceous Dust Cloudlets strictly constrained to the narrow
 * inner concave spiral shock lanes (ZERO z>0 bulge blanket, ZERO bright per-sprite rim rings!).
 * Pure smooth Gaussian/FBM absorptive attenuation tapering monotonically to 0.0 at edges.
 */
function createDarkDustCloudlets(seed) {
  const rng = createRng(seed + 263);
  const count = 4400;

  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const seeds = new Float32Array(count);
  const opacities = new Float32Array(count);
  const radii = new Float32Array(count);

  const gauss = () => {
    const u1 = Math.max(1e-6, rng());
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(6.2831853 * rng());
  };

  for (let i = 0; i < count; i++) {
    const arm = i % 2;
    const isFeatherTendril = i >= count * 0.76;
    const r = 7.5 + Math.pow(rng(), 0.78) * 78.0;
    let theta;
    if (isFeatherTendril) {
      // Feathered carbonaceous dust tendrils branching gently outward into bright spiral arms
      const branchOut = Math.pow(rng(), 1.35) * 0.34;
      theta = spiralAngle(r, arm * Math.PI) - 0.12 + branchOut + gauss() * 0.055;
    } else {
      // Strictly constrained to the narrow inner concave spiral dust shock lane
      theta = spiralAngle(r, arm * Math.PI) - 0.14 + gauss() * 0.042;
    }
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;
    const y = gauss() * (0.45 + 0.22 * (r / 80.0));

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    sizes[i] = lerp(isFeatherTendril ? 1.15 : 1.4, isFeatherTendril ? 2.6 : 3.4, Math.pow(rng(), 1.5)) * (0.75 + 0.35 * (r / 80.0));
    seeds[i] = rng();
    opacities[i] = isFeatherTendril ? lerp(0.36, 0.58, rng()) : lerp(0.52, 0.76, rng());
    radii[i] = r;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aOpacity', new THREE.BufferAttribute(opacities, 1));
  geometry.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aSeed;
      attribute float aOpacity;
      attribute float aRadius;

      uniform float uTime;
      uniform float uPixelRatio;

      varying float vSeed;
      varying float vOpacity;

      void main() {
        float ang = uTime * (0.042 / (1.0 + aRadius * 0.055));
        float ca = cos(ang);
        float sa = sin(ang);
        vec3 p = vec3(
          ca * position.x - sa * position.z,
          position.y,
          sa * position.x + ca * position.z
        );

        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        float dist = max(1.5, -mvPosition.z);

        vSeed = aSeed;
        vOpacity = aOpacity * smoothstep(2.5, 9.5, dist);

        gl_PointSize = clamp(aSize * uPixelRatio * (340.0 / dist), 2.5 * uPixelRatio, 72.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vSeed;
      varying float vOpacity;

      float dc_hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float dc_noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = dc_hash(i);
        float b = dc_hash(i + vec2(1.0, 0.0));
        float c = dc_hash(i + vec2(0.0, 1.0));
        float d = dc_hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float dc_fbm(vec2 p) {
        float v = 0.0;
        float a = 0.55;
        for (int i = 0; i < 3; i++) {
          v += a * dc_noise(p);
          p = p * 2.07 + vec2(5.2, 3.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float ang = vSeed * 6.2831853;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 ruv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
        ruv.y *= 1.38;

        float r2 = dot(ruv, ruv);
        if (r2 > 1.0) discard;

        // Smooth monotonic Gaussian * organic FBM attenuator tapering cleanly to 0.0 at edges!
        // ZERO bright rim rings or soap-bubble outlines!
        float gaussEnv = exp(-r2 * 3.4) * smoothstep(1.0, 0.35, r2);
        float n = dc_fbm(ruv * 2.4 + vec2(vSeed * 41.7, vSeed * 19.3));
        float alpha = gaussEnv * (0.52 + 0.68 * n) * vOpacity;
        if (alpha < 0.01) discard;

        gl_FragColor = vec4(vec3(0.004, 0.003, 0.003), clamp(alpha, 0.0, 0.85));
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.renderOrder = 11;
  points.frustumCulled = false;
  return { points, uniforms, geometry, material };
}

/**
 * Foreground Parallax & Act II -> III Dark Dust Occluder Wipe:
 * Kept COMPLETELY OUTSIDE the t=14-22s camera frustum (smoothly fading in ONLY during
 * normalizedT in [0.68, 0.90] along the final dust-lane dive corridor).
 * Pure soft dark molecular clouds with monotonic Gaussian/FBM falloff (ZERO soap-bubble rings,
 * ZERO floating brown rectangles!).
 */
function createForegroundDustWall(seed) {
  const rng = createRng(seed + 293);
  const group = new THREE.Group();

  const wallUniforms = {
    uWallFade: { value: 0.0 },
    uPixelRatio: { value: 1.0 },
  };

  // 1. Multi-layered soft dark molecular cloud silhouettes engulfing ONLY the final plunge zone
  const puffCount = 1200;
  const pPos = new Float32Array(puffCount * 3);
  const pSize = new Float32Array(puffCount);
  const pSeed = new Float32Array(puffCount);

  for (let i = 0; i < puffCount; i++) {
    // Tightly clustered around final camera plunge target (-72, 8.8, 12..24)
    const u = rng();
    pPos[i * 3] = lerp(-90.0, -56.0, rng());
    pPos[i * 3 + 1] = lerp(-2.0, 19.0, rng());
    pPos[i * 3 + 2] = lerp(2.0, 26.0, u);
    pSize[i] = lerp(4.5, 13.5, Math.pow(rng(), 1.25));
    pSeed[i] = rng();
  }

  const puffGeo = new THREE.BufferGeometry();
  puffGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  puffGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
  puffGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeed, 1));

  const puffMat = new THREE.ShaderMaterial({
    uniforms: wallUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aSeed;

      uniform float uWallFade;
      uniform float uPixelRatio;

      varying float vSeed;
      varying float vAlpha;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.8, -mvPosition.z);
        vSeed = aSeed;
        float distEnv = smoothstep(0.6, 2.4, dist) * smoothstep(52.0, 18.0, dist);
        vAlpha = uWallFade * distEnv;

        gl_PointSize = clamp(aSize * uPixelRatio * (380.0 / dist), 3.0 * uPixelRatio, 210.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vSeed;
      varying float vAlpha;

      float fw_hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float fw_noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = fw_hash(i);
        float b = fw_hash(i + vec2(1.0, 0.0));
        float c = fw_hash(i + vec2(0.0, 1.0));
        float d = fw_hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fw_fbm(vec2 p) {
        float v = 0.0;
        float a = 0.55;
        for (int i = 0; i < 3; i++) {
          v += a * fw_noise(p);
          p = p * 2.05 + vec2(3.1, 7.4);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        if (vAlpha < 0.005) discard;
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float ang = vSeed * 6.2831853;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 ruv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
        ruv.y *= 1.25;

        float r2 = dot(ruv, ruv);
        if (r2 > 1.0) discard;

        // Smooth monotonic Gaussian/FBM absorptive molecular cloud — ZERO orange outline rings!
        float gaussEnv = exp(-r2 * 2.8) * smoothstep(1.0, 0.25, r2);
        float n = fw_fbm(ruv * 2.2 + vec2(vSeed * 31.3, vSeed * 17.9));
        float alpha = clamp(gaussEnv * (0.58 + 0.65 * n) * 0.92 * vAlpha, 0.0, 0.94);
        if (alpha < 0.01) discard;

        gl_FragColor = vec4(vec3(0.004, 0.003, 0.003), alpha);
      }
    `,
  });

  const puffPoints = new THREE.Points(puffGeo, puffMat);
  puffPoints.renderOrder = 15;
  puffPoints.frustumCulled = false;
  group.add(puffPoints);

  // 2. Foreground stray halo stars drifting closely along the camera trajectory for vivid 3-plane parallax
  const fgStarCount = 460;
  const sPos = new Float32Array(fgStarCount * 3);
  const sCol = new Float32Array(fgStarCount * 3);
  const sSize = new Float32Array(fgStarCount);

  for (let i = 0; i < fgStarCount; i++) {
    sPos[i * 3] = lerp(-85.0, 32.0, rng());
    sPos[i * 3 + 1] = lerp(2.0, 30.0, rng());
    sPos[i * 3 + 2] = lerp(24.0, 114.0, rng());
    const [cr, cg, cb] = blackbodyRGB(lerp(3600, 16000, rng()));
    const lum = lerp(0.45, 1.55, Math.pow(rng(), 2.0));
    sCol[i * 3] = cr * lum;
    sCol[i * 3 + 1] = cg * lum;
    sCol[i * 3 + 2] = cb * lum;
    sSize[i] = lerp(1.1, 3.2, Math.pow(rng(), 2.2));
  }

  const fgStarGeo = new THREE.BufferGeometry();
  fgStarGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  fgStarGeo.setAttribute('aColor', new THREE.BufferAttribute(sCol, 3));
  fgStarGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));

  const fgStarUniforms = {
    uPixelRatio: { value: 1 },
  };

  const fgStarMat = new THREE.ShaderMaterial({
    uniforms: fgStarUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      uniform float uPixelRatio;
      varying vec3 vColor;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(2.0, -mvPosition.z);
        vColor = aColor * smoothstep(4.5, 14.0, dist);
        gl_PointSize = clamp(aSize * uPixelRatio * (62.0 / dist), 1.1 * uPixelRatio, 6.5 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        if (r2 > 1.0) discard;
        float g = exp(-r2 * 9.0) * 0.92 + exp(-r2 * 2.4) * 0.22 * (1.0 - r2);
        gl_FragColor = vec4(vColor * g, g);
      }
    `,
  });

  const fgStars = new THREE.Points(fgStarGeo, fgStarMat);
  fgStars.renderOrder = 16;
  group.add(fgStars);

  return {
    group,
    wallUniforms,
    fgStarUniforms,
    geometries: [puffGeo, fgStarGeo],
    materials: [puffMat, fgStarMat],
  };
}

export function createAct2() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  let rig = null;
  let deepStars = null;
  let bulgeGlow = null;
  let diffuseGlow = null;
  let spiralStars = null;
  let dustRibbons = null;
  let dustCloudlets = null;
  let fgDustWall = null;
  let pixelRatio = 1;

  function init(seed = SEED, qualityConfig = {}) {
    pixelRatio = qualityConfig.pixelRatio || 1;
    const starCount = qualityConfig.starCount || 85000;
    const galaxyStars = qualityConfig.galaxyStars || 160000;

    // 1. Background Plane: Deep Planckian starfield
    deepStars = createDeepStarfield(seed + 202, {
      count: starCount,
      radius: 340,
      brightness: 0.70,
      minTemp: 3000,
      maxTemp: 25000,
    });
    deepStars.renderOrder = 0;
    scene.add(deepStars);

    // 2. Midground Hero: Radiant Grand-Design Logarithmic Spiral Galaxy
    bulgeGlow = createGalacticBulgeGlow();
    scene.add(bulgeGlow.group);

    diffuseGlow = createSpiralDiffuseGlow();
    scene.add(diffuseGlow.mesh);

    spiralStars = createGrandDesignSpiralStars(seed, galaxyStars);
    spiralStars.uniforms.uPixelRatio.value = pixelRatio;
    scene.add(spiralStars.points);

    // Sleek, pure dark carbonaceous dust lanes (ZERO orange outlines, renderOrder 10-11)
    dustRibbons = createCarbonaceousDustRibbons(seed);
    scene.add(dustRibbons.mesh);

    dustCloudlets = createDarkDustCloudlets(seed);
    dustCloudlets.uniforms.uPixelRatio.value = pixelRatio;
    scene.add(dustCloudlets.points);

    // 3. Foreground Parallax & Final Dust-Lane Occluder Wipe (clear at t=14-22s, plunges at t=25-30s)
    fgDustWall = createForegroundDustWall(seed);
    fgDustWall.wallUniforms.uPixelRatio.value = pixelRatio;
    fgDustWall.fgStarUniforms.uPixelRatio.value = pixelRatio;
    scene.add(fgDustWall.group);

    // Sweeping C2 Catmull-Rom arc ~9.5 -> 8 deg above galactic plane plunging cleanly into dark dust lane
    rig = new CatmullRomCameraRig(
      [
        new THREE.Vector3(14.0, 20.8, 118.0),
        new THREE.Vector3(-22.0, 18.2, 102.0),
        new THREE.Vector3(-50.0, 14.5, 74.0),
        new THREE.Vector3(-65.0, 11.2, 42.0),
        new THREE.Vector3(-72.0, 8.8, 16.0),
      ],
      [
        new THREE.Vector3(0.0, 0.2, 0.0),
        new THREE.Vector3(-4.0, 0.4, 1.5),
        new THREE.Vector3(-16.0, 1.0, 5.0),
        new THREE.Vector3(-46.0, 4.2, 10.0),
        new THREE.Vector3(-76.0, 7.2, 6.0),
      ],
      [0.03, 0.01, -0.04, -0.035, -0.015]
    );
  }

  const _divePos = new THREE.Vector3();
  const _diveTgt = new THREE.Vector3();
  const _diveFwd = new THREE.Vector3();
  const _diveRight = new THREE.Vector3();
  const _diveUp = new THREE.Vector3();
  const _diveRolledRight = new THREE.Vector3();
  const _diveRolledUp = new THREE.Vector3();
  const _diveNegFwd = new THREE.Vector3();
  const _diveRotMat = new THREE.Matrix4();
  const _worldUp = new THREE.Vector3(0, 1, 0);
  // Target coordinates on Arm 1's glowing ruby H-II star-forming knot & inner concave carbonaceous dust lane
  const _hiiDiveEndPos = new THREE.Vector3(-51.5, 2.5, 17.8);
  const _hiiDiveEndTgt = new THREE.Vector3(-43.0, 0.15, 7.6);
  const _hiiDiveDir = new THREE.Vector3().subVectors(_hiiDiveEndTgt, _hiiDiveEndPos).normalize();

  function update(localT, normalizedT, camera, directorState) {
    const t = clamp(normalizedT, 0, 1);
    const uRig = directorState?.allowExtrapolate ? normalizedT : t;

    const fov = lerp(25.0, 23.0, smootherstep(0.0, 1.0, t));
    camera.fov = fov;
    camera.near = 0.5;
    camera.far = 900.0;
    camera.updateProjectionMatrix();

    if (rig) {
      if (uRig <= 0.78) {
        // 100% locked Wave 5 camera framing through t = 18.0s (u=0.25) & t = 26.0s (u=0.75)
        rig.applyToCamera(camera, uRig, fov);
      } else {
        // Tail (u > 0.78, t > 26.5s): steer smoothly DOWN into the glowing ruby H-II knot &
        // dark carbonaceous dust lane along Arm 1 instead of flying off into empty outer space!
        const uClamped = clamp(uRig, 0.0, 1.0);
        const { position, target, roll } = rig.sample(uClamped, _divePos, _diveTgt);
        const diveW = smootherstep(0.78, 1.0, uClamped);

        position.lerp(_hiiDiveEndPos, diveW);
        target.lerp(_hiiDiveEndTgt, diveW);

        // Smooth continuous forward dive momentum during post-roll (t = 30.0..31.0s, uRig > 1.0)
        if (uRig > 1.0) {
          const postDist = 14.0 * Math.tanh((uRig - 1.0) / 0.18);
          position.addScaledVector(_hiiDiveDir, postDist);
          target.addScaledVector(_hiiDiveDir, postDist);
        }

        camera.position.copy(position);
        _diveFwd.subVectors(target, position).normalize();
        _diveRight.crossVectors(_diveFwd, _worldUp).normalize();
        _diveUp.crossVectors(_diveRight, _diveFwd).normalize();

        const cosR = Math.cos(roll);
        const sinR = Math.sin(roll);
        _diveRolledRight.copy(_diveRight).multiplyScalar(cosR).addScaledVector(_diveUp, sinR).normalize();
        _diveRolledUp.copy(_diveUp).multiplyScalar(cosR).addScaledVector(_diveRight, -sinR).normalize();
        _diveNegFwd.copy(_diveFwd).negate();
        _diveRotMat.makeBasis(_diveRolledRight, _diveRolledUp, _diveNegFwd);
        camera.quaternion.setFromRotationMatrix(_diveRotMat);
        camera.up.copy(_diveRolledUp);
        camera.updateMatrixWorld(true);
      }
    }

    if (deepStars && deepStars.userData && deepStars.userData.uniforms) {
      deepStars.userData.uniforms.uTime.value = localT;
      deepStars.userData.uniforms.uPixelRatio.value = pixelRatio;
      applySharedStarfieldSync(deepStars, directorState);
    }

    if (bulgeGlow) bulgeGlow.uniforms.uTime.value = localT;
    if (diffuseGlow) diffuseGlow.uniforms.uTime.value = localT;
    if (spiralStars) spiralStars.uniforms.uTime.value = localT;
    if (dustRibbons) dustRibbons.uniforms.uTime.value = localT;
    if (dustCloudlets) dustCloudlets.uniforms.uTime.value = localT;
    if (fgDustWall) {
      // Completely clear during t=14-24s; rises smoothly into lens ONLY during final dust-lane dive
      const wallPeak = directorState?.suppressInterActFade ? 0.48 : 0.84;
      fgDustWall.wallUniforms.uWallFade.value = smootherstep(0.74, 0.94, t) * wallPeak;
    }

    if (directorState) {
      directorState.bloomStrength = 0.34;
      directorState.streakStrength = 0.17;
      directorState.exposureOffset = 0.08;
      directorState.dofStrength = 0.0;
      directorState.flareWhite = 0.0;
      directorState.fadeBlack = directorState.suppressInterActFade
        ? 0.0
        : smootherstep(0.91, 0.995, t) * 0.36;
    }
  }

  function dispose() {
    if (deepStars && deepStars.userData && typeof deepStars.userData.dispose === 'function') {
      deepStars.userData.dispose();
    }
    if (bulgeGlow) {
      bulgeGlow.geometry.dispose();
      bulgeGlow.materials.forEach((m) => m.dispose());
    }
    if (diffuseGlow) {
      diffuseGlow.geometry.dispose();
      diffuseGlow.material.dispose();
    }
    if (spiralStars) {
      spiralStars.geometry.dispose();
      spiralStars.material.dispose();
    }
    if (dustRibbons) {
      dustRibbons.geometry.dispose();
      dustRibbons.material.dispose();
    }
    if (dustCloudlets) {
      dustCloudlets.geometry.dispose();
      dustCloudlets.material.dispose();
    }
    if (fgDustWall) {
      fgDustWall.geometries.forEach((g) => g.dispose());
      fgDustWall.materials.forEach((m) => m.dispose());
    }
    scene.clear();
  }

  return {
    id: 'act2',
    scene,
    init,
    update,
    dispose,
  };
}

export default createAct2;
