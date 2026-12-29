/**
 * Regions: a few named places on each world, worked out from where one is. Never drawn as borders, never worth points;
 * ground from a new one is something new for the lab, and the notebook says who first walked it.
 */
export interface Region {
  name: string;
  /** Degrees, north positive: from, to. Left out: anywhere. */
  lat?: [number, number];
  /** Degrees, east positive, 0 in the middle of a picture. From, to: a first bigger than the second goes round the back (150 to -150). */
  lon?: [number, number];
  /** The ground's height, m: from, to. */
  height?: [number, number];
  /** true: only under the sea; false: only on dry ground. */
  sea?: boolean;
}
/** A picture of regions, made by an import: MAP_W by MAP_H cells from the north, each a digit that is a place in `names`. */
export interface RegionMap {
  names: string[];
  cells: string;
}
export const MAP_W = 64;
export const MAP_H = 32;
export const MOST_REGIONS = 5;
