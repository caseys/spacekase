import type * as THREE from "three/webgpu";
import { vrStep } from "./vrLog";
import type { VrSpeed } from "./vrSpeed";

/**
 * Has the shaders of what the headset is about to be shown built before it is, a few at a time, so that the loading view
 * keeps moving: all at once, as drawing it does, they held the picture still for seconds.
 */
export class VrWarm {
  private now: { done: boolean } | null = null;
  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly speed: VrSpeed,
  ) {}
  /** They are being built: there is nothing to show yet. */
  get busy() {
    return this.now?.done === false;
  }
  reset() {
    this.now = null;
  }
  /**
   * stage: dress the scene as it is to be built for, and call what it is given. True: they are built (or are taking too
   * long), draw it.
   */
  ready(
    scene: THREE.Scene,
    eyes: THREE.Camera,
    stage: (build: () => void) => void,
  ) {
    if (!this.now) {
      const w: { done: boolean } = { done: false };
      this.now = w;
      const since = performance.now();
      let built: Promise<unknown> = Promise.resolve();
      stage(() => {
        built = this.renderer.compileAsync(scene, eyes);
      });
      void Promise.race([built, new Promise((ok) => setTimeout(ok, 20_000))])
        .catch((e) => console.error("shaders not built ahead", e))
        .then(() => {
          w.done = true;
          vrStep(
            "shaders built",
            `${((performance.now() - since) / 1000).toFixed(1)} s`,
          );
        });
    }
    if (!this.now.done) return false;
    this.now = null;
    this.speed.mark("loading");
    return true;
  }
}
