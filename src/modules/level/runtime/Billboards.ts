import * as THREE from 'three';
import { look } from '@/modules/look';
import type { LightField, Region } from '@/modules/level/lightfield';
import type { ProjectImage } from '@/modules/level/project';
import { textureFromBytes } from '@/modules/level/runtime/textures';
import billboardVertex from '@/modules/level/shaders/billboard.vert.glsl?raw';
import billboardFragment from '@/modules/level/shaders/billboard.frag.glsl?raw';

const ROWS = 6;   // vertical segments: the light gradient is solved per vertex, so a tall tree needs a few

/**
 * The image items of a project (trees …): camera-facing quads, turning around the vertical axis only.
 * Cut-out, lit by the rig as free-standing points (no occlusion), no collision.
 */
export class Billboards {
  private group: THREE.Group | null = null;
  private items: Array<{ geo: THREE.PlaneGeometry; base: THREE.Vector3; height: number }> = [];

  constructor(private scene: THREE.Scene) {}

  clear(): void {
    if (this.group) {
      this.scene.remove(this.group);
      this.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const mat = m.material as THREE.ShaderMaterial;
        (mat.uniforms.uTex.value as THREE.Texture).dispose();
        mat.dispose();
      });
    }
    this.group = null; this.items = [];
  }

  /** returns the names of billboards that failed to load */
  async build(images: ProjectImage[]): Promise<string[]> {
    this.clear();
    const failed: string[] = [];
    if (images.length === 0) return failed;
    const group = new THREE.Group();
    for (const im of images) {
      try { group.add(await this.place(im)); }
      catch (err) { console.error(`billboard "${im.name}" failed to load`, err); failed.push(`billboard "${im.name}" failed: ${(err as Error).message}`); }
    }
    this.group = group;
    this.scene.add(group);
    return failed;
  }

  private async place(im: ProjectImage): Promise<THREE.Mesh> {
    const tex = bleed(await textureFromBytes(im.data, im.ext));
    const img = tex.image as { width: number; height: number };
    // 3dcraft's image quad is 2 m tall (y -1…1) and as wide as the picture; the inner node lifts it so its bottom is at the origin
    const inner = new THREE.Matrix4().compose(im.innerPos, new THREE.Quaternion(), im.innerScale);
    const outer = new THREE.Matrix4().compose(im.pos, im.quat, im.scale);
    const m = outer.multiply(inner);
    const e = m.elements;
    const height = 2 * Math.hypot(e[4], e[5], e[6]);
    const width = height * (img.width / img.height) * (Math.hypot(e[0], e[1], e[2]) / Math.max(1e-6, Math.hypot(e[4], e[5], e[6])));
    const base = new THREE.Vector3(0, -1, 0).applyMatrix4(m);

    const geo = new THREE.PlaneGeometry(width, height, 1, ROWS);
    geo.translate(0, height / 2, 0);                       // bottom centre at the origin = the mesh position
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count * 3).fill(1), 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...look.uniforms,                                   // cell size, softness, light curve, colour depth, fog (shared)
        uTex: { value: tex }, uTexSize: { value: new THREE.Vector2(img.width, img.height) }, uSizeM: { value: new THREE.Vector2(width, height) },
      },
      vertexShader: billboardVertex, fragmentShader: billboardFragment,
      vertexColors: true, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = im.name;
    mesh.position.copy(base);
    mesh.frustumCulled = false;                             // the quad turns on the GPU; a bounding sphere would not follow
    this.items.push({ geo, base, height });
    return mesh;
  }

  /** per-vertex light: the light grid at each vertex, with NO occlusion (billboards are lit as points in the air); only quads near a changed region */
  relight(field: LightField, regions: Region[] | 'all'): void {
    const v = new THREE.Vector3();
    for (const it of this.items) {
      if (regions !== 'all' && !regions.some((r) => Math.hypot(r[0] - it.base.x, r[1] - (it.base.y + it.height / 2), r[2] - it.base.z) <= r[3] + it.height)) continue;
      const pos = it.geo.getAttribute('position') as THREE.BufferAttribute;
      const col = it.geo.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        v.set(it.base.x, it.base.y + pos.getY(i), it.base.z);
        const [r, g, b] = field.at(v);
        col.setXYZ(i, r, g, b);
      }
      col.needsUpdate = true;
    }
  }
}

/** Transparent pixels of a cut-out image usually carry black RGB; mip-mapping then drags dark fringes into the edge.
 *  Give them the picture's average colour instead. */
function bleed(src: THREE.Texture): THREE.Texture {
  const img = src.image as HTMLImageElement;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  const px = d.data;
  let r = 0, gg = 0, b = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200) { r += px[i]; gg += px[i + 1]; b += px[i + 2]; n++; }
  if (n > 0) {
    r = Math.round(r / n); gg = Math.round(gg / n); b = Math.round(b / n);
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 8) { px[i] = r; px[i + 1] = gg; px[i + 2] = b; }
    g.putImageData(d, 0, 0);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  src.dispose();
  return tex;
}
