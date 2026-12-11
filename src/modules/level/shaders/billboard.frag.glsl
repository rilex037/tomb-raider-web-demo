precision highp float;

// Billboard fragment: the image on the level's texture-cell grid (uCellsPerMetre, capped at the image's own resolution),
// each cell averaging the picture under it as much as uSoft says (mip level), alpha cut-out, then the shared look.
uniform sampler2D uTex;
uniform vec2 uTexSize;     // image size in texels
uniform vec2 uSizeM;       // billboard size in metres
uniform float uSoft;
uniform float uCellsPerMetre;
varying vec2 vUv;
varying vec3 vLit;
varying vec3 vWorldPos;
#include <lara_look>

void main() {
  vec2 cells = max(vec2(1.0), min(uSizeM * uCellsPerMetre, uTexSize));
  vec2 q = (floor(vUv * cells) + 0.5) / cells;
  vec2 dx = dFdx(vUv * uTexSize), dy = dFdy(vUv * uTexSize);
  float lodPix = log2(max(1.0, max(length(dx), length(dy))));
  float lodCell = log2(max(1.0, max(uTexSize.x / cells.x, uTexSize.y / cells.y))) * uSoft;
  vec4 tex = textureLod(uTex, q, max(lodPix, lodCell));
  if (tex.a < 0.5) discard;
  gl_FragColor = vec4(lookPost(tex.rgb * lookLight(vLit), length(vWorldPos - cameraPosition)), 1.0);
}
