import * as THREE from "three/webgpu";
import { qFixedTurn } from "../sim/axis";
import type { Body } from "../sim/bodies";

const q = new THREE.Quaternion();
/** Turns an object that sits in a world's planet-fixed frame into the render frame, once the world has turned by `a`: a plain turn about +Y unless its axis leans. */
export function setTurn(o: THREE.Object3D, b: Body, a: number) {
  // (The whole rotation, so that a lean never stays on an object that is later used for a world without one.)
  if (!b.tilt) o.rotation.set(0, a, 0);
  else o.quaternion.copy(quatOf(b, a));
}
/** The same as a rotation (for shaders and for those that need it). */
export function quatOf(b: Body, a: number, out = q): THREE.Quaternion {
  const [x, y, z, w] = qFixedTurn(b, a);
  return out.set(x, y, z, w);
}
