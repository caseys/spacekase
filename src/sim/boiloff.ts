/**
 * Cold propellant boils away in sunlight: each kind at its own rate (propellants.ts `boil`), times the level's share of it
 * (difficulty.ts) and how much of the ship faces the star. None in shadow, nor on the ground at a base, where it is topped up. No alarm and no warp stop: it is slow, and warped through on purpose. What boils off the ship
 * flown shows as a breath of gas from a tank's vents now and then. Where those are, for the sim and whoever draws it.
 */
import { PHYSICS_WARP_MAX } from "../config";
import { siteOn } from "../terrain/sites";
import { partDef } from "../vessel/catalog";
import { orient, type CPart } from "../vessel/craft";
import { PROPELLANTS } from "../vessel/propellants";
import { BODIES, sunAt } from "./bodies";
import { difficulty } from "./difficulty";
import { sunlight } from "./power";
import { add, dot, norm, qRotate, scale, type Quat, type Vec3 } from "./vec";
import type { Flight } from "./flight";
import type { FlightSave } from "./protocol";

const DAY = 86400;
/** s of game time from one look at the tanks to the next, and from one breath to the next (some of the looks). */
const LOOKED = 1;
const BREATH = 3;
/** How many times `every` s have gone by at t. (A clock added up in steps may fall a hair short of the full second.) */
const beats = (t: number, every: number) => Math.floor((t + 1e-6) / every);

/** Of a side-on ship's share of sunlight: end on, and with a heat shield toward the star. */
const END = 1 / 3;
const SHIELDED = 0.1;

/**
 * How much of a ship the star sees, 0 to 1: side on 1, end on a third, its heat shield toward the star a tenth, in shadow
 * nothing. shield: it has one on its tail. light: the sunlight there, if known. A solar heating of the hull should go by the same.
 */
export function sunOn(
  { body, r, q }: { body: number; r: Vec3; q: Quat },
  t: number,
  shield: boolean,
  light = sunlight(BODIES[body], r, t),
): number {
  const B = BODIES[body];
  if (!(light > 0)) return 0;
  const sun = sunAt(B, r, t);
  const c = dot(qRotate(q, [0, 1, 0]), sun.to) / sun.far; // nose toward it: 1
  const end = shield && c < 0 ? SHIELDED : END;
  return 1 - (1 - end) * c * c;
}

/** It has a heat shield on its tail. */
export const shielded = (f: Pick<Flight, "def" | "stageIdx" | "fitted">) => {
  const tail = f.def.heatBot[f.stageIdx];
  return !!tail.shield && f.fitted(tail.id);
};

/** Something in its tanks may boil away. */
export const boils = (f: Pick<Flight, "def" | "prop">) =>
  f.def.pools.some((p, i) => PROPELLANTS[p.fuel ?? ""]?.boil && f.prop[i] > 0);

/** The kg left in each pool after dt seconds of these fuels. sun: how much of it the star sees (sunOn). null: nothing boils. */
function left(
  fuels: readonly (string | undefined)[],
  prop: readonly number[],
  at: Pick<FlightSave, "mode" | "pf"> & { body: number },
  dt: number,
  sun: () => number,
): number[] | null {
  const share = difficulty().boil;
  const rates = fuels.map((k) => PROPELLANTS[k ?? ""]?.boil ?? 0);
  if (!share || !(dt > 0) || !rates.some((x, i) => x && prop[i] > 0))
    return null;
  const b = BODIES[at.body];
  if (at.mode === "landed" && at.pf && siteOn(b.id, norm(at.pf), b.radius))
    return null;
  const lit = share * sun();
  if (!(lit > 0)) return null;
  return prop.map((kg, i) =>
    rates[i] ? kg * Math.exp((-rates[i] * lit * dt) / DAY) : kg,
  );
}

/** How far up a tank its vents sit, and which way round, where nothing says otherwise. */
const HIGH = 0.86;
const ROUND = (3 * Math.PI) / 4;

/**
 * The vents of a tank holding this: an opposite pair, which blow together so that neither pushes nor turns the ship. For
 * each: where it is on the hull and which way it points (the part's own axes), the angle of that, and the tank's radius
 * there. On a tank that stands off the middle they blow along its side, not into the middle. None: what it holds keeps,
 * or it is no tank.
 */
export function ventsOf(p: CPart, fuel: string | undefined) {
  const d = partDef(p.def);
  if (d.prop <= 0 || !PROPELLANTS[fuel ?? ""]?.boil) return [];
  const inward = (a: number) =>
    Math.abs(
      dot(orient(p, [Math.cos(a), 0, Math.sin(a)]), [p.pos[0], 0, p.pos[2]]),
    );
  const side = ROUND + Math.PI / 2;
  const first = inward(side) + 0.05 < inward(ROUND) ? side : ROUND;
  const r = d.rBot + (d.rTop - d.rBot) * HIGH;
  return [first, first + Math.PI].map((a) => {
    const out: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    const at: Vec3 = [out[0] * r, d.h * HIGH, out[2] * r];
    return { at, out, a, r };
  });
}

/** Gas from one of the cold tanks, each in turn. Not in faster warp, where it would never stop. */
function breathe(f: Flight, dt: number) {
  const n = beats(f.t, BREATH);
  if (f.warp > PHYSICS_WARP_MAX || n === beats(f.t - dt, BREATH)) return;
  const cold = f.def.parts.flatMap((p, i) => {
    const vents =
      f.fitted(i) && f.prop[p.pool] > 0
        ? ventsOf(p, f.def.pools[p.pool].fuel)
        : [];
    return vents.length ? [{ p, vents }] : [];
  });
  if (!cold.length) return;
  const { p, vents } = cold[n % cold.length];
  for (const vent of vents) {
    const out = orient(p, vent.out);
    const at = add(add(p.pos, orient(p, vent.at)), scale(out, 0.03)); // (just off the skin)
    at[1] -= f.bottomAt(f.stageIdx);
    f.crowd.boiled(qRotate(f.q, at), qRotate(f.q, out));
  }
}

/** A flown ship, dt seconds on. Worked out as each second of the clock goes by, for all that have: nothing is remembered between them. */
export function boilOff(f: Flight, dt: number) {
  const secs = LOOKED * (beats(f.t, LOOKED) - beats(f.t - dt, LOOKED));
  if (secs <= 0) return;
  f.haze.venting = false;
  if (f.mode === "destroyed") return;
  const fuels = f.def.pools.map((p) => p.fuel);
  const at = { mode: f.mode, pf: f.pf, body: f.body.id };
  const shield = shielded(f);
  const now = left(fuels, f.prop, at, secs, () => {
    if (secs <= LOOK)
      return sunOn(
        { body: f.body.id, r: f.r, q: f.q },
        f.t,
        shield,
        f.power.sunNow(),
      );
    const seen = f.power.seenOver(f.t - dt, f.t);
    if (seen !== null) return seen;
    const path = f.power.path(true);
    const where = (t: number) => ({ ...path.at(t), body: f.body.id });
    return sunOver(where, f.t - secs, f.t, path.cycle, shield);
  });
  if (!now) return;
  if (f.def.parts.some((p, i) => f.fitted(i) && now[p.pool] < f.prop[p.pool]))
    f.haze.venting = true;
  now.forEach((kg, i) => (f.prop[i] = kg));
  breathe(f, dt);
}

/** s between looks at where a ship left alone is, and the most looks. */
const LOOK = 60;
const LOOKS = 200;

/** How much of the ship the star saw from t0 to t1 (sunOn), on the whole. */
function sunOver(
  where: (t: number) => { body: number; r: Vec3; q: Quat },
  t0: number,
  t1: number,
  cycle: number,
  shield: boolean,
) {
  const n = Math.min(LOOKS, Math.ceil((t1 - t0) / LOOK));
  const rounds = Math.floor((t1 - t0) / cycle);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    // Evenly over the time, or over the round where it goes round often: each look at another place of it, in another round.
    const at = (i + 0.5) / n;
    const x =
      rounds >= 1
        ? t0 + (Math.floor(at * rounds) + at) * cycle
        : t0 + (t1 - t0) * at;
    sum += sunOn(where(x), x, shield);
  }
  return sum / n;
}

/** What a ship left alone has by time t; where: its place then; cycle: s after which it is back where it was (an orbit, a day on the ground). Only a save with its fuels told apart can lose any. */
export function boiledBy(
  s: FlightSave,
  t: number,
  where: (t: number) => { body: number; r: Vec3; q: Quat },
  cycle = Infinity,
): { prop?: number[] } {
  const fuels = s.fuels?.map((k) => k.split(":")[1]);
  const sun = () => sunOver(where, s.t, t, cycle, !!s.shield);
  const prop = fuels && left(fuels, s.prop, s, t - s.t, sun);
  return prop ? { prop } : {};
}
