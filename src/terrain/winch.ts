import { BODIES } from "../sim/bodies";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { isRunway } from "./base";
import { groundHeight, sampleTerrain } from "./height";
import {
  LANE,
  START_IN,
  berthOf,
  fromRunway,
  sitesOn,
  toPlot,
  type Placed,
} from "./sites";

/**
 * The gliding club's winch: a truck with a drum of cable, a kilometre and a half ahead of where a plane starts on a site's longest
 * runway. It is nobody's and costs nothing: wherever there is a runway and air, there is one.
 */
export interface Winch {
  /** the runway it belongs to (its place in site.built), and where it stands in that one's own axes */ strip: number;
  x: number;
  z: number;
  /** which way along x it pulls */ way: 1 | -1;
  /** where its cable comes off the drum, turning with the planet, m */ at: Vec3;
}
/** How much cable there is, and the least that is worth a launch, m; how far over the ground it leaves the drum. */
export const CABLE = 1500;
export const SHORTEST = 400;
export const DRUM = 1.6;

const known = new WeakMap<Placed, Winch | null>();
/** The winch of this site (null: none, for want of a runway, air or room). */
export function winchOf(s: Placed): Winch | null {
  let w = known.get(s);
  if (w === undefined) known.set(s, (w = find(s)));
  return w;
}
function find(s: Placed): Winch | null {
  const B = BODIES[s.body];
  const R = B.radius;
  const q = s.strips[0];
  const strip = q
    ? (s.built?.findIndex((b) => isRunway(b) && b.n === q.y && -b.e === q.z) ??
      -1)
    : -1;
  if (!q || strip < 0 || !B.atmosphere) return null;
  const b = s.built![strip];
  const long = q.hy > q.hz;
  const half = long ? q.hy : q.hz;
  const L = R + s.ground;
  // y: north, z: west, as in standOnWheels: a plane starts at one end and goes north or east.
  const point = (along: number, side: number): [y: number, z: number] =>
    long
      ? [q.y - half + START_IN + along, q.z + side]
      : [q.y + side, q.z + half - START_IN - along];
  const dirOf = ([y, z]: [number, number]) =>
    norm(add(scale(s.up, L), add(scale(s.north, y), scale(s.z, z))));
  const north = ([y, z]: [number, number]): [n: number, e: number] => [y, -z];
  const height = (d: Vec3) => groundHeight(s.body, d, R);
  const wet = (d: Vec3) =>
    !!B.ocean && sampleTerrain(s.body, d, R).h < 0 && height(d) <= 0;
  for (let far = CABLE; far >= SHORTEST; far -= 20) {
    const past = far + START_IN > 2 * half + 15; // beyond the end it stands in line; beside a longer runway, off its edge
    for (const off of past ? [0] : [LANE.tar + 4, -LANE.tar - 4]) {
      const at = point(far, off);
      const d = dirOf(at);
      const [x, z] = fromRunway(b, ...north(at));
      if (
        wet(d) ||
        [...s.yard, ...s.lots].some((o) => toPlot(o, at[0], at[1]) < 12) ||
        s.strips.some((o, i) => (i || past) && toPlot(o, at[0], at[1]) < 12)
      ) {
        continue;
      }
      if (
        Math.hypot(at[0], at[1]) < s.pad.half + 40 ||
        s.built!.some((o) => {
          const t = berthOf(s.built!, o);
          return t?.runway === b && Math.abs(t.x - x) < 30 && t.side * z > 0;
        })
      ) {
        continue;
      }
      const h = height(d);
      if (Math.abs(h - s.ground) > far * 0.08) continue;
      // Nothing between them stands much higher than the cable: it may lie over a low rise till it is pulled up.
      let clear = true;
      for (let a = 2 * half; a < far && clear; a += 20) {
        clear =
          height(dirOf(point(a, off))) <
          s.ground + ((h + DRUM - s.ground) * a) / far + 6;
      }
      if (clear) {
        return {
          strip,
          x,
          z,
          way: x > fromRunway(b, ...north(point(0, 0)))[0] ? 1 : -1,
          at: scale(d, R + h + DRUM),
        };
      }
    }
  }
  return null;
}
/** The drum of a winch that can pull up a plane at p with its nose that way (both turning with the planet). */
export function winchAhead(body: number, p: Vec3, nose: Vec3): Vec3 | null {
  for (const s of sitesOn(body)) {
    if (dot(s.up, norm(p)) < 0.9) continue;
    const at = winchOf(s)?.at;
    if (!at) continue;
    const to = sub(at, p);
    const far = len(to);
    if (far > SHORTEST - 50 && far < CABLE + 50 && dot(to, nose) > 0.94 * far) {
      return at;
    }
  }
  return null;
}
/** m over the winch's level, and m away from it along the ground, for something at p (turning with the planet). */
export function fromWinch(at: Vec3, p: Vec3): { up: number; flat: number } {
  const u = norm(p);
  const to = sub(p, at);
  const up = dot(to, u);
  return { up, flat: Math.sqrt(Math.max(0, dot(to, to) - up * up)) };
}
