import * as THREE from 'three';
import lookChunk from '@/modules/look/look.glsl?raw';

// The look of the game: every knob that changes how it is drawn, in one place. Defaults reproduce the original
// look exactly. The shader uniforms live here and are SHARED by every material (level, Lara, props), so
// changing a setting restyles the whole scene instantly with no per-material bookkeeping.

(THREE.ShaderChunk as unknown as Record<string, string>)['lara_look'] = lookChunk;

/** How overlapping lights combine: max = the brightest wins, screen = soft stacking that never clips, add = plain sum (old behaviour) */
export type LightBlend = 'max' | 'screen' | 'add';

export interface LookSettings {
  // resolution
  renderScale: number;        // 1 = native pixels, 0.5 = half-res, … (upscaled with hard pixels unless smoothUpscale)
  smoothUpscale: boolean;
  // level texture
  cellsPerMetre: number;      // size of one texture cell on level surfaces (16 = the original chunky look)
  softness: number;           // 0 = raw texel per cell, 1 = full cell average
  // light
  lightBlend: LightBlend;
  lightGain: number;          // global brightness of the solved light
  lightGamma: number;         // <1 lifts the dark end of the gradient, >1 tightens the pools
  lightSteps: number;         // 0 = smooth gradient, N = N visible bands
  // colour
  saturation: number;
  colorLevels: number;        // 0 = full colour, else levels per channel (32 ≈ PS1, 8 = very crunchy)
  dither: number;             // 0..1 ordered dither for light bands and colour levels
  fogDensity: number;         // 0 = off
  fogColor: string;           // #rrggbb
  cloudSpeed: number;         // multiplier on the sky's cloud drift (0 = frozen)
}

export const DEFAULT_LOOK: Readonly<LookSettings> = {
  renderScale: 1, smoothUpscale: false,
  cellsPerMetre: 16, softness: 0.5,
  lightBlend: 'max', lightGain: 1, lightGamma: 1, lightSteps: 0,
  saturation: 1, colorLevels: 0, dither: 0.6, fogDensity: 0, fogColor: '#000000', cloudSpeed: 1,
};

export const LOOK_PRESETS: Record<string, Partial<LookSettings>> = {
  'original': { ...DEFAULT_LOOK, lightBlend: 'add' },
  'default': { ...DEFAULT_LOOK },
  'PS1': { renderScale: 0.5, cellsPerMetre: 24, softness: 0.25, lightGamma: 0.9, saturation: 1.1, colorLevels: 32, dither: 0.8, fogDensity: 0.05 },
  'crunchy': { renderScale: 0.33, cellsPerMetre: 12, softness: 0, lightSteps: 6, colorLevels: 16, dither: 1, saturation: 1.15 },
  'clean': { renderScale: 1, cellsPerMetre: 64, softness: 1, lightGamma: 0.85 },
};

const STORE = 'lara-look';
const BLENDS: LightBlend[] = ['max', 'screen', 'add'];

class Look {
  settings: LookSettings = { ...DEFAULT_LOOK };
  /** shared by every material: spread into a ShaderMaterial's `uniforms` */
  readonly uniforms = {
    uCellsPerMetre: { value: 16 },
    uSoft: { value: 0.5 },
    uLookGain: { value: 1 },
    uLookGamma: { value: 1 },
    uLookSteps: { value: 0 },
    uLookSat: { value: 1 },
    uLookLevels: { value: 0 },
    uLookDither: { value: 0.6 },
    uLookFog: { value: 0 },
    uLookFogColor: { value: new THREE.Vector3(0, 0, 0) },
  };
  private listeners: Array<(s: LookSettings) => void> = [];

  constructor() { this.load(); this.apply(); }

  onChange(fn: (s: LookSettings) => void): void { this.listeners.push(fn); }

  /** change settings (unknown / wrong-typed keys are ignored, numbers are clamped) */
  set(patch: Partial<LookSettings>, persist = true): void {
    const s = this.settings as unknown as Record<string, unknown>;
    const d = DEFAULT_LOOK as unknown as Record<string, unknown>;
    for (const k of Object.keys(patch)) {
      const v = (patch as Record<string, unknown>)[k];
      if (!(k in d) || typeof v !== typeof d[k]) continue;
      if (k === 'lightBlend' && !BLENDS.includes(v as LightBlend)) continue;
      if (k === 'fogColor' && !/^#[0-9a-f]{6}$/i.test(v as string)) continue;
      s[k] = typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'number' ? d[k] : v;
    }
    const c = this.settings;
    c.renderScale = clamp(c.renderScale, 0.1, 1);
    c.cellsPerMetre = clamp(c.cellsPerMetre, 2, 256);
    c.softness = clamp(c.softness, 0, 1);
    c.lightGain = clamp(c.lightGain, 0, 4);
    c.lightGamma = clamp(c.lightGamma, 0.2, 3);
    c.lightSteps = c.lightSteps < 2 ? 0 : Math.min(32, Math.round(c.lightSteps));
    c.saturation = clamp(c.saturation, 0, 3);
    c.colorLevels = c.colorLevels < 2 ? 0 : Math.min(255, Math.round(c.colorLevels));
    c.dither = clamp(c.dither, 0, 1);
    c.fogDensity = clamp(c.fogDensity, 0, 2);
    c.cloudSpeed = clamp(c.cloudSpeed, 0, 6);
    this.apply();
    if (persist) this.save();
    this.listeners.forEach((f) => f(c));
  }

  reset(): void { this.set({ ...DEFAULT_LOOK }); }
  snapshot(): LookSettings { return { ...this.settings }; }

  private apply(): void {
    const c = this.settings, u = this.uniforms;
    u.uCellsPerMetre.value = c.cellsPerMetre;
    u.uSoft.value = c.softness;
    u.uLookGain.value = c.lightGain;
    u.uLookGamma.value = c.lightGamma;
    u.uLookSteps.value = c.lightSteps;
    u.uLookSat.value = c.saturation;
    u.uLookLevels.value = c.colorLevels;
    u.uLookDither.value = c.dither;
    u.uLookFog.value = c.fogDensity;
    u.uLookFogColor.value.set(parseInt(c.fogColor.slice(1, 3), 16) / 255, parseInt(c.fogColor.slice(3, 5), 16) / 255, parseInt(c.fogColor.slice(5, 7), 16) / 255);
  }

  private save(): void { try { localStorage.setItem(STORE, JSON.stringify(this.settings)); } catch { /* storage may be unavailable */ } }
  private load(): void {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE) : null;
      if (raw) this.set(JSON.parse(raw) as Partial<LookSettings>, false);
    } catch { /* ignore a broken saved value */ }
  }
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

export const look = new Look();
