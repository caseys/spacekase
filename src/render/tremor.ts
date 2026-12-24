import type * as THREE from "three/webgpu";
import { laterBlasts } from "../sim/blast";

interface Hit {
  /** How hard, 0..1. */
  k: number;
  /** s since the front got here (below 0: it is on its way). */
  t: number;
  /** Which way the view is pushed. */
  side: number;
}
/** m/s: how fast the front comes, through air and as the bare gas in a vacuum. */
const FRONT = 340;
const GAS = 3000;
const still = matchMedia("(prefers-reduced-motion: reduce)");

/**
 * What an explosion does to the view: nothing until its front arrives, then one push and a little ringing that dies away.
 * It turns the view and doesn't move it, so that near and far shake alike and the explosion stays in the picture.
 */
class Tremor {
  private hits: Hit[] = [];
  private eye = { x: 0, y: 0, z: 0 };

  /**
   * at: where, in render space. fuel: kg that go up. Without air it is the gas itself that strikes: nearly at once, hard
   * from near by, and thinned out to nothing within a few km.
   */
  blast(at: { x: number; y: number; z: number }, fuel: number, air: boolean) {
    const { x, y, z } = this.eye;
    const far = Math.hypot(at.x - x, at.y - y, at.z - z);
    const k =
      Math.min(1, 0.3 + Math.cbrt(fuel / 2e5)) *
      (air
        ? Math.min(1, 70 / Math.max(1, far))
        : Math.min(1, (150 / Math.max(1, far)) ** 1.6));
    const wait = far / (air ? FRONT : GAS);
    this.hit(k, wait);
    for (const later of laterBlasts(fuel)) this.hit(k * 0.3, later + wait);
  }
  private hit(k: number, wait: number) {
    if (k < 0.03) return;
    // Told twice of the same one: the harder counts.
    const same = this.hits.find((h) => Math.abs(h.t + wait) < 0.12);
    if (same) same.k = Math.max(same.k, k);
    else this.hits.push({ k, t: -wait, side: Math.random() < 0.5 ? -1 : 1 });
  }
  clear() {
    this.hits = [];
  }

  /** Once a frame, when the camera is where it looks from. */
  shake(camera: THREE.Camera, dt: number) {
    const { x, y, z } = camera.position;
    this.eye = { x, y, z };
    if (!this.hits.length) return;
    let pitch = 0;
    let roll = 0;
    for (const h of this.hits) {
      h.t += dt;
      if (h.t <= 0) continue;
      const push = (h.t / 0.07) * Math.exp(1 - h.t / 0.07);
      const ring = Math.min(1, h.t / 0.1) * Math.exp(-h.t / 0.65);
      pitch +=
        h.k * (0.013 * push + 0.0035 * ring * Math.sin(h.t * 2 * Math.PI * 5));
      roll +=
        h.k *
        h.side *
        (0.007 * push + 0.003 * ring * Math.sin(h.t * 2 * Math.PI * 3.7));
    }
    this.hits = this.hits.filter((h) => h.t < 4);
    if (still.matches) return;
    camera.rotateX(pitch);
    camera.rotateZ(roll);
  }
}
export const tremor = new Tremor();
