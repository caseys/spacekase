import { BODIES } from "../sim/bodies";
import {
  add,
  cross,
  dot,
  len,
  norm,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { charge } from "../sim/boom";
import type { FlightSave } from "../sim/protocol";
import { attachedAt, type Compiled } from "../vessel/craft";
import { atBody } from "../sim/axis";
import {
  DEEP,
  SMALLEST,
  faceOf,
  impactReach,
  impactSize,
  impacts,
  leftOf,
  setImpacts,
  type Blow,
  type Hole,
  type Impact,
} from "../terrain/impacts";
import { surfaceHeight } from "../terrain/height";
import { isBuiltOn, onStrip, siteDistance } from "../terrain/sites";
import { crewView, live, snap, terrains, wreck } from "./ctx";
import { online } from "./online";
import type { Idle } from "../world/live";
import { send } from "./simLink";
import { askPredictor } from "./targeting";

/**
 * The holes that crashes have left in this world. They are saved with it, fill in slowly, and are gone again when the
 * player goes back to before them. (Not in the shared world: there everybody would have to be told of them.)
 */

/** Kept in one world: the oldest makes room. */
const MOST = 300;
/** m from the middle of a base that stay as they are. */
const BASE = 90;
/** s between looks at whether any has filled in further. */
const EVERY = 5;

/** Every ship that stands on the ground there, planet-fixed; not the one that has just gone up. */
function* standing(body: number, t: number, but?: Idle): Generator<Vec3> {
  const B = BODIES[body];
  if (snap?.body === body && snap.mode !== "destroyed" && snap.ground)
    yield atBody(B, snap.t, snap.r);
  for (const o of snap?.crew?.out ?? [])
    if (o.body === body) yield atBody(B, snap!.t, o.r);
  for (const i of live.idle.values()) {
    if (i === but || i.v.state.mode !== "landed" || i.v.state.body !== body)
      continue;
    yield atBody(B, t, live.pose(i, t).r);
  }
}

type Filled = Pick<FlightSave, "stageIdx" | "prop"> & { lost?: number[] };
/** What there is to go off in a ship as it is now, kg of Kerolox. mono: kg of thruster fuel in it (left out: that aside, as craters have it). */
export const chargeOf = (
  c: Compiled,
  { stageIdx, prop, lost }: Filled,
  mono?: number,
) => charge(c, prop, (s) => attachedAt(c, s, stageIdx), lost, mono);
/** A ship as what strikes the ground. v: m/s over it; q: how it is turned, both in one frame. */
export function blowOf(
  c: Compiled,
  ship: Filled,
  mass: number,
  v: Vec3,
  q: Quat,
): Blow {
  const k = ship.stageIdx;
  return {
    mass,
    charge: chargeOf(c, ship),
    face: faceOf(
      c.top[k] - c.bottomStowed[k],
      Math.sqrt(c.area[k] / Math.PI),
      qRotate(q, [0, 1, 0]),
      v,
    ),
  };
}

/**
 * Something struck the ground or went off on it. at, v: planet-fixed, m and m/s over the ground; h: m over the ground.
 */
export function crater(
  body: number,
  at: Vec3,
  v: Vec3,
  h: number,
  what: Blow,
  /** The ship it was, if not the one flown. */ but?: Idle,
) {
  if (online?.playing()) return;
  const { radius: R, ocean, star } = BODIES[body];
  if (star) return;
  const t = snap?.t ?? live.world.t;
  const dir = norm(at);
  const down = -dot(v, dir);
  let r = impactSize(what, len(v), down);
  // (what goes off over the ground digs less, and soon nothing)
  r *= Math.max(0, 1 - Math.max(0, h) / 30);
  // Not into the sea, a base, or the ground that another ship stands on.
  const high = surfaceHeight(body, dir, R);
  if (ocean) r = Math.min(r, (high - 1) / DEEP);
  r = Math.min(r, (siteDistance(body, dir, R) - BASE) / 1.6);
  for (const p of standing(body, t, but)) {
    const off = len(sub(p, scale(dir, len(p))));
    // (right there it is those who came out of it alive: they end up in the hole)
    if (off > 2) r = Math.min(r, (off - 8) / 1.5);
  }
  if (!(r >= SMALLEST)) return;
  const side = norm(cross(dir, Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const fore = cross(dir, side);
  for (let i = 0; i < 9; i++) {
    const a = (i / 8) * 2 * Math.PI;
    const on = add(scale(side, Math.cos(a)), scale(fore, Math.sin(a)));
    const d = i ? norm(add(dir, scale(on, (r * 1.4) / R))) : dir;
    if (onStrip(body, d, R, 10) || isBuiltOn(body, d, R)) return;
  }
  // Coming in low it makes a longer hole, and throws the ground ahead of it.
  const along = add(v, scale(dir, down));
  const fast = len(along);
  const low = fast / Math.max(1, down);
  const round = (x: Vec3, k: number) =>
    x.map((c) => Math.round(c * k) / k) as Vec3;
  const one: Impact = {
    body,
    dir: round(dir, 1e8),
    r: Math.round(r * 10) / 10,
    seed: Math.round(Math.random() * 9000) / 10,
    t: Math.floor(t * 1000) / 1000, // (never later than what is launched right after it)
  };
  if (fast > 15 && low > 0.6) {
    one.way = round(scale(along, 1 / fast), 1e3);
    one.long = Math.round((1 + Math.min(0.8, (low - 0.6) * 0.3)) * 100) / 100;
  }
  live.world.craters = [...(live.world.craters ?? []), one].slice(-MOST);
  live.keep();
  // (what lay there already is blown away with the ground it lay on)
  wreck.clearRound(t, body, scale(dir, R + high), r * 1.3);
  tellCraters();
}

/** Gone back to time t: those made since never were. */
export function unCrater(t: number) {
  const all = live.world.craters;
  if (all?.some((i) => i.t > t))
    live.world.craters = all.filter((i) => i.t <= t);
  tellCraters();
}

const same = (a: Impact, b: Impact) =>
  a.t === b.t && a.seed === b.seed && a.body === b.body;
/** All that ask for the ground's height are told of the holes there are now, and tiles that change are built again. */
export function tellCraters() {
  const was = impacts();
  const t = Math.max(snap?.t ?? 0, live.world.t);
  const now: Hole[] = online?.playing()
    ? []
    : (live.world.craters ?? [])
        .filter((i) => BODIES[i.body])
        .map((i) => {
          const left = leftOf(i, t);
          const had = was.find((x) => same(x, i));
          if (!had || had.left === left) return had ?? { ...i, left };
          // (nobody is lifted by it: it waits until they have gone)
          const at = scale(i.dir, BODIES[i.body].radius);
          for (const p of standing(i.body, t))
            if (len(sub(p, at)) < impactReach(i)) return had;
          return { ...i, left };
        })
        .filter((i) => i.left > 0);
  const changed = [
    ...was.filter((x) => !now.includes(x)),
    ...now.filter((x) => !was.includes(x)),
  ];
  if (!changed.length) return;
  setImpacts(now);
  live.settle();
  send({ type: "impacts", impacts: now });
  void askPredictor({ kind: "impacts", impacts: now });
  for (const i of changed) terrains.get(i.body)?.renew(i.dir, impactReach(i));
  crewView.settleFlags();
}

let looked = 0;
/** Each frame, now and then: time fills them in. */
export function fillCraters(now: number) {
  if (now - looked < EVERY * 1000) return;
  looked = now;
  if (live.world.craters?.length || impacts().length) tellCraters();
}
