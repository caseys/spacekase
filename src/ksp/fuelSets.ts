import { PROPELLANTS, fuelName } from "../vessel/propellants";
import { kids, val, type Node } from "./cfg.ts";
import { AIR } from "./planes.ts";
import { resourceId } from "./works.ts";

/**
 * Which of our propellants a KSP set of resources is. One rule for every pack: a fuel with an
 * oxidizer is one mixture, a fuel alone is another, and a name the game has no kind for becomes a propellant of the pack, kept
 * as a store of the whole ship.
 */
const FUELS: Record<string, string> = {
  LiquidFuel: "kerolox",
  LqdHydrogen: "hydrolox",
  LqdMethane: "methalox",
  Kerosene: "kerolox",
  SolidHydrogen: "hydrolox",
  MtlHydrogen: "hydrolox",
};
const OXIDIZERS = /^(Oxidizer|LqdOxygen)$/;
/** Alone, a fuel is: */
const ALONE: Record<string, string> = {
  LiquidFuel: "kerosene",
  LqdHydrogen: "hydrogen",
  LqdMethane: "methalox",
  Kerosene: "kerosene",
  SolidHydrogen: "hydrogen",
  MtlHydrogen: "hydrogen",
};
/** What is not a propellant: charge, air, what burns away. */
const NOT = /^(ElectricCharge|StoredCharge|Ablator|Intake(Air|Atm))$/i;
/** Our name for one of theirs that is of the ship: 'XenonGas' → 'xenon'. */
export const ours = (name: string) =>
  name === "XenonGas" ? "xenon" : resourceId(name);
/** MonoPropellant is the ship's own number, and what the thrusters burn. */
const MONO = "MonoPropellant";

/**
 * The kind of a set of names: fuel, and which of the names it takes up. undefined: no propellant in it. Of names the game has
 * no kind for, the first given says which: an engine can burn one store only, so give it the heaviest first.
 * A fuel with an oxidizer is one mixture; an oxidizer alone is nothing an engine burns.
 */
export function kindOf(
  names: readonly string[],
): { fuel: string; used: string[] } | undefined {
  const some = [...new Set(names.filter((n) => !NOT.test(n)))];
  // Monopropellant beside a main propellant is the ship's own, and left out of what the main one is.
  const main = some.filter((n) => n !== MONO && !OXIDIZERS.test(n));
  const all = main.length ? some.filter((n) => n !== MONO) : some;
  if (all.includes("SolidFuel")) return { fuel: "solid", used: ["SolidFuel"] };
  if (all.includes(MONO)) return { fuel: "mono", used: [MONO] };
  const ox = all.find((n) => OXIDIZERS.test(n));
  const fuel = all.find((n) => FUELS[n]);
  if (fuel) {
    const used = all.filter((n) => FUELS[n] === FUELS[fuel]); // (two hydrogens are one)
    return ox
      ? { fuel: FUELS[fuel], used: [...used, ox] }
      : { fuel: ALONE[fuel], used };
  }
  const own = all.filter((n) => !OXIDIZERS.test(n));
  if (!own.length) return undefined;
  // (xenon, argon, lithium, and what a pack brings): of the whole ship, kept in a store of its name
  const id = ours(own[0]);
  return { fuel: id, used: own.filter((n) => ours(n) === id) };
}
/** Is it a kind of a stage's tanks (where the tank's own `prop` is what it holds)? */
export const ofStage = (fuel: string) =>
  [
    "kerolox",
    "methalox",
    "hydrolox",
    "storable",
    "kerosene",
    "hydrogen",
    "solid",
  ].includes(fuel);

/**
 * What a part's tank holds. prop: kg of its stage propellant; used: the names that went into it. What is left over (an oxidizer
 * alone) and what is of the whole ship goes the way every other resource does.
 */
export function tankOf(
  tanks: readonly (readonly [string, number, number?])[],
  kg: (name: string) => number | undefined,
): { fuel?: string; prop: number; used: Set<string> } {
  const here = tanks.filter(([n, v]) => v > 0 && !NOT.test(n));
  const kind = kindOf(here.map(([n]) => n));
  if (!kind || !ofStage(kind.fuel)) return { prop: 0, used: new Set() };
  const used = new Set(kind.used);
  return {
    fuel: kind.fuel,
    prop: here.reduce(
      (m, [n, v]) => (used.has(n) ? m + v * (kg(n) ?? 0) : m),
      0,
    ),
    used,
  };
}

/**
 * A switch that changes what a tank holds, as the Holds choice of ours: the options by the kind they hold, the part's own
 * first. Other switches stay as they are. Options that hold the same kind as an earlier one are dropped.
 */
export function asHolds(
  versions: Record<string, any>,
  own: string | undefined,
): number {
  let left = 0;
  if (!own || versions.holds) return left;
  for (const [id, x] of Object.entries<any>(versions)) {
    const opts = Object.entries<any>(x.options);
    if (!opts.some(([, o]) => o.set?.fuel !== undefined)) continue;
    const by: Record<string, any> = {};
    for (const [oid, o] of opts) {
      const f = o.set?.fuel === null ? undefined : (o.set?.fuel ?? own);
      if (!f || by[f]) left++;
      if (!f) continue;
      by[f] ??= { ...o, name: PROPELLANTS[f] ? fuelName(f) : o.name, as: [] };
      if (oid !== f) by[f].as.push(oid); // (designs that name the old one still find it)
    }
    for (const o of Object.values<any>(by)) if (!o.as.length) delete o.as;
    delete versions[id];
    versions.holds = {
      name: "Holds",
      as: id === "holds" ? undefined : [id],
      options: by,
    };
    break;
  }
  return left;
}

/** What the part makes for itself (coolant it takes in or makes) is no propellant for it; air is let be. */
export const madeBy = (modules: Node[]) =>
  new Set(
    modules
      .flatMap((x) =>
        val(x, "name") === "ModuleResourceIntake"
          ? [val(x, "resourceName")]
          : kids(x, "OUTPUT_RESOURCE").map((o) => val(o, "ResourceName")),
      )
      .filter((n) => n && !AIR.test(n)),
  );
