import * as THREE from 'three';
import { look } from '@/modules/look';
import { buildLevelMesh, type LevelMesh } from '@/modules/level/levelmesh';
import { normalizeLight, type LightDef, type LevelTransform } from '@/modules/level/lightsolve';
import { LightField } from '@/modules/level/lightfield';
import { PolyModel } from '@/modules/level/poly';
import { Sky, type SkyDef } from '@/modules/level/sky';
import { CollisionWorld } from '@/modules/level/collision/CollisionWorld';
import { triMeshFromLevelMesh } from '@/modules/level/collision/fromLevelMesh';
import type { TriMesh } from '@/modules/level/collision/TriMesh';
import { gridGroundTop } from '@/modules/level/runtime/ground';
import { Billboards } from '@/modules/level/runtime/Billboards';
import { Props, type PropMaterialFactory } from '@/modules/level/runtime/Props';
import { loadTexture } from '@/modules/level/runtime/textures';
import { defaultRoom } from '@/modules/level/runtime/defaultRoom';
import type { LevelContent } from '@/modules/level/runtime/content';

export interface LevelRuntimeDeps {
  scene: THREE.Scene;
  createPropMaterial: PropMaterialFactory;
  /** texture for blocks without a material of their own */
  defaultTextureUrl?: string;
}

/**
 * The level that is currently loaded: block model, rendered mesh, lights (solved live into vertex colours),
 * sky, props and the collision world built from them. Knows nothing about Lara, triggers or editors.
 */
export class LevelRuntime {
  readonly world = new CollisionWorld();
  readonly sky = new Sky();
  lights: LightDef[] = [];
  ambient = 0.15;
  model = new PolyModel();
  xf: LevelTransform = { origin: new THREE.Vector3(0, 0, 0), blockSize: 0.5 };
  /** where Lara starts in the current level */
  spawn = new THREE.Vector3();

  private scene: THREE.Scene;
  private props: Props;
  private billboards: Billboards;
  private mesh: LevelMesh | null = null;
  private tris: TriMesh | null = null;
  private materials = new Map<string, THREE.Texture>();
  private defaultTexture: THREE.Texture | null = null;
  private field: LightField | null = null;
  private pumpTimer: number | null = null;
  private hinted: Set<string> | null = new Set();   // lights the caller said it touched; null = compare them all
  private lightListeners: Array<() => void> = [];

  constructor(private deps: LevelRuntimeDeps) {
    this.scene = deps.scene;
    this.props = new Props(deps.scene, deps.createPropMaterial);
    this.billboards = new Billboards(deps.scene);
    this.scene.add(this.sky.mesh);
  }

  /** load the shared texture and show the default room */
  async init(): Promise<void> {
    this.defaultTexture = await loadTexture(this.deps.defaultTextureUrl ?? 'resources/wall.jpg');
    await this.apply(defaultRoom());
  }

  /** a light changed state (a trigger switched it); editors listen to refresh */
  onLightsChanged(fn: () => void): void { this.lightListeners.push(fn); }

  /** replace the whole level. Returns the names of props that failed to load. */
  async apply(c: LevelContent): Promise<string[]> {
    this.model = c.model; this.xf = c.xf; this.materials = c.materials;
    this.lights = c.lights.map(normalizeLight);
    if (c.ambient !== null) this.ambient = c.ambient;
    this.sky.setDef(c.sky, this.scene);
    this.rebuildMesh();   // collision triangles must exist before the spawn lookup
    const failed = await this.props.build(c.props);   // glbs from the project (none for level.bin loads / the default room)
    failed.push(...await this.billboards.build(c.images));   // image items: camera-facing billboards (trees)
    this.spawn.copy(c.spawn ?? new THREE.Vector3(0, this.groundTopAt(0, 0, 2, 1.65), 0));
    this.rebuildWorld();
    this.field = null;
    this.solveNow();   // a new level shows lit at once; edits afterwards are incremental
    return failed;
  }

  /** the sky as loaded / set (null = none) */
  get skyDef(): SkyDef | null { return this.sky.current; }
  setSky(def: SkyDef | null): void { this.sky.setDef(def, this.scene); }

  // ---------- light ----------
  /**
   * Live gradient solve — call on every light change. `ids` = the lights that changed (cheap); without it every light is
   * compared with its last state. Only the corners inside the changed lights' old and new range are re-solved, in small
   * time slices, so editing one light among 100k stays smooth in the editor and in play alike.
   */
  resolveLights(ids?: readonly string[]): void {
    if (!ids) this.hinted = null;
    else if (this.hinted) for (const id of ids) this.hinted.add(id);
    if (this.pumpTimer !== null) return;
    this.pumpTimer = window.setTimeout(() => { this.pumpTimer = null; this.step(); }, 0);
  }

  /** synchronous full solve (level load, tests) */
  solveNow(): void {
    if (this.pumpTimer !== null) { window.clearTimeout(this.pumpTimer); this.pumpTimer = null; }
    this.hinted = null;
    this.step(Infinity);
  }

  private step(budgetMs = 6): void {
    if (!this.mesh) return;
    if (!this.field || this.field.model !== this.model || this.field.xf !== this.xf) { this.field = new LightField(this.model, this.xf, this.lights); this.hinted = null; }
    const f = this.field;
    const ids = this.hinted ? [...this.hinted] : undefined;
    this.hinted = new Set();
    f.sync(this.lights, this.ambient, look.settings.lightBlend, ids);
    const done = f.pump(budgetMs);
    this.mesh.applyLightCorners(f.colors, done);
    const regions = f.takeRegions();
    if (regions === 'all' || regions.length > 0) { this.props.relight(f, regions); this.billboards.relight(f, regions); }
    if (f.pending > 0) this.pumpTimer = window.setTimeout(() => { this.pumpTimer = null; this.step(); }, 0);
  }

  /** switch a light on / off by id (off keeps its intensity so it can come back) */
  setLightOn(id: string, op: 'on' | 'off' | 'toggle'): void {
    const l = this.lights.find((x) => x.id === id) as (LightDef & { _off?: number }) | undefined;
    if (!l) return;
    const isOff = l._off !== undefined;
    const wantOn = op === 'toggle' ? isOff : op === 'on';
    if (wantOn && isOff) { l.intensity = l._off!; delete l._off; }
    else if (!wantOn && !isOff) { l._off = l.intensity; l.intensity = 0; }
    this.resolveLights([id]);
    this.lightListeners.forEach((f) => f());
  }

  /** solved light at a point (the same maths as the vertex solve, through the light grid) */
  lightAt(p: THREE.Vector3, half = 0.7): [number, number, number] {
    return this.field ? this.field.at(p, { half }) : [this.ambient, this.ambient, this.ambient];
  }

  /** the lights whose range reaches a world point (shading direction, gizmos …) */
  lightsNear(p: THREE.Vector3): readonly LightDef[] { return this.field ? this.field.nearby(p) : this.lights; }

  // ---------- queries ----------
  /** Floor under (x,z) at or below `fromY`: mesh first, the block grid as fallback. */
  groundTopAt(x: number, z: number, fromY = 2, headroom = 0): number {
    if (this.tris) {
      const h = this.tris.ground(x, z, fromY, -40);
      if (h) return h.y;
    }
    return gridGroundTop(this.model, this.xf, x, z, fromY, headroom);
  }

  /** surface in the middle of the camera's view (where editors drop new things) */
  viewPoint(camera: THREE.Camera): THREE.Vector3 {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), camera);
    if (this.mesh) {
      const hits = ray.intersectObjects(this.mesh.group.children, true);
      if (hits.length > 0) return hits[0].point.clone().add(new THREE.Vector3(0, 0.3, 0));
    }
    return new THREE.Vector3(0, this.groundTopAt(0, 0) + 0.5, 0);
  }

  /** advance the sky */
  updateSky(camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer): void {
    this.sky.update(camera, renderer, this.scene);
  }

  // ---------- internals ----------
  private rebuildMesh(): void {
    if (this.mesh) {
      this.scene.remove(this.mesh.group);
      for (const p of this.mesh.parts) { p.mesh.geometry.dispose(); p.material.dispose(); }
    }
    this.mesh = buildLevelMesh(this.model, this.xf, this.materials, this.defaultTexture);
    this.scene.add(this.mesh.group);
    this.tris = triMeshFromLevelMesh(this.mesh);
  }

  /** collision = level triangles + solid prop triangles */
  private rebuildWorld(): void {
    this.world.meshes = [];
    if (this.tris) this.world.meshes.push(this.tris);
    for (const p of this.props.tris) this.world.meshes.push(p);
  }
}
