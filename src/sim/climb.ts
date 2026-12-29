/**
 * The climb to orbit: how far the nose belongs over, by where the ship is, and when the engine has done enough. One function
 * for the mark on the ball, the hold that flies it, Mission Control and the autopilot. The first half is only arithmetic: a
 * ship and a world in, an angle out. `Climb` is a flight's own piece: whether it is on its way up at all.
 */
import { dragOf } from "./aero";
import { atBody } from "./axis";
import {
  type Body,
  density,
  atmospheres,
  lowHeight,
  lowSpeed,
  pushes,
  steepTo,
  thinTo,
  toldKm,
  soundSpeed,
  surfaceVelocity,
  toOrbit,
} from "./bodies";
import { elements, timeToPeAp } from "./kepler";
import { eastRaw } from "./north";
import { poleOf } from "./pole";
import type { Flight } from "./flight";
import type { Snapshot } from "./protocol";
import { factor, inOwnAir } from "./values";
import { add, dot, len, norm, scale, sub, type Vec3 } from "./vec";
import { groundHeight } from "../terrain/height";
import { inAir } from "../vessel/curve";
import type { Compiled, Phase } from "../vessel/craft";
import { G0 } from "../config";

const DEG = Math.PI / 180;
/** m over the ground: straight up so far, or, where the air is shallower than that makes sense in, that share of its depth. */
const START = 1_500;
const START_DEEP = 0.18;
/*
 * In air it is half over at `steepTo` (bodies.ts): by how thin the air is there, times the world's radius. What drag takes at orbital speed, against
 * the pull, goes by that: density × radius × drag area ÷ (2 × mass). By there a ship is through where the air presses most (24 to 30 kPa). Worked out
 * for seven rockets with it at 14 to 23 km at home: the least fuel is with 14 to 17, but noses get hotter.
 *
 * Where it is level sets how long it all takes. Early, a ship goes flat and fast in thin air and is thrown nearly half round the world: at home, by 63 km,
 * the top is 20 min off and there is next to nothing left to burn there. Later, it is there sooner and has more to burn. For all of that the fuel
 * is the same within one part in a hundred. So `levelBy` is as late as leaves no more than BURN to do at the top.
 */
/** Without air: of the height of a low orbit, half over, level at the soonest and at the latest, and the depth the timings go by. */
const BARE = { half: 0.11, level: 0.44, latest: 1.5, depth: 0.047 };
/** s of burn at the top, for the usual rocket: short enough to be judged by hand, and no more coasting before it than that takes. */
export const BURN = 25;
/** kg/m², density × radius: where it is thicker than this the nose is never level yet, or a light ship coasts through too much of it. A fiftieth of what it is at `steepTo`. */
const LEVEL_AIR = 3_000;
/**
 * The time to the top of the path, in paces: a pace is the root of the air's depth over the pull (27 s at home). Under SHORT the nose comes
 * up, by EACH degrees a pace, over LONG it goes down by half that; and how far at most.
 */
const SHORT = 1.4;
const LONG = 3.4;
const EACH = 29;
const UP = 35;
const DOWN = 15;
/** Degrees from straight up: never further over than a little under the horizon. */
const MOST = 95;
/**
 * Of the speed of a low orbit, sideways, before the engine has done enough: with less, too much is left to do at the top; with
 * more, who held 45° all the way runs dry before the orbit is round. Reckoned for 400 climbs of each at 45° to the end, ships
 * with stages as they should be and a wider spread of them: how many reach orbit, and the burn at the top, the middle one and
 * nine in ten. (With the nose where it belongs all do, in 3 to 8 s, whatever the share.)
 *   0.45  98%, 109 / 123 s    98%, 109 / 131 s
 *   0.50  99%, 100 / 110 s    98%, 99 / 114 s
 *   0.55  99%, 84 / 96 s      96%, 84 / 98 s
 *   0.60  99%, 68 / 79 s      91%, 68 / 81 s
 *   2/3   95%, 49 / 58 s      81%, 50 / 61 s
 */
export const SHARE = 0.55;
/** m/s to the east that the way over the ground is taken with: straight up, where it goes nowhere, the nose leans east. */
const EAST = 10;

/** A ship on its way up, as the climb sees it: m over the usual ground, m/s up, sideways round the world, and sideways over its ground. */
export interface Rise {
  height: number;
  up: number;
  side: number;
  drift: number;
}
/** What the air has to hold on to, coasting. cdA: m², nose first; wave: that by the speed of sound (aero.ts). */
export interface Slim {
  mass: number;
  cdA: number;
  wave?: readonly number[];
}

/** m: how fast a world's air thins; without air, what goes with its low orbit as at home. */
const depth = (b: Body) =>
  b.atmosphere?.scaleHeight ?? BARE.depth * lowHeight(b);
const pull = (b: Body) => b.mu / (b.radius * b.radius);

/** m: straight up to `start`, half over at `half`, level at `level`. ground: how high it is under the ship; by: level there, whatever is best. */
export function climbHeights(b: Body, ground = 0, by?: number) {
  const low = lowHeight(b);
  const start = Math.max(0, ground) + Math.min(START, START_DEEP * depth(b));
  // (from a high plateau it begins later, and is over no sooner than it can be)
  const room = Math.min(START, low / 25);
  const half = Math.max(
    start + room,
    b.atmosphere ? Math.min(low / 3, steepTo(b)) : BARE.half * low,
  );
  return {
    start,
    half,
    level: Math.max(half + room, by ?? levelBy(b)),
  };
}

/** How far over the nose belongs, degrees from straight up. */
export function climbTilt(
  b: Body,
  s: Rise,
  ground = 0,
  { start, half, level } = climbHeights(b, ground),
): number {
  const h = s.height;
  let tilt =
    h < half
      ? (45 * Math.max(0, h - start)) / (half - start)
      : 45 + 45 * Math.min(1, (h - half) / (level - half));
  if (h > half) {
    const t = toTop(b, s) / Math.sqrt(depth(b) / pull(b));
    if (t < SHORT) tilt -= Math.min(UP, EACH * (SHORT - t));
    else if (t > LONG) tilt += Math.min(DOWN, (EACH * (t - LONG)) / 2);
  }
  return Math.max(0, Math.min(MOST, tilt));
}
/** s until the top of its path: 0 once it falls, without end if it leaves. */
export function toTop(b: Body, s: Rise) {
  if (s.up <= 0) return 0;
  const { toAp } = timeToPeAp(
    [b.radius + s.height, 0, 0],
    [s.up, 0, s.side],
    b.mu,
  );
  return Number.isNaN(toAp) ? Infinity : toAp;
}

/** m: the top of the path of what is r m from the middle and goes so fast up and sideways, with nothing to hold it. Infinity: it leaves. */
export function topOf(b: Body, r: number, up: number, side: number) {
  const E = (up * up + side * side) / 2 - b.mu / r;
  if (E >= 0) return Infinity;
  const L = r * side;
  const e = Math.sqrt(Math.max(0, 1 + (2 * E * L * L) / (b.mu * b.mu)));
  return (-b.mu / (2 * E)) * (1 + e) - b.radius;
}
/** m/s to a round orbit, a low one or as high as it goes by itself, with no air or weight in the way: along the ground until the path tops out there, and the rest at that top. */
function toRound(b: Body, r: number, up: number, side: number) {
  const top = Math.max(lowHeight(b), topOf(b, r, up, side));
  if (top === Infinity) return 0;
  const R = b.radius + top;
  const past = 1 - (r / R) ** 2;
  const need =
    past > 0
      ? Math.sqrt(Math.max(0, 2 * b.mu * (1 / r - 1 / R) - up * up) / past)
      : 0;
  const flat = Math.max(side, need);
  return flat - side + Math.max(0, Math.sqrt(b.mu / R) - (r * flat) / R);
}
/** The steps a path ahead is followed in. */
const STEPS = 300;
/** How high it gets with the engine shut off now, m, with the drag still to come: the path's own top is too much to promise. */
export function coastsTo(b: Body, s: Rise, ship: Slim): number {
  const top = b.atmosphere?.top ?? 0;
  const turning = s.side - s.drift; // m/s the ground goes round here
  let r = b.radius + s.height;
  let vr = s.up;
  let vt = s.side;
  if (s.height < top) {
    if (vr <= 0) return s.height;
    const dt = Math.max(0.5, Math.min(600, toTop(b, s)) / STEPS);
    for (let i = 0; i < 4 * STEPS && vr > 0 && r < b.radius + top; i++) {
      const h = r - b.radius;
      const over = vt - turning;
      const v = Math.hypot(vr, over);
      const drag = dragOf(b, h, v, ship.cdA, ship.wave) / ship.mass;
      const held = Number.isFinite(drag) ? drag : 0; // (air without a depth, or without an end, holds nothing)
      const was = vr;
      vr += ((vt * vt) / r - b.mu / (r * r) - held * vr) * dt;
      vt -= (held * over + (was * vt) / r) * dt;
      r += ((was + vr) / 2) * dt;
    }
    if (vr <= 0) return r - b.radius;
  }
  return topOf(b, r, vr, vt);
}

/** m: under this the nose is never level: the air holds a light ship back too much; without air, too near the ground. */
const flatFrom = (b: Body) =>
  b.atmosphere ? thinTo(b, LEVEL_AIR / b.radius) : BARE.level * lowHeight(b);
/** m, in whole km: the height told for it to who flies by words alone. A fifth over `flatFrom`, so that a nose laid flat a fifth too low is still in air thin enough: told lower, ships turn over (scripts/fleet.ts). */
export const flatAbove = (b: Body) => 1000 * toldKm(1.2 * flatFrom(b));
/** s to the top of the path, in tens, that are told with it: the middle of what the mark holds to (SHORT to LONG). */
export const topOff = (b: Body) =>
  10 * Math.round((((SHORT + LONG) / 2) * Math.sqrt(depth(b) / pull(b))) / 10);
/** Its path runs ahead of it. Who flies by the two heights alone lays the nose on the horizon until it doesn't: else a minute or two is left to burn at the top (scripts/fleet.ts). */
export const runsAhead = (b: Body, s: Rise) =>
  s.height > flatAbove(b) && toTop(b, s) > topOff(b);

/** The engine has done enough: it coasts up to a low orbit, and is fast enough sideways to get round from there. */
export const climbDone = (b: Body, coasts: number, side: number) =>
  coasts >= lowHeight(b) && fastEnough(b, side);
export const fastEnough = (b: Body, side: number) =>
  side >= SHARE * lowSpeed(b);

/** A stage as the climb needs it: kg when it lights, N in space and at home's sea, kg/s, s it burns, m² nose first. (`climbStages` makes them of any ship.) */
export interface Stage {
  m0: number;
  F: number;
  FSL: number;
  mdot: number;
  burn: number;
  cdA: number;
  wave?: readonly number[];
}
/** The stages of a ship, from its phases (craft.ts): k: stage events fired by then; dv: m/s. The push is the middle over the burn: a solid motor begins harder than it goes on. */
export const climbStages = (
  c: Pick<Compiled, "area" | "cd" | "wave">,
  ph: readonly Phase[],
): (Stage & { k: number; dv: number })[] =>
  ph
    .filter((p) => p.F > 0 && p.burn > 0)
    .map((p) => {
      const mdot = p.burnt / p.burn;
      // (next to nothing left weighs nothing against the ship)
      const share = Math.log(p.m0 / (p.m0 - p.burnt));
      return {
        k: p.k,
        dv: p.dv,
        m0: p.m0,
        F: share > 0 ? (p.dv * mdot) / share : p.F,
        FSL: share > 0 ? (p.dvSL * mdot) / share : p.F,
        mdot: share > 0 ? mdot : p.mdot,
        burn: p.burn,
        cdA: c.cd[p.k] * c.area[p.k],
        wave: c.wave[p.k],
      };
    });
/** A moment of a climb: how it rises, m/s through the air, kg/m³, Mach, m/s² of drag for each m/s, N, what it weighs, and whether the engine is on. */
export interface Moment extends Rise {
  t: number;
  v: number;
  rho: number;
  mach: number;
  held: number;
  F: number;
  mass: number;
  stage: Stage;
  on: boolean;
}
export interface Climbed {
  /** Why it came to nothing: "" if it is in orbit. */
  why: string;
  /** m/s: run dry, what it still lacks. */
  lacks?: number;
  /** m/s of engine (as in space) up to a round orbit, and of that at the top. */
  cost: number;
  last: number;
  /** s: to the cut, to the top, of burn there. */
  cut: number;
  top: number;
  burn: number;
}
/**
 * The way up as the mark has it, full throttle, lit once more at the top, worked out step by step for any stages and any world. off: degrees the nose is
 * further over than it belongs, from 2 km up; level: it is level there instead of where it is best; see: told of every step in the air or under thrust,
 * which is dt s long. from: taken up there and not on the pad, with the nose `tilt` degrees over and the ground `ground` m high: stages[0] is what is left
 * of the one that burns.
 */
export function climbing(
  b: Body,
  stages: readonly Stage[],
  {
    off = 0,
    dt = 0.1,
    level,
    from,
    see,
  }: {
    off?: number;
    dt?: number;
    level?: number;
    from?: Rise & { tilt: number; ground: number };
    see?: (m: Moment) => void;
  } = {},
): Climbed {
  const out: Climbed = { why: "", cost: 0, last: 0, cut: 0, top: 0, burn: 0 };
  // (a ship with no engine left that has fuel)
  if (!stages.length) return { ...out, why: "runs dry" };
  const low = lowHeight(b);
  const clear = b.atmosphere?.top ?? low / 2;
  const ground = from?.ground ?? 0;
  const marks = climbHeights(b, ground, level);
  // (somewhere else than at the equator, or another way than east, the ground goes round slower)
  const w = from
    ? (from.side - from.drift) / (b.radius + from.height)
    : (2 * Math.PI) / b.rotationPeriod;
  let i = 0;
  let stage = stages[0];
  let mass = stage.m0;
  let left = stage.burn;
  let wait = 0;
  let r = b.radius + (from?.height ?? 1);
  let up = from?.up ?? 0;
  let side = from?.side ?? w * r;
  let tilt = (from?.tilt ?? 0) * DEG;
  let on = true;
  let looked = 0;
  const topped = (t: number, height: number, vt: number) => {
    out.top = t;
    out.last = Math.max(0, Math.sqrt(b.mu / (b.radius + height)) - vt);
    out.cost += out.last;
    out.burn = (out.last * mass) / stage.F;
    if (height < clear) out.why = "tops out in the air";
    return out;
  };
  for (let t = 0; t < 40_000; t += dt) {
    const height = r - b.radius;
    const drift = side - w * r;
    const v = Math.hypot(up, drift);
    const rho = density(b, height);
    const s: Rise = { height, up, side, drift };
    const ship = { mass, cdA: stage.cdA, wave: stage.wave };
    if (on) {
      // (the path's own top first: it takes no working out)
      if (
        fastEnough(b, side) &&
        topOf(b, r, up, side) >= low &&
        climbDone(b, coastsTo(b, s, ship), side)
      ) {
        on = false;
        out.cut ||= t;
      }
    } else if (height < clear && up > 0 && t > looked) {
      looked = t + 5;
      on = coastsTo(b, s, ship) < clear;
    }
    // Over the air with the engine off nothing holds it: where that leads is known.
    if (!on && height >= clear && up > 0) {
      const top = topOf(b, r, up, side);
      return topped(t + toTop(b, s), top, (r * side) / (b.radius + top));
    }
    const to =
      (climbTilt(b, s, ground, marks) + (height > 2_000 ? off : 0)) * DEG;
    tilt += Math.max(-5 * DEG * dt, Math.min(5 * DEG * dt, to - tilt));
    let F = 0;
    // (of a step only what is left to burn, and once the next engine has lit)
    const idle = on ? Math.min(dt, wait) : dt;
    const burns = Math.min(dt - idle, left);
    if (on) wait -= idle;
    if (burns > 0) {
      F = inAir(stage.F, stage.FSL, atmospheres(b, height, rho));
      out.cost += (stage.F / mass) * burns;
    }
    const sound = soundSpeed(b, height);
    const mach = v / sound;
    const held =
      dragOf(b, height, v, stage.cdA, stage.wave, { rho, sound }) / mass;
    see?.({ ...s, t, v, rho, mach, held, F, mass, stage, on });
    const pulls = b.mu / (r * r) - (side * side) / r;
    const push = ((F / mass) * burns) / dt;
    const was = side;
    side += (push * Math.sin(tilt) - held * drift - (up * side) / r) * dt;
    r += up * dt;
    up += (push * Math.cos(tilt) - held * up - pulls) * dt;
    // (the ground further on is not known: a little lower than here it may be)
    if (r < b.radius + ground - (from ? 50 : 0))
      return { ...out, why: "falls back" };
    if (!on && up <= 0) return topped(t, r - b.radius, was);
    if (!F) continue;
    mass -= stage.mdot * burns;
    left -= burns;
    if (left > 0) continue;
    stage = stages[++i];
    if (!stage)
      return { ...out, why: "runs dry", lacks: toRound(b, r, up, side) };
    mass = stage.m0;
    left = stage.burn;
    wait = 2 - (dt - idle - burns);
  }
  return { ...out, why: "takes for ever" };
}
/** One stage of m0 kg that burns kg of it, `cdA` m² nose first, its engine made to push `twr` times its weight there (`pushes`), at a pressure of `at` atmospheres. */
export function stageOf(
  b: Body,
  [m0, kg, cdA]: [number, number, number],
  e: { isp: number; sea: number; twr: number },
  at: number,
): Stage {
  const F =
    (m0 * pushes(pull(b), e.twr)) / Math.max(0.05, inAir(1, e.sea / e.isp, at));
  const mdot = F / (e.isp * G0);
  return { m0, F, FSL: (F * e.sea) / e.isp, mdot, burn: kg / mdot, cdA };
}
/** The usual rocket of ours: kg, m² nose first, and of what a stage burns what its empty tanks weigh. Its engines: Isp in space, at home's sea, and times its weight they push. */
const ROCKET = { m0: 30_000, cdA: 1.4, dry: 0.07 };
export const FIRST = { isp: 311, sea: 282, twr: 1.45 };
const SECOND = { isp: 345, sea: 200, twr: 1.08 };
/** Such a rocket for a world and a way up of `cost` m/s: the first stage half of it at 1.45 times its weight, the second the rest at 1.08 (the staging of our own), and where that is little, as `pushes` has it. */
export function usualStages(b: Body, cost: number): Stage[] {
  const { m0, cdA, dry } = ROCKET;
  const burnt = m0 * (1 - Math.exp(-cost / 2 / (FIRST.isp * G0)));
  const on = (m0 - burnt) * (1 - dry);
  return [
    stageOf(b, [m0, burnt, cdA], FIRST, atmospheres(b, 0)),
    stageOf(b, [on, 0.995 * on, cdA], SECOND, 0),
  ];
}

/** By a world's air (or the world, without any): where the mark is level, m. */
const levels = new WeakMap<object, number>();
/**
 * m: there the nose is level on the way up, as high as leaves the usual rocket no more than BURN at the top, between air that is thin enough for it (LEVEL_AIR)
 * and a low orbit (without air, BARE). Worked out by flying it a few times, when it is first asked for (some ms).
 */
export function levelBy(b: Body): number {
  let level = levels.get(b.atmosphere ?? b);
  if (level === undefined)
    levels.set(b.atmosphere ?? b, (level = inOwnAir(() => levelIn(b))));
  return level;
}
function levelIn(b: Body): number {
  const cost = toOrbit(b);
  const low = lowHeight(b);
  let most = b.atmosphere ? low : BARE.latest * low;
  let least = climbHeights(b, 0, flatFrom(b)).level;
  // (no rocket leaves it: only where its air is thin enough)
  if (!isFinite(cost)) most = least;
  const stages = usualStages(b, cost);
  const long = (level: number) => {
    const x = climbing(b, stages, { dt: 0.5, level });
    return !x.why && x.burn > BURN;
  };
  if (most > least && !long(most)) least = most;
  while (most - least > low / 300) {
    const mid = (least + most) / 2;
    if (long(mid)) most = mid;
    else least = mid;
  }
  return least;
}

/** How a ship at r, v rises. */
export function riseOf(b: Body, r: Vec3, v: Vec3): Rise {
  const R = len(r);
  const up = scale(r, 1 / R);
  const rises = dot(v, up);
  const flat = sub(v, scale(up, rises));
  const side = len(flat);
  // (of the way over the ground, what lies along the way it goes round)
  const drift = side ? dot(sub(flat, surfaceVelocity(b, r)), flat) / side : 0;
  return { height: R - b.radius, up: rises, side, drift };
}
/** The direction so far over from straight up (degrees), along the way it goes over the ground: east, as long as it goes nowhere. */
export function climbAim(b: Body, r: Vec3, v: Vec3, tilt: number): Vec3 {
  const up = norm(r);
  const over = sub(v, surfaceVelocity(b, r));
  const east = eastRaw(poleOf(b), up);
  const way = add(
    sub(over, scale(up, dot(over, up))),
    scale(east, EAST / (len(east) || 1)),
  );
  const l = len(way) || 1;
  return add(
    scale(up, Math.cos(tilt * DEG)),
    scale(way, Math.sin(tilt * DEG) / l),
  );
}

type Ship = Pick<
  Flight,
  | "airflow"
  | "body"
  | "grounded"
  | "input"
  | "mass"
  | "r"
  | "t"
  | "thrusting"
  | "v"
  | "winged"
>;
/** s from one look to the next: the angle changes slowly. */
const EVERY = 0.1;
/** Falling faster than this share of the speed close round the world, it is not on its way up any more. */
const FALLS = 1 / 12;
/** m/s up under thrust: it climbs again, whatever it did before. (On a small world as much as it may fall there.) */
const RISES = 50;

/** Whether a flight is climbing to orbit, and how far over its nose belongs meanwhile. From leaving the ground until the cut, and again if there is more to do. */
export class Climb {
  /** new: put somewhere in flight, not looked at yet. cut: high enough, the engine off. over: in orbit, or falling. */
  private part: "new" | "up" | "cut" | "over" = "new";
  private at = NaN;
  private tilt: number | null = null;
  private shown = false;
  private coasts: number | undefined;
  constructor(private readonly ship: Ship) {}

  /** The flight begins somewhere else. */
  reset() {
    this.part = "new";
    this.rest();
  }
  private rest() {
    this.at = NaN;
    this.tilt = null;
    this.shown = false;
    this.coasts = undefined;
  }
  /** No climb is being flown: the hold for it goes on along the path. */
  get over() {
    return this.tilt === null;
  }
  /** Where the nose belongs now (world, unit). */
  get aim(): Vec3 | null {
    const { body, r, v } = this.ship;
    return this.tilt === null ? null : climbAim(body, r, v, this.tilt);
  }
  /** For the snapshot: how high it coasts, and while the engine is on and has not done enough, where the nose belongs. */
  told(): Pick<Snapshot, "climb" | "coasts"> {
    const { aim, coasts } = this;
    return {
      ...(coasts !== undefined && { coasts }),
      ...(this.shown && aim && { climb: { pitch: 90 - this.tilt!, aim } }),
    };
  }

  /** Each tick. */
  look() {
    const f = this.ship;
    if (f.grounded) {
      this.part = "up";
      return this.rest();
    }
    if (Math.abs(f.t - this.at) < EVERY) return;
    this.rest();
    this.at = f.t;
    const b = f.body;
    const s = riseOf(b, f.r, f.v);
    const clear = b.atmosphere?.top ?? lowHeight(b) / 2;
    const under = norm(atBody(b, f.t, f.r));
    const ground = groundHeight(b.id, under, b.radius);
    // (a weak upper stage may sink a little on its way; low down, sinking is landing)
    const low = s.height < climbHeights(b, ground).half;
    const fast = FALLS * Math.sqrt(b.mu / b.radius);
    if (
      s.up < (low ? -5 : -fast) ||
      (this.part === "new" && s.up <= 0) ||
      elements(f.r, f.v, b.mu).periapsis > b.radius + clear
    )
      this.part = "over";
    else if (this.part === "new") this.part = "up";
    else if (
      this.part === "over" &&
      f.thrusting &&
      s.up > Math.min(RISES, fast)
    )
      this.part = "up";
    if (this.part === "over") return;
    const { hull } = f.airflow;
    const coasts = coastsTo(b, s, {
      mass: f.mass,
      cdA: hull.cd * hull.area * factor("drag"),
      wave: hull.wave,
    });
    this.coasts = coasts;
    if (f.winged) return;
    const done = climbDone(b, coasts, s.side);
    const off = f.input.throttle === 0 && !f.thrusting;
    // (lit again in the air with more to do, or the air has taken too much; above it, that is the burn at the top)
    const more = s.height < clear && s.up > 0 && !done;
    if (this.part === "cut" && !off && (more || coasts < clear))
      this.part = "up";
    if (this.part === "up" && off && coasts > clear) this.part = "cut";
    if (this.part === "cut") return;
    this.tilt = climbTilt(b, s, ground);
    this.shown = !off && !done;
  }
}
