import { val } from "../cfg.ts";
import { hex, packColor } from "./color.ts";
import { block, first, no, type Planet } from "./planet.ts";

const rgb = (v: string | undefined) => (v ? packColor(v) : undefined);
const sig = (x: number) => Number(x.toPrecision(3));

/**
 * Its sea: true where the pack has one and says nothing of how it looks, else what it says: the color of the water, how dense
 * it is (water is 1), how bright its sheen is next to ours, its fog under the water, and whether it does harm. Nothing is added where
 * it is not said.
 * has: there is a sea (the pack's, or its template's).
 */
export function seaOf(p: Planet, has: boolean) {
  const o = block(p.node, "Ocean");
  const notes: string[] = [];
  if (!has || !o || no(o, "enabled"))
    return { sea: has ? (true as const) : undefined, notes };
  // KSP's hazardous ocean burns what floats in it; here it eats parts and suits (sim/hazard.ts), as strongly as a sea of acid.
  // Its heatRate says how hard it burns, taken as our harm (1 is the same): a plain figure, or 1 if it says none.
  const bad = block(o, "HazardousOcean");
  const rate = first(bad, "heatRate");
  const hazard = bad && {
    kind: "corrosive",
    harm: rate ? Math.min(5, Math.max(0.05, sig(Math.abs(rate)))) : 1,
  };
  const mat = block(o, "Material");
  const fog = block(o, "Fog");
  const color =
    rgb(val(mat, "color")) ??
    rgb(val(mat, "colorFromSpace")) ??
    rgb(val(o, "oceanColor"));
  const density = first(o, "density");
  const spec = rgb(val(mat, "specColor"));
  // How bright its sheen is: our own is that of a specular color of a quarter.
  const shine =
    spec &&
    Math.min(3, Math.max(0.05, (spec[0] + spec[1] + spec[2]) / 3 / 0.25));
  const fogColor =
    rgb(val(fog, "fogColorEnd")) ?? rgb(val(fog, "fogColorStart"));
  const haze = first(fog, "skyColorOpacityBase");
  const block1 = {
    ...(color && { color: hex(color) }),
    ...(density &&
      density !== 1 && { density: Math.min(5, Math.max(0.2, sig(density))) }),
    ...(shine && Math.abs(shine - 1) > 0.02 && { shine: sig(shine) }),
    ...(fogColor && { fog: hex(fogColor) }),
    ...(fogColor &&
      haze !== undefined && { haze: Math.min(1, Math.max(0, sig(haze))) }),
    ...(hazard && { hazard }),
  };
  return { sea: Object.keys(block1).length ? block1 : (true as const), notes };
}
