// Full-screen triangle pair at the far plane; the fragment shader rebuilds the world view direction itself.
void main() {
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
