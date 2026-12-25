import type { Parts } from "../../src/gate/surface";
import type { FlightState } from "../../src/plugins/api";
import { Ascent, type Wish } from "./ascent";
import { GaveUp, type Pilot } from "./pilot";

// Launch to target: when to leave the pad, so that the ship comes up in the plane of the target's orbit with the target a
// little ahead. The pad turns under that plane twice a day at most, so the wait is weighed against how far off each of the
// two would be. Close, not exact: Match planes, Intercept and Rendezvous do the rest.

type Vec = [number, number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: Vec): Vec => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const DEG = 180 / Math.PI;

export interface Launch {
  /** When to leave the ground, the world's time, s. */
  at: number;
  /** How far the pad is from the target's plane then, degrees. */
  off: number;
  /** How far ahead of the ship the target will be, once that is in orbit, degrees. */
  lead: number;
  wish: Wish;
}

/** Looked for over so many turns of the world, this often, s, or in so many looks at most. */
const DAYS = 10;
const STEP = 10;
const LOOKS = 20000;
/** The ship is to come up this far behind the target, degrees. */
const BEHIND = 5;
/** And this far below it, m. */
const BELOW = 10_000;
/** From the ground to orbit: how long, s, and what share of a round at that height is flown meanwhile. */
const CLIMB = 330;
const ROUND = 0.6;
/** From the order to launch to leaving the ground, s. */
const COUNT = 8;
/** The climb is under way across the plane this long after the launch, s: that is when the pad is to be under it. */
const MIDDLE = 40;

/** The target, if it goes round the world the ship stands on: a ship or a moon. */
function targetOf(ctx: Parts, s: FlightState) {
  const ships = ctx.world.ships ?? [];
  const me = ships.find((x) => x.flying);
  if (
    !ctx.world.bodies ||
    !me ||
    !s.target ||
    s.target_periapsis === null ||
    s.target_periapsis <= 0 ||
    !Number.isFinite(s.target_apoapsis)
  )
    return null;
  const name = s.target;
  // (Two ships may have one name: the one as far off as the target is.)
  const where = (x: (typeof ships)[number]) =>
    ctx.world.positionAt(x, s.world_time);
  const far = (x: (typeof ships)[number]) => {
    const from = where(me);
    return Math.abs(
      Math.hypot(...where(x).map((v, i) => v - from[i])) -
        (s.target_distance ?? 0),
    );
  };
  const thing =
    ships
      .filter((x) => !x.flying && x.name === name && x.orbit)
      .sort((x, y) => far(x) - far(y))
      .at(0) ?? ctx.world.bodies?.find((x) => x.name === name);
  return thing ? { thing, low: s.target_periapsis } : null;
}
/** Whether there is anything to launch to from here. */
export const canLaunch = (ctx: Parts, s: FlightState) =>
  s.situation === "on the pad" && targetOf(ctx, s) !== null;

/** The best moment to launch, from now on. Null: no target, or no world to launch from. */
export function launchFor(ctx: Parts, f: FlightState): Launch | null {
  const target = targetOf(ctx, f);
  const b = ctx.world.bodies?.find((x) => x.name === f.body);
  if (!target || !b) return null;
  const now = f.world_time;
  const from = (t: number) =>
    sub(ctx.world.positionAt(target.thing, t), ctx.world.positionAt(b, t));
  const plane = unit(cross(from(now), from(now + 60)));

  // Low enough to catch up, but no higher than is usual here: a far target is met by a transfer from there.
  const altitude = Math.max(
    b.space * 1.06,
    Math.min(target.low - BELOW, b.space * 1.5),
  );
  // The pad goes round the pole; its own speed says how fast.
  const r = f.position as Vec;
  const pole = b.pole;
  const up = dot(r, pole);
  const flat = sub(r, [pole[0] * up, pole[1] * up, pole[2] * up]);
  const side = cross(pole, flat);
  const turn = dot(f.velocity as Vec, side) / (dot(flat, flat) || 1);
  const pad = (t: number): Vec => {
    const c = Math.cos(turn * (t - now));
    const s = Math.sin(turn * (t - now));
    return unit(
      [0, 1, 2].map((i) => pole[i] * up + flat[i] * c + side[i] * s) as Vec,
    );
  };
  const flown =
    CLIMB * ROUND * Math.sqrt(b.mu / (b.radius + altitude) ** 3) * DEG;

  const span = Math.min((DAYS * 2 * Math.PI) / Math.abs(turn || 1e-9), 3e7);
  const step = Math.max(STEP, span / LOOKS);
  let best: Launch | null = null;
  let least = Infinity;
  for (let t = now + COUNT + 5; t < now + span; t += step) {
    const waited = (t - now) / 86400;
    if (waited > least) break;
    const off = Math.abs(Math.asin(dot(pad(t + MIDDLE), plane))) * DEG;
    if (off + waited > least) continue;
    const here = pad(t);
    const there = from(t + CLIMB);
    const ahead =
      Math.atan2(dot(cross(here, there), plane), dot(here, there)) * DEG -
      flown;
    const lead = ((((ahead - 1) % 360) + 360) % 360) + 1;
    // A degree of plane costs as much as a day's wait, or as 40 degrees more to catch up.
    const cost = off + waited + Math.abs(lead - BEHIND) / 40;
    if (cost < least) {
      least = cost;
      best = {
        at: t,
        off,
        lead,
        wish: {
          altitude,
          inclination: Math.acos(dot(plane, pole)) * DEG,
          plane,
        },
      };
    }
  }
  return best;
}

/** Waits for the moment, launches, and flies the ship up into the plane. */
export async function flyLaunch(p: Pilot, l: Launch) {
  await p.look();
  if (p.s.burns)
    throw new GaveUp("Delete the burns planned first: it plans its own");
  const left = () => l.at - COUNT - p.s.world_time;
  p.tell("Waiting for the launch window");
  // (Again, if an alarm ended the warp on the way.)
  while (left() > 20) {
    const in_seconds = left() - 5;
    await p.order(() => p.ctx.clock.warpTo({ what: "time", in_seconds }));
    await p.wait(["warp > 1"], 2);
    await p.wait(["warp <= 1"], 3600);
  }
  while (left() > 0.5) await p.pause(Math.min(1, left()));
  if (p.s.situation !== "on the pad") throw new GaveUp("It has left the pad");
  p.tell("Launching");
  if (p.s.map) await p.order(() => p.ctx.screen.showMap({ open: false }));
  await p.order(() => p.ctx.ship.throttle({ percent: 100 }));
  await p.order(() => p.ctx.ship.stage());
  if (!(await p.wait(["climb > 3"], 30)))
    throw new GaveUp("It didn't leave the pad");
  return new Ascent(p.ctx, l.wish, p.signal, p.tell);
}
