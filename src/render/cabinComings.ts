/**
 * Somebody else gets out of the capsule or comes into it, seen from inside: up off the couch, over onto their front
 * and out through the hatch head first; or in through it and down into their couch. Those who are in a couch or out of
 * the cabin are posed as before (cockpit.ts).
 */
import * as THREE from "three/webgpu";
import type { Mood } from "./crewModel";

/** s of rolling over off the couch, of going to the hatch, and of going through it. */
const ROLL = 0.7;
const ACROSS = 1.2;
const THROUGH = 0.7;
const ALL = ROLL + ACROSS + THROUGH;

/** Head toward the hatch (−Z), face down: on their front, going out of it. */
const PRONE = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0, -1, 0),
  ),
);
/** Head toward −Z, face down, but coming in: feet first is no way to come through a hatch, so head toward +Z. */
const PRONE_IN = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, -1, 0),
  ),
);

const ease = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

interface Going {
  out: boolean;
  t: number;
  seat: THREE.Vector3;
}
export interface Passing {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  pose: { move: "crawl" | "sit"; speed: number; mood: Mood };
}

export class Comings {
  /** Who was in a couch last frame, and where. */
  private readonly inSeat = new Map<string, THREE.Vector3>();
  private readonly going = new Map<string, Going>();
  private ready = false;

  /** A new crew or a new cabin: nobody comes or goes from what was before. */
  reset() {
    this.inSeat.clear();
    this.going.clear();
    this.ready = false;
  }
  /** Once a frame has been posed: from the next one on, a change is somebody coming or going. */
  settle() {
    this.ready = true;
  }
  /**
   * One of them, this frame. seat: their couch if they are in it (null: they are not aboard the cabin). lying: how one
   * lies in a couch. hatch: the middle of the hatch, and out: the way out of it. Null: posed as usual (or not at all).
   */
  step(
    id: string,
    seat: THREE.Vector3 | null,
    dt: number,
    lying: THREE.Quaternion,
    hatch: { at: THREE.Vector3; out: THREE.Vector3 } | null,
    mood: Mood,
  ): Passing | null {
    const was = this.inSeat.get(id);
    if (seat) this.inSeat.set(id, seat.clone());
    else this.inSeat.delete(id);
    if (!hatch || !this.ready) {
      this.going.delete(id);
      return null;
    }
    let g = this.going.get(id);
    if (!g && was && !seat) g = { out: true, t: 0, seat: was };
    else if (!g && seat && !was) g = { out: false, t: 0, seat: seat.clone() };
    // (one way and back again before it was over: from where they are)
    else if (g?.out === !!seat)
      g = { out: !g.out, t: ALL - g.t, seat: seat ?? g.seat };
    if (!g) return null;
    g.t += dt;
    if (g.t >= ALL) {
      this.going.delete(id);
      return null;
    }
    this.going.set(id, g);
    // Played out going out; coming in, the same backwards.
    const t = g.out ? g.t : ALL - g.t;
    const prone = g.out ? PRONE : PRONE_IN;
    const inside = hatch.at.clone().addScaledVector(hatch.out, -0.35);
    const outside = hatch.at.clone().addScaledVector(hatch.out, 0.9);
    const up = g.seat.clone().add(new THREE.Vector3(0, 0.25, 0));
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    if (t < ROLL) {
      const k = ease(t / ROLL);
      pos.lerpVectors(g.seat, up, k);
      quat.slerpQuaternions(lying, prone, k);
    } else if (t < ROLL + ACROSS) {
      pos.lerpVectors(up, inside, ease((t - ROLL) / ACROSS));
      quat.copy(prone);
    } else {
      pos.lerpVectors(inside, outside, clamp01((t - ROLL - ACROSS) / THROUGH));
      quat.copy(prone);
    }
    return {
      pos,
      quat,
      pose: { move: t < ROLL ? "sit" : "crawl", speed: 0.6, mood },
    };
  }
}
