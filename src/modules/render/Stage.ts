import * as THREE from 'three';

/** Renderer + scene + perspective camera, kept in step with the window. */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
  readonly renderer = new THREE.WebGLRenderer();
  private scale = 1;
  private smooth = false;

  constructor() {
    this.applySize();
    document.body.appendChild(this.renderer.domElement);
    window.addEventListener('resize', () => {
      this.applySize();   // also covers a window dragged between monitors (new devicePixelRatio)
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });
  }

  get canvas(): HTMLCanvasElement { return this.renderer.domElement; }
  render(): void { this.renderer.render(this.scene, this.camera); }

  /** Internal resolution: 1 = native pixels, 0.5 = half-res … The canvas keeps its CSS size, so it is upscaled
   *  (hard pixels unless `smooth`). Cheap to call every frame: it only acts on a change. */
  setRenderScale(scale: number, smooth: boolean): void {
    if (scale === this.scale && smooth === this.smooth) return;
    this.scale = scale; this.smooth = smooth;
    this.applySize();
  }

  private applySize(): void {
    this.renderer.setPixelRatio(window.devicePixelRatio * this.scale);
    this.renderer.setSize(window.innerWidth, window.innerHeight);   // CSS size stays the window; the buffer is size × ratio
    this.renderer.domElement.style.imageRendering = this.smooth ? 'auto' : 'pixelated';
  }
}
