import { WIDER } from "../config";
import { BODIES, WORLDS, type Body } from "../sim/bodies";

/**
 * Where a KSP saved game's world goes in ours: its bodies, one for one, by role and then by environment.
 * ref: the number a stock save gives the body (ORBIT REF). radius: m, to scale distances about it. Sizes only, for scaling an
 * imported save.
 */
export interface Place {
  ksp: string;
  ref: number;
  ours: string;
  radius: number;
  /** Its GM in the stock game, m³/s²: ships keep their own pace round it (undefined: ours). */
  gm?: number;
  /** Its ground is ice (a landed ship there prefers ice ground of ours). */
  icy?: boolean;
}
export const PLACES: readonly Place[] = [
  {
    ksp: "Kerbol",
    ref: 0,
    ours: "Helios",
    radius: 261_600_000,
    gm: 1.1723328e18,
  },
  { ksp: "Kerbin", ref: 1, ours: "Tellus", radius: 600_000, gm: 3.5316e12 },
  { ksp: "Mun", ref: 2, ours: "Selene", radius: 200_000, gm: 6.5138398e10 },
  {
    ksp: "Minmus",
    ref: 3,
    ours: "Cinder",
    radius: 60_000,
    gm: 1.7658e9,
    icy: true,
  },
  { ksp: "Moho", ref: 4, ours: "Pyra", radius: 250_000, gm: 1.6860938e11 },
  { ksp: "Eve", ref: 5, ours: "Nimbus", radius: 700_000, gm: 8.1717302e12 },
  { ksp: "Duna", ref: 6, ours: "Ochre", radius: 320_000, gm: 3.0136321e11 },
  { ksp: "Ike", ref: 7, ours: "Pulvis", radius: 130_000, gm: 1.8568369e10 },
  { ksp: "Jool", ref: 8, ours: "Magnus", radius: 6_000_000, gm: 2.82528e14 },
  { ksp: "Laythe", ref: 9, ours: "Rime", radius: 500_000, gm: 1.962e12 },
  {
    ksp: "Vall",
    ref: 10,
    ours: "Glacies",
    radius: 300_000,
    gm: 2.074815e11,
    icy: true,
  },
  { ksp: "Bop", ref: 11, ours: "Errant", radius: 65_000, gm: 2.4868349e9 },
  { ksp: "Tylo", ref: 12, ours: "Ignis", radius: 600_000, gm: 2.82528e12 },
  { ksp: "Gilly", ref: 13, ours: "Lumen", radius: 13_000, gm: 8289449.8 },
  { ksp: "Pol", ref: 14, ours: "Pax", radius: 44_000, gm: 7.2170208e8 },
  { ksp: "Dres", ref: 15, ours: "Umbra", radius: 138_000, gm: 2.1484489e10 },
  {
    ksp: "Eeloo",
    ref: 16,
    ours: "Gelu",
    radius: 210_000,
    gm: 7.4410815e10,
    icy: true,
  },
];
/** Kerbin's distance from the sun, m: round the sun, orbits are scaled by Tellus's over this. */
const KERBIN_SMA = 13_599_840_256;

const byRef = new Map(PLACES.map((p) => [p.ref, p]));
/** What a save's body numbers past the stock ones are called (a planet pack's: from the save's crew logs, saveWorld.ts). */
let packNames = new Map<number, string>();
export const setPackBodies = (names: ReadonlyMap<number, string>) => {
  packNames = new Map(names);
};
const OURS = new Set(PLACES.map((p) => p.ours));
/** A world a mod brought that has this KSP name (a pack's body): as wide as all ours are to KSP's, with the same gravity. */
function packPlace(ref: number): { body: Body; ksp: Place } | undefined {
  const name = packNames.get(ref)?.toLowerCase();
  const body =
    name &&
    WORLDS.find((b) => !OURS.has(b.name) && b.name.toLowerCase() === name);
  return body
    ? {
        body,
        ksp: {
          ksp: body.name,
          ref,
          ours: body.name,
          radius: body.radius / WIDER,
          gm: body.mu / WIDER ** 2,
        },
      }
    : undefined;
}
/** The body of ours for a KSP body number, with the KSP body (undefined: it has no pair). */
export function placeOf(ref: number): { body: Body; ksp: Place } | undefined {
  const ksp = byRef.get(ref);
  const body = ksp && WORLDS.find((b) => b.name === ksp.ours);
  return ksp && body ? { body, ksp } : ksp ? undefined : packPlace(ref);
}
/** How much bigger (or smaller) a distance about KSP's body is about ours. */
export function scaleAbout(ref: number): number | undefined {
  const p = placeOf(ref);
  if (!p) return undefined;
  if (p.body.star) return (BODIES[0].orbit?.a ?? NaN) / KERBIN_SMA;
  return p.body.radius / p.ksp.radius;
}
