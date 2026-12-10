import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export class ModelLoader {
  private gltfLoader: GLTFLoader;

  constructor() {
    this.gltfLoader = new GLTFLoader();
  }

  public async loadModel(url: string): Promise<THREE.Group> {
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => resolve(gltf.scene),
        undefined,
        reject
      );
    });
  }

  /** Parse an in-memory .glb (e.g. a blob out of a 3dcraft project zip). Textures are embedded. */
  public async parseModel(data: Uint8Array): Promise<THREE.Group> {
    const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    return new Promise((resolve, reject) => {
      this.gltfLoader.parse(ab, '', (gltf) => resolve(gltf.scene), reject);
    });
  }

  /** Swap every glTF material for the shared retro object shader. The factory gets the source
   *  material too, so cut-out (alphaTest) and double-sided settings survive. */
  public applyCustomShadersToModel(
    model: THREE.Object3D,
    createCustomShaderMaterial: (baseTexture: THREE.Texture, source: THREE.Material) => THREE.ShaderMaterial
  ): THREE.ShaderMaterial[] {
    const applied: THREE.ShaderMaterial[] = [];
    model.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.Material & { map?: THREE.Texture | null };
      if (Array.isArray(src)) return;
      const m = createCustomShaderMaterial(src.map || new THREE.Texture(), src);
      mesh.material = m;
      applied.push(m);
    });
    return applied;
  }
}
