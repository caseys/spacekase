import { val } from "../cfg.ts";
import { first, block, type Planet } from "./planet.ts";

/** The four bands of a ground material: by height low, mid and high, and by slope steep. */
export const BANDS = ["low", "mid", "high", "steep"] as const;
export type Band = (typeof BANDS)[number];
export interface TileWant {
  map: string;
  /** Repeats round the world, near and far (the pack's tilings). */
  near: number;
  far: number;
}
export interface TilesWant {
  /** Height fractions where low ends (0 to a), mid starts and high starts (b to 1). */
  bands: number[];
  tiles: Partial<Record<Band, TileWant>>;
}

/**
 * The normal maps of its ground material (PQS Material): one for each band, each tiled over the ground at its own
 * pace. The tilings count repeats round the whole world, as the pack's colour tilings do; the same unit is used
 * for the bump ones, which in the packs seen are equal to their colour twins.
 */
export function tilesOf(p: Planet): TilesWant | undefined {
  const m = block(block(p.node, "PQS"), "Material");
  if (!m) return undefined;
  const tiles: TilesWant["tiles"] = {};
  for (const b of BANDS) {
    const map = val(m, `${b}BumpMap`)?.trim();
    if (!map) continue;
    const steep = b === "steep";
    const near = first(m, steep ? "steepNearTiling" : `${b}BumpNearTiling`);
    const far = first(m, steep ? "steepTiling" : `${b}BumpFarTiling`);
    if (near && far) tiles[b] = { map, near, far };
  }
  if (!Object.keys(tiles).length) return undefined;
  const at = (k: string, d: number) => first(m, k) ?? d;
  return {
    bands: [
      at("lowStart", 0),
      at("lowEnd", 0.3),
      at("highStart", 0.6),
      at("highEnd", 1),
    ],
    tiles,
  };
}
