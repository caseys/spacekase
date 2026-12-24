import * as THREE from "three/webgpu";
import { beltClick, beltZip } from "../audio/belt";
import { BODY } from "../render/crewModel";
import { palmOf, type Hold } from "../render/vrHold";

/** How near the buckle a hand must close: a hand anywhere about the hip will do. */
const HIP = 0.3;
/** Pulled this far from where it closed, the strap comes out. */
const PULL = 0.14;
/** How near a shoulder a hand takes the strap, and how far it must bring it down. */
const SHOULDER = 0.24;
const DOWN = 0.3;

/** The buckle, in the seat's axes from the eyes of whoever sits there: down at the hips, a little ahead. */
export const BUCKLE = new THREE.Vector3(0, -(BODY.eye - BODY.hip) * 0.9, -0.12);

/** Where the shoulders of a head at `head` are, in the world. */
export function shoulders(head: THREE.Object3D) {
  return [-1, 1].map((side) =>
    new THREE.Vector3(0.17 * side, -0.24, 0.04).applyMatrix4(head.matrixWorld),
  );
}

/** A hand closing by the hip opens the buckle; pulled away, the strap is out, and let go they are free. */
export function unbuckle(
  hip: THREE.Vector3,
  p: THREE.Vector3,
  free: () => void,
): Hold | null {
  if (p.distanceTo(hip) > HIP) return null;
  beltClick();
  const from = p.clone();
  const now = p.clone();
  let out = false;
  return {
    at: () => now.clone(),
    move: (h) => {
      now.copy(palmOf(h));
      if (out || now.distanceTo(from) < PULL) return;
      out = true;
      beltZip();
    },
    drop: () => void (out && free()),
  };
}

/** A hand closing at a shoulder takes the strap: brought down to the hip, it buckles. */
export function buckleUp(
  at: THREE.Vector3[],
  hip: THREE.Vector3,
  p: THREE.Vector3,
  fast: () => void,
): Hold | null {
  if (!at.some((s) => s.distanceTo(p) < SHOULDER)) return null;
  const from = p.clone();
  const now = p.clone();
  let done = false;
  return {
    at: () => now.clone(),
    move: (h) => {
      now.copy(palmOf(h));
      if (done || now.distanceTo(hip) > HIP || now.distanceTo(from) < DOWN)
        return;
      done = true;
      beltZip();
      beltClick();
      fast();
    },
    drop: () => {},
  };
}
