import { BODIES, WORLDS, Body, bodyPos, bodyVel, orbitAt } from "./bodies";
import { Elements, elements, propagate, upOf } from "./kepler";
import { AHEAD, stateAt as pathAt, type Patch } from "./predict";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";

/** The most times round a burn may take to catch up with another ship. */
export const LAPS = AHEAD - 2;

// Map tools on top of the patched-conic predictions: target geometry, closest approach and the
// plane-crossing (ascending/descending) nodes. Pure maths, no DOM.

/** The body a body orbits (null for the root). */
export const parentOf = (b: Body): Body | null =>
  b.parent === null ? null : BODIES[b.parent];

/**
 * Unit normal of the plane flown at r, v: r x v, however little it goes sideways. Going exactly straight up or down, or standing still, there is none:
 * then of a plane with that line in it (a line's plane is the same whatever mu is).
 */
export const normalOf = (r: Vec3, v: Vec3): Vec3 => {
  const h = cross(r, v);
  return len(h) ? norm(h) : upOf(elements(r, v, 1));
};

/** Unit normal of a body's orbit (null for the root). Constant in time. */
export function orbitNormal(b: Body): Vec3 | null {
  if (!b.orbit) return null;
  const { r, v } = orbitAt(b, 0); // around its parent, not the star
  return normalOf(r, v);
}

/** What to show about a target: its orbital speed and average altitude over its parent. */
export function targetFacts(b: Body, t: number) {
  const par = parentOf(b);
  if (!b.orbit || !par) {
    return {
      parent: null as Body | null,
      speed: null as number | null,
      altitude: null as number | null,
    };
  }
  return {
    parent: par,
    speed: len(sub(bodyVel(b, t), bodyVel(par, t))),
    altitude: b.orbit.a - par.radius,
  };
}

export interface Approach {
  t: number; // time of closest approach
  dist: number; // centre to centre, m
  relSpeed: number; // m/s
  body: number; // body whose frame the ship's patch is in
  ship: Vec3; // ship position at t, relative to that body
  /** Target position at t minus ship position at t (both inertial, root frame). */
  toTarget: Vec3;
}

/** Something to meet: where it is (root frame) at a time (null: not known that far on), how near counts as meeting, and how many times round to look. */
export interface Aim {
  at(t: number): { r: Vec3; v: Vec3 } | null;
  within: number;
  revs: number;
}
export const bodyAim = (i: number): Aim => {
  const b = BODIES[i];
  return {
    at: (t) => ({ r: bodyPos(b, t), v: bodyVel(b, t) }),
    within:
      0.5 * (b.orbit?.a ?? Math.max(...WORLDS.map((x) => x.orbit?.a ?? 0))),
    revs: AHEAD,
  };
};
export const shipAim = (path: Patch[]): Aim => ({
  at: (t) => {
    const s = pathAt(path, t);
    return (
      s && {
        r: add(bodyPos(BODIES[s.patch.body], t), s.r),
        v: add(bodyVel(BODIES[s.patch.body], t), s.v),
      }
    );
  },
  within: Infinity,
  revs: AHEAD, // catching up with it can take nearly that many
});

function stateAt(p: Patch, target: Aim, t: number) {
  const B = BODIES[p.body];
  const s = propagate(p.r0, p.v0, t - p.t0, B.mu);
  const sw = add(bodyPos(B, t), s.r);
  const sv = add(bodyVel(B, t), s.v);
  const a = target.at(t);
  if (!a) return { s, d: Infinity, rel: 0, toTarget: [0, 0, 0] as Vec3 };
  const tw = a.r;
  const tv = a.v;
  return {
    s,
    d: len(sub(sw, tw)),
    rel: len(sub(sv, tv)),
    toTarget: sub(tw, sw),
  };
}

const SAMPLES = 120; // each time round

/**
 * Closest approach to `target` along a predicted path (the patches of the current trajectory, or
 * of the planned one after a node). Closed orbits are searched for as many revolutions as the target asks.
 * Null if the path never gets within half the target's orbital radius (a low orbit and a far moon
 * are always "far": nothing to report).
 */
export function closestApproach(
  ps: Patch[],
  target: Aim,
  tNow: number,
): Approach | null {
  let best: Approach | null = null;
  for (const p of ps) {
    const closed = p.end === "none" && p.el.e < 1;
    const a = Math.max(p.t0, tNow);
    const b = closed ? a + target.revs * p.el.period : p.t1;
    if (!(b > a)) continue;
    const n = SAMPLES * target.revs;
    const dt = (b - a) / n;
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i <= n; i++) {
      const d = stateAt(p, target, a + i * dt).d;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    // Golden-section refine between the neighbours of the best sample.
    let lo = Math.max(a, a + (bi - 1) * dt);
    let hi = Math.min(b, a + (bi + 1) * dt);
    const g = 0.6180339887;
    let x1 = hi - g * (hi - lo);
    let x2 = lo + g * (hi - lo);
    let f1 = stateAt(p, target, x1).d;
    let f2 = stateAt(p, target, x2).d;
    for (let i = 0; i < 60 && hi - lo > 0.05; i++) {
      if (f1 < f2) {
        hi = x2;
        x2 = x1;
        f2 = f1;
        x1 = hi - g * (hi - lo);
        f1 = stateAt(p, target, x1).d;
      } else {
        lo = x1;
        x1 = x2;
        f1 = f2;
        x2 = lo + g * (hi - lo);
        f2 = stateAt(p, target, x2).d;
      }
    }
    const t = (lo + hi) / 2;
    const st = stateAt(p, target, t);
    if (!best || st.d < best.dist) {
      best = {
        t,
        dist: st.d,
        relSpeed: st.rel,
        body: p.body,
        ship: st.s.r,
        toTarget: st.toTarget,
      };
    }
  }
  return best && isFinite(best.dist) && best.dist <= target.within
    ? best
    : null;
}

/** How many whole times round there are on a path between now and t. */
export function lapsTo(ps: Patch[], now: number, t: number): number {
  let n = 0;
  for (const p of ps) {
    if (p.t0 > t) break;
    const to = p.end === "none" ? t : Math.min(t, p.t1);
    if (p.el.e < 1)
      n += Math.max(0, Math.floor((to - Math.max(p.t0, now)) / p.el.period));
  }
  return n;
}
/** "3 orbits, ", to say before how long it is, or nothing if it is on this one. */
export function inOrbits(ps: Patch[], now: number, t: number): string {
  const n = lapsTo(ps, now, t);
  return n ? `${n} orbit${n > 1 ? "s" : ""}, ` : "";
}

export interface PlaneNode {
  kind: "AN" | "DN";
  pos: Vec3;
} // pos: relative to the central body
export interface PlaneNodes {
  inc: number;
  nodes: PlaneNode[];
}

/**
 * Where an orbit crosses a reference plane (normal `ref`): the ascending and descending nodes, and
 * the angle between the orbit plane and that plane (rad). Null if coplanar (nodes undefined).
 * The reference is the body's equator (+Y, every body spins about +Y) or a target's orbit plane.
 */
export function planeNodes(
  el: Elements,
  r: Vec3,
  v: Vec3,
  ref: Vec3,
): PlaneNodes | null {
  const h = normalOf(r, v);
  const inc = Math.acos(Math.max(-1, Math.min(1, dot(h, ref))));
  const N = cross(ref, h);
  const nl = len(N);
  if (nl < 1e-6) return { inc, nodes: [] };
  const up = scale(N, 1 / nl); // ascending node direction: the ship climbs through the plane here
  const nodes: PlaneNode[] = [];
  for (const [kind, dir] of [
    ["AN", up],
    ["DN", scale(up, -1)],
  ] as const) {
    const nu = Math.atan2(dot(dir, el.Q), dot(dir, el.P));
    const k = 1 + el.e * Math.cos(nu);
    if (k <= 1e-6) continue; // an open orbit never reaches this side
    nodes.push({ kind, pos: scale(dir, el.p / k) });
  }
  return { inc, nodes };
}
