import * as THREE from 'three';

export const SEED = 42;
export const DURATION = 90.0;
export const FPS = 24;
export const ASPECT = 3840 / 1608;

export const QUALITY_PRESETS = {
  QA_FAST: {
    width: 1280,
    height: 536,
    starCount: 85000,
    galaxyStars: 160000,
    boulderCount: 12500,
    bhSteps: 96,
    pillarSteps: 64,
    pixelRatio: 1
  },
  PREVIEW: {
    width: 1920,
    height: 804,
    starCount: 90000,
    galaxyStars: 180000,
    boulderCount: 14000,
    bhSteps: 112,
    pillarSteps: 80,
    pixelRatio: 1
  },
  FINAL_4K: {
    width: 3840,
    height: 1608,
    starCount: 110000,
    galaxyStars: 220000,
    boulderCount: 16000,
    bhSteps: 128,
    pillarSteps: 96,
    pixelRatio: 1
  }
};

export const ACTS = [
  {
    id: 'act1',
    index: 0,
    title: 'Act I — The Cosmic Web',
    start: 0.0,
    end: 14.0,
    duration: 14.0,
    fovStart: 35.4,
    fovEnd: 33.0,
    exposureBase: 0.0,
    focalMm: '24mm'
  },
  {
    id: 'act2',
    index: 1,
    title: 'Act II — The Spiral Cathedral',
    start: 14.0,
    end: 30.0,
    duration: 16.0,
    fovStart: 25.0,
    fovEnd: 24.0,
    exposureBase: 0.0,
    focalMm: '35mm'
  },
  {
    id: 'act3',
    index: 2,
    title: 'Act III — Pillars of Creation',
    start: 30.0,
    end: 46.0,
    duration: 16.0,
    fovStart: 19.0,
    fovEnd: 17.5,
    exposureBase: 0.0,
    focalMm: '50mm'
  },
  {
    id: 'act4',
    index: 3,
    title: 'Act IV — The Relativistic Abyss',
    start: 46.0,
    end: 64.0,
    duration: 18.0,
    fovStart: 12.5,
    fovEnd: 11.5,
    exposureBase: 0.0,
    focalMm: '85mm'
  },
  {
    id: 'act5',
    index: 4,
    title: 'Act V — Genesis of Worlds',
    start: 64.0,
    end: 77.0,
    duration: 13.0,
    fovStart: 11.0,
    fovEnd: 10.5,
    exposureBase: 0.0,
    focalMm: '100mm'
  },
  {
    id: 'act6',
    index: 5,
    title: 'Act VI — The Pale Blue Threshold',
    start: 77.0,
    end: 90.0,
    duration: 13.0,
    fovStart: 17.5,
    fovEnd: 25.0,
    exposureBase: 0.0,
    focalMm: '50→35mm'
  }
];

/**
 * Mulberry32 deterministic PRNG returning floats in [0, 1).
 */
export function createRng(seed = SEED) {
  let state = seed >>> 0;
  return function rng() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(x, min, max) {
  return x < min ? min : x > max ? max : x;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

export function smootherstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

/**
 * Physically accurate Planckian blackbody locus in linear Rec.709 RGB [r, g, b]
 * for temperatures 1500K..40000K using Kang et al. CIE 1931 xy -> XYZ -> Rec.709.
 * Peak-normalized cleanly to max(r, g, b) = 1.0 with zero magenta shift.
 */
export function blackbodyRGB(kelvin) {
  const T = clamp(kelvin, 1500.0, 40000.0);
  const invT = 1.0 / T;
  const invT2 = invT * invT;
  const invT3 = invT2 * invT;

  let x;
  if (T <= 4000.0) {
    x = -0.2661239e9 * invT3 - 0.2343589e6 * invT2 + 0.8776956e3 * invT + 0.179910;
  } else {
    x = -3.0258469e9 * invT3 + 2.1070379e6 * invT2 + 0.2226347e3 * invT + 0.240390;
  }

  const x2 = x * x;
  const x3 = x2 * x;
  let y;
  if (T <= 2222.0) {
    y = -1.1063814 * x3 - 1.34811020 * x2 + 2.18555832 * x - 0.20219683;
  } else if (T <= 4000.0) {
    y = -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867;
  } else {
    const yPlanck = 3.0817580 * x3 - 5.87338670 * x2 + 3.75112997 * x - 0.37001483;
    // CIE D-illuminant chromatic adaptation ensures D65 (6504K) maps to pure [1,1,1] with zero magenta dip
    const yDaylight = -3.0 * x2 + 2.87 * x - 0.275;
    y = lerp(yPlanck, yDaylight, smoothstep(4000.0, 5600.0, T));
  }

  const Y = 1.0;
  const invY = 1.0 / Math.max(y, 1e-5);
  const X = x * invY;
  const Z = (1.0 - x - y) * invY;

  let r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  let g = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
  let b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;

  r = Math.max(r, 0.0);
  g = Math.max(g, 0.0);
  b = Math.max(b, 0.0);

  const maxC = Math.max(r, g, b, 1e-6);
  return [r / maxC, g / maxC, b / maxC];
}

function toVector3(pt) {
  if (pt instanceof THREE.Vector3) {
    return pt.clone();
  }
  return new THREE.Vector3(pt[0], pt[1], pt[2]);
}

function sampleScalarCatmullRom(values, u) {
  if (!values || values.length === 0) return 0.0;
  if (values.length === 1) return values[0];

  const n = values.length;
  const scaled = clamp(u, 0.0, 1.0) * (n - 1);
  const i1 = Math.min(Math.floor(scaled), n - 2);
  const t = scaled - i1;

  const p0 = values[Math.max(0, i1 - 1)];
  const p1 = values[i1];
  const p2 = values[Math.min(n - 1, i1 + 1)];
  const p3 = values[Math.min(n - 1, i1 + 2)];

  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2.0 * p1 +
      (-p0 + p2) * t +
      (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
      (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3)
  );
}

/**
 * C2-smooth centripetal Catmull-Rom camera trajectory rig with gimbal-lock-free
 * orthonormal look-at + roll basis construction.
 */
export class CatmullRomCameraRig {
  constructor(posPoints, targetPoints, rollPoints = null) {
    const posVecs = posPoints.map(toVector3);
    const targetVecs = targetPoints.map(toVector3);

    this.posCurve = new THREE.CatmullRomCurve3(posVecs, false, 'centripetal', 0.5);
    this.targetCurve = new THREE.CatmullRomCurve3(targetVecs, false, 'centripetal', 0.5);
    this.rollPoints = Array.isArray(rollPoints) ? rollPoints.slice() : null;

    this._pos = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._negForward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._rolledRight = new THREE.Vector3();
    this._rolledUp = new THREE.Vector3();
    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._fallbackUp = new THREE.Vector3(0, 0, 1);
    this._rotMat = new THREE.Matrix4();

    // Precompute exact boundary tangents (d/du at u=0 and u=1) for C2-smooth pre-roll / post-roll
    const eps = 0.01;
    this._posStart = this.posCurve.getPoint(0.0, new THREE.Vector3());
    this._posStartVel = this.posCurve.getPoint(eps, new THREE.Vector3()).sub(this._posStart).divideScalar(eps);
    this._posEnd = this.posCurve.getPoint(1.0, new THREE.Vector3());
    this._posEndVel = this._posEnd.clone().sub(this.posCurve.getPoint(1.0 - eps, new THREE.Vector3())).divideScalar(eps);

    this._tgtStart = this.targetCurve.getPoint(0.0, new THREE.Vector3());
    this._tgtStartVel = this.targetCurve.getPoint(eps, new THREE.Vector3()).sub(this._tgtStart).divideScalar(eps);
    this._tgtEnd = this.targetCurve.getPoint(1.0, new THREE.Vector3());
    this._tgtEndVel = this._tgtEnd.clone().sub(this.targetCurve.getPoint(1.0 - eps, new THREE.Vector3())).divideScalar(eps);

    this._rollStart = this.rollPoints ? sampleScalarCatmullRom(this.rollPoints, 0.0) : 0.0;
    this._rollStartVel = this.rollPoints
      ? (sampleScalarCatmullRom(this.rollPoints, eps) - this._rollStart) / eps
      : 0.0;
    this._rollEnd = this.rollPoints ? sampleScalarCatmullRom(this.rollPoints, 1.0) : 0.0;
    this._rollEndVel = this.rollPoints
      ? (this._rollEnd - sampleScalarCatmullRom(this.rollPoints, 1.0 - eps)) / eps
      : 0.0;
  }

  sample(u, outPos = new THREE.Vector3(), outTarget = new THREE.Vector3()) {
    if (u < 0.0) {
      // C2-smooth pre-roll along exact initial velocity tangent (d/du = 1, d2/du2 = 0 at u = 0)
      const du = -0.32 * Math.tanh(-u / 0.32);
      outPos.copy(this._posStart).addScaledVector(this._posStartVel, du);
      outTarget.copy(this._tgtStart).addScaledVector(this._tgtStartVel, du);
      const roll = this._rollStart + this._rollStartVel * du;
      return { position: outPos, target: outTarget, roll };
    }
    if (u > 1.0) {
      // C2-smooth post-roll along exact exit velocity tangent (d/du = 1, d2/du2 = 0 at u = 1)
      const du = 0.28 * Math.tanh((u - 1.0) / 0.28);
      outPos.copy(this._posEnd).addScaledVector(this._posEndVel, du);
      outTarget.copy(this._tgtEnd).addScaledVector(this._tgtEndVel, du);
      const roll = this._rollEnd + this._rollEndVel * du;
      return { position: outPos, target: outTarget, roll };
    }
    const t = clamp(u, 0.0, 1.0);
    this.posCurve.getPoint(t, outPos);
    this.targetCurve.getPoint(t, outTarget);
    const roll = this.rollPoints ? sampleScalarCatmullRom(this.rollPoints, t) : 0.0;
    return { position: outPos, target: outTarget, roll };
  }

  applyToCamera(camera, u, fovDeg = null) {
    const { position, target, roll } = this.sample(u, this._pos, this._target);

    camera.position.copy(position);
    this._forward.subVectors(target, position);
    if (this._forward.lengthSq() < 1e-10) {
      this._forward.set(0, 0, -1);
    } else {
      this._forward.normalize();
    }

    const refUp = Math.abs(this._forward.dot(this._worldUp)) > 0.998
      ? this._fallbackUp
      : this._worldUp;

    this._right.crossVectors(this._forward, refUp).normalize();
    this._up.crossVectors(this._right, this._forward).normalize();

    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    this._rolledRight
      .copy(this._right)
      .multiplyScalar(cosR)
      .addScaledVector(this._up, sinR)
      .normalize();
    this._rolledUp
      .copy(this._up)
      .multiplyScalar(cosR)
      .addScaledVector(this._right, -sinR)
      .normalize();

    this._negForward.copy(this._forward).negate();
    this._rotMat.makeBasis(this._rolledRight, this._rolledUp, this._negForward);
    camera.quaternion.setFromRotationMatrix(this._rotMat);
    camera.up.copy(this._rolledUp);

    if (fovDeg !== null && fovDeg !== undefined && Math.abs(camera.fov - fovDeg) > 1e-5) {
      camera.fov = fovDeg;
      camera.updateProjectionMatrix();
    }

    camera.updateMatrixWorld(true);
    return { position, target, roll };
  }
}

/**
 * Returns the active act metadata and local/normalized timestamps for global time t in [0, DURATION].
 */
export function getActAtTime(t) {
  const clampedT = clamp(t, 0.0, DURATION);

  for (let i = 0; i < ACTS.length; i++) {
    const act = ACTS[i];
    const isLast = i === ACTS.length - 1;
    if (clampedT >= act.start && (clampedT < act.end || (isLast && clampedT <= act.end))) {
      const localT = clamp(clampedT - act.start, 0.0, act.duration);
      const normalizedT = clamp(localT / act.duration, 0.0, 1.0);
      return {
        actIndex: i,
        act,
        localT,
        normalizedT
      };
    }
  }

  const last = ACTS[ACTS.length - 1];
  return {
    actIndex: ACTS.length - 1,
    act: last,
    localT: last.duration,
    normalizedT: 1.0
  };
}
