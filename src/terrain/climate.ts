// Climate by place on the worlds with life: how warm it is on average, and how dry. One rule for the plants (scatter.ts),
// for the colour of the ground and for the ice (render/terrain.ts, which has it written out in shader nodes: CLIMATE and
// the numbers below are the same there). It is the look of a place all year round; the seasons (sim/season.ts) come on top.
import { BODIES, type Body } from "../sim/bodies";
import { smooth } from "./height";

/** °C at sea level, the year's average, at the equator and at the poles: as science/measures.ts temperatureAt has them. */
const AVERAGE: Record<string, readonly [number, number]> = {
  Tellus: [22, -29],
  Thalassa: [27, -5],
};
/** null: nothing lives there, no climate to see. Worlds of the same kind from mods are taken for home. */
export const averageOf = (b: Body): readonly [number, number] | null =>
  b.look === "terra" ? (AVERAGE[b.name] ?? AVERAGE.Tellus) : null;

export const CLIMATE = {
  /** °C the warm and cold regions differ from what the latitude gives, and lost per metre up. */
  region: 5,
  lapse: 0.0045,
  /** The dry belts: the sine of their latitude, how wide, how far the regions push them to and fro. */
  belt: [0.4, 0.18, 0.07],
  /** How dry a belt is, and how much more or less by region; from here to here it is dry. */
  dry: [0.45, 0.75, 0.42, 0.9],
  /** °C: jungle from .. to; the dark woods of the north; tundra; the sea freezes over and the land lies under ice. */
  hot: [14, 20],
  north: [7, -1],
  tundra: [-1, -9],
  ice: -19,
  /** The irregular country (country() below): its scale, then the bends put into it: how fine, how strong, where. */
  scale: 5,
  bends: [
    [1.3, 0.9, 1, 2, 5],
    [2.9, 0.42, 4, 1, 3],
    [6.1, 0.2, 2, 6, 1],
  ],
} as const;

/**
 * Two fields, about -1..1 over some hundreds of km, with no pattern to see: warmer or colder country, and wetter or drier.
 * Waves crossing waves, their place bent by finer waves; no tables, so the shader (terrain.ts countryOf) gets the same.
 */
export function country(x: number, y: number, z: number): [number, number] {
  const k = CLIMATE.scale;
  let [a, b, c] = [x * k, y * k, z * k];
  for (const [f, by, u, v, w] of CLIMATE.bends)
    [a, b, c] = [
      a + by * Math.sin(b * f + u),
      b + by * Math.sin(c * f + v),
      c + by * Math.sin(a * f + w),
    ];
  const { sin, cos } = Math;
  return [
    (sin(a) * cos(b) + sin(b) * cos(c) + sin(c) * cos(a)) / 1.5,
    (sin(b + 2) * cos(a + 1) +
      sin(c + 2) * cos(b + 1) +
      sin(a + 2) * cos(c + 1)) /
      1.5,
  ];
}

export function climateAt(
  bodyId: number,
  x: number,
  y: number,
  z: number,
  h: number,
) {
  const [warm, cold] = averageOf(BODIES[bodyId]) ?? [22, -29];
  const [region, wet] = country(x, y, z);
  const [at, wide, sway] = CLIMATE.belt;
  const [mean, by, from, to] = CLIMATE.dry;
  const off = (Math.abs(y) + sway * region - at) / wide;
  return {
    T:
      warm +
      (cold - warm) * y * y +
      CLIMATE.region * region -
      CLIMATE.lapse * Math.max(0, h),
    dry: smooth(from, to, Math.exp(-off * off) * (mean - by * wet)),
  };
}

/** How well a kind of plant does there, 0..1: broad leaves give way to pines, those to grass, that to bare tundra; few trees where it is dry. */
export function thrives(
  kind: string,
  bodyId: number,
  x: number,
  y: number,
  z: number,
  h: number,
): number {
  const { T, dry } = climateAt(bodyId, x, y, z, h);
  switch (kind) {
    case "tree":
      return smooth(0, 6, T) * (1 - 0.92 * dry);
    case "pine":
      return smooth(-7, -2, T) * (1 - 0.95 * dry);
    case "shrub":
      return smooth(-12, -5, T) * (1 - 0.4 * dry);
    case "grass":
      return smooth(-13, -5, T) * (1 - 0.75 * dry);
    default:
      return 1;
  }
}
