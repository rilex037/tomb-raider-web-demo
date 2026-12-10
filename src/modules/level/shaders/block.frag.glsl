precision mediump float;

// Retro pipeline: dithered texture sample x solved vertex light, plus the 3dcraft paint tiles as
// splat maps. Texture tiling is the record's UvTile (uTile); the dither grid is uCellsPerMetre / uTile cells per repeat
// (16 cells/m in the world, exactly as the original demo shading).
// Texture projection is triplanar in world space (3dcraft's uv_x/uv_y/uv_z).

uniform sampler2D uTex0, uTex1, uTex2, uTex3, uTex4, uTex5;
uniform vec3 uTint;
uniform float uTile;          // texture repeats per metre (record UvTile / blockSize)
uniform float uSoft;          // 0 = raw texel per cell, 1 = full cell average (all surfaces)
uniform float uCellsPerMetre; // dither cells per metre of surface (16 = the original chunky grid)
uniform sampler2D uMask;      // paint tiles, packed: RGBA = the 4 splat channels
uniform vec3 uMaskAtlas;      // x: tiles per row, y: atlas width px, z: atlas height px

varying vec3 vLight;
varying vec3 vWorld;
varying vec3 vN;
varying float vBase;
varying vec4 vSplat;
varying vec3 vTile;

#include <lara_look>

vec2 uv_x(vec3 p) { return vec2(p.z, -p.y) * uTile; }
vec2 uv_y(vec3 p) { return vec2(p.x, -p.z) * uTile; }
vec2 uv_z(vec3 p) { return vec2(p.x, -p.y) * uTile; }

// Each dither cell shows the AVERAGE of the texture area it covers (explicit mip LOD = cell size),
// not one hi-res texel: close-up grass / brick stay soft and low-contrast instead of noisy.
// gFp = screen footprint of the continuous uv (natural mip), gW = how floor-like the surface is.
float gFp;
float gW;
vec3 smp(sampler2D t, vec2 uv) {
  float s = float(textureSize(t, 0).x);
  float lod = max(log2(s * gFp), gW * uSoft * log2(s * uTile / uCellsPerMetre));
  return textureLod(t, uv, max(lod, 0.0)).rgb;
}

vec3 mat(float id, vec2 uv) {
  if (id < -0.5) return uTint;
  if (id < 0.5) return smp(uTex0, uv);
  if (id < 1.5) return smp(uTex1, uv);
  if (id < 2.5) return smp(uTex2, uv);
  if (id < 3.5) return smp(uTex3, uv);
  if (id < 4.5) return smp(uTex4, uv);
  return smp(uTex5, uv);
}

void main() {
  vec3 n = normalize(vN);
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-5);
  w *= step(vec3(0.02), w);
  w /= max(w.x + w.y + w.z, 1e-5);
  vec2 uv = uv_x(vWorld) * w.x + uv_y(vWorld) * w.y + uv_z(vWorld) * w.z;
  float cells = uCellsPerMetre / uTile;   // cells per texture repeat, so the world grid stays at uCellsPerMetre
  // one treatment for every surface (walls, floors, slopes): both axes dithered on the same grid
  vec2 q = floor(uv * cells) / cells;
  gFp = max(max(length(dFdx(uv)), length(dFdy(uv))), 1e-6);
  gW = 1.0;
  q += 0.5 / cells;               // sample at the cell centre

  vec3 col = mat(floor(vBase + 0.5), q);
  if (vTile.z > -0.5) {
    float tile = floor(vTile.z + 0.5);
    float row = floor(tile / uMaskAtlas.x);
    float colm = tile - row * uMaskAtlas.x;
    // editor mapping: tile texel = 2 + fu * 60 (2 px pad), bilinear
    vec2 f = 2.0 + clamp(vTile.xy, 0.0, 1.0) * 60.0;
    vec2 auv = (vec2(colm, row) * 64.0 + f) / uMaskAtlas.yz;
    vec4 m = texture2D(uMask, auv);
    if (vSplat.x < -0.5) m.r = 0.0;
    if (vSplat.y < -0.5) m.g = 0.0;
    if (vSplat.z < -0.5) m.b = 0.0;
    if (vSplat.w < -0.5) m.a = 0.0;
    float ps = m.r + m.g + m.b + m.a;
    if (ps > 1.0) m /= ps;
    ps = min(ps, 1.0);
    // exactly the editor: base * (1 - sum) + sum_i w_i * layer_i
    vec3 acc = col * (1.0 - ps);
    if (m.r > 0.002) acc += m.r * mat(floor(vSplat.x + 0.5), q);
    if (m.g > 0.002) acc += m.g * mat(floor(vSplat.y + 0.5), q);
    if (m.b > 0.002) acc += m.b * mat(floor(vSplat.z + 0.5), q);
    if (m.a > 0.002) acc += m.a * mat(floor(vSplat.w + 0.5), q);
    col = acc;
  }
  vec3 outc = lookPost(col * lookLight(vLight), length(vWorld - cameraPosition));
  gl_FragColor = vec4(outc, 1.0);
}
