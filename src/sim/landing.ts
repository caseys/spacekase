import { airLimit, asBlow, difficulty, lands, takes } from "./difficulty";
import {
  BODIES,
  density,
  atmospheres,
  soundSpeed,
  stoppedAt,
  surfaceVelocity,
  type Body,
} from "./bodies";
import { propagate, timeToRadius } from "./kepler";
import { dragOf } from "./aero";
import { byLoad, withPilot } from "./landingLimits";
import { inAir } from "../vessel/curve";
import {
  MAX_TILT_LEGS,
  T_AMBIENT,
  FUMES,
  airHeat,
  CHUTE_FULL,
  CHUTE_LEAST,
  CHUTE_REEFED,
  chuteAge,
  chuteLoad,
  chuteOpen,
  ablated,
  ABLATOR_LOW,
  CHAR_C,
  skinAfter,
} from "./limits";
import { MAX_HEIGHT, groundHeight, surfaceNormal } from "../terrain/height";
import { add, dot, len, norm, scale, sub, type Vec3 } from "./vec";
import { atBody } from "./axis";

/**
 * Can this ship land where its path meets the ground? A rough answer, with its margins, ahead of time. Nothing here knows
 * the page or the part catalogue: the ship comes as numbers (src/vessel/lander.ts), so any other code can ask, about a
 * ship nobody is flying too.
 *
 * It flies the way down once for each way the ship could go (as it is, or after dropping its next stages): falling tail
 * first with the parachutes opened as soon as they hold, then braking at full thrust against the speed over the ground,
 * as late as still works. Steps, not a formula: the usual ones (as in kOS-Hoverslam and SuicideBurnAutopilot, both MIT)
 * leave out air, staging or the round planet.
 */

/** The ship after `k` stage events: what it weighs, how it falls, what slows it and what it stands on. */
export interface LanderStage {
  k: number;
  mass: number; // kg, with all it has left
  cdA: number; // m², tail first, without parachutes
  wave?: readonly number[]; // faster, times that (waveDrag)
  /** Thrust in vacuum and at the home planet's sea level, N; kg/s; and for how long, s, and m/s of it. Null: nothing it can throttle. */
  engine: {
    F: number;
    FSL: number;
    mdot: number;
    burn: number;
    dv: number;
  } | null;
  /** open: 0 packed .. 1; half: how far open it is reefed; fullAt: m over the ground above which it stays so */
  chutes: {
    cdA: number;
    maxQ: number;
    open: number;
    half?: number;
    fullAt?: number;
  }[];
  dry: boolean; // has an engine it could use, and nothing left for it
  torn: boolean; // had a parachute, and lost it
  soft?: number; // a survival pod: it takes this, m/s, on water too
  top: { limit: number; rn: number };
  /** left: kg/m² of ablator on it now, of `full` when new; bare: what it takes once that is gone. Without `left` it has none. */
  tail: {
    limit: number;
    rn: number;
    shield: boolean;
    left?: number;
    full?: number;
    bare?: number;
  };
  stands: "legs" | "capsule" | "bare";
  safe: number; // m/s
  /** m/s that what it stands on takes by itself, before the difficulty and the ground have their say (on legs: as `safe`). */
  own: number;
  /** The same on water, which strikes the hull, legs or none (landingLimits.ts splashLimits). edge: what its pilot adds. */
  water: { own: number; safe: number; edge?: number };
  tip: number; // deg of slope it stays upright on
  turns: "all" | "engine" | "none"; // what can point it: wheels, RCS or fins; only its engine's gimbal; nothing
}
export interface Lander {
  stages: LanderStage[]; // the first is the ship as it is
  hot: { top: number; tail: number }; // K, now
  crew: boolean;
  aboard: boolean; // somebody in it; somebody or a probe core
  sas: boolean; // a computer that works
  gear: boolean; // its legs are down
  power: {
    charge: number;
    net: number;
    dead: boolean;
    back: number | null;
  } | null; // Wh, and W more used than made; h until a flat battery has enough again (null: never); null: needs none
}
/** A stretch of path (a Patch) that ends on the ground, or goes low enough through the air for that to bring it down. */
export interface PathEnd {
  body: number;
  r0: Vec3;
  v0: Vec3;
  t0: number;
  t1: number;
}

/** The most it can lean, or the ground slope, and it still stands, degrees. */
export const steepest = (x: Pick<LanderStage, "stands" | "tip">) =>
  x.stands === "capsule"
    ? 90
    : Math.min(x.tip, x.stands === "legs" ? MAX_TILT_LEGS : x.tip);
/** The steepest ground it stands on with something in hand, degrees. */
export const easily = (x: Pick<LanderStage, "stands" | "tip">) =>
  0.75 * steepest(x);

export type Lacks =
  | "control"
  | "power"
  | "turn"
  | "brake"
  | "fuel"
  | "thrust"
  | "late"
  | "heat"
  | "chute"
  | "legs"
  | "slope"
  | "hard";
export interface Margins {
  fuel: { need: number; left: number } | null; // m/s to stop and set it down, and m/s aboard that can be used for it; null: lands without the engine
  power: { need: number; left: number } | null; // h until it is down, and h the battery lasts
  chute: number | null; // m above the ground where its packed parachutes first hold
  heat: { peak: number; limit: number } | null; // K, of the end nearest its limit; null: no air
  load: { q: number; g: number }; // most wind (Pa) and push (g) on the way
  touchdown: { speed: number; safe: number; cost?: string }; // m/s; cost: what a harder one than is safe does to it
  slope: { deg: number; most: number } | null; // null: water
  control: "full" | "hand" | "none";
}
export interface Landing {
  kind: "landing" | "tight" | "impact";
  lacks: Lacks | null; // what is missing most, or what is tight
  why: string; // the same in a few words: "40 m/s to spare", "no legs"; empty: nothing is
  text: string; // "Landing", "Landing, tight: 40 m/s to spare", "Impact: no legs"
  body: number;
  t: number; // world time it is down
  brakeAt: number | null; // world time braking has to have begun by; null: it needs none, or it's no use
  /** It is down only by braking now with the nose held above retrograde: tail first against its speed, it hits. */ noseUp: boolean;
  stage: number; // stage events fired by the time it lands
  water: boolean;
  /** Where it comes down: a unit direction in the turning world's frame. */
  spot: Vec3;
  margins: Margins;
}

const SLACK = 0.03;
const SETTLE = 10; // nobody brakes perfectly: this share more of the braking, and so many seconds of hanging in the air to set it down
const TIGHT = 0.12;
const HOVER = 6; // a landing wants as much again over that, or it is tight
const ROOM = 4; // s of falling: braking ends that far above the ground, to come upright and look for a place
const LATE = 2_000; // m: parachutes that can't open above that leave little time
const HOT = 0.92; // of the way to the limit
const G = 9.81;

interface Fall {
  t: number;
  r: Vec3;
  v: Vec3;
  /** s its packed parachutes have been open */ open: number | null;
  /** by parachute, when it came under its fullAt and began to fill: only for those that have one */ low?: number[];
}
interface Coast {
  path: Fall[];
  down: Fall;
  speed: number;
  peak: { top: number; tail: number };
  q: number;
  g: number;
  /** m above the ground its parachutes open at the earliest */ opens:
    number | null;
  /** when an end of it passed its limit */ burnt: number | null;
  /** kg/m² of ablator its tail has left once down (0 without any) */ left: number;
  /** the most its tail came to of what it took then: of less, once its ablator was gone */ tail: number;
  chuteLate: boolean;
  /** it goes by: the air doesn't hold it */ past: boolean;
}

/** What its tail takes, K, with `left` kg/m² of ablator on it: once that is gone, only what is behind it does (skin.ts, faceLimit). */
const tailTakes = (s: LanderStage, left: number | undefined) =>
  s.tail.left !== undefined && !left ? s.tail.bare! : s.tail.limit;

const along = (a: Fall, b: Fall, t: number): Fall => {
  const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  return {
    t,
    r: add(a.r, scale(sub(b.r, a.r), u)),
    v: add(a.v, scale(sub(b.v, a.v), u)),
    open: a.open === null ? null : a.open + t - a.t,
    low: a.low,
  };
};
const ground = (B: Body, r: Vec3, t: number) => {
  const h = groundHeight(B.id, norm(atBody(B, t, r)), B.radius);
  return B.ocean ? Math.max(0, h) : h;
};
const height = (B: Body, r: Vec3, t: number) =>
  len(r) - B.radius - ground(B, r, t);
/** At the ground or under it; the ground is only looked up where there can be any. */
const hits = (B: Body, r: Vec3, t: number) =>
  len(r) < B.radius + MAX_HEIGHT[B.id] + 20 && height(B, r, t) <= 0;
const over = (B: Body, r: Vec3, v: Vec3) => sub(v, surfaceVelocity(B, r));
/**
 * m² of open canopy: what is open already counts as all the way open. One that fills only under a height (fullAt) is reefed
 * above it, and takes as long to fill from there as in the flight (chutes.ts).
 */
function canopies(B: Body, s: LanderStage, f: Fall) {
  let h: number | undefined;
  return s.chutes.reduce((A, c, i) => {
    const out = c.open > 0 || f.open !== null;
    if (c.fullAt === undefined || !out)
      return (
        A +
        c.cdA *
          (c.open > 0 ? 1 : f.open === null ? 0 : chuteOpen(f.open, c.half))
      );
    const half = c.half ?? CHUTE_LEAST;
    h ??= height(B, f.r, f.t);
    if (h > c.fullAt) return A + c.cdA * half;
    // (one that was filling already goes on from as far as it had got)
    if (f.low?.[i] === undefined) {
      // (a list of its own from here on: another fall worked out from an earlier point keeps its own)
      f.low = [...(f.low ?? [])];
      // (just opened, it is reefed for its first seconds here too)
      f.low[i] =
        c.open > 0
          ? f.t - Math.max(0, chuteAge(c.open, half) - CHUTE_REEFED)
          : f.t + Math.max(0, CHUTE_REEFED - (f.open ?? 0));
    }
    return A + c.cdA * chuteOpen(CHUTE_REEFED + f.t - f.low[i], half);
  }, 0);
}

/** Drag of the ship and `chutes` m² of canopy, N for each m/s (dragOf). */
const heldBy = (
  B: Body,
  alt: number,
  v: number,
  s: Pick<LanderStage, "cdA" | "wave">,
  chutes: number,
  air: { rho?: number; sound?: number } = {},
) =>
  dragOf(B, alt, v, s.cdA, s.wave, air) +
  (chutes && dragOf(B, alt, v, chutes, null, air));
/** Pull of the planet, the air and the engine (N, against the speed over the ground), m/s². */
function pull(
  B: Body,
  r: Vec3,
  v: Vec3,
  m: number,
  cdA: number,
  chutes: number,
  F: number,
  wave?: readonly number[],
  aim?: Vec3, // where the engine pushes; without one, against the speed over the ground
): Vec3 {
  const d = len(r);
  const g = scale(r, -B.mu / (d * d * d));
  const rho = density(B, d - B.radius);
  if (rho <= 0 && !F) return g;
  const vs = over(B, r, v);
  const s = len(vs);
  if (s < 1e-3) return F ? add(g, scale(r, F / m / d)) : g;
  const held = heldBy(B, d - B.radius, s, { cdA, wave }, chutes, { rho });
  const air = scale(vs, -(held + (aim ? 0 : F / s)) / m);
  return add(aim ? add(g, scale(aim, F / m)) : g, air);
}
function step(
  B: Body,
  f: Fall,
  dt: number,
  m: number,
  cdA: number,
  chutes: number,
  F: number,
  wave?: readonly number[],
  aim?: Vec3,
): Fall {
  const a = pull(B, f.r, f.v, m, cdA, chutes, F, wave, aim);
  const v = add(f.v, scale(a, dt / 2));
  const r = add(f.r, scale(f.v, dt / 2));
  const b = pull(B, r, v, m, cdA, chutes, F, wave, aim);
  return {
    t: f.t + dt,
    r: add(f.r, scale(v, dt)),
    v: add(f.v, scale(b, dt)),
    open: f.open === null ? null : f.open + dt,
    low: f.low,
  };
}

/**
 * kg/m³: a parachute is opened in air at least as thick as this (about 14 km up at home), or, if that is less, as the air at the ground
 * under it ÷ e: a scale height over it, also where that ground is high and its air thin.
 */
const CHUTE_AIR = 0.14;
/** Of the wind that tears a parachute, the most it is opened in. */
export const CHUTE_SPARE = 0.9;
/** m/s that `load` kg on each m² of drag sink at. */
const sinksAt = (b: Body, height: number, load: number, rho: number) =>
  Math.sqrt((2 * load * b.mu) / ((b.radius + height) ** 2 * rho));
/**
 * Is the air there, over ground so high, one to open parachutes in, wind aside? load: kg on each m² of drag with all of them open: air so thin that it
 * would still sink faster than sound, as on Umbra, holds nothing.
 */
export function opensIn(
  b: Body,
  height: number,
  ground: () => number,
  load: number,
): boolean {
  const rho = density(b, height);
  if (rho >= CHUTE_AIR) return true;
  // (no ground's is less than that of the highest: only from there on is it looked up)
  return (
    rho >= density(b, MAX_HEIGHT[b.id]) / Math.E &&
    rho >= density(b, ground()) / Math.E &&
    sinksAt(b, height, load, rho) < soundSpeed(b, height)
  );
}

/** Would the packed parachutes hold, opened now? */
function holds(B: Body, s: LanderStage, f: Fall): boolean {
  const packed = s.chutes.filter((c) => !(c.open > 0));
  const most = CHUTE_SPARE * Math.min(...packed.map((c) => c.maxQ));
  const alt = len(f.r) - B.radius;
  const rho = density(B, alt);
  const g = B.mu / dot(f.r, f.r);
  const sound = soundSpeed(B, alt);
  let v = len(over(B, f.r, f.v));
  if (0.5 * rho * v * v * chuteLoad(0) > most) return false;
  for (let t = 0; t < CHUTE_FULL; t += 0.1) {
    const q = 0.5 * rho * v * v;
    const open = packed.map((c) => chuteOpen(t, c.half));
    if (open.some((x) => q * chuteLoad(x) > most)) return false;
    const Ax = packed.reduce((a, c, i) => a + c.cdA * open[i], 0);
    const held = heldBy(B, alt, v, s, Ax, { rho, sound });
    v = Math.max(0, v + (g - (held * v) / s.mass) * 0.1);
  }
  return true;
}

/** The whole way down with the engine off. */
function coast(
  B: Body,
  s: LanderStage,
  from: PathEnd,
  now: number,
  hot: Lander["hot"],
): Coast {
  const t0 = Math.max(now, from.t0);
  const top = B.atmosphere ? B.radius + B.atmosphere.top : 0;
  const at = (t: number): Fall => ({
    t,
    ...propagate(from.r0, from.v0, t - from.t0, B.mu),
    open: null,
  });
  const start = at(t0);
  const path: Fall[] = [start];
  const out: Coast = {
    path,
    down: start,
    speed: 0,
    peak: { top: hot.top, tail: hot.tail },
    q: 0,
    g: 0,
    opens: null,
    burnt: null,
    left: s.tail.left ?? 0,
    tail: (hot.tail - T_AMBIENT) / (tailTakes(s, s.tail.left) - T_AMBIENT),
    chuteLate: false,
    past: false,
  };
  // Above the air it is an orbit: no steps needed.
  const tIn = !top
    ? from.t1
    : len(start.r) <= top
      ? t0
      : Math.min(
          from.t1,
          t0 + (timeToRadius(start.r, start.v, B.mu, top) ?? Infinity),
        );
  const n = Math.min(60, Math.ceil((tIn - t0) / 2));
  for (let i = 1; i <= n; i++) path.push(at(t0 + ((tIn - t0) * i) / n));
  let f = path[path.length - 1];
  if (top) {
    let [hTop, hTail] =
      t0 < tIn - 30 ? [T_AMBIENT, T_AMBIENT] : [hot.top, hot.tail];
    const packed = s.chutes.some((c) => !(c.open > 0));
    const wide = s.chutes.reduce((a, c) => a + c.cdA, 0);
    const thick = (alt: number) =>
      opensIn(B, alt, () => ground(B, f.r, f.t), s.mass / (s.cdA + wide));
    for (let i = 0; i < 6000; i++) {
      const alt = len(f.r) - B.radius;
      const rho = density(B, alt);
      const v = len(over(B, f.r, f.v));
      const q = 0.5 * rho * v * v;
      const sound = soundSpeed(B, alt);
      const mach = v / sound;
      if (
        packed &&
        f.open === null &&
        i % 4 === 0 &&
        thick(alt) &&
        holds(B, s, f)
      ) {
        f.open = 0;
        out.opens = height(B, f.r, f.t);
      }
      const chutes = canopies(B, s, f);
      const a = (heldBy(B, alt, v, s, chutes, { rho, sound }) * v) / s.mass;
      // Under an open canopy it sinks as fast as the air lets it: long steps, down over the turning ground.
      // (one that is filling under its fullAt slows the ship as it goes: short steps till it is full)
      const fills = s.chutes.some(
        (c, k) =>
          c.fullAt !== undefined &&
          f.low?.[k] !== undefined &&
          f.t - f.low[k] <= CHUTE_FULL - CHUTE_REEFED,
      );
      const sink =
        chutes && !fills && (f.open === null || f.open > 10)
          ? sinksAt(B, alt, s.mass / (s.cdA + chutes), rho)
          : 0;
      // (slower than that it is still falling faster: step by step)
      if (sink && v < 1.5 * sink && v > 0.9 * sink) {
        const up = norm(f.r);
        const h = Math.max(1, height(B, f.r, f.t));
        // (and no step goes past the height where one begins to fill)
        const above = Math.min(
          ...s.chutes.flatMap((c, k) =>
            c.fullAt !== undefined && f.low?.[k] === undefined
              ? [h - c.fullAt]
              : [],
          ),
          Infinity,
        );
        const dt = Math.min(
          Math.max(1, Math.min(20, h / sink / 4)),
          Math.max(0.05, above / sink),
        );
        const go = add(surfaceVelocity(B, f.r), scale(up, -sink));
        const b: Fall = {
          t: f.t + dt,
          r: add(f.r, scale(go, dt)),
          v: go,
          open: f.open === null ? null : f.open + dt,
          low: f.low,
        };
        path.push(b);
        if (hits(B, b.r, b.t)) {
          f = cross(B, f, b);
          path[path.length - 1] = f;
          break;
        }
        f = b;
        continue;
      }
      // Short steps where it slows hard; long ones under an open canopy or high up.
      const dt = Math.max(
        0.05,
        Math.min(rho < 0.02 ? 1 : 0.5, (0.08 * v) / Math.max(a, 1)),
      );
      const q1 = airHeat(v, rho, s.tail.rn, B.atmosphere?.heats);
      const stopped = stoppedAt(B, T_AMBIENT, mach);
      // As the flight has it (skin.ts): the charred face of an ablator, which is used up.
      hTail = skinAfter(
        hTail,
        q1,
        stopped,
        dt,
        undefined,
        out.left > 0 ? CHAR_C : undefined,
      );
      if (out.left > 0)
        out.left = Math.max(0, out.left - ablated(hTail, q1, dt));
      hTop = skinAfter(hTop, 0.05 * q1, stopped, dt);
      out.peak.top = Math.max(out.peak.top, hTop);
      out.peak.tail = Math.max(out.peak.tail, hTail);
      const takes = tailTakes(s, out.left);
      out.tail = Math.max(out.tail, (hTail - T_AMBIENT) / (takes - T_AMBIENT));
      if (hTop > s.top.limit || hTail > takes) out.burnt ??= f.t;
      out.q = Math.max(out.q, q);
      out.g = Math.max(out.g, a / G);
      const b = step(B, f, dt, s.mass, s.cdA, chutes, 0, s.wave);
      path.push(b);
      if (hits(B, b.r, b.t)) {
        f = cross(B, f, b);
        path[path.length - 1] = f;
        break;
      }
      if (len(b.r) > top && dot(b.r, b.v) > 0) {
        f = b;
        out.past = true;
        break;
      }
      f = b;
    }
    // (only where the air is thick enough for one by the ground: else it is too small, not too late)
    out.chuteLate = packed && f.open === null && thick(len(f.r) - B.radius);
  }
  out.down = f;
  out.speed = len(over(B, f.r, f.v));
  return out;
}
/** Where it goes through the ground between a and b. */
function cross(B: Body, a: Fall, b: Fall): Fall {
  let lo = a.t;
  let hi = b.t;
  for (let i = 0; i < 12; i++) {
    const m = (lo + hi) / 2;
    if (hits(B, along(a, b, m).r, m)) hi = m;
    else lo = m;
  }
  return along(a, b, hi);
}

interface Burn {
  speed: number;
  need: number;
  end: Fall;
  k: number;
  g: number;
  left: number;
}
/**
 * Where a pilot points who is low and still fast: against the speed, and only as far up from that as it takes to stop
 * sinking before the ground is `room` m below. a: m/s² the engine gives.
 */
function holdOff(B: Body, f: Fall, a: number, room: number): Vec3 {
  const up = norm(f.r);
  const vs = over(B, f.r, f.v);
  const vu = dot(vs, up);
  const side = sub(vs, scale(up, vu));
  const s = len(vs);
  if (len(side) < 1) return s > 1e-3 ? scale(vs, -1 / s) : up;
  const round = len(sub(f.v, scale(up, dot(f.v, up)))) ** 2 / len(f.r);
  const g = B.mu / dot(f.r, f.r) - round;
  const h = Math.max(1, height(B, f.r, f.t) - room);
  const want = vu < 0 ? (vu * vu) / (2 * h) + g : g - vu / 2;
  // (never lower than the speed itself asks: what there is of the fall is braked too)
  const x = Math.max(-vu / s, Math.min(1, want / a));
  return add(scale(up, x), scale(norm(side), -Math.sqrt(1 - x * x)));
}

/**
 * Braking from f at full thrust until it stands still or hits. The engine runs on past its last fuel, so it shows how much
 * was wanting. held: the nose is held up off the ground as a pilot would (holdOff), with that much room kept, m.
 */
function brake(
  B: Body,
  stages: LanderStage[],
  i: number,
  f: Fall,
  held?: number,
): Burn {
  let s = stages[i];
  let e = s.engine!;
  let m = s.mass;
  let left = e.burn;
  let need = 0;
  let g = 0;
  let above = f;
  for (let n = 0; n < 4000; n++) {
    const F = inAir(e.F, e.FSL, atmospheres(B, len(f.r) - B.radius));
    const v = len(over(B, f.r, f.v));
    const a = F / m;
    g = Math.max(g, a / G);
    let dt = Math.max(0.02, Math.min(2, (0.06 * v) / a));
    if (left > 0) dt = Math.min(dt, left);
    const aim = held === undefined ? undefined : holdOff(B, f, a, held);
    const b = step(B, f, dt, m, s.cdA, canopies(B, s, f), F, s.wave, aim);
    const v1 = len(over(B, b.r, b.v));
    need += a * dt;
    if ((n % 3 === 0 || v < 60) && hits(B, b.r, b.t)) {
      const c = cross(B, above, b);
      return { speed: len(over(B, c.r, c.v)), need, end: c, k: i, g, left };
    }
    if (n % 3 === 0 || v < 60) above = b;
    f = b;
    if (v1 < 0.5 || (v1 > v && v < 3))
      return { speed: 0, need, end: f, k: i, g, left };
    if (left > 0) {
      left -= dt;
      m -= e.mdot * dt;
      // The next one with an engine: a stage event may only let go, and the one after it light.
      const next = stages.findIndex((x, k) => k > i && x.engine);
      if (left <= 1e-6 && next > 0) {
        i = next;
        s = stages[i];
        e = s.engine!;
        m = s.mass;
        left = e.burn;
      }
    }
  }
  return { speed: len(over(B, f.r, f.v)), need, end: f, k: i, g, left };
}

/** How steep the ground is at that very spot, deg. */
export const slopeAt = (B: Body, d: Vec3) =>
  (Math.acos(Math.min(1, dot(surfaceNormal(B.id, d, B.radius, 6), d))) * 180) /
  Math.PI;
/** How steep the ground is there (up: a unit direction in the turning world's frame), deg: the middle of nine places up to 150 m away, as nobody comes down on the very spot. */
export function steep(B: Body, up: Vec3): number {
  const a = norm(
    Math.abs(up[1]) > 0.9 ? [0, up[2], -up[1]] : [-up[2], 0, up[0]],
  );
  const b: Vec3 = [
    up[1] * a[2] - up[2] * a[1],
    up[2] * a[0] - up[0] * a[2],
    up[0] * a[1] - up[1] * a[0],
  ];
  const all: number[] = [];
  for (const x of [-1, 0, 1]) {
    for (const z of [-1, 0, 1]) {
      const d = norm(
        add(
          up,
          add(scale(a, (150 * x) / B.radius), scale(b, (150 * z) / B.radius)),
        ),
      );
      all.push(slopeAt(B, d));
    }
  }
  return all.sort((p, q) => p - q)[4];
}

/**
 * What a touchdown at this speed does to a ship that is safe up to `safe`, by the same steps as when it happens (knock.ts).
 * fuel: kg still in its tanks. lives: it is all there still, and an engineer can mend it.
 */
function costOf(
  stands: LanderStage["stands"],
  real: number,
  speed: number,
  safe: number,
  fuel: number,
): { lives: boolean; cost?: string } {
  const { bends, folds, sheds, parts } = difficulty().steps;
  const legs = stands === "legs";
  const as = legs
    ? byLoad(speed, safe)
    : asBlow(speed, safe, Math.min(safe, takes(real)));
  const over = speed / as;
  if (over <= 1) return { lives: true };
  if (over <= bends)
    return {
      lives: true,
      cost: legs ? "ruins its legs' dampers" : "dents the hull",
    };
  if (over <= folds)
    return { lives: true, cost: legs ? "folds its legs" : "crushes the hull" };
  return {
    lives: false,
    cost:
      over <= sheds
        ? "tears parts off it"
        : over > parts
          ? "leaves nothing of it"
          : fuel > FUMES
            ? "blows it up"
            : "breaks it in two",
  };
}
interface Try {
  out: Landing;
  bad: number;
  tight: number;
}
const REASON: Partial<Record<Lacks, string>> = {
  control: "nobody at the controls",
  power: "no power",
  turn: "nothing to turn it",
  brake: "nothing to slow it",
  fuel: "no fuel to brake",
  thrust: "engine too weak",
  late: "too late to brake",
  heat: "burns up",
  chute: "too fast for the parachute",
  slope: "ground too steep",
};
const NEAR: Partial<Record<Lacks, string>> = {
  control: "no SAS",
  power: "low power",
  heat: "hot",
  legs: "no legs",
  slope: "steep ground",
  late: "brake now",
};
/** What counts most when several things are wrong. */
const ORDER: Lacks[] = [
  "control",
  "power",
  "heat",
  "brake",
  "fuel",
  "thrust",
  "late",
  "chute",
  "turn",
  "legs",
  "slope",
  "hard",
];

/** One way down: from stage i of the list. Null: the path goes by. */
function attempt(L: Lander, i: number, from: PathEnd, now: number): Try | null {
  const B = BODIES[from.body];
  const s = L.stages[i];
  const c = coast(B, s, from, now, L.hot);
  if (c.past) return null;
  const bad = new Map<Lacks, string>();
  const tight = new Map<Lacks, string>();
  const g = B.mu / (B.radius * B.radius);
  // Without its engine, if it comes down slowly enough by itself.
  const wet = (f: Fall) =>
    B.ocean &&
    len(f.r) - B.radius < 1 &&
    groundHeight(B.id, norm(atBody(B, f.t, f.r)), B.radius) <= 0;
  const safeOn = (x: LanderStage, f: Fall) =>
    x.soft ?? (wet(f) ? withPilot(lands(x.water.safe), x.water.edge) : x.safe);
  let end = c.down;
  let speed = c.speed;
  let last = s;
  let brakeAt: number | null = null;
  let noseUp = false;
  let fuel: Margins["fuel"] = null;
  let push = c.g;
  let kg = s.engine ? s.engine.mdot * s.engine.burn : 0; // of propellant
  /** (water strikes the hull, legs or none) */
  const cost = (x: LanderStage) =>
    costOf(
      wet(end) && x.stands === "legs" ? "bare" : x.stands,
      wet(end) ? withPilot(x.water.own, x.water.edge) : x.own,
      speed,
      safeOn(x, end),
      kg,
    );
  const bare = cost(s);
  const hard = (cost: string) =>
    tight.set("hard", `${Math.ceil(speed)} m/s ${cost}`);
  if (bare.cost && bare.lives && !s.engine) hard(bare.cost);
  else if (speed > safeOn(s, end)) {
    if (!s.engine) {
      const why: Lacks =
        s.torn || (s.chutes.length && B.atmosphere)
          ? "chute"
          : s.dry
            ? "fuel"
            : "brake";
      bad.set(
        why,
        s.torn
          ? "the parachute is lost"
          : why === "chute" && !c.chuteLate
            ? "parachute too small here"
            : REASON[why]!,
      );
    } else {
      const path = c.path;
      const from0 = path[0];
      const T = path[path.length - 1].t;
      const at = (t: number): Fall => {
        if (!B.atmosphere)
          return {
            t,
            ...propagate(from.r0, from.v0, t - from.t0, B.mu),
            open: null,
          };
        let lo = 0;
        let hi = path.length - 1;
        while (hi - lo > 1) {
          const m = (lo + hi) >> 1;
          if (path[m].t <= t) lo = m;
          else hi = m;
        }
        return path.length > 1 ? along(path[lo], path[hi], t) : from0;
      };
      const room = 10 + (g * ROOM * ROOM) / 2;
      const works = (b: Burn) =>
        b.speed === 0 && height(B, b.end.r, b.end.t) >= room;
      // Counted back from the ground, so the answer (and the place it comes down) holds still while the ship coasts.
      let back = 4;
      let lo = Math.max(from0.t, T - back);
      let best = brake(B, L.stages, i, at(lo));
      let hi = T;
      while (lo > from0.t && !works(best)) {
        hi = lo;
        back *= 2;
        lo = Math.max(from0.t, T - back);
        best = brake(B, L.stages, i, at(lo));
      }
      const late = !works(best);
      if (late) {
        // Falling tail first is not the only way: from here the nose can be held higher while the speed comes off.
        const held = brake(B, L.stages, i, at(from0.t), room);
        if (held.speed <= s.safe) {
          // Stopped high up, the way down from there costs as much again as falling it.
          const left = Math.max(0, height(B, held.end.r, held.end.t) - room);
          best = { ...held, need: held.need + Math.sqrt(2 * g * left) };
          lo = from0.t;
          noseUp = true;
        }
      }
      if (!late) {
        for (let n = 0; n < 18 && hi - lo > 0.02; n++) {
          const m = (lo + hi) / 2;
          const b = brake(B, L.stages, i, at(m));
          if (works(b)) {
            lo = m;
            best = b;
          } else hi = m;
        }
      }
      end = best.end;
      speed = best.speed;
      last = L.stages[best.k];
      kg = last.engine ? last.engine.mdot * best.left : 0;
      push = Math.max(push, best.g);
      let left = 0;
      for (let k = i; k < L.stages.length; k++)
        if (L.stages[k].engine) left += L.stages[k].engine!.dv;
      // Nearly down, there is less setting down left to do.
      const need =
        best.need * (1 + SLACK) +
        SETTLE *
          g *
          Math.max(0, Math.min(1, height(B, from0.r, from0.t) / room));
      const spare = left - need;
      fuel = { need, left };
      const braked = cost(last);
      if (braked.cost && braked.lives) hard(braked.cost);
      else if (speed > s.safe) {
        if (s.engine.F / s.mass < 1.05 * g) bad.set("thrust", REASON.thrust!);
        else if (left > best.need) bad.set("late", REASON.late!);
      } else if (late && !noseUp && len(over(B, from0.r, from0.v)) > 2 * s.safe)
        tight.set("late", NEAR.late!);
      if (spare < 0)
        bad.set("fuel", `${Math.ceil(-spare / 10) * 10} m/s short to brake`);
      else {
        if (spare < TIGHT * best.need + HOVER * g)
          tight.set("fuel", `${Math.floor(spare / 10) * 10} m/s to spare`);
        if (speed <= s.safe) brakeAt = lo;
      }
    }
  }
  const burns = !!fuel;
  const t = end.t;
  const up = norm(atBody(B, t, end.r));
  const water =
    wet(end) || (burns && B.ocean && groundHeight(B.id, up, B.radius) <= 0);

  // A parachute that only just holds in time.
  if (!burns && c.opens !== null && c.opens < LATE) {
    tight.set("chute", `parachute at ${Math.round(c.opens / 100) * 100} m`);
  }

  // Who flies it, and with what.
  const need = Math.max(0, t - now) / 3600;
  const wakes =
    !!L.power?.dead &&
    L.power.back !== null &&
    L.power.back < ((brakeAt ?? t) - now - 10) / 3600; // a flat battery that fills up in time
  const power: Margins["power"] = L.power && {
    need,
    left:
      L.power.dead && !wakes
        ? 0
        : L.power.dead
          ? Infinity
          : L.power.net > 0
            ? L.power.charge / L.power.net
            : Infinity,
  };
  const flat = !!power && power.left < need;
  const packed = s.chutes.length > 0 && !s.chutes.some((x) => x.open > 0);
  if (!L.aboard && (burns || packed)) bad.set("control", REASON.control!);
  if (burns && L.aboard) {
    if (flat && !L.crew) bad.set("power", REASON.power!);
    else if (
      s.turns === "none" ||
      (flat && s.turns === "all" && !(s.engine!.F > 0))
    )
      bad.set("turn", REASON.turn!);
    else if (flat) tight.set("power", "no power for SAS");
    else if (wakes) tight.set("power", "battery still filling");
    else if (power && power.left < 1.3 * need) tight.set("power", NEAR.power!);
    if (!L.sas) tight.set("control", NEAR.control!);
  }

  // With nothing to hold its tail into the wind it tumbles, and hard wind from the side breaks it.
  if (B.atmosphere && s.turns !== "all" && s.stands !== "capsule") {
    const wind = (f: Fall) => {
      const v = len(over(B, f.r, f.v));
      return 0.5 * density(B, len(f.r) - B.radius) * v * v;
    };
    if (
      c.path.some((f) => f.t <= (brakeAt ?? Infinity) && wind(f) > airLimit())
    ) {
      bad.set("turn", "breaks up in the air");
    }
  }

  // Through the air, tail first.
  const part = (x: number, limit: number) =>
    (x - T_AMBIENT) / (limit - T_AMBIENT);
  const hTop = part(c.peak.top, s.top.limit);
  // (a tail whose ablator runs out on the way takes less from then on)
  const hTail = Math.max(c.tail, 0);
  const heat: Margins["heat"] = B.atmosphere
    ? hTop > hTail
      ? { peak: c.peak.top, limit: s.top.limit }
      : { peak: c.peak.tail, limit: tailTakes(s, c.left) }
    : null;
  if (heat) {
    if (Math.max(hTop, hTail) > 1)
      bad.set("heat", s.tail.shield ? REASON.heat! : "no heat shield");
    else if (Math.max(hTop, hTail) > HOT) tight.set("heat", NEAR.heat!);
    else if (s.tail.full && c.left < ABLATOR_LOW * s.tail.full)
      tight.set("heat", "little ablator");
  }

  // What it stands on, and where.
  let slope: Margins["slope"] = null;
  if (!water) {
    const deg = steep(B, up);
    const most = steepest(last);
    slope = { deg, most };
    if (last.stands === "legs" && !L.gear && from.t1 - now < 30)
      tight.set("legs", "legs up");
    if (last.stands === "bare") tight.set("legs", NEAR.legs!); // slow enough it lives, and falls over
    // With the engine running it can move over to a better spot.
    if (deg > most) {
      if (burns || s.engine) tight.set("slope", NEAR.slope!);
      else bad.set("slope", REASON.slope!);
    } else if (!burns && deg > easily(last)) tight.set("slope", NEAR.slope!);
  }

  if (noseUp && !bad.size) tight.set("late", "brake now, nose up");
  const kind = bad.size ? "impact" : tight.size ? "tight" : "landing";
  const list = bad.size ? bad : tight;
  // (how to brake comes before how much is to spare)
  const lacks =
    noseUp && !bad.size ? "late" : (ORDER.find((x) => list.has(x)) ?? null);
  const say = lacks ? list.get(lacks)! : "";
  return {
    bad: bad.size,
    tight: tight.size,
    out: {
      kind,
      lacks,
      why: say,
      text:
        kind === "landing"
          ? "Landing"
          : kind === "tight"
            ? `Landing, tight: ${say}`
            : `Impact: ${say}`,
      body: B.id,
      t: bad.size ? (c.burnt ?? c.down.t) : t,
      brakeAt,
      noseUp: noseUp && !bad.size,
      stage: last.k,
      water,
      spot: up,
      margins: {
        fuel,
        power,
        chute: c.opens,
        heat,
        load: { q: c.q, g: push },
        touchdown: {
          speed,
          safe: safeOn(last, end),
          cost: cost(last).cost,
        },
        slope,
        control:
          !L.aboard || (flat && !L.crew)
            ? "none"
            : L.sas && !flat
              ? "full"
              : "hand",
      },
    },
  };
}

/** The best way down this ship has from here. */
export function judgeLanding(
  L: Lander,
  from: PathEnd,
  now: number,
): Landing | null {
  let best: Try | null = null;
  for (let i = 0; i < L.stages.length; i++) {
    const x = attempt(L, i, from, now);
    if (!x) continue;
    // Dropping what is below and falling the last few metres is no way to land.
    const s = L.stages[i];
    if (
      i &&
      !x.bad &&
      !s.engine &&
      !(s.chutes.length && BODIES[from.body].atmosphere)
    )
      continue;
    if (
      !best ||
      x.bad < best.bad ||
      (x.bad === best.bad && !x.bad && x.tight < best.tight)
    )
      best = x;
    if (!x.bad && !x.tight) break;
  }
  return best?.out ?? null;
}

/** The same ship with dv m/s burned first. */
export function spent(L: Lander, dv: number): Lander {
  const stages = L.stages.map((s) => ({
    ...s,
    engine: s.engine && { ...s.engine },
  }));
  while (dv > 0 && stages.length && stages[0].engine) {
    const s = stages[0];
    const e = s.engine!;
    if (dv >= e.dv && stages.length > 1 && stages[1].engine) {
      dv -= e.dv;
      stages.shift();
      continue;
    }
    const used = Math.min(dv, e.dv);
    const m = s.mass * Math.exp((-used * e.mdot) / e.F);
    e.burn -= (s.mass - m) / e.mdot;
    e.dv -= used;
    s.mass = m;
    break;
  }
  return { ...L, stages };
}

/** The first stretch of a path that ends on the ground, or may: one through the air, where judgeLanding finds out (null: it goes by). */
export const groundEnd = <
  P extends PathEnd & { end: string; el: { periapsis: number } },
>(
  path: P[],
): P | null =>
  path.find((p) => {
    const B = BODIES[p.body];
    return (
      p.end === "impact" ||
      (!!B.atmosphere && p.el.periapsis < B.radius + B.atmosphere.top)
    );
  }) ?? null;
