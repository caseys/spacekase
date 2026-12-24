import { partDef } from "../vessel/catalog";
import { orient, type Compiled, type CPart } from "../vessel/craft";
import { RESOURCES } from "../vessel/resources";
import type { MassItem } from "./massprops";
import { add } from "./vec";
import { kgAt, type Held } from "./lockers";

/** A part of mass m, as what it weighs lies about it. */
export function lump(
  p: Pick<CPart, "def" | "pos" | "rot" | "pitch" | "roll">,
  m: number,
): MassItem {
  const d = partDef(p.def);
  // A wing reaches out from its root, which is what makes a plane slow to roll.
  if (d.fin)
    return {
      m,
      c: add(p.pos, orient(p, [d.fin.span * 0.42, d.h / 2, 0])),
      r: d.h * 0.41, // as a flat plate that deep turns about its span
      h: d.fin.span,
      axis: orient(p, [1, 0, 0]),
    };
  return {
    m,
    c: add(p.pos, orient(p, [0, d.h / 2, 0])),
    r: Math.max(d.rTop, d.rBot, 0.1),
    h: d.h,
    axis: p.pitch || p.roll ? orient(p, [0, 1, 0]) : undefined,
  };
}
/** What a ship is made of as it is now, each part with what it holds. on: is this part still there; mono: how full of monopropellant, 0 to 1. */
export function massItems(
  def: Compiled,
  on: (part: number) => boolean,
  has: {
    prop: number[];
    tank?: readonly number[]; // kg in each part, where the flight has it (tankState.ts)
    stores: Record<string, number>;
    bins: Record<string, number>;
    mono: number;
    held?: Held;
  },
): MassItem[] {
  const cap = def.pools.map(() => 0);
  for (const p of def.parts) cap[p.pool] += partDef(p.def).prop;
  const held: Record<string, number> = {};
  for (const [id, kg] of Object.entries(has.stores)) {
    const s = RESOURCES.get(id)?.store ?? "";
    held[s] = (held[s] ?? 0) + kg;
  }
  return def.parts.flatMap((p, i) => {
    if (!on(i)) return [];
    const d = partDef(p.def);
    const prop =
      has.tank?.[i] ??
      (cap[p.pool] > 0 ? (has.prop[p.pool] * d.prop) / cap[p.pool] : 0);
    const stock = Object.entries(d.holds ?? {}).reduce(
      (m, [s, kg]) =>
        m + (has.bins[s] > 0 ? ((held[s] ?? 0) * kg) / has.bins[s] : 0),
      0,
    );
    const m =
      d.mass + prop + stock + (d.mono ?? 0) * has.mono + kgAt(def, has.held, i);
    return [lump(p, m)];
  });
}
