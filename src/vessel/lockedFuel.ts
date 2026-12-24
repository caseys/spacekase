import type { Compiled } from "./craft";
import { withShip } from "./shipFuel";
import { tanksOf } from "./tanks";
import { partDef } from "./catalog";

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
): { c: Compiled; prop: number[] } {
  if (!c.parts.some((p) => p.lock)) return { c, prop: [...prop] };
  const out = [...prop];
  const segments = c.segments.map((s) => ({ ...s }));
  c.pools.forEach((q, j) => {
    const ps = tanksOf(c, j);
    const size = ps.reduce((m, i) => m + partDef(c.parts[i].def).prop, 0);
    const kg = ps.reduce(
      (m, i) =>
        m +
        (c.parts[i].lock
          ? Math.min(
              tank?.[i] ??
                ((prop[j] ?? 0) * partDef(c.parts[i].def).prop) / size,
              partDef(c.parts[i].def).prop,
            )
          : 0),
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
  mono?: number,
  tank?: readonly number[],
) => {
  const l = lockedOut(c, prop0, tank);
  return withShip(l.c, k0, l.prop, aboard, mono);
};
