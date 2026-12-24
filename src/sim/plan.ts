import { BODIES, Body, orbitAt } from "./bodies";
import {
  elements,
  propagate,
  stumpffC,
  stumpffS,
  timeToAnomaly,
} from "./kepler";
import {
  LAPS,
  closestApproach,
  orbitNormal,
  planeNodes,
  shipAim,
} from "./mapTools";
import { predict, stateAt, type Patch } from "./predict";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";

// Maneuver presets that work against a target: a body orbiting the same one as the vessel, or another ship there.

/** A burn: time, and Δv along prograde / normal / radial-out there. */
export interface PlanNode {
  t: number;
  pg: number;
  nm: number;
  rd: number;
}
export type Plan = { node: PlanNode; note: string } | { error: string };
export interface PlanInput {
  kind: "planes" | "intercept";
  body: number;
  r: Vec3;
  v: Vec3;
  t: number;
  target: number;
  /** When the current path ends (SOI change or impact): the burn must come before it. */
  tMax: number;
}

const LEAD = 60; // s, soonest a planned burn may be

export function toNode(t: number, r: Vec3, v: Vec3, dv: Vec3): PlanNode {
  const P = norm(v);
  const N = norm(cross(r, v));
  return { t, pg: dot(dv, P), nm: dot(dv, N), rd: dot(dv, cross(P, N)) };
}

/**
 * Turn the orbit into the target's plane: at a crossing point, swing the horizontal velocity round
 * to the target's direction of travel. Speed, climb rate, Ap and Pe all stay as they were.
 */
function matchPlanes(
  m: Omit<PlanInput, "kind" | "target">,
  n: Vec3,
  note: string,
): Plan {
  const mu = BODIES[m.body].mu;
  const el = elements(m.r, m.v, mu);
  const found = planeNodes(el, m.r, m.v, n);
  const options: { t: number; r: Vec3; v: Vec3; dv: Vec3 }[] = [];
  for (const node of found?.nodes ?? []) {
    let dt = timeToAnomaly(
      m.r,
      m.v,
      mu,
      Math.atan2(dot(node.pos, el.Q), dot(node.pos, el.P)),
    );
    if (dt < LEAD && el.e < 1) dt += el.period;
    if (!(dt >= LEAD) || m.t + dt > m.tMax) continue;
    const s = propagate(m.r, m.v, dt, mu);
    const up = norm(s.r);
    const vr = dot(s.v, up);
    const vh = len(sub(s.v, scale(up, vr)));
    const v2 = add(scale(up, vr), scale(norm(cross(n, up)), vh));
    options.push({ t: m.t + dt, r: s.r, v: s.v, dv: sub(v2, s.v) });
  }
  if (!options.length)
    return { error: "This path does not cross the target plane in time" };
  // The cheaper crossing; the sooner, if they cost about the same.
  options.sort((a, b) => a.t - b.t);
  const o =
    options[1] && len(options[1].dv) < 0.99 * len(options[0].dv)
      ? options[1]
      : options[0];
  return { node: toNode(o.t, o.r, o.v, o.dv), note };
}

/** Lambert's problem in the variable z: sqrt(mu) times the time taken, and the velocities. Null: no such orbit (the two places are opposite). */
function between(r1v: Vec3, r2v: Vec3, mu: number, h: Vec3) {
  const r1 = len(r1v);
  const r2 = len(r2v);
  let th = Math.acos(Math.max(-1, Math.min(1, dot(r1v, r2v) / (r1 * r2))));
  if (dot(cross(r1v, r2v), h) < 0) th = 2 * Math.PI - th;
  const A = Math.sin(th) * Math.sqrt((r1 * r2) / (1 - Math.cos(th)));
  if (!isFinite(A) || Math.abs(A) < 1e-6 * r1) return null;
  const yOf = (z: number) =>
    r1 + r2 + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z));
  return {
    time: (z: number) => {
      const y = yOf(z);
      return (y / stumpffC(z)) ** 1.5 * stumpffS(z) + A * Math.sqrt(y);
    },
    ends: (z: number) => {
      const y = yOf(z);
      const f = 1 - y / r1;
      const g = A * Math.sqrt(y / mu);
      const gd = 1 - y / r2;
      return {
        v1: scale(sub(r2v, scale(r1v, f)), 1 / g),
        v2: scale(sub(scale(r2v, gd), r1v), 1 / g),
      };
    },
  };
}
/** The same after going round `laps` times (1 or more) on the way: a quicker and a wider orbit do it, if there is time enough for any. */
export function lambertLaps(
  r1v: Vec3,
  r2v: Vec3,
  tof: number,
  mu: number,
  h: Vec3,
  laps: number,
): { v1: Vec3; v2: Vec3 }[] {
  const b = between(r1v, r2v, mu, h);
  if (!b) return [];
  const want = Math.sqrt(mu) * tof;
  const at = (x: number) => b.time((2 * Math.PI * (laps + x)) ** 2);
  // The time taken is least somewhere in the middle and endless at both ends.
  let lo = 1e-4;
  let hi = 1 - 1e-4;
  for (let i = 0; i < 30; i++) {
    const p = lo + (hi - lo) / 3;
    const q = hi - (hi - lo) / 3;
    if (at(p) < at(q)) hi = q;
    else lo = p;
  }
  const least = (lo + hi) / 2;
  if (!(at(least) < want)) return [];
  return [1e-4, 1 - 1e-4].flatMap((end) => {
    if (!(at(end) > want)) return [];
    let over = end;
    let under = least;
    for (let i = 0; i < 48; i++) {
      const x = (over + under) / 2;
      if (at(x) > want) over = x;
      else under = x;
    }
    return [b.ends((2 * Math.PI * (laps + (over + under) / 2)) ** 2)];
  });
}

/** Lambert: the velocities of the orbit from r1 to r2 in time tof, going round the way of normal h (under one revolution). */
export function lambert(
  r1v: Vec3,
  r2v: Vec3,
  tof: number,
  mu: number,
  h: Vec3,
): { v1: Vec3; v2: Vec3 } | null {
  const b = between(r1v, r2v, mu, h);
  const want = Math.sqrt(mu) * tof;
  if (!b) return null;
  let lo = -400;
  let hi = 4 * Math.PI * Math.PI - 1e-6;
  for (let i = 0; i < 70; i++) {
    const z = (lo + hi) / 2;
    if (b.time(z) >= want) hi = z;
    else lo = z; // (no number: z is too low for any orbit)
  }
  const z = (lo + hi) / 2;
  return Math.abs(b.time(z) - want) <= 1e-3 * want ? b.ends(z) : null;
}

/**
 * One burn that carries the vessel to the target: searched over when to leave and how long to
 * take for the least Δv (the burn plus the speed left over on arrival), then nudged to pass the
 * target at a safe height, not through its middle. It does not match speed: that takes a second
 * burn on arrival.
 */
function intercept(m: PlanInput, tb: Body): Plan {
  const B = BODIES[m.body];
  const mu = B.mu;
  const o = tb.orbit!;
  const tAt = (t: number) =>
    orbitAt(tb, o.phase0 + (2 * Math.PI * t) / o.period);
  const el = elements(m.r, m.v, mu);
  const h = norm(cross(m.r, m.v));
  const rNow = len(m.r);
  const hohmann = Math.PI * Math.sqrt(((rNow + o.a) / 2) ** 3 / mu);
  const ps = el.e < 1 ? el.period : hohmann;
  const synodic = 1 / Math.max(1e-12, Math.abs(1 / ps - 1 / o.period));
  const first = m.t + LEAD;
  const last = Math.min(
    m.tMax,
    first + Math.max(ps, Math.min(synodic, 40 * ps)),
  );
  if (!(last > first)) return { error: "No time left on this path to burn" };
  const evalAt = (td: number, tof: number) => {
    const s = propagate(m.r, m.v, td - m.t, mu);
    const tg = tAt(td + tof);
    const l = lambert(s.r, tg.r, tof, mu, h);
    if (!l) return null;
    const cost =
      (len(sub(l.v1, s.v)) + len(sub(l.v2, tg.v))) *
      (1 + (0.02 * (td - first)) / (last - first));
    return { td, tof, cost, s, tg, v2: l.v2 };
  };
  let best: ReturnType<typeof evalAt> = null;
  const nd = Math.round(
    Math.max(120, Math.min(1500, ((last - first) / ps) * 90)),
  );
  const consider = (td: number, tof: number) => {
    if (td < first || td > last || !(tof > 0)) return;
    const c = evalAt(td, tof);
    if (c && (!best || c.cost < best.cost)) best = c;
  };
  for (let i = 0; i <= nd; i++) {
    for (let j = 0; j <= 40; j++)
      consider(
        first + ((last - first) * i) / nd,
        hohmann * (0.35 + (1.3 * j) / 40),
      );
  }
  let sd = (last - first) / nd;
  let sf = (hohmann * 1.3) / 40;
  for (let k = 0; k < 40 && best; k++, sd *= 0.75, sf *= 0.75) {
    const c: NonNullable<ReturnType<typeof evalAt>> = best;
    for (const a of [-1, 0, 1])
      for (const b of [-1, 0, 1]) consider(c.td + a * sd, c.tof + b * sf);
  }
  if (!best) return { error: "No transfer found" };
  const { td, tof, s, tg, v2 } = best as NonNullable<ReturnType<typeof evalAt>>;

  // Aim: the pass height wanted, as an offset from the target's centre across the line of approach.
  const rp =
    tb.radius +
    Math.max(tb.atmosphere?.top ?? 0, tb.terrain.maxHeight) +
    Math.max(8_000, 0.08 * tb.radius);
  const aimFor = (S: Vec3, vinf: number) =>
    scale(
      norm(cross(S, h)),
      rp * Math.sqrt(1 + (2 * tb.mu) / (rp * vinf * vinf)),
    );
  const rel = sub(v2, tg.v);
  let off = aimFor(norm(rel), len(rel));
  let found: {
    v1: Vec3;
    miss: number;
    pe: number;
    vinf: number;
    t: number;
  } | null = null;
  for (let k = 0; k < 30; k++) {
    const l = lambert(s.r, add(tg.r, off), tof, mu, h);
    if (!l) break;
    const p = predict(m.body, s.r, l.v1, td, 2)[1];
    if (p?.body !== tb.id) {
      off = scale(off, 0.7);
      continue;
    }
    const e = p.el.e;
    const r = len(p.r0);
    const v2 = dot(p.v0, p.v0) - (2 * tb.mu) / r;
    if (!(e > 1) || !(v2 > 0)) break;
    const vinf = Math.sqrt(v2);
    const hv = cross(p.r0, p.v0);
    const S = add(
      scale(p.el.P, 1 / e),
      scale(p.el.Q, Math.sqrt(1 - 1 / (e * e))),
    );
    const miss = Math.abs(p.el.periapsis - rp);
    if (p.el.periapsis > rp * 0.95 && (!found || miss < found.miss)) {
      found = { v1: l.v1, miss, pe: p.el.periapsis, vinf, t: p.t0 };
    }
    if (miss < 0.02 * rp) break;
    const B1 = scale(cross(S, norm(hv)), len(hv) / vinf);
    off = add(off, sub(aimFor(S, vinf), B1));
  }
  if (!found) {
    return {
      error: `No clean intercept of ${tb.name} from this orbit${planeNodes(el, m.r, m.v, orbitNormal(tb)!)!.inc > 0.02 ? ": match planes first" : ""}`,
    };
  }
  return {
    node: toNode(td, s.r, s.v, sub(found.v1, s.v)),
    note: `Intercepts ${tb.name}: then Circularize at Pe there (about ${Math.round(Math.sqrt(found.vinf ** 2 + (2 * tb.mu) / found.pe) - Math.sqrt(tb.mu / found.pe))} m/s)`,
  };
}

export function planBurn(m: PlanInput): Plan {
  const tb = BODIES[m.target];
  if (!tb.orbit || tb.parent !== m.body)
    return { error: `${tb.name} does not orbit ${BODIES[m.body].name}` };
  return m.kind === "planes"
    ? matchPlanes(m, orbitNormal(tb)!, `Matches ${tb.name}'s orbit plane`)
    : intercept(m, tb);
}

// ---- Another ship ----

export interface ShipPlanInput {
  kind: "align" | "meet" | "match";
  /** The path the burn is made on, and the soonest it can be. */
  path: Patch[];
  after: number;
  body: number;
  r: Vec3;
  v: Vec3;
  t: number;
  tMax: number;
  /** The other ship's path. */
  track: Patch[];
  /** Meet: how far short of it to come, m, behind and below it (left out: 100 m above it). */
  offset?: number;
  /** Meet: be there within so many of the ship's orbits, the cheapest way in that time (left out: fuel weighed against waiting, longer). */
  within?: number;
}
/** It comes out this far above the other ship, m, not inside it: near enough to dock from. */
const BESIDE = 100;
/** Farther off than this there is no use in stopping, m. */
export const NEARBY = 50_000;
/** What a lap of waiting is worth, as a part of the orbit's speed: less fuel or sooner there. */
const PATIENCE = 0.002;

/**
 * One burn that brings the ship beside another, the least Δv (the burn, and stopping there) set against how long it takes.
 * From another height it goes across when the two stand right for it; in the same orbit it goes round a little lower or
 * higher for a few laps until it has caught up or been caught.
 */
function meet(m: ShipPlanInput): Plan {
  const B = BODIES[m.body];
  const mu = B.mu;
  const el = elements(m.r, m.v, mu);
  const h = norm(cross(m.r, m.v));
  const floor = B.radius + B.railsFloor;
  const tAt = (t: number) => {
    const s = stateAt(m.track, t);
    return s?.patch.body === m.body ? s : null;
  };
  const first = m.t + LEAD;
  const there = tAt(first);
  if (!there) return { error: `The target does not orbit ${B.name}` };
  const el2 = elements(there.r, there.v, mu);
  const a1 = el.e < 1 ? el.a : len(m.r);
  const a2 = el2.e < 1 ? el2.a : len(there.r);
  const lap = 2 * Math.PI * Math.sqrt(a1 ** 3 / mu);
  const lap2 = 2 * Math.PI * Math.sqrt(a2 ** 3 / mu);
  const half = Math.PI * Math.sqrt(((a1 + a2) / 2) ** 3 / mu);
  const last = Math.min(
    m.tMax,
    first +
      Math.max(
        lap,
        Math.min(12 * lap, 1 / Math.max(1e-12, Math.abs(1 / lap - 1 / lap2))),
      ),
  );
  const end = m.within ? Math.min(last, first + m.within * lap) : last;
  if (!(end > first)) return { error: "No time left on this path to burn" };
  const wait = m.within ? 0 : (PATIENCE * Math.sqrt(mu / a1)) / lap;
  interface Way {
    td: number;
    tof: number;
    laps: number;
    cost: number;
    s: { r: Vec3; v: Vec3 };
    v1: Vec3;
  }
  /** The best way to leave at td and be there tof later. */
  const way = (
    td: number,
    tof: number,
    laps: number,
    under: number,
  ): Way | null => {
    if (
      td < first ||
      td + tof > (m.within ? end : Infinity) ||
      td > end ||
      !(tof > 0.02 * lap)
    )
      return null;
    const tg = tAt(td + tof);
    if (!tg) return null;
    const s = propagate(m.r, m.v, td - m.t, mu);
    const to =
      m.offset === undefined
        ? scale(tg.r, 1 + BESIDE / len(tg.r))
        : sub(
            tg.r,
            add(
              scale(norm(tg.v), 0.8 * m.offset),
              scale(norm(tg.r), 0.6 * m.offset),
            ),
          );
    let got: Way | null = null;
    const l0 = laps ? null : lambert(s.r, to, tof, mu, h);
    for (const l of laps
      ? lambertLaps(s.r, to, tof, mu, h, laps)
      : l0
        ? [l0]
        : []) {
      const cost =
        len(sub(l.v1, s.v)) + len(sub(l.v2, tg.v)) + wait * (td + tof - first);
      if (!(cost < (got?.cost ?? under))) continue;
      // Not through the air or the ground on the way, nor out of reach.
      const e = elements(s.r, l.v1, mu);
      const low = laps > 0 || (dot(s.r, l.v1) < 0 && dot(to, l.v2) > 0);
      if (
        (low && e.periapsis < floor) ||
        !(e.e < 1) ||
        e.apoapsis > 0.8 * B.soi
      )
        continue;
      got = { td, tof, laps, cost, s, v1: l.v1 };
    }
    return got;
  };
  let best = null as Way | null;
  const most = m.within ? Math.min(LAPS, Math.floor(m.within)) : LAPS;
  for (let laps = 0; laps <= (el.e < 1 ? most : 0); laps++) {
    const stop = laps ? Math.min(end, first + lap) : end;
    const n = laps ? 36 : Math.round(Math.max(60, (60 * (stop - first)) / lap));
    const k = laps ? 24 : 30;
    const t0 = laps ? laps * 0.85 * Math.min(lap, lap2) : 0.1 * half;
    const t1 = laps ? (laps + 1) * 1.15 * Math.max(lap, lap2) : 1.9 * half;
    let b = null as Way | null;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= k; j++) {
        b =
          way(
            first + ((stop - first) * i) / n,
            t0 + ((t1 - t0) * j) / k,
            laps,
            b?.cost ?? Infinity,
          ) ?? b;
      }
    }
    for (
      let i = 0, sd = (stop - first) / n, sf = (t1 - t0) / k;
      i < 50 && b;
      i++, sd *= 0.75, sf *= 0.75
    ) {
      const c: Way = b;
      for (const x of [-1, 0, 1]) {
        for (const y of [-1, 0, 1])
          b =
            way(c.td + x * sd, c.tof + y * sf, laps, b?.cost ?? Infinity) ?? b;
      }
    }
    if (b && b.cost < (best?.cost ?? Infinity)) best = b;
  }
  if (!best) return { error: "No way to the target from this orbit" };
  // The search knows nothing of moons and hills on the way.
  const p = predict(m.body, best.s.r, best.v1, best.td, 1)[0];
  if (p.end !== "none" && p.t1 < best.td + best.tof)
    return { error: "No clear way to the target from this orbit" };
  return {
    node: toNode(best.td, best.s.r, best.s.v, sub(best.v1, best.s.v)),
    note:
      best.laps > 1
        ? `Meets it after ${best.laps} times round: then Match speed`
        : "Meets it: then Match speed there",
  };
}

/** Where the path comes nearest to the other ship, the burn that stops beside it. */
function matchSpeed(m: ShipPlanInput): Plan {
  const a = closestApproach(m.path, shipAim(m.track), m.after);
  if (a && a.t < m.after + 1) a.t = m.after + 40; // drawing away already: as soon as the ship can be turned
  const s = a && stateAt(m.path, a.t);
  const tg = a && stateAt(m.track, a.t);
  if (!a || !s || s.patch.body !== tg?.patch.body || a.dist > NEARBY) {
    return {
      error: "This path does not come near the target: Intercept first",
    };
  }
  const dv = sub(tg.v, s.v);
  if (len(dv) < 0.2) return { error: "Already at the target's speed" };
  return {
    node: toNode(a.t, s.r, s.v, dv),
    note: `Stops ${a.dist < 950 ? `${Math.round(a.dist / 10) * 10} m` : `${(a.dist / 1000).toFixed(1)} km`} from it`,
  };
}

export function planToShip(m: ShipPlanInput): Plan {
  if (m.kind === "match") return matchSpeed(m);
  if (m.kind === "meet") return meet(m);
  const s = stateAt(m.track, m.t);
  if (s?.patch.body !== m.body)
    return { error: `The target does not orbit ${BODIES[m.body].name}` };
  return matchPlanes(
    m,
    norm(cross(s.r, s.v)),
    "Matches the target's orbit plane",
  );
}
