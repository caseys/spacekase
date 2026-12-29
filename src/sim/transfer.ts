import {
  BODIES,
  lowHeight,
  orbitAt,
  planetOf,
  systemOf,
  toOrbit,
  type Body,
} from "./bodies";
import { elements, propagate } from "./kepler";
import { orbitNormal } from "./mapTools";
import { lambert, passAim, toNode, type Plan } from "./plan";
import { predict } from "./predict";
import { planStarTrip, starWindows, stopFrom } from "./starTrip";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";

// From one planet to another: when to leave, how long to take, and the burn that does it. Planets only line up
// every so often (the synodic period: 1.2 years for Tellus and Magnus, 1.8 for Ochre), and away from those times
// the trip costs many times as much.

/** from: the planet left. r, v: the orbit the ship waits in, around it, at time t (null: a low round one, for a ship not in orbit yet). */
export interface TransferInput {
  from: number;
  to: number;
  t: number;
  r: Vec3 | null;
  v: Vec3 | null;
}
/** td: when to leave; tof: how long it takes. out, in: m/s to leave with, and to go into a round orbit as high as it is aimed to pass there. */
export interface Window {
  td: number;
  tof: number;
  out: number;
  in: number;
  /** Between stars: how fast a trip it is, in a word. */ name?: string;
}
/** out and in over leaving times (nd columns from t0 to t1) and trip times (nf rows from f0 to f1): NaN where there is no way. */
export interface Windows {
  t0: number;
  t1: number;
  f0: number;
  f1: number;
  nd: number;
  nf: number;
  out: Float32Array;
  in: Float32Array;
  best: Window[];
}

const LEAD = 60; // s, soonest a burn may be
/** A low orbit that clears air and mountains. */
export const lowOrbit = (b: Body) => b.radius + lowHeight(b);

/** What a trip costs from a low orbit on, m/s: to leave, into a low orbit there, into a loose one (out to nine tenths of its reach); tof: s on the way. */
export interface TripCost {
  leave: number;
  enter: number;
  loose: number;
  tof: number;
}
/** How fast it is at r that comes to b from far off at `past` m/s. */
const falling = (b: Body, past: number, r: number) =>
  Math.sqrt(past * past + (2 * b.mu) / r);
/**
 * From a low orbit round one world to a low orbit round another, any two of one system, by the cheapest way (half an ellipse between round orbits in one
 * plane), and nothing to spare: who wants a reserve adds it. The way up to the first is `toOrbit`, the way down at the end `landCost`. Infinity: to
 * another star, where it depends on how fast one wants to be there (starTrip.ts).
 */
export function tripCost(from: Body, to: Body): TripCost {
  if (systemOf(from) !== systemOf(to))
    return { leave: Infinity, enter: Infinity, loose: Infinity, tof: Infinity };
  /** It, what it goes round, and so on up to the star. */
  const over = (b: Body): Body[] =>
    b.parent === null ? [b] : [b, ...over(BODIES[b.parent])];
  const [ups, downs] = [over(from), over(to)];
  const round = ups.find((b) => downs.includes(b))!;
  const [i, j] = [ups.indexOf(round), downs.indexOf(round)];
  const [r1, r2] = [
    i ? ups[i - 1].orbit!.a : lowOrbit(from),
    j ? downs[j - 1].orbit!.a : lowOrbit(to),
  ];
  const a = (r1 + r2) / 2;
  /** m/s between the ellipse and the round orbit at r. */
  const off = (r: number) =>
    Math.abs(Math.sqrt(round.mu * (2 / r - 1 / a)) - Math.sqrt(round.mu / r));
  /** The speed in a low orbit round the first of `way` that has it pass the last at `past`: between them, moons met from behind. */
  const low = (way: Body[], past: number) => {
    for (let k = way.length - 1; k > 0; k--) {
      const r = way[k - 1].orbit!.a;
      past = Math.abs(falling(way[k], past, r) - Math.sqrt(way[k].mu / r));
    }
    return falling(way[0], past, lowOrbit(way[0]));
  };
  const circle = (b: Body) => Math.sqrt(b.mu / lowOrbit(b));
  const [v1, v2] = [circle(from), circle(to)];
  const at = j ? low(downs.slice(0, j), off(r2)) : v2 + off(r2);
  const near = lowOrbit(to);
  const far = near + 0.9 * to.soi;
  return {
    leave: i ? low(ups.slice(0, i), off(r1)) - v1 : off(r1),
    enter: at - v2,
    loose: Math.abs(at - Math.sqrt(2 * to.mu * (1 / near - 1 / far))),
    tof: Math.PI * Math.sqrt(a ** 3 / round.mu),
  };
}
/**
 * m/s of engine from a low orbit down to the ground, with nothing to spare: without air what the way up takes (a tenth less to a twentieth more for our
 * landers, flown down step by step). In air no more than that: how much less depends on the ship and its parachutes. Up again is `toOrbit`.
 */
export const landCost = (b: Body) => toOrbit(b);
/** m/s on the pad: over this a ship is built for the planets. */
export const FOR_PLANETS = 10_000;
const NEAR = 0.25; // of the height aimed at: a pass that near it will do
const at = (b: Body, t: number) =>
  orbitAt(b, b.orbit!.phase0 + (2 * Math.PI * t) / b.orbit!.period);

/** The velocity at r that coasts away from a body and ends up going w (its speed once free of it), or null if it would come too close first. */
export function escape(r: Vec3, w: Vec3, mu: number, low: number): Vec3 | null {
  const R = len(r);
  const u = norm(r);
  const vi = len(w);
  const S = scale(w, 1 / vi);
  const c = 1 + dot(u, S);
  if (c < 1e-4) return null;
  const D = Math.sqrt(1 + (4 * mu) / (R * vi * vi * c));
  const v = add(scale(S, (vi / 2) * (D + 1)), scale(u, (vi / 2) * (D - 1)));
  return dot(v, u) < 0 && elements(r, v, mu).periapsis < low ? null : v;
}
/** Places round the waiting orbit, evenly in time. */
export function places(
  m: TransferInput,
  P: Body,
  n: number,
): { r: Vec3; v: Vec3; dt: number }[] {
  let { r, v } = m;
  if (!r || !v) {
    // Over the equator, as launched eastward.
    const R = lowOrbit(P);
    r = [R, 0, 0];
    v = [0, 0, -Math.sqrt(P.mu / R)];
  }
  const T = elements(r, v, P.mu).period;
  return Array.from({ length: n }, (_, i) => {
    const dt = (T * i) / n;
    return { ...propagate(r, v, dt, P.mu), dt };
  });
}

/** The planet a trip from one world to another goes to: the other, or the one it belongs to. For another star's system, its star. Null: there is none to plan (from a star or to one of the same system, or it is the same planet). */
export function tripTo(from: Body, to: Body): Body | null {
  const [a, b] = [planetOf(from), planetOf(to)];
  if (systemOf(a) !== systemOf(b)) return systemOf(b);
  return a.star || b.star || a === b || a.parent !== b.parent ? null : b;
}
export function transferWindows(m: TransferInput): Windows {
  const P = BODIES[m.from];
  const T = BODIES[m.to];
  if (systemOf(P) !== systemOf(T)) return starWindows(m);
  const mu = BODIES[P.parent!].mu;
  const h = orbitNormal(P)!;
  const synodic = 1 / Math.abs(1 / P.orbit!.period - 1 / T.orbit!.period);
  const hohmann =
    Math.PI * Math.sqrt(((P.orbit!.a + T.orbit!.a) / 2) ** 3 / mu);
  // Two windows' worth, so that there is always a next one to weigh against.
  const nd = 132;
  const nf = 44;
  const t0 = m.t + LEAD;
  const t1 = t0 + 2 * synodic;
  const f0 = 0.4 * hohmann;
  const f1 = 1.7 * hohmann;
  const spots = places(m, P, 36);
  const low = P.radius + (P.atmosphere?.top ?? P.terrain.maxHeight);
  const rp = passAim(T); // (where planTransfer aims)
  const cost = (td: number, tof: number): Window | null => {
    const a = at(P, td);
    const b = at(T, td + tof);
    const l = lambert(a.r, b.r, tof, mu, h);
    if (!l) return null;
    const w = sub(l.v1, a.v);
    let out = Infinity;
    for (const s of spots) {
      const v = escape(s.r, w, P.mu, low);
      if (v) out = Math.min(out, len(sub(v, s.v)));
    }
    const vi = len(sub(l.v2, b.v));
    return isFinite(out)
      ? {
          td,
          tof,
          out,
          in: stopFrom(vi, T, rp),
        }
      : null;
  };
  const W: Windows = {
    t0,
    t1,
    f0,
    f1,
    nd,
    nf,
    out: new Float32Array(nd * nf).fill(NaN),
    in: new Float32Array(nd * nf).fill(NaN),
    best: [],
  };
  const sum = (w: Window | null) => (w ? w.out + w.in : Infinity);
  const col: (Window | null)[] = [];
  for (let i = 0; i < nd; i++) {
    col[i] = null;
    for (let j = 0; j < nf; j++) {
      const w = cost(
        t0 + ((t1 - t0) * i) / (nd - 1),
        f0 + ((f1 - f0) * j) / (nf - 1),
      );
      if (!w) continue;
      W.out[j * nd + i] = w.out;
      W.in[j * nd + i] = w.in;
      if (sum(w) < sum(col[i])) col[i] = w;
    }
  }
  // The windows: dips in the cheapest trip by day, the best within a third of a synodic period either way.
  const near = Math.round(nd / 6);
  for (let i = 0; i < nd - 1; i++) {
    // (the last day is only the way down to a window further on)
    const c = col[i];
    if (
      !c ||
      col.some(
        (x, k) =>
          Math.abs(k - i) <= near &&
          (sum(x) < sum(c) || (sum(x) === sum(c) && k < i)),
      )
    ) {
      continue;
    }
    let b = c;
    let sd = (t1 - t0) / nd;
    let sf = (f1 - f0) / nf;
    for (let k = 0; k < 24; k++, sd *= 0.7, sf *= 0.7) {
      for (const x of [-1, 0, 1]) {
        for (const y of [-1, 0, 1]) {
          const td = b.td + x * sd;
          const tof = b.tof + y * sf;
          const w = td >= t0 && td <= t1 && tof > 0 ? cost(td, tof) : null;
          if (sum(w) < sum(b)) b = w!;
        }
      }
    }
    W.best.push(b);
  }
  return W;
}

/**
 * The burn out of the waiting orbit for that trip. The first guess treats leaving the planet as instant; then the
 * path is really flown (as the map predicts it), and what it misses by is put right, until it passes the other
 * planet at a safe height.
 */
export function planTransfer(m: TransferInput, td: number, tof: number): Plan {
  const P = BODIES[m.from];
  const T = BODIES[m.to];
  if (systemOf(P) !== systemOf(T)) return planStarTrip(m, td, tof);
  const star = BODIES[P.parent!];
  const mu = star.mu;
  const h = orbitNormal(P)!;
  if (!m.r || !m.v) return { error: "Get into orbit first" };
  const el = elements(m.r, m.v, P.mu);
  const low = P.radius + (P.atmosphere?.top ?? P.terrain.maxHeight);
  const rp = passAim(T);
  // (no pass is taken that goes under where it can coast)
  const clear = T.radius + T.railsFloor;
  const ta = td + tof;
  if (!(el.e < 1)) return { error: "Get into a closed orbit first" };
  const l0 = lambert(at(P, td).r, at(T, ta).r, tof, mu, h);
  if (!l0) return { error: "No way there with those times" };
  const first = sub(l0.v1, at(P, td).v);
  const goal = at(T, ta);
  /** The cheapest moment to burn for that, within one orbit from tb. */
  const best = (tb: number, w: Vec3) => {
    let b: { dt: number; dv: number } | null = null;
    const look = (dt: number) => {
      if (dt < 0) return;
      const s = propagate(m.r!, m.v!, tb - m.t + dt, P.mu);
      const v = escape(s.r, w, P.mu, low);
      const dv = v ? len(sub(v, s.v)) : Infinity;
      if (dv < (b?.dv ?? Infinity)) b = { dt, dv };
    };
    for (let i = 0; i < 180; i++) look((el.period * i) / 180);
    for (let k = 0, d = el.period / 180; k < 30 && b; k++, d *= 0.7) {
      const c: number = (b as { dt: number }).dt;
      look(c - d);
      look(c + d);
    }
    const got = b as { dt: number; dv: number } | null;
    return got && { t: tb + got.dt, dv: got.dv };
  };
  interface Found {
    t: number;
    r: Vec3;
    v: Vec3;
    v1: Vec3;
    miss: number;
    /** m/s it comes into the planet's reach with. */ speed: number;
    pe: number;
    /** m/s to leave, and to stop at the height aimed at; and whether leaving costs far more than the first guess. */
    dv: number;
    dear: boolean;
  }
  /** Dear only if there is nothing else, then near enough to where it should pass, then cheaper by a real amount, then the nearest. */
  const better = (a: Found, b: Found) => {
    if (a.dear !== b.dear) return b.dear;
    const near = a.miss < NEAR * rp;
    if (near !== b.miss < NEAR * rp) return near;
    if (near && Math.abs(a.dv - b.dv) > 30) return a.dv < b.dv;
    return a.miss < b.miss;
  };
  let guess = Infinity;
  let found: Found | null = null;
  // A moon can be in the way: then an orbit or a few later, when it has moved on.
  for (const later of [0, 1, 2, 4, 8]) {
    let w = first;
    let off: Vec3 = [0, 0, 0];
    const go = best(
      Math.max(m.t + LEAD, td - el.period / 2) + later * el.period,
      w,
    );
    if (!go) continue;
    let tb = go.t;
    guess = Math.min(guess, go.dv);
    for (let k = 0; k < 24; k++) {
      if (k === 2) tb = best(tb - el.period / 2, w)?.t ?? tb;
      const s = propagate(m.r, m.v, tb - m.t, P.mu);
      const v1 = escape(s.r, w, P.mu, low);
      if (!v1) break;
      const ps = predict(m.from, s.r, v1, tb, 3);
      const sun = ps[1];
      const end = ps[2];
      if (sun?.body !== star.id) break;
      if (end?.body === T.id) {
        const e = end.el.e;
        const v2 = dot(end.v0, end.v0) - (2 * T.mu) / len(end.r0);
        if (e > 1 && v2 > 0) {
          const vinf = Math.sqrt(v2);
          const hv = cross(end.r0, end.v0);
          const pe = end.el.periapsis;
          const miss = Math.abs(pe - rp);
          const out = len(sub(v1, s.v));
          const speed = len(end.v0);
          const x: Found = {
            t: tb,
            r: s.r,
            v: s.v,
            v1,
            miss,
            speed,
            pe,
            dv: out + stopFrom(speed, T, rp),
            dear: out > 1.3 * guess,
          };
          if (pe > clear && miss < 2 * rp && (!found || better(x, found)))
            found = x;
          if (miss < 0.02 * rp) break;
          // Where it passes, against where it should: across the line of approach, on the side that goes round the planet's own way.
          const S = add(
            scale(end.el.P, 1 / e),
            scale(end.el.Q, Math.sqrt(1 - 1 / (e * e))),
          );
          const want = scale(
            norm(cross(S, h)),
            rp * Math.sqrt(1 + (2 * T.mu) / (rp * v2)),
          );
          off = add(off, sub(want, scale(cross(S, norm(hv)), len(hv) / vinf)));
        }
      }
      const l = lambert(sun.r0, add(goal.r, off), ta - sun.t0, mu, h);
      if (!l) break;
      w = add(w, sub(l.v1, sun.v0));
    }
    if (found && !found.dear && found.miss < NEAR * rp) break;
  }
  if (!found) {
    return {
      error: `No clean way to ${T.name} from this orbit then: try another date`,
    };
  }
  return {
    node: toNode(found.t, found.r, found.v, sub(found.v1, found.v)),
    note: `To ${T.name}: then Circularize at Pe there (about ${Math.round(stopFrom(found.speed, T, found.pe))} m/s)`,
  };
}
