/**
 * Weight inside a ship: under thrust, or standing on a world, those aboard have a floor. They walk, crouch, jump and
 * climb a hatch's tunnel instead of drifting. The same drag to look and the same walls (float.ts); here is only the
 * body's own part: where "up" is, how fast it goes and how tall it stands. Weightless it is never used.
 */
import * as THREE from "three/webgpu";

/** Below this (m/s²: a tenth of a g, the Moon has 1.6) it is drifting as before. */
export const WEIGHT = 1;
const WALK = 1.5;
const CROUCHING = 0.6;
const CLIMB = 1.2;
/** From where the walls hold the feet (0.19 m over the floor: float.ts) to the eyes, standing and crouched, m: 1.14 and 0.75 m over the floor. */
const STAND = 0.95;
const CROUCH = 0.56;

export interface Walker {
  vel: THREE.Vector3;
  /** Height of the eyes over the feet. */
  eye: number;
  /** Standing on something. */
  grounded: boolean;
}
export const walker = (): Walker => ({
  vel: new THREE.Vector3(),
  eye: STAND,
  grounded: false,
});

/** The view turned upright about `up` (ship's axes), gently. */
export function level(turn: THREE.Quaternion, up: THREE.Vector3, dt: number) {
  const now = new THREE.Vector3(0, 1, 0).applyQuaternion(turn);
  const fix = new THREE.Quaternion().setFromUnitVectors(now, up);
  turn.premultiply(new THREE.Quaternion().slerp(fix, 1 - Math.exp(-dt * 4)));
}

/** Where they want to go, m/s along the floor: ahead and aside, each −1..1, by where they look. */
export function wish(
  turn: THREE.Quaternion,
  up: THREE.Vector3,
  ahead: number,
  aside: number,
  crouched: boolean,
) {
  const flat = (v: THREE.Vector3) =>
    v.addScaledVector(up, -v.dot(up)).normalize();
  const look = flat(new THREE.Vector3(0, 0, -1).applyQuaternion(turn));
  const right = new THREE.Vector3().crossVectors(look, up);
  return look
    .multiplyScalar(ahead)
    .addScaledVector(right, aside)
    .clampLength(0, 1)
    .multiplyScalar(crouched ? CROUCHING : WALK);
}

/** A wall takes what of their speed goes into it. off: which way it pushes. */
export function against(vel: THREE.Vector3, off: THREE.Vector3) {
  vel.addScaledVector(off, Math.max(0, -vel.dot(off)));
}

/** One step of their speed: on the floor they follow where they want to go, in the air they fall. */
export function pace(
  w: Walker,
  up: THREE.Vector3,
  g: number,
  want: THREE.Vector3,
  how: { jump: boolean; climb: boolean; crouch: boolean },
  dt: number,
) {
  const rise = w.vel.dot(up);
  const flat = w.vel.clone().addScaledVector(up, -rise);
  let lift = rise;
  if (how.climb) {
    // Up a tunnel, hand over hand.
    flat.set(0, 0, 0);
    lift = CLIMB;
  } else if (w.grounded) {
    flat.lerp(want, 1 - Math.exp(-dt * 9));
    // (half a metre, or what the world allows; else pressed on to the floor, which keeps it standing there)
    lift = how.jump ? Math.min(3, Math.sqrt(g)) : -g * dt;
  } else {
    flat.lerp(want, 1 - Math.exp(-dt * 0.8));
    lift -= g * dt;
  }
  w.vel.copy(flat).addScaledVector(up, lift);
  const to = how.crouch ? CROUCH : STAND;
  w.eye += (to - w.eye) * (1 - Math.exp(-dt * 10));
}
