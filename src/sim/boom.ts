import { partDef } from "../vessel/catalog";
import { attachedAt, type Compiled } from "../vessel/craft";

/**
 * What goes up: a tank struck hard with propellant in it bursts, an empty one only
 * crumples; a ship that goes up takes all it has aboard with it, and the blast reaches what is near.
 */

/** Times the safe speed at which a tank with something in it bursts: under what would wreck the hull by itself. */
const BURSTS = 1.2;
/** kg: less than this in a tank is fumes. */
const FUMES = 50;

/** It bursts: the part struck holds propellant and is hit that hard. */
export function bursts(
  def: Compiled,
  prop: readonly number[],
  part: number,
  speed: number,
  safe: number,
) {
  if (part < 0 || speed <= safe * BURSTS) return false;
  const p = def.parts[part];
  return partDef(p.def).prop > 0 && (prop[p.pool] ?? 0) > FUMES;
}
/** Cracked, not burst: a tank with something in it, hit nearly that hard. It vents until somebody mends it. */
export function cracks(
  def: Compiled,
  prop: readonly number[],
  part: number,
  speed: number,
  safe: number,
) {
  if (part < 0 || speed <= safe * 0.75) return false;
  const p = def.parts[part];
  return (
    partDef(p.def).prop > 0 &&
    partDef(p.def).kind !== "solid" &&
    (prop[p.pool] ?? 0) > FUMES
  );
}
/** kg/s out of a hole in a tank of this capacity, and N of push for each kg/s of it. */
export const leakRate = (cap: number) => Math.max(3, Math.min(60, cap * 0.008));
export const LEAK_PUSH = 120;
/** kg of propellant still on the ship. */
export const aboard = (def: Compiled, stage: number, prop: readonly number[]) =>
  prop.reduce(
    (m, kg, i) =>
      m + (def.pools[i] && attachedAt(def, def.pools[i].seg, stage) ? kg : 0),
    0,
  );
/** m a blast of so much propellant reaches. */
export const reach = (fuel: number) =>
  fuel > FUMES ? 2.5 * Math.cbrt(fuel) : 0;
/** m/s: how hard it hits at d m from it, as a blow of that speed. Only close in does it wreck: further out it pushes and dents. */
export const blastSpeed = (fuel: number, d: number) => {
  const R = reach(fuel);
  const v =
    d >= R ? 0 : Math.min(30, 1.2 * Math.cbrt(fuel)) * (1 - Math.max(0, d) / R);
  return d < R * CLOSE ? v : Math.min(v, FAR);
};
/** Share of the reach that counts as close in, and the hardest blow further out: under what bursts a tank. */
const CLOSE = 0.2;
const FAR = 5.8;
/** m/s it throws a ship of m kg: a light one further. */
export const thrown = (speed: number, m: number) =>
  speed * Math.min(1, Math.sqrt(3000 / m));
