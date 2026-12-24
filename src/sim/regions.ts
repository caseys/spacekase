import { OURS, type Body } from "./bodies";
import { OWN_REGIONS } from "./regionData";
import { MAP_H, MAP_W, type Region } from "./regionTypes";
import type { Vec3 } from "./vec";

const DEG = 180 / Math.PI;

const within = (x: number, [a, b]: [number, number]) =>
  a <= b ? x >= a && x <= b : x >= a || x <= b;
const fits = (r: Region, b: Body, lat: number, lon: number, h: number) =>
  (!r.lat || within(lat, r.lat)) &&
  (!r.lon || within(lon, r.lon)) &&
  (!r.height || within(h, r.height)) &&
  (r.sea === undefined || r.sea === (b.ocean && h < 0));

/** The rules a world has: its own file's, or ours for the game's worlds. */
const rulesOf = (b: Body): readonly Region[] | undefined =>
  b.regions ?? (OURS.includes(b) ? OWN_REGIONS[b.name] : undefined);

/** Does a world have any? */
export const hasRegions = (b: Body) => !!(rulesOf(b)?.length || b.regionMap);

/**
 * The region at a planet-fixed unit direction, or undefined where a world has none. h: the height of the ground there, m
 * (below 0 on a world with a sea is under it); worlds that say nothing of height don't need it. A few multiplications: ask now
 * and then, not for every point.
 */
export function regionAt(b: Body, d: Vec3, h = 0): string | undefined {
  const rules = rulesOf(b);
  const map = b.regionMap;
  if (!rules?.length && !map) return undefined;
  const lat = Math.asin(Math.max(-1, Math.min(1, d[1]))) * DEG;
  const lon = Math.atan2(-d[2], d[0]) * DEG;
  const hit = rules?.find((r) => fits(r, b, lat, lon, h));
  if (hit) return hit.name;
  if (!map) return undefined;
  const x = Math.min(MAP_W - 1, Math.floor(((lon + 180) / 360) * MAP_W));
  const y = Math.min(MAP_H - 1, Math.floor(((90 - lat) / 180) * MAP_H));
  return map.names[Number(map.cells[y * MAP_W + x])];
}
