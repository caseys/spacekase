import { nums } from "../cfg.ts";
import { colorOf } from "../looks.ts";

/**
 * A color a pack writes, as red, green, blue and clearness from 0 to 1. #rrggbb as it is. After RGBA( or RGB( the numbers are
 * whole numbers to 255 (unless one has a fraction). Bare numbers are 0 to 1, but 255 where any of the three is over 1.
 */
export function packColor(s: string): number[] | undefined {
  if (s.trim().startsWith("#")) return colorOf(s);
  const prefixed = /^\s*rgba?\(/i.test(s);
  const n = nums(s.replace(/^\s*rgba?\(|\)\s*$/gi, ""));
  if (n.length < 3 || n.length > 4 || !n.every(Number.isFinite))
    return undefined;
  const big = prefixed
    ? n.every((x) => Number.isInteger(x))
    : n.slice(0, 3).some((x) => x > 1.5);
  const out = big ? n.map((x) => x / 255) : [...n];
  return out.length === 3 ? [...out, 1] : out;
}

/** Red, green and blue from 0 to 1 as #rrggbb. */
export const hex = (c: number[]) =>
  `#${c
    .slice(0, 3)
    .map((x) =>
      Math.round(Math.min(1, Math.max(0, x)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
