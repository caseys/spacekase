import { SELENE } from "../sim/bodies";
import { partDef } from "./catalog";
import { engineFuel, fuelName } from "./propellants";
import { lightsAt, wrongFuel } from "./feed";
import {
  attachedAt,
  inMode,
  phases,
  type CEngine,
  type Compiled,
} from "./craft";

/** What is aboard of each kind of propellant, and the room for it, in the stage pieces still on: nothing for a ship of the old rule. */
export function onBoard(c: Compiled, prop: readonly number[], k: number) {
  const out = new Map<string, { kg: number; cap: number }>();
  if (c.told)
    c.pools.forEach((p, i) => {
      if (p.cap <= 0 || p.fuel === "solid" || !attachedAt(c, p.seg, k)) return;
      const x = out.get(p.fuel) ?? { kg: 0, cap: 0 };
      out.set(p.fuel, { kg: x.kg + (prop[i] ?? 0), cap: x.cap + p.cap });
    });
  return out;
}
const where = (e: CEngine) => (e.ship ? "aboard" : "in its stage");
const burnsWhat = (c: Compiled, e: CEngine) => {
  const spec = partDef(c.parts[e.part].def).engine!;
  return fuelName(engineFuel(spec, spec.modes?.[e.mode ?? 0]?.id)!);
};
/** This engine is fed what it doesn't burn (feed.ts wrongFuel), in words; "" if not. */
export function misfed(
  c: Compiled,
  e: CEngine,
  k: number,
  prop: readonly number[],
): string {
  const [pool] = wrongFuel(c, e, k, prop);
  return pool === undefined
    ? ""
    : `fed ${fuelName(c.pools[pool].fuel)}, burns ${burnsWhat(c, e)}`;
}
const lacks = (c: Compiled, e: CEngine) =>
  `${partDef(c.parts[e.part].def).short}: no ${burnsWhat(c, e)} ${where(e)}`;
/** What engines of stage k, just fired, that have nothing to burn do instead of lighting. */
export const wontLight = (
  c: Compiled,
  engs: readonly CEngine[],
  k: number,
  prop: readonly number[],
) =>
  engs
    .filter((e) => e.stage === k && e.starved)
    .map((e) => {
      const { short } = partDef(c.parts[e.part].def);
      const wrong = misfed(c, e, k + 1, prop);
      return wrong
        ? `${short} will explode if lit: ${wrong}`
        : `${short} won't light: no ${burnsWhat(c, e)} ${where(e)}`;
    });
/** Tanks that hold the same kind (or neither is a tank). */
export const alike = (
  c: Compiled,
  a: { pool: number } | null,
  b: { pool: number } | null,
) => !!a && !!b && c.pools[a.pool].fuel === c.pools[b.pool].fuel;
/**
 * An engine, in some mode of it, with no tank of its kind in reach: in its own stage or, by a side decoupler that feeds, in what
 * drops first (nor a mixture with its fuel in it: a jet on Kerolox). Said in words, or "" when all is well. Ships of the old rule
 * have no kinds to lack. One that is fed the wrong fuel is not told of: its Δv is 0 and its route red (feed.ts misroutes).
 */
export function starved(c: Compiled): string {
  const full = c.pools.map((q) => q.cap);
  for (const e of c.engines) {
    if (e.stage < 0) continue;
    const dry = [e, ...(e.modes ?? []).map((_, m) => inMode(e, m))].find(
      (x) => x.starved && !wrongFuel(c, x, lightsAt(x), full).length,
    );
    if (dry) return lacks(c, dry);
  }
  return "";
}

/**
 * A ship on legs whose last engines, at the lowest they go, still push it up from a moon when half their propellant is gone: it can't
 * hover, so it can hardly be set down. Said in words, or "" when all is well.
 */
export function cantLand(c: Compiled): string {
  const legs = c.parts.filter((p) => partDef(p.def).kind === "leg");
  const last = Math.max(-1, ...c.engines.map((e) => (e.air ? -1 : e.stage)));
  const own = c.engines.filter(
    (e) => e.stage === last && !e.air && e.throttleable,
  );
  if (!legs.length || !own.length) return "";
  // Legs that go with a stage dropped before then are not for landing on these engines.
  if (!legs.some((p) => attachedAt(c, p.seg, last + 1))) return "";
  const full = phases(
    c,
    last + 1,
    c.pools.map((p) => p.cap),
  )[0];
  const mass = full.m0 - (full.mdot * full.burn) / 2;
  const least = own.reduce((F, e) => F + e.thrustVac * (e.throttleMin ?? 0), 0);
  return least / mass > SELENE.mu / SELENE.radius ** 2
    ? `${partDef(c.parts[own[0].part].def).short} can't throttle low enough to land on a moon`
    : "";
}
