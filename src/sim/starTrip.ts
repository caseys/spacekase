/**
 * starTrip.ts: from one star's system to another's. The stars stand still, so any time does as well as another, but for
 * where the planet left is on its way round: what counts is how fast to go. Between the stars nothing pulls enough to
 * matter, so a trip is one speed and a straight line, and leaving a star is like leaving a planet, one step further out.
 */
import {
  AU_M,
  BODIES,
  SUN,
  bodyPos,
  bodyVel,
  leadsOn,
  systemOf,
  type Body,
} from "./bodies";
import { elements, propagate } from "./kepler";
import { toNode, type Plan } from "./plan";
import { predict } from "./predict";
import { escape, places } from "./transfer";
import type { TransferInput, Window, Windows } from "./transfer";
import { add, cross, dot, len, norm, scale, sub, type Vec3 } from "./vec";

const LEAD = 60; // s, soonest a burn may be
/** m/s between the stars: the slowest and fastest trips in the chart, and those offered. */
const SLOW = 8_000;
const FAST = 70_000;
const OFFERED: readonly [string, number][] = [
  ["Slow", 12_000],
  ["Middle", 25_000],
  ["Fast", 50_000],
];
const NORTH: Vec3 = [0, 1, 0];
/** How far from a star a trip ends: where things go round it as fast as home round Helios, so that stopping there costs no more; for a bright one, out where it is as bright as home. */
export const arrivalAt = (star: Body) =>
  Math.min(
    0.3 * star.soi,
    Math.max(
      4 * star.radius,
      (AU_M * star.mu) / SUN.mu,
      star.hole ? 0 : AU_M * Math.sqrt(star.light?.power ?? 1),
    ),
  );
const lowOver = (b: Body) =>
  b.star
    ? b.radius * 1.3
    : b.radius + (b.atmosphere?.top ?? b.terrain.maxHeight);
/** To stop in a round orbit at r from the middle of a star or planet, come into its reach (or from far off) at this speed. */
export const stopFrom = (speed: number, b: Body, r: number) =>
  Math.sqrt(speed ** 2 + 2 * b.mu * (1 / r - 1 / b.soi)) - Math.sqrt(b.mu / r);

/** What to leave the reach of b with at t, about b, to go w once free of its star, and of all that goes round. Null: into something. */
function leave(b: Body, w: Vec3, t: number): Vec3 | null {
  if (b.parent === null) return w;
  const up = BODIES[b.parent];
  const v = from(up, sub(bodyPos(b, t), bodyPos(up, t)), w, t);
  return v && sub(v, sub(bodyVel(b, t), bodyVel(up, t)));
}
/** The same for something at r about b: its velocity there. */
function from(b: Body, r: Vec3, w: Vec3, t: number): Vec3 | null {
  const out = leave(b, w, t);
  return out && escape(r, out, b.mu, lowOver(b));
}
const wayTo = (from: Body, to: Body, t: number) =>
  sub(bodyPos(systemOf(to), t), bodyPos(from, t));

export function starWindows(m: TransferInput): Windows {
  const P = BODIES[m.from];
  const T = systemOf(BODIES[m.to]);
  const spots = places(m, P, 36);
  const low = lowOver(P);
  const far = len(wayTo(P, T, m.t));
  const rp = arrivalAt(T);
  const [nd, nf] = [132, 44];
  const t0 = m.t + LEAD;
  const t1 =
    t0 +
    (P.orbit?.period ??
      (m.r && m.v ? elements(m.r, m.v, P.mu).period : 86_400));
  const [f0, f1] = [far / FAST, far / SLOW];
  const cost = (td: number, tof: number): Window | null => {
    const w = scale(wayTo(P, T, td), 1 / tof);
    const free = leave(P, w, td);
    if (!free) return null;
    let out = Infinity;
    for (const s of spots) {
      const v = escape(s.r, free, P.mu, low);
      if (v) out = Math.min(out, len(sub(v, s.v)));
    }
    return isFinite(out) ? { td, tof, out, in: stopFrom(len(w), T, rp) } : null;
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
  const day = (i: number) => t0 + ((t1 - t0) * i) / (nd - 1);
  for (let i = 0; i < nd; i++)
    for (let j = 0; j < nf; j++) {
      const w = cost(day(i), f0 + ((f1 - f0) * j) / (nf - 1));
      if (!w) continue;
      W.out[j * nd + i] = w.out;
      W.in[j * nd + i] = w.in;
    }
  for (const [name, speed] of OFFERED) {
    let best: Window | null = null;
    const look = (td: number) => {
      const w = td >= t0 && td <= t1 ? cost(td, far / speed) : null;
      if (w && w.out < (best?.out ?? Infinity)) best = { ...w, name };
    };
    for (let i = 0; i < nd; i++) look(day(i));
    for (let k = 0, d = (t1 - t0) / nd; k < 20 && best; k++, d *= 0.7) {
      const { td } = best as Window;
      look(td - d);
      look(td + d);
    }
    if (best) W.best.push(best);
  }
  return W;
}

/** The burn out of the waiting orbit for that trip: flown as the map predicts it, and put right until it passes the star where it should. */
export function planStarTrip(m: TransferInput, td: number, tof: number): Plan {
  const P = BODIES[m.from];
  const T = systemOf(BODIES[m.to]);
  if (!m.r || !m.v) return { error: "Get into orbit first" };
  const el = elements(m.r, m.v, P.mu);
  if (!(el.e < 1)) return { error: "Get into a closed orbit first" };
  const low = lowOver(P);
  const rp = arrivalAt(T);
  /** The cheapest moment to burn for that, within one orbit from tb. */
  const best = (tb: number, w: Vec3) => {
    let b = { dt: 0, dv: Infinity };
    const look = (dt: number) => {
      if (dt < 0) return;
      const s = propagate(m.r!, m.v!, tb - m.t + dt, P.mu);
      const v = escape(s.r, w, P.mu, low);
      const dv = v ? len(sub(v, s.v)) : Infinity;
      if (dv < b.dv) b = { dt, dv };
    };
    for (let i = 0; i < 180; i++) look((el.period * i) / 180);
    for (let k = 0, d = el.period / 180; k < 30; k++, d *= 0.7) {
      const { dt } = b;
      look(dt - d);
      look(dt + d);
    }
    return isFinite(b.dv) ? tb + b.dt : null;
  };
  let steps = 2; // paths to follow: one for each world left, and the star's
  for (let c = P; c.parent !== null; c = BODIES[c.parent]) steps++;
  if (systemOf(P) !== SUN && T !== SUN) steps++; // (Helios's frame is the one between)
  let found: { t: number; r: Vec3; v: Vec3; v1: Vec3; miss: number } | null =
    null;
  let stop = 0;
  // Something can be in the way: then an orbit or a few later, when it has moved on.
  for (const later of [0, 1, 2, 4, 8]) {
    let off: Vec3 = [0, 0, 0];
    const t = td + later * el.period;
    const ta = t + tof;
    const goal = bodyPos(T, ta);
    let free = leave(P, scale(wayTo(P, T, t), 1 / tof), t);
    let tb: number | null = Math.max(m.t + LEAD, t - el.period / 2);
    for (let k = 0; free && k < 30; k++) {
      if (k < 3)
        tb = best(Math.max(m.t + LEAD, k ? tb - el.period / 2 : tb), free);
      if (tb === null) break;
      const s = propagate(m.r, m.v, tb - m.t, P.mu);
      const v1 = escape(s.r, free, P.mu, low);
      if (!v1) break;
      const ps = predict(m.from, s.r, v1, tb, steps);
      // Out of the planet's reach: what it goes at there, against what it should.
      const up = P.parent === null ? null : ps[1];
      if (up && up.body !== P.parent) break;
      const at = up ? BODIES[up.body] : P;
      const r0 = up ? up.r0 : s.r;
      const t1 = up ? up.t0 : tb;
      const aim = (o: Vec3) =>
        scale(sub(add(goal, o), add(bodyPos(at, t1), r0)), 1 / (ta - t1));
      const turn = (o: Vec3) => {
        off = add(off, o);
        const need = up ? from(at, r0, aim(off), t1) : aim(off);
        if (need) free = up ? add(free!, sub(need, up.v0)) : need;
      };
      const end = ps.at(-1)!;
      const E = BODIES[end.body];
      if (E !== T) {
        if (!leadsOn(E)) break;
        // Not even into its reach: by how much it is out when it should be there.
        const there = propagate(end.r0, end.v0, ta - end.t0, E.mu);
        turn(k > 3 ? sub(sub(goal, bodyPos(E, ta)), there.r) : [0, 0, 0]);
        continue;
      }
      const pe = end.el.periapsis;
      const miss = Math.abs(pe - rp);
      const v = len(end.v0);
      const faster = v ** 2 - (2 * T.mu) / len(end.r0);
      if (pe > 0.7 * rp && (!found || miss < found.miss)) {
        found = { t: tb, r: s.r, v: s.v, v1, miss };
        stop = Math.sqrt(faster + (2 * T.mu) / pe) - Math.sqrt(T.mu / pe);
      }
      if (found && miss < 0.02 * rp) break;
      // How far beside the star it heads as it comes in, against how far it should: so that it goes round as planets do.
      const way = norm(end.v0);
      const beside = sub(end.r0, scale(way, dot(end.r0, way)));
      const want = (rp * Math.sqrt(faster + (2 * T.mu) / rp)) / v;
      turn(sub(scale(norm(cross(way, NORTH)), want), beside));
    }
    if (found && found.miss < 0.25 * rp) break;
  }
  if (!found || found.miss > 2 * rp)
    return {
      error: `No clean way to ${T.name} from this orbit then: try another date`,
    };
  return {
    node: toNode(found.t, found.r, found.v, sub(found.v1, found.v)),
    note: `To ${T.name}: then Circularize at Pe there (about ${Math.round(stop)} m/s)`,
  };
}
