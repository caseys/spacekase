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
/**
 * The player's choice of how much a ship shakes, seen from outside and from its cabin: never, only as something changes, or
 * for as long as there is cause. It is for the eye alone: nothing of the flight goes by it.
 */
export type Shaking = "off" | "onset" | "on";
const KEY = "spacerace.shaking.v1";
let chosen: Shaking = (() => {
  try {
    const was = localStorage.getItem(KEY);
    return was === "off" || was === "onset" ? was : "on";
  } catch {
    return "on";
  }
})();
export const shaking = () => chosen;
export function setShaking(v: Shaking) {
  chosen = v;
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* private mode */
  }
}

/** s: how long a change shakes in full, and how fast it then fades. */
const HOLD = 0.8;
const FADE = 0.7;
/**
 * One cause of shaking that can go on and on (the engines, the air, the load on the hull). With "onset" chosen each clear rise
 * of it shakes for a moment and fades, so a load that keeps growing shakes all the while and a steady one doesn't.
 */
export class Onset {
  /** The level one is used to. */
  private used = 0;
  private hold = 0;
  private share = 0;
  private last = -Infinity;
  /** How much of level to show now. Asked every frame, also at 0: after a gap (another view) what is there already is not news. */
  of(level: number, dt: number) {
    if (chosen !== "onset") return chosen === "on" ? level : 0;
    const now = performance.now();
    // (longer than a slow computer may halt as the engines light)
    if (now - this.last > 2000) {
      this.used = level;
      this.hold = this.share = 0;
    }
    this.last = now;
    if (level > this.used * 1.15 + 0.01) {
      this.used = level;
      this.hold = HOLD;
    } else if (level < this.used)
      // (slowly, or a level that only flickers would be news each time)
      this.used += (level - this.used) * (1 - Math.exp(-dt / 2));
    if (this.hold > 0)
      this.share += (1 - this.share) * (1 - Math.exp(-dt / 0.06));
    else this.share *= Math.exp(-dt / FADE);
    this.hold -= dt;
    return this.share < 0.01 ? 0 : level * this.share;
  }
}

/** m/s: how fast the front comes, through air and as the bare gas in a vacuum. */
const FRONT = 340;
const GAS = 3000;
const still = matchMedia("(prefers-reduced-motion: reduce)");

/** How hard a blast strikes, 0..1, at far m from it. force: what it pushes with, kg of Kerolox (sim/boom.ts pushes). */
export const blastStrength = (far: number, force: number, air: boolean) =>
  Math.min(1, 0.3 + Math.cbrt(force / 2e5)) *
  Math.min(1, Math.cbrt(force / 100)) *
  (air
    ? Math.min(1, 70 / Math.max(1, far))
    : Math.min(1, (150 / Math.max(1, far)) ** 1.6));

/**
 * What an explosion does to the view: nothing until its front arrives, then one push and a little ringing that dies away.
 * It turns the view and doesn't move it, so that near and far shake alike and the explosion stays in the picture.
 */
class Tremor {
  private hits: Hit[] = [];
  private eye = { x: 0, y: 0, z: 0 };

  /**
   * at: where, in render space. force: what it pushes with, kg of Kerolox; fuel: what of that is propellant, whose tanks
   * go one after another. Without air it is the gas itself that strikes: nearly at once, hard
   * from near by, and thinned out to nothing within a few km.
   */
  blast(
    at: { x: number; y: number; z: number },
    force: number,
    air: boolean,
    fuel = force,
  ) {
    const { x, y, z } = this.eye;
    const far = Math.hypot(at.x - x, at.y - y, at.z - z);
    const k = blastStrength(far, force, air);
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
    if (still.matches || chosen === "off") return;
    camera.rotateX(pitch);
    camera.rotateZ(roll);
  }
}
export const tremor = new Tremor();
