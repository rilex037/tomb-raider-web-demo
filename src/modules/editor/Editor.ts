import * as THREE from 'three';
import { T, applyTuning, type Hooks, type LaraController } from '@/modules/lara';
import type { LightDef } from '@/modules/level';
import { look, type LookSettings } from '@/modules/look';
import type { TriggerDef, TriggerSystem } from '@/modules/triggers';
import { EditorCamera } from '@/modules/editor/EditorCamera';
import { EditorShell } from '@/modules/editor/EditorShell';
import { History } from '@/modules/editor/history/History';
import { EditArea } from '@/modules/editor/area/EditArea';
import { LightsHistory } from '@/modules/editor/history/LightsHistory';
import { Outliner } from '@/modules/editor/Outliner';
import { LightEditor } from '@/modules/editor/lights/LightEditor';
import { LaraPane } from '@/modules/editor/panes/LaraPane';
import { LookPane } from '@/modules/editor/panes/LookPane';
import { TuningPane } from '@/modules/editor/panes/TuningPane';
import { TriggerEditor } from '@/modules/editor/triggers/TriggerEditor';
import { el, isTextEntry } from '@/modules/editor/ui/dom';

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
  onLightsEdited(ids?: readonly string[]): void;
  /** triggers were edited: persist */
  onTriggersEdited(): void;
  setSpawn(p: THREE.Vector3): void;
  /** spawn point as stored in the level (for undo) */
  getSpawn(): [number, number, number];
  restoreSpawn(p: [number, number, number]): void;
  respawn(): void;
  flags: { god: boolean; showBoxes: boolean; hud: boolean };
  setInputMode(m: 'tank' | 'camera'): void;
  getInputMode(): 'tank' | 'camera';
  onLoadLevel(files: File[]): void;
  onLoadData(file: File): void;
  onExportData(): void;
  onToggleRecord(): void;
  onLoadReplay(file: File): void;
  onTogglePlayAll(): void;
}

/** The editor: window shell + light rig, triggers, Lara, look and tuning tabs + the free camera, with global undo and copy / paste. */
export class Editor {
  readonly shell: EditorShell;
  readonly lights: LightEditor;
  readonly triggers: TriggerEditor;
  readonly camera: EditorCamera;
  readonly history: History;
  readonly outliner: Outliner;
  /** the sphere around the editor camera that the outliner list and the in-world icons are limited to (all kinds of object) */
  readonly area = new EditArea();
  private laraPane: LaraPane;
  private lookPane: LookPane;
  private tuningPane: TuningPane;
  private on = false;
  /** the global clipboard: one copied object of any kind (lights, triggers …) as JSON */
  private clip: { kind: 'light' | 'trigger'; json: string } | null = null;
  private btn: Record<'undo' | 'redo' | 'copy' | 'paste', HTMLButtonElement>;

  constructor(private h: EditorHost) {
    this.shell = new EditorShell({ onLoadLevel: h.onLoadLevel, onLoadData: h.onLoadData, onExportData: h.onExportData, onToggleRecord: h.onToggleRecord, onLoadReplay: h.onLoadReplay, onTogglePlayAll: h.onTogglePlayAll });
    this.outliner = new Outliner(this.shell, this.area);
    const listChanged = () => this.outliner.refresh();
    // every edit goes through these: the host does its job, then the history records the change
    const lightsEdited = (ids?: readonly string[]) => { h.onLightsEdited(ids); this.history?.commit(ids); };
    const triggersEdited = () => { h.onTriggersEdited(); this.history?.commit(); };
    this.lights = new LightEditor({
      scene: h.scene, camera: h.camera, canvas: h.canvas, shell: this.shell, area: this.area,
      getLights: h.getLights, getAmbient: h.getAmbient, setAmbient: h.setAmbient,
      getSpawnPoint: h.getViewPoint, onChanged: lightsEdited, listChanged,
    });
    this.triggers = new TriggerEditor({
      scene: h.scene, camera: h.camera, canvas: h.canvas, shell: this.shell, triggers: h.triggers,
      getViewPoint: h.getViewPoint, getLightIds: h.getLightIds, changed: triggersEdited, flags: h.flags, listChanged, area: this.area,
    });
    this.laraPane = new LaraPane({
      shell: this.shell, lara: h.lara, hooks: h.hooks, getViewPoint: h.getViewPoint, setSpawn: h.setSpawn, respawn: h.respawn,
      changed: triggersEdited, flags: h.flags, setInputMode: h.setInputMode, getInputMode: h.getInputMode,
    });
    this.outliner.add(this.lights.outlinerSource());
    this.outliner.add(this.triggers.outlinerSource());
    this.lookPane = new LookPane(this.shell, () => lightsEdited());
    this.tuningPane = new TuningPane(this.shell);

    this.camera = new EditorCamera(h.canvas, h.camera);
    this.camera.getPivot = () => h.lara.pos.clone();
    this.camera.onFrame = () => this.frameSelection();

    this.history = new History({
      ambient: { capture: () => h.getAmbient(), restore: (v) => h.setAmbient(v as number) },
      triggers: { capture: () => h.triggers.defs, restore: (v) => h.triggers.set(v as TriggerDef[]) },
      spawn: { capture: () => h.getSpawn(), restore: (v) => h.restoreSpawn(v as [number, number, number]) },
      look: { capture: () => look.settings, restore: (v) => look.set(v as Partial<LookSettings>) },
      tuning: { capture: () => T, restore: (v) => applyTuning(v as Record<string, unknown>) },
    }, (changed) => this.afterRestore(changed), { lights: new LightsHistory(h.getLights) });
    this.area.onChange(() => { this.lights.areaChanged(); this.triggers.areaChanged(); });
    this.btn = this.buildToolbar();
    this.history.onChange(() => this.updateToolbar());
    this.updateToolbar();
    this.bindShortcuts();
    this.setMode(false);
  }

  get active(): boolean { return this.on; }
  setStatus(msg: string): void { this.shell.setStatus(msg); }
  /** rebuild light visuals after a level load */
  syncLights(): void { this.lights.syncLights(); }
  /** every pane redraws from the live data (level data was loaded); recorded as one undo step */
  refreshAll(): void {
    this.afterRestore(['lights', 'ambient', 'triggers', 'spawn', 'look', 'tuning']);
    this.commitStep();
  }
  /** the record button follows the recorder */
  setRecording(on: boolean): void { this.shell.setRecording(on); }
  setPlayingAll(on: boolean): void { this.shell.setPlayingAll(on); }
  /** record what changed as its own undo step (a file loaded, not a drag) */
  commitStep(): void { this.history.boundary(); this.history.commit(); this.outliner.refresh(); }
  /** a level was loaded: the current state is the new starting point, nothing to undo */
  resetHistory(): void { this.history.reset(); }

  // ---------------------------------------------------------------- undo / redo / copy / paste
  undo(): void {
    if (this.history.undo()) this.shell.setStatus(`undo — ${this.history.undoCount} more`);
    else this.shell.setStatus('nothing to undo');
  }
  redo(): void {
    if (this.history.redo()) this.shell.setStatus(`redo — ${this.history.redoCount} more`);
    else this.shell.setStatus('nothing to redo');
  }

  /** copy the selected object (the tab you are on decides when both a light and a trigger are selected) */
  copy(): void {
    const eds = [this.lights, this.triggers] as const;
    const ed = eds.find((e) => this.shell.activeTab === e.tab && e.hasSelection()) ?? eds.find((e) => e.hasSelection());
    const json = ed?.copySelection();
    if (!ed || !json) { this.shell.setStatus('nothing selected to copy'); return; }
    this.clip = { kind: ed.kind, json };
    this.updateToolbar();
    this.shell.setStatus(`copied ${ed.kind} — Ctrl+V pastes it at the view centre`);
  }

  /** paste the clipboard at the centre of the view, with every property */
  paste(): void {
    if (!this.clip) { this.shell.setStatus('clipboard is empty — select something and press Ctrl+C'); return; }
    const ed = this.clip.kind === 'light' ? this.lights : this.triggers;
    this.shell.showTab(ed.tab);          // first, so the tab switch cannot deselect the pasted object
    ed.pasteAt(this.clip.json, this.h.getViewPoint());
  }

  private afterRestore(changed: string[]): void {
    const has = (k: string) => changed.includes(k);
    if (has('lights') || has('ambient') || has('look')) this.h.onLightsEdited();   // re-solve the gradient (only what changed is re-lit)
    if (has('lights') || has('ambient')) this.lights.syncLights();
    if (has('triggers')) this.triggers.refresh();
    if (has('triggers') || has('spawn')) this.h.onTriggersEdited();                 // persist
    if (has('look') || has('tuning')) this.lookPane.refresh();
    if (has('tuning')) this.tuningPane.refresh();
  }

  private buildToolbar(): Record<'undo' | 'redo' | 'copy' | 'paste', HTMLButtonElement> {
    const mk = (label: string, title: string, fn: () => void) => {
      const b = el('button', '', label); b.title = title; b.addEventListener('click', fn); this.shell.toolbar.append(b); return b;
    };
    const btn = {
      undo: mk('↶ undo', 'Ctrl+Z', () => this.undo()),
      redo: mk('↷ redo', 'Ctrl+Y / Ctrl+Shift+Z', () => this.redo()),
      copy: mk('copy', 'Ctrl+C', () => this.copy()),
      paste: mk('paste', 'Ctrl+V', () => this.paste()),
    };
    const hint = el('div', 'hint', 'Ctrl+Z / Y undo · Ctrl+C / V copy·paste · Shift+drag a handle = clone · Ctrl+drag = snap');
    hint.style.cssText = 'margin:2px 0 0;width:100%';
    this.shell.toolbar.append(hint);
    return btn;
  }

  private updateToolbar(): void {
    this.btn.undo.disabled = this.history.undoCount === 0;
    this.btn.redo.disabled = this.history.redoCount === 0;
    this.btn.undo.textContent = this.history.undoCount ? `↶ undo (${this.history.undoCount})` : '↶ undo';
    this.btn.paste.disabled = this.clip === null;
  }

  private bindShortcuts(): void {
    // catch-all: whatever a panel control or a viewport drag changed gets recorded (the history ignores no-ops)
    const commit = () => this.history.commit([]);   // a panel control fired: record snapshot sources; the lights have their own hinted commits
    const loose = () => this.history.commit('loose');
    for (const ev of ['input', 'change', 'click']) this.shell.panel.addEventListener(ev, ev === 'input' ? commit : loose);
    this.h.canvas.addEventListener('pointerup', loose);
    document.addEventListener('keydown', (e) => {
      if (!this.on || isTextEntry(e) || e.altKey || !(e.ctrlKey || e.metaKey)) return;
      if (e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); }
      else if (e.code === 'KeyY') { e.preventDefault(); this.redo(); }
      else if (e.code === 'KeyC') { e.preventDefault(); this.copy(); }
      else if (e.code === 'KeyV') { e.preventDefault(); this.paste(); }
    });
  }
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
    if (this.on) { this.camera.update(dt); this.area.follow(this.h.camera.position); }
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
