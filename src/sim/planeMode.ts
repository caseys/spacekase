import type { Compiled } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import { approachSpeed, planeFacts, type PlaneFacts } from "../vessel/plane";
import { carriers, type Surface } from "./aero";
import type { ControlInput, Course } from "./protocol";
import { level as help } from "./bodies";
import { difficulty } from "./difficulty";
import { eachStops, gearTakes, shipTakes } from "./landingLimits";
import type { MassProps } from "./massprops";
import { northRaw } from "./north";
import { poleOf, type Lean } from "./pole";
import { conj } from "./turning";
import type { Wheel } from "./wheels";
import {
  cross,
  dot,
  len,
  norm,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";

/** What it was asked to keep. */
export interface Level {
  bank: number;
  climb: number | null;
  /** m/s, that a glider keeps; null: its best. */ speed?: number | null;
  /** m; null: it isn't keeping one */ height: number | null;
}
/** A plane as plane mode sees it. */
interface Plane {
  input: Pick<ControlInput, "pitch" | "yaw" | "roll">;
  /** How it lies, which way is up, and its speed through still air (world). */
  q: Quat;
  up: Vec3;
  v: Vec3;
  /** N, kg, kg/m³, m² */
  weight: number;
  mass: number;
  air: number;
  wings: number;
  /** As wingsOf has them; most: g the wings take. */
  lift: number;
  span: number;
  most: number;
  /** Nothing pushes it. */ glides: boolean;
  /** Nor ever could: it has no engine. */ glider: boolean;
  /** rad */ stall: number;
  /** Its flaps are out. */ flaps: boolean;
  altitude: number;
  /** m under it */ clear: number;
  /** g its wings carry now */ carried: number;
  level: Level | null;
  /** g more than its weight it may pull to climb (left out: gently). */ pull?: number;
  /** The winch's cable: how hard it pulls, which way, and the climb for it. */
  cable: {
    pull: number;
    way: Vec3;
    climb(s: number, hung: number): number;
  } | null;
}
/**
 * m/s that a nose wheel gains on its way down once the wheels behind have met the ground, beside what stopping those gives it:
 * its weight tips it on, the tail holds it back. Measured on the Swallow, let down as hard as it takes.
 */
const NODS = 1.3;
/**
 * For a plane off the ground: how fast to come in, and how hard its wheels may meet the ground, m/s: those behind its middle
 * take it first, and those ahead of it after, so the weaker of the two says (of the wheels it has left, as heavy as it is).
 * null: it is on the ground, or thin air asks for more than a runway has. slow: as slowest() has it. edge: what the pilot at
 * the controls adds (crew/skill.ts pilotEdge).
 */
export function landingFigures(
  aloft: boolean,
  def: Compiled,
  wheels: readonly Wheel[],
  there: (i: number) => boolean,
  props: () => MassProps,
  slow: () => number,
  edge = 0,
): { speed: number; sink: number } | null {
  const least = aloft ? slow() : Infinity;
  if (!(least < 150)) return null;
  const { m, com, I } = props();
  const all = wheels.flatMap((w) => {
    if (!there(w.part)) return [];
    const at = sub(w.hub, com);
    const c = cross(at, w.up);
    const j: Vec3 = [c[0] / I[0], c[1] / I[1], c[2] / I[2]];
    return [{ d: partDef(def.parts[w.part].def), c, j, at: dot(at, w.fwd) }];
  });
  type On = (typeof all)[number];
  const moves = (w: On, by: On) => 1 / m + dot(w.c, by.j);
  const stops = (on: On[]) => {
    const kg = eachStops(
      on.map(() => 1),
      (i, by) => moves(on[i], on[by]),
    );
    return on.map((w, i) => ({ ...w, mass: kg[i] }));
  };
  const mains = stops(all.filter((w) => w.at <= 0));
  const noses = stops(all.filter((w) => w.at > 0)).map((w) => {
    // What stops the ones behind turns the ship: for each m/s of that, how fast this one then comes down.
    const tips = mains.reduce((v, by) => v - by.mass * moves(w, by), 1);
    return gearTakes(
      w.d,
      w.mass,
      (v) =>
        // (where it may come down softly, only the ship's own coming down counts: wear.ts, met)
        tips > 0 && !difficulty().soft ? Math.min(v, (v - NODS) / tips) : v,
      edge,
    );
  });
  const sink = Math.min(
    shipTakes(mains, 0, edge),
    Math.floor(10 * Math.min(...noses)) / 10,
  );
  return sink < Infinity ? { speed: approachSpeed(least), sink } : null;
}
/**
 * How much more firmly than a slow one a plane is held, 1 to 2.5. per: g for each radian it is off its angle. Where a degree
 * is more than a g, a gust would throw it about before it is back.
 */
export const firm = (per: number) => Math.max(1, Math.min(2.5, per / 57));
const facts = new WeakMap<Compiled, Map<string, PlaneFacts | null>>();
/** What the builder tells about it, worked out once; fins: with its flaps as they stand now, to a degree, not as it is built. */
export function factsOf(def: Compiled, fins?: Surface[]) {
  const outs = new Map<number, number>();
  for (const f of fins ?? [])
    if (f.out && !f.end) outs.set(f.i, Math.round(f.out / RAD));
  const key = fins ? [...outs].join() : "built";
  let known = facts.get(def);
  if (!known) facts.set(def, (known = new Map()));
  let is = known.get(key);
  if (is === undefined) {
    is = planeFacts(def, fins && ((i) => (outs.get(i) ?? 0) * RAD));
    known.set(key, is);
  }
  return is;
}
/** The slowest it flies as it is, m/s (Infinity: it has no wheels to land on). full: as for wingsOf; air: kg/m³. */
export function slowest(
  def: Compiled,
  fins: Surface[],
  there: (i: number) => boolean,
  full: number,
  weight: number,
  air: number,
): number {
  const is = factsOf(def, fins);
  if (!is?.wheels) return Infinity;
  const { now, all } = left(fins, there);
  const holds =
    ((is.holds[1] + (is.holds[0] - is.holds[1]) * full) * now) / (all || 1);
  return Math.sqrt(weight / Math.max(1e-9, 0.5 * air * holds));
}
/**
 * Its wings as plane mode counts them: the lift of those still there per radian (m²), and tip to tip (m). The lift is what the
 * builder finds its tail can hold up, shared over the angle to the stall; full: how much of its propellant is left, 0 to 1.
 */
export function wingsOf(
  def: Compiled,
  fins: Surface[],
  there: (i: number) => boolean,
  full: number,
): { lift: number; span: number } {
  const { now, all, span } = left(fins, there);
  const is = factsOf(def, fins);
  const holds = is ? is.holds[1] + (is.holds[0] - is.holds[1]) * full : 0;
  const { stall } = carriers(fins, () => true);
  return {
    lift: holds > 0 ? (holds / (0.85 * stall)) * (now / all) : now,
    span,
  };
}
/** The wing still there (lift per radian, m²), all it had, and the reach of what is left, m. */
function left(fins: Surface[], there: (i: number) => boolean) {
  let now = 0;
  let all = 0;
  let span = 1;
  for (const f of fins) {
    if (f.body || Math.abs(f.n[2]) <= 0.7) continue;
    all += f.slope * f.area;
    if (!there(f.i)) continue;
    now += f.slope * f.area;
    span = Math.max(
      span,
      2 * (Math.abs(f.pos[0]) + 0.55 * Math.sqrt((f.aspect * f.area) / 2)),
    );
  }
  return { now, all, span };
}
/** How hard the winch pulls, in the glider's weights: up to its own, taken up gently in the first moments (t, s), and easing off near twice the slowest speed it flies at. */
export const cablePull = (t: number, speed: number, slowest: number) =>
  Math.max(0, Math.min(1, t / 1.5, 0.12 * (2 * slowest - speed)));
/**
 * On the winch's cable, how steeply plane mode climbs, rad: more as it gets away from the ground (clear, m under it) and has
 * the speed for what its wings carry (fast: times the slowest that does), and level as the cable comes near its steepest (left, rad).
 */
export function cableClimb(clear: number, fast: number, left: number): number {
  const part = (x: number) => Math.max(0, Math.min(1, x));
  const high = clear < 1e6 ? part((clear - 2) / 40) : 1;
  return (0.08 + 0.58 * high) * part((fast - 1) / 0.25) * part(left / 0.3);
}
/** Nearer to the ground than this, m, a plane that nothing pushes is landing; let go, it sinks this fast, m/s. */
const SETTLES = 15;
const SETTLE = 1;
/** And with its flaps out, whose drag soon slows it, never faster than this to gain speed: it is there before it stalls. */
const SETTLES_MOST = 1.5;
const RAD = Math.PI / 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** How an ordered course is coming along: when its pitch last got nearer, and how near it has come (rad). */
export interface Flown {
  asked: Course;
  best: number;
  since: number;
  done: boolean;
}
/**
 * An order to point somewhere, flown as an autopilot would: it banks round to the heading and climbs or sinks toward the
 * pitch (here the way it goes, not the nose: 0 is level flight), as far as plane mode lets wings and engine go. null: there is no need, it can simply turn its nose there.
 * north, east: of where it is (world). flown: what this returned last, for the same order.
 */
function flyCourse(
  o: Plane & { north: Vec3; east: Vec3; t: number; fast: boolean },
  asked: Course,
  flown: Flown | null,
  h: number,
): { rate: Vec3; flown: Flown; gaveUp: boolean } | null {
  const climb = Math.asin(
    Math.max(-1, Math.min(1, dot(o.v, o.up) / Math.max(1, len(o.v)))),
  );
  if (Math.abs(climb) > 75 * RAD) return null; // straight up or down there is no heading to bank to
  const off = wrap(
    asked.heading * RAD - Math.atan2(dot(o.v, o.east), dot(o.v, o.north)),
  );
  // (by what it says: every message to the sim brings a copy)
  const same =
    flown?.asked.pitch === asked.pitch && flown.asked.heading === asked.heading
      ? flown
      : null;
  // (near the speed of sound and past it, a few degrees round and no nearer the stall than its wings go: turned there as it is)
  if (
    !same &&
    o.fast &&
    Math.abs(off) < 5 * RAD &&
    Math.abs(asked.pitch * RAD - climb) < 0.85 * o.stall
  )
    return null;
  const goal = asked.pitch * RAD;
  const now = same ?? { asked, best: Infinity, since: o.t, done: false };
  const short = Math.abs(goal - climb);
  if (short < now.best - 0.5 * RAD || Math.abs(off) > 5 * RAD) {
    now.best = short;
    now.since = o.t;
  }
  // (nearer than this the bank for it is one that plane mode levels)
  const there = Math.abs(off) < 4 * RAD && short < 1.5 * RAD;
  const gaveUp = !now.done && !there && o.t - now.since > 5;
  now.done ||= there || gaveUp;
  // Out of a dive it pulls all the wings have; else firmly.
  const dives = climb < -0.1 && goal > climb;
  const [rate] = flyLevel(
    {
      ...o,
      input: { pitch: 0, yaw: 0, roll: 0 },
      level: {
        bank: Math.max(-0.7, Math.min(0.7, 1.5 * off)),
        climb: goal,
        height: null,
      },
      most: dives ? 6 : o.most,
      pull: dives ? 5 : 2,
    },
    h,
  );
  return { rate, flown: now, gaveUp };
}
/** What an ordered course asks of the flight that flies it. */
interface Flying {
  t: number;
  airflow: { mach: number };
  body: Lean;
  slowestNow(): number;
  say(text: string): void;
}
/** What is asked is within 20° of the way it goes, up or down. */
const nearPath = (o: Plane, asked: Course) =>
  Math.abs(
    asked.pitch * RAD -
      Math.asin(Math.max(-1, Math.min(1, dot(norm(o.v), o.up)))),
  ) <
  20 * RAD;
/**
 * An order to point somewhere, where its wings are what flies it: in thick enough air, faster than its slowest, and not past
 * the speed of sound only for a course near its path (coming home from space it is held far past its stall, to slow it). Once
 * flown so, it is seen through, however fast the plane gets on the way.
 */
export class Ordered {
  private flown: Flown | null = null;
  /** It is over once the nose is no longer told to point somewhere. */
  heed(sas: string, input: Pick<ControlInput, "course">) {
    if (sas !== "target" || !input.course) this.flown = null;
  }
  /** The turning rate that flies it. null: not on the wings, the nose just turns there. */
  fly(
    by: Flying,
    o: Plane,
    asked: Course | null | undefined,
    h: number,
  ): Vec3 | null {
    const got =
      asked &&
      o.air > 0.2 &&
      (this.flown || by.airflow.mach < 0.9 || nearPath(o, asked)) &&
      len(o.v) > by.slowestNow()
        ? this.round(by, o, asked, h)
        : null;
    this.flown = got?.flown ?? null;
    return got?.rate ?? null;
  }
  private round(by: Flying, o: Plane, asked: Course, h: number) {
    // (the axis of the world it is at: the page's northHere is not set where the sim runs)
    const north = norm(northRaw(poleOf(by.body), o.up));
    const got = flyCourse(
      {
        ...o,
        north,
        east: cross(north, o.up),
        t: by.t,
        fast: by.airflow.mach >= 0.9,
      },
      asked,
      this.flown,
      h,
    );
    if (got?.gaveUp) {
      const climb = Math.asin(Math.max(-1, Math.min(1, dot(norm(o.v), o.up))));
      by.say(
        `It can't climb at ${Math.round(asked.pitch)}°: ${Math.round(climb / RAD)}° is what it has`,
      );
    }
    return got;
  }
  /** Once it is there, what plane mode goes on keeping: wings level and the climb asked for, not the bank and path of the moment it was near enough. */
  kept(): Level | null {
    return this.flown?.done
      ? { bank: 0, climb: this.flown.asked.pitch * RAD, height: null }
      : null;
  }
  /** For the snapshot: still on the way, or as near as it gets. */
  told(by: { mode: string; contact: { touching: boolean } }): {
    course?: "turning" | "done";
  } {
    // (on the ground its wings fly nothing)
    if (by.mode !== "flight" || by.contact.touching) this.flown = null;
    return this.flown ? { course: this.flown.done ? "done" : "turning" } : {};
  }
}
/**
 * Plane mode: the turning rate that banks, climbs and turns it as asked, without slipping sideways and without stalling. Own axes:
 * the belly is +Z and the right wing -X, so its nose goes up about -X, to the right about +Z, and it banks right about +Y.
 */
export function flyLevel(o: Plane, h: number): [Vec3, Level] {
  const { pitch, yaw, roll } = o.input;
  const back: Quat = conj(o.q);
  const { up, v: vw } = o;
  const v = qRotate(back, vw);
  const s = Math.max(1, len(v));
  const u = qRotate(back, up);
  const g = o.weight / o.mass;
  const bank = Math.atan2(u[0], -u[2]);
  const climb = Math.asin(Math.max(-1, Math.min(1, dot(vw, up) / s)));
  const angle = Math.atan2(v[2], Math.max(0.1, v[1]));
  const slip = Math.atan2(v[0], Math.max(0.1, v[1]));
  const on = o.level ?? {
    bank: Math.abs(bank) < 1 ? bank : 0,
    climb: Math.max(-0.15, Math.min(0.4, climb)),
    height: null,
  }; // out of a tumble or a steep dive, it levels off
  const q = 0.5 * o.air * s * s;
  const nAvail = (q * o.lift * 0.85 * o.stall) / o.weight; // g its wings can carry now
  // Banking: A and D roll it, as far as its wings can hold the height; let go near level, it levels.
  const aside = -yaw;
  const up1 = -pitch;
  // Sinking under the height it keeps, its engine can't pay for so steep a turn: it banks less, down to about 50°. Gliding, it
  // can't keep its height anyway: it banks as asked and noses down for the speed the turn takes.
  const sunk = (on.height ?? o.altitude) - o.altitude;
  const sinks = o.glides || !!o.cable;
  const MOST = sinks
    ? 0.9
    : Math.max(
        0.35,
        Math.min(
          Math.max(0.85, 1.32 - 0.02 * sunk),
          Math.acos(1 / Math.max(1, Math.min(0.8 * nAvail, o.most))),
        ),
      );
  const quick = o.cable
    ? 0.6
    : Math.max(0.4, Math.min(2.5, (0.12 * s) / o.span)); // rad/s
  const was = on.bank;
  if (aside) on.bank += aside * quick * h;
  else if (o.cable || Math.abs(on.bank) < 0.09) on.bank = 0;
  on.bank = Math.max(-MOST, Math.min(MOST, on.bank));
  const turns = aside && !o.cable ? (on.bank - was) / h : 0;
  const quickest = Math.max(1.2, quick);
  const rolls = Math.max(
    -quickest,
    Math.min(quickest, turns + 2.2 * (on.bank - bank)),
  );
  // Climbing: the stick asks for more or less than its weight; let go, it keeps the climb, or near level the height.
  const c = Math.max(0.24, Math.cos(bank));
  const cc = Math.cos(climb);
  // Too slow for it, it goes down instead: a glide at a fifth over the speed that just carries it.
  const least = s / Math.sqrt(Math.max(1e-3, sinks ? nAvail * c : nAvail)); // under power the bank gives way instead
  const most = -0.1 + (1.2 * (s - 1.18 * least)) / least;
  const toward = (want: number, up = o.pull ?? 0.8) =>
    (cc + Math.max(-0.8, Math.min(up, (0.9 * s * (want - climb)) / g))) / c; // g that bring it to that climb
  const line = o.cable;
  const hung = line?.pull
    ? Math.max(0, qRotate(back, scale(line.way, line.pull / o.weight))[2])
    : 0; // g the cable pulls it down with, for its wings to carry too
  let load: number;
  const top = Math.min(nAvail, o.most);
  if (up1) {
    if (line)
      load = toward(line.climb(s, hung)) + up1 * (up1 > 0 ? 1.6 : 1); // on the cable it goes on climbing, more or less steeply
    else if (up1 < 0)
      load = (cc / c) * (1 + up1); // down to none
    else if (o.clear < 15)
      load = cc / c + 1.6 * up1; // near the ground it is a flare
    else {
      const more = Math.max(0, top - cc / c);
      load = cc / c + up1 * more;
      // no steeper than it has the speed for
      load = Math.min(
        load,
        Math.max(cc / c - 0.8, toward(most, Math.max(0.8, more))),
      );
    }
    on.climb = climb;
    on.height = null;
    on.speed = line ? null : s;
  } else {
    on.climb ??= climb;
    // A glider has no height to keep, nor a path: in rising air it would only dive, faster and faster. It is trimmed for a
    // speed: the one the stick was let go at, or else that of its best glide. (Near the ground it is the path that counts.)
    const trimmed = o.glider && o.clear > 15;
    if (trimmed) {
      on.climb = climb;
      on.height = null;
    } else if (o.glider && on.climb > -0.2)
      on.climb = Math.max(on.climb, -0.055); // (let go over the runway, it comes down gently)
    // Coming in to land (nothing pushes it, the ground is near), let go it settles: keeping its height it would float past the
    // end of the runway. A steeper way down is the pilot's to break. What it was asked to keep stays: pushed again, it keeps that.
    const settles = o.glides && !o.glider && !line && o.clear < SETTLES;
    if (settles) on.height = null;
    if (
      !trimmed &&
      !settles &&
      on.height === null &&
      Math.abs(on.climb) < 0.035
    )
      on.height = o.altitude;
    load = line
      ? toward(line.climb(s, hung))
      : toward(
          Math.min(
            trimmed
              ? -0.06 +
                  (1.2 * (s - Math.max(on.speed ?? 0, 1.33 * least))) / least
              : settles && o.flaps
                ? Math.max(most, -SETTLES_MOST / s)
                : most,
            on.height !== null
              ? Math.max(
                  -0.12,
                  Math.min(0.12, (0.25 * (on.height - o.altitude)) / s),
                )
              : trimmed
                ? 0.3
                : settles
                  ? Math.min(on.climb, -SETTLE / s)
                  : on.climb,
          ),
        );
  }
  // On Easy it comes down gently whatever is asked: no faster than about 1 m/s as the wheels meet the ground.
  // (no higher up: eased off early, a fast plane floats past the end of the runway)
  if (help === "easy" && !line && o.clear > 0.3 && o.clear < 6) {
    const sink = 1 + 0.6 * o.clear;
    load = Math.max(load, toward(-Math.asin(Math.min(0.5, sink / s)), 1.2));
  }
  const per = Math.max(0.5, (q * o.wings * 4) / o.weight);
  const feels = o.carried; // g for each radian it meets the air at
  const quickly = 1.8 * firm(per); // it comes back to its angle, a second
  let lift =
    (g / s) * (load - cc * Math.cos(bank)) +
    (quickly * (load + hung - feels)) / per;
  const room = 0.85 * o.stall - angle; // no nearer to the stall than this
  // In a hard turn its path comes round under it, and the nose has to keep up with that to stay at its angle.
  const round =
    line || o.clear < 15
      ? 0
      : Math.max(0, (g / s) * (feels - cc * Math.cos(bank)));
  lift = Math.max(-0.7, Math.min(0.7, Math.min(lift, 2.5 * room + round)));
  const right = (g / s) * Math.sin(bank) * cc - 1.5 * slip - roll * 0.15;
  return [[-lift, rolls, Math.max(-0.6, Math.min(0.6, right))], on];
}
