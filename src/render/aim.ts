import * as THREE from "three/webgpu";
import { aimAt, solve, type Where } from "../sim/aims";
import type { Quat } from "../sim/vec";
import type { PartDef } from "../vessel/catalog";
import { turnModel } from "./models";

/** Parts drawn on a ship that have pieces which point at something. */
export interface Aimed {
  o: THREE.Object3D;
  d: PartDef;
  i: number;
}
/** How fast pieces turn, to look at, rad/s. */
const SPEED = 0.5;
const toShip = new THREE.Quaternion();
const toPart = new THREE.Quaternion();
const v = new THREE.Vector3();

/**
 * Turn them. q: the ship's attitude; open: how far each part is open, 0..1 (it turns only at the end of opening, and
 * is straight again before it folds); dt: game seconds since the last time.
 */
export function aimParts(
  parts: readonly Aimed[],
  w: Where,
  q: Quat,
  open: (i: number) => number,
  dt: number,
) {
  if (!parts.length) return;
  toShip.set(...q).invert();
  for (const { o, d, i } of parts) {
    toPart.copy(o.quaternion).invert();
    const { angles } = solve(d.point!, (at) => {
      const way = aimAt(at, w);
      return (
        way &&
        v
          .set(...way)
          .applyQuaternion(toShip)
          .applyQuaternion(toPart)
          .toArray()
      );
    });
    const k = Math.max(0, Math.min(1, (open(i) - 0.85) / 0.15));
    turnModel(
      o,
      angles.map((a) => a * k),
      SPEED * dt,
      Math.PI * k,
    );
  }
}
