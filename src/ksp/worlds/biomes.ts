import { nums, val } from "../cfg.ts";
import type { Image } from "../image.ts";
import {
  MAP_H,
  MAP_W,
  MOST_REGIONS,
  type RegionMap,
} from "../../sim/regionTypes.ts";
import { block, type Planet } from "./planet.ts";

/** A pack's biome: its name as a player reads it, and its color in the biome map. */
export interface Biome {
  name: string;
  rgb: [number, number, number];
}
/** Its biome map and what the map's colors are called, or none. */
export interface BiomesWant {
  map: string;
  list: Biome[];
}

/** "#b5aea5", or 0 to 1 or 0 to 255 numbers as KSP writes colors. */
function colorOf(s: string | undefined): Biome["rgb"] | undefined {
  const t = s?.trim();
  const hex = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(t ?? "");
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const v = nums(t).slice(0, 3);
  if (v.length < 3 || v.some((x) => !Number.isFinite(x))) return undefined;
  const k = v.every((x) => x <= 1) ? 255 : 1;
  return v.map((x) => Math.round(x * k)) as Biome["rgb"];
}

/** What a world's pack says of its biome map: where it is, and the names of its colors. */
export function biomesOf(
  p: Planet,
  words: ReadonlyMap<string, string>,
): BiomesWant | undefined {
  const props = block(p.node, "Properties");
  const map = val(props, "biomeMap")?.trim();
  if (!map) return undefined;
  const list = (block(props, "Biomes")?.nodes ?? []).flatMap((b) => {
    const rgb = colorOf(val(b, "color"));
    const shown = val(b, "displayName")?.trim();
    const said =
      shown &&
      (words.get(shown) ?? (shown.startsWith("#") ? undefined : shown));
    const name = (said || val(b, "name") || "").replace(/\^\w$/, "").trim();
    return rgb && name && /^Biome$/i.test(b.name.replace(/^[@%]/, ""))
      ? [{ name: name.slice(0, 24), rgb }]
      : [];
  });
  return list.length > 1 ? { map, list } : undefined;
}

const near = (list: readonly Biome[], px: Uint8Array, o: number) => {
  let best = 0;
  let least = Infinity;
  list.forEach((b, i) => {
    const d =
      (b.rgb[0] - px[o]) ** 2 +
      (b.rgb[1] - px[o + 1]) ** 2 +
      (b.rgb[2] - px[o + 2]) ** 2;
    if (d < least) [best, least] = [i, d];
  });
  return best;
};
/** The biomes with the most ground, as many as the game keeps, and how many were left out. Each point goes to the color nearest it. */
function largest(im: Image, list: readonly Biome[]) {
  const step = Math.max(1, Math.floor((im.w * im.h) / 40_000));
  const count = list.map(() => 0);
  for (let i = 0; i < im.w * im.h; i += step) count[near(list, im.px, i * 4)]++;
  const order = count
    .map((n, i) => [n, i] as const)
    .filter(([n]) => n > 0)
    .sort((a, b) => b[0] - a[0]);
  return {
    kept: order.slice(0, MOST_REGIONS).map(([, i]) => list[i]),
    cut: Math.max(0, order.length - MOST_REGIONS),
  };
}
/** Its largest few as a map of regions, the picture's rows from the bottom up as KSP has them. */
export function regionMapOf(
  im: Image,
  list: readonly Biome[],
): { map: RegionMap; cut: number } | undefined {
  const { kept, cut } = largest(im, list);
  if (kept.length < 2) return undefined;
  let cells = "";
  const kx = im.w / MAP_W;
  const ky = im.h / MAP_H;
  for (let y = 0; y < MAP_H; y++)
    for (let x = 0; x < MAP_W; x++) {
      // (the middle of the cell's square, and its corners' halves, count; the nearest of the kept colors wins each)
      const votes = kept.map(() => 0);
      for (const [fx, fy] of VOTES) {
        const col = Math.min(im.w - 1, Math.floor((x + fx) * kx));
        const row = im.h - 1 - Math.min(im.h - 1, Math.floor((y + fy) * ky));
        votes[near(kept, im.px, (row * im.w + col) * 4)]++;
      }
      cells += votes.indexOf(Math.max(...votes));
    }
  return { map: { names: kept.map((b) => b.name), cells }, cut };
}
const VOTES = [
  [0.5, 0.5],
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
] as const;
