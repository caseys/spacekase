// The weather: one function of the world's clock, the body and the place, so every player sees the same, as with the
// seasons (season.ts, which says what falls and how cold it is). Fronts drift over a world and bring rain, or snow where
// it is cold: in the cold half of the year or high up. The clouds round the camera thicken by the same number (sky.ts).
import { cloudCoverage, noise3, smooth } from "../terrain/height";
import type { Body } from "./bodies";
import { SNOWY, falling, seasonHeat, snowFalling } from "./season";
import type { Vec3 } from "./vec";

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

/** d: planet-fixed unit direction; height: m over the sea. */
export function skies(t: number, b: Body, d: Vec3, height: number): Skies {
  if (!b.atmosphere || !b.seasons) return FAIR;
  const { rain = 0, falls } = b.seasons;
  // Frost and dust come out of clear air.
  if (falls?.caps) return { ...FAIR, snow: snowFalling(t, b.name, d[1]) };
  const k = b.radius / WIDE;
  const [x, y, z] = [d[0] * k + b.id * 17, d[1] * k, d[2] * k];
  const by = t / PASSES;
  const front = smooth(
    0.25,
    0.8,
    noise3(x + by, y, z - by * 0.4) +
      0.35 * noise3(x * 3, y * 3 + by * 5, z * 3) +
      (b.id === 0 ? cloudCoverage(d) - 0.35 : 0),
  );
  const heat = seasonHeat(t, b.name, d[1]);
  const icy = smooth(SNOWY[0], SNOWY[1], height / 6000 - heat);
  const winter = smooth(SNOWY[0], SNOWY[1], -heat);
  return {
    front: rain || icy ? front : 0,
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
