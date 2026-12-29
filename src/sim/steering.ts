import { Quat, Vec3, add, dot, len, qRotate, scale, sub } from "./vec";
import type { SasMode } from "./sas";
import { aimsInForce, type Wanted } from "./values";

/** Where a hold points that is given its direction from elsewhere: by the page (a burn, a body), or by the climb. */
export const pointed = (
  sas: SasMode,
  given: Vec3 | null | undefined,
  climb: { aim: Vec3 | null },
): Vec3 | null =>
  sas === "climb"
    ? climb.aim
    : sas === "maneuver" || sas === "body"
      ? (given ?? null)
      : null;

/**
 * What a mod's `control` aims ask of the ship, followed each tick: a place to hold off a ship, a way to point (the throttle is a plain stick).
 * A mod says an aim a few times a second; the turning, burning and pushing every tick is done here, by the game.
 * Nothing is remembered but the aim: where the target is now comes from where it was seen and how it moves.
 */

/** A place to hold off a ship: where the ship is from here and how it moves against us (world axes, as of time `at`), its port's way out. */
export interface Place {
  d: Vec3;
  v: Vec3;
  axis?: Vec3 | null;
  at: number;
  /** How far off to hold, m. */
  off: number;
  /** Close in no faster than this, m/s, and no slower than `least` till near. */
  most?: number;
  least?: number;
}
/** A change of velocity still to be made, world axes, m/s: by the main engine, opened so far once the nose is along it, or else by RCS. */
export interface Push {
  dv: Vec3;
  main?: boolean;
  throttle?: number;
}
/** What `control` holds as aims. */
export interface Aims {
  place?: Place;
  push?: Push;
  /** A direction, or the player's target. */
  point?: { dir?: Vec3; target?: boolean };
}

/** Close in no faster than this, m/s, and no slower than LEAST till near. */
export const MOST = 20;
export const LEAST = 0.5;
/** It takes this long to close a distance, s: the speed falls as it gets near. */
export const PACE = 60;
/** A change bigger than this, m/s, and further off than FAR m, goes to the main engine. */
export const BIG = 3;
const FAR = 200;
/** Here, and this still, it is there, m and m/s. */
export const THERE = 1.5;
export const STILL = 0.1;

const unit = (a: Vec3): Vec3 => scale(a, 1 / (len(a) || 1));
const clamp = (x: number) => Math.max(-1, Math.min(1, x));
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** Where to hold, from the ship, and how it moves against the ship, with what was seen moved on to time t. */
export function held(p: Place, t: number) {
  const d = add(p.d, scale(p.v, t - p.at));
  const hold = p.axis
    ? add(d, scale(unit(p.axis), p.off))
    : sub(d, scale(unit(d), p.off));
  return { d, hold, now: scale(p.v, -1) };
}
/** What the ship is, for the aims to work from: its attitude and time, the way to the player's target if there is one. */
export interface Ship {
  t: number;
  q: Quat;
  /** The way to the player's target from the ship, world axes, if there is one. */
  toTarget: () => Vec3 | null;
}

/**
 * The controls the aims call for now (what is not said stays the pilot's), and whether RCS must be on for them.
 * Same guidance as the autopilot's rendezvous had: the speed wanted falls with the distance; a big change far off goes to
 * the main engine, pointed along it; the rest is RCS translation with the nose on the target (or its port).
 */
export function follow(a: Aims, s: Ship): { wanted: Wanted; rcs: boolean } {
  const w: Wanted = {};
  let rcs = false;
  if (a.point) {
    const dir = a.point.dir ?? (a.point.target ? s.toTarget() : null);
    if (dir && len(dir) > 0) {
      w.sas = "maneuver";
      w.targetDir = unit(dir);
    }
  }
  const p = a.place;
  if (p) {
    const { d, hold, now } = held(p, s.t);
    const far = len(hold);
    // Closing speed wanted: falling with the distance, and none once there.
    const speed =
      far < THERE
        ? 0
        : Math.min(p.most ?? MOST, Math.max(p.least ?? LEAST, far / PACE));
    const want = scale(unit(hold), Math.min(speed, far / 2));
    const dv = sub(want, now);
    w.sas = "maneuver";
    if (len(dv) > BIG && far > FAR) {
      // The main engine: point along the change, then burn till it is made.
      const way = unit(dv);
      const nose = qRotate(s.q, [0, 1, 0]);
      w.targetDir = way;
      w.throttle = dot(nose, way) > 0.995 ? Math.min(1, len(dv) / 15) : 0;
      w.tx = w.ty = w.tz = 0;
    } else {
      // RCS, nose toward the target (or its port, to dock from).
      rcs = true;
      const local = qRotate(conj(s.q), dv);
      const gain = 2; // full push at half a m/s to make up
      w.throttle = 0;
      w.targetDir = p.axis ? scale(unit(p.axis), -1) : unit(d);
      w.tx = clamp(local[0] * gain);
      w.ty = clamp(local[1] * gain);
      w.tz = clamp(local[2] * gain);
    }
    w.pitch = w.yaw = w.roll = 0;
  }
  const u = a.push;
  if (u && len(u.dv) > 0) {
    w.sas = "maneuver";
    if (u.main) {
      const way = unit(u.dv);
      w.targetDir = way;
      const along = dot(qRotate(s.q, [0, 1, 0]), way) > 0.995;
      w.throttle = along ? Math.min(1, u.throttle ?? len(u.dv) / 15) : 0;
      w.tx = w.ty = w.tz = 0;
    } else {
      rcs = true;
      const local = qRotate(conj(s.q), u.dv);
      const gain = 2; // as for a place
      const to = s.toTarget();
      w.throttle = 0;
      w.targetDir = to ? unit(to) : undefined;
      w.tx = clamp(local[0] * gain);
      w.ty = clamp(local[1] * gain);
      w.tz = clamp(local[2] * gain);
    }
    w.pitch = w.yaw = w.roll = 0;
  }
  return { wanted: w, rcs };
}

/** The aims as a mod set them (src/gate/physics.ts `control`): only what is well formed. */
export function aimsOf(is: unknown): Aims | null {
  if (typeof is !== "object" || is === null) return null;
  const o = is as Record<string, any>;
  const v3 = (x: unknown): Vec3 | null =>
    Array.isArray(x) && x.length === 3 && x.every(Number.isFinite)
      ? (x as Vec3)
      : null;
  const a: Aims = {};
  if (o.point) {
    const dir = v3(o.point.dir);
    if (dir) a.point = { dir };
    else if (o.point.target) a.point = { target: true };
  }
  const dv = v3(o.push?.dv);
  if (dv)
    a.push = {
      dv,
      main: !!o.push.main,
      throttle: Number.isFinite(o.push.throttle) ? o.push.throttle : undefined,
    };
  if (o.place) {
    const d = v3(o.place.d);
    const v = v3(o.place.v);
    if (d && v && Number.isFinite(o.place.at) && Number.isFinite(o.place.off))
      a.place = {
        d,
        v,
        axis: v3(o.place.axis),
        at: o.place.at,
        off: o.place.off,
        most: Number.isFinite(o.place.most) ? o.place.most : undefined,
        least: Number.isFinite(o.place.least) ? o.place.least : undefined,
      };
  }
  return a.place || a.push || a.point ? a : null;
}

/** The flight, as the aims need it. */
interface Flying {
  t: number;
  q: Quat;
  rcsOn: boolean;
  toggleRcs(): void;
  towardTarget(): Vec3 | null;
}
/** What the controls are with the aims followed (switching RCS on when they push with it): `wanted` is the values' own. */
export function steer(f: Flying, wanted: Wanted | null): Wanted | null {
  const aims = aimsInForce();
  if (!aims) return wanted;
  const a = follow(aims, { t: f.t, q: f.q, toTarget: () => f.towardTarget() });
  if (a.rcs && !f.rcsOn) f.toggleRcs();
  return { ...wanted, ...a.wanted };
}
