import * as THREE from "three/webgpu";
import { bodyPos, type Body } from "../sim/bodies";
import {
  add,
  cross,
  dot,
  norm,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { groundHeight } from "../terrain/height";
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import type { Land } from "./vrWalk";
import { atBody, atWorld } from "../sim/axis";

/** How much room a ship on its wheels takes: half its length, and how far its wings reach from its middle, m. */
export interface Beside {
  half: number;
  reach: number;
}
interface Spot extends Beside {
  ship: string;
  /** Turning with the planet: the ground under its middle, and the way its nose points along that ground. */
  at: Vec3;
  ahead: Vec3;
}
interface Now {
  t: number;
  r: Vec3;
  q: Quat;
  pad: object | null;
}

/**
 * Where a ship starts that doesn't stand on the pad: a plane on the runway, a rover beside the pad. In VR the booth is there
 * too, and stays there when the ship has left.
 */
export class VrField {
  private spot: Spot | null = null;
  /** The ship there now. watched: the player sees it off from the booth. */
  follow(
    ship: { id: string; flown: boolean } | null,
    watched: boolean,
    c: Compiled,
    B: Body,
    s: Now,
  ): Beside | null {
    if (!ship || s.pad) return (this.spot = null);
    if (ship.flown || watched) {
      if (this.spot?.ship !== ship.id) this.spot = null;
      return this.spot;
    }
    const reach = Math.max(
      ...c.parts.map(
        (p) =>
          Math.hypot(p.pos[0], p.pos[2]) + (partDef(p.def).fin?.span ?? 0.5),
      ),
    );
    // A plane lies along the ground; a rover is built upright, its front to +Z.
    const tall = dot(qRotate(s.q, [0, 1, 0]), norm(s.r)) > 0.7;
    const half = tall ? reach : (c.top[0] - c.bottom[0]) / 2;
    const nose = qRotate(s.q, tall ? [0, 0, 1] : [0, 1, 0]);
    const mid = atBody(B, s.t, tall ? s.r : add(s.r, scale(nose, half)));
    const up = norm(mid);
    const n = atBody(B, s.t, nose);
    const R = B.radius;
    this.spot = {
      ship: ship.id,
      half,
      reach,
      at: scale(up, R + Math.max(0, groundHeight(B.id, up, R))),
      ahead: norm(sub(n, scale(up, dot(n, up)))),
    };
    return this.spot;
  }
  /** What the booth says of the ship that is out. */
  get where() {
    return this.spot ? "ON ITS WHEELS" : "ON THE PAD";
  }
  /** It stands still (a plane on its wheels is never quite at rest). */
  rests(mode: string) {
    return !!this.spot || mode === "landed";
  }
  /** How far the ship at r has gone from there, m (pad: how far it is from the pad, if it started on that). */
  far(B: Body, t: number, r: Vec3, pad: number): number {
    return this.spot ? Math.hypot(...sub(r, atWorld(B, t, this.spot.at))) : pad;
  }
  /** The same place on its planet, for whoever walks about there. */
  land(B: Body): Land {
    const { at, ahead } = this.spot!;
    const up = norm(at);
    return { body: B, middle: at, axes: [ahead, up, cross(ahead, up)] };
  }
  /** The place in the scene: x the way the ship points, y up. */
  matrix(to: THREE.Matrix4, B: Body, t: number, rel: (p: Vec3) => Vec3) {
    const { at, ahead } = this.spot!;
    const x = atWorld(B, t, ahead);
    const y = atWorld(B, t, norm(at));
    return to
      .makeBasis(
        new THREE.Vector3(...x),
        new THREE.Vector3(...y),
        new THREE.Vector3(...cross(x, y)),
      )
      .setPosition(...rel(add(bodyPos(B, t), atWorld(B, t, at))));
  }
}
