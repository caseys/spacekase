// The seasons: one function of the world's clock, the body and how far north or south you are, so every thread and
// every player sees the same. Which bodies have them, and what falls there, is data in bodies.ts; the year is the
// planet's own round the star (a moon's is its planet's). They come from the date alone, the same at every level: a
// year starts (t = 0) on the first day of spring in the north, which on Tellus is when the star, as home's leaning axis
// (bodies.ts LEAN) has it, crosses the equator going north. A plugin can put another date in their place (`setCalendar`): the look and sound
// only, on this player's screen.
import { WORLDS, planetOf } from "./bodies";
import { smooth as step } from "../terrain/height";

export type SeasonName = "spring" | "summer" | "fall" | "winter";
const NAMES: SeasonName[] = ["spring", "summer", "fall", "winter"];
const named = (body: string) => WORLDS.find((b) => b.name === body);
const seasonsOf = (body: string) => named(body)?.seasons;

/**
 * The shape of it over latitude, as the sine of the latitude (y): the south is opposite, and they swap a little south
 * of the equator, so Home Island has the north's seasons, milder. Also written out in shader nodes (terrain.ts).
 */
export const LAT = { swap: [-0.25, -0.07], mild: 0.55, full: 0.57 } as const;
/** The cold at which snow starts to fall, and at which it falls in earnest; and the same for how much lies. */
export const SNOWY = [0.28, 0.5] as const;
export const LIES = [0.25, 0.75] as const;

const frac = (x: number) => x - Math.floor(x);
let calendar: number | null = null;
/** How far through the north's year to be on every world, north and south alike; null for each world's own. */
export const setCalendar = (through: number | null) => {
  calendar = through;
};
/** How far through the north's year, 0..1 from the first day of spring. */
const yearThrough = (t: number, body: string) => {
  if (calendar !== null) return frac(calendar);
  const b = named(body);
  const o = b && planetOf(b).orbit;
  if (!o) return 0;
  // Where the seasons come of the orbit's own shape (Seasons.global): warm at its nearest to the star, so this "year"
  // starts a quarter later than the phase of the orbit (sin(2π(y − 0.04)) = cos M).
  if (b.seasons?.global)
    return frac(
      (o.phase0 + (2 * Math.PI * t) / o.period) / (2 * Math.PI) + 0.29,
    );
  return frac(t / o.period);
};
/** -1 (coldest) .. 1 in the north, where seasons are at their fullest; the weather lags the sun by a little. */
export const warmth = (t: number, body: string) =>
  Math.sin(2 * Math.PI * (yearThrough(t, body) - 0.04));
/** 1 north, -1 south (times how strongly it's felt there). */
const hemisphere = (y: number, body: string) =>
  calendar !== null || seasonsOf(body)?.global
    ? 1
    : 2 * step(LAT.swap[0], LAT.swap[1], y) - 1;
const strength = (y: number, body: string) =>
  seasonsOf(body)?.global
    ? 1
    : LAT.mild + (1 - LAT.mild) * step(0, LAT.full, Math.abs(y));
export interface Season {
  name: SeasonName;
  through: number;
} // which, and how far through it (0..1)
export function season(t: number, body: string, y: number): Season | null {
  if (!seasonsOf(body)) return null;
  const q =
    frac(yearThrough(t, body) + (hemisphere(y, body) < 0 ? 0.5 : 0)) * 4;
  return { name: NAMES[Math.floor(q)], through: frac(q) };
}

/** How warm the season makes it there, -1 (deep winter) to 1. */
export const seasonHeat = (t: number, body: string, y: number) =>
  warmth(t, body) *
  hemisphere(y, body) *
  strength(y, body) *
  (seasonsOf(body)?.strength ?? 0);

/** What the season brings there now: what falls in the cold half of the year, or in the warm half; and how far into it, 0..1. */
function brought(t: number, body: string, y: number) {
  const s = seasonsOf(body);
  const w = seasonHeat(t, body, y);
  return { falls: w > 0 ? s?.dry : s?.falls, deep: Math.abs(w) };
}
export const falling = (t: number, body: string, y: number) =>
  brought(t, body, y).falls;

/** How much of it lies (snow, frost, dust), 0..1. Caps are also written out in shader nodes (terrain.ts). */
export function snowLying(t: number, body: string, y: number) {
  const { falls, deep } = brought(t, body, y);
  if (!falls) return 0;
  const edge = 1 - 0.8 * deep;
  return (
    falls.deepest *
    (falls.caps
      ? step(0, 0.2, deep) * step(edge - 0.1, edge + 0.1, Math.abs(y))
      : step(LIES[0], LIES[1], deep))
  );
}

/** How hard it comes down out of clear air, 0..1: it comes in spells, of some tens of minutes. (What clouds bring: weather.ts.) */
export function snowFalling(t: number, body: string, y: number) {
  const { falls, deep } = brought(t, body, y);
  if (!falls) return 0;
  const spell =
    Math.sin(t / 420) +
    0.7 * Math.sin(t / 163 + 2) +
    0.4 * Math.sin(t / 61 + 4);
  return 0.8 * step(SNOWY[0], SNOWY[1], deep) * step(-0.5, 0.6, spell);
}

/** How far the leaves have turned for fall, 0..1: they stay until winter has taken hold. */
export function fallColors(t: number, body: string, y: number) {
  const s = seasonsOf(body);
  if (!s) return 0;
  const p = yearThrough(t, body);
  const turned = (at: number) =>
    step(0.5, 0.64, at) * (1 - step(0.76, 0.86, at));
  const north = (hemisphere(y, body) + 1) / 2;
  return (
    (north * turned(p) + (1 - north) * turned(frac(p + 0.5))) *
    Math.sqrt(strength(y, body) * s.strength)
  );
}

export interface Plants {
  wilt: number; // grass and shrubs dried out and low
  bare: number; // broad-leaved trees that have dropped their leaves
  fresh: number; // the pale green of new leaves
  flowers: number; // in the grass, and blossom on some trees
}
const NONE: Plants = { wilt: 0, bare: 0, fresh: 0, flowers: 0 };
/** What grows, through the year. wilt is also written out in shader nodes (terrain.ts). */
export function plants(t: number, body: string, y: number): Plants {
  const s = seasonsOf(body);
  if (!s) return NONE;
  const p = yearThrough(t, body);
  const north = (hemisphere(y, body) + 1) / 2;
  const felt = Math.sqrt(strength(y, body) * s.strength);
  const by = (f: (p: number) => number) =>
    north * f(p) + (1 - north) * f(frac(p + 0.5));
  return {
    wilt:
      step(WILTS[0], WILTS[1], -warmth(t, body) * hemisphere(y, body)) * felt,
    bare:
      by((q) => (q > 0.5 ? step(0.76, 0.86, q) : 1 - step(0.02, 0.14, q))) *
      felt,
    fresh: by((q) => step(0.02, 0.1, q) * (1 - step(0.2, 0.3, q))),
    flowers: by(
      (q) =>
        step(0.03, 0.1, q) *
        (1 - 0.6 * step(0.2, 0.3, q)) *
        (1 - step(0.45, 0.6, q)),
    ),
  };
}
/** The cold (as warmth, the other way up) at which plants start to dry out, and at which they have. */
export const WILTS = [-0.1, 0.6] as const;

/**
 * How far the flowers of other worlds have closed up, 0..1. In the cold, where there are seasons; on Rime, whose flowers are of ice,
 * in the warmth. Where there are none: by day on Pyra and Umbra. sun: how high it stands (the sine).
 */
export function resting(t: number, body: string, y: number, sun: number) {
  if (!seasonsOf(body)) return step(-0.08, 0.1, sun);
  const heat = seasonHeat(t, body, y);
  return step(-0.1, 0.35, body === "Rime" ? heat : -heat);
}
