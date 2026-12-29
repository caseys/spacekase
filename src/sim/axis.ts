import { spin, type Body } from "./bodies";
import { leanIn, leanOut, poleOf } from "./pole";
import type { Elements } from "./kepler";
import {
  cross,
  dot,
  norm,
  qAxisAngle,
  qmul,
  qY,
  rotY,
  scale,
  type Quat,
  type Vec3,
} from "./vec";

export { poleOf };

/** The sine of the latitude of an inertial position relative to the world's center: how far toward its pole. */
export const sinLat = (b: Body, r: Vec3): number => {
  const p = poleOf(b),
    l = Math.hypot(r[0], r[1], r[2]) || 1;
  return (r[0] * p[0] + r[1] * p[1] + r[2] * p[2]) / l;
};
/** The angle between a plane (by its normal, e.g. h = r × v of an orbit) and the world's equator, rad, 0..π. */
export const tiltFrom = (b: Body, h: Vec3): number => {
  const p = poleOf(b),
    l = Math.hypot(h[0], h[1], h[2]) || 1;
  return Math.acos(
    Math.max(-1, Math.min(1, (h[0] * p[0] + h[1] * p[1] + h[2] * p[2]) / l)),
  );
};
/**
 * The rest of what tells an orbit from others, rad, 0..2π: where it climbs through the equator, how far on from there its low
 * point is, and how far past that the ship is. null: there is none (over the equator, or round). As stateAt (kepler.ts) takes them.
 */
export function orbitAngles(b: Body, r: Vec3, v: Vec3, el: Elements) {
  const turn = (a: number) => (a + 2 * Math.PI) % (2 * Math.PI);
  const h = norm(leanIn(b, cross(r, v)));
  const node: Vec3 | null =
    Math.hypot(h[0], h[2]) > 1e-3 ? norm([h[2], 0, -h[0]]) : null;
  const P = leanIn(b, el.P);
  const round = el.e < 1e-3;
  return {
    node: node && turn(Math.atan2(h[0], h[2])),
    argPe:
      node && !round
        ? turn(Math.atan2(dot(cross(node, P), h), dot(node, P)))
        : null,
    anomaly: round ? null : turn(Math.atan2(dot(r, el.Q), dot(r, el.P))),
  };
}
/** How far north of the equator, m: a position relative to the world's center, along its pole. */
export const northOf = (b: Body, r: Vec3): number => {
  const p = poleOf(b);
  return r[0] * p[0] + r[1] * p[1] + r[2] * p[2];
};
/** A vector fixed to the world (planet-fixed) as it is in the inertial frame once the world has turned by `a` (see spin()). */
export const fixedToWorld = (b: Body, v: Vec3, a: number): Vec3 =>
  b.tilt ? leanOut(b, rotY(v, a)) : rotY(v, a);
/** The other way: an inertial vector as it is in the planet-fixed frame once the world has turned by `a`. */
export const worldToFixed = (b: Body, v: Vec3, a: number): Vec3 =>
  b.tilt ? rotY(leanIn(b, v), -a) : rotY(v, -a);
/** The same at time t. */
export const atWorld = (b: Body, t: number, v: Vec3): Vec3 =>
  fixedToWorld(b, v, spin(b, t));
export const atBody = (b: Body, t: number, v: Vec3): Vec3 =>
  worldToFixed(b, v, spin(b, t));
/** An inertial vector turned about its axis by an angle: what the world's turn does to a vector standing still on it. */
export const turnedAbout = (b: Body, v: Vec3, by: number): Vec3 =>
  b.tilt ? leanOut(b, rotY(leanIn(b, v), by)) : rotY(v, by);
/** Its turning as a vector, rad/s, along its axis. */
export const spinVec = (b: Body): Vec3 =>
  b.tilt
    ? scale(poleOf(b), (2 * Math.PI) / b.rotationPeriod)
    : [0, (2 * Math.PI) / b.rotationPeriod, 0];
/** The lean alone as a rotation: from the frame its axis is +Y in, to the reference frame. */
export const qLean = (b: Body): Quat =>
  qmul(qY(b.tiltTurn ?? 0), qAxisAngle([1, 0, 0], b.tilt ?? 0));
/** Orientation of the planet-fixed frame in the inertial one, turned by `a`: sends fixed to inertial. */
export const qFixedTurn = (b: Body, a: number): Quat =>
  b.tilt ? qmul(qLean(b), qY(a)) : qY(a);
/** And its inverse. */
export const qBodyTurn = (b: Body, a: number): Quat => {
  const q = qFixedTurn(b, a);
  return [-q[0], -q[1], -q[2], q[3]];
};
/** The turn about its axis by an angle, as a rotation of inertial vectors. */
export const qAbout = (b: Body, by: number): Quat =>
  b.tilt ? qAxisAngle(poleOf(b), by) : qY(by);
/** What the world's turn from t0 to t1 does to an inertial vector standing still on it. */
export const turnedFor = (b: Body, v: Vec3, t0: number, t1: number): Vec3 =>
  turnedAbout(b, v, spin(b, t1) - spin(b, t0));
/** The planet-fixed frame's orientation at time t, and its inverse. */
export const qAtWorld = (b: Body, t: number): Quat => qFixedTurn(b, spin(b, t));
export const qAtBody = (b: Body, t: number): Quat => qBodyTurn(b, spin(b, t));
