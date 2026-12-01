import { GLSL_MATH, GLSL_NOISE, GLSL_VOLUMETRIC } from './common.glsl.js';

/**
 * Shared procedural large-scale swirling planetary weather & cyclonic cloud density field used by:
 * - PLANET_SURFACE_FRAG (for unmistakable directional cloud drop shadows on oceans & continents)
 * - PLANET_CLOUDS_FRAG (for distinct high-altitude planetary weather bands & spiral storm fronts)
 */
const GLSL_PLANET_CLOUD_FIELD = /* glsl */ `
// Apply a smooth localized cyclonic swirl twist around a seeded storm center on the unit sphere
vec3 applyCycloneSwirl(vec3 p, vec3 center, float radius, float strength) {
  vec3 c = normalize(center);
  vec3 delta = p - c;
  float d2 = dot(delta, delta);
  float r2 = radius * radius;
  if (d2 >= r2) return p;
  float falloff = 1.0 - d2 / r2;
  float angle = strength * falloff * falloff;
  // Rodrigues rotation of p around storm axis c
  float ca = cos(angle);
  float sa = sin(angle);
  return p * ca + cross(c, p) * sa + c * dot(c, p) * (1.0 - ca);
}

float evalPlanetCloudDensity(vec3 objDir, float time, float cloudCover) {
  float lat = asin(clamp(objDir.y, -1.0, 1.0));

  // Differential planetary trade winds & jet-stream zonal shear
  float zonalShift = time * (0.016 + 0.012 * cos(lat * 2.0)) + 0.35 * sin(lat * 3.0);
  mat2 spin = rot2(zonalShift);
  vec3 p = vec3(spin * objDir.xz, objDir.y).xzy;

  // 4 sweeping mid-latitude & subtropical cyclonic gyres (gentle atmospheric swirl, zero harsh brushstrokes)
  p = applyCycloneSwirl(p, vec3( 0.62,  0.52,  0.58), 0.62,  1.65);
  p = applyCycloneSwirl(p, vec3(-0.74,  0.38,  0.55), 0.58,  1.50);
  p = applyCycloneSwirl(p, vec3( 0.45, -0.56, -0.69), 0.64, -1.75);
  p = applyCycloneSwirl(p, vec3(-0.55, -0.42,  0.72), 0.56, -1.45);

  // Smooth large-scale atmospheric flow warp
  vec3 flow = vec3(
    snoise3(p * 1.40 + vec3(2.1, -1.4, 3.8 + time * 0.01)),
    snoise3(p * 1.40 + vec3(-4.2, 3.1, -1.9)),
    snoise3(p * 1.40 + vec3(1.7, 5.2, -2.7))
  ) * 0.24;
  vec3 q = p + flow;

  // Elongated trade-wind weather bands + sweeping frontal arms + delicate wispy cirrus sub-detail
  vec3 banded = vec3(q.x * 1.30, q.y * 2.85, q.z * 1.30);
  float macroBands = fbm3(banded + vec3(3.1, -1.7, 5.4));
  float frontalWisps = fbm3(q * 3.15 - flow * 1.15 + vec3(11.3, 7.2, -4.1));
  float fineCirrus = fbm3(q * 6.50 + flow * 0.65 + vec3(-6.2, 4.9, 9.1));

  // ITCZ equatorial cloud river + mid-latitude frontal belts (clear sapphire ocean windows in subtropics)
  float latMask = 0.78 + 0.28 * exp(-pow(abs(lat) - 0.04, 2.0) * 16.0)
                       + 0.26 * exp(-pow(abs(lat) - 0.76, 2.0) * 9.5)
                       - 0.26 * exp(-pow(abs(lat) - 0.36, 2.0) * 16.0);

  float baseVapor = (macroBands * 0.54 + frontalWisps * 0.30 + fineCirrus * 0.16) * latMask;
  float vaporNorm = clamp(baseVapor * 0.78 + 0.49 + (clamp(cloudCover, 0.0, 1.0) - 0.5) * 0.36, 0.0, 1.0);

  // Soft wispy multi-octave feathering: smooth translucent cirrus borders around fuller storm cores
  float rawCloud = smoothstep(0.30, 0.86, vaporNorm);
  float wispDetail = smoothstep(-0.36, 0.54, fineCirrus);
  float wispyEdge = mix(wispDetail, 1.0, smoothstep(0.45, 0.88, rawCloud));
  return rawCloud * (0.46 + 0.54 * wispyEdge);
}
`;

export const PLANET_SURFACE_VERT = /* glsl */ `
uniform vec3 uSunDir;

varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunObjDir;

void main() {
  vObjDir = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  // Transform world sun direction into planet object space via orthogonal rotation transpose
  vec3 sunW = normalize(uSunDir);
  vSunObjDir = normalize(vec3(
    dot(modelMatrix[0].xyz, sunW),
    dot(modelMatrix[1].xyz, sunW),
    dot(modelMatrix[2].xyz, sunW)
  ));

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const PLANET_SURFACE_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform float uTime;
uniform float uCloudCover;
uniform float uCloudShadowStrength;
uniform float uCityLightsStrength;
uniform float uCloudAltitude;

varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunObjDir;

${GLSL_MATH}
${GLSL_NOISE}
${GLSL_PLANET_CLOUD_FIELD}

// Smooth large-scale NASA Blue Marble tectonic continental relief (zero high-freq salt-and-pepper crunch)
float evalTerrainHeight(vec3 p) {
  vec3 warp = vec3(
    snoise3(p * 1.15 + vec3(4.2, 1.1, -3.7)),
    snoise3(p * 1.15 + vec3(-2.8, 5.4, 2.9)),
    snoise3(p * 1.15 + vec3(1.9, -4.3, 6.1))
  ) * 0.24;

  float cont = fbm3((p + warp) * 1.55 + vec3(2.4, -0.8, 1.5));
  float coast = snoise3(p * 3.1 + warp * 0.9) * 0.14;
  float h = cont + coast - 0.04;

  if (h > 0.0) {
    float ridge = ridgedFbm3(p * 4.4 + warp * 1.2);
    float mountainMask = smoothstep(0.06, 0.38, h);
    h += pow(ridge, 1.75) * 0.24 * mountainMask;
  }
  return h;
}

// Clean physically based GGX microfacet specular glint for calm deep sapphire oceans
float ggxSpecular(vec3 N, vec3 V, vec3 L, float roughness) {
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float NdotV = max(dot(N, V), 1e-4);
  float NdotL = max(dot(N, L), 1e-4);
  float VdotH = max(dot(V, H), 0.0);

  float a = roughness * roughness;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * denom * denom + 1e-5);

  float k = (roughness + 1.0);
  k = (k * k) * 0.125;
  float gV = NdotV / (NdotV * (1.0 - k) + k);
  float gL = NdotL / (NdotL * (1.0 - k) + k);
  float G = gV * gL;

  float F = 0.02 + 0.98 * pow(1.0 - VdotH, 5.0);
  return (D * G * F) / max(4.0 * NdotV * NdotL, 1e-4);
}

void main() {
  vec3 objDir = normalize(vObjDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 sunObj = normalize(vSunObjDir);

  float lat = abs(objDir.y);
  float h = evalTerrainHeight(objDir);
  float isLand = smoothstep(-0.005, 0.010, h);

  // Subtle mountain normal shading on continents (smooth photographic relief, zero crunchy noise)
  vec3 perturbedN = N;
  if (isLand > 0.01) {
    vec3 upRef = abs(objDir.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 t1 = normalize(cross(upRef, objDir));
    vec3 t2 = normalize(cross(objDir, t1));
    float eps = 0.0065;
    float hx = evalTerrainHeight(normalize(objDir + t1 * eps));
    float hy = evalTerrainHeight(normalize(objDir + t2 * eps));
    vec3 gradObj = (t1 * (hx - h) + t2 * (hy - h)) / eps;

    vec3 upRefW = abs(N.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 tw1 = normalize(cross(upRefW, N));
    vec3 tw2 = normalize(cross(N, tw1));
    float slopeX = dot(gradObj, t1);
    float slopeY = dot(gradObj, t2);
    perturbedN = normalize(N - (tw1 * slopeX + tw2 * slopeY) * (0.16 * isLand));
  }

  // Smooth NASA Blue Marble biome palette (linear Rec.709)
  float moisture = snoise3(objDir * 2.2 + vec3(-7.4, 2.3, 4.9)) * 0.5 + 0.5;
  float aridity = smoothstep(0.10, 0.42, lat) * (1.0 - smoothstep(0.46, 0.68, lat)) * (1.0 - moisture * 0.68);
  float polarIce = smoothstep(0.80, 0.91, lat + snoise3(objDir * 3.2) * 0.07);

  // Deep smooth sapphire-navy ocean + delicate coastal turquoise continental shelf
  vec3 deepOcean = vec3(0.012, 0.045, 0.115);
  vec3 shallowOcean = vec3(0.022, 0.105, 0.168);
  float shelfMask = smoothstep(-0.12, 0.0, h);
  vec3 oceanCol = mix(deepOcean, shallowOcean, pow(shelfMask, 2.4));

  // Smooth continental biomes: deep olive-emerald forest, warm savannah, ochre desert, alpine granite, snow
  vec3 forestCol = vec3(0.024, 0.068, 0.032);
  vec3 oliveCol = vec3(0.064, 0.092, 0.044);
  vec3 desertCol = vec3(0.242, 0.172, 0.094);
  vec3 rockCol = vec3(0.112, 0.104, 0.094);
  vec3 snowCol = vec3(0.74, 0.78, 0.84);

  vec3 landCol = mix(forestCol, oliveCol, smoothstep(0.32, 0.70, moisture));
  landCol = mix(landCol, desertCol, clamp(aridity * 1.18, 0.0, 0.92));
  landCol = mix(landCol, rockCol, smoothstep(0.19, 0.38, h));
  landCol = mix(landCol, snowCol, smoothstep(0.34, 0.50, h));

  vec3 albedo = mix(oceanCol, landCol, isLand);
  albedo = mix(albedo, snowCol, polarIce * 0.94);

  // Gentle atmospheric cloud drop shadow projection onto smooth oceans & continents
  float cloudAlt = clamp(uCloudAltitude, 0.014, 0.022);
  float NdotL = dot(N, L);
  float sunElev = max(dot(objDir, sunObj), 0.18);
  vec3 shadowSampleDir = normalize(objDir + sunObj * (cloudAlt / sunElev));
  float cloudShadowDensity = evalPlanetCloudDensity(shadowSampleDir, uTime, uCloudCover);
  float shadowShape = smoothstep(0.25, 0.78, cloudShadowDensity);
  float shadowMask = 1.0 - shadowShape * clamp(uCloudShadowStrength * 0.52, 0.0, 0.55) * smoothstep(-0.04, 0.18, NdotL);

  // Twilight terminator atmospheric sunlight reddening (daylight white -> burnt amber/copper twilight)
  float diffuseNdotL = max(dot(perturbedN, L), 0.0);
  float terminatorBand = smoothstep(-0.10, 0.26, NdotL);
  vec3 twilightTint = mix(vec3(1.18, 0.36, 0.10), vec3(1.0, 0.97, 0.93), smoothstep(-0.02, 0.30, NdotL));
  vec3 sunLight = twilightTint * 2.50 * terminatorBand * shadowMask;

  // Diffuse shading + subtle Rayleigh sky ambient fill on sunlit hemisphere
  vec3 skyAmbient = vec3(0.016, 0.042, 0.102) * smoothstep(-0.12, 0.40, NdotL) * (0.40 + 0.60 * shadowMask);
  vec3 color = albedo * (sunLight * diffuseNdotL + skyAmbient);

  // Smooth physical GGX ocean sun-glint (calm broad reflection attenuated by cloud drop shadows)
  float oceanMask = (1.0 - isLand) * (1.0 - polarIce);
  if (oceanMask > 0.01 && NdotL > -0.02) {
    float waveRough = 0.115 + 0.025 * (snoise3(objDir * 9.0 + vec3(uTime * 0.03)) * 0.5 + 0.5);
    float spec = ggxSpecular(N, V, L, waveRough);
    color += sunLight * spec * oceanMask * 1.48 * smoothstep(-0.02, 0.12, NdotL);
  }

  // Delicate Rayleigh cobalt-to-amber aerial perspective toward the sunlit limb
  float viewRim = pow(1.0 - max(dot(N, V), 0.0), 3.4);
  vec3 limbHaze = mix(vec3(0.95, 0.36, 0.10), vec3(0.14, 0.44, 0.98), smoothstep(-0.08, 0.30, NdotL));
  color += limbHaze * viewRim * 0.38 * smoothstep(-0.14, 0.24, NdotL);

  // Delicate yet unmistakable ISS-style warm golden night-side coastal & metropolitan city light webs
  float nightMask = smoothstep(-0.05, -0.20, NdotL);
  if (nightMask > 0.002 && isLand > 0.22 && uCityLightsStrength > 0.001) {
    float coastalBias = (0.36 + 0.64 * smoothstep(0.28, 0.006, h)) * smoothstep(0.002, 0.015, h);
    float temperateMask = (1.0 - smoothstep(0.56, 0.76, lat)) * (1.0 - polarIce) * (1.0 - aridity * 0.58);
    float popCluster = smoothstep(-0.06, 0.42, fbm3(objDir * 4.8 + vec3(19.2, -8.4, 3.1)));

    // Ultra-fine crisp coastal metro hubs, town pinpoints & delicate golden connecting webs
    vec2 w1 = worley3(objDir * 34.0);
    vec2 w2 = worley3(objDir * 74.0);
    float metroCore = pow(smoothstep(0.30, 0.0, w1.x), 2.5);
    float metroHalo = pow(smoothstep(0.44, 0.0, w1.x), 2.3) * 0.30;
    float townPin = pow(smoothstep(0.28, 0.0, w2.x), 2.6) * 0.85;
    float highwayWeb = smoothstep(0.064, 0.0, w1.y - w1.x) * 0.32 * smoothstep(0.45, 0.05, w1.x);

    float lights = (metroCore * 1.45 + metroHalo + townPin + highwayWeb) * popCluster * coastalBias * temperateMask * isLand * nightMask;

    // Overhead swirling cloud bands softly veil city lights on the night hemisphere
    float nightCloud = evalPlanetCloudDensity(objDir, uTime, uCloudCover);
    lights *= (1.0 - nightCloud * 0.42);

    vec3 cityColor = mix(vec3(1.0, 0.66, 0.24), vec3(1.0, 0.78, 0.36), clamp(metroCore + townPin * 0.6, 0.0, 1.0));
    color += cityColor * lights * 4.65 * uCityLightsStrength;
  }

  gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

export const PLANET_CLOUDS_VERT = /* glsl */ `
uniform vec3 uSunDir;

varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunObjDir;

void main() {
  vObjDir = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  vec3 sunW = normalize(uSunDir);
  vSunObjDir = normalize(vec3(
    dot(modelMatrix[0].xyz, sunW),
    dot(modelMatrix[1].xyz, sunW),
    dot(modelMatrix[2].xyz, sunW)
  ));

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const PLANET_CLOUDS_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform float uTime;
uniform float uCloudCover;

varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunObjDir;

${GLSL_MATH}
${GLSL_NOISE}
${GLSL_VOLUMETRIC}
${GLSL_PLANET_CLOUD_FIELD}

void main() {
  vec3 objDir = normalize(vObjDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 sunObj = normalize(vSunObjDir);

  float density = evalPlanetCloudDensity(objDir, uTime, uCloudCover);
  if (density < 0.008) discard;

  // Soft sunlit cloud-top self-shadowing & delicate crest relief along solar tangent
  vec3 sunTanObj = sunObj - objDir * dot(sunObj, objDir);
  float tanLen = length(sunTanObj);
  vec3 stepDir = tanLen > 1e-4 ? (sunTanObj / tanLen) : sunObj;
  float dTowardSun = evalPlanetCloudDensity(normalize(objDir + stepDir * 0.0085), uTime, uCloudCover);
  float crest = clamp(0.86 + (density - dTowardSun) * 1.15, 0.55, 1.16);

  // Fine high-altitude wispy vapor sub-detail for gossamer feathered cloud borders
  float fineWisp = snoise3(objDir * 13.5 + vec3(uTime * 0.015, -3.2, 5.1)) * 0.5 + 0.5;
  float featheredDensity = smoothstep(0.05, 0.90, density) * (0.80 + 0.20 * fineWisp);

  float NdotL = dot(N, L);
  float cosTheta = dot(-V, L);

  // Smooth eclipse & night-side darkening (clouds go true dark on the night hemisphere)
  float dayLit = smoothstep(-0.14, 0.24, NdotL);
  float directSun = smoothstep(-0.05, 0.26, NdotL);

  // Twilight reddening across the terminator + silver-lining Mie forward scatter
  vec3 sunTint = mix(vec3(1.18, 0.36, 0.10), vec3(1.0, 0.98, 0.95), smoothstep(-0.06, 0.28, NdotL));
  float silverLining = phaseHG(cosTheta, 0.72) * (1.0 - featheredDensity * 0.58) * smoothstep(-0.20, 0.15, NdotL) * 0.65;

  // Soft Rayleigh sky fill on sunlit cloud undersides
  vec3 skyFill = vec3(0.065, 0.130, 0.255) * dayLit;
  vec3 cloudAlbedo = vec3(0.88, 0.91, 0.96);

  vec3 litColor = cloudAlbedo * (sunTint * (directSun * crest * 1.92 + silverLining) + skyFill);
  litColor *= smoothstep(-0.22, -0.02, NdotL);

  // Semi-transparent mid-altitude vapor (0.62-0.85 peak opacity, never thick opaque chalk slabs)
  float alpha = clamp(pow(featheredDensity, 0.92) * 0.80, 0.0, 0.85);
  gl_FragColor = vec4(max(litColor, vec3(0.0)), alpha);
}
`;

export const ATMOSPHERE_VERT = /* glsl */ `
varying vec3 vWorldPos;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const ATMOSPHERE_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uAtmoRadius;
uniform float uIntensity;
uniform float uMieG;

varying vec3 vWorldPos;

${GLSL_MATH}
${GLSL_VOLUMETRIC}

// Analytical ray-sphere intersection returning vec2(tNear, tFar)
vec2 raySphere(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - rad * rad;
  float h = b * b - c;
  if (h < 0.0) return vec2(1e6, -1e6);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

void main() {
  vec3 ro = cameraPosition - uPlanetCenter;
  vec3 rd = normalize(vWorldPos - cameraPosition);
  vec3 sunDir = normalize(uSunDir);

  float rPlanet = max(uPlanetRadius, 0.01);
  float rAtmo = max(uAtmoRadius, rPlanet * 1.04);
  float atmoThickness = rAtmo - rPlanet;

  vec2 atmoHit = raySphere(ro, rd, rAtmo);
  if (atmoHit.y <= 0.0) discard;

  float tStart = max(atmoHit.x, 0.0);
  float tEnd = atmoHit.y;

  // Clip ray against solid planet sphere so atmosphere terminates cleanly at the surface
  vec2 planetHit = raySphere(ro, rd, rPlanet * 0.998);
  bool hitsPlanet = (planetHit.x > 0.0 && planetHit.x < tEnd);
  if (hitsPlanet) {
    tEnd = planetHit.x;
  }

  float rayLen = tEnd - tStart;
  if (rayLen <= 1e-5) discard;

  // Compute normalized radial impact altitude for organic outer halo feathering (ZERO hard shell edge!)
  float tClosest = max(-dot(ro, rd), 0.0);
  float rClosest = length(ro + rd * tClosest);
  float edgeNorm = clamp((rClosest - rPlanet) / max(atmoThickness, 1e-4), 0.0, 1.0);
  float outerFeather = hitsPlanet ? 1.0 : (pow(1.0 - edgeNorm, 2.2) * smoothstep(1.0, 0.68, edgeNorm));
  if (outerFeather < 0.001) discard;

  // Scale heights normalized to atmospheric shell thickness
  float H_R = atmoThickness * 0.22;
  float H_M = atmoThickness * 0.10;

  // Physically based Rayleigh (electric cobalt-cyan blue) & Mie (delicate eclipse forward glow)
  vec3 betaR = vec3(5.6, 13.8, 33.6) / (atmoThickness * 12.2);
  vec3 betaM = vec3(17.5) / (atmoThickness * 12.5);

  const int PRIMARY_STEPS = 10;
  const int LIGHT_STEPS = 4;

  float dt = rayLen / float(PRIMARY_STEPS);
  float jitter = ignDither(gl_FragCoord.xy) * 0.5;

  vec3 totalR = vec3(0.0);
  vec3 totalM = vec3(0.0);
  float optDepthR = 0.0;
  float optDepthM = 0.0;

  for (int i = 0; i < PRIMARY_STEPS; i++) {
    float t = tStart + (float(i) + 0.5 + jitter * 0.35) * dt;
    vec3 samplePos = ro + rd * t;
    float height = max(length(samplePos) - rPlanet, 0.0);

    float densR = exp(-height / H_R) * dt;
    float densM = exp(-height / H_M) * dt;
    optDepthR += densR;
    optDepthM += densM;

    vec2 sunAtmo = raySphere(samplePos, sunDir, rAtmo);
    vec2 sunPlanet = raySphere(samplePos, sunDir, rPlanet * 0.996);

    if (sunPlanet.x > 0.0) {
      continue;
    }

    float dtL = sunAtmo.y / float(LIGHT_STEPS);
    float lightDepthR = 0.0;
    float lightDepthM = 0.0;

    for (int j = 0; j < LIGHT_STEPS; j++) {
      vec3 lp = samplePos + sunDir * ((float(j) + 0.5) * dtL);
      float lh = max(length(lp) - rPlanet, 0.0);
      lightDepthR += exp(-lh / H_R) * dtL;
      lightDepthM += exp(-lh / H_M) * dtL;
    }

    vec3 tau = betaR * (optDepthR + lightDepthR) + betaM * 1.15 * (optDepthM + lightDepthM);
    vec3 attenuation = exp(-tau);

    totalR += densR * attenuation;
    totalM += densM * attenuation;
  }

  float cosTheta = dot(rd, sunDir);
  float phaseR = 3.0 / (16.0 * PI) * (1.0 + cosTheta * cosTheta);
  float g = clamp(uMieG, 0.55, 0.93);
  float phaseM = phaseHG(cosTheta, g);

  // Delicate refracted burnt-amber/copper twilight glow wrapping right along the lower sunset/eclipse horizon
  vec3 limbDir = normalize(ro + rd * (0.5 * (tStart + tEnd)));
  float limbSunDot = dot(limbDir, sunDir);
  float terminatorArc = exp(-pow((limbSunDot + 0.03) / 0.16, 2.0)) * (hitsPlanet ? 0.25 : 1.0);
  vec3 refractedAmber = vec3(1.25, 0.42, 0.11) * terminatorArc * (0.32 + 0.68 * exp(-edgeNorm * 3.8)) * 0.42;

  // Delicate electric cobalt-blue upper-atmosphere Rayleigh scattering wrapping smoothly above & adjacent
  // to the sunlit/diamond-ring side of the burnt-amber eclipse ring (authentic ISS orbital sunrise gradient)
  float sunlitShoulder = smoothstep(-0.22, 0.26, limbSunDot);
  float diamondGlow = smoothstep(0.62, 0.992, cosTheta) * smoothstep(-0.34, 0.12, limbSunDot);
  float upperRayleighBand = hitsPlanet ? 0.22 : (smoothstep(0.04, 0.30, edgeNorm) * pow(1.0 - edgeNorm, 1.45));
  vec3 eclipseCobalt = vec3(0.10, 0.42, 1.22) * upperRayleighBand * (0.34 * sunlitShoulder + 0.92 * diamondGlow);

  vec3 scatter = (totalR * betaR * phaseR * 1.42 + totalM * betaM * phaseM * 0.68) * 17.5;
  scatter = (scatter + refractedAmber + eclipseCobalt) * max(uIntensity, 0.0) * outerFeather;

  if (hitsPlanet) {
    scatter *= 0.48;
  }

  // Lift alpha gently on faint upper-limb cobalt so AdditiveBlending preserves the silky amber-to-cobalt gradient
  float peakC = max(scatter.r, max(scatter.g, scatter.b));
  float alpha = clamp(pow(max(peakC, 1e-4), 0.72), 0.0, 1.0);
  gl_FragColor = vec4(max(scatter, vec3(0.0)), alpha);
}
`;

export const AURORA_VERT = /* glsl */ `
uniform float uTime;

varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;

void main() {
  vUv = uv;
  vObjDir = normalize(position);

  // Gentle low-frequency volumetric ribbon undulation along the polar curtain
  float lon = atan(position.z, position.x);
  float sway = (sin(lon * 3.0 + uTime * 0.35) * 0.55 + cos(lon * 5.0 - uTime * 0.25) * 0.45) * 0.012 * uv.y;
  vec3 displaced = position + normal * sway;

  vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const AURORA_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform float uIntensity;

varying vec3 vObjDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;

${GLSL_MATH}
${GLSL_NOISE}

void main() {
  vec3 dir = normalize(vObjDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  float v = clamp(vUv.y, 0.0, 1.0);
  float lon = atan(dir.z, dir.x);
  vec2 circle = vec2(cos(lon), sin(lon));

  // Silky, undulating curtain folds + organic azimuthal wave breakups (zero floating solid bar!)
  float wave1 = snoise3(vec3(circle * 2.2, uTime * 0.14 + v * 0.35));
  float wave2 = snoise3(vec3(circle * 4.5 + vec2(wave1 * 0.65, -wave1 * 0.55), uTime * 0.22 + v * 0.45));
  float azWave = snoise3(vec3(cos(lon) * 2.5, sin(lon) * 2.5, uTime * 0.08));
  float azBreakup = smoothstep(0.15, 0.82, azWave * 0.62 + 0.38);

  float curtainFlow = azBreakup
                    * (0.56 + 0.44 * smoothstep(-0.65, 0.65, wave1))
                    * (0.64 + 0.36 * smoothstep(-0.55, 0.70, wave2));

  // Organically breathing curtain height & silky vertical feathering (zero hard top/bottom cutoff!)
  float vMod = clamp(v / (0.80 + 0.20 * (wave1 * 0.5 + 0.5)), 0.0, 1.0);
  float lowerRibbon = smoothstep(0.0, 0.28, vMod) * pow(1.0 - vMod, 2.2);
  float upperVeil = smoothstep(0.16, 0.54, vMod) * pow(1.0 - vMod, 1.85) * 0.44;

  // Atomic oxygen emerald (557.7nm) base -> ethereal teal -> ionized nitrogen violet (427.8nm) aloft
  vec3 emeraldBase = vec3(0.08, 0.96, 0.48);
  vec3 tealMid = vec3(0.12, 0.74, 0.72);
  vec3 nitrogenViolet = vec3(0.32, 0.20, 0.92);

  vec3 lowerCol = mix(emeraldBase, tealMid, smoothstep(0.18, 0.52, vMod));
  lowerCol = mix(lowerCol, nitrogenViolet, smoothstep(0.46, 0.86, vMod));
  vec3 auroraCol = lowerCol * lowerRibbon + mix(tealMid, nitrogenViolet, smoothstep(0.30, 0.78, vMod)) * upperVeil;

  // Strong, silky grazing silhouette edge fade: ribbons feather organically to ZERO well before
  // curving behind the left/right edges of the polar limb (ZERO vertical square cutoffs!)
  float ndotv = abs(dot(N, V));
  float fresnelSoft = pow(smoothstep(0.18, 0.74, ndotv), 1.75);

  // Brightest on night & polar twilight hemisphere, softly breathing into polar dusk
  float nightMask = mix(0.24, 1.0, smoothstep(0.30, -0.14, dot(N, L)));

  float strength = curtainFlow * fresnelSoft * nightMask * max(uIntensity, 0.0);
  // Output calibrated linear HDR radiance directly with alpha = 1.0 for AdditiveBlending
  vec3 finalCol = auroraCol * strength * 1.48;

  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;
