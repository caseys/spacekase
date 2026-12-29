import type { Node } from "../cfg.ts";
import { packColor } from "./color.ts";
import { modsOf } from "./mods.ts";
import { block, type Planet } from "./planet.ts";

export interface Paint {
  light: string;
  dark: string;
  rock: string;
}
const hex = (c: number[]) =>
  `#${c
    .map((x) =>
      Math.round(Math.min(1, Math.max(0, x)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const shade = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

/** Ground colors that the pack names in numbers (land classes, colors of noise), where it has no color picture. */
export function paintFrom(p: Planet): Paint | undefined {
  const colors: number[][] = [];
  const take = (n: Node | undefined, ...keys: string[]) => {
    for (const [k, v] of n?.values ?? []) {
      // #rrggbb, RGBA(r,g,b,a) or r,g,b: not the colors that stand for "none" (clear, or all zero)
      const c = keys.includes(k) ? packColor(v) : undefined;
      if (
        c &&
        c[3] > 0 &&
        c.some((x) => x > 0) &&
        c.slice(0, 3).every((x) => x >= 0 && x <= 1.5)
      )
        colors.push(c.slice(0, 3));
    }
  };
  for (const m of modsOf(p)) {
    take(m, "colorStart", "colorEnd");
    const classes = block(m, "LandClasses");
    for (const c of classes?.nodes ?? []) take(c, "color", "noiseColor");
  }
  if (colors.length < 2) return undefined;
  colors.sort((a, b) => shade(a) - shade(b));
  const mid = colors[Math.floor(colors.length / 2)];
  return {
    dark: hex(colors[0]),
    rock: hex(mid),
    light: hex(colors[colors.length - 1]),
  };
}
