/**
 * Two small things that every phase of a frame uses.
 */
import * as THREE from "three/webgpu";
import { type Snapshot } from "../sim/protocol";
import { type Vec3 } from "../sim/vec";

export function v3(a: Vec3) {
  return new THREE.Vector3(a[0], a[1], a[2]);
}

/**
 * The phases that need a snapshot are only called with one (see `frame()`). This says so to the
 * compiler, as `if (snap)` round the one closure they were cut from did; it checks nothing when run,
 * and `snap` is still read where it is used, as before.
 */
export function flying(_s: Snapshot | null): asserts _s is Snapshot {}
