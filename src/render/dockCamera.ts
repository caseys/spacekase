import * as THREE from "three/webgpu";
import { antialias, LIGHT } from "../quality";

/**
 * A camera on the ship, for the cockpit's screens: it looks out along the docking port, or straight down. It draws the world a second
 * time, so it is small, a few times a second, and only while a screen that shows it is in view. It draws the bare world:
 * no air, clouds or glow, which are laid over the main view alone (sky.ts), and nothing too small to make out (small).
 */
/** Picture shape (width over height), and its angle from top to bottom, degrees. */
export const DOCK_VIEW = { aspect: 400 / 438, fov: 50 };
/**
 * every: s between pictures, at least; h: their height; share: the most of the time they may take (a picture that took 5 ms is
 * followed by no other for 5 ms / share); most: s it waits at the longest all the same, or what it shows stands still. In a
 * headset one can cost half a frame: twice a second at most there.
 */
const PACE = {
  full: { every: 1 / 6, h: LIGHT ? 384 : 512, share: 1 / 14, most: 0.34 },
  low: { every: 1 / 4, h: 288, share: 1 / 50, most: 0.5 },
  vr: { every: 0.5, h: 288, share: 1 / 80, most: 1 },
};

/** What is smaller than this in the picture, as a share of its height, is left out: bolts, lamps, what lies far off. */
const LEAST = 1 / 32;
const mid = new THREE.Vector3();
/** Is it too small from there to be worth sending? Not asked of many in one, nor of what gets its shape on the graphics card. */
function small(o: THREE.Object3D, k: THREE.PerspectiveCamera): boolean {
  const { isMesh, isInstancedMesh, geometry } = o as THREE.InstancedMesh;
  if (
    !isMesh ||
    isInstancedMesh ||
    !o.frustumCulled ||
    (geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry
  )
    return false;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const { center, radius } = geometry.boundingSphere!;
  if (!(radius > 0)) return false;
  const r = radius * o.matrixWorld.getMaxScaleOnAxis();
  const far =
    mid.copy(center).applyMatrix4(o.matrixWorld).distanceTo(k.position) - r;
  return far > 0 && r / far < LEAST * Math.tan((k.fov * Math.PI) / 360);
}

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
  /** What was left out of the last picture, with the layers it is in. */
  private readonly out: [THREE.Object3D, number][] = [];
  /** Pictures' own shaders that are being built: until they are there it draws as the main view does. (Of both cameras: they share them.) */
  private static building = 0;
  constructor() {
    // The same kinds of buffer as the main view, so that its shaders serve here too, but for the smoothing of edges.
    const depthTexture = new THREE.DepthTexture(1, 1);
    depthTexture.type = THREE.FloatType;
    this.target = new THREE.RenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthTexture,
    });
  }
  /** eye: where it is and which way it looks (−Z) in the scene. hold: not in this frame. still: nothing goes on out there, so once a second will do. all: small things too (for their shaders). True: it drew. */
  draw(
    dt: number,
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    sun: THREE.DirectionalLight,
    eye: () => THREE.Matrix4,
    hold = false,
    pace: keyof typeof PACE = "full",
    still = false,
    all = false,
  ): boolean {
    // (it moves again: no waiting out the slow pace)
    if (!still) this.wait = Math.min(this.wait, PACE[pace].most);
    if ((this.wait -= dt) > 0 || hold) return false;
    const began = performance.now();
    const { h, share, ...to } = PACE[pace];
    const every = still ? 1 : to.every;
    const most = Math.max(every, to.most);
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
    scene.traverseVisible((o) => {
      if (all || !small(o, this.camera)) return;
      this.out.push([o, o.layers.mask]);
      o.layers.mask = 0;
    });
    renderer.setRenderTarget(this.target);
    const { samples } = antialias();
    const render = (n: number) => {
      if (this.target.samples !== n) {
        this.target.samples = n;
        this.target.dispose();
      }
      renderer.render(scene, this.camera);
    };
    // Without smoothing its shaders are its own. Those not built yet are asked for, and this picture is drawn with the main
    // view's. (Warming builds them as it does all others; in a headset the main view's are no help.)
    if (all || !samples || pace === "vr") render(0);
    else if (DockCamera.building || this.asks(renderer, () => render(0)))
      render(samples);
    for (const [o, mask] of this.out) o.layers.mask = mask;
    this.out.length = 0;
    renderer.setRenderTarget(was);
    sun.shadow.autoUpdate = shadows;
    this.wait = Math.min(
      most,
      Math.max(every, (performance.now() - began) / 1000 / share),
    );
    return true;
  }
  /** Draw, leaving out what has no shader yet, which is asked for: true if there was any. */
  private asks(renderer: THREE.WebGPURenderer, draw: () => void) {
    const backend = renderer.backend as unknown as {
      createRenderPipeline: (
        o: { material: THREE.Material },
        promises: Promise<unknown>[] | null,
      ) => void;
    };
    const asked: Promise<unknown>[] = [];
    const build = backend.createRenderPipeline;
    backend.createRenderPipeline = (o, promises) =>
      // (Not a shadow's or a reflection's, which are drawn once and kept.)
      build(
        o,
        promises ?? (renderer.getRenderTarget() === this.target ? asked : null),
      );
    try {
      draw();
    } finally {
      backend.createRenderPipeline = build;
    }
    if (!asked.length) return false;
    DockCamera.building++;
    void Promise.allSettled(asked).then(() => DockCamera.building--);
    return true;
  }
  /** Give its memory back. */
  release() {
    if (this.target.width > 1) this.target.setSize(1, 1);
    this.wait = 0;
  }
}
