/**
 * Leaving the ground and coming back to it: a ship going up off its pad, or a plane off its runway, and either coming
 * down under power. Seen from a place on the ground beside it that stays put while it goes by.
 */
import * as THREE from "three/webgpu";
import type { Shot, View } from "./director";
import { renderFocus, renderT } from "../ctx";
import { atBody, atWorld } from "../../sim/axis";
import { BODIES, bodyPos } from "../../sim/bodies";
import type { Vec3 } from "../../sim/vec";

/** Where the ship is now: its middle, length, the way up there, and how far off to stand to see it all (moments.ts). */
export interface Ship {
  mid: THREE.Vector3;
  long: number;
  up: THREE.Vector3;
  far: number;
}
interface Host {
  ship(): Ship;
  /** The body it is on. */
  body: number;
  /** m above the ground under the ship. */
  height(): number;
  /** The ship's velocity, scene axes. */
  v(): THREE.Vector3;
  /** Across the way up: the sunny side to stand at. */
  sunny(up: THREE.Vector3): THREE.Vector3;
}
/** m/s along the ground over which it is flown like a plane: stood ahead of, so it goes past. */
const ROLLS = 15;

/** A point of the scene, as it turns with the body, and back. */
function pinned(body: number, p: THREE.Vector3) {
  const B = BODIES[body];
  const c = bodyPos(B, renderT);
  const fixed = atBody(B, renderT, [
    p.x + renderFocus[0] - c[0],
    p.y + renderFocus[1] - c[1],
    p.z + renderFocus[2] - c[2],
  ] as Vec3);
  return () => {
    const w = atWorld(B, renderT, fixed);
    const c = bodyPos(B, renderT);
    return new THREE.Vector3(
      c[0] + w[0] - renderFocus[0],
      c[1] + w[1] - renderFocus[1],
      c[2] + w[2] - renderFocus[2],
    );
  };
}

/** A place on the ground beside the ship, found once and held there, turning with the ground, while the ship moves. */
function standBy(host: Host, ahead: number, rise: number): Shot["view"] {
  let at: { eye: () => THREE.Vector3; foot: () => THREE.Vector3 } | null = null;
  return (): View => {
    const { mid, up, far } = host.ship();
    if (!at) {
      const along = host.v().projectOnPlane(up);
      const rolls = along.length() > ROLLS;
      const fwd = rolls ? along.normalize() : new THREE.Vector3();
      const foot = mid.clone().addScaledVector(up, -host.height());
      at = {
        foot: pinned(host.body, foot),
        eye: pinned(
          host.body,
          foot
            .clone()
            .addScaledVector(up, rise)
            .addScaledVector(host.sunny(rolls ? fwd : up), far * 1.6)
            .addScaledVector(fwd, far * ahead),
        ),
      };
    }
    // Between the ship and the ground it left (or is coming to): both in the frame.
    const look = at.foot().lerp(mid, 0.55);
    return { eye: at.eye(), look, up, fov: 55 };
  };
}

/** Off the pad or the runway, from the ground beside it: it rises (or rolls past and lifts) out of the frame. */
export const takeoff = (host: Host): Shot => ({
  kind: "takeoff",
  length: 4,
  committed: true,
  cutIn: true,
  view: standBy(host, 1.6, 1.7),
});
/** Coming down under power, from the ground near where it will touch, until it settles; then inside. */
export const landing = (host: Host): Shot => ({
  kind: "landing",
  length: 5,
  then: "inside",
  view: standBy(host, 2.2, 1.7),
});
