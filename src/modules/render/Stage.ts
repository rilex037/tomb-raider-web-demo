import * as THREE from 'three';

/** Renderer + scene + perspective camera, kept in step with the window. */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
  readonly renderer = new THREE.WebGLRenderer();

  constructor() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(window.devicePixelRatio);   // native resolution — no upscale blur
    document.body.appendChild(this.renderer.domElement);
    window.addEventListener('resize', () => {
      this.renderer.setPixelRatio(window.devicePixelRatio);   // e.g. dragged between monitors
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });
  }

  get canvas(): HTMLCanvasElement { return this.renderer.domElement; }
  render(): void { this.renderer.render(this.scene, this.camera); }
}
