import { airAt, carries } from "./boom";
import { takes } from "./difficulty";
import { type Body, surfaceVelocity } from "./bodies";
import { MAX_HEIGHT } from "../terrain/height";
import type { Crew, Out } from "./eva";
import { seeded } from "./seeded";
import {
  type Quat,
  type Vec3,
  add,
  conj,
  dot,
  len,
  norm,
  qAxisAngle,
  qNorm,
  qmul,
  scale,
  sub,
} from "./vec";

/** s they lie there after a tumble, and get up. */
export const GET_UP = 2.8;
/** m/s: the hardest a blast throws somebody (some 20 m here). */
const MOST = 14;

/** m/s into something that nobody lives through; but whoever was thrown by a blast does. */
const LOST_AT = 45;
export const loses = (o: Out, speed: number) =>
  speed > takes(LOST_AT) && !o.flung;

/** Off their feet and into the air, v m/s that way: what a blast does to them, and a ship or a piece. */
function tumbles(o: Out, way: Vec3, v: number) {
  o.v = add(o.v, scale(way, v));
  o.w = [v * 0.7, v * 0.25, -v * 0.4];
  o.mode = "tumble";
  o.gv = [0, 0, 0];
  o.hull = o.match = false;
  o.flung = true;
  delete o.down;
  o.still = 0;
  o.graceT = 1;
}
/** As far on a small world as here, not six times. */
const lighter = (B: Body, r: Vec3) =>
  Math.sqrt(Math.min(1, B.mu / dot(r, r) / 9.8));

/**
 * A ship or a piece ran into them: going is its speed over the ground, the way it pushes. They are thrown ahead of it and
 * a little up (aside: which way, if it came straight down), and it never kills them.
 */
export function knocked(o: Out, B: Body, going: Vec3, aside: Vec3) {
  const up = norm(o.r);
  const flat = sub(going, scale(up, dot(going, up)));
  const way = norm(add(norm(len(flat) > 0.5 ? flat : aside), scale(up, 0.5)));
  o.r = add(o.r, scale(up, 0.05));
  o.v = surfaceVelocity(B, o.r);
  // (a little faster than what hit them, so that they are clear of it)
  tumbles(o, way, Math.min(MOST, 1.2 * len(going)) * lighter(B, o.r));
}

/** s they lie still before they have come to rest. */
export const settles = (o: Out) => (o.flung ? 0.3 : 1.2);

/** Somebody who tumbled and lies there: dt s nearer to being up. */
export function lies(o: Out, dt: number) {
  if (o.down && (o.mode !== "ground" || (o.down -= dt) <= 0)) delete o.down;
}

/**
 * What goes up at this place (world) throws whoever is near it away and a little upwards. It never kills them. least: m/s,
 * for those who were in it. stands: how far from the middle of the world somebody stands there. Returns those it threw.
 */
export function flingAll(
  who: Out[],
  at: Vec3,
  fuel: number,
  least: number,
  { body: B, t }: { body: Body; t: number },
  stands: (o: Out) => number,
): Out[] {
  const big = Math.cbrt(Math.max(0, fuel));
  const R = 12 + carries(fuel, "throws", airAt(B, at));
  return who.filter((o) => {
    if (o.body !== B.id) return false;
    const d = sub(o.r, at);
    const far = len(d);
    let v = Math.max(
      least,
      Math.min(MOST, 5 + 0.5 * big) * (1 - Math.min(1, far / R)),
    );
    if (v < 1.5) return false;
    const roll = seeded(t, v, ...o.r, fuel, 0);
    const any: Vec3 = [roll() - 0.5, roll() - 0.5, roll() - 0.5];
    let way = far > 0.3 ? scale(d, 1 / far) : norm(any);
    if (len(o.r) < B.radius + MAX_HEIGHT[B.id] + 1000) {
      const up = norm(o.r);
      // (whoever was in a ship that went into the ground starts from the top of it)
      o.r = scale(up, Math.max(len(o.r), stands(o)));
      const flat = add(way, scale(any, 0.5));
      way = norm(
        add(norm(sub(flat, scale(up, dot(flat, up)))), scale(up, 0.9)),
      );
      v *= lighter(B, o.r);
      if (o.mode !== "free" && o.mode !== "tumble")
        o.v = surfaceVelocity(B, o.r);
    } else v *= 0.5;
    tumbles(o, way, v);
    return true;
  });
}

/** The ship has gone up. Near the ground those in it are seen to be thrown clear; high up they are only found again. */
export function wentUp(
  crew: Crew,
  s: { body: Body; r: Vec3; v: Vec3 },
  at: Vec3,
  fuel: number,
) {
  const near = [...crew.out];
  if (len(s.r) < s.body.radius + MAX_HEIGHT[s.body.id] + 1000) {
    s.v = surfaceVelocity(s.body, s.r);
    crew.throwClear(1, true);
    crew.blast(
      at,
      fuel,
      crew.out.filter((o) => !near.includes(o)),
      8,
    );
  }
  crew.blast(at, fuel, near);
}

/** q turned towards `to`, by at most so many radians. */
export const turnTo = (q: Quat, to: Quat, most: number): Quat => {
  let e = qmul(to, conj(q));
  if (e[3] < 0) e = [-e[0], -e[1], -e[2], -e[3]];
  const s = Math.hypot(e[0], e[1], e[2]);
  const a = 2 * Math.atan2(s, e[3]);
  return s < 1e-9
    ? to
    : qNorm(
        qmul(qAxisAngle([e[0] / s, e[1] / s, e[2] / s], Math.min(a, most)), q),
      );
};
