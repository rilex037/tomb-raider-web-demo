import * as THREE from 'three';
import skyVert from '@/modules/level/shaders/sky.vert.glsl?raw';
import skyFrag from '@/modules/level/shaders/sky.frag.glsl?raw';
import { look } from '@/modules/look';

// The project's sky: 3dcraft's procedural sky (same maths, same parameters, same sun curve), drawn
// retro — chunky screen cells, ACES + exposure like the editor, ordered-dither 5-bit colour.
// Values come from the project: global sun switch + time of day + exposure + fog, and the ATM1
// trailer text ("cloud_cover=0.78, clear_tint=…").
//
// Clouds drift: cloudWind in SkyDef (default 8, key cloud_wind in the atmo text) times the Look tab's cloud speed.
// uTime runs on performance.now() so they move in every mode.

export type RGB = [number, number, number];
export interface SkyDef {
  sunOn: boolean;        // false → plain background colour, no sky
  sunTime: number;       // hours 0..24
  exposure: number;
  haze: number;          // horizon blur (3dcraft's Fog amount when fog is on), 0 = off
  bg: RGB;               // 0..1, sRGB
  cloudCover: number; skyMood: number; cloudScale: number; cloudContrast: number;
  clearBlue: number; moodStrength: number; cloudBrightness: number;
  cloudWind: number;     // cloud drift speed multiplier, 1 = original (very slow)
  clearTint: RGB; overcastTint: RGB; cloudLight: RGB; cloudShadow: RGB;
}

export function defaultSky(): SkyDef {
  return {
    sunOn: true, sunTime: 12, exposure: 1, haze: 0, bg: [0.1, 0.1, 0.12],
    cloudCover: 0.78, skyMood: 0.78, cloudScale: 1, cloudContrast: 1,
    clearBlue: 1, moodStrength: 1, cloudBrightness: 1, cloudWind: 8,
    clearTint: [0.68, 0.82, 1.0], overcastTint: [0.58, 0.64, 0.48],
    cloudLight: [0.80, 0.84, 0.78], cloudShadow: [0.40, 0.45, 0.36],
  };
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const hexRgb = (v: string): RGB | null => {
  const h = v.replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6,8}$/.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
};

/** Applies the "key=value, key=value" sky + water text (3dcraft's Copy values / project trailer) onto a SkyDef. Water keys are ignored. */
export function applyAtmo(def: SkyDef, text: string): void {
  const re = /([A-Za-z_]+)\s*=\s*([^\s,;]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const k = m[1].toLowerCase(), v = m[2];
    const f = parseFloat(v.replace(',', '.'));
    switch (k) {
      case 'cloud_cover': if (!isNaN(f)) def.cloudCover = clamp(f, 0, 1); break;
      case 'sky_mood': if (!isNaN(f)) def.skyMood = clamp(f, 0, 1); break;
      case 'cloud_scale': if (!isNaN(f)) def.cloudScale = clamp(f, 0.4, 4); break;
      case 'cloud_contrast': if (!isNaN(f)) def.cloudContrast = clamp(f, 0.3, 2.5); break;
      case 'clear_blue': if (!isNaN(f)) def.clearBlue = clamp(f, 0.2, 1.8); break;
      case 'mood_strength': if (!isNaN(f)) def.moodStrength = clamp(f, 0, 1.5); break;
      case 'cloud_wind': if (!isNaN(f)) def.cloudWind = clamp(f, 0, 40); break;
      case 'cloud_brightness': if (!isNaN(f)) def.cloudBrightness = clamp(f, 0.3, 1.8); break;
      case 'clear_tint': { const c = hexRgb(v); if (c) def.clearTint = c; break; }
      case 'overcast_tint': { const c = hexRgb(v); if (c) def.overcastTint = c; break; }
      case 'cloud_light': { const c = hexRgb(v); if (c) def.cloudLight = c; break; }
      case 'cloud_shadow': { const c = hexRgb(v); if (c) def.cloudShadow = c; break; }
    }
  }
}

/** Port of SceneEngine.SunAt: direction to the sun, daylight 0..1 and sun colour (sRGB) for an hour of the day. */
export function sunAt(hoursIn: number): { toSun: THREE.Vector3; day: number; color: RGB } {
  const hours = ((hoursIn % 24) + 24) % 24;
  const rise = 6, set = 18, maxEl = 65 * Math.PI / 180;
  const d = (hours - rise) / (set - rise);
  const dayCurve = clamp(Math.sin(Math.PI * d), 0, 1);
  const smooth = (x: number): number => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  let k: number;
  if (hours >= rise && hours <= set) k = 0.1 + 0.9 * Math.pow(dayCurve, 0.7);
  else if (hours >= rise - 1 && hours < rise) k = 0.1 * smooth(hours - (rise - 1));
  else if (hours > set && hours <= set + 1) k = 0.1 * (1 - smooth(hours - set));
  else k = 0;
  const el = Math.max(maxEl * dayCurve, 0.035);
  const az = Math.PI * clamp(d, 0, 1) - 0.35;
  const toSun = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
  const warm = 1 - smooth(dayCurve / 0.35);
  const color: RGB = [1, 0.96 + (0.5 - 0.96) * warm, 0.9 + (0.25 - 0.9) * warm];
  return { toSun, day: k, color };
}

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

export class Sky {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private def: SkyDef | null = null;
  private res = new THREE.Vector2();
  private rot = new THREE.Matrix3();

  constructor() {
    const v3 = (): { value: THREE.Vector3 } => ({ value: new THREE.Vector3() });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: skyVert, fragmentShader: skyFrag,
      depthWrite: false, depthTest: true, side: THREE.DoubleSide,
      uniforms: {
        uInvProj: { value: new THREE.Matrix4() }, uCamRot: { value: this.rot }, uRes: { value: this.res },
        uCell: { value: 2 }, uTime: { value: 0 }, uWindSpeed: { value: 8 }, uExposure: { value: 1 },
        uSunDir: v3(), uSunTint: v3(), uDay: { value: 1 },
        uCover: { value: 0.78 }, uMood: { value: 0.78 }, uScale: { value: 1 }, uContrast: { value: 1 },
        uBlue: { value: 1 }, uMoodStr: { value: 1 }, uBright: { value: 1 }, uHaze: { value: 0 },
        uClearTint: v3(), uOverTint: v3(), uCloudLight: v3(), uCloudShadow: v3(),
      },
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -1000; this.mesh.visible = false;
  }

  get current(): SkyDef | null { return this.def; }

  /** null = no sky (sealed rooms, plain level.bin loads): the scene keeps its default background. */
  setDef(def: SkyDef | null, scene: THREE.Scene): void {
    this.def = def;
    if (!def) { this.mesh.visible = false; scene.background = null; }
  }

  update(camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    const d = this.def;
    if (!d) return;
    if (!d.sunOn) {   // sun off in 3dcraft: no sky shader, plain background colour
      this.mesh.visible = false;
      scene.background = new THREE.Color().setRGB(d.bg[0], d.bg[1], d.bg[2], THREE.SRGBColorSpace);
      return;
    }
    scene.background = null; this.mesh.visible = true;
    camera.updateMatrixWorld();
    const u = this.mat.uniforms;
    renderer.getDrawingBufferSize(this.res);
    u.uCell.value = Math.max(1, Math.round(2 * renderer.getPixelRatio()));   // 2 CSS px chunks
    u.uTime.value = performance.now() / 1000;   // own clock: clouds drift in every mode
    u.uWindSpeed.value = d.cloudWind * look.settings.cloudSpeed;
    u.uExposure.value = d.exposure;
    (u.uInvProj.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
    this.rot.setFromMatrix4(camera.matrixWorld);
    const s = sunAt(d.sunTime);
    (u.uSunDir.value as THREE.Vector3).copy(s.toSun);
    (u.uSunTint.value as THREE.Vector3).set(srgbToLinear(s.color[0]), srgbToLinear(s.color[1]), srgbToLinear(s.color[2]));  // source_color → linear
    u.uDay.value = s.day;
    u.uCover.value = d.cloudCover; u.uMood.value = d.skyMood; u.uScale.value = d.cloudScale; u.uContrast.value = d.cloudContrast;
    u.uBlue.value = d.clearBlue; u.uMoodStr.value = d.moodStrength; u.uBright.value = d.cloudBrightness; u.uHaze.value = d.haze;
    (u.uClearTint.value as THREE.Vector3).set(...d.clearTint);
    (u.uOverTint.value as THREE.Vector3).set(...d.overcastTint);
    (u.uCloudLight.value as THREE.Vector3).set(...d.cloudLight);
    (u.uCloudShadow.value as THREE.Vector3).set(...d.cloudShadow);
  }
}
