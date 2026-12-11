import * as THREE from 'three';
import { look } from '@/modules/look';
import objectVertexShader from '@/modules/render/shaders/lara.vert.glsl?raw';
import objectFragmentShader from '@/modules/render/shaders/lara.frag.glsl?raw';

/**
 * The retro object shader shared by Lara and the level's props: dithered nearest-neighbour texture, light colour
 * from the level solve (a uniform for Lara, vertex colours for props). A source material keeps its cut-out and
 * double-sided settings.
 */
export function createObjectMaterial(baseTexture: THREE.Texture, source?: THREE.Material, vertexLit = false): THREE.ShaderMaterial {
  const cutout = source && source.alphaTest > 0 ? source.alphaTest : 0;
  return new THREE.ShaderMaterial({
    uniforms: {
      ...look.uniforms,     // shared look settings (light curve, colour depth, fog) — same object as the level shader
      baseTexture: { value: baseTexture },
      baseColor: { value: new THREE.Color(0xffffff) },
      lightColor: { value: new THREE.Vector3(1, 1, 1) },
      textureResolution: { value: new THREE.Vector2(128.0, 128.0) },
      alphaCutoff: { value: cutout },
      texelCenter: { value: 0 },
      fadeAmount: { value: 0 },
    },
    vertexShader: objectVertexShader,
    fragmentShader: objectFragmentShader,
    vertexColors: vertexLit,
    side: source ? source.side : THREE.FrontSide,
  });
}
