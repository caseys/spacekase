import {
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qNorm,
  qRotate,
  qmul,
  scale,
  type Quat,
  type Vec3,
} from "./vec";

/** The turn back. */
export const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** The body-frame rate that swings the nose of a ship that lies as q to `dir` (world), no faster than most, rad/s, nor than `grip` can stop in time. */
export function swingRate(
  q: Quat,
  dir: Vec3,
  most: number,
  front: Vec3 = [0, 1, 0],
  grip?: Grip,
): Vec3 {
  const nose = qRotate(q, front);
  let axis = cross(nose, dir);
  let s = len(axis);
  const ang = Math.atan2(s, dot(nose, dir));
  if (ang < 1e-4) return [0, 0, 0];
  // Pointing exactly the wrong way: any axis across the nose will do (pitch over).
  if (s < 1e-6) {
    // (across a port that looks sideways too)
    axis = norm(
      cross(
        nose,
        qRotate(q, Math.abs(front[2]) < 0.9 ? [0, 0, 1] : [0, -1, 0]),
      ),
    );
    s = 1;
  }
  const u = qRotate(conj(q), scale(axis, 1 / s));
  const safe = grip ? stopsFrom(grip, u, ang) : Infinity;
  return scale(u, Math.min(most, ang * 2, safe));
}

/** What turns a ship, rad/s² about each of its own axes: the one way, the other way, and what the air takes off its turning, 1/s. */
export interface Grip {
  up: Vec3;
  down: Vec3;
  damp?: Vec3;
}
/** rad/s² it gets about u (unit, its own axes): as much as its weakest axis allows of those that u needs. Infinity: nothing it has turns it that way. */
export const gripAbout = (g: Grip, u: Vec3) =>
  Math.min(
    ...u.map((x, a) => {
      const most = (x > 0 ? g.up : g.down)[a];
      return Math.abs(x) > 1e-6 && most > 0 ? most / Math.abs(x) : Infinity;
    }),
  );
/** Of what brakes a turn, how much is counted on. */
const COUNTED = 0.7;
/**
 * rad/s from which a turn about u still stops within `ang` rad: w² = 2·ang·COUNTED·(what brakes it + damp·w), axis by axis.
 * An axis that nothing brakes sets no limit: slower wouldn't stop it either.
 */
function stopsFrom(g: Grip, u: Vec3, ang: number): number {
  const k = COUNTED * ang;
  return Math.min(
    ...u.map((x, a) => {
      const brakes = (x > 0 ? g.down : g.up)[a];
      if (!(Math.abs(x) > 1e-6 && brakes > 0)) return Infinity;
      const d = k * (g.damp?.[a] ?? 0);
      return d + Math.sqrt(d * d + (2 * k * brakes) / Math.abs(x));
    }),
  );
}
/** s until a nose at rest that has to turn `ang` rad about u is within 5° of it, turned as swingRate asks. 0: it is, or nothing turns it. */
export function turnTime(ang: number, u: Vec3, g: Grip, most: number): number {
  const h = 0.1;
  const starts = gripAbout(g, u);
  const stops = gripAbout({ up: g.down, down: g.up }, u);
  if (starts === Infinity) return 0;
  let left = ang;
  let w = 0;
  let t = 0;
  for (; left > Math.PI / 36 && t < 900; t += h) {
    const want = 5 * (Math.min(most, left * 2, stopsFrom(g, u, left)) - w);
    w += Math.max(-stops, Math.min(starts, want)) * h;
    left -= w * h;
  }
  return t;
}

/** The body-frame rate that turns it from q to the attitude tq. */
export function turnRateTo(q: Quat, tq: Quat, most: number): Vec3 {
  let e = qmul(tq, conj(q));
  if (e[3] < 0) e = [-e[0], -e[1], -e[2], -e[3]];
  const s = Math.hypot(e[0], e[1], e[2]);
  const ang = 2 * Math.atan2(s, e[3]);
  if (ang < 1e-4 || s < 1e-9) return [0, 0, 0];
  return qRotate(conj(q), scale([e[0], e[1], e[2]], Math.min(most, ang) / s));
}

/** The body-frame rate that brings `top` (its own axes) round to `up` (world). */
export function levelRate(q: Quat, top: Vec3, up: Vec3, most: number): Vec3 {
  const axis = cross(top, qRotate(conj(q), up));
  const s = len(axis);
  return s > 1e-6
    ? scale(axis, Math.min(most, 2 * Math.asin(Math.min(1, s))) / s)
    : [0, 0, 0];
}

/**
 * The torque of the air against a turn. I: inertia; w: rate; damp: torque for each rad/s, all about the ship's own axes.
 * Solved implicitly, per axis: on a light rocket a plain step of h seconds would overshoot and spin it up.
 */
export function damping(I: Vec3, w: Vec3, damp: Vec3, h: number): Vec3 {
  return [0, 1, 2].map((a) => {
    const L = I[a] * Math.abs(w[a]);
    const d = damp[a];
    return L > 0 && d * w[a] < 0 ? (d * L) / (L + h * Math.abs(d)) : 0; // past the stall a wing would spin itself up: left out
  }) as Vec3;
}
/** Lying as q, with its nose swung toward dir (unit, world) by at most this angle, rad. */
export function swungTo(q: Quat, nose: Vec3, dir: Vec3, most: number): Quat {
  const axis = cross(nose, dir);
  const s = len(axis);
  const angle = Math.atan2(s, dot(nose, dir));
  return s > 1e-9 && angle > 1e-4
    ? qNorm(qmul(qAxisAngle(scale(axis, 1 / s), Math.min(angle, most)), q))
    : q;
}
/** How far to lean against a sideways speed s, rad. weight: what holds it up has to make up for, and most: the most its engines push, both m/s². */
export const leanFor = (s: number, weight: number, most: number) =>
  Math.min(
    Math.acos(Math.min(1, (1.2 * weight) / most)),
    Math.atan((0.4 * s) / weight),
    0.08 + 0.2 * s,
    1.1,
  );
