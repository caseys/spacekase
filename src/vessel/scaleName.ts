/**
 * A part at another size. A ship's part is named "base[@picks][*s]": the part, its version, and how many times as big (s). It is
 * a part of its own like a version, made when first asked for (catalog.ts partDef), so everything that reads a part reads it at
 * its size. Each value goes by the law of what it is: same material, same shape, so lengths go with s, areas with s², volumes
 * and masses with s³.
 */
export const SCALE_MIN = 0.25;
export const SCALE_MAX = 4;
const TAIL = /\*(\d{1,2}(?:\.\d{1,3})?)$/;

/** The part's name without its size. */
export const unscaled = (id: string) => id.replace(TAIL, "");
/** How many times as big the name says, 1 if it says nothing or something out of range. */
export function scaleOf(id: string): number {
  const s = Number(TAIL.exec(id)?.[1]);
  return s >= SCALE_MIN && s <= SCALE_MAX ? s : 1;
}
/** The name of the part (any version, any size) at this size; 1 leaves the size out. */
export function scaleId(id: string, s: number): string {
  const k =
    Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, s)) * 1000) / 1000;
  return k === 1 ? unscaled(id) : `${unscaled(id)}*${k}`;
}
