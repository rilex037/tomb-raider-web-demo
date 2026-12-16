import * as THREE from 'three';
import { ChaseCamera, Hooks, LaraController, T, WadRig, applyTuning, type WadData } from '@/modules/lara';
import { LevelRuntime, loadLevelFiles } from '@/modules/level';
import { TriggerSystem, type TriggerDef } from '@/modules/triggers';
import { Editor } from '@/modules/editor';
import { look } from '@/modules/look';
import { DebugSession, type RecFile } from '@/modules/debug';
import { InputHandler, buildLaraInput, isTyping } from '@/modules/input';
import { BlobShadow, CharacterLook, Stage, createObjectMaterial } from '@/modules/render';
import { Hud } from '@/modules/hud';
import { buildCourse } from '@/content/course';
import { fetchFiles, parseLaunch } from '@/app/launch';
import { loadLaraAssets } from '@/app/laraAssets';
import { buildLevelData, parseLevelData, type ParsedLevelData } from '@/app/levelData';
import { persistTriggers, restoreTriggers } from '@/app/triggerStore';


function downloadText(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

/**
 * Composition root. It builds the modules, connects them and runs the frame loop; every rule lives in a module:
 *   lara     the character (controller, camera, animation data) — knows nothing of the rest
 *   level    the loaded level: mesh, light solve, sky, props, collision
 *   triggers level logic boxes            editor    tooling panels + free camera
 *   debug    record / replay / ghost      render    stage, shaders, shadow     input · hud
 *
 * World units are metres: Lara is 1.6 m tall, the default room is 10×10×3 m. There are no three.js lights: the light rig
 * is solved into per-vertex colours (classic TR gradient), Lara samples the same solve at her position.
 */
export class App {
  readonly hooks = new Hooks();
  readonly tuning = T;            // live tuning object (also editable from the Tuning tab / devtools)

  private stage = new Stage();
  private input = new InputHandler(this.stage.canvas);
  private hud = new Hud();
  private chase = new ChaseCamera();
  private triggers = new TriggerSystem();
  private blob = new BlobShadow(this.stage.scene);
  private look = new CharacterLook();
  private level!: LevelRuntime;
  private editor!: Editor;
  private debug!: DebugSession;
  private rig!: WadRig;
  private wad!: WadData;
  private atlas!: THREE.Texture;
  lara!: LaraController;

  private respawnPoint = new THREE.Vector3();
  private respawnYaw = 0;
  private flags = { god: false, showBoxes: false, hud: true };
  private levelKey = 'default';
  private lastT = performance.now();
  private prevPos = new THREE.Vector3();

  constructor() {
    (window as unknown as { app: App }).app = this;   // debug handle
    this.init().catch((error) => console.error('Initialization error:', error));
  }


  private async init(): Promise<void> {
    const scene = this.stage.scene;
    this.level = new LevelRuntime({ scene, createPropMaterial: createObjectMaterial });
    await this.level.init();

    const { wad, atlas } = await loadLaraAssets();
    this.wad = wad; this.atlas = atlas;
    this.rig = this.createRig();
    scene.add(this.rig.root);
    this.lara = new LaraController({ rig: this.rig, wad, hooks: this.hooks, world: this.level.world });
    this.wireGameplay();
    this.editor = this.createEditor();
    this.debug = this.createDebug();

    this.respawnPoint.copy(this.level.spawn);
    this.lara.warp(this.level.spawn, 0);
    this.applyTriggers(null);
    this.editor.resetHistory();
    document.addEventListener('keydown', this.onKey);
    void this.launch();
    this.animate();
  }

  // ---------------------------------------------------------------- wiring
  private createRig(): WadRig { return new WadRig(this.wad, this.atlas, (t) => createObjectMaterial(t)); }

  private wireGameplay(): void {
    this.hooks.on('respawn_request', () => this.respawn());
    this.hooks.on('state', (e: { to: string }) => { if (e.to === 'DEATH') this.hud.toast('YOU ARE DEAD'); });
    this.hooks.on('land', (e: { damage: number; fall: number }) => { if (e.damage > 0) this.hud.toast(`fall ${e.fall.toFixed(1)} m  −${Math.round(e.damage)} hp`, 1.6); });
    this.level.onLightsChanged(() => this.editor?.lightsChanged());
    this.triggers.host = {
      lara: this.lara, hooks: this.hooks,
      setRespawn: (p) => { this.respawnPoint.copy(p); },
      setLightOn: (id, op) => this.level.setLightOn(id, op),
      toast: (t) => this.hud.toast(t, 3),
    };
  }

  private createEditor(): Editor {
    return new Editor({
      scene: this.stage.scene, camera: this.stage.camera, canvas: this.stage.canvas,
      lara: this.lara, hooks: this.hooks, triggers: this.triggers,
      getLights: () => this.level.lights,
      getAmbient: () => this.level.ambient,
      setAmbient: (v) => { this.level.ambient = v; },
      getLightIds: () => this.level.lights.map((l) => l.id),
      getViewPoint: () => this.level.viewPoint(this.stage.camera),
      onLightsEdited: (ids) => this.level.resolveLights(ids),
      onTriggersEdited: () => persistTriggers(this.levelKey, this.triggers.defs),
      setSpawn: (p) => { this.level.spawn.copy(p); this.respawnPoint.copy(p); this.hud.toast('spawn set'); },
      getSpawn: () => this.level.spawn.toArray() as [number, number, number],
      restoreSpawn: (p) => { this.level.spawn.set(p[0], p[1], p[2]); this.respawnPoint.copy(this.level.spawn); },
      respawn: () => this.respawn(),
      flags: this.flags,
      setInputMode: (m) => { this.input.mode = m; },
      getInputMode: () => this.input.mode,
      onLoadLevel: (files) => { void this.loadFiles(files); },
      onLoadData: (file) => { void this.loadLevelData(file); },
      onExportData: () => this.exportLevelData(),
      onToggleRecord: () => this.debug.toggleRecord(),
      onLoadReplay: (file) => { void this.debug.loadFile(file); },
      onTogglePlayAll: () => { void this.togglePlayAll(); },
    });
  }

  private createDebug(): DebugSession {
    return new DebugSession({
      scene: this.stage.scene, wad: this.wad, lara: this.lara,
      createRig: () => this.createRig(),
      world: () => this.level.world,
      context: () => ({
        levelKey: this.levelKey, blockScale: this.level.xf.blockSize, origin: this.level.xf.origin.toArray(),
        god: this.flags.god, tuning: JSON.parse(JSON.stringify(T)), lights: this.level.lights, ambient: this.level.ambient,
      }),
      levelKey: () => this.levelKey,
      toast: (t, s) => this.hud.toast(t, s),
      status: (m) => this.editor.setStatus(m),
      lightAt: (p) => this.level.lightAt(new THREE.Vector3(p.x, p.y + 0.8, p.z)),
    });
  }

  /** every regression recording (test/fixtures/*.rec.json), loaded on demand and played at once */
  private async togglePlayAll(): Promise<void> {
    if (this.debug.playingAll) { this.debug.stopAll(); this.editor.setStatus('stopped'); return; }
    try {
      const files = import.meta.glob('../../test/fixtures/*.rec.json');
      const recs = await Promise.all(Object.entries(files).map(async ([path, load]) => ({
        name: path.slice(path.lastIndexOf('/') + 1).replace('.rec.json', ''),
        rec: ((await load()) as { default: RecFile }).default,
      })));
      this.debug.playAll(recs);
    } catch (err) { this.editor.setStatus(`play all failed: ${(err as Error).message}`); }
  }

  // ---------------------------------------------------------------- levels
  /** URL launch options: ?course, ?load=…, ?replay=… */
  private async launch(): Promise<void> {
    const req = parseLaunch(location.search);
    if (req.course) { await this.loadCourse(); return; }
    const files = await fetchFiles(req.load, (url, msg) => this.editor.setStatus(`?load= ${url} failed: ${msg}`));
    if (files.length) await this.loadFiles(files);
    if (!req.replay) return;
    try {
      const res = await fetch(req.replay);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await this.debug.loadFile(new File([await res.blob()], 'rec.json'));
    } catch (err) { this.editor.setStatus(`?replay= failed: ${(err as Error).message}`); }
  }

  private async loadFiles(files: File[]): Promise<void> {
    try {
      const loaded = await loadLevelFiles(files);
      if (loaded.tuning) applyTuning(loaded.tuning);
      this.levelKey = loaded.key;
      this.editor.setStatus(loaded.status);
      const failed = await this.level.apply(loaded.content);
      if (failed.length) this.editor.setStatus(failed[failed.length - 1]);
      this.editor.syncLights();
      this.enterLevel();
      this.applyTriggers(loaded.events as TriggerDef[] | null);
      this.lara.warp(this.level.spawn, 0); this.chase.snap();
      this.editor.resetHistory();
    } catch (error) {
      this.editor.setStatus('load failed: ' + (error as Error).message);
      console.error(error);
    }
  }

  private async loadCourse(): Promise<void> {
    const c = buildCourse();
    this.levelKey = 'course';
    await this.level.apply(c.level);
    this.editor.syncLights();
    this.enterLevel();
    this.triggers.set(c.triggers);
    this.lara.warp(this.level.spawn, 0);
    this.chase.snap(); this.chase.yaw = 0;
    this.editor.resetHistory();
    this.editor.setStatus('test course loaded');
  }

  /** apply level data (exported from this editor, or an old level.json) to the level that is loaded */
  private async loadLevelData(file: File): Promise<void> {
    try {
      const d = parseLevelData(JSON.parse(await file.text()));
      this.applyLevelData(d);
      const same = !d.levelKey || d.levelKey === this.levelKey;
      this.editor.setStatus(`level data loaded${d.lights ? ` · ${d.lights.length} lights` : ''}${d.events ? ` · ${d.events.length} triggers` : ''}` +
        (same ? '' : ` — saved for "${d.levelKey}", this level is "${this.levelKey}"`));
    } catch (error) {
      this.editor.setStatus('load level data failed: ' + (error as Error).message);
      console.error(error);
    }
  }

  private applyLevelData(d: ParsedLevelData): void {
    if (d.lights) { const a = this.level.lights; a.splice(0, a.length, ...d.lights); }
    if (d.ambient !== undefined) this.level.ambient = d.ambient;
    if (d.sky !== undefined) this.level.setSky(d.sky);
    if (d.tuning) applyTuning(d.tuning);
    if (d.look) look.set(d.look);
    if (d.events) { this.triggers.set(d.events); persistTriggers(this.levelKey, this.triggers.defs); }
    if (d.laraSpawn) { this.level.spawn.set(...d.laraSpawn); this.respawnPoint.copy(this.level.spawn); }
    this.level.resolveLights();
    this.editor.refreshAll();
  }

  /** everything set up in the editor for this level, as one JSON file */
  private exportLevelData(): void {
    const data = buildLevelData({
      level: { key: this.levelKey, blockScale: this.level.xf.blockSize, origin: this.level.xf.origin.toArray() },
      lights: this.level.lights, ambient: this.level.ambient, laraSpawn: this.level.spawn.toArray() as [number, number, number],
      events: this.triggers.defs, tuning: JSON.parse(JSON.stringify(T)) as Record<string, unknown>, look: look.snapshot(), sky: this.level.skyDef,
    });
    const base = this.levelKey.replace(/[^\w.-]+/g, '_').replace(/\.zip.*$/i, '').slice(0, 40) || 'level';
    downloadText(`level-data-${base}.json`, JSON.stringify(data, null, 1));
    this.editor.setStatus(`exported level data (${data.lights.length} lights, ${data.events.length} triggers)`);
    this.hud.toast('level data exported', 1.6);
  }

  private enterLevel(): void { this.respawnPoint.copy(this.level.spawn); }

  /** the level's own triggers if it has any, else the ones last edited in this browser */
  private applyTriggers(saved: TriggerDef[] | null): void {
    if (saved && saved.length) { this.triggers.set(saved); return; }
    this.triggers.set([]);
    const local = restoreTriggers(this.levelKey);
    if (local) this.triggers.set(local);
  }

  respawn(): void {
    this.hud.blackout();
    this.lara.warp(this.respawnPoint, this.respawnYaw);
    this.triggers.reset();
    this.chase.snap();
    this.hooks.emit('respawn', { pos: this.respawnPoint.clone() });
  }

  flash(text: string, secs?: number): void { this.hud.toast(text, secs); }

  // ---------------------------------------------------------------- input / modes
  private onKey = (e: KeyboardEvent): void => {
    if (isTyping(e)) return;
    if (e.code === 'Tab') { e.preventDefault(); this.toggleEditor(); return; }
    if (e.code === 'F1') { e.preventDefault(); this.flags.hud = !this.flags.hud; }
    if (e.code === 'KeyR' && e.shiftKey && !this.editor.active) this.respawn();
  };

  private toggleEditor(): void {
    const on = !this.editor.active;
    this.editor.setMode(on);
    this.input.lockEnabled = !on;
    this.input.clearKeys();
    this.hud.showKeys(!on);
    if (on) { if (document.pointerLockElement) document.exitPointerLock(); }
    else {
      this.chase.snap();
        const lock = this.stage.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      lock?.catch?.(() => { });
    }
  }

  // ---------------------------------------------------------------- frame
  private animate = (): void => {
    requestAnimationFrame(this.animate);
    this.update();
    this.stage.setRenderScale(look.settings.renderScale, look.settings.smoothUpscale);   // Look tab: internal resolution
    this.level.updateSky(this.stage.camera, this.stage.renderer);
    this.stage.render();
  };

  private update(): void {
    const now = performance.now();
    const elapsed = (now - this.lastT) / 1000;
    const dt = Math.min(0.1, elapsed);
    this.lastT = now;
    const mouse = this.input.consumeMouse();
    const L = this.lara;

    // one variable step: the controller runs its own fixed 30 Hz ticks and interpolates the model between them,
    // so what the camera follows is the SAME interpolated position the model is drawn at
    const inp = buildLaraInput(this.input, L, this.chase.yaw);
    L.input = inp;
    L.enabled = !this.editor.active;
    this.triggers.update(dt, inp, !this.editor.active);
    this.level.update(dt, L.pos, this.stage.camera.position, this.editor.active);
    L.tick(dt);
    if (this.flags.god) L.health = T.maxHealth;
    this.debug.frame(dt, inp, L.enabled, this.chase.yaw);
    L.renderFrame();
    this.debug.step(Math.min(0.5, elapsed));   // ghosts follow the wall clock, so a slow frame doesn't slow the replay down

    // Lara: solved light at her position (same maths as the vertex solve, no three.js light)
    const p = L.pos;
    this.look.easeLight(this.rig, this.level.lightAt(new THREE.Vector3(p.x, p.y + 0.8, p.z)));
    this.blob.update(this.rig.root.position, this.level.world);

    // camera: free editor camera in the editor, TR chase camera in play
    if (!this.editor.active) this.chase.update(this.stage.camera, L, this.level.world, mouse, dt, this.input.mode === 'tank');
    this.editor.update(dt);
    this.editor.setRecording(this.debug.recorder.active);
    this.editor.setPlayingAll(this.debug.playingAll);
    const ghosts = this.debug.ghostRigs;
    const play = !this.editor.active;
    this.look.fadeNear(this.rig, this.stage.camera, dt, true, play);
    for (const g of ghosts) this.look.fadeNear(g, this.stage.camera, dt, false, play);
    CharacterLook.applyShading([this.rig, ...ghosts], (p) => this.level.lightsNear(p), this.stage.camera);
    this.updateHud(dt);
  }

  private updateHud(dt: number): void {
    const L = this.lara;
    this.hud.visible = this.flags.hud;
    this.hud.update(dt, {
      health: L.health,
      debug: `${L.state}\nspeed ${Math.hypot(L.pos.x - this.prevPos.x, L.pos.z - this.prevPos.z).toFixed(2)}/frame  vy ${L.vy.toFixed(1)}\ny ${L.pos.y.toFixed(2)}  controls: ${this.input.mode}${this.flags.god ? '  GOD' : ''}`,
      strip: this.debug.strip(),
    });
    this.prevPos.copy(L.pos);
  }
}
