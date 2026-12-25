import type { PartDef } from "./catalog";

/**
 * Things ships hold besides propellant and charge. Mods name them (p.resource in parts.ts). Amounts are kg for the whole
 * ship; parts give room for a kind of store ("holds" in a part file), which every resource of that store shares.
 */
export interface Resource {
  name: string;
  store: string;
}
export const RESOURCES = new Map<string, Resource>([
  ["material", { name: "Material", store: "material" }],
  ["goods", { name: "Goods", store: "material" }],
  ["xenon", { name: "Xenon", store: "xenon" }], // what ion engines burn (propellants.ts)
]);
/** What jobs ask to be carried (src/progress/jobs.ts): it lives in the crates, and weighs what it is. */
export const GOODS = "goods";
/** What stores are called, by id. */
export const STORES = new Map<string, string>([
  ["material", "building material"],
  ["xenon", "xenon"],
]);
/** In a work's rates: the propellant of the ship's tanks. */
export const PROPELLANT = "propellant";

/**
 * Make sure there is something of this name: a part file may speak of one that no mod has described (food, uranium). It gets a
 * store of its own, and its name from its id. One with a dot is a mod's, and only that mod can.
 * false: it can't be one (a mod's that isn't here, a name that can't be used, or there are too many).
 */
export function ensureResource(id: string): boolean {
  if (RESOURCES.has(id)) return true;
  if (!okName(id) || id.includes(".") || RESOURCES.size > 500) return false;
  const name = id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
  RESOURCES.set(id, { name, store: id });
  if (!STORES.has(id)) STORES.set(id, name.toLowerCase());
  return true;
}
/** Can a resource or a store be called this? Not what every object has already ("constructor"): amounts are kept in plain objects. */
export const okName = (id: string) =>
  /^[\w-]{1,40}(\.[\w-]{1,40})?$/.test(id) && !(id in {});

/** What parts of a ship do with resources: kg per hour of each (more than 0: makes), and the W it takes. power less than 0: it makes that, to keep the battery half full. */
export interface Work {
  power: number;
  rates: Record<string, number>;
  note?: string;
  /** W of heat it makes, which radiators have to get rid of; less than 0: it is a radiator, for that much. Without any, a part gets rid of a fifth of its own. */
  heat?: number;
  /** What it makes of these is thrown out when there is no room. */
  spill?: string[];
  /** It works only there: in space, above the air and off the ground. */
  where?: "space";
}
export const fmtKg = (kg: number) =>
  kg < 1000
    ? `${Math.round(kg)} kg`
    : `${(kg / 1000).toFixed(kg < 10_000 ? 2 : 1)} t`;
export const holdsAbout = (d: PartDef): string[] => [
  ...Object.entries(d.holds ?? {}).map(
    ([store, kg]) => `Holds ${fmtKg(kg)} of ${STORES.get(store) ?? store}`,
  ),
  ...Object.entries(d.carries ?? {}).map(
    ([id, kg]) =>
      `Starts with ${fmtKg(kg)} of ${(RESOURCES.get(id)?.name ?? id).toLowerCase()}`,
  ),
];
