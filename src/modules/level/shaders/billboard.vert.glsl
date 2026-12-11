// Billboard: the quad turns around the vertical axis to face the camera (like the classic tree sprites), done on the
// GPU so nothing runs per frame. The mesh sits at the billboard's base; `position` is local to it (x = sideways, y = up).
// `color` is the per-vertex solved light (no occlusion: a billboard is lit as a point in the air).
varying vec2 vUv;
varying vec3 vLit;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vLit = color;
  vec3 base = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toCam = cameraPosition - base;
  toCam.y = 0.0;
  float l = length(toCam);
  toCam = l > 1e-4 ? toCam / l : vec3(0.0, 0.0, 1.0);
  vec3 right = vec3(toCam.z, 0.0, -toCam.x);
  vec3 world = base + right * position.x + vec3(0.0, 1.0, 0.0) * position.y;
  vWorldPos = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
