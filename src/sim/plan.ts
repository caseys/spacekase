import { atWorld } from "./axis";
import {
  BODIES,
  Body,
  lowHeight,
  lowSpeed,
  orbitAt,
  surfaceVelocity,
  toGive,
  toOrbit,
  turnGives,
} from "./bodies";
import { climbing, usualStages, type Moment, type Stage } from "./climb";
import {
  elements,
  propagate,
  stumpffC,
  stumpffS,
  timeToAnomaly,
  upOf,
} from "./kepler";
import {
  LAPS,
  closestApproach,
  normalOf,
  orbitNormal,
  planeNodes,
  shipAim,
} from "./mapTools";
import { eastRaw, northRaw } from "./north";
import { poleOf } from "./pole";
import { predict, stateAt, type Patch } from "./predict";
import { BIG, PACE } from "./steering";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";
import { groundHeight } from "../terrain/height";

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
/** A real burn takes its time and sinks below the path planned for one in an instant: this much is kept clear of the air for it, m. */
const CLEAR = 3_000;

/** The unit vectors a burn made at r, v is told in: prograde, normal, radial-out. Square to each other on every path, so toNode and fromNode undo each other. */
export function burnAxes(r: Vec3, v: Vec3): [Vec3, Vec3, Vec3] {
  const P = norm(len(v) ? v : r); // (at the very top of a way straight up it stands still)
  let N = normalOf(r, v);
  // (All but straight, r x v can be nothing but rounding, and not square to the way at all.)
  if (Math.abs(dot(N, P)) > 1e-9) N = upOf(elements(r, v, 1));
  return [P, N, cross(P, N)];
}
export function toNode(t: number, r: Vec3, v: Vec3, dv: Vec3): PlanNode {
  const [P, N, R] = burnAxes(r, v);
  return { t, pg: dot(dv, P), nm: dot(dv, N), rd: dot(dv, R) };
}
/** The other way: the Δv of a burn, made at r, v. */
function fromNode({ pg, nm, rd }: PlanNode, r: Vec3, v: Vec3): Vec3 {
  const [P, N, R] = burnAxes(r, v);
  return add(add(scale(P, pg), scale(N, nm)), scale(R, rd));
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
  const h = normalOf(m.r, m.v);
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
  // Not down through the air or the ground on the way out, unless it goes there as it is.
  const floor = B.radius + B.railsFloor;
  const least =
    el.periapsis < floor ? 0 : Math.min(floor + CLEAR, el.periapsis);
  const dips = (r: Vec3, v: Vec3, under: number) =>
    dot(r, v) < 0 && elements(r, v, mu).periapsis < under;
  const evalAt = (td: number, tof: number) => {
    const s = propagate(m.r, m.v, td - m.t, mu);
    const tg = tAt(td + tof);
    const l = lambert(s.r, tg.r, tof, mu, h);
    if (!l || dips(s.r, l.v1, least)) return null;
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
  // (no pass is taken that goes under where it can coast)
  const clear = tb.radius + tb.railsFloor;
  const rp = passAim(tb);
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
    if (
      p.el.periapsis > clear &&
      (!found || miss < found.miss) &&
      !dips(s.r, l.v1, Math.min(floor, least))
    ) {
      found = { v1: l.v1, miss, pe: p.el.periapsis, vinf, t: p.t0 };
    }
    if (miss < Math.min(0.02 * rp, (rp - clear) / 2)) break;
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

/** How far from the middle of a world a way there is aimed to pass, m: well over a low orbit, since it comes by fast and the burn is never exact; and over where it can coast, which reaches far up round a star. */
export function passAim(b: Body): number {
  const ground = Math.max(b.atmosphere?.top ?? 0, b.terrain.maxHeight);
  return (
    b.radius +
    Math.max(
      lowHeight(b),
      ground + 0.08 * b.radius,
      b.railsFloor + 0.04 * b.radius,
    )
  );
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
/** The same for each s of it, m/s, in an orbit of that size. */
const waiting = (mu: number, a: number) =>
  (PATIENCE * mu) / (2 * Math.PI * a * a);

/**
 * One burn that brings the ship beside another, the least Δv (the burn, and stopping there) set against how long it takes.
 * From another height it goes across when the two stand right for it; in the same orbit it goes round a little lower or
 * higher for a few laps until it has caught up or been caught.
 */
function meet(m: ShipPlanInput): Plan {
  const B = BODIES[m.body];
  const mu = B.mu;
  const el = elements(m.r, m.v, mu);
  const h = normalOf(m.r, m.v);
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
  const wait = m.within ? 0 : waiting(mu, a1);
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
  return matchPlanes(m, normalOf(s.r, s.v), "Matches the target's orbit plane");
}

// ---- The last stretch to another ship ----

/** m: further off than this from the place aimed at, it is `meet` that plans. */
const CLOSE = 10_000;
/** m kept off the other ship's hull: with thrusters that push any way, and with the main engine alone, that turns round for every burn. */
const OFF = { rcs: 30, main: 100 };
/** Of the time on the way, each burn may take this much; and of the other ship's orbit, the way may. */
const PART = 1 / 4;

export interface CloseIn {
  /** The burn to make now and the one that stops there, m/s (inertial). */
  go: Vec3;
  stop: Vec3;
  /** s from now until there. */
  left: number;
  /** m/s of both, and of that what the thrusters are to give (rcs.ts `rcsDv`: what is aboard). */
  cost: number;
  rcs: number;
  /** The place aimed at, m from the middle of the other ship as it will be then, turning with its orbit. */
  aim: Vec3;
}
/** m/s² that thrusters and the main engine push the ship at now: 0 without them. */
export interface Pushes {
  rcs: number;
  main: number;
}
export const offOf = (p: Pushes) => (p.rcs ? OFF.rcs : OFF.main);
/** A change of so many m/s is the main engine's. */
export const byMain = (dv: number, p: Pushes) =>
  dv > BIG ? p.main > 0 : !p.rcs;
/** s a burn of so many m/s takes. */
export const burnOf = (dv: number, p: Pushes) =>
  dv / ((byMain(dv, p) ? p.main : p.rcs) || 1e-9);
/** m/s against the other ship (at r, v) that keeps what is `off` from it where it is, as seen from it going round. */
export const restBy = (r: Vec3, v: Vec3, off: Vec3): Vec3 =>
  cross(scale(cross(r, v), 1 / dot(r, r)), off);

/**
 * The two burns, now and on arrival, that bring a ship close to another to a stop beside it for the least m/s, time counted as `meet` does. The place aimed
 * at is OFF from its hull (which reaches `hull` m from its middle, ours counted in), square to the way the ship comes in and as near as that allows to straight
 * out of the plane of the orbit, on the side the ship is already: one that never stops goes by at that distance, and one that did hardly drifts from there.
 * on: the way it is on already, to be there in `left` s from now; else the best time is looked for. Null: too far off, the other in no orbit, or no such way.
 */
export function closeIn(
  b: Body,
  me: { r: Vec3; v: Vec3 },
  it: { r: Vec3; v: Vec3 },
  push: Pushes,
  hull: number,
  on?: Pick<CloseIn, "left" | "aim">,
): CloseIn | null {
  const d = sub(it.r, me.r);
  const { period: lap, periapsis } = elements(it.r, it.v, b.mu);
  if (len(d) > CLOSE || !(push.rcs || push.main)) return null;
  if (!isFinite(lap) || periapsis < b.radius) return null;
  const h = norm(cross(it.r, it.v));
  const out = scale(h, dot(d, h) > 0 ? -1 : 1);
  const off = hull + offOf(push);
  const price = waiting(b.mu, len(it.r));
  const way = (T: number): CloseIn | null => {
    const s = propagate(it.r, it.v, T, b.mu);
    let aim = on?.aim ?? scale(out, off);
    let l = lambert(me.r, add(s.r, aim), T, b.mu, h);
    // (which way it comes in hangs a little on where it goes)
    for (let i = 0; i < 2 && l && !on; i++) {
      const u = norm(sub(l.v2, s.v));
      const side = sub(out, scale(u, dot(out, u)));
      // (from straight out of the plane there is no such side: then away from the world)
      const up = norm(s.r);
      aim = scale(
        norm(len(side) > 0.1 ? side : sub(up, scale(u, dot(up, u)))),
        off,
      );
      l = lambert(me.r, add(s.r, aim), T, b.mu, h);
    }
    if (!l) return null;
    const go = sub(l.v1, me.v);
    const stop = sub(add(s.v, restBy(s.r, s.v, aim)), l.v2);
    const both = [len(go), len(stop)];
    const rcs = both.reduce((n, dv) => n + (byMain(dv, push) ? 0 : dv), 0);
    return { go, stop, left: T, cost: both[0] + both[1], rcs, aim };
  };
  if (on) return way(on.left);
  let best: CloseIn | null = null;
  const least = () => (best ? best.cost + price * best.left : Infinity);
  const look = (T: number) => {
    if (T < PACE || T > PART * lap) return;
    const w = way(T);
    if (!w || w.cost + price * T >= least()) return;
    if (
      Math.max(burnOf(len(w.go), push), burnOf(len(w.stop), push)) <=
      PART * T
    )
      best = w;
  };
  const most = Math.max(1, (PART * lap) / PACE);
  for (let i = 0; i <= 24; i++) look(PACE * most ** (i / 24));
  for (let by = most ** (1 / 48); by > 1.0005 && best; by = Math.sqrt(by)) {
    const { left: T }: CloseIn = best;
    look(T * by);
    look(T / by);
  }
  return best;
}

// ---- From the ground ----

/** One moment to launch for a target. Angles in degrees, all costs in m/s of engine as in space. */
export interface Launch {
  /** World time to leave the ground, and s from now until then. */
  at: number;
  wait: number;
  /** Compass direction to steer over the ground: the ground's own turning is made up for. */
  azimuth: number;
  /** How far from the target's plane the ship comes up at best: 0 where the site passes under it. */
  off: number;
  /** s from leaving the ground to the insertion orbit. */
  time: number;
  /** How far ahead the target is then, 0 to 360. */
  phase: number;
  climb: number;
  /** For `off`: the cheaper of steering across on the way up and turning at a node later; dogleg: it is the first. */
  turn: number;
  dogleg: boolean;
  /** Both burns of the rendezvous, and the world time it is over. Null: not looked at, for one before it is taken already. */
  met: { cost: number; there: number } | null;
  /** All of it; without `met`, with the least that the rendezvous could cost. */
  total: number;
}
export interface Launches {
  /** The orbit all of them go up to: the target's plane (a unit vector, by the way it is gone round), how far that leans (degrees) and how high it is, m. */
  plane: Vec3;
  inclination: number;
  altitude: number;
  all: Launch[];
  /** The one to take, null: the target can't be met from the ground here. */
  pick: Launch | null;
  /** Why this ship doesn't get to orbit by itself (`climbing`); the climb is then that of the usual rocket. "": it does. */
  why: string;
}
/** So many turns of the world are looked through. */
const TURNS = 10;
/** m/s: of the moments that cost no more than this over the least, the soonest is taken. */
const SPARE = 50;
/** m: the insertion orbit is this far under the target's low point, or as high as is usual if that is lower. */
const BELOW = 10_000;
const DEG = Math.PI / 180;
/** Rad: a site never further than this off the plane can launch at any time; then only where the target is counts, looked at in so many places. */
const ALONG = 0.5 * DEG;
const PLACES = 12;

/** m/s that a turn of the plane by `by` rad adds to the way from a round orbit at r1 to one at r2, made at the best height for it. */
function turnCost(b: Body, r1: number, r2: number, by: number) {
  /** At r, on an ellipse from there to `other`. */
  const speed = (r: number, other: number) =>
    Math.sqrt(b.mu * (2 / r - 2 / (r + other)));
  const over = (top: number, turn: number) => {
    const [v1, v2] = [speed(top, r1), speed(top, r2)];
    return (
      Math.abs(speed(r1, top) - speed(r1, r1)) +
      Math.sqrt(Math.max(0, v1 * v1 + v2 * v2 - 2 * v1 * v2 * Math.cos(turn))) +
      Math.abs(speed(r2, top) - speed(r2, r2))
    );
  };
  const low = Math.max(r1, r2);
  let least = Infinity;
  for (let top = low; top <= Math.max(low, 0.8 * b.soi); top *= 1.1)
    least = Math.min(least, over(top, by));
  return least - over(low, 0);
}
/** m/s from a round orbit at r to going with the target, in its plane and with it where it should be: about the least there is, met at one end of its orbit. */
function leastMeet(b: Body, r: number, el: Patch["el"]) {
  const speed = (at: number, other: number) =>
    Math.sqrt(b.mu * (2 / at - 2 / (at + other)));
  const by = (end: number, other: number) =>
    Math.abs(speed(r, end) - speed(r, r)) +
    Math.abs(speed(end, other) - speed(end, r));
  return Math.min(by(el.apoapsis, el.periapsis), by(el.periapsis, el.apoapsis));
}

/** The direction of v on the ground under `up`, degrees from north by east. */
function compass(b: Body, v: Vec3, up: Vec3) {
  const [e, n] = [eastRaw(poleOf(b), up), northRaw(poleOf(b), up)];
  return turned(Math.atan2(dot(v, e), dot(v, n)));
}
/** Rad to degrees, 0 to 360. */
const turned = (a: number) => (a / DEG + 360) % 360;
/** m/s of both burns from a round orbit to standing still beside the target (`meet`, `matchSpeed`), and when that is. */
function meetCost(b: Body, track: Patch[], r: Vec3, v: Vec3, t: number) {
  const m = { body: b.id, r, v, t, tMax: Infinity, track };
  const go = meet({ ...m, kind: "meet", path: [], after: t });
  if ("error" in go) return null;
  const { node } = go;
  const s = propagate(r, v, node.t - t, b.mu);
  const path = predict(
    b.id,
    s.r,
    add(s.v, fromNode(node, s.r, s.v)),
    node.t,
    1,
  );
  const stop = matchSpeed({ ...m, kind: "match", path, after: node.t });
  if ("error" in stop) return null;
  const size = (p: PlanNode) => Math.hypot(p.pg, p.nm, p.rd);
  return { cost: size(node) + size(stop.node), there: stop.node.t };
}
/**
 * The climb of a ship that starts with `side` m/s of what it needs along its way: s to a round orbit and to the top before it, rad round the world
 * meanwhile, and how long (s) the speed across the way that it leaves the ground with would go on as it was, to carry it as far as it does while the engine
 * takes that off along with the rest.
 */
function climbWay(
  b: Body,
  stages: readonly Stage[],
  side: number,
  ground: number,
) {
  const v = lowSpeed(b);
  let last: Moment | undefined;
  let round = 0;
  let across = 0;
  const up = climbing(b, stages, {
    dt: 0.25,
    from: { height: ground + 1, up: 0, side, drift: 0, tilt: 0, ground },
    see: (m) => {
      const h = m.t - (last?.t ?? 0);
      round += (m.side / (b.radius + m.height)) * h;
      across += ((v - m.side) / (v - side)) * h;
      last = m;
    },
  });
  if (last && !up.why) {
    // Coasting to the top, which `climbing` doesn't tell of step by step.
    const m: Moment = last;
    const coast = up.top - m.t;
    const at = propagate(
      [b.radius + m.height, 0, 0],
      [m.up, m.side, 0],
      coast,
      b.mu,
    ).r;
    round += Math.atan2(at[1], at[0]);
    across += ((v - m.side) / (v - side)) * coast;
  }
  return { ...up, time: up.top + up.burn / 2, round, across };
}

/**
 * m/s a ship takes from `site` (a unit vector fixed to the world) up to a low orbit that leans `inc` (rad; left out: as little as it can), as
 * launchWindows counts a climb: one that doesn't get up by itself is counted as the usual rocket.
 */
export function climbCost(
  b: Body,
  site: Vec3,
  stages: readonly Stage[],
  t: number,
  inc?: number,
): number {
  const pole = poleOf(b);
  const up = atWorld(b, t, site);
  const lat = Math.asin(Math.max(-1, Math.min(1, dot(pole, up))));
  const lean = inc ?? Math.abs(lat);
  const height = Math.max(0, groundHeight(b.id, site, b.radius));
  const flat = cross(pole, up);
  const east = norm(flat);
  const s = Math.max(-1, Math.min(1, Math.cos(lean) / (len(flat) || 1e-9)));
  const way = add(scale(east, s), scale(cross(up, east), Math.sqrt(1 - s * s)));
  const side = turnGives(
    b,
    way,
    surfaceVelocity(b, scale(up, b.radius + height)),
  );
  const own = climbWay(b, stages, side, height);
  return own.why
    ? climbWay(b, usualStages(b, toOrbit(b, lean, lat)), side, height).cost
    : own.cost;
}

/**
 * When to launch from `site` (a unit vector fixed to the world) for a target on its path round the same world, and what each moment costs up to standing
 * still beside it. The site passes under the target's plane twice a turn; from there every climb goes the same way through the ground's turning, so one
 * climb is worked out for all of them. Costs only: whether there is fuel for it is for who asks.
 */
export function launchWindows(
  site: Vec3,
  b: Body,
  track: Patch[],
  craft: readonly Stage[],
  t0: number,
  /** To a stop beside it, a ship; else only up into its plane, a moon: the way on from there is a transfer. */
  beside = true,
): Launches | null {
  const s0 = stateAt(track, t0);
  if (s0?.patch.body !== b.id || !isFinite(toOrbit(b))) return null;
  const n = normalOf(s0.r, s0.v);
  const pole = poleOf(b);
  const w = (2 * Math.PI) / b.rotationPeriod;
  // How far the site is over the plane goes up and down once a turn: rest + swing · cos(w · (t - t0) - most).
  const up0 = atWorld(b, t0, site);
  const rest = dot(pole, n) * dot(pole, up0);
  const flat = sub(up0, scale(pole, dot(pole, up0)));
  const [near, far] = [dot(flat, n), dot(cross(pole, flat), n)];
  const swing = Math.hypot(near, far);
  const most = Math.atan2(far, near);
  /** Where the site is at t, and which way the plane goes there. */
  const under = (t: number) => {
    const up = atWorld(b, t, site);
    return { up, way: norm(cross(n, up)) };
  };

  const v = lowSpeed(b);
  const height = Math.max(0, groundHeight(b.id, site, b.radius));
  const turning = (at: ReturnType<typeof under>) =>
    surfaceVelocity(b, scale(at.up, b.radius + height));
  /** What is still to be given sideways to go round along `way`, as seen from the turning ground: where to steer. */
  const missing = (at: ReturnType<typeof under>) =>
    toGive(b, at.way, turning(at));
  const always = !w || Math.abs(rest) + swing < Math.sin(ALONG);
  const reach = Math.abs(rest) <= swing;
  /** s after t0: over the plane, or as near to it as it gets. */
  const passes = always
    ? [0]
    : (reach
        ? [-1, 1].map((k) => most + k * Math.acos(-rest / swing))
        : [most + (rest > 0 ? Math.PI : 0)]
      ).map((a) => a / w);
  const start = under(t0 + passes[0]);
  // (the engine makes up for the ground's speed across the way too: so much slower it starts)
  const side = turnGives(b, start.way, turning(start));
  let up = climbWay(b, craft, side, height);
  const { why } = up;
  if (why) {
    const inc = Math.acos(Math.max(-1, Math.min(1, dot(pole, n))));
    const lat = Math.asin(Math.max(-1, Math.min(1, dot(pole, up0))));
    up = climbWay(b, usualStages(b, toOrbit(b, inc, lat)), side, height);
  }
  const { time, round } = up;
  const floor = b.radius + b.railsFloor + CLEAR;
  const r1 = Math.max(
    floor,
    Math.min(b.radius + lowHeight(b), s0.patch.el.periapsis - BELOW),
  );
  const v1 = Math.sqrt(b.mu / r1);
  const orbit = {
    plane: n,
    inclination: Math.acos(Math.max(-1, Math.min(1, dot(pole, n)))) / DEG,
    altitude: r1 - b.radius,
  };
  if (up.why) return { ...orbit, all: [], pick: null, why };
  const least = beside ? leastMeet(b, r1, s0.patch.el) : 0;
  const at = (go: number) => {
    const from = under(go);
    const steer = missing(from);
    const off = reach && !always ? 0 : Math.abs(Math.asin(dot(from.up, n)));
    // Across and stopped there by the top, pushed one way for the first half and the other way for the second, along with all that is to be given anyway.
    const over = (4 * off * b.radius) / up.top;
    const dogleg = Math.hypot(v - side, over) - (v - side);
    const t = go + time;
    const tg = stateAt(track, t);
    if (tg?.patch.body !== b.id) return null;
    const node = turnCost(b, r1, len(tg.r), off);
    const u = norm(sub(from.up, scale(n, dot(from.up, n))));
    const here = add(
      scale(u, Math.cos(round)),
      scale(cross(n, u), Math.sin(round)),
    );
    const turn = Math.min(dogleg, node);
    const launch: Launch = {
      at: go,
      wait: go - t0,
      azimuth: compass(b, steer, from.up),
      off: off / DEG,
      time,
      phase: turned(Math.atan2(dot(cross(here, tg.r), n), dot(here, tg.r))),
      climb: up.cost,
      turn,
      dogleg: off > 0 && dogleg <= node,
      met: null,
      total: up.cost + turn + least,
    };
    const meets = () =>
      meetCost(b, track, scale(here, r1), scale(cross(n, here), v1), t);
    return { launch, meets };
  };
  const day = Math.abs(b.rotationPeriod);
  const goes: number[] = [];
  if (always) {
    // The target comes round to the same place over the site after so long.
    const laps = 1 / s0.patch.el.period - (w * dot(pole, n)) / (2 * Math.PI);
    const again = Math.min(1 / Math.abs(laps), TURNS * (day || Infinity));
    for (let i = 0; i < PLACES; i++) goes.push(t0 + (again * i) / PLACES);
  } else
    for (const p of passes) {
      const first = (((p - (reach ? up.across : 0)) % day) + day) % day;
      for (let i = 0; i < TURNS; i++) goes.push(t0 + first + i * day);
    }
  const all = goes.sort((x, y) => x - y).flatMap((go) => at(go) ?? []);
  // The rendezvous takes long to work out: only until one is sure to be within SPARE of the least.
  const best = Math.min(...all.map((x) => x.launch.total));
  const can: Launch[] = [];
  for (const { launch, meets } of all) {
    if (!beside) {
      can.push(launch);
      continue;
    }
    const met = meets();
    if (!met) continue;
    launch.total += met.cost - least;
    launch.met = met;
    can.push(launch);
    if (launch.total <= best + SPARE) break;
  }
  const enough = Math.min(...can.map((l) => l.total)) + SPARE;
  return {
    ...orbit,
    all: all.map((x) => x.launch),
    pick: can.find((l) => l.total <= enough) ?? null,
    why,
  };
}
