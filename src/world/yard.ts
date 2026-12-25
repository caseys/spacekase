/**
 * The yard: what it takes to build a new ship at a base that works with time (colony.ts). It is
 * built of the place: an assembly building big enough, its empty weight in material, and its propellant from the depot.
 */
import { buildingOf, type Built } from "../terrain/base";
import { BASES } from "../progress/steps";
import { widthOf } from "../progress/parts";
import { partDef } from "../vessel/catalog";
import { fmtKg } from "../vessel/resources";
import { attachedAt, carriedOf, type Compiled } from "../vessel/craft";
import type { FlightSave } from "../sim/protocol";
import { MATERIAL, fuelOf, left, type Stock } from "./stock";

export interface Takes {
  material: number;
  propellant: number;
  /** The depot can't fill it: the share of what its tanks hold that they get, and what they would take (kg). */
  fill?: number;
  of?: number;
}
const NOTHING: Takes = { material: 0, propellant: 0 };
const sum = (l: number[]) => l.reduce((m, x) => m + x, 0);

/** What a new ship takes, or why it can't be built there. back: what a ship it takes the place of gives back first. */
export function canBuild(
  base: string,
  built: readonly Built[] | undefined,
  c: Compiled,
  s: Stock,
  back = NOTHING,
): Takes | { why: string } {
  const all = (built ?? []).map((b) => buildingOf(b.kind));
  const shop = all
    .filter((b) => b.work === "assembly")
    .sort((a, b) => b.level - a.level)[0];
  if (!shop)
    return {
      why: `Ships are built in an assembly building: put one up at ${base}`,
    };
  const most = BASES[shop.level];
  const wide = Math.max(0, ...c.parts.map((p) => widthOf(partDef(p.def))));
  const stores = Object.values(carriedOf(c));
  const dry = sum(c.segments.map((x) => x.dry));
  const prop = sum(c.segments.map((x) => x.prop));
  const there = `for the ${shop.name.toLowerCase()} at ${base}`;
  if (wide > most.wide)
    return {
      why: `Too wide ${there}: ${+wide.toFixed(2)} m, and it takes ${most.wide} m`,
    };
  const mass = dry + prop + sum(stores);
  if (mass > most.mass)
    return {
      why: `Too heavy ${there}: ${fmtKg(mass)}, and it takes ${fmtKg(most.mass)}`,
    };
  // Crates that come full are filled from the base too.
  const material = dry + (carriedOf(c)[MATERIAL] ?? 0);
  const has = left(s, built as Built[] | undefined) + back.material;
  if (material > has + 0.5)
    return {
      why: `It takes ${fmtKg(material)} of material, and ${fmtKg(has)} is there`,
    };
  const tank = sum(all.map((b) => b.tank ?? 0));
  const fuel = Math.min(tank, fuelOf(s) + back.propellant);
  if (prop <= fuel + 0.5) return { material, propellant: prop };
  // A solid motor is cast full: its propellant is all there, or it isn't built.
  const solid = sum(
    c.pools
      .filter((_, i) => c.engines.some((e) => e.pool === i && !e.throttleable))
      .map((p) => p.cap),
  );
  if (solid > fuel + 0.5)
    return {
      why: `Its solid motors take ${fmtKg(solid)} of propellant, and the depot has ${fmtKg(fuel)}`,
    };
  const fill = Math.max(0, fuel - solid) / (prop - solid);
  return { material, propellant: fuel, fill, of: prop };
}

/** What a ship that never left is worth to the base, as it stands: what is still in it of what it was built of. */
export function givenBack(c: Compiled, s: FlightSave): Takes {
  const on = c.segments.filter((_, i) => attachedAt(c, i, s.stageIdx));
  return {
    material: sum(on.map((x) => x.dry)) + (s.stores?.[MATERIAL] ?? 0),
    propellant: Math.min(sum(on.map((x) => x.prop)), sum(s.prop)),
  };
}
