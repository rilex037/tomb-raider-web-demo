import { T } from '@/modules/lara';
import { look, DEFAULT_LOOK, LOOK_PRESETS, type LightBlend, type LookSettings } from '@/modules/look';
import { el, sliderRow, checkRow, selectRow, colorRow } from '@/modules/editor/ui/dom';
import type { EditorShell } from '@/modules/editor/EditorShell';

/**
 * The Look tab: everything about how the game is drawn. Live, remembered in this browser, part of undo.
 * Defaults are the original look; the presets are starting points to push around.
 */
export class LookPane {
  private pane = el('div');

  /** `relight` re-solves the light rig (the blend mode changes the solved colours) */
  constructor(shell: EditorShell, private relight: () => void) {
    this.build();
    shell.addTab('Look', this.pane);
  }

  /** rebuild the controls from the current settings (after undo / preset) */
  refresh(): void { this.build(); }

  private set(patch: Partial<LookSettings>): void {
    look.set(patch);
    if ('lightBlend' in patch) this.relight();
  }

  private build(): void {
    const p = this.pane, s = look.settings;
    p.textContent = '';
    const num = (label: string, key: keyof LookSettings, min: number, max: number, step: number, fmt?: (v: number) => string) =>
      sliderRow(label, min, max, step, s[key] as number, (v) => this.set({ [key]: v } as Partial<LookSettings>), fmt);
    const off = (v: number) => (v < 2 ? 'off' : String(Math.round(v)));
    const xs = (v: number) => (v === 0 ? 'off' : v.toFixed(2));

    p.append(el('h3', '', 'Presets'));
    const pr = el('div', 'bar');
    for (const name of Object.keys(LOOK_PRESETS)) {
      const b = el('button', '', name);
      b.addEventListener('click', () => { look.set({ ...DEFAULT_LOOK, ...LOOK_PRESETS[name] }); this.relight(); this.build(); });
      pr.append(b);
    }
    p.append(pr);

    p.append(el('h3', '', 'Resolution'));
    p.append(num('scale', 'renderScale', 0.1, 1, 0.01, (v) => `${Math.round(v * 100)}%`));
    const sc = el('div', 'bar');
    for (const [t, v] of [['100%', 1], ['½', 0.5], ['⅓', 1 / 3], ['¼', 0.25]] as Array<[string, number]>) {
      const b = el('button', '', t); b.addEventListener('click', () => { this.set({ renderScale: v }); this.build(); }); sc.append(b);
    }
    p.append(sc, checkRow('smooth upscale', s.smoothUpscale, (v) => this.set({ smoothUpscale: v })));

    p.append(el('h3', '', 'Level texture'));
    p.append(num('cells / m', 'cellsPerMetre', 2, 128, 1));
    p.append(num('softness', 'softness', 0, 1, 0.05));
    p.append(el('div', 'hint', 'cells / m = size of one texture block (16 = original). Low = chunky, high = smooth. Lara\'s own texture size is below.'));

    p.append(el('h3', '', 'Light'));
    p.append(selectRow<LightBlend>('overlap', ['max', 'screen', 'add'], s.lightBlend, (v) => this.set({ lightBlend: v })));
    p.append(el('div', 'hint', 'max: lights side by side never add up (brightest wins) · screen: soft stacking, never clips · add: plain sum.'));
    p.append(num('gain', 'lightGain', 0, 3, 0.05));
    p.append(num('gamma', 'lightGamma', 0.3, 2.5, 0.05));
    p.append(num('bands', 'lightSteps', 0, 16, 1, off));
    p.append(el('div', 'hint', 'gamma < 1 lifts the dark end of the gradient, > 1 tightens the pools. bands = visible light steps (dithered).'));

    p.append(el('h3', '', 'Colour'));
    p.append(num('saturation', 'saturation', 0, 2, 0.05));
    p.append(num('colour levels', 'colorLevels', 0, 64, 1, off));
    p.append(num('dither', 'dither', 0, 1, 0.05));
    p.append(num('fog', 'fogDensity', 0, 0.6, 0.01, xs));
    p.append(colorRow('fog colour', s.fogColor, (v) => this.set({ fogColor: v })));

    p.append(el('h3', '', 'Sky'));
    p.append(num('cloud speed', 'cloudSpeed', 0, 6, 0.1, (v) => (v === 0 ? 'frozen' : `×${v.toFixed(1)}`)));

    p.append(el('h3', '', 'Lara'));
    p.append(sliderRow('texture size', 0.1, 1, 0.05, T.laraTexScale, (v) => { T.laraTexScale = v; }));
    p.append(sliderRow('shading', 0, 1, 0.05, T.laraShade, (v) => { T.laraShade = v; }));

    const reset = el('button', '', 'reset look');
    reset.addEventListener('click', () => { look.reset(); this.relight(); this.build(); });
    p.append(el('div', 'row'), reset);
  }
}
