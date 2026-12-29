import {
  CINDER,
  NIMBUS,
  SELENE,
  TELLUS,
  surfaceVelocity,
  spin,
  type Body,
} from "./bodies";
import { elements, propagate, timeToPeAp } from "./kepler";
import {
  easily,
  judgeLanding,
  slopeAt,
  spent,
  steep,
  type Lander,
  type Landing,
} from "./landing";
import { lambert } from "./plan";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";
import { atBody, atWorld, turnedAbout } from "./axis";
import { numberOf } from "./worldNumber";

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
  /** A landing from orbit (fromOrbit): the first leg only lowers the orbit, and waits for its time. */
  orbit?: boolean;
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
/** Does a braking keep off the ground on its way to `to`: by less and less near it, and not looked at in its last 30 s, straight down? */
const clears = (
  B: Body,
  d: { at: Along[]; arrive: number },
  to: Vec3,
  ground: (pf: Vec3) => number,
) =>
  d.at.every((y) => {
    if (y.t > d.arrive - 30) return true;
    const pf = atBody(B, y.t, y.r);
    const far = len(sub(norm(pf), norm(to))) * B.radius;
    return len(pf) - B.radius - ground(pf) >= Math.min(60, 8 + far * 0.1);
  });
/** s earlier or later that a braking of T s may begin when it is planned again. */
const slides = (T: number) => Math.min(40, T * 0.4);
/** The same flight with its landing planned anew from how the ship really coasts (its place and speed at time t), clear of the ground if it can be. Null: it can't get there from here. */
export function landAgain(
  B: Body,
  f: Suborbital,
  s: { t: number; r: Vec3; v: Vec3 },
  to: Vec3,
  push: Push,
  ground: (pf: Vec3) => number,
  most = FULL,
): Suborbital | null {
  const T0 = f.land.t1 - f.land.t0;
  let best: {
    t0: number;
    T: number;
    d: NonNullable<ReturnType<typeof descent>>;
    clear: boolean;
  } | null = null;
  for (let i = -20; i <= 20; i++) {
    const t0 = f.land.t0 + (i / 20) * slides(T0);
    if (t0 < s.t + 1) continue;
    const o = propagate(s.r, s.v, t0 - s.t, B.mu);
    for (let k = 0; k <= 20; k++) {
      const T = T0 * (0.7 + 0.04 * k);
      const d = descent(B, to, o, t0, T, push);
      if (!d || d.worst > most) continue;
      const cheaper = !best || d.dv < best.d.dv;
      if (!cheaper && best!.clear) continue;
      const clear = clears(B, d, to, ground);
      if (clear ? cheaper || !best!.clear : cheaper && !best?.clear)
        best = { t0, T, d, clear };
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

/** s the burn that lowers the orbit is made to last, and m/s it may be flown wrong by. */
const LASTS = 10;
const MISSES = 0.1;
/**
 * How far over the highest ground on the way in the low point is put, tried lowest first: times what can be fallen in
 * the time the braking takes (less on a small world, where 3 km would have to be pushed down through), at most 3 km.
 */
const LOW_POINTS = [1, 2, 4];

/** The burn that lowers the orbit, dv m/s about time td, each moment the way `way` has it for the speed then. Null: it would have to begin too soon. */
function lowering(
  B: Body,
  s: { t: number; r: Vec3; v: Vec3 },
  td: number,
  push: Push,
  dv: number,
  way: (v: Vec3) => Vec3,
) {
  // Gently, so that it lasts some seconds: an engine takes a moment to come up, and a short burn is mostly that moment.
  const part = Math.max(0.1, Math.min(1, dv / LASTS / (push.F / push.m0)));
  const mdot = push.mdot * part;
  const Tb = (push.m0 * (1 - Math.exp((-dv * push.mdot) / push.F))) / mdot;
  const t0 = td - Tb / 2;
  if (t0 < s.t + 5) return null;
  let x = propagate(s.r, s.v, t0 - s.t, B.mu);
  let m = push.m0;
  const at: Along[] = [];
  const n = Math.max(8, Math.ceil(Tb));
  const dt = Tb / n;
  for (let i = 0; i <= n; i++) {
    const nose = way(x.v);
    const acc = (push.F * part) / m;
    at.push({ t: t0 + i * dt, r: x.r, v: x.v, nose, a: acc });
    if (i === n) break;
    const push1 = add(pull(B, x.r), scale(nose, acc));
    const mid = add(x.r, scale(x.v, dt / 2));
    const vm = add(x.v, scale(push1, dt / 2));
    const push2 = add(pull(B, mid), scale(way(vm), acc));
    x = { r: add(x.r, scale(vm, dt)), v: add(x.v, scale(push2, dt)) };
    m -= mdot * dt;
  }
  return { at, x, m, td, t0, c0: t0 + Tb, dv };
}
/** The cheapest braking after such a burn, begun at so many braking times (starts) from its low point at tp, that keeps off the ground: at `to`, or where it comes down and it is `stable`. rough: only that was wanting. */
function braking(
  B: Body,
  burn: NonNullable<ReturnType<typeof lowering>>,
  tp: number,
  starts: number[],
  push: Push,
  share: number,
  ground: (pf: Vec3) => number,
  stable: (d: Vec3) => boolean,
  to?: Vec3,
): { flight: (Suborbital & { to: Vec3 }) | null; rough: boolean } {
  const { x, m, c0 } = burn;
  const lowest = propagate(x.r, x.v, tp - c0, B.mu);
  const speed = len(sub(lowest.v, surfaceVelocity(B, lowest.r)));
  const left = { ...push, m0: m };
  const takes = speed / ((push.F / m) * share); // s of braking, about
  // Where little pulls it, coming down so far takes longer than losing its speed.
  const under = to ? len(to) - B.radius : ground(atBody(B, tp, lowest.r));
  const drop = Math.max(0, len(lowest.r) - B.radius - under);
  const falls = Math.sqrt((4 * drop * dot(lowest.r, lowest.r)) / B.mu);
  const longest = 2.2 * Math.max(takes, falls);
  let best: {
    d: NonNullable<ReturnType<typeof descent>>;
    t0: number;
    T: number;
    to: Vec3;
  } | null = null;
  let rough = false;
  for (const i of starts) {
    const tb = tp + takes * i;
    if (tb < c0 + 5) continue;
    const from = propagate(x.r, x.v, tb - c0, B.mu);
    for (let T = 0.9 * takes; T <= longest; T += 0.1 * takes) {
      // Braking covers about half what coasting would in the same time.
      const on = propagate(from.r, from.v, T / 2, B.mu);
      const d = norm(atBody(B, tb + T, on.r));
      const place = to ?? scale(d, B.radius + ground(scale(d, B.radius)));
      const got = descent(B, place, from, tb, T, left);
      if (!got || got.worst > share) continue;
      if (best && got.dv >= best.d.dv) continue;
      if (!clears(B, got, place, ground)) continue;
      if (to || stable(norm(place))) best = { d: got, t0: tb, T, to: place };
      else rough = true;
    }
  }
  if (!best) return { flight: null, rough };
  // A peak between the places looked at above: over it, then, by as much as the burn may leave the low point too low.
  const { a } = elements(x.r, x.v, B.mu);
  const keeps = Math.max(60, (4 * a * MISSES) / len(lowest.v));
  for (let t = c0; t < best.t0 + slides(best.T); t++) {
    const pf = atBody(B, t, propagate(x.r, x.v, t - c0, B.mu).r);
    if (len(pf) - B.radius - ground(pf) < keeps) return { flight: null, rough };
  }
  const at = [...burn.at];
  const coasts = Math.max(8, Math.min(200, Math.ceil((best.t0 - c0) / 15)));
  for (let i = 1; i < coasts; i++) {
    const t = c0 + ((best.t0 - c0) * i) / coasts;
    const y = propagate(x.r, x.v, t - c0, B.mu);
    at.push({ t, r: y.r, v: y.v, nose: [0, 0, 0], a: 0 });
  }
  at.push(...best.d.at);
  return {
    rough,
    flight: {
      orbit: true,
      leave: { t: burn.td, t0: burn.t0, t1: c0, dv: burn.dv },
      land: {
        t: best.t0 + best.T / 2,
        t0: best.t0,
        t1: best.d.arrive,
        dv: best.d.dv,
      },
      dv: burn.dv + best.d.dv,
      arrive: best.d.arrive,
      top: 0,
      at,
      to: best.to,
    },
  };
}
/** m from one low point tried to the next, for a ship that goes so fast there and brakes with acc m/s². */
const fallOf = (g: number, v: number, acc: number) =>
  Math.max(200, Math.min(3_000, (g * (v / acc) ** 2) / 6));
const NO_WAY =
  "No way down from this orbit with these engines: try a lower one";

/**
 * A landing from orbit on a world without air: a burn at time td that lowers the low point to just over the ground half an
 * orbit on, and a braking from there down to stand under the low point.
 * The same two legs as a flight from place to place, so it is flown, saved and planned again the same way.
 * stable: does it stand at that unit direction (turning world's frame)? Nowhere else is picked.
 */
function fromOrbit(
  B: Body,
  s: { t: number; r: Vec3; v: Vec3 },
  td: number,
  push: Push,
  share: number,
  ground: (pf: Vec3) => number,
  stable: (d: Vec3) => boolean,
): (Suborbital & { to: Vec3 }) | string {
  const o = propagate(s.r, s.v, td - s.t, B.mu);
  const orbit = elements(o.r, o.v, B.mu);
  const half = Math.PI * Math.sqrt(orbit.a ** 3 / B.mu);
  const fall = fallOf(
    B.mu / dot(o.r, o.r),
    len(o.v),
    (push.F / push.m0) * share,
  );
  let rough = false; // it could come down, but nowhere that it stands
  for (const times of LOW_POINTS) {
    const low = times * fall;
    // The highest ground under the last quarter of the way to the low point, where it will be then.
    let high = 0;
    for (let i = 0; i <= 24; i++) {
      const at = propagate(o.r, o.v, half * (0.6 + (0.6 * i) / 24), B.mu);
      const d = norm(atBody(B, td + half, at.r));
      high = Math.max(high, ground(scale(d, B.radius)));
    }
    const rp = B.radius + high + low;
    // Against the way it goes, as much as puts the low point there.
    let a = 0;
    let b = len(o.v) * 0.9;
    for (let n = 0; n < 40; n++) {
      const m = (a + b) / 2;
      const pe = elements(o.r, scale(o.v, 1 - m / len(o.v)), B.mu).periapsis;
      if (pe > rp) a = m;
      else b = m;
    }
    const burn = lowering(B, s, td, push, (a + b) / 2, (v) =>
      scale(norm(v), -1),
    );
    if (!burn) return "Too soon to burn";
    const tp = burn.c0 + timeToPeAp(burn.x.r, burn.x.v, B.mu).toPe;
    const got = braking(
      B,
      burn,
      tp,
      Array.from({ length: 14 }, (_, i) => -(i + 1) / 10),
      push,
      share,
      ground,
      stable,
    );
    if (got.flight) return { ...got.flight, top: low };
    rough ||= got.rough;
  }
  return rough ? "Too steep there" : NO_WAY;
}

/** How long Land waits at most for a pass over a place, s; and it looks no further than one turn of the world if there is one in that. */
const WAITS = 12 * 3600;
export const waits = (B: Body) => Math.min(Math.abs(B.rotationPeriod), WAITS);
/** The pass after (1) or before (-1) the one whose burn is at that time. */
export interface Other {
  than: number;
  step: number;
}
/** m/s that Land spends unasked: on an earlier pass over the cheapest; and on a place over a landing anywhere, whatever share of it that is. */
export const HASTE = 50;
/** Of a turn about the world, how far from the burn the place may be: where a push sideways still moves the way over the ground. rad. */
const ROUND_TO = [(60 * Math.PI) / 180, (175 * Math.PI) / 180];
/** Times of an orbit looked at for the burn, times the arc may take, and passes worked out in full before it gives up. */
const LOOKS = 90;
const TIMES = 12;
const TRIES = 6;
/** Of the way a braking covers, how far before the place the low point is put, tried one after another. */
const RUN_INS = [1, 1.5, 2.2];

/**
 * A landing from orbit at `to` (turning world's frame), a world without air: one burn that lowers the orbit and tilts it
 * at once, so that its low point comes the way a braking covers before the place, when the world has turned the place there.
 * The first pass from time td on that costs little more than the cheapest one. has: m/s aboard; if no way takes less, the
 * cheapest there is.
 */
function toPlace(
  B: Body,
  s: { t: number; r: Vec3; v: Vec3 },
  td: number,
  push: Push,
  share: number,
  ground: (pf: Vec3) => number,
  to: Vec3,
  has: number,
  until: number,
  other?: Other,
):
  | { flight: Suborbital & { to: Vec3 }; earlier: boolean; later: boolean }
  | string {
  const orbit = elements(s.r, s.v, B.mu);
  const round = 2 * Math.PI * Math.sqrt(orbit.a ** 3 / B.mu);
  const about = cross(s.r, s.v);
  const acc = (push.F / push.m0) * share;
  const v0 = Math.sqrt(B.mu / len(to));
  const run = (v0 * v0) / acc / 2; // m covered while braking
  const fall = fallOf(B.mu / dot(to, to), v0, acc);
  /** The arc from the orbit at td whose low point is rp from the middle and `ahead` m short of the place: the cheapest, where the turning world offers several. */
  const arc = (td: number, rp: number, ahead: number) => {
    const o = propagate(s.r, s.v, td - s.t, B.mu);
    const r1 = len(o.r);
    const u = norm(o.r);
    /** If it took tof: where the place would be, so the arc there, and how long that arc does take. */
    const taking = (tof: number) => {
      const place = norm(atWorld(B, td + tof + (2 * ahead) / v0, to));
      const h = cross(o.r, place);
      if (dot(h, about) <= 0) return null;
      const far = Math.acos(Math.max(-1, Math.min(1, dot(u, place))));
      if (far < ROUND_TO[0] || far > ROUND_TO[1]) return null;
      const w = far - ahead / rp;
      // An orbit through both, lowest at the second.
      const e = (r1 - rp) / (rp - r1 * Math.cos(w));
      if (!(e >= 0 && e < 0.97) || w < 0.5) return null;
      const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(w / 2));
      return {
        h,
        w,
        e,
        tof: (E - e * Math.sin(E)) * Math.sqrt((rp / (1 - e)) ** 3 / B.mu),
      };
    };
    const made = (x: NonNullable<ReturnType<typeof taking>>) => {
      const { h, w, e } = x;
      const on = norm(cross(h, u));
      const k1 = Math.sqrt(B.mu / (rp * (1 + e)));
      const v = add(
        scale(u, -k1 * e * Math.sin(w)),
        scale(on, k1 * (1 + e * Math.cos(w))),
      );
      const low = add(scale(u, rp * Math.cos(w)), scale(on, rp * Math.sin(w)));
      const over = scale(norm(cross(h, low)), k1 * (1 + e));
      const D = sub(v, o.v);
      const speed = len(sub(over, surfaceVelocity(B, low)));
      return { td, h, low, tp: td + x.tof, D, dv: len(D) + speed };
    };
    let best: ReturnType<typeof made> | null = null;
    // Between two times of which one is too short and the next too long lies the right one.
    let was: { tof: number; off: number } | null = null;
    for (let i = 1; i <= TIMES; i++) {
      const tof = (i / TIMES) * round;
      const x = taking(tof);
      const off = x && x.tof - tof;
      if (x && was && off! <= 0 && was.off > 0) {
        let lo = was.tof;
        let hi = tof;
        let at: typeof x | null = x;
        for (let k = 0; k < 14 && at; k++) {
          const m = (lo + hi) / 2;
          at = taking(m);
          if (at && at.tof > m) lo = m;
          else hi = m;
        }
        const got = at && made(at);
        if (got && (!best || got.dv < best.dv)) best = got;
      }
      was = x && { tof, off: off! };
    }
    return best;
  };
  // The highest ground round the place, as far as it brakes over.
  const up = norm(to);
  const a = norm(cross(Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], up));
  const b = cross(up, a);
  let high = len(to) - B.radius;
  for (let i = 0; i < 60; i++) {
    const m = (run * 1.5 * (1 + Math.floor(i / 12))) / 5 / B.radius;
    const c = (i % 12) * (Math.PI / 6);
    const d = add(
      up,
      add(scale(a, m * Math.cos(c)), scale(b, m * Math.sin(c))),
    );
    high = Math.max(high, ground(scale(norm(d), B.radius)));
  }
  // The best moment of each time over: cheaper than all within half an orbit of it.
  const rp = B.radius + high + fall;
  const passes: { td: number; dv: number }[] = [];
  for (let t = td; t < until; t += round / LOOKS) {
    const x = arc(t, rp, run);
    const last = passes[passes.length - 1];
    if (!x) continue;
    if (!last || t - last.td > round / 2) passes.push(x);
    else if (x.dv < last.dv) passes[passes.length - 1] = x;
  }
  const least = Math.min(...passes.map((x) => x.dv));
  const good = passes.filter((x) => x.dv <= least + HASTE);
  const next = (x: { td: number }, of: number, step: number) =>
    (x.td - of) * step > round / 3;
  const wanted = other
    ? good.filter((x) => next(x, other.than, other.step))
    : good;
  if (other && other.step < 0) wanted.reverse();
  // The first few of them; and, for want of fuel, the cheapest.
  const tries = wanted.slice(0, TRIES);
  const cheap = [...(other ? wanted : passes)].sort((p, q) => p.dv - q.dv);
  tries.push(...cheap.slice(0, 3).filter((x) => !tries.includes(x)));
  let short: (Suborbital & { to: Vec3 }) | null = null;
  for (const pass of tries) {
    let best: (Suborbital & { to: Vec3 }) | null = null;
    for (const times of LOW_POINTS) {
      const low = times * fall;
      for (const runs of RUN_INS) {
        const x = arc(pass.td, B.radius + high + low, run * runs);
        if (!x) continue;
        // The burn takes its time: what that puts off is made good in it.
        let D = x.D;
        let burn: ReturnType<typeof lowering> = null;
        for (let k = 0; k < 4; k++) {
          const nose = norm(D);
          burn = lowering(B, s, x.td, push, len(D), () => nose);
          const go =
            burn && lambert(burn.x.r, x.low, x.tp - burn.c0, B.mu, x.h);
          if (!burn || !go) break;
          if (k < 3) D = add(D, sub(go.v1, burn.x.v));
        }
        if (!burn) continue;
        const { flight } = braking(
          B,
          burn,
          x.tp,
          Array.from({ length: 17 }, (_, i) => (i - 10) / 10),
          push,
          share,
          ground,
          () => true,
          to,
        );
        if (flight && (!best || flight.dv < best.dv))
          best = { ...flight, top: low };
      }
      if (best) break;
    }
    if (best && withSpare(best.dv) <= has)
      return {
        flight: best,
        earlier: good.some((x) => next(x, pass.td, -1)),
        later: good.some((x) => next(x, pass.td, 1)),
      };
    if (best && (!short || best.dv < short.dv)) short = best;
  }
  return short ? { flight: short, earlier: false, later: false } : NO_WAY;
}

/** A way down from orbit. braking: no air, the whole flight. air: one burn into it, and what the forecast makes of the way under parachutes. */
export type LandingPlan =
  /** extra: m/s over a landing anywhere from the same orbit (null: there is none). until: the latest burn looked at. earlier, later: there is another pass over the place aimed at. */
  | {
      kind: "braking";
      flight: Suborbital & { to: Vec3 };
      extra: number | null;
      until: number;
      earlier: boolean;
      later: boolean;
    }
  | { kind: "air"; t: number; dv: number; verdict: Landing }
  /** There is a way, but not the fuel for it: by, m/s. */
  | { kind: "short"; by: number };
/**
 * The worlds Land is offered on, by number. A world is added when its descent has been proven, flown down there by ships weak
 * and strong, from low and high orbits. Not yet in it: Pyra, where most ships find no way down; Pax, where so small a burn
 * leaves the low point too far off now and then; Rime, where a capsule comes down as fast as it can take; Ochre, whose air is
 * too thin for parachutes alone; and Umbra, whose air holds nothing up.
 */
const PROVEN = new Set([
  SELENE.id,
  CINDER.id,
  9, // Lumen
  10, // Pulvis
  11, // Scoria
  12, // Ignis
  13, // Glacies
  17, // Errant
  19, // Gelu
  20, // Frigus
  21, // Nix
  numberOf("farther.ember"),
  // Through air, under parachutes:
  TELLUS.id,
  NIMBUS.id,
  14, // Thalassa
  15, // Nebula
  numberOf("farther.verda"),
]);
export const landable = (body: number) => PROVEN.has(body);
/**
 * Of what a landing from orbit is planned to take, how much more has to be aboard: it steers back to its plan and hangs over
 * the ground a while at the end. Flown, the weakest engines that can hold a ship up spent up to 18% more than planned.
 */
const SPARE = 0.2;
/** m/s to have aboard for what a landing from orbit still takes. */
export const withSpare = (dv: number) => dv * (1 + SPARE);
/** Of the air's height, the low points tried, gentlest first. */
const IN_AIR = [0.6, 0.4, 0.2];
/** Of the speed it may touch down at, the most a way is planned with: it may well come down a little faster than foretold. */
const SURELY = 0.85;
/** Burn times tried round the orbit, to come down near a spot. */
const ROUND = 12;

/**
 * How this ship gets down to a world with ground, from this orbit: a pure function of the world, the orbit, the ship and
 * (if one is wanted) the spot, a unit direction in the turning world's frame. td: the soonest the first burn may be, or
 * without a spot when it is; until: the latest, over a spot (left out: as long as Land waits). A string says why there is no way.
 */
export function landingPlan(
  B: Body,
  s: { t: number; r: Vec3; v: Vec3 },
  td: number,
  ship: Lander,
  ground: (pf: Vec3) => number,
  to?: Vec3,
  until?: number,
  other?: Other,
): LandingPlan | string {
  const orbit = elements(s.r, s.v, B.mu);
  const top = B.atmosphere?.top ?? 0;
  if (!(orbit.e < 1) || orbit.periapsis < B.radius + top)
    return "It has to be in an orbit first";
  const now = ship.stages[0];
  const e = now.engine;
  if (!B.atmosphere) {
    if (!e) return "It needs an engine that can throttle";
    if (now.turns !== "all")
      return "Nothing turns it without its engine: it needs reaction wheels or RCS";
    const push = { F: e.F, mdot: e.mdot, m0: now.mass };
    const o = propagate(s.r, s.v, td - s.t, B.mu);
    const share = orbitShare(B, o.r, push);
    if (!((e.F / now.mass) * share > (1.2 * B.mu) / dot(o.r, o.r)))
      return "Its engines are too weak to hold it up";
    if (!(orbit.e < 0.6)) return "It has to be in an orbit first";
    const stands = easily(now);
    if (to && slopeAt(B, norm(to)) > stands) return "Too steep there";
    const free = () =>
      fromOrbit(
        B,
        s,
        td,
        push,
        share,
        ground,
        (d) => Math.max(steep(B, d), slopeAt(B, d)) <= stands,
      );
    let end = until ?? td + waits(B);
    const over = (to: Vec3) =>
      toPlace(
        B,
        s,
        td,
        push,
        share,
        ground,
        scale(to, B.radius + ground(scale(to, B.radius))),
        e.dv,
        end,
        other,
      );
    let got = to ? over(to) : free();
    if (to && got === NO_WAY && until === undefined) {
      end = td + WAITS;
      got = over(to);
    }
    if (typeof got === "string") return got;
    const plan =
      "flight" in got ? got : { flight: got, earlier: true, later: true };
    const by = withSpare(plan.flight.dv) - e.dv;
    if (by > 0) return { kind: "short", by };
    const any = to ? free() : plan.flight;
    const extra = typeof any === "string" ? null : plan.flight.dv - any.dv;
    return { kind: "braking", ...plan, extra, until: end };
  }
  const T = 2 * Math.PI * Math.sqrt(orbit.a ** 3 / B.mu);
  let last = "No way down that it survives";
  // Under parachutes only: how it brakes on its engines through air, and where that ends, the forecast has far wrong.
  // At home the capsule comes down alone. Anywhere else a ship with legs comes down whole, or its crew would not get away again.
  const whole =
    B.id !== TELLUS.id && ship.stages.some((x) => x.stands === "legs");
  const ways = whole ? [now] : ship.stages;
  for (const low of IN_AIR) {
    let best: { t: number; dv: number; verdict: Landing; far: number } | null =
      null;
    for (let k = 0; k < (to ? ROUND : 1); k++) {
      const t = td + (k / ROUND) * T;
      const o = propagate(s.r, s.v, t - s.t, B.mu);
      let a = 0;
      let b = len(o.v) * 0.9;
      for (let n = 0; n < 40; n++) {
        const m = (a + b) / 2;
        const pe = elements(o.r, scale(o.v, 1 - m / len(o.v)), B.mu).periapsis;
        if (pe > B.radius + top * low) a = m;
        else b = m;
      }
      const dv = (a + b) / 2;
      if (!e || dv > e.dv) return "Not enough fuel to come out of orbit";
      const left = spent({ ...ship, stages: ways }, dv);
      const verdict = judgeLanding(
        {
          ...left,
          stages: left.stages.map((x) => ({ ...x, engine: null })),
        },
        {
          body: B.id,
          r0: o.r,
          v0: scale(o.v, 1 - dv / len(o.v)),
          t0: t,
          t1: t + T,
        },
        t,
      );
      if (!verdict) continue;
      if (verdict.kind === "impact") {
        last = verdict.text;
        continue;
      }
      const { speed, safe } = verdict.margins.touchdown;
      if (speed > SURELY * safe) continue;
      const far = to ? len(sub(verdict.spot, to)) : 0;
      if (!best || far < best.far) best = { t, dv, verdict, far };
    }
    if (best)
      return { kind: "air", t: best.t, dv: best.dv, verdict: best.verdict };
  }
  return last;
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
/** Where the plan has it at time t. After its end: over its place, which turns with the world, sinking slowly until there is ground. */
function plannedAt(B: Body, f: Suborbital, t: number): Along {
  const { at } = f;
  const last = at[at.length - 1];
  if (t >= last.t) {
    const o = still(B, atBody(B, last.t, last.r), t);
    return {
      ...last,
      t,
      r: sub(o.r, scale(o.up, 0.5 * (t - last.t))),
      v: sub(o.v, scale(o.up, 0.5)),
      nose: o.up,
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
export function order(B: Body, f: Suborbital, s: Flown): Order {
  const leg = s.t < f.leave.t1 ? "leave" : s.t < f.land.t0 ? "coast" : "land";
  // In orbit, waiting for its moment: nose already the way it will burn.
  if (f.orbit && s.t < f.leave.t0)
    return { leg, dir: f.at[0].nose, throttle: 0, dv: f.leave.dv };
  const first = f.at.find((x) => x.t >= f.land.t0 - 1e-6 && x.a)!;
  if (leg === "coast")
    return { leg, dir: first.nose, throttle: 0, dv: f.land.dv };
  const p = plannedAt(B, f, s.t);
  const want = add(
    scale(p.nose, p.a),
    add(scale(sub(p.r, s.r), 0.12), scale(sub(p.v, s.v), 0.7)),
  );
  const up = norm(s.r);
  const tilt = Math.acos(Math.max(-1, Math.min(1, dot(p.nose, up)))) + 0.2;
  // Never head down but where the plan is, and near the ground never much further from upright than planned.
  const low =
    s.t > f.arrive - 15 || (!f.orbit && s.t < f.leave.t0 + 4)
      ? Math.cos(Math.min(1.4, tilt))
      : Math.min(0.05, Math.cos(Math.min(Math.PI, tilt)));
  const least = low > 0 ? 0.1 : -Infinity;
  const along = Math.max(dot(want, up), least);
  const side = sub(want, scale(up, dot(want, up)));
  const across = Math.max(len(side), 1e-9);
  const lean = Math.sqrt(1 - low * low);
  const dir =
    along >= (low * across) / lean
      ? norm(add(scale(up, along), side))
      : add(scale(up, low), scale(side, lean / across));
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
/** Its legs are out this many times as long before it is down as they take: time to see it, and before the card warns that they are folded. */
const LEGS_EARLY = 20;
/** Is it time for whoever flies it to lower the legs? takes: s they need. */
export const legsDue = (f: Suborbital, t: number, takes: number) =>
  t > f.land.t0 && f.arrive - t < LEGS_EARLY * takes;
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
/** Down from orbit there is all the orbit's speed to lose: on a small world three and a half times its pull is too gentle. */
const BRAKES = 4; // m/s², at least
const orbitShare = (B: Body, at: Vec3, push: Push) =>
  Math.min(
    0.85,
    (Math.max((3.5 * B.mu) / dot(at, at), BRAKES) * push.m0) / push.F,
  );
/** Its landing planned again, as landAgain. */
export const landToFly = (
  B: Body,
  f: Suborbital,
  s: { t: number; r: Vec3; v: Vec3 },
  to: Vec3,
  push: Push,
  ground: (pf: Vec3) => number,
) =>
  landAgain(
    B,
    f,
    s,
    to,
    push,
    ground,
    (f.orbit ? orbitShare(B, to, push) : shareOf(B, to, push)) * 1.06,
  );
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
