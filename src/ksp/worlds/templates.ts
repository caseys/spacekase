import { OURS } from "../../sim/bodies.ts";
import { standIn } from "./names.ts";
import { modsOf } from "./mods.ts";
import { first, type Planet } from "./planet.ts";
import type { Ground } from "./ground.ts";

/**
 * A pack world often says "Template: Duna" and adds a little. Without a height picture it gets the nearest of our formulas and
 * looks, and the air that KSP body had if the pack gives none: one table, KSP's name to ours. The air is [density kg/m³,
 * thins km, top km] of our matching world. (Names are in names.ts.)
 */
const TABLE: Record<string, Ground> = {
  moho: { like: "selene", look: "dark" },
  eve: { like: "cloud", look: "cloud", sea: true, air: [22, 9, 120] },
  gilly: { like: "rubble", look: "dark" },
  kerbin: { like: "gaia", look: "terra", sea: true, air: [1.225, 7, 70] },
  mun: { like: "selene", look: "moon" },
  minmus: { like: "ice", look: "ice" },
  duna: { like: "desert", look: "desert", air: [0.02, 11, 50] },
  ike: { like: "rubble", look: "moon" },
  dres: { like: "rubble", look: "dark" },
  jool: { like: "gas", look: "gas", air: [1.5, 27, 800] },
  laythe: { like: "gaia", look: "terra", sea: true, air: [1.1, 7.5, 75] },
  vall: { like: "ice", look: "ice" },
  tylo: { like: "selene", look: "moon" },
  bop: { like: "rubble", look: "dark" },
  pol: { like: "rubble", look: "moon" },
  eeloo: { like: "ice", look: "ice" },
};
/** The KSP world a planet says it is made from. */
export const templateOf = (p: Planet) => {
  const t = p.node.nodes.find((n) => /^[@%]?Template$/.test(n.name));
  return t?.values.find(([k]) => k === "name")?.[1].trim();
};
export const groundFor = (template: string | undefined): Ground | undefined =>
  template && Object.hasOwn(TABLE, template.toLowerCase())
    ? TABLE[template.toLowerCase()]
    : undefined;
/** The world of ours that stands in for the template: what a pack that says no size or pull gets. */
export const standFor = (template: string | undefined) => {
  const name = template && standIn(template);
  return name ? OURS.find((b) => b.name === name) : undefined;
};

/** The highest ground our formula makes, m: what `height` is a share of. */
export const mostOf = (like: Ground["like"]) =>
  Math.max(
    ...OURS.filter((b) => b.terrain.recipe === like).map(
      (b) => b.terrain.maxHeight,
    ),
  );
/** The mods that raise the ground in noise, and how much each: the pack's own idea of how rough it is. */
const NOISE = [
  "VertexSimplexHeight",
  "VertexSimplexHeightAbsolute",
  "VertexHeightNoise",
  "VertexHeightNoiseVertHeightCurve2",
];
export function reliefOf(p: Planet): number | undefined {
  const all = modsOf(p)
    .filter((m) => NOISE.includes(m.name.replace(/^[@%]/, "")))
    .map((m) => first(m, "deformity") ?? 0);
  return all.length ? all.reduce((s, x) => s + x, 0) : undefined;
}
