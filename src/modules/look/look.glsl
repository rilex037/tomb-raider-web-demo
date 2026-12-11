// Shared "look" post chunk (registered as <lara_look>): the level shader and the object shader (Lara, props)
// both end with it, so one set of uniforms (look.ts) restyles everything at once.
//   lookLight  light tweak: gamma curve, optional bands (dithered), global gain
//   lookPost   final colour: saturation, distance fog, colour-depth quantise with ordered (Bayer) dither
uniform float uLookGain;
uniform float uLookGamma;
uniform float uLookSteps;     // 0 = smooth light, N = N light bands
uniform float uLookSat;
uniform float uLookLevels;    // 0 = full colour, N = N levels per channel
uniform float uLookDither;    // 0..1 strength of the ordered dither used by the two quantisers
uniform float uLookFog;       // density per metre
uniform vec3 uLookFogColor;

// 4x4 Bayer matrix from the screen pixel (bit-interleave form), 0..1
float lookBayer(vec2 fc) {
  vec2 p = mod(floor(fc), 4.0);
  vec2 lo = mod(p, 2.0);
  vec2 hi = floor(p * 0.5);
  float v = 8.0 * abs(lo.x - lo.y) + 4.0 * lo.y + 2.0 * abs(hi.x - hi.y) + hi.y;
  return (v + 0.5) / 16.0;
}

// 8x8 Bayer (64 levels): used for the see-through fade of a character, finer than the 4x4 used for colour
float lookBayer8(vec2 fc) {
  vec2 p = mod(floor(fc), 8.0);
  float v = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 b = mod(floor(p / exp2(float(i))), 2.0);
    v = v * 4.0 + 2.0 * abs(b.x - b.y) + b.y;
  }
  return (v + 0.5) / 64.0;
}

vec3 lookQuant(vec3 c, float levels) {
  float n = levels - 1.0;
  float t = (lookBayer(gl_FragCoord.xy) - 0.5) * uLookDither;
  return clamp(floor(c * n + 0.5 + t) / n, 0.0, 1.0);
}

vec3 lookLight(vec3 l) {
  l = max(l, vec3(0.0));
  if (uLookGamma != 1.0) l = pow(l, vec3(uLookGamma));
  if (uLookSteps > 1.5) l = lookQuant(min(l, vec3(1.0)), uLookSteps);
  return l * uLookGain;
}

vec3 lookPost(vec3 c, float dist) {
  if (uLookSat != 1.0) c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, uLookSat);
  if (uLookFog > 0.0) c = mix(c, uLookFogColor, 1.0 - exp(-uLookFog * dist));
  if (uLookLevels > 1.5) c = lookQuant(c, uLookLevels);
  return c;
}
