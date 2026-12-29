// The weather: one function of the world's clock, the body and the place, so every player sees the same, as with the
// seasons (season.ts, which says what falls and how cold it is). Fronts form, are carried round a world by its wind and
// bring rain, or snow where it is cold: in the cold half of the year or high up. The clouds are drawn from the same numbers
// (render/cloudCover.ts), from the ground to orbit.
import { cloudCoverage, noise3, smooth } from "../terrain/height";
import { atWorld } from "./axis";
import { DAY, planetOf, sunAt, type Body } from "./bodies";
import {
  SNOWY,
  falling,
  season,
  seasonHeat,
  snowFalling,
  snowLying,
  type SeasonName,
} from "./season";
import { dot, norm, type Vec3 } from "./vec";

/** 0..1 each: how thick the rain clouds are, and how hard it rains and snows under them. */
export interface Skies {
  front: number;
  rain: number;
  snow: number;
}
const FAIR: Skies = { front: 0, rain: 0, snow: 0 };
const WIDE = 300_000; // m, a front's size
const PASSES = 9000; // s for one to give way to the next
/** In the cold season it snows this much with no cloud overhead too: not as it would be, but falling snow shows how one moves. */
const ANYWAY = 0.3;

/** The wind blows in spells, some of them windy and stormy: [how much, how often (rad/s), when]. */
const SPELLS = [
  [0.35, (2 * Math.PI) / (1.7 * DAY), 0.4],
  [0.2, (2 * Math.PI) / (0.73 * DAY), 2.1],
] as const;
/** The clock the clouds go by, s: the world's, running ahead in windy spells and falling back in calm ones. */
export const cloudTime = (t: number) =>
  SPELLS.reduce((s, [much, w, p]) => s + (much / w) * Math.sin(w * t + p), t);
/** How windy a spell it is: about -0.5 to 0.5. */
const windy = (t: number) =>
  SPELLS.reduce((s, [much, w, p]) => s + much * Math.cos(w * t + p), 0);
/** How far round the world the wind has carried its clouds, and the fronts with them, rad. */
export const carried = (t: number, b: Body) =>
  (((b.atmosphere?.sky?.clouds?.wind ?? 0) / b.radius) * cloudTime(t)) %
  (2 * Math.PI);

/**
 * The swell of the weather: under 0 the sky clears, over it clouds gather, and high up it is a front. l: unit direction in
 * the clouds' own frame (the planet's, less how far they are carried).
 */
export function swell(t: number, b: Body, l: Vec3) {
  const k = b.radius / WIDE;
  const [x, y, z] = [l[0] * k + b.id * 17, l[1] * k, l[2] * k];
  const by = t / PASSES;
  return (
    noise3(x + by, y, z - by * 0.4) +
    0.35 * noise3(x * 3, y * 3 + by * 5, z * 3) +
    0.2 * windy(t)
  );
}
/** How thick a front that makes at a latitude (y: its sine) and height; lie: how cloudy that part of the world is anyway. */
function frontOf(
  t: number,
  b: Body,
  y: number,
  height: number,
  swells: number,
  lie: number,
) {
  if (!b.atmosphere || !b.seasons || b.seasons.falls?.caps) return 0;
  const wet = b.seasons.rain || icyAt(t, b, y, height);
  return wet ? smooth(0.25, 0.8, swells + (b.id === 0 ? lie - 0.35 : 0)) : 0;
}
const icyAt = (t: number, b: Body, y: number, height: number) =>
  smooth(SNOWY[0], SNOWY[1], height / 6000 - seasonHeat(t, b.name, y));
/** The same at the ground, for the map the clouds are drawn from (render/cloudCover.ts). */
export const frontLow = (
  t: number,
  b: Body,
  y: number,
  swells: number,
  lie: number,
) => frontOf(t, b, y, 0, swells, lie);

/** d: planet-fixed unit direction; height: m over the sea. */
export function skies(t: number, b: Body, d: Vec3, height: number): Skies {
  if (!b.atmosphere || !b.seasons) return FAIR;
  const { rain = 0, falls } = b.seasons;
  // Frost and dust come out of clear air.
  if (falls?.caps) return { ...FAIR, snow: snowFalling(t, b.name, d[1]) };
  const a = carried(t, b);
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const l: Vec3 = [d[0] * c - d[2] * s, d[1], d[0] * s + d[2] * c];
  const lie = b.id === 0 ? cloudCoverage(l) : 0;
  const front = frontOf(t, b, d[1], height, swell(t, b, l), lie);
  const icy = icyAt(t, b, d[1], height);
  const winter = smooth(SNOWY[0], SNOWY[1], -seasonHeat(t, b.name, d[1]));
  return {
    front,
    rain: rain * front * (1 - icy),
    snow:
      rain || falling(t, b.name, d[1]) === falls
        ? Math.max(ANYWAY * winter, front * icy)
        : 0,
  };
}

/** What the weather is to somebody flying or driving in it, mildest first. */
export const CONDITIONS = ["good", "advisory", "poor"] as const;
/** Which of those, by its number: under how thick a front, and not above its clouds. */
export function conditions(t: number, b: Body, d: Vec3, height: number) {
  if (height > TOPS) return 0;
  const { front } = skies(t, b, d, height);
  return front < 0.1 ? 0 : front < 0.6 ? 1 : 2;
}
const TOPS = 4500; // m
/** How much harder the gusts blow in each, and how much of its hold a wheel keeps on the wet ground: enough to feel, no more. */
export const GUSTIER = [1, 1.2, 1.4] as const;
export const HOLDS = [1, 0.93, 0.86] as const;

/** A sky to look for. sun: degrees over the horizon; rising: as it comes up (true) or goes down; front: how thick the rain clouds are, 0 clear, 0.3 broken cloud, 0.8 a storm; snow: whether any lies. */
export interface SkyLike {
  sun: number;
  rising?: boolean;
  front?: number;
  season?: SeasonName;
  snow?: boolean;
}
/**
 * The next time from t on that the sky over a place is like that, or the nearest to it there is to be had: for a scene
 * to be shown at (app/shots/director.ts). The same for every player who asks at the same t. d: planet-fixed.
 */
export function momentLike(t: number, b: Body, d: Vec3, like: SkyLike) {
  const { rising, front = 0 } = like;
  const want = Math.sin((like.sun * Math.PI) / 180);
  const up = (at: number) =>
    dot(atWorld(b, at, d), norm(sunAt(b, [0, 0, 0], at).to));
  const step = Math.abs(b.rotationPeriod) / 96;
  const year = planetOf(b).orbit?.period ?? 0;
  const till =
    t +
    (like.season || like.snow !== undefined
      ? 1.1 * year
      : 60 * Math.abs(b.rotationPeriod));
  let best = { at: t, off: Infinity };
  let was = up(t);
  for (let at = t + step; at < till; at += step) {
    const is = up(at);
    const over = was < want !== is < want;
    const back = (step * (is - want)) / (is - was || 1);
    const goesUp = is > was;
    was = is;
    if (!over || (rising !== undefined && rising !== goesUp)) continue;
    const then = at - back;
    // (The sun is always as asked; a season there isn't, with a mod's calendar say, is let go last.)
    const other =
      !!like.season && season(then, b.name, d[1])?.name !== like.season;
    const lies = snowLying(then, b.name, d[1]) > 0.05;
    const bare = like.snow !== undefined && like.snow !== lies;
    const off =
      Math.abs(skies(then, b, d, 0).front - front) +
      (other ? 4 : 0) +
      (bare ? 2 : 0);
    if (off < best.off) best = { at: then, off };
    if (off < 0.05) break;
  }
  return best.at;
}
