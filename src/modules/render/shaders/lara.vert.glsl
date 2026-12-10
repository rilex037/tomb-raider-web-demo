// Shared object vertex shader: Lara AND every imported prop (glb) use this pair.
// USE_COLOR (props only): the per-vertex solved light arrives in the `color` attribute (classic TR Gouraud).
varying vec2 vUv;
varying vec3 vWorldPos;
#ifdef SHADE_NORMAL
varying vec3 vN;
#endif
#ifdef USE_COLOR
varying vec3 vLit;
#endif
void main() {
  vUv = uv;
  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
#ifdef SHADE_NORMAL
  vN = normalMatrix * normal;
#endif
#ifdef USE_COLOR
  vLit = color;
#endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
