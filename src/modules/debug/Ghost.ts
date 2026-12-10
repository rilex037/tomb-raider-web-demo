import * as THREE from 'three';
import { LaraController, type CollisionPort, type RigPort, type WadData } from '@/modules/lara';
import { Replay } from '@/modules/debug/Replay';
import type { RecFile } from '@/modules/debug/format';

/** a skeleton that can be drawn and lit (WadRig) */
export interface GhostRig extends RigPort {
  readonly materials: THREE.ShaderMaterial[];
  readonly atlasW: number;
  readonly atlasH: number;
}

export interface GhostDeps {
  scene: THREE.Scene;
  wad: WadData;
  createRig(): GhostRig;
  world(): CollisionPort;
}

/** A second Lara that replays a recording through the real controller, next to the player. */
export class Ghost {
  private lara: LaraController | null = null;
  private rig: GhostRig | null = null;
  private replay: Replay | null = null;

  constructor(private d: GhostDeps) {}

  get active(): Replay | null { return this.replay; }
  get position(): THREE.Vector3 | null { return this.lara ? this.lara.pos : null; }
  /** the rig while a replay runs (for lighting), else null */
  get visibleRig(): GhostRig | null { return this.replay ? this.rig : null; }

  start(rec: RecFile): Replay {
    if (!this.lara) {
      this.rig = this.d.createRig();
      this.lara = new LaraController({ rig: this.rig, wad: this.d.wad });
    }
    this.stop();
    this.lara.world = this.d.world();
    this.lara.restore(rec.initial);
    this.d.scene.add(this.rig!.root);
    this.replay = new Replay(rec);
    return this.replay;
  }

  /** advance in real time; returns the finished replay once, then null */
  step(dt: number): Replay | null {
    const g = this.lara!, r = this.replay!;
    g.world = this.d.world();
    r.step(dt, g);
    g.renderFrame();
    return r.done ? r : null;
  }

  stop(): void {
    if (this.rig) this.d.scene.remove(this.rig.root);
    this.replay = null;
  }
}
