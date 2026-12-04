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

function sampleBlackbody(tempK) {
  const c = blackbodyRGB(tempK);
  if (Array.isArray(c)) return c;
  return [c.r ?? 1, c.g ?? 1, c.b ?? 1];
}

/**
 * Deterministic 3D curl-like organic displacement field for cosmic-web filaments.
 */
function filamentDisplacement(x, y, z, amp = 3.6) {
  const f1 = 0.044;
  const f2 = 0.093;
  const dx =
    Math.sin(y * f1 + z * 0.031) * 0.65 +
    Math.cos(z * f2 - x * 0.053) * 0.35;
  const dy =
    Math.sin(z * f1 + x * 0.037) * 0.65 +
    Math.cos(x * f2 - y * 0.047) * 0.35;
  const dz =
    Math.sin(x * f1 + y * 0.029) * 0.65 +
    Math.cos(y * f2 - z * 0.059) * 0.35;
  return [dx * amp, dy * amp, dz * amp];
}

/**
 * Exact 3D Voronoi polyhedron half-space clipping to extract authentic
 * 3-cell Voronoi ridge filaments and 4-cell supercluster vertices, augmented
 * with sweeping gravitational bridges converging into the central (0,0,0) hub.
 */
function buildVoronoiCosmicWeb(seed) {
  const rng = createRng(seed + 17);
  const sites = [];
  const innerCount = 28;
  const extent = 132;

  let attempts = 0;
  let minDist = 46;
  while (sites.length < innerCount && attempts < 8000) {
    attempts++;
    if (attempts === 2500) minDist = 38;
    if (attempts === 5000) minDist = 30;
    const x = (rng() * 2 - 1) * extent;
    const y = (rng() * 2 - 1) * (extent * 0.85);
    const z = (rng() * 2 - 1) * extent;
    const r0 = Math.hypot(x, y, z);
    if (r0 < 24) continue;
    let ok = true;
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i];
      if (Math.hypot(x - s.x, y - s.y, z - s.z) < minDist) {
        ok = false;
        break;
      }
    }
    if (ok) sites.push(new THREE.Vector3(x, y, z));
  }

  const shellDirs = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    [1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1],
    [1, 1, -1], [-1, 1, -1], [1, -1, -1], [-1, -1, -1],
  ];
  for (let i = 0; i < shellDirs.length; i++) {
    const dir = new THREE.Vector3(...shellDirs[i]).normalize();
    dir.multiplyScalar(195 + (rng() - 0.5) * 20);
    sites.push(dir);
  }

  const B = 185;
  const makeInitialCube = () => {
    const v = [
      new THREE.Vector3(-B, -B, -B),
      new THREE.Vector3(B, -B, -B),
      new THREE.Vector3(B, B, -B),
      new THREE.Vector3(-B, B, -B),
      new THREE.Vector3(-B, -B, B),
      new THREE.Vector3(B, -B, B),
      new THREE.Vector3(B, B, B),
      new THREE.Vector3(-B, B, B),
    ];
    return [
      [v[0].clone(), v[3].clone(), v[2].clone(), v[1].clone()],
      [v[4].clone(), v[5].clone(), v[6].clone(), v[7].clone()],
      [v[0].clone(), v[1].clone(), v[5].clone(), v[4].clone()],
      [v[2].clone(), v[3].clone(), v[7].clone(), v[6].clone()],
      [v[0].clone(), v[4].clone(), v[7].clone(), v[3].clone()],
      [v[1].clone(), v[2].clone(), v[6].clone(), v[5].clone()],
    ];
  };

  const EPS = 1e-4;
  const clipPolyhedron = (faces, planeNormal, planeD) => {
    const newFaces = [];
    const capPoints = [];

    for (let f = 0; f < faces.length; f++) {
      const poly = faces[f];
      if (poly.length < 3) continue;
      const out = [];
      for (let i = 0; i < poly.length; i++) {
        const curr = poly[i];
        const next = poly[(i + 1) % poly.length];
        const dc = planeNormal.dot(curr) - planeD;
        const dn = planeNormal.dot(next) - planeD;
        const currIn = dc <= EPS;
        const nextIn = dn <= EPS;

        if (currIn) out.push(curr);
        if (currIn !== nextIn) {
          const t = dc / (dc - dn);
          const hit = new THREE.Vector3().lerpVectors(curr, next, t);
          out.push(hit);
          capPoints.push(hit);
        }
      }
      if (out.length >= 3) {
        const cleaned = [];
        for (let i = 0; i < out.length; i++) {
          const prev = cleaned[cleaned.length - 1];
          if (!prev || prev.distanceToSquared(out[i]) > 1e-5) {
            cleaned.push(out[i]);
          }
        }
        if (cleaned.length >= 3 && cleaned[0].distanceToSquared(cleaned[cleaned.length - 1]) < 1e-5) {
          cleaned.pop();
        }
        if (cleaned.length >= 3) newFaces.push(cleaned);
      }
    }

    if (capPoints.length >= 3) {
      const unique = [];
      for (let i = 0; i < capPoints.length; i++) {
        let dup = false;
        for (let j = 0; j < unique.length; j++) {
          if (unique[j].distanceToSquared(capPoints[i]) < 1e-3) {
            dup = true;
            break;
          }
        }
        if (!dup) unique.push(capPoints[i]);
      }
      if (unique.length >= 3) {
        const centroid = new THREE.Vector3();
        for (let i = 0; i < unique.length; i++) centroid.add(unique[i]);
        centroid.divideScalar(unique.length);

        const ref = Math.abs(planeNormal.y) < 0.9
          ? new THREE.Vector3(0, 1, 0)
          : new THREE.Vector3(1, 0, 0);
        const uAxis = new THREE.Vector3().crossVectors(planeNormal, ref).normalize();
        const vAxis = new THREE.Vector3().crossVectors(planeNormal, uAxis).normalize();

        unique.sort((a, b) => {
          const da = a.clone().sub(centroid);
          const db = b.clone().sub(centroid);
          return Math.atan2(da.dot(vAxis), da.dot(uAxis)) - Math.atan2(db.dot(vAxis), db.dot(uAxis));
        });
        newFaces.push(unique);
      }
    }
    return newFaces;
  };

  const vertexMap = new Map();
  const vertices = [];
  const edgeMap = new Map();
  const edges = [];

  const quantKey = (v) => `${Math.round(v.x * 2)},${Math.round(v.y * 2)},${Math.round(v.z * 2)}`;
  const getVertexIndex = (v) => {
    const k = quantKey(v);
    if (vertexMap.has(k)) return vertexMap.get(k);
    const idx = vertices.length;
    vertices.push({ pos: v.clone(), degree: 0 });
    vertexMap.set(k, idx);
    return idx;
  };

  const addEdge = (ia, ib, heroWeight = 1.0) => {
    if (ia === ib) return;
    const eKey = ia < ib ? `${ia}_${ib}` : `${ib}_${ia}`;
    if (!edgeMap.has(eKey)) {
      edgeMap.set(eKey, edges.length);
      edges.push({ ia, ib, heroWeight });
      vertices[ia].degree++;
      vertices[ib].degree++;
    }
  };

  for (let i = 0; i < innerCount; i++) {
    let faces = makeInitialCube();
    const si = sites[i];
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue;
      const sj = sites[j];
      const normal = new THREE.Vector3().subVectors(sj, si);
      const dist = normal.length();
      if (dist < 1e-4) continue;
      normal.divideScalar(dist);
      const mid = new THREE.Vector3().addVectors(si, sj).multiplyScalar(0.5);
      faces = clipPolyhedron(faces, normal, normal.dot(mid));
      if (faces.length === 0) break;
    }

    for (let f = 0; f < faces.length; f++) {
      const poly = faces[f];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k];
        const b = poly[(k + 1) % poly.length];
        if (a.length() > 142 || b.length() > 142) continue;
        if (a.distanceTo(b) < 5.0) continue;
        addEdge(getVertexIndex(a), getVertexIndex(b), 1.0);
      }
    }
  }

  // Re-center so the most central high-degree Voronoi supercluster vertex sits at EXACT (0, 0, 0)
  let heroIdx = -1;
  let bestScore = Infinity;
  for (let i = 0; i < vertices.length; i++) {
    if (vertices[i].degree < 3) continue;
    const d = vertices[i].pos.length();
    if (d < bestScore) {
      bestScore = d;
      heroIdx = i;
    }
  }

  if (heroIdx >= 0) {
    const shift = vertices[heroIdx].pos.clone();
    for (let i = 0; i < vertices.length; i++) {
      vertices[i].pos.sub(shift);
    }
  }

  // Ensure the central hero supercluster hub has 8 sweeping gravitational arms converging across
  // the widescreen frustum, plus strong interconnected secondary filaments linking surrounding hubs
  if (heroIdx >= 0) {
    const candidateHubs = vertices
      .map((v, idx) => ({ idx, pos: v.pos, d: v.pos.length(), degree: v.degree }))
      .filter((v) => v.idx !== heroIdx && v.degree >= 3 && v.d > 18 && v.d < 76)
      .sort((a, b) => a.d - b.d);

    let addedRadial = 0;
    for (let i = 0; i < candidateHubs.length && addedRadial < 8; i++) {
      const h = candidateHubs[i];
      // Keep camera approach corridor clean while fanning dramatically left, right, up, down, and deep
      if (h.pos.z > 24 && Math.abs(h.pos.x + 6) < 16 && Math.abs(h.pos.y - 8) < 14) continue;
      addEdge(heroIdx, h.idx, 1.55);
      addedRadial++;
    }

    // Interconnect neighboring surrounding hubs so sweeping cosmic-web arches frame the pitch-black voids
    const ringHubs = candidateHubs.slice(0, 18);
    for (let i = 0; i < ringHubs.length; i++) {
      for (let j = i + 1; j < ringHubs.length; j++) {
        const d = ringHubs[i].pos.distanceTo(ringHubs[j].pos);
        if (d > 22 && d < 54 && rng() < 0.42) {
          addEdge(ringHubs[i].idx, ringHubs[j].idx, 1.15);
        }
      }
    }
  }

  // Filter edges cleanly and keep immediate camera sightline corridor unobstructed
  const cleanEdges = [];
  for (let i = 0; i < edges.length; i++) {
    const { ia, ib, heroWeight } = edges[i];
    const va = vertices[ia].pos;
    const vb = vertices[ib].pos;
    const mid = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);
    if (va.length() > 155 || vb.length() > 155) continue;
    if (mid.z > 26 && mid.z < 118 && Math.abs(mid.x + 8) < 14 && Math.abs(mid.y - 10) < 11) {
      continue;
    }
    const isHeroArm = ia === heroIdx || ib === heroIdx;
    cleanEdges.push({
      ia,
      ib,
      a: va,
      b: vb,
      len: va.distanceTo(vb),
      isHeroArm,
      centrality: (isHeroArm ? 1.55 : 1.0) * heroWeight / (1.0 + mid.length() * 0.014),
    });
  }

  const nodes = vertices
    .map((v, idx) => ({
      idx,
      pos: v.pos,
      degree: v.degree,
      dist: v.pos.length(),
      weight: v.degree * (1.25 / (1.0 + v.pos.length() * 0.02)),
    }))
    .filter((n) => n.degree >= 3 && n.dist < 138)
    .sort((a, b) => {
      if (a.dist < 1.0) return -1;
      if (b.dist < 1.0) return 1;
      return b.weight - a.weight;
    });

  return { vertices, edges: cleanEdges, nodes };
}

/**
 * 75,000+ luminous cosmic-web galaxies tightly concentrated along Voronoi ridges
 * and supercluster junctions, strictly Planckian temperatures.
 */
function createCosmicWebGalaxies(seed, web, targetCount) {
  const rng = createRng(seed + 109);
  const count = Math.max(75000, targetCount);

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const seeds = new Float32Array(count);
  const hubMask = new Float32Array(count);

  const { edges, nodes } = web;
  const edgeWeights = [];
  let totalEdgeWeight = 0;
  for (let i = 0; i < edges.length; i++) {
    const w = edges[i].len * (0.75 + 1.35 * edges[i].centrality);
    totalEdgeWeight += w;
    edgeWeights.push(totalEdgeWeight);
  }

  const pickEdge = (rVal) => {
    const target = rVal * totalEdgeWeight;
    let lo = 0;
    let hi = edgeWeights.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (edgeWeights[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return edges[lo];
  };

  const gauss = () => {
    const u1 = Math.max(1e-6, rng());
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(6.2831853 * rng());
  };

  const edgeFraction = Math.floor(count * 0.84);
  const nodeFraction = Math.floor(count * 0.96);
  const topNodes = nodes.slice(0, Math.min(24, nodes.length));

  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    let tempK = 5200;
    let lum = 1.0;
    let ptSize = 1.5;
    let nearOriginMask = 0.0;

    if (i < edgeFraction && edges.length > 0) {
      const e = pickEdge(rng());
      let t = rng();
      if (rng() < 0.38) {
        t = t < 0.5 ? Math.pow(t * 2, 1.45) * 0.5 : 1.0 - Math.pow((1.0 - t) * 2, 1.45) * 0.5;
      }

      const bx = lerp(e.a.x, e.b.x, t);
      const by = lerp(e.a.y, e.b.y, t);
      const bz = lerp(e.a.z, e.b.z, t);

      const endPin = Math.sin(t * Math.PI);
      const [dx, dy, dz] = filamentDisplacement(bx, by, bz, 3.8 * endPin);

      // Tight razor-crisp filament spine + delicate outer infall halo
      const isCore = rng() < 0.78;
      const spread = isCore
        ? (0.45 + 1.05 * endPin)
        : (1.8 + 3.2 * endPin);
      x = bx + dx + gauss() * spread;
      y = by + dy + gauss() * spread;
      z = bz + dz + gauss() * spread;

      const hubProximity = 1.0 - endPin;
      if (isCore && (hubProximity > 0.50 || rng() < 0.48)) {
        tempK = lerp(3500, 5800, rng());
        lum = lerp(0.85, 2.35, Math.pow(rng(), 1.65));
      } else {
        tempK = lerp(7400, 16500, rng());
        lum = lerp(0.55, 1.85, Math.pow(rng(), 1.95));
      }
      if (e.isHeroArm) lum *= 1.32;
      ptSize = lerp(1.15, 3.8, Math.pow(rng(), 2.5)) * (0.9 + 0.35 * Math.min(e.centrality, 1.5));

      const rOrigin = Math.hypot(x, y, z);
      if (rOrigin < 12.0) {
        nearOriginMask = clamp(1.0 - rOrigin / 12.0, 0.0, 1.0);
      }
    } else if (i < nodeFraction && topNodes.length > 0) {
      // Irregular triaxial supercluster junctions (NOT spherical balls!)
      const isHero = rng() < 0.24;
      const node = isHero
        ? topNodes[0]
        : topNodes[Math.floor(Math.pow(rng(), 1.35) * topNodes.length)];
      const coreR = isHero ? 4.8 : lerp(2.4, 4.4, rng());
      const r = Math.abs(gauss()) * coreR;
      const theta = rng() * Math.PI * 2;
      const cosPhi = rng() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));

      x = node.pos.x + r * sinPhi * Math.cos(theta) * 1.18;
      y = node.pos.y + r * cosPhi * 0.68;
      z = node.pos.z + r * sinPhi * Math.sin(theta) * 0.95;

      if (r < coreR * 0.72) {
        tempK = lerp(3400, 5100, rng());
        lum = lerp(1.15, 2.65, Math.pow(rng(), 1.35));
      } else {
        tempK = lerp(6800, 14500, rng());
        lum = lerp(0.55, 1.55, Math.pow(rng(), 1.8));
      }
      ptSize = lerp(1.3, 4.4, Math.pow(rng(), 2.5));
      if (isHero && r < 11.5) {
        nearOriginMask = clamp(1.0 - r / 11.5, 0.0, 1.0);
      }
    } else {
      // Subtle ultra-deep distant galaxies far beyond the voids
      const r = lerp(115, 210, Math.pow(rng(), 0.7));
      const theta = rng() * Math.PI * 2;
      const cosPhi = rng() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      x = r * sinPhi * Math.cos(theta);
      y = r * cosPhi;
      z = r * sinPhi * Math.sin(theta);
      tempK = lerp(3800, 12000, rng());
      lum = lerp(0.20, 0.65, Math.pow(rng(), 2.3));
      ptSize = lerp(0.95, 2.2, Math.pow(rng(), 2.9));
    }

    const [cr, cg, cb] = sampleBlackbody(tempK);
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    colors[i * 3] = cr * lum;
    colors[i * 3 + 1] = cg * lum;
    colors[i * 3 + 2] = cb * lum;

    sizes[i] = ptSize;
    seeds[i] = rng();
    hubMask[i] = nearOriginMask;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aHubMask', new THREE.BufferAttribute(hubMask, 1));

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uResolve: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aSeed;
      attribute float aHubMask;

      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uResolve;

      varying vec3 vColor;
      varying float vSeed;
      varying float vEnergy;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.5, -mvPosition.z);

        float rawSize = aSize * uPixelRatio * (132.0 / dist);
        float clampedSize = clamp(rawSize, 1.15 * uPixelRatio, 10.5 * uPixelRatio);

        float areaRatio = clamp(rawSize / max(clampedSize, 0.001), 0.14, 1.0);
        float energy = areaRatio * areaRatio;

        // Cleanly clear central spherical cluster clutter as the proto-spiral resolves for Act II match-dissolve
        float centerClear = 1.0 - aHubMask * uResolve * 0.88;
        float distFade = smoothstep(320.0, 145.0, dist) * smoothstep(2.2, 7.5, dist);

        vColor = aColor * centerClear * distFade;
        vSeed = aSeed;
        vEnergy = energy;

        gl_PointSize = clampedSize;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vSeed;
      varying float vEnergy;

      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;

        float ang = vSeed * 6.2831853;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 ruv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
        float ecc = 1.0 + 0.62 * fract(vSeed * 13.37);
        ruv.y *= ecc;

        float r2 = dot(ruv, ruv);
        if (r2 > 1.0) discard;

        float core = exp(-r2 * 11.5) * 0.94;
        float halo = exp(-r2 * 2.8) * 0.28 * (1.0 - r2);
        float intensity = (core + halo) * vEnergy;

        gl_FragColor = vec4(vColor * intensity, intensity);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.renderOrder = 6;
  points.frustumCulled = false;
  return { points, uniforms, geometry, material };
}

/**
 * Epic Luminous Volumetric 3D Voronoi Filament Bridges:
 * Sinuous golden-white hub cores tapering, pinching, fraying, and dissolving organically
 * into delicate multi-strand cool sapphire-ice gossamer webs spanning pitch-black voids.
 */
function createVoronoiFilamentTubes(web) {
  const { edges } = web;
  const ranked = [...edges]
    .sort((a, b) => (b.centrality * b.len) - (a.centrality * a.len))
    .slice(0, 96);

  const segs = 26;
  const radSegs = 12;
  const positions = [];
  const normals = [];
  const uvs = [];
  const baseRadii = [];
  const phis = [];
  const indices = [];

  let vertOffset = 0;
  const upRef = new THREE.Vector3(0, 1, 0);
  const altRef = new THREE.Vector3(1, 0, 0);

  const buildLayer = (radiusScale, layerTag) => {
    for (let eIdx = 0; eIdx < ranked.length; eIdx++) {
      const e = ranked[eIdx];
      const spine = [];
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const bx = lerp(e.a.x, e.b.x, t);
        const by = lerp(e.a.y, e.b.y, t);
        const bz = lerp(e.a.z, e.b.z, t);
        const pin = Math.sin(t * Math.PI);
        const [dx, dy, dz] = filamentDisplacement(bx, by, bz, 3.8 * pin);
        spine.push(new THREE.Vector3(bx + dx, by + dy, bz + dz));
      }

      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const p = spine[s];
        const prev = spine[Math.max(0, s - 1)];
        const next = spine[Math.min(segs, s + 1)];
        const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
        const ref = Math.abs(tangent.dot(upRef)) < 0.9 ? upRef : altRef;
        const side = new THREE.Vector3().crossVectors(tangent, ref).normalize();
        const binorm = new THREE.Vector3().crossVectors(tangent, side).normalize();

        const hubFlare = 1.0 - 0.58 * Math.sin(t * Math.PI);
        const baseR = (1.12 + 0.92 * Math.min(e.centrality, 1.6)) * hubFlare * radiusScale;

        for (let r = 0; r <= radSegs; r++) {
          const phi = (r / radSegs) * Math.PI * 2;
          const n = new THREE.Vector3()
            .addScaledVector(side, Math.cos(phi))
            .addScaledVector(binorm, Math.sin(phi))
            .normalize();
          const v = p.clone().addScaledVector(n, baseR);
          positions.push(v.x, v.y, v.z);
          normals.push(n.x, n.y, n.z);
          // Encode (t along bridge, prominence + layer flag)
          uvs.push(t, Math.min(e.centrality, 1.8) * (layerTag > 0.5 ? -1.0 : 1.0));
          baseRadii.push(baseR);
          phis.push(phi);
        }
      }

      const ringStride = radSegs + 1;
      for (let s = 0; s < segs; s++) {
        for (let r = 0; r < radSegs; r++) {
          const a = vertOffset + s * ringStride + r;
          const b = a + 1;
          const c = a + ringStride;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      vertOffset += (segs + 1) * ringStride;
    }
  };

  // Crisp gossamer inner filament spine + delicate frayed outer plasma sheath
  buildLayer(0.92, 0.0);
  buildLayer(2.25, 1.0);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('aBaseR', new THREE.Float32BufferAttribute(baseRadii, 1));
  geometry.setAttribute('aPhi', new THREE.Float32BufferAttribute(phis, 1));
  geometry.setIndex(indices);

  const uniforms = {
    uTime: { value: 0 },
    uResolve: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      ${GLSL_MATH}
      ${GLSL_NOISE}

      attribute float aBaseR;
      attribute float aPhi;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vPinch;
      varying float vPhi;

      void main() {
        vUv = uv;
        vPhi = aPhi;

        bool isSheath = uv.y < 0.0;
        float midBridge = sin(uv.x * PI);

        // Recover exact tube spine position & modulate radius with multi-scale 3D simplex/FBM turbulence
        vec3 spinePos = position - normal * aBaseR;
        vec3 pLo = spinePos * 0.044 + vec3(0.0, uTime * 0.005, 0.0);
        float turbLo = snoise3(pLo);
        float turbMid = snoise3(pLo * 2.25 + vec3(11.3, 4.7, 19.1));
        float turbFine = snoise3(pLo * 4.6 + vec3(27.1, 13.8, 5.4));
        float fbmPinch = turbLo * 0.56 + turbMid * 0.30 + turbFine * 0.14;

        // Organic tube radius pinch/swell in [0.28, 1.35] along bridge length
        float rawPinch = clamp(0.76 + fbmPinch * 0.72, 0.28, 1.35);
        float pinch = mix(1.0, rawPinch, smoothstep(0.04, 0.30, midBridge));

        // Subtle organic cross-section fray + gentle braided strand drift (breaks uniform tubular silhouette)
        float crossNoise = snoise3(position * 0.145 + vec3(3.1, 17.4, 7.2));
        float crossFray = 1.0 + crossNoise * (isSheath ? 0.36 : 0.24) * midBridge;
        vec3 strandDrift = vec3(
          snoise3(pLo * 1.85 + vec3(5.2, 1.3, 2.8)),
          snoise3(pLo * 1.85 + vec3(14.7, 9.1, 6.4)),
          snoise3(pLo * 1.85 + vec3(23.1, 3.8, 15.9))
        ) * (isSheath ? 1.15 : 0.44) * midBridge;

        vec3 displacedLocal = spinePos + normal * (aBaseR * pinch * crossFray) + strandDrift;

        vPinch = pinch;
        vec4 wp = modelMatrix * vec4(displacedLocal, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_MATH}
      ${GLSL_NOISE}

      uniform float uTime;
      uniform float uResolve;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vPinch;
      varying float vPhi;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = clamp(abs(dot(normalize(vWorldNormal), viewDir)), 0.0, 1.0);

        bool isSheath = vUv.y < 0.0;
        float prom = abs(vUv.y);
        float midMask = sin(vUv.x * PI);

        // Soft volumetric cross-section that dissolves cleanly at grazing rims (zero hard tube edges)
        float volProfile = isSheath ? pow(ndv, 3.15) : pow(ndv, 2.45);

        // Multi-scale world-space 3D turbulence (macro clouding + fine gossamer wisps + ridged filaments)
        vec3 pNoise = vWorldPos * 0.056 + vec3(0.0, 0.0, uTime * 0.016);
        float fMacro = fbm3(pNoise) * 0.5 + 0.5;
        float fFine = fbm3(pNoise * 2.55 + vec3(7.4, 2.9, 13.1)) * 0.5 + 0.5;
        float rRidge = ridgedFbm3(pNoise * 1.65 + vec3(5.2, 1.9, 8.4));

        // Seamless longitudinal/braided filamentary sub-strands (integer harmonics of vPhi = 0 seam)
        float strandA = pow(0.5 + 0.5 * sin(vPhi * 2.0 + vUv.x * 10.5 + (fMacro - 0.5) * 4.4), 2.1);
        float strandB = pow(0.5 + 0.5 * sin(vPhi * 3.0 - vUv.x * 14.0 + (fFine - 0.5) * 5.2), 2.5);
        float strandC = pow(0.5 + 0.5 * sin(vPhi * 5.0 + vUv.x * 19.0 + rRidge * 4.0), 2.8);
        float subStrands = clamp(strandA * 0.54 + strandB * 0.36 + strandC * 0.28, 0.0, 1.0);

        // Organic pinch, fray, split & dissolve into delicate wispy gossamer webs across the voids
        float turbCombined = fMacro * 0.36 + rRidge * 0.42 + fFine * 0.22;
        float webStructure = smoothstep(0.20, 0.82, turbCombined * 0.72 + subStrands * 0.50);
        float voidDissolve = smoothstep(0.10, 0.72, fMacro * 0.65 + fFine * 0.35);

        // Keep hub anchors cohesive while letting mid-bridge spans pinch & fray down to delicate gossamer threads
        float bridgeFray = smoothstep(0.06, 0.60, midMask);
        float minFloor = mix(0.46, isSheath ? 0.04 : 0.13, bridgeFray);
        float pinchFade = mix(1.0, smoothstep(0.24, 1.02, vPinch) * 0.72 + 0.28, bridgeFray);
        float gossamerOpacity = mix(minFloor, 1.0, webStructure * mix(1.0, voidDissolve, bridgeFray * 0.52)) * pinchFade;

        // Crisp slender braided strand highlights where ridged filaments & sub-strands align
        float fineThreadPeak = smoothstep(0.50, 0.94, rRidge * 0.58 + subStrands * 0.54) * bridgeFray;

        // Incandescent warm golden-white near hubs tapering into delicate sapphire-ice gossamer strands
        vec3 hubGoldWhite = vec3(1.18, 0.84, 0.44);
        vec3 bridgeDeepIce = vec3(0.22, 0.48, 0.96);
        vec3 bridgeThreadGlow = vec3(0.48, 0.76, 1.18);
        vec3 bridgeCol = mix(bridgeDeepIce, bridgeThreadGlow, fineThreadPeak * (isSheath ? 0.50 : 0.90));
        vec3 col = mix(hubGoldWhite, bridgeCol, smoothstep(0.12, 0.74, midMask));

        float dist = length(cameraPosition - vWorldPos);
        float distAtten = smoothstep(285.0, 80.0, dist) * smoothstep(5.0, 16.0, dist);
        float originClear = 1.0 - smoothstep(16.0, 4.5, length(vWorldPos)) * uResolve * 0.92;

        float baseAlpha = isSheath
          ? (0.125 + 0.090 * prom)
          : (0.34 + 0.21 * prom) * (0.88 + 0.52 * fineThreadPeak);

        float alpha = volProfile * gossamerOpacity * baseAlpha * distAtten * originClear;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 4;
  mesh.frustumCulled = false;
  return { mesh, uniforms, geometry, material };
}

/**
 * Irregular, anisotropic turbulent 3D supercluster junctions (ZERO smooth round tan balls!).
 * Modulated strongly by 3D ridged/FBM structure with tight core concentration and low halo haze.
 */
function createSuperclusterNodes(web) {
  const group = new THREE.Group();
  const topNodes = web.nodes.slice(0, Math.min(18, web.nodes.length));
  const sphereGeo = new THREE.IcosahedronGeometry(1.0, 3);

  const uniforms = {
    uTime: { value: 0 },
    uResolve: { value: 0 },
  };

  const makeNodeMaterial = (isOrigin, nodeSeed) =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: uniforms.uTime,
        uResolve: uniforms.uResolve,
        uIsOrigin: { value: isOrigin ? 1.0 : 0.0 },
        uNodeSeed: { value: nodeSeed },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec3 vNormalDir;
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;

        void main() {
          vLocalPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalDir = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_MATH}
        ${GLSL_NOISE}

        uniform float uTime;
        uniform float uResolve;
        uniform float uIsOrigin;
        uniform float uNodeSeed;

        varying vec3 vNormalDir;
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;

        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float ndv = clamp(abs(dot(normalize(vNormalDir), viewDir)), 0.0, 1.0);

          // Anisotropic 3D ridged/FBM filamentary breakup destroys any spherical ball appearance!
          vec3 q = vLocalPos * vec3(2.8, 3.6, 2.5) + vec3(uNodeSeed * 13.7, uNodeSeed * 7.3, uTime * 0.02);
          float f = fbm3(q) * 0.5 + 0.5;
          float r = ridgedFbm3(q * 1.35 + vec3(4.1, 2.7, 9.3));
          float structure = smoothstep(0.18, 0.88, f * 0.45 + r * 0.72);

          // Sharp blazing gravitational nucleus + delicate turbulent blue-ice intracluster wisps
          float innerCore = pow(ndv, 3.8) * (0.45 + 0.85 * r);
          float outerHalo = pow(ndv, 2.4) * structure * 0.24;

          vec3 warmCore = vec3(1.25, 0.86, 0.44);
          vec3 coolHalo = vec3(0.24, 0.46, 0.82);
          vec3 col = warmCore * innerCore + coolHalo * outerHalo;

          // Fade origin cluster glow cleanly out as proto-spiral resolves into Act II
          float resolveFade = 1.0 - uIsOrigin * uResolve * 0.92;
          float intensity = (uIsOrigin > 0.5 ? 0.34 : 0.22) * structure * resolveFade;

          gl_FragColor = vec4(col * intensity, intensity);
        }
      `,
    });

  const materials = [];
  for (let i = 0; i < topNodes.length; i++) {
    const node = topNodes[i];
    const isOrigin = i === 0 && node.dist < 1.5;
    const mat = makeNodeMaterial(isOrigin, i * 1.37 + 0.5);
    materials.push(mat);

    const mesh = new THREE.Mesh(sphereGeo, mat);
    mesh.position.copy(node.pos);
    // Compact triaxial scales — never oversized circular balls!
    const radius = isOrigin ? 6.8 : clamp(3.6 + node.degree * 0.45, 3.8, 5.8);
    mesh.scale.set(radius * 1.15, radius * 0.72, radius * 0.96);
    mesh.rotation.set(i * 0.6, i * 1.1, i * 0.4);
    mesh.renderOrder = 5;
    group.add(mesh);
  }

  return { group, uniforms, geometry: sphereGeo, materials };
}

/**
 * Central Hero Match-Dissolve Target at (0, 0, 0):
 * Upgraded 22,000-star resolving grand-design spiral galaxy (radius 11.8) matching Act II's
 * exact 8-degree inclination, logarithmic pitch (2.85), golden de Vaucouleurs bulge,
 * sapphire-blue O/B arms, and sparse deep ruby H-II knots for an invisible match-dissolve at t=14s.
 */
function createMatchDissolveProtoSpiral(seed) {
  const rng = createRng(seed + 199);
  const group = new THREE.Group();
  const count = 22000;

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  const gauss = () => {
    const u1 = Math.max(1e-6, rng());
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(6.2831853 * rng());
  };

  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    let cr = 1;
    let cg = 1;
    let cb = 1;
    let lum = 1.0;

    if (i < count * 0.26) {
      // Warm amber-gold oblate bulge
      const r = Math.pow(rng(), 2.05) * 3.1;
      const theta = rng() * Math.PI * 2;
      const cosPhi = rng() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      x = r * sinPhi * Math.cos(theta);
      y = r * cosPhi * 0.40;
      z = r * sinPhi * Math.sin(theta);
      [cr, cg, cb] = sampleBlackbody(lerp(3200, 5200, rng()));
      lum = lerp(0.95, 2.25, Math.pow(rng(), 1.45));
    } else if (i < count * 0.94) {
      // 2-arm grand-design logarithmic spiral matching Act II pitch (2.85)
      const arm = i % 2;
      const r = 1.1 + Math.pow(rng(), 0.80) * 10.7;
      const pitch = 2.85 * Math.log(r / 0.95);
      const ridgeSpread = gauss() * (0.15 + 0.14 * (r / 11.8));
      const theta = pitch + arm * Math.PI + ridgeSpread;
      x = Math.cos(theta) * r;
      z = Math.sin(theta) * r;
      y = gauss() * (0.20 * Math.exp(-r * 0.12) + 0.06);

      if (Math.abs(ridgeSpread) < 0.22 && rng() < 0.62) {
        [cr, cg, cb] = sampleBlackbody(lerp(12000, 26000, rng()));
        lum = lerp(0.95, 2.25, Math.pow(rng(), 1.6));
      } else {
        [cr, cg, cb] = sampleBlackbody(lerp(4500, 7200, rng()));
        lum = lerp(0.45, 1.35, Math.pow(rng(), 2.0));
      }
    } else {
      // Sparse deep ruby H-II knots along spiral shock ridges
      const arm = i % 2;
      const r = lerp(2.2, 9.8, rng());
      const theta = 2.85 * Math.log(r / 0.95) + arm * Math.PI + gauss() * 0.09;
      x = Math.cos(theta) * r;
      z = Math.sin(theta) * r;
      y = gauss() * 0.08;
      cr = 1.10;
      cg = 0.14;
      cb = 0.10;
      lum = lerp(0.75, 1.65, rng());
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    colors[i * 3] = cr * lum;
    colors[i * 3 + 1] = cg * lum;
    colors[i * 3 + 2] = cb * lum;
    sizes[i] = lerp(1.05, 3.0, Math.pow(rng(), 2.3));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uResolve: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;

      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uResolve;

      varying vec3 vColor;

      void main() {
        float r = length(position.xz);
        float ang = uTime * (0.12 / (1.0 + r * 0.35));
        float ca = cos(ang);
        float sa = sin(ang);
        vec3 p = vec3(
          ca * position.x - sa * position.z,
          position.y,
          sa * position.x + ca * position.z
        );

        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        float dist = max(1.0, -mvPosition.z);

        float vis = uResolve * 1.65;
        vColor = aColor * vis;
        gl_PointSize = clamp(aSize * uPixelRatio * (68.0 / dist), 1.15 * uPixelRatio, 7.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;

      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        if (r2 > 1.0) discard;
        float g = exp(-r2 * 8.0) * 0.92 + exp(-r2 * 2.3) * 0.25 * (1.0 - r2);
        gl_FragColor = vec4(vColor * g, g);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.renderOrder = 8;
  group.add(points);

  // Subtle warm golden oblate core glow matching Act II's de Vaucouleurs bulge handoff
  const bulgeGeo = new THREE.IcosahedronGeometry(1.0, 3);
  const bulgeMat = new THREE.ShaderMaterial({
    uniforms: { uResolve: uniforms.uResolve },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uResolve;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = clamp(abs(dot(normalize(vWorldNormal), viewDir)), 0.0, 1.0);
        float core = pow(ndv, 3.6);
        vec3 col = mix(vec3(0.92, 0.52, 0.19), vec3(2.4, 1.62, 0.78), pow(ndv, 6.0));
        float alpha = core * (0.78 * uResolve);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });
  const bulgeMesh = new THREE.Mesh(bulgeGeo, bulgeMat);
  bulgeMesh.scale.set(3.2, 1.25, 3.2);
  bulgeMesh.renderOrder = 7;
  group.add(bulgeMesh);

  return {
    group,
    uniforms,
    geometries: [geometry, bulgeGeo],
    materials: [material, bulgeMat],
  };
}

/**
 * Foreground Plane: Graceful left-periphery dark-matter filament tendril
 * (x: -56 -> -26, sleek radius 2.2, high-tessellation, feathery 3D FBM erosion)
 * framing depth parallax without blocking the hero web or showing straight slab edges.
 */
function createForegroundSilhouetteFilament(seed) {
  const rng = createRng(seed + 131);
  const group = new THREE.Group();

  const spinePts = [
    new THREE.Vector3(-56.0, -18.0, 96.0),
    new THREE.Vector3(-46.5, -5.5, 83.0),
    new THREE.Vector3(-37.5, 6.5, 70.0),
    new THREE.Vector3(-31.0, 17.0, 56.0),
    new THREE.Vector3(-25.5, 28.0, 42.0),
  ];
  const curve = new THREE.CatmullRomCurve3(spinePts);
  const tubeGeo = new THREE.TubeGeometry(curve, 64, 2.25, 20, false);

  // Smooth multi-frequency organic perturbation along radial & spine directions
  const posAttr = tubeGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    const vz = posAttr.getZ(i);
    const [dx, dy, dz] = filamentDisplacement(vx * 2.2, vy * 2.2, vz * 2.2, 1.45);
    posAttr.setXYZ(i, vx + dx, vy + dy, vz + dz);
  }
  tubeGeo.computeVertexNormals();

  const tubeUniforms = {
    uTime: { value: 0 },
  };

  const tubeMat = new THREE.ShaderMaterial({
    uniforms: tubeUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_MATH}
      ${GLSL_NOISE}

      uniform float uTime;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 nrm = normalize(vWorldNormal);
        float ndv = clamp(abs(dot(nrm, viewDir)), 0.0, 1.0);

        // High-frequency 3D FBM feathery erosion eliminates straight diagonal edges & triangle facets
        float n1 = fbm3(vWorldPos * 0.24 + vec3(0.0, uTime * 0.012, 0.0)) * 0.5 + 0.5;
        float n2 = ridgedFbm3(vWorldPos * 0.42 + vec3(3.7, 1.2, 8.5));
        float n = clamp(n1 * 0.65 + n2 * 0.45, 0.0, 1.0);

        float endFade = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
        float silhouetteAlpha = pow(n, 1.4) * smoothstep(0.35, 0.92, ndv) * endFade * 0.88;
        if (silhouetteAlpha < 0.01) discard;

        // Subtle backlit warm-ice rim only on feathery tendrils facing the central supercluster hub
        vec3 toHub = normalize(-vWorldPos);
        float rim = smoothstep(0.35, 0.72, ndv) * (1.0 - smoothstep(0.72, 0.96, ndv))
                  * smoothstep(-0.1, 0.8, dot(nrm, toHub));
        vec3 darkDust = vec3(0.004, 0.004, 0.005);
        vec3 rimGlow = vec3(0.14, 0.11, 0.08) * rim * n;

        float camDist = length(cameraPosition - vWorldPos);
        float nearFade = smoothstep(8.0, 20.0, camDist);

        gl_FragColor = vec4(darkDust + rimGlow, silhouetteAlpha * nearFade);
      }
    `,
  });

  const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
  tubeMesh.renderOrder = 24;
  group.add(tubeMesh);

  // Subtle feathery silhouetted foreground cosmic filament tendril curving across far bottom-left corner
  const blSpinePts = [
    new THREE.Vector3(-34.5, -1.5, 66.5),
    new THREE.Vector3(-29.0, 1.1, 60.5),
    new THREE.Vector3(-25.2, 2.5, 55.0),
    new THREE.Vector3(-22.6, 0.4, 49.8),
    new THREE.Vector3(-20.8, -3.6, 44.5),
  ];
  const blCurve = new THREE.CatmullRomCurve3(blSpinePts);
  const blTubeGeo = new THREE.TubeGeometry(blCurve, 56, 1.55, 18, false);
  const blPosAttr = blTubeGeo.attributes.position;
  for (let i = 0; i < blPosAttr.count; i++) {
    const vx = blPosAttr.getX(i);
    const vy = blPosAttr.getY(i);
    const vz = blPosAttr.getZ(i);
    const [dx, dy, dz] = filamentDisplacement(vx * 2.6 + 11.3, vy * 2.6, vz * 2.6, 1.15);
    blPosAttr.setXYZ(i, vx + dx, vy + dy, vz + dz);
  }
  blTubeGeo.computeVertexNormals();

  const blTubeMesh = new THREE.Mesh(blTubeGeo, tubeMat);
  blTubeMesh.renderOrder = 24;
  group.add(blTubeMesh);

  // Delicate foreground rim-lit halo dwarf galaxies hugging the periphery tendril
  const haloCount = 1400;
  const hPos = new Float32Array(haloCount * 3);
  const hCol = new Float32Array(haloCount * 3);
  const hSize = new Float32Array(haloCount);

  for (let i = 0; i < haloCount; i++) {
    const t = rng();
    const p = curve.getPoint(t);
    const spread = 2.8 + rng() * 10.5;
    const ang = rng() * Math.PI * 2;
    const phi = Math.acos(rng() * 2 - 1);
    hPos[i * 3] = p.x + Math.sin(phi) * Math.cos(ang) * spread;
    hPos[i * 3 + 1] = p.y + Math.cos(phi) * spread;
    hPos[i * 3 + 2] = p.z + Math.sin(phi) * Math.sin(ang) * spread * 0.8;

    const tempK = rng() < 0.52 ? lerp(3600, 5400, rng()) : lerp(7800, 15000, rng());
    const [cr, cg, cb] = sampleBlackbody(tempK);
    const lum = lerp(0.22, 0.95, Math.pow(rng(), 2.1));
    hCol[i * 3] = cr * lum;
    hCol[i * 3 + 1] = cg * lum;
    hCol[i * 3 + 2] = cb * lum;
    hSize[i] = lerp(1.1, 3.4, Math.pow(rng(), 2.4));
  }

  const haloGeo = new THREE.BufferGeometry();
  haloGeo.setAttribute('position', new THREE.BufferAttribute(hPos, 3));
  haloGeo.setAttribute('aColor', new THREE.BufferAttribute(hCol, 3));
  haloGeo.setAttribute('aSize', new THREE.BufferAttribute(hSize, 1));

  const haloUniforms = {
    uPixelRatio: { value: 1 },
  };

  const haloMat = new THREE.ShaderMaterial({
    uniforms: haloUniforms,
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
        float fade = smoothstep(5.0, 14.0, dist) * smoothstep(140.0, 50.0, dist);
        vColor = aColor * fade;
        gl_PointSize = clamp(aSize * uPixelRatio * (64.0 / dist), 1.1 * uPixelRatio, 7.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        if (r2 > 1.0) discard;
        float g = exp(-r2 * 8.5) * 0.85 + exp(-r2 * 2.4) * 0.22 * (1.0 - r2);
        gl_FragColor = vec4(vColor * g, g);
      }
    `,
  });

  const haloPoints = new THREE.Points(haloGeo, haloMat);
  haloPoints.renderOrder = 25;
  group.add(haloPoints);

  return {
    group,
    tubeUniforms,
    haloUniforms,
    geometries: [tubeGeo, blTubeGeo, haloGeo],
    materials: [tubeMat, haloMat],
  };
}

export function createAct1() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  let rig = null;
  let deepStars = null;
  let webGalaxies = null;
  let filamentTubes = null;
  let superNodes = null;
  let protoSpiral = null;
  let fgFilament = null;
  let pixelRatio = 1;

  function init(seed = SEED, qualityConfig = {}) {
    pixelRatio = qualityConfig.pixelRatio || 1;
    const starCount = qualityConfig.starCount || 85000;

    // 1. Background Plane: Deep Planckian starfield
    deepStars = createDeepStarfield(seed + 101, {
      count: starCount,
      radius: 340,
      brightness: 0.72,
      minTemp: 3000,
      maxTemp: 24000,
    });
    deepStars.renderOrder = 0;
    scene.add(deepStars);

    // 2. Midground Hero: Interconnected 3D Voronoi Cosmic Web centered on (0,0,0)
    const web = buildVoronoiCosmicWeb(seed);

    webGalaxies = createCosmicWebGalaxies(seed, web, Math.max(75000, Math.round(starCount * 0.90)));
    webGalaxies.uniforms.uPixelRatio.value = pixelRatio;
    scene.add(webGalaxies.points);

    filamentTubes = createVoronoiFilamentTubes(web);
    scene.add(filamentTubes.mesh);

    superNodes = createSuperclusterNodes(web);
    scene.add(superNodes.group);

    // Central Hero Match-Dissolve Proto-Spiral Galaxy resolving inside (0,0,0) hub
    protoSpiral = createMatchDissolveProtoSpiral(seed);
    protoSpiral.uniforms.uPixelRatio.value = pixelRatio;
    scene.add(protoSpiral.group);

    // 3. Foreground Plane: Graceful left-periphery dark-matter filament tendril
    fgFilament = createForegroundSilhouetteFilament(seed);
    fgFilament.haloUniforms.uPixelRatio.value = pixelRatio;
    scene.add(fgFilament.group);

    // C2-continuous Catmull-Rom glide converging smoothly into (0,0,0) at ~8.2 deg elevation
    rig = new CatmullRomCameraRig(
      [
        new THREE.Vector3(-24.0, 17.5, 118.0),
        new THREE.Vector3(-13.5, 12.2, 86.0),
        new THREE.Vector3(-3.8, 7.6, 56.0),
        new THREE.Vector3(2.2, 4.4, 30.0),
        new THREE.Vector3(1.8, 2.5, 16.5),
      ],
      [
        new THREE.Vector3(-3.5, 1.8, 0.0),
        new THREE.Vector3(-1.8, 0.9, 0.0),
        new THREE.Vector3(-0.5, 0.4, 0.0),
        new THREE.Vector3(0.0, 0.1, 0.0),
        new THREE.Vector3(0.0, 0.0, 0.0),
      ],
      [-0.055, -0.03, 0.0, 0.022, 0.03]
    );
  }

  function update(localT, normalizedT, camera, directorState) {
    const t = clamp(normalizedT, 0, 1);
    const uRig = directorState?.allowExtrapolate ? normalizedT : t;

    const fov = lerp(35.4, 32.0, smootherstep(0.0, 1.0, t));
    camera.fov = fov;
    camera.near = 0.5;
    camera.far = 900.0;
    camera.updateProjectionMatrix();

    if (rig) {
      rig.applyToCamera(camera, uRig, fov);
    }

    const resolve = smootherstep(0.66, 1.0, t);
    // Keep protoSpiral 100% invisible for normalizedT < 0.60 (pure macro Voronoi cosmic web at t=4s!)
    const protoReveal = smootherstep(0.60, 0.88, t);

    if (deepStars && deepStars.userData && deepStars.userData.uniforms) {
      deepStars.userData.uniforms.uTime.value = localT;
      deepStars.userData.uniforms.uPixelRatio.value = pixelRatio;
      applySharedStarfieldSync(deepStars, directorState);
    }

    if (webGalaxies) {
      webGalaxies.uniforms.uTime.value = localT;
      webGalaxies.uniforms.uResolve.value = resolve;
    }

    if (filamentTubes) {
      filamentTubes.uniforms.uTime.value = localT;
      filamentTubes.uniforms.uResolve.value = resolve;
    }

    if (superNodes) {
      superNodes.uniforms.uTime.value = localT;
      superNodes.uniforms.uResolve.value = resolve;
    }

    if (protoSpiral) {
      protoSpiral.group.visible = protoReveal > 0.001;
      protoSpiral.uniforms.uTime.value = localT;
      protoSpiral.uniforms.uResolve.value = protoReveal;
      const postGrow = Math.max(0.0, uRig - 1.0) * 1.4;
      const protoScale = lerp(0.56, 1.18, smootherstep(0.60, 1.0, t)) + postGrow;
      protoSpiral.group.scale.setScalar(protoScale);
    }

    if (fgFilament) {
      fgFilament.tubeUniforms.uTime.value = localT;
    }

    if (directorState) {
      directorState.bloomStrength = lerp(0.28, 0.36, resolve);
      directorState.streakStrength = lerp(0.14, 0.18, resolve);
      directorState.exposureOffset = 0.06;
      directorState.dofStrength = 0.0;
      directorState.flareWhite = 0.0;
      directorState.fadeBlack = directorState.suppressInterActFade
        ? 0.0
        : 1.0 - smootherstep(0.0, 0.085, t);
    }
  }

  function dispose() {
    if (deepStars && deepStars.userData && typeof deepStars.userData.dispose === 'function') {
      deepStars.userData.dispose();
    }
    if (webGalaxies) {
      webGalaxies.geometry.dispose();
      webGalaxies.material.dispose();
    }
    if (filamentTubes) {
      filamentTubes.geometry.dispose();
      filamentTubes.material.dispose();
    }
    if (superNodes) {
      superNodes.geometry.dispose();
      for (let i = 0; i < superNodes.materials.length; i++) {
        superNodes.materials[i].dispose();
      }
    }
    if (protoSpiral) {
      protoSpiral.geometries.forEach((g) => g.dispose());
      protoSpiral.materials.forEach((m) => m.dispose());
    }
    if (fgFilament) {
      fgFilament.geometries.forEach((g) => g.dispose());
      fgFilament.materials.forEach((m) => m.dispose());
    }
    scene.clear();
  }

  return {
    id: 'act1',
    scene,
    init,
    update,
    dispose,
  };
}

export default createAct1;
