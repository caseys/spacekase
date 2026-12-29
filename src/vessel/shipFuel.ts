import { monoIn } from "../config";
import { stillOn } from "../sim/knock";
import { partsAboard, type Aboard } from "../sim/massItems";
import { partDef } from "./catalog";
import { attachedAt, type CPart, type Compiled } from "./craft";
import { RESOURCES } from "./resources";

/**
 * Propellants of the whole ship, which engines (and thrusters) may burn: monopropellant (its own number in a flight, rcsProp) and
 * those kept as stores, like xenon (propellants.ts, flow "ship"). Not in the pools of a stage.
 */
/** kg of room there is for it in these parts. */
export const shipRoom = (parts: readonly CPart[], fuel: string): number =>
  parts.reduce((m, p) => {
    const d = partDef(p.def);
    return (
      m +
      (fuel === "mono"
        ? monoIn(d)
        : (d.holds?.[RESOURCES.get(fuel)?.store ?? fuel] ?? 0))
    );
  }, 0);

/** What is in a ship besides propellant and stores, as a save of it says: kg of monopropellant, parts lost, lockers changed in flight, ablator worn off. */
export interface Now extends Pick<Aboard, "rcsProp" | "inv" | "worn"> {
  lost?: readonly number[];
}
/** The dry weight of each segment at event k, for a ship that is no longer as it was built. */
function dryNow(c: Compiled, k: number, now: Now) {
  const dry = c.segments.map((s) => s.dry);
  const put = ({ rcsProp, inv, worn, lost }: Now, sign: number) => {
    const parts = partsAboard(
      c,
      { rcsProp, inv, worn, prop: c.pools.map(() => 0) },
      stillOn(c, k, lost ?? []),
    );
    for (const x of parts) dry[c.parts[x.part].seg] += sign * x.at.m;
  };
  put({ rcsProp: Infinity }, -1);
  put(now, 1);
  return dry;
}
/**
 * The ship as phases() counts it when engines burn the ship's own propellants: each is a pool of its own, of the stage that is
 * never let go, holding what is aboard (and not counted again as dry mass or a store).
 */
function virtualShip(
  c: Compiled,
  k0: number,
  prop0: number[],
  aboard: Record<string, number>,
  now?: Now,
) {
  const core = Math.max(
    0,
    c.segments.findIndex((s) => s.detach < 0),
  );
  const there = stillOn(c, k0, now?.lost ?? []);
  const on = c.parts.filter((_, i) => there(i));
  const pools = [...c.pools];
  const prop = [...prop0];
  const at = new Map<string, number>();
  const left = { ...aboard };
  const engines = c.engines.map((e) => {
    if (!e.ship) return e;
    let i = at.get(e.ship);
    if (i === undefined) {
      i = pools.length;
      at.set(e.ship, i);
      const cap = shipRoom(on, e.ship);
      pools.push({ seg: core, fuel: e.ship, cap, ship: true });
      prop.push(
        e.ship === "mono"
          ? Math.min(cap, now?.rcsProp ?? cap)
          : Math.min(cap, aboard[e.ship] ?? 0),
      );
      if (e.ship !== "mono") delete left[e.ship];
    }
    return { ...e, pool: i, ship: undefined };
  });
  const dry =
    now || at.has("mono")
      ? dryNow(c, k0, {
          ...now,
          rcsProp: at.has("mono") ? 0 : now!.rcsProp,
        })
      : null;
  return {
    c: {
      ...c,
      pools,
      engines,
      ...(dry && {
        segments: c.segments.map((s, i) => ({ ...s, dry: dry[i] })),
      }),
    },
    prop,
    aboard: left,
  };
}
/** At event k, what the ship carries of its own propellants shrinks by the room let go with the stages that leave (the flight's keepStores). */
export function dropShip(c: Compiled, prop: number[], k: number, k0: number) {
  if (k <= k0) return;
  c.pools.forEach((p, i) => {
    if (!p.ship) return;
    const was = shipRoom(
      c.parts.filter((q) => attachedAt(c, q.seg, k - 1)),
      p.fuel,
    );
    const now = shipRoom(
      c.parts.filter((q) => attachedAt(c, q.seg, k)),
      p.fuel,
    );
    if (was > 0) prop[i] *= now / was;
  });
}
/** The ship as phases() counts it: as it was built, unless it is told what is in it now or its engines burn the ship's own propellants. */
export const withShip = (
  c: Compiled,
  k0: number,
  prop: number[],
  aboard: Record<string, number>,
  now?: Now,
) =>
  now || c.engines.some((e) => e.ship)
    ? virtualShip(c, k0, prop, aboard, now)
    : { c, prop, aboard };
