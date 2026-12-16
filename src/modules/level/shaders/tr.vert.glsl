attribute vec3 lightv;

varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vLight;

void main() {
  vUv = uv;
  vLight = lightv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
