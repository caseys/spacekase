import { surfaceVelocity, spin, type Body } from "./bodies";
import { propagate } from "./kepler";
import { lambert } from "./plan";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";
import { atBody, atWorld, turnedAbout } from "./axis";

/**
 * A suborbital flight: from one place on a world without air to another, in two maneuvers, leave and land. The way between is
 * the arc that takes the least Δv and clears the ground. Each burn is spread evenly round its maneuver, as everywhere in the
 * game, along the curve that begins and ends as it has to; what the engine must do for it follows, so nothing is tried out.
 */

/** What pushes the ship: N, kg/s and kg at the start, with its engines full on. */
export interface Push {
  F: number;
  mdot: number;
  m0: number;
}
/** The ship at time t, not turning with the world. nose: the way it pushes; a: how hard, m/s² (0: coasting). */
export interface Along {
  t: number;
  r: Vec3;
  v: Vec3;
  nose: Vec3;
  a: number;
}
/** t: when the maneuver is, its burn around it from t0 to t1. dv: m/s its burn takes, the climb off the ground or the last metres down included. */
export interface Leg {
  t: number;
  t0: number;
  t1: number;
  dv: number;
}
export interface Suborbital {
  leave: Leg;
  land: Leg;
  /** m/s in all. */ dv: number;
  arrive: number;
  /** m above the ground it gets to. */ top: number;
  at: Along[];
}

/** m straight up before it leans over, at least, and m above its place that the braking ends. */
const CLIMB = 12;
const GATE = 25;
/** Less than this share of the thrust is as good as none: it may point anywhere, and the nose doesn't follow it. */
const FAINT = 0.05;
/** The most of its thrust a plan counts on. */
const FULL = 0.95;

/** From p0 at v0, pushed by a0 at first, to p1 at v1 in T s: where, how fast and how it is being sped up after s. */
function curve(p0: Vec3, v0: Vec3, a0: Vec3, p1: Vec3, v1: Vec3, T: number) {
  const dp = sub(sub(p1, p0), add(scale(v0, T), scale(a0, (T * T) / 2)));
  const dv = sub(sub(v1, v0), scale(a0, T));
  const c3 = scale(sub(scale(dp, 4), scale(dv, T)), 1 / T ** 3);
  const c4 = scale(sub(scale(dv, T), scale(dp, 3)), 1 / T ** 4);
  return (s: number) => ({
    p: add(
      add(p0, scale(v0, s)),
      add(scale(a0, (s * s) / 2), add(scale(c3, s ** 3), scale(c4, s ** 4))),
    ),
    v: add(
      add(v0, scale(a0, s)),
      add(scale(c3, 3 * s * s), scale(c4, 4 * s ** 3)),
    ),
    a: add(a0, add(scale(c3, 6 * s), scale(c4, 12 * s * s))),
  });
}

const still = (B: Body, pf: Vec3, t: number) => {
  const r = atWorld(B, t, pf);
  return { r, v: surfaceVelocity(B, r), up: norm(r) };
};
const pull = (B: Body, r: Vec3) => scale(r, -B.mu / len(r) ** 3);
/** The last metres straight down, ever slower. */
function lastBit(B: Body, to: Vec3, push: Push) {
  const aB = Math.max(
    0.1,
    Math.min((push.F / push.m0) * 0.8 - B.mu / dot(to, to), 1.2),
  );
  const vEnd = 0.5;
  const Tend = (Math.sqrt(vEnd * vEnd + 2 * aB * GATE) - vEnd) / aB;
  return { aB, Tend, vGate: vEnd + aB * Tend };
}
/** Braking for T s from that place and speed at time t0, to stand at `to`. worst: the most of its thrust that takes. Null: it would have to push itself down. */
function descent(
  B: Body,
  to: Vec3,
  from: { r: Vec3; v: Vec3 },
  t0: number,
  T: number,
  push: Push,
): { at: Along[]; dv: number; worst: number; arrive: number } | null {
  const { aB, Tend, vGate } = lastBit(B, to, push);
  const g0 = B.mu / dot(to, to);
  const ve = push.F / push.mdot;
  const tG = t0 + T;
  const E = still(B, to, tG);
  const pG = add(E.r, scale(E.up, GATE));
  const vG = add(surfaceVelocity(B, pG), scale(E.up, -vGate));
  // Backwards from the gate, so that it ends upright.
  const back = curve(
    pG,
    scale(vG, -1),
    scale(E.up, aB),
    from.r,
    scale(from.v, -1),
    T,
  );
  const n = Math.max(12, Math.min(120, Math.ceil(T)));
  const at: Along[] = [];
  const faint = (FAINT * push.F) / push.m0;
  let m = push.m0;
  let dv = 0;
  let worst = 0;
  for (let i = 0; i <= n; i++) {
    const s = T - (i * T) / n;
    const o = back(s);
    const th = sub(o.a, pull(B, o.p));
    const a = len(th);
    const dt = i === n ? 0 : T / n;
    if (a > faint && dot(th, o.p) < -0.5 * a * len(o.p)) return null;
    worst = Math.max(worst, (a * m) / push.F);
    dv += a * dt;
    m *= Math.exp((-a * dt) / ve);
    at.push({
      t: tG - s,
      r: o.p,
      v: scale(o.v, -1),
      nose: scale(th, 1 / Math.max(a, 1e-9)),
      a,
    });
  }
  for (let i = n - 1; i >= 0; i--)
    if (at[i].a <= faint) at[i].nose = at[i + 1].nose;
  for (let i = 1; i <= 12; i++) {
    const s = (i * Tend) / 12;
    const o = still(B, to, tG + s);
    const high = GATE - vGate * s + (aB * s * s) / 2;
    at.push({
      t: tG + s,
      r: add(o.r, scale(o.up, i === 12 ? 0 : high)),
      v: i === 12 ? o.v : add(o.v, scale(o.up, aB * s - vGate)),
      nose: o.up,
      a: i === 12 ? g0 : aB + g0,
    });
  }
  return { at, dv: dv + (aB + g0) * Tend, worst, arrive: tG + Tend };
}
/** The same flight with its landing planned anew from how the ship really coasts (its place and speed at time t). Null: it can't get there from here. */
export function landAgain(
  B: Body,
  f: Suborbital,
  s: { t: number; r: Vec3; v: Vec3 },
  to: Vec3,
  push: Push,
  most = FULL,
): Suborbital | null {
  const T0 = f.land.t1 - f.land.t0;
  let best: {
    t0: number;
    T: number;
    d: NonNullable<ReturnType<typeof descent>>;
  } | null = null;
  for (let i = -20; i <= 20; i++) {
    const t0 = f.land.t0 + (i / 20) * Math.min(40, T0 * 0.4);
    if (t0 < s.t + 1) continue;
    const o = propagate(s.r, s.v, t0 - s.t, B.mu);
    for (let k = 0; k <= 20; k++) {
      const T = T0 * (0.7 + 0.04 * k);
      const d = descent(B, to, o, t0, T, push);
      if (d && d.worst <= most && (!best || d.dv < best.d.dv))
        best = { t0, T, d };
    }
  }
  if (!best) return null;
  const { t0, T, d } = best;
  return {
    ...f,
    land: { t: t0 + T / 2, t0, t1: d.arrive, dv: d.dv },
    dv: f.leave.dv + d.dv,
    arrive: d.arrive,
    at: [
      ...f.at.filter((x) => x.t < f.leave.t1),
      { t: s.t, r: s.r, v: s.v, nose: [0, 0, 0], a: 0 },
      ...d.at,
    ],
  };
}

/**
 * The flight from `from` to `to` (places in the turning world's frame, where the ship stands and is to stand), leaving at t0.
 * ground: m above the radius, by place. MOST: the share of its thrust it may count on; turn: s it needs between the burns to turn over. A string says why there is none.
 */
export function suborbital(
  B: Body,
  from: Vec3,
  to: Vec3,
  t0: number,
  push: Push,
  ground: (pf: Vec3) => number,
  MOST = FULL,
  turn = 0,
): Suborbital | string {
  const g0 = B.mu / dot(from, from);
  const aMax = push.F / push.m0;
  const ve = push.F / push.mdot;
  if (B.atmosphere)
    return `${B.name} has air: flights like this are only for worlds without any`;
  if (!(aMax * MOST > 1.2 * g0)) return "Its engines are too weak to lift it";
  // Straight up, gently.
  const lift = Math.min(aMax * MOST - g0, 5);
  const RISE = Math.max(3, Math.sqrt((2 * CLIMB) / lift));
  const t1 = t0 + RISE;
  const A = still(B, from, t1);
  const pA = add(A.r, scale(A.up, (lift * RISE * RISE) / 2));
  const vA = add(A.v, scale(A.up, lift * RISE));
  const { Tend, vGate } = lastBit(B, to, push);
  const flat = Math.sqrt((2 * len(sub(to, from))) / g0);
  if (len(sub(to, from)) < 150) return "It is too close to fly there";

  const fly = (tof: number): Suborbital | null => {
    const guess = (dv: number, m: number) =>
      (m * (1 - Math.exp(-dv / ve))) / push.mdot;
    // The arc begins half the first burn after the climb, and ends half the second before the gate: both follow from what they take.
    let Ta = guess(Math.sqrt(g0 * len(sub(to, from))) * 0.8, push.m0);
    let Tb = Ta;
    let best: Suborbital | null = null;
    for (let k = 0; k < 24; k++) {
      const tl = t1 + Ta / 2;
      const tm = tl + tof;
      const E = still(B, to, tm + Tb / 2);
      const pG = add(E.r, scale(E.up, GATE));
      const vG = add(surfaceVelocity(B, pG), scale(E.up, -vGate));
      // Where a ship standing at either end would be at the maneuver: the arc runs from the one to the other.
      const r1 = sub(pA, scale(vA, (-Ta / 2) * 0.5));
      const r2 = sub(pG, scale(vG, (Tb / 2) * 0.5));
      const h = cross(r1, r2);
      if (Ta + Tb >= 2 * tof * 0.95 || len(h) < 1) return null;
      const arc = lambert(r1, r2, tof, B.mu, h);
      if (!arc) return null;
      const one = propagate(r1, arc.v1, Ta / 2, B.mu);
      const two = propagate(r1, arc.v1, tof - Tb / 2, B.mu);
      const up = curve(pA, vA, scale(A.up, lift), one.r, one.v, Ta);
      const at: Along[] = [];
      let m = push.m0;
      let dv = 0;
      let worst = 0;
      const spend = (a: number, dt: number) => {
        worst = Math.max(worst, (a * m) / push.F);
        dv += a * dt;
        m *= Math.exp((-a * dt) / ve);
      };
      for (let i = 0; i < 6; i++) {
        const s = (i * RISE) / 6;
        const o = still(B, from, t0 + s);
        at.push({
          t: t0 + s,
          r: add(o.r, scale(o.up, (lift * s * s) / 2)),
          v: add(o.v, scale(o.up, lift * s)),
          nose: o.up,
          a: lift + g0,
        });
      }
      dv += (lift + g0) * RISE;
      m *= Math.exp(-dv / ve);
      const n = Math.max(12, Math.min(120, Math.ceil(Ta)));
      const add1 = (t: number, p: Vec3, v: Vec3, a: Vec3, dt: number) => {
        const th = sub(a, pull(B, p));
        const l = len(th);
        spend(l, dt);
        const faint = l <= (FAINT * push.F) / push.m0;
        at.push({
          t,
          r: p,
          v,
          nose: faint ? at[at.length - 1].nose : scale(th, 1 / l),
          a: l,
        });
        return faint || dot(th, p) > -0.5 * l * len(p);
      };
      worst = 0;
      for (let i = 0; i <= n; i++) {
        const s = (i * Ta) / n;
        const o = up(s);
        if (!add1(t1 + s, o.p, o.v, o.a, i === n ? 0 : Ta / n)) return null;
      }
      const over1 = worst;
      const leave: Leg = { t: tl, t0, t1: t1 + Ta, dv };
      const c0 = t1 + Ta;
      const c1 = tm - Tb / 2;
      const nc = Math.max(8, Math.min(200, Math.ceil((c1 - c0) / 15)));
      for (let i = 1; i < nc; i++) {
        const t = c0 + ((c1 - c0) * i) / nc;
        const o = propagate(r1, arc.v1, t - tl, B.mu);
        at.push({ t, r: o.r, v: o.v, nose: [0, 0, 0], a: 0 });
      }
      const end = descent(B, to, two, c1, Tb, { ...push, m0: m });
      if (!end) return null;
      at.push(...end.at);
      dv += end.dv;
      const over2 = end.worst;
      const tE = end.arrive;
      const land: Leg = { t: tm, t0: c1, t1: tE, dv: end.dv };
      const good = (x: number) => x <= MOST && x > MOST * 0.93;
      best =
        over1 <= MOST && over2 <= MOST
          ? { leave, land, dv, arrive: tE, top: 0, at }
          : best;
      if (good(over1) && good(over2)) break;
      // Shorter burns waste less; no shorter than the engines can do.
      Ta *= Math.max(0.6, Math.min(1.8, over1 / (MOST * 0.965)));
      Tb *= Math.max(0.6, Math.min(1.8, over2 / (MOST * 0.965)));
    }
    return best && best.land.t0 - best.leave.t1 >= turn ? best : null;
  };
  /** The least it clears the ground by, less what it has to: little near either end. */
  const clear = (f: Suborbital) => {
    const ends = [norm(from), norm(to)];
    const R = B.radius;
    let top = 0;
    for (const o of f.at) {
      if (o.t < f.leave.t0 + RISE || o.t > f.arrive - Tend) continue;
      const pf = atBody(B, o.t, o.r);
      const d = norm(pf);
      const hh = len(pf) - R - ground(pf);
      const far = Math.min(...ends.map((e) => len(sub(e, d)))) * R;
      top = Math.max(top, hh);
      if (hh < Math.min(60, 8 + far * 0.1)) return false;
    }
    f.top = top;
    return true;
  };
  const all: Suborbital[] = [];
  for (let k = 0; k < 40; k++) {
    const f = fly(flat * 0.7 * 1.045 ** k);
    if (f) all.push(f);
  }
  all.sort((a, b) => a.dv - b.dv);
  for (const f of all) if (clear(f)) return f;
  return all.length
    ? "The ground is in the way"
    : "It can't be flown with these engines";
}

// ---- At the controls -----------------------------------------------------------------------------------------------

/** The ship as it is: about its world, not turning with it. F: N it can push with now. */
export interface Flown {
  t: number;
  r: Vec3;
  v: Vec3;
  mass: number;
  F: number;
}
export interface Order {
  leg: "leave" | "coast" | "land";
  /** Where to point. */ dir: Vec3;
  throttle: number;
  /** m/s to go in this burn (coasting: in the next). */ dv: number;
}
/** Where the plan has it at time t. After its end: sinking slowly, until there is ground. */
function plannedAt(f: Suborbital, t: number): Along {
  const { at } = f;
  const last = at[at.length - 1];
  if (t >= last.t) {
    return {
      ...last,
      t,
      r: sub(
        add(last.r, scale(last.v, t - last.t)),
        scale(norm(last.r), 0.5 * (t - last.t)),
      ),
      v: sub(last.v, scale(norm(last.r), 0.5)),
    };
  }
  let i = at.findIndex((x) => x.t > t);
  if (i <= 0) i = 1;
  const a = at[i - 1];
  const b = at[i];
  const h = b.t - a.t;
  const x = (t - a.t) / h;
  const x2 = x * x;
  const x3 = x2 * x;
  const w = (p: Vec3, q: Vec3, k: number, l: number, m: Vec3, n: Vec3) =>
    add(add(scale(p, k), scale(m, l)), add(scale(q, 1 - k), n));
  const r = w(
    a.r,
    b.r,
    2 * x3 - 3 * x2 + 1,
    (x3 - 2 * x2 + x) * h,
    a.v,
    scale(b.v, (x3 - x2) * h),
  );
  const mix = (p: Vec3, q: Vec3) => add(scale(p, 1 - x), scale(q, x));
  const nose = mix(a.nose, b.nose);
  return {
    t,
    r,
    v: mix(a.v, b.v),
    nose: len(nose) > 1e-6 ? norm(nose) : a.nose,
    a: a.a * (1 - x) + b.a * x,
  };
}
/** What to do now to stay on the plan: what it has the engines do, and a little more toward where it should be. */
export function order(f: Suborbital, s: Flown): Order {
  const leg = s.t < f.leave.t1 ? "leave" : s.t < f.land.t0 ? "coast" : "land";
  const first = f.at.find((x) => x.t >= f.land.t0 - 1e-6 && x.a)!;
  if (leg === "coast")
    return { leg, dir: first.nose, throttle: 0, dv: f.land.dv };
  const p = plannedAt(f, s.t);
  const want = add(
    scale(p.nose, p.a),
    add(scale(sub(p.r, s.r), 0.12), scale(sub(p.v, s.v), 0.7)),
  );
  const up = norm(s.r);
  // Never head down, and near the ground never much further from upright than planned.
  const low =
    s.t > f.arrive - 15 || s.t < f.leave.t0 + 4
      ? Math.cos(
          Math.min(
            1.4,
            Math.acos(Math.max(-1, Math.min(1, dot(p.nose, up)))) + 0.2,
          ),
        )
      : 0.05;
  const along = dot(want, up);
  const side = sub(want, scale(up, along));
  const most = Math.max(along, 0.1) * Math.sqrt(1 / (low * low) - 1);
  const dir = norm(
    add(
      scale(up, Math.max(along, 0.1)),
      scale(side, Math.min(1, most / Math.max(len(side), 1e-9))),
    ),
  );
  const end = leg === "leave" ? f.leave : f.land;
  const left = f.at.reduce(
    (m, x, i) =>
      i && x.t > s.t && x.t <= end.t1 && f.at[i - 1].a
        ? m + f.at[i - 1].a * (x.t - Math.max(s.t, f.at[i - 1].t))
        : m,
    0,
  );
  return {
    leg,
    dir,
    throttle: Math.max(0, Math.min(1, (dot(want, dir) * s.mass) / s.F)),
    dv: left,
  };
}
/** A flight a pilot (or Auto burn) can follow: something in hand, no harder than three and a half times its weight, and time to turn over. */
export function toFly(
  B: Body,
  from: Vec3,
  to: Vec3,
  t0: number,
  push: Push,
  ground: (pf: Vec3) => number,
) {
  return suborbital(B, from, to, t0, push, ground, shareOf(B, from, push), 25);
}
const shareOf = (B: Body, at: Vec3, push: Push) =>
  Math.min(0.85, (3.5 * B.mu * push.m0) / (dot(at, at) * push.F));
/** Its landing planned again, as landAgain. */
export const landToFly = (
  B: Body,
  f: Suborbital,
  s: { t: number; r: Vec3; v: Vec3 },
  to: Vec3,
  push: Push,
) => landAgain(B, f, s, to, push, shareOf(B, to, push) * 1.06);
/** The same flight that much later: the world has turned, and nothing else is different. */
export const later = (B: Body, f: Suborbital, dt: number): Suborbital => {
  const leg = (l: Leg): Leg => ({
    ...l,
    t: l.t + dt,
    t0: l.t0 + dt,
    t1: l.t1 + dt,
  });
  return {
    ...f,
    leave: leg(f.leave),
    land: leg(f.land),
    arrive: f.arrive + dt,
    at: f.at.map((x) => {
      const a = spin(B, x.t + dt) - spin(B, x.t);
      return {
        t: x.t + dt,
        r: turnedAbout(B, x.r, a),
        v: turnedAbout(B, x.v, a),
        nose: turnedAbout(B, x.nose, a),
        a: x.a,
      };
    }),
  };
};
