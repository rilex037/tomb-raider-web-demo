// Geometry arrives in world metres, loose per-face corners, flat face normals.
// lightv  = solved corner light (classic TR Gouraud)
// matIds  = x: base material slot, y..w unused here
// splatIds= material slot per splat channel (-1 = channel unused)
// tileUv  = xy: face-local 0..1 position inside the face's 64x64 paint tile, z: tile index (-1 = unpainted)
attribute vec3 lightv;
attribute float baseMat;
attribute vec4 splatIds;
attribute vec3 tileUv;
varying vec3 vLight;
varying vec3 vWorld;
varying vec3 vN;
varying float vBase;
varying vec4 vSplat;
varying vec3 vTile;
void main() {
  vLight = lightv;
  vWorld = position;
  vN = normal;
  vBase = baseMat;
  vSplat = splatIds;
  vTile = tileUv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
