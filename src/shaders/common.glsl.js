/**
 * Reusable WebGL2 / Three.js ShaderMaterial GLSL building blocks:
 * - GLSL_MATH: constants, saturate, remap, 2D rotation, precision-safe hashes, IGN dithering
 * - GLSL_BLACKBODY: physically accurate Kang et al. Planckian locus in linear Rec.709 RGB
 * - GLSL_NOISE: 3D simplex, fBM, ridged fBM, 3D Worley (F1, F2), and 3D divergence-free curl noise
 * - GLSL_VOLUMETRIC: Henyey-Greenstein, dual-lobe HG, and Beer-Powder scattering
 */

export const GLSL_MATH = /* glsl */ `
#ifndef PI
#define PI 3.141592653589793
#endif
#ifndef TAU
#define TAU 6.283185307179586
#endif

#ifndef saturate
float saturate(float x) { return clamp(x, 0.0, 1.0); }
vec2 saturate(vec2 x) { return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 x) { return clamp(x, 0.0, 1.0); }
vec4 saturate(vec4 x) { return clamp(x, 0.0, 1.0); }
#endif

float remap(float v, float inMin, float inMax, float outMin, float outMax) {
  return outMin + (v - inMin) * (outMax - outMin) / max(inMax - inMin, 1e-6);
}

float remapClamped(float v, float inMin, float inMax, float outMin, float outMax) {
  float t = clamp((v - inMin) / max(inMax - inMin, 1e-6), 0.0, 1.0);
  return mix(outMin, outMax, t);
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

// Precision-safe sin-free hashes (Dave Hoskins) for artifact-free GPU & SwiftShader execution
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

// Interleaved Gradient Noise (Jimenez 2014) for banding-free raymarch jitter & dithering
float ignDither(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy)));
}
`;

export const GLSL_BLACKBODY = /* glsl */ `
// Physically accurate Planckian blackbody color in linear Rec.709 RGB (1500K..40000K).
// Matches CPU blackbodyRGB() using Kang et al. CIE 1931 xy -> XYZ -> linear Rec.709.
vec3 blackbodyColor(float kelvin) {
  float T = clamp(kelvin, 1500.0, 40000.0);
  float invT = 1.0 / T;
  float invT2 = invT * invT;
  float invT3 = invT2 * invT;

  float x;
  if (T <= 4000.0) {
    x = -0.2661239e9 * invT3 - 0.2343589e6 * invT2 + 0.8776956e3 * invT + 0.179910;
  } else {
    x = -3.0258469e9 * invT3 + 2.1070379e6 * invT2 + 0.2226347e3 * invT + 0.240390;
  }

  float x2 = x * x;
  float x3 = x2 * x;
  float y;
  if (T <= 2222.0) {
    y = -1.1063814 * x3 - 1.34811020 * x2 + 2.18555832 * x - 0.20219683;
  } else if (T <= 4000.0) {
    y = -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867;
  } else {
    float yPlanck = 3.0817580 * x3 - 5.87338670 * x2 + 3.75112997 * x - 0.37001483;
    float yDaylight = -3.0 * x2 + 2.87 * x - 0.275;
    y = mix(yPlanck, yDaylight, smoothstep(4000.0, 5600.0, T));
  }

  float invY = 1.0 / max(y, 1e-5);
  float X = x * invY;
  float Y = 1.0;
  float Z = (1.0 - x - y) * invY;

  vec3 rgb;
  rgb.r =  3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  rgb.g = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
  rgb.b =  0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;

  rgb = max(rgb, vec3(0.0));
  float maxC = max(rgb.r, max(rgb.g, max(rgb.b, 1e-6)));
  return rgb / maxC;
}
`;

export const GLSL_NOISE = /* glsl */ `
// 3D Simplex Noise (Ashima / Gustavson)
vec4 _mod289_4(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 _mod289_3(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 _permute4(vec4 x) { return _mod289_4(((x * 34.0) + 1.0) * x); }
vec4 _taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise3(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = _mod289_3(i);
  vec4 p = _permute4(
    _permute4(
      _permute4(i.z + vec4(0.0, i1.z, i2.z, 1.0)) +
      i.y + vec4(0.0, i1.y, i2.y, 1.0)
    ) +
    i.x + vec4(0.0, i1.x, i2.x, 1.0)
  );

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = _taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

// Orthonormal domain rotation matrix to break octave axis alignment
const mat3 _FBM_ROT = mat3(
   0.80,  0.60,  0.00,
  -0.48,  0.64, -0.60,
  -0.36,  0.48,  0.80
);

float fbm3(vec3 p) {
  float value = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 5; i++) {
    value += amp * snoise3(p);
    norm += amp;
    p = _FBM_ROT * (p * 2.03 + vec3(17.13, 31.71, 11.37));
    amp *= 0.5;
  }
  return value / norm;
}

float ridgedFbm3(vec3 p) {
  float value = 0.0;
  float amp = 0.5;
  float weight = 1.0;
  float norm = 0.0;
  for (int i = 0; i < 5; i++) {
    float n = 1.0 - abs(snoise3(p));
    n = n * n * weight;
    weight = clamp(n * 1.65, 0.15, 1.0);
    value += n * amp;
    norm += amp;
    p = _FBM_ROT * (p * 2.08 + vec3(23.4, 9.2, 41.7));
    amp *= 0.5;
  }
  return value / norm;
}

// 3D Worley cellular noise returning vec2(F1, F2) Euclidean distances
vec2 worley3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);

  float f1 = 8.0;
  float f2 = 8.0;

  for (int z = -1; z <= 1; z++) {
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec3 neighbor = vec3(float(x), float(y), float(z));
        vec3 cellPt = fract(vec3(i + neighbor) * vec3(0.1031, 0.1030, 0.0973));
        cellPt += dot(cellPt, cellPt.yxz + 33.33);
        vec3 rnd = fract((cellPt.xxy + cellPt.yxx) * cellPt.zyx);
        vec3 diff = neighbor + rnd - f;
        float d2 = dot(diff, diff);
        if (d2 < f1) {
          f2 = f1;
          f1 = d2;
        } else if (d2 < f2) {
          f2 = d2;
        }
      }
    }
  }
  return vec2(sqrt(f1), sqrt(f2));
}

// Divergence-free 3D curl noise via symmetric finite differences
vec3 curlNoise3(vec3 p) {
  const float e = 0.015;
  vec3 dx = vec3(e, 0.0, 0.0);
  vec3 dy = vec3(0.0, e, 0.0);
  vec3 dz = vec3(0.0, 0.0, e);

  vec3 oB = vec3(31.416, -47.853, 12.793);
  vec3 oC = vec3(-93.127, 19.631, 67.421);

  float dAz_dy = snoise3(p + oC + dy) - snoise3(p + oC - dy);
  float dAy_dz = snoise3(p + oB + dz) - snoise3(p + oB - dz);

  float dAx_dz = snoise3(p + dz) - snoise3(p - dz);
  float dAz_dx = snoise3(p + oC + dx) - snoise3(p + oC - dx);

  float dAy_dx = snoise3(p + oB + dx) - snoise3(p + oB - dx);
  float dAx_dy = snoise3(p + dy) - snoise3(p - dy);

  float inv2e = 0.5 / e;
  return vec3(dAz_dy - dAy_dz, dAx_dz - dAz_dx, dAy_dx - dAx_dy) * inv2e;
}
`;

export const GLSL_VOLUMETRIC = /* glsl */ `
// Henyey-Greenstein phase function
float phaseHG(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * 3.141592653589793 * denom * sqrt(denom));
}

// Dual-lobe Henyey-Greenstein (forward Mie peak + subtle back-scatter lobe)
float phaseDualHG(float cosTheta, float gForward, float gBack, float blend) {
  return mix(phaseHG(cosTheta, gBack), phaseHG(cosTheta, gForward), clamp(blend, 0.0, 1.0));
}

// Beer-Lambert + Schneider-Wrenninge multi-scatter powder effect for luminous nebular/cloud rims
float beerPowder(float d, float cosTheta) {
  float beer = exp(-d);
  float powder = 1.0 - exp(-d * 2.0);
  float forwardMix = clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0);
  return mix(beer, beer * (1.0 + powder * 1.15), 0.35 + 0.65 * forwardMix);
}
`;
