precision mediump float;

// Lara's original retro shader, shared with every imported prop (glb): dithered texture sample
// multiplied by the solved light. Lara gets ONE light colour per frame (lightColor); props also get the
// level's per-vertex gradient (vLit, USE_COLOR). alphaCutoff > 0 = cut-out materials (leaves).

uniform sampler2D baseTexture;
uniform vec3 lightColor;
uniform vec3 baseColor;
uniform vec2 textureResolution;
uniform float alphaCutoff;
uniform float fadeAmount;       // 0 = solid … 1 = gone: dithered see-through (Lara when the camera is close)
uniform float texelCenter;      // 1 = sample the middle of each quantised texel (no bleeding from neighbours)
varying vec2 vUv;
varying vec3 vWorldPos;
#include <lara_look>
#ifdef SHADE_NORMAL
uniform vec3 lightDirView;      // Lara only: direction to the dominant light, view space
uniform float shadeAmount;
varying vec3 vN;
#endif
#ifdef USE_COLOR
varying vec3 vLit;
#endif

void main() {
  if (fadeAmount > 0.0 && lookBayer8(gl_FragCoord.xy) < fadeAmount) discard;
  vec2 ditheredUV = (floor(vUv * textureResolution) + 0.5 * texelCenter) / textureResolution;
  vec4 tex = texture2D(baseTexture, ditheredUV);
  if (tex.a < alphaCutoff) discard;
  vec3 light = lightColor;
#ifdef USE_COLOR
  light *= vLit;
#endif
  light = lookLight(light);                                          // the shared light curve (gamma / bands / gain)
#ifdef SHADE_NORMAL
  float ndl = dot(normalize(vN), lightDirView) * 0.5 + 0.5;       // half-lambert: TR's gouraud-lit look, no pitch-black side
  light *= (1.0 - shadeAmount) + shadeAmount * 1.35 * ndl;
#endif
  gl_FragColor = vec4(lookPost(tex.rgb * light * baseColor, length(vWorldPos - cameraPosition)), 1.0);
}
