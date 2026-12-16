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
import { buildTrLevel, type BuiltTrLevel } from '@/modules/level/tr/buildTrLevel';

export interface LevelRuntimeDeps {
  scene: THREE.Scene;
  createPropMaterial: PropMaterialFactory;
  /** texture for blocks without a material of their own */
  defaultTextureUrl?: string;
}

interface PolyEntry {
  model: PolyModel;
  xf: LevelTransform;
  mesh: LevelMesh;
  tris: TriMesh;
  field: LightField | null;
}

/**
 * The level that is currently loaded: block model(s) or classic TR3 level, rendered mesh(es),
 * lights (solved live into vertex colours), sky, props and the collision world built from them.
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
  private entries: PolyEntry[] = [];
  private trBuilt: BuiltTrLevel | null = null;
  private materials = new Map<string, THREE.Texture>();
  private defaultTexture: THREE.Texture | null = null;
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
    this.rebuildMeshes(c);   // collision triangles must exist before the spawn lookup
    const failed = await this.props.build(c.props);   // glbs from the project (none for level.bin loads / the default room)
    failed.push(...await this.billboards.build(c.images));   // image items: camera-facing billboards (trees)
    this.rebuildWorld();
    this.spawn.copy(c.spawn ?? new THREE.Vector3(0, this.groundTopAt(0, 0, 2, 1.65), 0));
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
    if (this.entries.length === 0) return;
    const ids = this.hinted ? [...this.hinted] : undefined;
    this.hinted = new Set();
    const perEntry = budgetMs === Infinity ? Infinity : Math.max(1, budgetMs / this.entries.length);
    let totalPending = 0;
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      if (!e.field) e.field = new LightField(e.model, e.xf, this.lights);
      e.field.sync(this.lights, this.ambient, look.settings.lightBlend, ids);
      const done = e.field.pump(perEntry);
      e.mesh.applyLightCorners(e.field.colors, done);
      if (i === 0) {
        const regions = e.field.takeRegions();
        if (regions === 'all' || regions.length > 0) { this.props.relight(e.field, regions); this.billboards.relight(e.field, regions); }
      } else {
        e.field.takeRegions();
      }
      totalPending += e.field.pending;
    }
    if (totalPending > 0) this.pumpTimer = window.setTimeout(() => { this.pumpTimer = null; this.step(); }, 0);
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
    const f = this.entries[0]?.field;
    if (f) return f.at(p, { half });
    if (this.trBuilt) return this.trBuilt.lightAt(p, this.ambient);
    return [this.ambient, this.ambient, this.ambient];
  }

  /** the lights whose range reaches a world point (shading direction, gizmos …) */
  lightsNear(p: THREE.Vector3): readonly LightDef[] {
    const f = this.entries[0]?.field;
    return f ? f.nearby(p) : this.lights;
  }

  // ---------- queries ----------
  /** Floor under (x,z) at or below `fromY`: mesh first, the block grid as fallback. */
  groundTopAt(x: number, z: number, fromY = 2, headroom = 0): number {
    for (const e of this.entries) {
      const h = e.tris.ground(x, z, fromY, -40);
      if (h) return h.y;
    }
    if (this.trBuilt) {
      for (const t of this.trBuilt.tris) {
        const h = t.ground(x, z, fromY, -40);
        if (h) return h.y;
      }
    }
    return gridGroundTop(this.model, this.xf, x, z, fromY, headroom);
  }

  /** surface in the middle of the camera's view (where editors drop new things) */
  viewPoint(camera: THREE.Camera): THREE.Vector3 {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), camera);
    const roots = [
      ...this.entries.flatMap((e) => e.mesh.group.children),
      ...(this.trBuilt ? this.trBuilt.group.children : []),
    ];
    if (roots.length > 0) {
      const hits = ray.intersectObjects(roots, true);
      if (hits.length > 0) return hits[0].point.clone().add(new THREE.Vector3(0, 0.3, 0));
    }
    return new THREE.Vector3(0, this.groundTopAt(0, 0) + 0.5, 0);
  }

  /** advance per-frame level animations (classic TR animated textures) */
  update(dt: number, laraPos?: THREE.Vector3, camPos?: THREE.Vector3, editorActive = false): void {
    this.trBuilt?.update(dt, laraPos, camPos, editorActive, this.world);
  }

  /** advance the sky */
  updateSky(camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer): void {
    this.sky.update(camera, renderer, this.scene);
  }

  // ---------- internals ----------
  private rebuildMeshes(c: LevelContent): void {
    for (const e of this.entries) {
      this.scene.remove(e.mesh.group);
      for (const p of e.mesh.parts) { p.mesh.geometry.dispose(); p.material.dispose(); }
    }
    this.entries = [];
    if (this.trBuilt) {
      this.scene.remove(this.trBuilt.group);
      this.trBuilt.dispose();
      this.trBuilt = null;
    }

    if (c.tr) {
      this.trBuilt = buildTrLevel(c.tr);
      this.scene.add(this.trBuilt.group);
      return;
    }

    const specs = [{ model: c.model, xf: c.xf }, ...(c.extraModels ?? [])];
    this.entries = specs.map(({ model, xf }) => {
      const mesh = buildLevelMesh(model, xf, this.materials, this.defaultTexture);
      this.scene.add(mesh.group);
      const tris = triMeshFromLevelMesh(mesh);
      return { model, xf, mesh, tris, field: null };
    });
  }

  /** collision = level triangles + solid prop triangles */
  private rebuildWorld(): void {
    this.world.meshes = [];
    for (const e of this.entries) this.world.meshes.push(e.tris);
    if (this.trBuilt) for (const t of this.trBuilt.tris) this.world.meshes.push(t);
    for (const p of this.props.tris) this.world.meshes.push(p);
  }
}