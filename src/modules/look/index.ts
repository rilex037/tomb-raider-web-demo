// Look — every setting that changes how the game is drawn (resolution, texture cells, light curve, colour depth,
// dither, fog), plus the shader uniforms shared by all materials. Depends on nothing but three.
export { look, DEFAULT_LOOK, LOOK_PRESETS, type LookSettings, type LightBlend } from '@/modules/look/look';
