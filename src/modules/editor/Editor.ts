import * as THREE from 'three';
import type { Hooks, LaraController } from '@/modules/lara';
import type { LightDef } from '@/modules/level';
import type { TriggerSystem } from '@/modules/triggers';
import { EditorCamera } from '@/modules/editor/EditorCamera';
import { EditorShell } from '@/modules/editor/EditorShell';
import { LightEditor } from '@/modules/editor/lights/LightEditor';
import { LaraPane } from '@/modules/editor/panes/LaraPane';
import { TuningPane } from '@/modules/editor/panes/TuningPane';
import { TriggerEditor } from '@/modules/editor/triggers/TriggerEditor';

export interface EditorHost {
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; canvas: HTMLCanvasElement;
  lara: LaraController; hooks: Hooks; triggers: TriggerSystem;
  getLights(): LightDef[];
  getAmbient(): number;
  setAmbient(v: number): void;
  getLightIds(): string[];
  /** surface in the middle of the view: where new lights / triggers land */
  getViewPoint(): THREE.Vector3;
  /** lights were edited: re-solve */
  onLightsEdited(): void;
  /** triggers were edited: persist */
  onTriggersEdited(): void;
  setSpawn(p: THREE.Vector3): void;
  respawn(): void;
  flags: { god: boolean; showBoxes: boolean; hud: boolean };
  setInputMode(m: 'tank' | 'camera'): void;
  getInputMode(): 'tank' | 'camera';
  onLoadFiles(files: File[]): void;
  onLoadState(file: File): void;
}

/** The editor: window shell + light rig, triggers, Lara and tuning tabs + the free camera. */
export class Editor {
  readonly shell: EditorShell;
  readonly lights: LightEditor;
  readonly triggers: TriggerEditor;
  readonly camera: EditorCamera;
  private laraPane: LaraPane;
  private on = false;

  constructor(private h: EditorHost) {
    this.shell = new EditorShell({ onLoadFiles: h.onLoadFiles, onLoadState: h.onLoadState });
    this.lights = new LightEditor({
      scene: h.scene, camera: h.camera, canvas: h.canvas, shell: this.shell,
      getLights: h.getLights, getAmbient: h.getAmbient, setAmbient: h.setAmbient,
      getSpawnPoint: h.getViewPoint, onChanged: h.onLightsEdited,
    });
    this.triggers = new TriggerEditor({
      scene: h.scene, camera: h.camera, canvas: h.canvas, shell: this.shell, triggers: h.triggers,
      getViewPoint: h.getViewPoint, getLightIds: h.getLightIds, changed: h.onTriggersEdited, flags: h.flags,
    });
    this.laraPane = new LaraPane({
      shell: this.shell, lara: h.lara, hooks: h.hooks, getViewPoint: h.getViewPoint, setSpawn: h.setSpawn, respawn: h.respawn,
      changed: h.onTriggersEdited, flags: h.flags, setInputMode: h.setInputMode, getInputMode: h.getInputMode,
    });
    new TuningPane(this.shell);

    this.camera = new EditorCamera(h.canvas, h.camera);
    this.camera.getPivot = () => h.lara.pos.clone();
    this.camera.onFrame = () => this.frameSelection();
    this.setMode(false);
  }

  get active(): boolean { return this.on; }
  setStatus(msg: string): void { this.shell.setStatus(msg); }
  /** rebuild light visuals after a level load */
  syncLights(): void { this.lights.syncLights(); }
  /** a light changed (trigger switch) */
  lightsChanged(): void { this.lights.lightsChanged(); }

  setMode(on: boolean): void {
    this.on = on;
    this.shell.setMode(on);
    this.lights.setMode(on);
    this.triggers.setMode(on);
    this.camera.setActive(on);
    if (on) {
      this.camera.syncFromCamera();
      this.camera.pivotDist = this.h.camera.position.distanceTo(this.h.lara.pos);
    }
  }

  /** every frame */
  update(dt: number): void {
    if (this.on) this.camera.update(dt);
    this.lights.frameUpdate();
    this.triggers.frameUpdate();
    if (this.on) this.laraPane.frameUpdate();
  }

  /** F in the editor: look at the selection */
  private frameSelection(): void {
    const p = this.triggers.selectedPos() ?? this.lights.selectedPos() ?? this.h.lara.pos.clone().add(new THREE.Vector3(0, 1, 0));
    this.camera.frame(p, 5);
  }
}
