import { partDef, type PartDef } from "./catalog";
import { isGrip, type CEngine, type Compiled, type CraftPart } from "./craft";
import { docks } from "./pointSize";
import { allLocked } from "./tanks";

/** What feeding needs of a ship. */
export type Layout = Pick<Compiled, "pools" | "segments">;

/** Can this part's CraftPart.feeds be on: a side decoupler, a stack decoupler or a docking port (where it is docked, as a stack decoupler's). */
export const letsThrough = (d: PartDef) =>
  d.kind === "radial" || d.kind === "decoupler" || docks(d);
/**
 * Propellant that goes through a decoupler: from the piece below it (CraftPart.feeds on the decoupler, CPool.feeds once compiled).
 * A side decoupler's goes one way, inward: what hangs on it gives to the piece it hangs from (asparagus, a fuel line). A stack
 * decoupler's goes both ways (CPool.both): the pieces on each side may draw each other's. An engine draws from every pool it can
 * follow such routes to that is still on, those that leave soonest first (the same from each of equals), its own stage after
 * its boosters and a later stage it reaches after its own. Only whole stages share, and a solid motor neither gives nor takes.
 */
export const gives = (
  s: { head: CraftPart | null; parts: CraftPart[] },
  on?: CraftPart | null, // (what the head hangs from: a docking port's own switch counts as the other's)
) =>
  (!!s.head?.feeds || (!!s.head?.docked && !!on?.feeds)) &&
  !isGrip(s.head.docked) && // no fuel through a grabber
  letsThrough(partDef(s.head.part)) &&
  s.parts.every((p) => partDef(p.part).kind !== "solid");
/** Is the stage piece this pool is in still on after k events? */
const on = (c: Layout, pool: number, k: number) => {
  const d = c.segments[c.pools[pool].seg].detach;
  return d < 0 || d >= k;
};
const leaves = (c: Layout, pool: number) => {
  const d = c.segments[c.pools[pool].seg].detach;
  return d < 0 ? Infinity : d;
};
/** The pool, and every pool still on after k events that its fuel can be drawn from: givers into it, and across two-way routes. */
const reached = new WeakMap<object, Map<string, readonly number[]>>();
/** Forget what was worked out of these pools' routes (when they change: feedSwitch.ts). */
export const forget = (c: Layout) => void reached.delete(c.pools);
function reach(c: Layout, pool: number, k: number): readonly number[] {
  let m = reached.get(c.pools);
  if (!m) reached.set(c.pools, (m = new Map()));
  const key = `${k}:${pool}`;
  const hit = m.get(key);
  if (hit) return hit;
  const seen = [pool];
  if (c.pools.some((q) => q.feeds !== undefined)) {
    const got: boolean[] = [];
    got[pool] = true;
    for (const from of seen) {
      const at = c.pools[from];
      c.pools.forEach((q, i) => {
        if (got[i] || !on(c, i, k)) return;
        if (q.feeds === from || (at.both && at.feeds === i)) {
          got[i] = true;
          seen.push(i);
        }
      });
    }
  }
  m.set(key, seen);
  return seen;
}
/** What an engine in this pool draws from, in turn: pools that leave together are drained together, the soonest first. */
function order(c: Layout, pool: number, k: number): number[][] {
  const r = reach(c, pool, k);
  return [...new Set(r.map((i) => leaves(c, i)))]
    .sort((x, y) => x - y)
    .map((l) => r.filter((i) => leaves(c, i) === l));
}
/** Every pool that these engines burn from, sooner or later. */
export const tapped = (
  c: Layout,
  es: readonly Pick<CEngine, "pool">[],
  k: number,
) => [...new Set(es.flatMap((e) => reach(c, e.pool, k)))];
/** The pools an engine takes from now, the same from each. */
export function drawsFrom(
  c: Compiled,
  e: Pick<CEngine, "part" | "pool" | "ship">,
  k: number,
  prop: readonly number[],
): number[] {
  if (e.ship) return []; // (it burns the ship's: the flight takes that off)
  if (partDef(c.parts[e.part].def).kind === "solid") return [e.pool]; // it burns what is in itself
  for (const g of order(c, e.pool, k)) {
    const from = g.filter((i) => prop[i] > 0);
    if (from.length) return from;
  }
  return [e.pool];
}
/** Is there anything for it to burn, its own or what it is fed? */
export const fueled = (
  c: Compiled,
  e: Pick<CEngine, "part" | "pool" | "starved" | "ship">,
  k: number,
  prop: readonly number[],
) =>
  !e.starved &&
  (!!e.ship || // (the flight and phases() know how much of the ship's there is)
    prop[e.pool] > 0 ||
    drawsFrom(c, e, k, prop).some((i) => prop[i] > 0));
/** For each event k, what each lit engine draws from in turn (pools drained together in a group, those with only locked tanks left out), whatever is in them (for the builder).
 * @public */
export const drawPlan = (c: Compiled) =>
  Array.from({ length: c.nStages + 1 }, (_, k) =>
    c.engines
      .filter(
        (e) =>
          e.stage >= 0 &&
          e.stage < k &&
          !e.air &&
          !e.ship &&
          !e.starved &&
          on(c, e.pool, k),
      )
      .map((e) => ({
        k,
        engine: e.part,
        order:
          partDef(c.parts[e.part].def).kind === "solid"
            ? [[e.pool]]
            : order(c, e.pool, k)
                .map((g) => g.filter((i) => !allLocked(c, i)))
                .filter((g) => g.length),
      })),
  ).flat();
