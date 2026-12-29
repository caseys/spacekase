import type { Compiled } from "./craft";
import { withShip, type Now } from "./shipFuel";
import { settle, tanksOf } from "./tanks";

/**
 * The ship with its locked tanks counted as weight: each piece's dry mass up by what its locked tanks hold, the propellant
 * of their pools down by the same (tank: kg by part, as the flight has it; a locked tank with none holds its pool's share by size, as freeOf has it).
 * Copies what changes; with nothing locked, gives back what it was given.
 * @public
 */
export function lockedOut(
  c: Compiled,
  prop: readonly number[],
  tank?: readonly number[],
  lost?: readonly number[],
): { c: Compiled; prop: number[] } {
  if (!c.parts.some((p) => p.lock)) return { c, prop: [...prop] };
  const out = [...prop];
  const segments = c.segments.map((s) => ({ ...s }));
  const lv = settle(c, prop, tank, (i) => !!lost?.includes(i));
  c.pools.forEach((q, j) => {
    const kg = tanksOf(c, j).reduce(
      (m, i) => m + (c.parts[i].lock ? lv[i] : 0),
      0,
    );
    const held = Math.min(kg, out[j] ?? 0);
    if (!held) return;
    out[j] -= held;
    segments[q.seg].dry += held;
  });
  return { c: { ...c, segments }, prop: out };
}
/** withShip() of the ship with its locked tanks out (phases() calls it). */
export const withLocks = (
  c: Compiled,
  k0: number,
  prop0: number[],
  aboard: Record<string, number>,
  now?: Now,
  tank?: readonly number[],
) => {
  const l = lockedOut(c, prop0, tank, now?.lost);
  return withShip(l.c, k0, l.prop, aboard, now);
};
