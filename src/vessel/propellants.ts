import { RESOURCES, ensureResource, fmtKg } from "./resources";
/**
 * What a tank can hold and an engine can burn. A mixture of fuel and oxidizer is one propellant, one amount.
 * density: kg a cubic metre in a tank. flow: stays in its part, is shared in a stage, or by the whole ship. mix: what it is
 * made of, by weight. exhaust: the flame and sound it gets where an engine doesn't say.
 */
export interface Propellant {
  name: string;
  density?: number;
  flow: "part" | "stage" | "ship";
  mix?: Record<string, number>;
  /** For the "i" beside a tank's Holds: push for its weight, size of tank, whether it keeps. */
  about?: string;
  /** Cold: the share of what is left that boils away in a day, side on to the star, on Hard (sim/boiloff.ts). Left out: it keeps. */
  boil?: number;
  /** How hard a kg of it goes off when its tank bursts, beside Kerolox (1). A fuel alone has only the air to burn in. Left out: not at all. */
  blows?: number;
  exhaust?:
    "kerolox" | "methalox" | "hydrolox" | "hypergolic" | "solid" | "jet";
}
/** Ships from before the table, and parts converted before it: every tank holds this and every engine burns it. */
export const LEGACY_FUEL = "propellant";
export const PROPELLANTS: Record<string, Propellant> = {
  kerolox: {
    name: "Kerolox",
    about:
      "Kerosene and liquid oxygen. Dense and cheap: small tanks, good push. For first stages and most engines.",
    density: 1000,
    flow: "stage",
    mix: { kerosene: 0.28, oxygen: 0.72 },
    exhaust: "kerolox",
    blows: 1,
    boil: 0.00015,
  },
  methalox: {
    name: "Methalox",
    about:
      "Methane and liquid oxygen. A little less dense than Kerolox, a little more push.",
    density: 830,
    flow: "stage",
    mix: { methane: 0.22, oxygen: 0.78 },
    exhaust: "methalox",
    blows: 1.1,
    boil: 0.0002,
  },
  hydrolox: {
    name: "Hydrolox",
    about:
      "Liquid hydrogen and liquid oxygen. The most push for its weight, but the tank is three times as big. For upper stages.",
    density: 350,
    flow: "stage",
    mix: { hydrogen: 0.15, oxygen: 0.85 },
    exhaust: "hydrolox",
    blows: 1.4,
    boil: 0.0005,
  },
  storable: {
    name: "Storable",
    about:
      "Hydrazine and nitrogen tetroxide. Dense, and keeps for years: why landers and long trips use it.",
    density: 1130,
    flow: "stage",
    mix: { hydrazine: 0.36, oxidizer: 0.64 },
    exhaust: "hypergolic",
    blows: 0.7,
  },
  kerosene: {
    about:
      "Kerosene alone, for jets and propellers. A rocket on Kerolox burns the kerosene in it and throws the rest away.",
    name: "Jet fuel",
    density: 800,
    flow: "stage",
    exhaust: "jet",
    blows: 0.2,
  },
  hydrogen: {
    about:
      "Liquid hydrogen alone. Very light and very bulky. For nuclear engines.",
    name: "Hydrogen",
    density: 70,
    flow: "stage",
    blows: 0.3,
    boil: 0.001,
  },
  solid: { name: "Solid", flow: "part", exhaust: "solid", blows: 0.5 },
  mono: { name: "Monopropellant", flow: "ship", blows: 0.3 },
  xenon: { name: "Xenon", flow: "ship" },
  [LEGACY_FUEL]: { name: "Propellant", flow: "stage", blows: 1 },
};
/** What an engine burns where its file doesn't say: by its flame. */
const BY_EXHAUST: Record<string, string> = {
  kerolox: "kerolox",
  methalox: "methalox",
  hydrolox: "hydrolox",
  hypergolic: "storable",
  solid: "solid",
  jet: "kerosene",
};
/**
 * What an engine burns in a mode (the first, if none is named): that mode's own `fuel`, else the engine's, else what its flame goes
 * with. A mode's exhaust is only its flame. Electric ones burn none.
 */
export const engineFuel = (
  e: {
    fuel?: string;
    exhaust?: string;
    air?: { fuel?: boolean };
    modes?: { id: string; fuel?: string; air?: { fuel?: boolean } | false }[];
  },
  mode?: string,
): string | undefined => {
  const m = e.modes?.find((x, i) => i > 0 && x.id === mode);
  const air = m?.air === undefined ? e.air : m.air || undefined;
  if (air?.fuel === false) return undefined;
  return m?.fuel ?? e.fuel ?? BY_EXHAUST[e.exhaust ?? "kerolox"];
};
/** Every kind an engine burns, in any of its modes. */
export const fuelsOf = (e: Parameters<typeof engineFuel>[0]): string[] => [
  ...new Set(
    (e.modes?.length ? e.modes.map((m) => m.id) : [undefined])
      .map((m) => engineFuel(e, m))
      .filter((f): f is string => !!f),
  ),
];
/** What a part holds: its own word; a solid motor its own kind; else what ships had before the table. */
export const tankFuel = (d: { fuel?: string; kind: string }) =>
  d.fuel ?? (d.kind === "solid" ? "solid" : LEGACY_FUEL);
/** So much of a kind of propellant, kg, and the room for it. */
export interface Held {
  fuel: string;
  kg: number;
  cap: number;
}
/** What is in some of the tanks, kind by kind. kg: in each tank there is. */
export function byKind(
  some: number[],
  tanks: { fuel: string; cap: number }[],
  kg: number[],
): Held[] {
  const out = new Map<string, Held>();
  for (const i of some) {
    const { fuel, cap } = tanks[i];
    const x = out.get(fuel) ?? { fuel, kg: 0, cap: 0 };
    out.set(fuel, { fuel, kg: x.kg + kg[i], cap: x.cap + cap });
  }
  return [...out.values()];
}
/** A pool as a save names it: "piece:kind", or "piece:kind:part" for a solid motor's. */
export const keyOf = (p: {
  seg: number;
  fuel: string;
  part?: number | undefined;
}) => `${p.seg}:${p.fuel}${p.part === undefined ? "" : `:${p.part}`}`;
export const fuelName = (id: string) => PROPELLANTS[id]?.name ?? id;
/**
 * Make sure there is a propellant of this name: a part file may burn one that no mod has described (argon for an ion engine).
 * It is one of the whole ship, kept as a store of its own (resources.ts).
 */
export function ensureFuel(id: string): boolean {
  if (Object.hasOwn(PROPELLANTS, id)) return true;
  if (!ensureResource(id)) return false;
  PROPELLANTS[id] = { name: RESOURCES.get(id)!.name, flow: "ship" };
  return true;
}
/** What a part file says about `fuel`, if it is wrong. */
export const badFuel = (v: unknown, prop: number): string[] =>
  v === undefined ||
  (prop > 0 && typeof v === "string" && Object.hasOwn(PROPELLANTS, v))
    ? []
    : ['"fuel" must be a propellant, on a part with "prop"'];
/** Fuels a tank can be filled with: those with a density. */
export const HOLDABLE = Object.entries(PROPELLANTS)
  .filter(([, p]) => p.density && p.flow === "stage")
  .map(([id]) => id);
/** How much of what a pool holds an engine that burns `fuel` takes in: all of it, a share of a mixture that has it in it, none. */
export const takes = (held: string, fuel: string): number =>
  held === fuel || held === LEGACY_FUEL
    ? 1
    : (PROPELLANTS[held]?.mix?.[fuel] ?? 0);
/** What an engine or a thruster burns, as a part file rule: one of the table, or a new one of the whole ship. */
export const burnable = (v: unknown) =>
  typeof v === "string" && ensureFuel(v) ? undefined : "must be a propellant";
/** How much of a propellant is its fuel, by weight, where the rest is oxidizer: what ore is split by to make it. undefined: not a mixture. */
export const fuelShareOfKind = (kind: string): number | undefined =>
  kind === "solid"
    ? 0
    : (Object.values(PROPELLANTS[kind]?.mix ?? {})[0] ??
      (PROPELLANTS[kind]?.flow === "stage" && kind !== LEGACY_FUEL
        ? 1 // a fuel alone: all of it is fuel
        : undefined));
/** The same for what an engine's flame goes with. */
export const fuelShareOf = (exhaust: string | undefined) => {
  const kind = BY_EXHAUST[exhaust ?? "kerolox"];
  return kind === "solid" ? 0 : Object.values(PROPELLANTS[kind]?.mix ?? {})[0]; // (an old ship's: jet fuel has no share)
};
/** A recipe may name a kind of stage propellant, to make it into the tanks that hold that kind. Where a store has that name too, it is the kind only on a ship that has a tank of it (onShip). */
export const kindOk = (id: string, onShip?: (kind: string) => boolean) =>
  HOLDABLE.includes(id) && (!RESOURCES.has(id) || !!onShip?.(id));
/** The fuel share of what a pool holds, else of the flame of the engine on it. */
export const poolShare = (kind: string, exhaust?: string) =>
  fuelShareOfKind(kind) ?? fuelShareOf(exhaust);
/** What is in the tanks, a mixture as what it is mixed from (two that share one, as one): for the cockpit's board and the Supplies tab. level: 0..1. */
export function burnt(held: Held[]) {
  const out = new Map<string, { kg: number; cap: number }>();
  for (const x of held)
    for (const [id, share] of Object.entries(
      PROPELLANTS[x.fuel]?.mix ?? { [fuelName(x.fuel)]: 1 },
    )) {
      const y = out.get(id) ?? { kg: 0, cap: 0 };
      out.set(id, { kg: y.kg + x.kg * share, cap: y.cap + x.cap * share });
    }
  return [...out].map(([id, x]) => ({
    name: id === "oxygen" ? "LIQUID OXYGEN" : id.toUpperCase(),
    amount: fmtKg(x.kg),
    level: x.cap ? x.kg / x.cap : 0,
    oxidizer: id === "oxygen" || id === "oxidizer",
  }));
}
