import { lump } from "./massItems";
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { massOf, rcsCap } from "../vessel/dock";
import { RCS_POD } from "../config";
import { stillOn } from "./knock";
import { massProps, type MassItem } from "./massprops";
import type { FlightSave } from "./protocol";
import { kgAt } from "./lockers";
import { scale } from "./vec";

/** Mass, middle and moments of a ship as saved (flight.ts keeps its own, finer). */
export function massOfShip(c: Compiled, s: FlightSave, lost: Set<number>) {
  const items: MassItem[] = [];
  const on = stillOn(c, s.stageIdx, lost);
  const cap = c.pools.map(() => 0);
  const room = rcsCap(c, on);
  const full = room > 0 ? s.rcsProp / room : 0;
  for (const p of c.parts) cap[p.pool] += partDef(p.def).prop;
  c.parts.forEach((p, i) => {
    if (!on(i)) return;
    const d = partDef(p.def);
    const prop =
      cap[p.pool] > 0 ? ((s.prop[p.pool] ?? 0) * d.prop) / cap[p.pool] : 0;
    items.push(
      lump(
        p,
        d.mass +
          prop +
          ((RCS_POD[p.def]?.prop ?? 0) + (d.mono ?? 0)) * full +
          kgAt(c, s.inv, i),
      ),
    );
  });
  // As the flight weighs itself: what the tanks and the rest hold, less what has come off.
  const mp = massProps(items);
  const m = Math.max(
    1,
    massOf({ c, s }) -
      Math.max(0, room - s.rcsProp) -
      [...lost].reduce(
        (n, i) =>
          n +
          (c.parts[i] ? partDef(c.parts[i].def).mass + kgAt(c, s.inv, i) : 0),
        0,
      ),
  );
  const k = m / Math.max(mp.m, 1);
  return { m, com: mp.com, I: scale(mp.I, k) };
}
