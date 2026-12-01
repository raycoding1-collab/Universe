import * as THREE from 'three';
import { createRng, blackbodyRGB, clamp } from '../config.js';

const STARFIELD_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aIntensity;
attribute float aPhase;
attribute float aHero;

uniform float uTime;
uniform float uPixelRatio;
uniform float uBrightness;

varying vec3 vColor;
varying float vIntensity;
varying float vHero;
varying float vEnergyScale;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  // Sub-pixel Gaussian anti-aliasing: enforce a smooth minimum point kernel diameter
  // and conserve radiant energy via (rawSize / clampedSize)^2 to eliminate pan shimmer.
  float rawSize = aSize * uPixelRatio;
  float minSize = (aHero > 0.01 ? 8.5 : 2.7) * uPixelRatio;
  float maxSize = (aHero > 0.01 ? 26.0 : 12.0) * uPixelRatio;
  float clampedSize = clamp(rawSize, minSize, maxSize);
  gl_PointSize = clampedSize;

  float ratio = rawSize / max(clampedSize, 1e-4);
  vEnergyScale = min(ratio * ratio, 1.35);

  // Ultra-subtle slow scintillation only on faint stars (< 2.5% amplitude, zero disco twinkle)
  float twinkle = 1.0 + (1.0 - aHero) * 0.022 * sin(uTime * 1.15 + aPhase * 6.2831853);

  vColor = aColor;
  vIntensity = aIntensity * uBrightness * twinkle;
  vHero = aHero;
}
`;

const STARFIELD_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vIntensity;
varying float vHero;
varying float vEnergyScale;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  // Smooth analytic Gaussian PSF core + faint optical wing
  float coreFalloff = mix(10.5, 24.0, vHero);
  float core = exp(-r2 * coreFalloff);
  float halo = exp(-r2 * mix(3.2, 6.0, vHero)) * mix(0.16, 0.24, vHero);
  float profile = (core + halo) * vEnergyScale;

  // Delicate 4-point optical diffraction spikes strictly on top 0.3% brightest stars
  if (vHero > 0.01) {
    float ax = abs(p.x);
    float ay = abs(p.y);
    float radialFade = smoothstep(1.0, 0.12, sqrt(r2));
    float spikeH = exp(-ay * 26.0) * exp(-ax * 3.1);
    float spikeV = exp(-ax * 26.0) * exp(-ay * 3.1);
    float spikes = (spikeH + spikeV) * radialFade * 0.42 * vHero;
    profile += spikes;
  }

  // Smooth circular edge fade to zero at gl_PointCoord boundary (zero square artifacts)
  float edgeFade = smoothstep(1.0, 0.68, r2);
  float finalLum = profile * edgeFade * vIntensity;

  // Peak stars gently warm-whiten at their dense Airy core while retaining Planckian halo
  vec3 coreTint = mix(vColor, vec3(1.0), clamp(core * vIntensity * 0.35, 0.0, 0.72));
  vec3 outColor = coreTint * finalLum;

  if (max(outColor.r, max(outColor.g, outColor.b)) < 0.0005) discard;
  gl_FragColor = vec4(outColor, 1.0);
}
`;

/**
 * Sample realistic astronomical stellar effective temperature (K) weighted across
 * M/K/G/F/A/B/O spectral classes, clamped cleanly to [minTemp, maxTemp].
 */
function sampleStarTemperature(rng, minTemp, maxTemp) {
  const u = rng();
  let temp;
  if (u < 0.22) {
    // M / late K warm amber stars
    temp = 2800 + rng() * 1100;
  } else if (u < 0.48) {
    // K warm gold-ivory stars
    temp = 3900 + rng() * 1300;
  } else if (u < 0.72) {
    // G solar pure-white stars
    temp = 5200 + rng() * 1100;
  } else if (u < 0.87) {
    // F crisp white-blue stars
    temp = 6300 + rng() * 1600;
  } else if (u < 0.96) {
    // A icy white-blue stars
    temp = 7900 + rng() * 3200;
  } else {
    // Rare O/B supergiant crisp blue-white stars
    temp = 11500 + Math.pow(rng(), 1.6) * 18500;
  }
  return clamp(temp, minTemp, maxTemp);
}

/**
 * Creates a deep, anti-aliased 85,000+ star celestial sphere with power-law luminosity,
 * Planckian blackbody temperatures, subtle galactic plane concentration, and analytic
 * sub-pixel Gaussian anti-aliasing for shimmer-free cinema camera motion.
 */
export function createDeepStarfield(seed, options = {}) {
  const {
    count = 85000,
    radius = 380,
    brightness = 1.0,
    minTemp = 2800,
    maxTemp = 30000
  } = options;

  const rng = createRng(seed);

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const intensities = new Float32Array(count);
  const phases = new Float32Array(count);
  const heroes = new Float32Array(count);

  // Tilted galactic plane basis (~34 deg inclination to ecliptic)
  const galTilt = 0.59;
  const cosTilt = Math.cos(galTilt);
  const sinTilt = Math.sin(galTilt);
  const galYaw = 0.42;
  const cosYaw = Math.cos(galYaw);
  const sinYaw = Math.sin(galYaw);

  for (let i = 0; i < count; i++) {
    const phi = rng() * Math.PI * 2.0;

    // 72% isotropic deep sky + 28% gently concentrated toward the tilted galactic equator
    let cosTheta;
    if (rng() < 0.28) {
      // Soft exponential galactic band concentration (no sharp stripe)
      const sign = rng() < 0.5 ? -1.0 : 1.0;
      const lat = sign * (-Math.log(1.0 - rng() * 0.999) * 0.14);
      cosTheta = clamp(Math.sin(lat), -1.0, 1.0);
    } else {
      cosTheta = rng() * 2.0 - 1.0;
    }

    const sinTheta = Math.sqrt(Math.max(0.0, 1.0 - cosTheta * cosTheta));
    let x = sinTheta * Math.cos(phi);
    let y = cosTheta;
    let z = sinTheta * Math.sin(phi);

    // Rotate galactic frame into world frame
    const y1 = y * cosTilt - z * sinTilt;
    const z1 = y * sinTilt + z * cosTilt;
    const x2 = x * cosYaw + z1 * sinYaw;
    const z2 = -x * sinYaw + z1 * cosYaw;

    const r = radius * (0.85 + 0.30 * rng());
    const idx3 = i * 3;
    positions[idx3] = x2 * r;
    positions[idx3 + 1] = y1 * r;
    positions[idx3 + 2] = z2 * r;

    // Power-law luminosity distribution (IMF / astronomical magnitude curve)
    const lumU = rng();
    const isHero = lumU > 0.997; // Top 0.3% magnitude-0/1 hero stars
    let magPower;
    let starSize;
    let starIntensity;

    if (isHero) {
      const heroT = (lumU - 0.997) / 0.003;
      starSize = 7.0 + Math.pow(heroT, 0.7) * 7.5;
      starIntensity = 2.6 + Math.pow(heroT, 1.2) * 3.8;
      heroes[i] = 0.55 + 0.45 * heroT;
    } else {
      // Steep Salpeter-like distribution: abundant faint dust-pinpricks, crisp mid stars
      magPower = Math.pow(lumU, 4.2);
      starSize = 0.65 + magPower * 4.4;
      starIntensity = 0.11 + magPower * 2.15;
      heroes[i] = 0.0;
    }

    // Planckian blackbody color (slightly warmer bias for faintest stars, bluer chance for bright O/B)
    const temp = isHero && rng() < 0.45
      ? clamp(8500 + Math.pow(rng(), 1.3) * 21500, minTemp, maxTemp)
      : sampleStarTemperature(rng, minTemp, maxTemp);
    const [cr, cg, cb] = blackbodyRGB(temp);

    colors[idx3] = cr;
    colors[idx3 + 1] = cg;
    colors[idx3 + 2] = cb;

    sizes[i] = starSize;
    intensities[i] = starIntensity;
    phases[i] = rng();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aIntensity', new THREE.BufferAttribute(intensities, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aHero', new THREE.BufferAttribute(heroes, 1));

  const uniforms = {
    uTime: { value: 0.0 },
    uPixelRatio: { value: 1.0 },
    uBrightness: { value: brightness }
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: STARFIELD_VERT,
    fragmentShader: STARFIELD_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'DeepStarfield';
  points.frustumCulled = false;
  points.renderOrder = -10;
  points.userData.uniforms = uniforms;
  points.userData.dispose = () => {
    geometry.dispose();
    material.dispose();
  };

  return points;
}
