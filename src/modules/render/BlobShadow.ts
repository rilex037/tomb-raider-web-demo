import * as THREE from 'three';

interface FloorProbe { floor(x: number, z: number, yTop: number, yBottom: number): { y: number; nx: number; ny: number; nz: number } | null; }

/**
 * Subtle blob shadow: a round patch on the floor under a character, black at 50% in the centre fading to fully
 * transparent at the rim. It lies on the real floor (tilted to the surface normal) and shrinks / fades as the
 * character rises off the ground.
 */
export class BlobShadow {
  private mesh: THREE.Mesh | null = null;
  constructor(private scene: THREE.Scene) {}

  update(feet: THREE.Vector3, world: FloorProbe): void {
    const blob = this.mesh ?? (this.mesh = this.create());
    const hit = world.floor(feet.x, feet.z, feet.y + 0.5, feet.y - 8);
    if (!hit) { blob.visible = false; return; }
    const k = Math.max(0, 1 - Math.max(0, feet.y - hit.y) * 0.3);
    blob.visible = k > 0.02;
    const n = new THREE.Vector3(hit.nx, hit.ny, hit.nz);
    blob.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    blob.position.set(feet.x, hit.y, feet.z).addScaledVector(n, 0.015);
    blob.scale.setScalar(k);
    (blob.material as THREE.MeshBasicMaterial).opacity = k;
  }

  private create(): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.5)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const mat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), mat);
    blob.renderOrder = 5;
    blob.frustumCulled = false;
    this.scene.add(blob);
    return blob;
  }
}
