import type { Glb } from "./glb.ts";
import { writePng, type Image } from "./image.ts";

/** color: seen as it is. cut: with transparency. exact: normals and metal, where the numbers count. */
export type How = "color" | "cut" | "exact";
export interface Packing {
  /** Packs a picture smaller than a .png, where something can. */
  pack?: (im: Image, how: How) => Promise<Uint8Array>;
  /** Those packed already: parts of a mod share many. */
  packed?: Map<string, Uint8Array>;
}
/** Puts pictures into a model, each once. each: changes a pixel first. */
export function pictures(g: Glb, { pack, packed }: Packing) {
  const there = new Map<string, number>();
  const make = (
    im: Image,
    alpha: boolean,
    each?: (px: Uint8Array, i: number) => void,
  ) => {
    let out = im;
    if (each) {
      out = { ...im, px: im.px.slice() };
      for (let i = 0; i < out.px.length; i += 4) each(out.px, i);
    }
    const png = () => writePng(out, alpha);
    return pack
      ? pack(out, alpha ? "cut" : each ? "exact" : "color").catch(png)
      : png();
  };
  return async (
    key: string,
    im: Image,
    alpha: boolean,
    each?: (px: Uint8Array, i: number) => void,
  ) => {
    if (!there.has(key)) {
      const b = packed?.get(key) ?? (await make(im, alpha, each));
      packed?.set(key, b);
      there.set(key, g.texture(b));
    }
    return { index: there.get(key)! };
  };
}
