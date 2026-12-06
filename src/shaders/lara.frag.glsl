precision mediump float;

// Lara's original retro shader, shared with every imported prop (glb): dithered texture sample
// multiplied by the solved light. Lara gets ONE light colour per frame (lightColor); props also get the
// level's per-vertex gradient (vLit, USE_COLOR). alphaCutoff > 0 = cut-out materials (leaves).

uniform sampler2D baseTexture;
uniform vec3 lightColor;
uniform vec3 baseColor;
uniform vec2 textureResolution;
uniform float alphaCutoff;
varying vec2 vUv;
#ifdef USE_COLOR
varying vec3 vLit;
#endif

void main() {
  vec2 ditheredUV = floor(vUv * textureResolution) / textureResolution;
  vec4 tex = texture2D(baseTexture, ditheredUV);
  if (tex.a < alphaCutoff) discard;
  vec3 light = lightColor;
#ifdef USE_COLOR
  light *= vLit;
#endif
  gl_FragColor = vec4(tex.rgb * light * baseColor, 1.0);
}
