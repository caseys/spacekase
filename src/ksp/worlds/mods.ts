import { val, type Node } from "../cfg.ts";
import { block, first, no, yes, type Planet } from "./planet.ts";

const named = (n: Node) => n.name.replace(/^[@%]/, "");
/** The PQS mods of a world (what makes its ground) that are switched on. */
export const modsOf = (p: Planet): Node[] =>
  (block(block(p.node, "PQS"), "Mods")?.nodes ?? []).filter(
    (n) => !no(n, "enabled"),
  );
export const modNamed = (p: Planet, name: string) =>
  modsOf(p).filter((m) => named(m) === name);

/** What gives it its height picture: KSP's own, or one that packs bring with them, with a smoother or a finer way between the points of the same kind of picture. */
export const heightModOf = (p: Planet) =>
  modsOf(p).find(
    (n) => /^Vertex\w*HeightMap\w*$/.test(named(n)) && val(n, "map"),
  );
/** Its height picture, if it has one: where, and the height of black and of white, m. */
export function heightMapOf(p: Planet, radius: number) {
  const m = heightModOf(p);
  const map = val(m, "map")?.trim();
  if (!m || !map) return undefined;
  const scale = yes(m, "scaleDeformityByRadius") ? radius : 1;
  const low = first(m, "offset") ?? 0;
  const high = low + (first(m, "deformity") ?? 0) * scale;
  return high > low ? { map, low, high } : undefined;
}
/** Its color picture: the ground's own, else the one seen from afar. */
export function colorMapOf(p: Planet): string | undefined {
  const far = block(p.node, "ScaledVersion");
  return (
    val(modNamed(p, "VertexColorMap")[0], "map") ??
    val(block(far, "OnDemand"), "texture") ??
    val(block(far, "Material"), "texture")
  )?.trim();
}
/** Its normal map as seen from afar (the scaled version's), which covers the whole world. The ground's own tiled ones are not it. */
export function normalMapOf(p: Planet): string | undefined {
  const far = block(p.node, "ScaledVersion");
  const keys = ["normals", "normalMap", "bumpMap"];
  for (const m of [block(far, "OnDemand"), block(far, "Material")])
    for (const k of keys) {
      const v = val(m, k)?.trim();
      if (v) return v;
    }
  return undefined;
}
