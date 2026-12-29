import { orient, type CPart } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import {
  add,
  cross,
  dot,
  len,
  norm,
  qFromBasis,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";

/** m, from what is called the middle of the body (saved: it stays where it is) to the soles. */
export const HALF = 0.5;
/** Standing with `up` overhead, facing as near `ahead` as that allows. */
export function stand(up: Vec3, ahead: Vec3): Quat {
  let z = sub(ahead, scale(up, dot(ahead, up)));
  if (len(z) < 1e-6)
    z = cross(up, Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]);
  z = norm(z);
  return qFromBasis(cross(up, z), up, z);
}

/** Whoever sits in this open seat: the middle of their body and how they are turned, craft space (null: it isn't one). */
export function sitting(
  c: CPart,
  seat = 0,
): { p: Vec3; q: Quat; up: Vec3 } | null {
  const first = partDef(c.def).crew?.sit;
  if (!first) return null;
  const sit = { ...first, ...first.more?.[seat - 1] };
  const up = orient(c, sit.up);
  const z = orient(c, sit.face);
  return {
    p: add(add(c.pos, orient(c, sit.at)), scale(up, HALF - SEAT)),
    q: qFromBasis(cross(up, z), up, z),
    up,
  };
}
/** Where they jump from a cabin or a seat, which way is out, and which way along the hull (craft space). */
export function exitOf(c: CPart): { at: Vec3; out: Vec3; along: Vec3 } | null {
  const { crew, airlock, ladder } = partDef(c.def);
  const hatch = crew?.hatch ?? airlock?.hatch;
  if (!hatch) return null;
  const sit = sitting(c);
  // (no ladder says it: away from the middle of the cabin, whose axis is Y)
  const flank: Vec3 = [hatch[0], 0, hatch[2]];
  const out =
    crew?.sit?.up ??
    ladder?.out ??
    (len(flank) > 0.1 ? norm(flank) : ([0, 1, 0] as Vec3));
  const ahead: Vec3 = Math.abs(out[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  return {
    at: sit?.p ?? add(c.pos, orient(c, hatch)),
    out: orient(c, out),
    along: orient(c, norm(sub(ahead, scale(out, dot(ahead, out))))),
  };
}
/** Whoever holds on to this ladder, their feet s m up it: the same. */
export function hanging(c: CPart, s: number): { p: Vec3; q: Quat } | null {
  const l = partDef(c.def).ladder;
  if (!l) return null;
  const up = orient(c, l.up);
  const out = orient(c, l.out);
  const z = scale(out, -1);
  return {
    p: add(
      add(add(c.pos, orient(c, l.base)), scale(up, s + HALF)),
      scale(out, 0.26),
    ),
    q: qFromBasis(cross(up, z), up, z),
  };
}
export const SEAT = 0.2; // m from the soles' line to the seat of a suit, sitting
/** What a jetpack at full push gives its wearer, m/s²: lifts off Selene, not Tellus. */
export const PACK_ACC = 3.2;
