import * as THREE from "three/webgpu";
import { qFixedTurn } from "../sim/axis";
import type { Body } from "../sim/bodies";

const q = new THREE.Quaternion();
/** The turn last worked out, and whose: all that stands on a world asks for the same one in a frame. */
const last = new THREE.Quaternion();
let whose: Body | null = null;
let angle = 0;
let tilt: number | undefined;
let tiltTurn: number | undefined;
/** Turns an object that sits in a world's planet-fixed frame into the render frame, once the world has turned by `a`: a plain turn about +Y unless its axis leans. */
export function setTurn(o: THREE.Object3D, b: Body, a: number) {
  // (The whole rotation, so that a lean never stays on an object that is later used for a world without one.)
  if (!b.tilt) o.rotation.set(0, a, 0);
  else o.quaternion.copy(quatOf(b, a));
}
/** The same as a rotation (for shaders and for those that need it). */
export function quatOf(b: Body, a: number, out = q): THREE.Quaternion {
  // (Each game sets the worlds' leans anew.)
  if (
    b !== whose ||
    a !== angle ||
    b.tilt !== tilt ||
    b.tiltTurn !== tiltTurn
  ) {
    last.fromArray(qFixedTurn(b, a));
    whose = b;
    angle = a;
    ({ tilt, tiltTurn } = b);
  }
  return out.copy(last);
}
