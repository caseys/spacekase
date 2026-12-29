import { kids, nums, val, vals, type Node } from "./cfg.ts";
import { clean, colorOf, type Skin, type Surface } from "./looks.ts";
import type { Image } from "./image.ts";

/**
 * Paint and metal. KSP's own surfaces have a shine and no metal; the newer ones of mods (Textures Unlimited and others) say how
 * much is metal and how polished it is, in maps or as numbers, as ours do.
 */

/** A MATERIAL of Textures Unlimited: what the pieces it names (or all of them) look like. */
export function finishOf(m: Node): Skin {
  const s: Skin = {
    maps: Object.create(null),
    colors: Object.create(null),
    floats: Object.create(null),
  };
  const on = vals(m, "mesh");
  const not = vals(m, "excludeMesh");
  if (on.length) s.on = on;
  if (not.length) s.not = not;
  const fresh = /create/i.test(val(m, "mode") ?? "");
  const shader = val(m, "shader");
  if (fresh && shader) s.shader = shader;
  for (const t of vals(m, "texture")) {
    const [k, p] = t.split(",").map((x) => x.trim());
    if (k && p) s.maps[k] = clean(p);
  }
  const put = (k: string, v: string | undefined, as: string) => {
    if (!v) return;
    const c = colorOf(v);
    if (as === "float") s.floats[k] = nums(v)[0] || 0;
    else if (as === "color" && c) s.colors[k] = c;
    else if (as === "texture") s.maps[k] = clean(v);
  };
  for (const p of kids(m, "PROPERTY"))
    for (const as of ["float", "color", "texture"])
      put(val(p, "name") ?? "", val(p, as), as);
  for (const as of ["float", "color"])
    for (const v of vals(m, as)) {
      const at = v.indexOf(",");
      put(v.slice(0, at).trim(), v.slice(at + 1), as);
    }
  return s;
}
/** What the mod's own files say all of this part looks like, by its models. */
export const finishesOf = (
  part: Node,
  all: ReadonlyMap<string, Node[]> | undefined,
): Skin[] =>
  kids(part, "MODEL").flatMap((m) =>
    (all?.get((val(m, "model") ?? "").toLowerCase()) ?? []).map(finishOf),
  );

type Png = (
  key: string,
  im: Image,
  alpha: boolean,
  each?: (px: Uint8Array, i: number) => void,
) => Promise<{ index: number }>;
/** Metal and polish for the .glb's material, if the surface says so itself. */
export async function metalOf(
  { maps: t, floats: f, shader }: Surface,
  image: (path: string | undefined) => Promise<Image | undefined>,
  png: Png,
): Promise<{
  pbr: Record<string, unknown>;
  more: Record<string, unknown>;
} | null> {
  const metal = await image(t._MetallicGlossMap);
  const shadow = await image(t._AOMap ?? t._OcclusionMap);
  const polish = f._GlossMapScale ?? f._Smoothness ?? f._Glossiness;
  const much = f._Metal ?? f._Metallic;
  const newer = /^(TU|SSTU|Standard)\b/.test(shader) || much !== undefined;
  if (!metal && !newer) return null;
  return {
    pbr: metal
      ? {
          metallicFactor: 1,
          roughnessFactor: 1,
          metallicRoughnessTexture: await png(
            `${t._MetallicGlossMap}m${much ?? 1},${polish ?? 1}`,
            metal,
            false,
            // Metal in red, polish in alpha.
            (px, k) => {
              const red = px[k];
              px[k] = 255;
              px[k + 1] = 255 - px[k + 3] * Math.min(1, polish ?? 1);
              px[k + 2] = red * Math.min(1, much ?? 1);
            },
          ),
        }
      : {
          metallicFactor: Math.max(0, Math.min(1, much ?? 0)),
          roughnessFactor: 1 - Math.max(0, Math.min(1, polish ?? 0.5)) * 0.95,
        },
    more: shadow
      ? {
          occlusionTexture: await png(
            `${t._AOMap ?? t._OcclusionMap}o`,
            shadow,
            false,
            (px, k) => (px[k] = px[k + 2] = px[k + 1]),
          ),
        }
      : {},
  };
}
