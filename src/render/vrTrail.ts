import * as THREE from "three/webgpu";
import { VrBody } from "./vrBody";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { thigh, shin, waist: WAIST, front, all, eye: EYE } = VrBody.SIZE;
/** The top of the back, from the eyes (right, up, back), m. */
const NECK = V(0, -0.2 * all, front);
/** Neck to waist, waist to knees, knees to ankles. */
const LONG = [EYE + NECK.y - WAIST, thigh + 0.05 * all, shin];

/** A body that trails, for the model: where it is (the ship's axes), and how its joints are bent. */
export interface Trailing {
  ship: THREE.Matrix4;
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  torso: THREE.Quaternion;
  thigh: THREE.Quaternion;
  shin: THREE.Quaternion;
}
/** A part of the body hanging along `down`, its front to `front`: the model's axes (front +Z, up +Y). */
const posed = (down: THREE.Vector3, front: THREE.Vector3) => {
  const y = down.clone().negate();
  const x = y.clone().cross(front).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)),
  );
};
/** to, but no further than `most` rad from `from`. */
function within(to: THREE.Vector3, from: THREE.Vector3, most: number) {
  const a = to.angleTo(from);
  if (a <= most) return to;
  const axis = from.clone().cross(to);
  if (axis.lengthSq() < 1e-8) axis.set(from.y, -from.x, from.z + 1e-3);
  return to.copy(from).applyAxisAngle(axis.normalize(), most);
}
/** A joint bent from the limb above it (down, its front): forward by lo..hi rad, and a little to a side. */
function bent(
  to: THREE.Vector3,
  down: THREE.Vector3,
  front: THREE.Vector3,
  [lo, hi]: readonly [number, number],
) {
  const side = front.clone().cross(down);
  let a = Math.atan2(to.dot(front), to.dot(down));
  // Bent too far the one way comes out as the other.
  const over = (2 * Math.PI - (hi - lo)) / 2;
  if (a > hi + over) a -= 2 * Math.PI;
  if (a < lo - over) a += 2 * Math.PI;
  a = Math.min(hi, Math.max(lo, a));
  const s = Math.min(0.22, Math.max(-0.22, to.dot(side)));
  const c = Math.sqrt(1 - s * s);
  return to
    .copy(down)
    .multiplyScalar(Math.cos(a) * c)
    .addScaledVector(front, Math.sin(a) * c)
    .addScaledVector(side, s);
}
/** The front of a limb that goes along `down`, hinged on the same axis as the one above it. */
const frontOf = (down: THREE.Vector3, side: THREE.Vector3) =>
  side.clone().cross(down).negate().normalize();
const HIPS = [-0.4, 1.7] as const;
const KNEES = [-2.2, 0] as const;

/**
 * The body of someone afloat comes after their head, as a rope would: back, thighs and shins each follow what is before
 * them, bend only as a person does, and keep off the walls. Where the straight way is through a wall they go where the
 * head went, which is how the legs come through a hatch. Everything is in the ship's axes.
 */
export class Trail {
  /** Waist, knees, ankles. */
  readonly joints = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  private readonly dirs = [V(0, -1, 0), V(0, -1, 0), V(0, -1, 0)];
  private readonly neck = V(0, 0, 0);
  private readonly front = V(0, 0, 1);
  /** Where the neck has been, the latest first. */
  private path: THREE.Vector3[] = [];
  private fresh = true;
  private first: THREE.Vector3 | null = null;

  /** Somewhere else: it begins anew. along: the way it lies then, if not at ease. */
  reset(along: THREE.Vector3 | null = null) {
    this.fresh = true;
    this.first = along;
  }
  /** They turn about a point, body and all. */
  turn(about: THREE.Vector3, by: THREE.Quaternion) {
    for (const p of [...this.joints, ...this.path])
      p.sub(about).applyQuaternion(by).add(about);
    for (const d of [...this.dirs, this.front]) d.applyQuaternion(by);
  }
  /**
   * One frame. eye, look: the head. rest: which way the body hangs when nothing moves it. fit: the nearest place where
   * there is room for a point of it.
   */
  update(
    dt: number,
    eye: THREE.Vector3,
    look: THREE.Quaternion,
    rest: THREE.Vector3,
    fit: (p: THREE.Vector3) => THREE.Vector3,
  ) {
    const { joints, neck, path } = this;
    neck.copy(NECK).applyQuaternion(look).add(eye);
    const ahead = V(0, 0, -1).applyQuaternion(look);
    const up = V(0, 1, 0).applyQuaternion(look);
    if (this.fresh) {
      this.fresh = false;
      path.length = 0;
      const lies = this.first ?? rest;
      this.front.copy(this.first ? up.clone().negate() : ahead);
      let at = neck;
      joints.forEach((p, i) => {
        at = p.copy(at).addScaledVector(lies, LONG[i]);
        this.dirs[i].copy(lies);
      });
    }
    if (!path.length || path[0].distanceTo(neck) > 0.04) {
      path.unshift(neck.clone());
      path.length = Math.min(path.length, 60);
    }
    // At ease they drift back under them: the back straight, hips and knees a little bent.
    const front = this.facing(dt, this.dirs[0], ahead, up);
    const ease = [
      rest,
      rest.clone().addScaledVector(front, 0.4).normalize(),
      rest.clone().addScaledVector(front, -0.3).normalize(),
    ];
    let before = neck;
    joints.forEach((p, i) => {
      p.lerp(
        before.clone().addScaledVector(ease[i], LONG[i]),
        1 - Math.exp(-dt * (i ? 0.9 : 0.7)),
      );
      before = p;
    });
    // The neck bends so far: down the front, and back till one flies like an arrow.
    const cone = up.clone().multiplyScalar(-0.97).addScaledVector(ahead, -0.26);
    const to = this.dirs.map((d) => d.clone());
    for (let n = 0; n < 2; n++) {
      let from = neck;
      let side = V(0, 0, 0);
      joints.forEach((p, i) => {
        const d = p.clone().sub(from);
        if (d.lengthSq() < 1e-6) d.copy(to[i]);
        d.normalize();
        if (!i) within(d, cone, 1.4);
        else
          bent(d, to[i - 1], frontOf(to[i - 1], side), i === 1 ? HIPS : KNEES);
        to[i].copy(d);
        if (!i) side = this.front.clone().cross(d).normalize();
        p.copy(fit(d.multiplyScalar(LONG[i]).add(from)));
        if (this.walled(from, p, fit)) p.copy(this.been(i));
        from = p;
      });
    }
    // As it is drawn: along the joints, without starts.
    const k = 1 - Math.exp(-dt * 12);
    let from = neck;
    joints.forEach((p, i) => {
      const d = p.clone().sub(from);
      if (d.lengthSq() > 1e-6) this.dirs[i].lerp(d.normalize(), k).normalize();
      from = p;
    });
  }
  /** The chest turns after the head, once that has turned far enough. */
  private facing(
    dt: number,
    down: THREE.Vector3,
    ahead: THREE.Vector3,
    up: THREE.Vector3,
  ) {
    const { front } = this;
    const want = ahead
      .clone()
      .applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(up.clone().negate(), down),
      );
    front.addScaledVector(down, -front.dot(down));
    if (front.lengthSq() < 1e-4) front.copy(want);
    front.normalize();
    const over = Math.atan2(
      front.clone().cross(want).dot(down),
      front.dot(want),
    );
    const by =
      Math.abs(over) > 1.2
        ? over - Math.sign(over) * 1.2
        : Math.abs(over) > 0.25
          ? over * Math.min(1, dt * 4)
          : 0;
    return front.applyAxisAngle(down, by);
  }
  /** Is there something between two joints? */
  private walled(
    a: THREE.Vector3,
    b: THREE.Vector3,
    fit: (p: THREE.Vector3) => THREE.Vector3,
  ) {
    return [0.33, 0.67].some((f) => {
      const p = a.clone().lerp(b, f);
      return fit(p).distanceTo(p) > 0.13;
    });
  }
  /** Where the head was when it was as far back as this joint is. */
  private been(i: number) {
    let left = LONG.slice(0, i + 1).reduce((a, b) => a + b);
    let at = this.neck;
    for (const p of this.path) {
      const d = p.distanceTo(at);
      if (d >= left) return at.clone().lerp(p, left / d);
      left -= d;
      at = p;
    }
    return at.clone();
  }
  pose(ship: THREE.Matrix4): Trailing {
    const [back, legs, shins] = this.dirs;
    const side = this.front.clone().cross(back).normalize();
    const chest = posed(back, frontOf(back, side));
    // The hips between the back and the legs.
    const low = back.clone().addScaledVector(legs, 0.7).normalize();
    const turn = posed(low, frontOf(low, side));
    const top = posed(legs, frontOf(legs, side));
    const un = (q: THREE.Quaternion) => q.clone().invert();
    return {
      ship,
      turn,
      at: back
        .clone()
        .multiplyScalar(LONG[0])
        .add(this.neck)
        .sub(V(0, WAIST, 0).applyQuaternion(turn)),
      torso: un(turn).multiply(chest),
      thigh: un(turn).multiply(top),
      shin: un(top).multiply(posed(shins, frontOf(shins, side))),
    };
  }
}
