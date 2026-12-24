import * as THREE from "three/webgpu";

/**
 * A camera on the ship, for the cockpit's screens: it looks out along the docking port, or straight down. It draws the world a second
 * time, so it is small, a few times a second, and only while a screen that shows it is in view. It draws the bare world:
 * no air, clouds or glow, which are laid over the main view alone (sky.ts).
 */
/** Picture shape (width over height), and its angle from top to bottom, degrees. */
export const DOCK_VIEW = { aspect: 400 / 438, fov: 50 };
/**
 * every: s between pictures, at least; h: their height; share: the most of the time they may take (a picture that took 5 ms is
 * followed by no other for 5 ms / share); most: s it waits at the longest all the same, or what it shows stands still. In a
 * headset one can cost half a frame: twice a second at most there.
 */
const PACE = {
  full: { every: 1 / 6, h: 512, share: 1 / 14, most: 0.34 },
  low: { every: 1 / 4, h: 288, share: 1 / 50, most: 0.5 },
  vr: { every: 0.5, h: 288, share: 1 / 80, most: 1 },
};

export class DockCamera {
  readonly target: THREE.RenderTarget;
  private readonly camera = new THREE.PerspectiveCamera(
    DOCK_VIEW.fov,
    DOCK_VIEW.aspect,
    0.05,
    5e12,
  );
  /** s until its next picture; below 0, how late that is. */
  wait = 0;
  constructor(samples: number) {
    // The same kinds of buffer as the main view, so that its shaders serve here too.
    const depthTexture = new THREE.DepthTexture(1, 1);
    depthTexture.type = THREE.FloatType;
    this.target = new THREE.RenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples,
      depthTexture,
    });
  }
  /** eye: where it is and which way it looks (−Z) in the scene. hold: not in this frame. True: it drew. */
  draw(
    dt: number,
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    sun: THREE.DirectionalLight,
    eye: () => THREE.Matrix4,
    hold = false,
    pace: keyof typeof PACE = "full",
  ): boolean {
    if ((this.wait -= dt) > 0 || hold) return false;
    const began = performance.now();
    const { every, h, share, most } = PACE[pace];
    this.wait = every;
    if (this.target.height !== h)
      this.target.setSize(Math.round(h * DOCK_VIEW.aspect), h);
    eye().decompose(
      this.camera.position,
      this.camera.quaternion,
      this.camera.scale,
    );
    this.camera.updateMatrixWorld();
    const was = renderer.getRenderTarget();
    const shadows = sun.shadow.autoUpdate;
    sun.shadow.autoUpdate = false; // the main view's will do
    renderer.setRenderTarget(this.target);
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(was);
    sun.shadow.autoUpdate = shadows;
    this.wait = Math.min(
      most,
      Math.max(every, (performance.now() - began) / 1000 / share),
    );
    return true;
  }
  /** Give its memory back. */
  release() {
    if (this.target.width > 1) this.target.setSize(1, 1);
    this.wait = 0;
  }
}
