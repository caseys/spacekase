import type { Body } from "../../sim/bodies.ts";

/** What a world is made of: one of our formulas, and the look that goes with it. */
export interface Ground {
  like: Body["terrain"]["recipe"];
  look: Body["look"];
  sea?: boolean;
  /** [density kg/m³, thins km, top km] of the air it has if the pack says none. */
  air?: [number, number, number];
}
/** No template to go by, and nothing to stand on: a gas giant. */
export const GAS: Ground = { like: "gas", look: "gas" };
/** With ground of its own and no template: by its air and sea, and its size. */
export function bareOf(air: boolean, sea: boolean, km: number): Ground {
  if (air)
    return sea
      ? { like: "gaia", look: "terra" }
      : { like: "desert", look: "desert" };
  return km >= 150
    ? { like: "selene", look: "moon" }
    : { like: "rubble", look: "dark" };
}

/** A number from 1 to 9999 from a name: two worlds of one formula are not the same world. */
export function seedOf(name: string): number {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return 1 + ((h >>> 0) % 9999);
}

/** How strong its ground is next to our formula's: the pack's own relief, and never more than a eleventh of the radius. */
export function scaleOf(
  relief: number | undefined,
  most: number,
  radius: number,
) {
  const k = Math.min(
    relief === undefined ? 1 : relief / most,
    radius / 11 / most,
  );
  return Math.min(3, Math.max(0.05, Number(k.toPrecision(3))));
}
