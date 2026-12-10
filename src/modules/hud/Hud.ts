import { el } from '@/modules/hud/dom';

const CSS = `#hud{position:fixed;left:12px;top:12px;z-index:10;font:12px/1.45 Consolas,Menlo,monospace;color:#e6dcc2;text-shadow:0 1px 2px #000;pointer-events:none}
#hud .bar{width:150px;height:9px;border:1px solid #7a6432;background:#1a150c;margin-bottom:5px}
#hud .bar i{display:block;height:100%;background:#c0392b}
#hud .dbg{opacity:.85;white-space:pre}
#toast{position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:12;font:15px Consolas,Menlo,monospace;color:#f3e7c4;background:rgba(16,13,9,.8);
  border:1px solid #7a6432;padding:6px 14px;border-radius:4px;pointer-events:none;opacity:0;transition:opacity .25s}
#fps{position:fixed;right:12px;top:10px;z-index:13;font:12px Consolas,Menlo,monospace;color:#d9cfa6;background:rgba(16,13,9,.55);padding:2px 7px;border-radius:3px;pointer-events:none}
#rec{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:13;font:12px Consolas,Menlo,monospace;color:#f3e7c4;background:rgba(16,13,9,.65);padding:2px 9px;border-radius:3px;pointer-events:none;display:none;white-space:pre}
#fade{position:fixed;inset:0;background:#000;z-index:11;pointer-events:none;opacity:0}
#keys{position:fixed;left:12px;bottom:34px;z-index:10;font:11px/1.5 Consolas,Menlo,monospace;color:#bfb08a;text-shadow:0 1px 2px #000;pointer-events:none;white-space:pre;opacity:.8}`;

const KEYS_HELP = 'W/S run·back  A/D turn  Shift walk (A/D = sidestep, stops at edges)\nSpace jump (hold dir)  E / LMB = Action: grab · climb · shimmy  X roll  C crouch/crawl\nV camera-relative mode · mouse look · wheel zoom · TAB editor';

export interface HudStats {
  health: number;
  /** debug text block under the health bar */
  debug: string;
  /** extra lines for the top-centre strip (recording / replay) */
  strip: string[];
}

/** On-screen overlay: health bar, debug text, toast, FPS, recording strip, death fade, key help. */
export class Hud {
  visible = true;
  private root = el('div'); private bar: HTMLElement; private dbg: HTMLElement;
  private toastEl = el('div'); private fpsEl = el('div'); private stripEl = el('div'); private fadeEl = el('div'); private keysEl = el('div');
  private toastTimer = 0; private fade = 0;
  private fpsAcc = 0; private fpsN = 0;

  constructor() {
    const css = el('style'); css.textContent = CSS; document.head.appendChild(css);
    this.root.id = 'hud'; this.root.innerHTML = '<div class="bar"><i></i></div><div class="dbg"></div>';
    this.bar = this.root.querySelector('.bar i') as HTMLElement; this.dbg = this.root.querySelector('.dbg') as HTMLElement;
    this.toastEl.id = 'toast'; this.fpsEl.id = 'fps'; this.stripEl.id = 'rec'; this.fadeEl.id = 'fade'; this.keysEl.id = 'keys';
    this.keysEl.textContent = KEYS_HELP;
    document.body.append(this.root, this.toastEl, this.fpsEl, this.stripEl, this.fadeEl, this.keysEl);
  }

  toast(text: string, secs = 2.2): void { this.toastEl.textContent = text; this.toastEl.style.opacity = '1'; this.toastTimer = secs; }
  /** black out and fade back in (respawn) */
  blackout(): void { this.fade = 1; }
  /** key help is for play mode only */
  showKeys(on: boolean): void { this.keysEl.style.display = on ? 'block' : 'none'; }

  update(dt: number, s: HudStats): void {
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc >= 0.5) { this.fpsEl.textContent = `${Math.round(this.fpsN / this.fpsAcc)} FPS`; this.fpsAcc = 0; this.fpsN = 0; }
    this.bar.style.width = `${Math.max(0, s.health)}%`;
    this.root.style.display = this.visible ? 'block' : 'none';
    this.dbg.textContent = s.debug;
    this.stripEl.style.display = s.strip.length ? 'block' : 'none'; this.stripEl.textContent = s.strip.join('\n');
    if (this.toastTimer > 0) { this.toastTimer -= dt; if (this.toastTimer <= 0) this.toastEl.style.opacity = '0'; }
    this.fade = Math.max(0, this.fade - dt * 1.2); this.fadeEl.style.opacity = String(this.fade);
  }
}
