import * as THREE from "three/webgpu";
import { add, qRotate, rotY, sub, type Vec3 } from "../sim/vec";
import { partQ } from "../vessel/dock";

/** From one symmetry copy to another: a turn by `a` about the vertical through (x, z), or a reflection across the plane at z. about: the turn is round the axis of a part that stands tilted (through `at`), not a vertical. */
export interface Turn {
  /** 'x': left and right, across the plane at x. */ mirror: boolean | "x";
  a: number;
  x: number;
  z: number;
  about?: { q: THREE.Quaternion; at: Vec3 };
  /** A copy on a flat-sided part: reflected in its own axes. */ box?: {
    at: Vec3;
    rot: number;
    fx: boolean;
    fz: boolean;
  };
}
/** A copy's attitude on a flat-sided part, from the lead's. */
export function reflected(t: NonNullable<Turn["box"]>, q: THREE.Quaternion) {
  const on = new THREE.Quaternion().setFromAxisAngle(UP, t.rot);
  const l = on.clone().invert().multiply(q);
  if (t.fz) l.set(-l.x, -l.y, l.z, l.w);
  if (t.fx)
    l.set(-l.x, -l.y, l.z, l.w).premultiply(
      new THREE.Quaternion().setFromAxisAngle(UP, Math.PI),
    );
  return on.multiply(l);
}
/** The turn of a copy as a quaternion. */
export const turnQ = (t: Turn) =>
  new THREE.Quaternion().setFromAxisAngle(
    t.about ? UP.clone().applyQuaternion(t.about.q) : UP,
    t.a,
  );
export const turnPos = (t: Turn, p: Vec3): Vec3 => {
  if (t.box) {
    const { at, rot, fx, fz } = t.box;
    const [x, y, z] = rotY(sub(p, at), -rot);
    return add(at, rotY([fx ? -x : x, y, fz ? -z : z], rot));
  }
  if (t.mirror)
    return t.mirror === "x"
      ? [2 * t.x - p[0], p[1], p[2]]
      : [p[0], p[1], 2 * t.z - p[2]];
  if (t.about) {
    const v = new THREE.Vector3(...sub(p, t.about.at)).applyQuaternion(
      turnQ(t),
    );
    return add(t.about.at, [v.x, v.y, v.z]);
  }
  const v = rotY([p[0] - t.x, p[1], p[2] - t.z], t.a);
  return [v[0] + t.x, v[1], v[2] + t.z];
};
export const quatOf = (p: { rot: number; pitch?: number; roll?: number }) =>
  new THREE.Quaternion().setFromEuler(
    new THREE.Euler(p.pitch ?? 0, p.rot, p.roll ?? 0, "YXZ"),
  );
export const UP = new THREE.Vector3(0, 1, 0);
/** Direction an engine pushes the craft, craft space: its own up, tilted with the part (gimbal plugs in here too). */
export const thrustDir = (p: {
  rot: number;
  pitch?: number;
  roll?: number;
}): Vec3 => {
  const v = new THREE.Vector3(0, 1, 0).applyEuler(
    new THREE.Euler(p.pitch ?? 0, p.rot, p.roll ?? 0, "YXZ"),
  );
  return [v.x, v.y, v.z];
};
/** Stands off the vertical, by hand or on an arm: what is measured from upright parts doesn't hold for it. */
export const tilted = (p: { pitch?: number; roll?: number }) =>
  !!(p.pitch || p.roll);
/** A place given in a part's own axes, in craft space. */
export const worldAt = (
  t: { pos: Vec3; rot: number; pitch?: number; roll?: number },
  v: Vec3,
): Vec3 => add(t.pos, tilted(t) ? qRotate(partQ(t), v) : rotY(v, t.rot));
