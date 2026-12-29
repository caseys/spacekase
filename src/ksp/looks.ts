import { kids, nums, val, vals, type Node } from "./cfg.ts";

/** What an option changes of how a part is colored: which surfaces, and the maps, colors and numbers they get instead. */
export interface Skin {
  /** Only surfaces whose material is called this. */ material?: string;
  /** Only surfaces whose map has this picture now. */ now?: string;
  /** Only these pieces of the model (and, under: what hangs on them). */
  on?: string[];
  under?: string[];
  /** All pieces but these. */ not?: string[];
  maps: Record<string, string>;
  shader?: string;
  colors: Record<string, number[]>;
  floats: Record<string, number>;
}
/** A surface of a model with its pictures by their paths. */
export interface Surface {
  name: string;
  shader: string;
  colors: Record<string, number[]>;
  floats: Record<string, number>;
  maps: Record<string, string>;
}
export const clean = (path: string) =>
  path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^GameData\//i, "")
    .replace(/\.(dds|png|tga|mbm|jpg)$/i, "");
const last = (path: string) => clean(path).split("/").pop()!.toLowerCase();
export function colorOf(s: string): number[] | undefined {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s.trim());
  if (hex)
    return (hex[1] + (hex[2] ?? "ff"))
      .match(/../g)!
      .map((x) => parseInt(x, 16) / 255);
  const n = nums(s);
  return n.length >= 3 && n.length <= 4 && n.every(Number.isFinite)
    ? [...n, 1].slice(0, 4)
    : undefined;
}

/** A TEXTURE of KSP's own variants: it makes a new surface, of all the part or of those with one material. */
function ofVariant(t: Node): Skin {
  const s: Skin = { maps: {}, colors: {}, floats: {} };
  const material = val(t, "materialName");
  if (material) s.material = material;
  for (const [k, v] of t.values) {
    if (k === "mainTextureURL") s.maps._MainTex = clean(v);
    else if (k === "shader") s.shader = v;
    else if (k === "color") s.colors._Color = colorOf(v) ?? [1, 1, 1, 1];
    else if (!k.startsWith("_")) continue;
    else if (Number.isFinite(Number(v))) s.floats[k] = Number(v);
    else {
      const c = colorOf(v);
      if (c) s.colors[k] = c;
      else if (v.includes("/")) s.maps[k] = clean(v);
    }
  }
  return s;
}
/** A TEXTURE of B9PartSwitch: one picture for another. */
function ofSubtype(t: Node): Skin | undefined {
  const to = val(t, "texture");
  if (!to) return undefined;
  const normal = /true/i.test(val(t, "isNormalMap") ?? "");
  const now = val(t, "currentTexture");
  const on = vals(t, "transform");
  const under = vals(t, "baseTransform");
  return {
    maps: {
      [val(t, "shaderProperty") ?? (normal ? "_BumpMap" : "_MainTex")]:
        clean(to),
    },
    colors: {},
    floats: {},
    ...(now ? { now: last(now) } : {}),
    ...(on.length ? { on } : {}),
    ...(under.length ? { under } : {}),
  };
}
export const skinsOf = (option: Node, b9: boolean): Skin[] =>
  kids(option, "TEXTURE").flatMap((t) =>
    b9 ? (ofSubtype(t) ?? []) : ofVariant(t),
  );

/** The surface as these leave it; the same object if they don't touch it. over: the piece it is on and all it hangs on, by name. */
export function wearing(
  was: Surface,
  skins: readonly Skin[],
  over: readonly string[],
): Surface {
  let s = was;
  for (const k of skins) {
    if (k.material && !s.name.startsWith(k.material)) continue;
    const prop = Object.keys(k.maps)[0];
    if (k.now && (!s.maps[prop] || last(s.maps[prop]) !== k.now)) continue;
    if (k.not?.includes(over[over.length - 1])) continue;
    if (k.on || k.under) {
      const here = over[over.length - 1];
      if (!k.on?.includes(here) && !k.under?.some((n) => over.includes(n)))
        continue;
    }
    // Windows and lamps keep what they have, unless they are meant by name.
    if (
      !k.material &&
      !k.now &&
      (!s.maps._MainTex ||
        /Translucent|Transparent|Alpha|Unlit/i.test(s.shader))
    )
      continue;
    s = {
      ...s,
      shader: k.shader ?? s.shader,
      // A new kind of surface starts with nothing of the old one but its picture.
      maps: {
        ...(k.shader && s.maps._MainTex ? { _MainTex: s.maps._MainTex } : {}),
        ...(k.shader ? {} : s.maps),
        ...k.maps,
      },
      colors: { ...(k.shader ? {} : s.colors), ...k.colors },
      floats: { ...(k.shader ? {} : s.floats), ...k.floats },
    };
  }
  return s;
}

/** Pieces an option moves, turns or resizes (B9PartSwitch's TRANSFORM), in KSP's axes. */
export interface Shift {
  at: number[];
  turn: number[];
  size: number[];
}
export function shiftsOf(option: Node): Map<string, Shift> {
  const out = new Map<string, Shift>();
  const three = (t: Node, k: string, usual: number) => {
    const v = nums(val(t, k)).filter(Number.isFinite);
    return v.length === 3
      ? v
      : k === "scaleOffset" && v.length === 1
        ? [v[0], v[0], v[0]]
        : [usual, usual, usual];
  };
  for (const t of kids(option, "TRANSFORM")) {
    const name = val(t, "name");
    const s = {
      at: three(t, "positionOffset", 0),
      turn: three(t, "rotationOffset", 0),
      size: three(t, "scaleOffset", 1),
    };
    if (
      name &&
      (s.at.some(Boolean) ||
        s.turn.some(Boolean) ||
        s.size.some((x) => x !== 1))
    )
      out.set(name, s);
  }
  return out;
}
