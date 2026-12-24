import { RCS_POD } from "../config";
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
        ? (d.mono ?? 0) + (RCS_POD[p.def]?.prop ?? 0)
        : (d.holds?.[RESOURCES.get(fuel)?.store ?? fuel] ?? 0))
    );
  }, 0);

/**
 * The ship as phases() counts it when engines burn the ship's own propellants: each is a pool of its own, of the stage that is
 * never let go, holding what is aboard (and not counted again as dry mass or a store). mono: kg of monopropellant now; full if left out.
 */
function virtualShip(
  c: Compiled,
  k0: number,
  prop0: number[],
  aboard: Record<string, number>,
  mono?: number,
) {
  const core = Math.max(
    0,
    c.segments.findIndex((s) => s.detach < 0),
  );
  const on = c.parts.filter((p) => attachedAt(c, p.seg, k0));
  const pools = [...c.pools];
  const prop = [...prop0];
  const at = new Map<string, number>();
  const dry = c.segments.map((s) => s.dry);
  const left = { ...aboard };
  const engines = c.engines.map((e) => {
    if (!e.ship) return e;
    let i = at.get(e.ship);
    if (i === undefined) {
      i = pools.length;
      at.set(e.ship, i);
      const cap = shipRoom(on, e.ship);
      const now =
        e.ship === "mono" ? (mono ?? cap) : Math.min(cap, aboard[e.ship] ?? 0);
      pools.push({ seg: core, fuel: e.ship, cap, ship: true });
      prop.push(now);
      if (e.ship === "mono")
        for (const p of on)
          dry[p.seg] -=
            (partDef(p.def).mono ?? 0) + (RCS_POD[p.def]?.prop ?? 0);
      else delete left[e.ship];
    }
    return { ...e, pool: i, ship: undefined };
  });
  return {
    c: {
      ...c,
      pools,
      engines,
      segments: c.segments.map((s, i) => ({ ...s, dry: dry[i] })),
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
/** The ship as phases() counts it: as it is, unless engines burn the ship's own propellants. */
export const withShip = (
  c: Compiled,
  k0: number,
  prop: number[],
  aboard: Record<string, number>,
  mono?: number,
) =>
  c.engines.some((e) => e.ship)
    ? virtualShip(c, k0, prop, aboard, mono)
    : { c, prop, aboard };
