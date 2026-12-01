/**
 * Cinema HDR Post-Processing Shader Suite:
 * - FULLSCREEN_VERT: NDC quad vertex pass
 * - BRIGHT_PASS_FRAG: Soft-knee HDR luminance extraction (>1.5 bloom, >3.0 anamorphic streak)
 * - BLUR_FRAG: High-quality 9-tap separable Gaussian blur
 * - ANAMORPHIC_BLUR_FRAG: Wide 13-tap horizontal cinema anamorphic optical streak kernel
 * - CINEMA_COMPOSITE_FRAG: Corner-only chromatic aberration (<1.2px), optional edge DoF,
 *   ACES 2.0 / Stephen Hill RRT+ODT filmic tone mapping with smooth highlight desaturation,
 *   exact sRGB OETF, subtle anamorphic vignette, and luminance-weighted 2.5% fine film grain.
 */

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const BRIGHT_PASS_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform float uThreshold;
uniform float uKnee;

varying vec2 vUv;

void main() {
  vec3 color = max(texture2D(uTex, vUv).rgb, vec3(0.0));
  // Keep extreme solar fireflies bounded so anamorphic streak remains razor-thin & never chalky
  float cap = uThreshold >= 2.5 ? 14.0 : 28.0;
  color = min(color, vec3(cap));

  float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float knee = uThreshold >= 2.5 ? clamp(uKnee, 0.15, 0.28) : max(uKnee, 0.35);

  float rq = clamp(lum - uThreshold + knee, 0.0, 2.0 * knee);
  float soft = (rq * rq) / (4.0 * knee + 1e-5);
  float contribution = max(soft, lum - uThreshold);
  float weight = contribution / max(lum, 1e-5);

  gl_FragColor = vec4(color * max(weight, 0.0), 1.0);
}
`;

export const BLUR_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec2 uResolution;
uniform vec2 uDirection;

varying vec2 vUv;

void main() {
  vec2 texel = uDirection / max(uResolution, vec2(1.0));

  // 9-tap separable Gaussian kernel (normalized, zero ringing)
  vec3 sum = texture2D(uTex, vUv).rgb * 0.204164;
  sum += (texture2D(uTex, vUv + texel * 1.407333).rgb + texture2D(uTex, vUv - texel * 1.407333).rgb) * 0.304005;
  sum += (texture2D(uTex, vUv + texel * 3.294215).rgb + texture2D(uTex, vUv - texel * 3.294215).rgb) * 0.093913;

  gl_FragColor = vec4(sum, 1.0);
}
`;

export const ANAMORPHIC_BLUR_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec2 uResolution;
uniform float uStepScale;

varying vec2 vUv;

void main() {
  // Strictly purely horizontal (dy = 0.0, zero vertical spread) razor-thin Panavision streak
  float stepX = max(uStepScale, 1.0) / max(uResolution.x, 1.0);
  vec2 dir = vec2(stepX, 0.0);

  // Sharp exponential optical core + delicate fading horizontal tail: exp(-abs(i) * 0.28)
  vec3 sum = texture2D(uTex, vUv).rgb * 1.0000;
  float wSum = 1.0000;

  for (int i = 1; i <= 8; i++) {
    float fi = float(i);
    float w = exp(-fi * 0.28);
    vec2 off = dir * (fi * 1.85);
    sum += (texture2D(uTex, vUv + off).rgb + texture2D(uTex, vUv - off).rgb) * w;
    wSum += 2.0 * w;
  }
  sum /= wSum;

  // Soft optical compression prevents chalky milky-white bar blowout on extreme solar peaks
  float sLum = dot(sum, vec3(0.2126, 0.7152, 0.0722));
  sum *= 1.0 / (1.0 + 0.18 * sLum);

  // Physical Panavision cinema anamorphic cobalt-gold optical glass tint
  vec3 lensTint = vec3(0.76, 0.88, 1.15);
  gl_FragColor = vec4(sum * lensTint, 1.0);
}
`;

export const CINEMA_COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D uSceneTex;
uniform sampler2D uBloomTex;
uniform sampler2D uStreakTex;
uniform vec2 uResolution;
uniform float uTime;
uniform float uExposure;
uniform float uBloomStrength;
uniform float uStreakStrength;
uniform float uChromaticAberration;
uniform float uGrainStrength;
uniform float uVignetteStrength;
uniform float uFadeBlack;
uniform float uFlareWhite;
uniform float uDofStrength;
uniform float uDofFocusRadius;

varying vec2 vUv;

// Stephen Hill / ACES 2.0-inspired RRT + ODT matrices (GLSL column-major)
const mat3 ACES_INPUT_MAT = mat3(
  0.59719, 0.07600, 0.02840,
  0.35458, 0.90834, 0.13383,
  0.04823, 0.01566, 0.83777
);

const mat3 ACES_OUTPUT_MAT = mat3(
   1.60475, -0.10208, -0.00327,
  -0.53108,  1.10813, -0.07276,
  -0.07367, -0.00605,  1.07602
);

vec3 rrtAndOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmicToneMap(vec3 color) {
  // Smooth highlight desaturation rolloff for extreme HDR peaks (prevents neon blue/amber clipping)
  float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float desat = smoothstep(2.4, 14.0, lum) * 0.45;
  color = mix(color, vec3(lum), desat);

  vec3 ap1 = ACES_INPUT_MAT * color;
  ap1 = rrtAndOdtFit(ap1);
  vec3 outCol = ACES_OUTPUT_MAT * ap1;
  return clamp(outCol, 0.0, 1.0);
}

vec3 linearToSRGB(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

float hashGrain(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleSceneCA(vec2 uv, vec2 caUv) {
  float r = texture2D(uSceneTex, uv + caUv).r;
  float g = texture2D(uSceneTex, uv).g;
  float b = texture2D(uSceneTex, uv - caUv).b;
  return vec3(r, g, b);
}

void main() {
  vec2 res = max(uResolution, vec2(1.0));
  vec2 centered = vUv - 0.5;
  float r2 = dot(centered, centered);

  // Corner-only chromatic aberration (< 1.2 px at extreme corners, strictly zero in center)
  float cornerMask = smoothstep(0.14, 0.49, r2);
  float caPixels = clamp(uChromaticAberration, 0.0, 1.2) * cornerMask;
  vec2 radialDir = centered / max(sqrt(r2), 1e-4);
  vec2 caUv = radialDir * (caPixels / res);

  vec3 sceneCol = sampleSceneCA(vUv, caUv);

  // Optional subtle telephoto edge shallow-DoF soft bokeh (Act V 100mm lens feel)
  if (uDofStrength > 0.001) {
    float aspect = res.x / res.y;
    float focusDist = length(vec2(centered.x * aspect, centered.y)) * 1.45;
    float coc = smoothstep(uDofFocusRadius, uDofFocusRadius + 0.55, focusDist) * clamp(uDofStrength, 0.0, 1.0);

    if (coc > 0.005) {
      vec2 rad = (coc * 4.2) / res;
      vec3 bokeh = sceneCol;
      // 8-tap golden-angle disc for smooth circular bokeh without grid artifacts
      bokeh += texture2D(uSceneTex, vUv + rad * vec2( 1.000,  0.000)).rgb;
      bokeh += texture2D(uSceneTex, vUv + rad * vec2(-0.737,  0.675)).rgb;
      bokeh += texture2D(uSceneTex, vUv + rad * vec2( 0.088, -0.996)).rgb;
      bokeh += texture2D(uSceneTex, vUv + rad * vec2( 0.608,  0.794)).rgb;
      bokeh += texture2D(uSceneTex, vUv + rad * vec2(-0.985, -0.174)).rgb;
      bokeh += texture2D(uSceneTex, vUv + rad * vec2( 0.844, -0.536)).rgb;
      bokeh += texture2D(uSceneTex, vUv + rad * vec2(-0.260,  0.966)).rgb;
      bokeh += texture2D(uSceneTex, vUv + rad * vec2(-0.461, -0.887)).rgb;
      sceneCol = mix(sceneCol, bokeh / 9.0, clamp(coc * 0.85, 0.0, 0.85));
    }
  }

  // Combine linear HDR scene + restrained bloom + razor-thin Panavision anamorphic streak
  vec3 bloomCol = max(texture2D(uBloomTex, vUv).rgb, vec3(0.0));
  vec3 streakCol = max(texture2D(uStreakTex, vUv).rgb, vec3(0.0));
  // Preserve cobalt-gold anamorphic optical chroma without blowing out into a chalky white bar
  float streakPeak = max(streakCol.r, max(streakCol.g, streakCol.b));
  streakCol /= (1.0 + 0.28 * streakPeak);

  vec3 hdr = max(sceneCol, vec3(0.0));
  hdr += bloomCol * max(uBloomStrength, 0.0);
  hdr += streakCol * max(uStreakStrength, 0.0);

  // Warm-white solar flare transition wash in linear HDR space
  float flare = clamp(uFlareWhite, 0.0, 1.0);
  hdr += vec3(1.0, 0.96, 0.90) * (flare * flare * 8.5);

  // Camera exposure compensation in stops
  hdr *= exp2(uExposure);

  // Filmic ACES 2.0 / Stephen Hill RRT+ODT tone mapping
  vec3 mapped = acesFilmicToneMap(hdr);

  // Exact linear -> sRGB transfer
  vec3 srgb = linearToSRGB(mapped);

  // Subtle anamorphic optical vignette (never crushes deep space, frames cinema scope)
  vec2 vigCoord = centered * vec2(1.18, 1.42);
  float vig = 1.0 - smoothstep(0.28, 0.95, length(vigCoord)) * clamp(uVignetteStrength, 0.0, 1.0) * 0.52;
  srgb *= vig;

  // Global fade to black
  srgb *= (1.0 - clamp(uFadeBlack, 0.0, 1.0));

  // Luminance-weighted fine monochrome cinema film grain (~2.5% nominal) + TPDF 8-bit dither
  float frameSeed = fract(uTime * 24.0) * 17.31 + fract(uTime * 0.37) * 53.7;
  vec2 grainCoord = floor(gl_FragCoord.xy) + vec2(frameSeed * 19.1, frameSeed * 37.7);
  float g1 = hashGrain(grainCoord);
  float g2 = hashGrain(grainCoord + vec2(127.1, 311.7));
  float tpdf = g1 - g2; // Zero-mean triangular noise in [-1, 1]

  float srgbLum = dot(srgb, vec3(0.2126, 0.7152, 0.0722));
  // Strongest in shadows/midtones to prevent 8-bit banding; fades cleanly at true black & peak white
  float grainWeight = smoothstep(0.012, 0.095, srgbLum) * (1.0 - smoothstep(0.62, 0.99, srgbLum));
  float grainAmp = clamp(uGrainStrength, 0.0, 0.06) * grainWeight;

  // Subtle 0.5/255 anti-banding dither active everywhere above pure black
  float ditherAmp = 0.0022 * step(0.004, srgbLum);
  srgb += vec3(tpdf * (grainAmp + ditherAmp));

  gl_FragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
}
`;
