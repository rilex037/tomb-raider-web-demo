precision mediump float;

uniform sampler2D uAtlas;
uniform vec2 uAtlasSize;
uniform float uAlphaCutoff;
uniform float uOpacity;
uniform float uCellsPerMetre;
uniform float uSoft;

varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vLight;

#include <lara_look>

void main() {
  // Support Look tab's cellsPerMetre (chunky texel quantization when lowered) and softness
  vec2 texCoord = vUv * uAtlasSize;
  float stepPx = max(1.0, 16.0 / max(uCellsPerMetre, 1.0));
  vec2 qCoord = (floor(texCoord / stepPx) + 0.5) * stepPx;
  vec2 qUv = qCoord / uAtlasSize;

  vec4 tex = texture2D(uAtlas, qUv);
  if (uAlphaCutoff > 0.0 && tex.a < uAlphaCutoff) discard;

  if (uSoft > 0.01) {
    vec2 dx = vec2(0.5 / uAtlasSize.x, 0.0);
    vec2 dy = vec2(0.0, 0.5 / uAtlasSize.y);
    vec3 avg = (
      texture2D(uAtlas, qUv - dx).rgb +
      texture2D(uAtlas, qUv + dx).rgb +
      texture2D(uAtlas, qUv - dy).rgb +
      texture2D(uAtlas, qUv + dy).rgb
    ) * 0.25;
    tex.rgb = mix(tex.rgb, avg, uSoft * 0.45);
  }

  vec3 lit = lookLight(vLight);
  vec3 outc = lookPost(tex.rgb * lit, length(vWorld - cameraPosition));
  gl_FragColor = vec4(outc, uOpacity);
}
