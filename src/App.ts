import * as THREE from 'three';
import { InputHandler } from '@/input/InputHandler';
import { ModelLoader } from '@/models/ModelLoader';
import { SceneManager } from '@/core/SceneManager';
import { Renderer } from '@/core/Renderer';
import { Camera } from '@/core/Camera';

import { PolyModel } from '@/level/poly';
import { solve, lightAt, LightDef, LevelTransform } from '@/level/lightsolve';
import { buildLevelMesh, LevelMesh } from '@/level/levelmesh';
import { TriMesh, CollisionWorld } from '@/level/collision';
import { buildCourse } from '@/level/course';
import { WadData, WadRig } from '@/lara/wad';
import { LaraController, type LaraInput } from '@/lara/controller';
import { Hooks } from '@/lara/hooks';
import { T } from '@/lara/tuning';
import { ChaseCamera } from '@/camera/ChaseCamera';
import { EditorCamera } from '@/camera/EditorCamera';
import { TriggerSystem, type TriggerDef } from '@/triggers/triggers';
import { TriggerEditor } from '@/triggers/triggerEditor';
import { loadProject, ProjectModel } from '@/level/project';
import { LightEditor } from '@/editor/editor';
import { Sky, type SkyDef } from '@/level/sky';
import { Recorder, Replay, type RecFile } from '@/debug/recorder';

import laraVertexShader from './shaders/lara.vert.glsl?raw';
import laraFragmentShader from './shaders/lara.frag.glsl?raw';

// The Lara demo, reduced to its core and wired to block-grid levels:
//   * world units are metres: Lara is 1.6 m tall, the default level is a sealed 10×10 m room
//     (20×20 blocks at 0.5 m each, 3 m tall) with a warm light on the ceiling
//   * there are NO three.js lights: the light rig is solved into per-vertex colours (classic TR
//     gradient), the block shader multiplies the dithered texture by it, Lara samples the same
//     solve at her position
//   * TAB toggles the light-rig editor (HTML overlay); the game keeps running in realtime and
//     every light change re-runs the solve live
//   * LOAD opens 3dcraft project zips (albedo as diffuse, triplanar, same shader) or a
//     level.bin + level.json pair
export class App {
  private inputHandler: InputHandler;
  private modelLoader = new ModelLoader();
  private laraMaterials: THREE.ShaderMaterial[] = [];
  private sceneManager: SceneManager;
  private renderer: Renderer;
  private camera: Camera;
  private editor!: LightEditor;
  private triggerEditor!: TriggerEditor;

  readonly hooks = new Hooks();
  readonly tuning = T;            // live tuning object (also editable from the Tuning tab / devtools)
  wad!: WadData;
  wadRig!: WadRig;
  private lara!: LaraController;
  private world = new CollisionWorld();
  private triggers = new TriggerSystem();
  private chase = new ChaseCamera();
  private editorCam!: EditorCamera;
  private respawnPoint = new THREE.Vector3();
  private respawnYaw = 0;
  private flags = { god: false, showBoxes: false, hud: true, zoneDebug: false };
  private lastT = performance.now();
  private hudEl!: HTMLDivElement;
  private toastEl!: HTMLDivElement;
  private toastTimer = 0;
  private fpsEl: HTMLDivElement | null = null;
  private levelKey = 'default';
  private fade = 0;

  private sky = new Sky();

  // ---- debug recording / ghost replay (R, load state) ----
  private rec = new Recorder();
  private replay: Replay | null = null;
  private ghost: LaraController | null = null;
  private ghostRig: WadRig | null = null;
  private laraAtlas!: THREE.Texture;
  private recUnhook: (() => void) | null = null;
  private recEl!: HTMLDivElement;
  private lastRec: RecFile | null = null;

  private levelModel = new PolyModel();
  private xf: LevelTransform = { origin: new THREE.Vector3(0, 0, 0), blockSize: 0.5 };
  private lights: LightDef[] = [];
  private ambient = 0.15;
  private levelMesh: LevelMesh | null = null;
  private laraLight = new THREE.Vector3(1, 1, 1);
  private blob: THREE.Mesh | null = null;   // soft blob shadow under Lara
  private props: THREE.Group | null = null;   // glb props from the project zip (trees …), same shader as Lara
  private propMaterials: THREE.ShaderMaterial[] = [];
  private propTris: TriMesh[] = [];           // solid (non cut-out) prop triangles: walls only, so trunks block Lara
  private tris: TriMesh | null = null;   // collision = the rendered triangles
  private materials = new Map<string, THREE.Texture>();
  private defaultTexture: THREE.Texture | null = null;
  private laraSpawn = new THREE.Vector3();
  private laraFeetOff = 0;       // rig origin is already between her feet
  private editorMode = false;
  private solveTimer: number | null = null;

  constructor() {
    this.sceneManager = new SceneManager();
    this.renderer = new Renderer();
    this.camera = new Camera();
    this.inputHandler = new InputHandler(this.renderer.getCanvas());
    (window as unknown as { app: App }).app = this;   // debug handle

    this.init().catch((error) => {
      console.error('Initialization error:', error);
    });
  }

  private async init(): Promise<void> {
    this.sceneManager.addObject(this.sky.mesh);
    this.defaultTexture = await this.loadTexture('resources/wall.jpg');
    this.buildDefaultRoom();
    this.rebuildLevelMesh();
    this.buildHud();

    // ---- Lara: real TR4 data from the converted WAD ----
    this.wad = await WadData.load();
    const atlas = await this.loadTexture('/models/lara_wad/lara_tex.png');
    atlas.flipY = false; atlas.magFilter = THREE.NearestFilter; atlas.minFilter = THREE.NearestFilter; atlas.generateMipmaps = false; atlas.needsUpdate = true;
    this.laraAtlas = atlas;
    this.wadRig = new WadRig(this.wad, atlas, (t) => this.createLaraShaderMaterial(t));
    this.laraMaterials = this.wadRig.materials;
    this.sceneManager.addObject(this.wadRig.root);
    this.lara = new LaraController(this.wadRig, this.wad, this.hooks);
    this.lara.world = this.world;
    this.hooks.on('respawn_request', () => this.respawn());
    this.hooks.on('state', (e: { to: string }) => { if (e.to === 'DEATH') this.flash('YOU ARE DEAD'); });
    this.hooks.on('land', (e: { damage: number; fall: number }) => { if (e.damage > 0) this.flash(`fall ${e.fall.toFixed(1)} m  −${Math.round(e.damage)} hp`, 1.6); });

    this.triggers.host = {
      lara: this.lara, hooks: this.hooks,
      setRespawn: (p) => { this.respawnPoint.copy(p); },
      setLightOn: (id, op) => this.setLightOn(id, op),
      toast: (t) => this.flash(t, 3),
    };

    this.editorCam = new EditorCamera(this.renderer.getCanvas(), this.camera.getCamera());
    this.editorCam.getPivot = () => this.lara.pos.clone();
    this.editorCam.onFrame = () => this.frameSelection();

    this.editor = new LightEditor({
      scene: this.sceneManager.getScene(),
      camera: this.camera.getCamera(),
      canvas: this.renderer.getCanvas(),
      getLights: () => this.lights,
      getAmbient: () => this.ambient,
      setAmbient: (v) => { this.ambient = v; },
      getSpawnPoint: () => this.spawnPoint(),
      onChanged: () => this.resolveLights(),
      onLoadFiles: (files) => { void this.loadFiles(files); },
      onLoadState: (file) => { void this.loadState(file); },
      status: (m) => this.editor.setStatus(m),
    });
    this.triggerEditor = new TriggerEditor({
      scene: this.sceneManager.getScene(), camera: this.camera.getCamera(), canvas: this.renderer.getCanvas(),
      ed: this.editor, triggers: this.triggers, lara: this.lara, hooks: this.hooks,
      getViewPoint: () => this.spawnPoint(),
      getLightIds: () => this.lights.map((l) => l.id),
      setSpawn: (p) => { this.laraSpawn.copy(p); this.respawnPoint.copy(p); this.flash('spawn set'); },
      respawn: () => this.respawn(),
      changed: () => this.persistTriggers(),
      flags: this.flags,
      setInputMode: (m) => { this.inputHandler.mode = m; },
      getInputMode: () => this.inputHandler.mode,
    });
    this.editor.setMode(false);
    this.triggerEditor.setMode(false);

    this.respawnPoint.copy(this.laraSpawn);
    this.lara.warp(this.laraSpawn, 0);
    this.rebuildWorld();
    this.restoreTriggers();
    this.setupEventListeners();
    void this.loadFromQuery();
    this.animate();
  }

  /** `?load=<url>[,<url>…] — fetch level files (test hook, e.g. a 3dcraft project zip). */
  private async loadFromQuery(): Promise<void> {
    const q = new URLSearchParams(location.search);
    if (q.has('course')) { this.loadCourse(); return; }
    const spec = q.get('load');
    const replayUrl = q.get('replay');   // ?replay=<url of a lara-rec .json> — starts the ghost once the level is loaded
    const startReplayFromUrl = async (): Promise<void> => {
      if (!replayUrl) return;
      try { const res = await fetch(replayUrl); if (!res.ok) throw new Error(`HTTP ${res.status}`); await this.loadState(new File([await res.blob()], 'rec.json')); }
      catch (err) { this.editor.setStatus(`?replay= failed: ${(err as Error).message}`); }
    };
    if (!spec) { await startReplayFromUrl(); return; }
    const files: File[] = [];
    for (const part of spec.split(',')) {
      try {
        const res = await fetch(part.trim());
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const name = part.trim().split('/').pop() ?? 'file';
        files.push(new File([await res.blob()], name));
      } catch (err) {
        this.editor.setStatus(`?load= ${part.trim()} failed: ${(err as Error).message}`);
      }
    }
    if (files.length) await this.loadFiles(files);
    await startReplayFromUrl();
  }

  private async loadTexture(url: string): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(
        url,
        (texture) => {
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
          resolve(texture);
        },
        undefined,
        reject
      );
    });
  }

  // ---------- default level: a sealed 10×10 m room, 3 m tall, one warm ceiling light ----------
  private buildDefaultRoom(): void {
    const m = new PolyModel();
    const X0 = -10, X1 = 9, Z0 = -10, Z1 = 9; // interior cells (20×20 blocks = 10×10 m)
    const FLOOR = -1, CEIL = 6;               // interior is 3 m tall
    for (let x = X0 - 1; x <= X1 + 1; x++) {
      for (let z = Z0 - 1; z <= Z1 + 1; z++) {
        const edge = x < X0 || x > X1 || z < Z0 || z > Z1;
        m.addCell(x, FLOOR, z);
        m.addCell(x, CEIL, z);
        if (edge) for (let y = FLOOR; y <= CEIL; y++) m.addCell(x, y, z);
      }
    }
    m.uvTile = 0.3;   // 3dcraft tile param: 0.3 repeats per block = 0.3 per 0.5 m
    m.regen();
    this.levelModel = m;
    this.xf = { origin: new THREE.Vector3(0, 0, 0), blockSize: 0.5 };
    this.materials = new Map();
    this.lights = [{
      id: 'L1', type: 'point',
      pos: [0, 2.6, 0],
      hue: [1.0, 0.86, 0.62], mul: 1.2,
      intensity: 1.5, range: 11,
      cone: 36, penumbra: 0.3, yaw: 0, pitch: -90,
      shadows: true, beam: false, beamI: 0.5,
    }];
    this.ambient = 0.15;
    this.laraSpawn.set(0, this.groundTopAt(0, 0, 2, 1.65) + this.laraFeetOff, 0);
  }

  // ---------- level mesh + solve ----------
  private rebuildLevelMesh(): void {
    if (this.levelMesh) {
      this.sceneManager.removeObject(this.levelMesh.group);
      for (const p of this.levelMesh.parts) {
        p.mesh.geometry.dispose();
        p.material.dispose();
      }
    }
    this.levelMesh = buildLevelMesh(this.levelModel, this.xf, this.materials, this.defaultTexture);
    this.sceneManager.addObject(this.levelMesh.group);
    const g = this.levelMesh.parts[0].mesh.geometry;
    this.tris = new TriMesh((g.getAttribute('position') as THREE.BufferAttribute).array, g.getIndex()!.array);
    this.resolveLights();
  }

  /** Live gradient solve — called on every light change; heavy levels auto-throttle. */
  private resolveLights(): void {
    if (this.solveTimer !== null) return;
    const work = this.levelMesh ? this.levelMesh.cornerCount * Math.max(1, this.lights.length) : 0;
    const delay = work > 400_000 ? 120 : 0;
    this.solveTimer = window.setTimeout(() => {
      this.solveTimer = null;
      if (!this.levelMesh) return;
      this.levelMesh.applyLight(solve(this.levelModel, this.lights, this.ambient, this.xf));
      this.relightProps();
    }, delay);
  }

  // ---------- grid helpers ----------
  /** Top of the first solid cell at (x,z) at or below `fromY` (default: chest height — the
   *  floor under a point, never the ceiling above it). `headroom` skips floors whose air above
   *  is too low for Lara (spawns under overhangs land one floor lower instead). */
  private groundTopAt(x: number, z: number, fromY = 2, headroom = 0): number {
    if (this.tris) {
      const h = this.tris.ground(x, z, fromY, -40);
      if (h) return h.y;
    }
    const { origin: o, blockSize: bs } = this.xf;
    const ix = Math.round((x - o.x) / bs), iz = Math.round((z - o.z) / bs);
    let first = null as number | null;   // first floor without headroom (fallback)
    for (let iy = Math.floor((fromY - o.y) / bs + 0.5); iy >= Math.round((-40 - o.y) / bs); iy--) {
      const top = o.y + (iy + 0.5) * bs;
      if (top > fromY || !this.levelModel.solid(ix, iy, iz)) continue;
      if (first === null) first = top;
      if (headroom > 0) {
        let free = true;
        for (let hy = iy + 1; hy <= iy + Math.ceil(headroom / bs); hy++) {
          if (this.levelModel.solid(ix, hy, iz)) { free = false; break; }
        }
        if (!free) continue;
      }
      return top;
    }
    return first ?? o.y;
  }

  private spawnPoint(): THREE.Vector3 {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), this.camera.getCamera());
    if (this.levelMesh) {
      const hits = ray.intersectObjects(this.levelMesh.group.children, true);
      if (hits.length > 0) return hits[0].point.clone().add(new THREE.Vector3(0, 0.3, 0));
    }
    return new THREE.Vector3(0, this.groundTopAt(0, 0) + 0.5, 0);
  }

  private createObjectMaterial(baseTexture: THREE.Texture, source?: THREE.Material, vertexLit = false): THREE.ShaderMaterial {
    const cutout = source && source.alphaTest > 0 ? source.alphaTest : 0;
    return new THREE.ShaderMaterial({
      uniforms: {
        baseTexture: { value: baseTexture },
        baseColor: { value: new THREE.Color(0xffffff) },
        lightColor: { value: new THREE.Vector3(1, 1, 1) },
        textureResolution: { value: new THREE.Vector2(128.0, 128.0) },
        alphaCutoff: { value: cutout },
        texelCenter: { value: 0 },
      },
      vertexShader: laraVertexShader,
      fragmentShader: laraFragmentShader,
      vertexColors: vertexLit,
      side: source ? source.side : THREE.FrontSide,
    });
  }

  private createLaraShaderMaterial(baseTexture: THREE.Texture, source?: THREE.Material): THREE.ShaderMaterial {
    return this.createObjectMaterial(baseTexture, source, false);
  }

  // ---------- props: the .glb items of a 3dcraft project ----------
  private clearProps(): void {
    if (this.props) {
      this.sceneManager.removeObject(this.props);
      this.props.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
      });
    }
    this.props = null;
    this.propMaterials = [];
    this.propTris = [];
  }

  private async buildProps(models: ProjectModel[]): Promise<void> {
    this.clearProps();
    if (models.length === 0) return;
    const group = new THREE.Group();
    for (const pm of models) {
      try {
        const content = await this.modelLoader.parseModel(pm.data);
        // 3dcraft placement: outer node (pos/quat/scale) holding the normalising inner node
        content.position.copy(pm.innerPos);
        content.scale.copy(pm.innerScale);
        const outer = new THREE.Group();
        outer.name = pm.name;
        outer.position.copy(pm.pos);
        outer.quaternion.copy(pm.quat);
        outer.scale.copy(pm.scale);
        outer.add(content);
        outer.updateMatrixWorld(true);
        // the same shader as Lara; light comes from the per-vertex solve (relightProps)
        for (const m of this.modelLoader.applyCustomShadersToModel(
          outer, (tex, src) => this.createObjectMaterial(tex, src, true)
        )) this.propMaterials.push(m);
        // per-vertex light attribute + collision triangles (world space)
        outer.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const g = mesh.geometry;
          const n = g.getAttribute('position').count;
          g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
          mesh.frustumCulled = false;   // vertex-lit props are few; skip culling surprises
          const cutout = (mesh.material as THREE.ShaderMaterial).uniforms.alphaCutoff.value > 0;
          if (!cutout && g.getIndex()) {
            const pos = g.getAttribute('position') as THREE.BufferAttribute;
            const wp = new Float32Array(n * 3), v = new THREE.Vector3();
            for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); v.toArray(wp, i * 3); }
            this.propTris.push(new TriMesh(wp, g.getIndex()!.array));
          }
        });
        group.add(outer);
      } catch (err) {
        console.error(`prop "${pm.name}" failed to load`, err);
        this.editor?.setStatus(`prop "${pm.name}" failed: ${(err as Error).message}`);
      }
    }
    this.props = group;
    this.sceneManager.addObject(group);
    this.relightProps();
  }

  /** Per-vertex light for props: the same TR gradient maths the level uses (lightAt at each vertex). */
  private relightProps(): void {
    if (!this.props) return;
    const occ = { model: this.levelModel, xf: this.xf, half: 0 };
    const v = new THREE.Vector3();
    this.props.updateMatrixWorld(true);
    this.props.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = mesh.geometry;
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      const col = g.getAttribute('color') as THREE.BufferAttribute;
      if (!col) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        const [r, gg, b] = lightAt(v, this.lights, this.ambient, occ);
        col.setXYZ(i, r, gg, b);
      }
      col.needsUpdate = true;
    });
  }

  // ---------- load ----------
  private async loadFiles(files: File[]): Promise<void> {
    try {
      const zip = files.find((f) => /\.zip$/i.test(f.name));
      const bin = files.find((f) => /\.bin$/i.test(f.name));
      const json = files.find((f) => /\.json$/i.test(f.name));
      let model: PolyModel, xf: LevelTransform;
      let lights: LightDef[] | null = null;
      let ambient: number | null = null;
      let spawn: [number, number, number] | null = null;
      const materials = new Map<string, THREE.Texture>();
      let models: ProjectModel[] = [];
      let skyDef: SkyDef | null = null;
      let sc: Record<string, unknown> | null = null;
      if (json) { try { sc = JSON.parse(await json.text()) as Record<string, unknown>; } catch { sc = null; } }

      if (zip) {
        const pd = await loadProject(await zip.arrayBuffer());
        if (pd.polys.length === 0) throw new Error('no block meshes in this project');
        const p = pd.polys.reduce((a, b) => (b.record.length > a.record.length ? b : a));
        model = PolyModel.fromRecord(p.record);
        if (p.scale <= 0) throw new Error(`"${p.name}" has a degenerate scale`);
        xf = { origin: p.pos.clone(), blockSize: p.scale };
        lights = pd.lights;
        models = pd.models;
        skyDef = pd.sky;
        for (const [name, m] of pd.materialData) materials.set(name, await textureFromBytes(m.data, m.ext));
        // a level.json next to the zip (saved from this editor) adds lights / spawn / triggers to the project
        if (sc) {
          if (Array.isArray(sc.lights) && (sc.lights as LightDef[]).length) lights = sc.lights as LightDef[];
          if (typeof sc.ambient === 'number') ambient = sc.ambient;
          const sp = sc.laraSpawn as number[] | undefined; if (sp && sp.length === 3) spawn = [sp[0], sp[1], sp[2]];
        }
        this.editor.setStatus(
          `loaded "${p.name}"${pd.polys.length > 1 ? ` (largest of ${pd.polys.length} block meshes)` : ''}` +
          ` · ${materials.size} materials · ${pd.lights.length} lights · ${pd.models.length} props`
        );
      } else if (bin && json) {
        model = PolyModel.fromRecord(new Uint8Array(await bin.arrayBuffer()));
        const origin = (sc!.origin as number[] | undefined) ?? [0, 0, 0];
        xf = { origin: new THREE.Vector3(origin[0], origin[1], origin[2]), blockSize: (sc!.blockScale as number | undefined) ?? 0.5 };
        lights = (sc!.lights as LightDef[] | undefined) ?? [];
        ambient = (sc!.ambient as number | undefined) ?? null;
        if (sc!.sky && typeof sc!.sky === 'object') skyDef = sc!.sky as SkyDef;
        const sp = (sc!.laraSpawn as number[] | undefined) ?? null;   // saved spawn, if the sidecar has one
        if (sp && sp.length === 3) spawn = [sp[0], sp[1], sp[2]];
        this.editor.setStatus(`loaded ${bin.name} + ${json.name}`);
      } else {
        throw new Error('load a 3dcraft project .zip, or level.bin + level.json together');
      }

      if (sc && sc.tuning && typeof sc.tuning === 'object') { const tu = sc.tuning as Record<string, unknown>; for (const k of Object.keys(tu)) { const cur = (T as unknown as Record<string, unknown>)[k]; if (typeof cur === 'number' && typeof tu[k] === 'number') (T as unknown as Record<string, number>)[k] = tu[k] as number; else if (cur && typeof cur === 'object') Object.assign(cur, tu[k]); } }
      this.levelKey = (zip ?? bin)!.name + ':' + (zip ?? bin)!.size;
      this.levelModel = model;
      this.xf = xf;
      this.sky.setDef(skyDef, this.sceneManager.getScene());
      this.materials = materials;
      if (lights) this.lights = lights;
      if (ambient !== null) this.ambient = ambient;
      this.editor.syncLights();
      this.rebuildLevelMesh();   // collision triangles must exist before the spawn lookup
      await this.buildProps(models);   // glbs from the project (none for level.bin loads / the default room)
      if (spawn) this.laraSpawn.set(spawn[0], spawn[1], spawn[2]);
      else this.laraSpawn.set(0, this.groundTopAt(0, 0, 2, 1.65) + this.laraFeetOff, 0);
      this.respawnPoint.copy(this.laraSpawn); this.rebuildWorld();
      const evs = sc && Array.isArray(sc.events) ? (sc.events as TriggerDef[]) : null;
      if (evs && evs.length) this.triggers.set(evs); else { this.triggers.set([]); this.restoreTriggers(); }
      this.lara.warp(this.laraSpawn, 0); this.chase.snap();
    } catch (error) {
      this.editor.setStatus('load failed: ' + (error as Error).message);
      console.error(error);
    }
  }

  // ---------- course / world / triggers ----------
  private loadCourse(): void {
    const c = buildCourse();
    this.levelModel = c.model;
    this.xf = { origin: c.origin, blockSize: c.blockSize };
    this.materials = new Map();
    this.lights = c.lights; this.ambient = 0.3;
    this.clearProps();
    this.sky.setDef(null, this.sceneManager.getScene());
    this.editor.syncLights();
    this.rebuildLevelMesh();
    this.rebuildWorld();
    this.levelKey = 'course';
    this.laraSpawn.copy(c.spawn);
    this.triggers.set(c.triggers);
    this.respawnPoint.copy(c.spawn);
    this.lara.warp(c.spawn, 0);
    this.chase.snap(); this.chase.yaw = 0;
    this.editor.setStatus('test course loaded');
  }

  /** collision = level triangles + solid prop triangles */
  private rebuildWorld(): void {
    this.world.meshes = [];
    if (this.tris) this.world.meshes.push(this.tris);
    for (const p of this.propTris) this.world.meshes.push(p);
  }

  private setLightOn(id: string, op: 'on' | 'off' | 'toggle'): void {
    const l = this.lights.find((x) => x.id === id) as (LightDef & { _off?: number }) | undefined;
    if (!l) return;
    const isOff = l._off !== undefined;
    const wantOn = op === 'toggle' ? isOff : op === 'on';
    if (wantOn && isOff) { l.intensity = l._off!; delete l._off; }
    else if (!wantOn && !isOff) { l._off = l.intensity; l.intensity = 0; }
    this.resolveLights();
    this.editor.lightsChanged();
  }

  private persistTriggers(): void {
    try { localStorage.setItem('lara-triggers:' + this.levelKey, JSON.stringify(this.triggers.defs)); } catch { /* storage may be unavailable */ }
  }
  private restoreTriggers(): void {
    try {
      const raw = localStorage.getItem('lara-triggers:' + this.levelKey);
      if (raw) this.triggers.set(JSON.parse(raw) as TriggerDef[]);
    } catch { /* ignore */ }
  }

  respawn(): void {
    this.fade = 1;
    this.lara.warp(this.respawnPoint, this.respawnYaw);
    this.triggers.reset();
    this.chase.snap();
    this.hooks.emit('respawn', { pos: this.respawnPoint.clone() });
  }

  private frameSelection(): void {
    const p = this.triggerEditor.selectedPos() ?? (this.editor.selectedId ? this.lights.find((l) => l.id === this.editor.selectedId) ? new THREE.Vector3(...(this.lights.find((l) => l.id === this.editor.selectedId)!.pos)) : null : null) ?? this.lara.pos.clone().add(new THREE.Vector3(0, 1, 0));
    this.editorCam.frame(p, 5);
  }

  // ---------- HUD ----------
  private buildHud(): void {
    const css = document.createElement('style');
    css.textContent = `#hud{position:fixed;left:12px;top:12px;z-index:10;font:12px/1.45 Consolas,Menlo,monospace;color:#e6dcc2;text-shadow:0 1px 2px #000;pointer-events:none}
#hud .bar{width:150px;height:9px;border:1px solid #7a6432;background:#1a150c;margin-bottom:5px}
#hud .bar i{display:block;height:100%;background:#c0392b}
#hud .dbg{opacity:.85;white-space:pre}
#toast{position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:12;font:15px Consolas,Menlo,monospace;color:#f3e7c4;background:rgba(16,13,9,.8);
  border:1px solid #7a6432;padding:6px 14px;border-radius:4px;pointer-events:none;opacity:0;transition:opacity .25s}
#fps{position:fixed;right:12px;top:10px;z-index:13;font:12px Consolas,Menlo,monospace;color:#d9cfa6;background:rgba(16,13,9,.55);padding:2px 7px;border-radius:3px;pointer-events:none}
#rec{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:13;font:12px Consolas,Menlo,monospace;color:#f3e7c4;background:rgba(16,13,9,.65);padding:2px 9px;border-radius:3px;pointer-events:none;display:none;white-space:pre}
#fade{position:fixed;inset:0;background:#000;z-index:11;pointer-events:none;opacity:0}
#keys{position:fixed;left:12px;bottom:34px;z-index:10;font:11px/1.5 Consolas,Menlo,monospace;color:#bfb08a;text-shadow:0 1px 2px #000;pointer-events:none;white-space:pre;opacity:.8}`;
    document.head.appendChild(css);
    this.hudEl = document.createElement('div'); this.hudEl.id = 'hud';
    this.hudEl.innerHTML = '<div class="bar"><i></i></div><div class="dbg"></div>';
    document.body.appendChild(this.hudEl);
    this.toastEl = document.createElement('div'); this.toastEl.id = 'toast'; document.body.appendChild(this.toastEl);
    this.fpsEl = document.createElement('div'); this.fpsEl.id = 'fps'; document.body.appendChild(this.fpsEl);
    this.recEl = document.createElement('div'); this.recEl.id = 'rec'; document.body.appendChild(this.recEl);
    const fade = document.createElement('div'); fade.id = 'fade'; document.body.appendChild(fade);
    const keys = document.createElement('div'); keys.id = 'keys';
    keys.textContent = 'W/S run·back  A/D turn  Shift walk (A/D = sidestep, stops at edges)\nSpace jump (hold dir)  E / LMB = Action: grab · climb · shimmy  X roll  C crouch/crawl\nV camera-relative mode · mouse look · wheel zoom · TAB editor';
    document.body.appendChild(keys);
  }

  flash(text: string, secs = 2.2): void {
    this.toastEl.textContent = text; this.toastEl.style.opacity = '1'; this.toastTimer = secs;
  }

  // ---------- modes / events ----------
  private setupEventListeners(): void {
    document.addEventListener('keydown', this.handleKeyDown);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    const t = event.target as HTMLElement | null;
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (event.code === 'Tab') {
      if (typing) return;
      event.preventDefault();
      this.toggleEditor();
      return;
    }
    if (event.code === 'F1' && !typing) { event.preventDefault(); this.flags.hud = !this.flags.hud; }
    if (event.code === 'KeyR' && !typing && !this.editorMode && event.shiftKey) this.respawn();
    if (event.code === 'KeyP' && !typing && !event.repeat && this.lastRec) this.startReplay(this.lastRec);
    if (event.code === 'KeyR' && !typing && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat) this.toggleRecord();
  };

  private toggleEditor(): void {
    this.editorMode = !this.editorMode;
    this.editor.setMode(this.editorMode);
    this.triggerEditor.setMode(this.editorMode);
    this.inputHandler.lockEnabled = !this.editorMode;
    this.inputHandler.clearKeys();
    const kh = document.getElementById('keys'); if (kh) kh.style.display = this.editorMode ? 'none' : 'block';
    this.editorCam.setActive(this.editorMode);
    if (this.editorMode) {
      if (document.pointerLockElement) document.exitPointerLock();
      this.editorCam.syncFromCamera();
      this.editorCam.pivotDist = this.camera.getCamera().position.distanceTo(this.lara.pos);
    } else this.chase.snap();
  }

  /** WASD → Lara's tank inputs. Camera mode: the stick is relative to where the camera looks,
   *  she turns toward it and runs (the 'modern' scheme, built on the same state machine). */
  private buildInput(): LaraInput {
    const inp = this.inputHandler.tank();
    if (this.inputHandler.mode !== 'camera') return inp;
    const st = this.inputHandler.stick();
    inp.up = inp.down = inp.left = inp.right = false;
    if (st.x === 0 && st.y === 0) return inp;
    const y = this.chase.yaw;
    const dx = Math.sin(y) * st.y - Math.cos(y) * st.x, dz = Math.cos(y) * st.y + Math.sin(y) * st.x;
    const ang = Math.atan2(dx, dz);
    const L = this.lara;
    if (L.hanging) {            // on a ledge: stick relative to the wall she faces
      const fx = Math.sin(L.yaw), fz = Math.cos(L.yaw);
      const fwd = dx * fx + dz * fz, left = dx * fz - dz * fx;
      inp.up = fwd > 0.5; inp.left = left > 0.5; inp.right = left < -0.5;
      return inp;
    }
    let diff = ang - L.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    inp.turnBoost = true;
    if (diff > 0.12) inp.left = true; else if (diff < -0.12) inp.right = true;
    inp.up = Math.abs(diff) < 1.35;
    return inp;
  }

  private stepSim(dt: number): void {
    const inp = this.buildInput();
    this.lara.input = inp;
    this.lara.enabled = !this.editorMode;
    this.triggers.update(dt, inp, !this.editorMode);
    this.lara.tick(dt);
    if (this.flags.god) this.lara.health = T.maxHealth;
    if (this.rec.active) this.rec.frame(dt, inp, this.lara.enabled, this.lara, this.chase.yaw);
  }

  // Subtle blob shadow: a round patch on the floor under Lara, black at 50% in the centre fading
  // smoothly to fully transparent at the rim (radial gradient). It lies on the real floor triangles
  // (tilted to the surface normal) and shrinks / fades as she rises off the ground.
  private updateBlob(): void {
    if (!this.wadRig) return;
    if (!this.blob) {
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
      this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), mat);
      this.blob.renderOrder = 5;
      this.blob.frustumCulled = false;
      this.sceneManager.addObject(this.blob);
    }
    const rp = this.wadRig.root.position; const feet = rp.y;
    const hit = this.world.floor(rp.x, rp.z, feet + 0.5, feet - 8);
    if (!hit) { this.blob.visible = false; return; }
    const k = Math.max(0, 1 - Math.max(0, feet - hit.y) * 0.3);
    this.blob.visible = k > 0.02;
    const n = new THREE.Vector3(hit.nx, hit.ny, hit.nz);
    this.blob.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    this.blob.position.set(rp.x, hit.y, rp.z).addScaledVector(n, 0.015);
    this.blob.scale.setScalar(k);
    (this.blob.material as THREE.MeshBasicMaterial).opacity = k;
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    this.update();
    this.render();
  };

  private update(): void {
    if (!this.lara) return;
    const now = performance.now();
    const frameDt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    const mouse = this.inputHandler.consumeMouse();

    // one variable step: the controller runs its own fixed 30 Hz ticks and interpolates the model
    // between them, so what the camera follows is the SAME interpolated position the model is drawn at
    this.stepSim(frameDt);
    this.lara.renderFrame();
    if (this.replay) this.stepReplay(frameDt);

    // Lara: solved light at her position (same maths as the vertex solve, no three.js light)
    const p = this.lara.pos;
    const [r, g, b] = lightAt(new THREE.Vector3(p.x, p.y + 0.8, p.z), this.lights, this.ambient,
      this.levelModel ? { model: this.levelModel, xf: this.xf, half: 0.7 } : undefined);
    this.updateBlob();
    const k = 0.2;
    this.laraLight.x += (r - this.laraLight.x) * k; this.laraLight.y += (g - this.laraLight.y) * k; this.laraLight.z += (b - this.laraLight.z) * k;
    for (const m of this.laraMaterials) (m.uniforms.lightColor.value as THREE.Vector3).copy(this.laraLight);

    // camera: free editor camera in the editor, TR chase camera in play
    const cam = this.camera.getCamera();
    if (this.editorMode) this.editorCam.update(frameDt);
    else this.chase.update(cam, this.lara, this.world, mouse, frameDt, this.inputHandler.mode === 'tank');
    this.updateLaraLook(cam);
    this.editor.frameUpdate();
    this.triggerEditor.frameUpdate();
    this.updateHud(frameDt);
  }

  // ---------- debug recording / ghost replay ----------
  private toggleRecord(): void {
    if (!this.lara) return;
    const L = this.lara;
    const names = ['warp', 'teleport', 'impulse', 'kill'] as const;
    const slot = L as unknown as Record<string, unknown>;
    if (!this.rec.active) {
      this.rec.begin({
        levelKey: this.levelKey, blockScale: this.xf.blockSize, origin: [this.xf.origin.x, this.xf.origin.y, this.xf.origin.z],
        god: this.flags.god, tuning: JSON.parse(JSON.stringify(T)), lights: this.lights, ambient: this.ambient, initial: L.snapshot(),
      });
      this.recUnhook = this.hooks.on('*', ((type: string, e: unknown) => this.rec.event(type, e)) as never);
      for (const n of names) {
        const orig = (L[n] as (...a: unknown[]) => unknown).bind(L);
        slot[n] = (...a: unknown[]) => { this.rec.call(n, a); return orig(...a); };
      }
      L.trace = (e) => this.rec.traceEv(e);
      this.flash('recording — R to stop', 1.2);
      return;
    }
    this.recUnhook?.(); this.recUnhook = null;
    for (const n of names) delete slot[n];
    L.trace = null;
    const file = this.rec.end();
    const name = `lara-rec-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
    a.download = name; a.click(); URL.revokeObjectURL(a.href);
    this.lastRec = file;
    this.startReplay(file);   // the ghost plays it straight away; P plays it again
    this.flash(`saved ${name} (${file.summary.frames} frames, ${file.summary.seconds.toFixed(1)} s) — replaying`, 2.5);
  }

  private async loadState(file: File): Promise<void> {
    try {
      const rec = JSON.parse(await file.text()) as RecFile;
      if (rec.format !== 'lara-rec' || !Array.isArray(rec.frames)) throw new Error('not a lara recording');
      this.lastRec = rec;
      this.startReplay(rec);
    } catch (error) {
      this.editor.setStatus('load state failed: ' + (error as Error).message);
      console.error(error);
    }
  }

  /** ghost Lara re-plays the recording next to the real one; removed when it ends */
  private startReplay(rec: RecFile): void {
    if (!this.ghost) {
      this.ghostRig = new WadRig(this.wad, this.laraAtlas, (t) => this.createLaraShaderMaterial(t));
      this.ghost = new LaraController(this.ghostRig, this.wad, new Hooks());
    }
    this.endReplay(false);
    const g = this.ghost;
    g.world = this.world;
    g.restore(rec.initial);
    this.sceneManager.addObject(this.ghostRig!.root);
    this.replay = new Replay(rec);
    const same = rec.level.key === this.levelKey;
    const msg = `replaying ${rec.summary?.frames ?? rec.frames.length} frames` + (same ? '' : ` — recorded on "${rec.level.key}", this is "${this.levelKey}"`);
    this.editor.setStatus(msg); this.flash(msg, 2.5);
  }

  private endReplay(report = true): void {
    if (!this.replay) return;
    if (report) this.flash(this.replay.report(), 4);
    if (this.ghostRig) this.sceneManager.removeObject(this.ghostRig.root);
    this.replay = null;
  }

  private stepReplay(dt: number): void {
    const g = this.ghost!, r = this.replay!;
    g.world = this.world;
    r.step(dt, g);
    g.renderFrame();
    const p = g.pos;
    const [lr, lg, lb] = lightAt(new THREE.Vector3(p.x, p.y + 0.8, p.z), this.lights, this.ambient,
      this.levelModel ? { model: this.levelModel, xf: this.xf, half: 0.7 } : undefined);
    for (const m of this.ghostRig!.materials) (m.uniforms.lightColor.value as THREE.Vector3).set(lr, lg, lb);
    if (r.done) this.endReplay();
  }

  /** dominant light direction (view space) + the retro texture quantisation, both live from tuning */
  private updateLaraLook(cam: THREE.PerspectiveCamera): void {
    cam.updateMatrixWorld();
    const rigs = [this.wadRig, ...(this.replay && this.ghostRig ? [this.ghostRig] : [])];
    for (const rig of rigs) {
      const p = rig.root.position;
      const dir = new THREE.Vector3(0, 0, 0), tmp = new THREE.Vector3();
      for (const l of this.lights) {
        tmp.set(l.pos[0] - p.x, l.pos[1] - (p.y + 0.9), l.pos[2] - p.z);
        const d = tmp.length(); if (d < 1e-3 || d > l.range * 1.5) continue;
        const w = (l.intensity * l.mul) / (1 + d * d * 0.04);
        dir.addScaledVector(tmp.normalize(), w);
      }
      if (dir.lengthSq() < 1e-6) dir.set(0.25, 1, 0.35);
      dir.normalize();
      dir.transformDirection(cam.matrixWorldInverse);
      for (const m of rig.materials) {
        (m.uniforms.lightDirView.value as THREE.Vector3).copy(dir);
        m.uniforms.shadeAmount.value = T.laraShade;
        m.uniforms.textureResolution.value.set(Math.max(8, Math.round(rig.atlasW * T.laraTexScale)), Math.max(8, Math.round(rig.atlasH * T.laraTexScale)));
      }
    }
  }

  private fpsAcc = 0; private fpsN = 0; private fps = 0;
  private updateHud(dt: number): void {
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc >= 0.5) { this.fps = Math.round(this.fpsN / this.fpsAcc); this.fpsAcc = 0; this.fpsN = 0; if (this.fpsEl) this.fpsEl.textContent = `${this.fps} FPS`; }
    const hp = this.hudEl.querySelector('.bar i') as HTMLElement;
    hp.style.width = `${Math.max(0, this.lara.health)}%`;
    this.hudEl.style.display = this.flags.hud ? 'block' : 'none';
    const dbg = this.hudEl.querySelector('.dbg') as HTMLElement;
    const L = this.lara;
    dbg.textContent = `${L.state}\nspeed ${Math.hypot(L.pos.x - this.prevPos.x, L.pos.z - this.prevPos.z).toFixed(2)}/frame  vy ${L.vy.toFixed(1)}\ny ${L.pos.y.toFixed(2)}  controls: ${this.inputHandler.mode}${this.flags.god ? '  GOD' : ''}`;
    this.prevPos.copy(L.pos);
    const lines: string[] = [];
    if (this.rec.active) lines.push(`● REC  ${this.rec.seconds.toFixed(1)} s  ${this.rec.frameCount} frames`);
    if (this.replay) lines.push(`▶ REPLAY  ${this.replay.time.toFixed(1)} / ${this.replay.duration.toFixed(1)} s  err ${this.replay.err.toFixed(2)} m`);
    this.recEl.style.display = lines.length ? 'block' : 'none'; this.recEl.textContent = lines.join('\n');
    if (this.toastTimer > 0) { this.toastTimer -= dt; if (this.toastTimer <= 0) this.toastEl.style.opacity = '0'; }
    const fadeEl = document.getElementById('fade'); if (fadeEl) { this.fade = Math.max(0, this.fade - dt * 1.2); fadeEl.style.opacity = String(this.fade); }
  }
  private prevPos = new THREE.Vector3();

  private render(): void {
    const cam = this.camera.getCamera();
    this.sky.update(cam, this.renderer.getRenderer(), this.sceneManager.getScene(), performance.now() / 1000);
    this.renderer.render(this.sceneManager.getScene(), cam);
  }
}

async function textureFromBytes(data: Uint8Array, ext: string): Promise<THREE.Texture> {
  const mime = ext === 'png' ? 'image/png'
    : (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg'
      : ext === 'webp' ? 'image/webp' : 'application/octet-stream';
  const url = URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: mime }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`cannot decode .${ext} material`));
      img.src = url;
    });
    const tex = new THREE.Texture(img);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  } finally {
    URL.revokeObjectURL(url);
  }
}
