import * as THREE from "three/webgpu";
import { Vec3, add, len, scale, sub } from "../sim/vec";
import type { ChaseCamera } from "./camera";

/** Where the camera stands round what it looks at (ChaseCamera). */
interface Stand {
  az: number;
  el: number;
  dist: number;
}

/** How long the view takes to slide over, s. */
const SLIDE_S = 1.4;

/**
 * What the chase view turns about jumps when a stage goes (the middle of what is left), the legs fold, or it is
 * someone or something else, seen from elsewhere too. The camera then stays where it was and slides over, easing in and out.
 */
export class Glide {
  /** The last frame: what it was to look at, going how fast (v), how far off it still was (lag), at sim time t. */
  private was: {
    of: string;
    craft: object;
    at: Vec3;
    v: Vec3 | null;
    lag: Vec3;
    t: number;
  } | null = null;
  /** How far off it was when that jumped, and for how long it has been sliding. */
  private from: {
    off: Vec3;
    s: number;
    turn: Stand | null;
    /** From come(): it is slid out whatever the sim's clock does meanwhile. */ taken?: true;
  } | null = null;
  private next: Vec3 | null = null;
  private hurried = false;
  /** Of that, what is left: 1 at first, 0 in the end. */
  private left = 0;
  private stood: Stand | null = null;

  /**
   * Another ship is taken where it is (app/switching.ts): the view stays on what it looked at, then slides over. off: that,
   * from the root of the ship taken. A key, a press or the wheel, and the rest of the slide is over in a moment.
   */
  come(off: Vec3) {
    this.next = off;
    this.hurried = false;
    for (const e of ["keydown", "pointerdown", "wheel"])
      addEventListener(e, this.hurry, {
        once: true,
        capture: true,
        passive: true,
      });
  }
  private readonly hurry = () => void (this.hurried = true);
  /** come() was said, and there has been no frame since. */
  get coming() {
    return !!this.next;
  }

  /** The next frame starts anew (nobody saw this one from here). */
  cut() {
    this.was = this.from = this.next = null;
  }

  /** Put the camera where the chase view has it, or on the way there (after step()). q: the frame it stands in. */
  apply(
    chase: ChaseCamera,
    camera: THREE.PerspectiveCamera,
    q: THREE.Quaternion,
  ) {
    const { az, el, dist } = chase;
    Object.assign(chase, this.stand(chase));
    chase.apply(
      camera,
      new THREE.Vector3(0, 1, 0).applyQuaternion(q),
      new THREE.Vector3(0, 0, -1).applyQuaternion(q),
    );
    Object.assign(chase, { az, el, dist });
    camera.position.add(new THREE.Vector3(...(this.was?.lag ?? [0, 0, 0])));
  }
  private stand(to: Stand): Stand {
    const { from, stood } = this;
    const now = { az: to.az, el: to.el, dist: to.dist };
    if (from) {
      const round = (stood ?? to).az - to.az;
      from.turn ??= {
        az: Math.atan2(Math.sin(round), Math.cos(round)),
        el: (stood ?? to).el - to.el,
        dist: Math.log((stood ?? to).dist / to.dist),
      };
      now.az += from.turn.az * this.left;
      now.el += from.turn.el * this.left;
      now.dist *= Math.exp(from.turn.dist * this.left);
    }
    return (this.stood = now);
  }

  /**
   * A frame on. at: what the view is to look at; of, craft: what that is the middle of. t: sim time; dt: real seconds
   * (0: the picture is held, and nothing slides yet). root: the ship's.
   */
  step(of: string, craft: object, at: Vec3, t: number, dt: number, root: Vec3) {
    if (this.next) {
      const off = sub(add(root, this.next), at);
      this.from = { off, s: 0, turn: null, taken: true };
      this.was = this.next = null;
    }
    const { was } = this;
    const gone = was ? t - was.t : -1;
    let v: Vec3 | null = null;
    // (Else it is another moment, or too fast a time warp to follow.)
    if (was && gone >= 0 && gone < 0.5) {
      v = was.v;
      if (was.of !== of || was.craft !== craft) {
        const off = v && sub(add(add(was.at, scale(v, gone)), was.lag), at);
        this.from = off && len(off) < 2_000 ? { off, s: 0, turn: null } : null;
      } else if (gone > 0) v = scale(sub(at, was.at), 1 / gone);
    } else if (!this.from?.taken) this.from = null;
    let lag: Vec3 = [0, 0, 0];
    if (this.from) {
      const step = this.from.taken && this.hurried ? dt * 6 : dt;
      const k = Math.min(1, (this.from.s += step) / SLIDE_S);
      this.left = 1 - k * k * k * (k * (6 * k - 15) + 10);
      lag = scale(this.from.off, this.left);
      if (k >= 1) this.from = null;
    }
    this.was = { of, craft, at, v, lag, t };
  }
}
