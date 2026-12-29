import type { Curve } from "./curve";
import {
  sized,
  type Dial,
  type Drive,
  type Flame,
  type GivenFlames,
} from "./flames";

/**
 * The flames of the game's own engines, each for a nozzle 1 m in radius that ends at 0 (flames.ts, onNozzles). They go by what
 * burns and where the engine is meant to run: at sea level the air holds the jet together and shocks stand in it, and the
 * thinner the air is, the wider it spreads and the fainter it gets.
 */
type Color = [number, number, number];
type Set = Partial<Record<Dial, number>>;
const colors = (a: Color, b: Color): Set => ({
  r0: a[0],
  g0: a[1],
  b0: a[2],
  r1: b[0],
  g1: b[1],
  b1: b[2],
});
const by = (
  dial: Dial,
  by: Drive["by"],
  how: Drive["how"],
  curve: Curve,
  jitter?: number,
): Drive => ({ dial, by, how, curve, ...(jitter ? { jitter } : {}) });
const lit = by("bright", "throttle", "times", [
  [0, 0],
  [0.05, 0.5],
  [1, 1],
]);
const length = by("long", "throttle", "times", [
  [0, 0.35],
  [1, 1],
]);
const tube = (
  set: Set,
  drives: Drive[] = [],
  pattern: string | undefined = undefined,
): Flame => ({
  shape: "tube",
  at: [[0, 0, 0]],
  ...(pattern ? { pattern } : {}),
  set,
  drives: [lit, ...drives],
});

interface Look {
  /** Inside, right at the nozzle. */ hot: Color;
  /** The jet, from the nozzle on and far from it. */ near: Color;
  far: Color;
  /** Round it. */ edge: Color;
  bright: number;
  /** Nozzle radii, at sea level. */ long: number;
  /** How ragged: 0 is as smooth as glass. */ rough: number;
  /** How bright the shocks are. */ shocks: number;
  /** How much wider it gets in space, in radii per length. */ wide: number;
  /** How much of its light is left there. */ space: number;
}
/**
 * How a jet opens. sea: how much wider its body and the haze round it are at their far end in thick air, in radii; space: how
 * many times "wide" they are there; reach: how many times longer it is there, where nothing holds it.
 */
interface Opening {
  sea: [number, number];
  space: [number, number];
  reach: number;
  /** How soon the two fade along it. */ fade: [number, number];
}
const ENGINE: Opening = {
  sea: [4, 7],
  space: [4, 6],
  reach: 1.5,
  fade: [1.15, 1.5],
};
function jet(x: Look, open = ENGINE): Flame[] {
  const spread = (sea: number, space: number) =>
    by("spread", "air", "set", [
      [0, space],
      [0.12, space * 0.62],
      [0.4, sea + space * 0.16],
      [1, sea],
    ]);
  const thin = (space: number) =>
    by("bright", "air", "times", [
      [0, space],
      [0.3, (1 + space) / 2],
      [1, 1],
    ]);
  const free = by("long", "air", "times", [
    [0, open.reach],
    [1, 1],
  ]);
  const body = tube(
    {
      ...colors(x.near, x.far),
      wide: 0.96,
      long: x.long,
      bright: x.bright,
      fade: open.fade[0],
      tint: 1.3,
      rim: 1.1,
      easeOut: 0.4,
      rough: x.rough,
      tileX: 2,
      tileY: x.long / 18,
      runY: 2.2,
    },
    [length, free, spread(open.sea[0], x.wide * open.space[0]), thin(x.space)],
    "clouds",
  );
  const mantle = tube(
    {
      ...colors(x.edge, x.far),
      wide: 1,
      long: x.long * 1.25,
      bright: x.bright * 0.45,
      fade: open.fade[1],
      rim: 0.7,
      hollow: 0.5,
      easeOut: 0.5,
      rough: x.rough * 1.3,
      tileX: 3,
      tileY: x.long / 14,
      runY: 2.8,
    },
    [length, free, spread(open.sea[1], x.wide * open.space[1]), thin(x.space)],
    "clouds",
  );
  const core = tube(
    {
      ...colors(x.hot, x.near),
      wide: 0.8,
      long: x.long * 0.34,
      bright: x.bright * 1.2,
      fade: 1.8,
      rim: 1.6,
      easeOut: 0.5,
    },
    [length, free, spread(-0.35, x.wide * 0.25 * open.space[0]), thin(x.space)],
  );
  const cell = 3.1;
  const shocks = x.shocks
    ? [0, 1, 2, 3, 4].flatMap((i) => {
        const b = x.shocks * 0.64 ** i;
        const seen = by("bright", "air", "times", [
          [0, 0],
          [0.35, 0.05],
          [0.75, 0.8],
          [1, 1],
        ]);
        const on = {
          ...colors(x.hot, x.near),
          bright: b,
          rim: 2.8,
          tint: 0.6,
        };
        return [
          // It narrows to a point, and opens again from there.
          tube(
            {
              ...on,
              wide: 0.86 * 0.96 ** i,
              long: cell * 0.8,
              lift: cell * (i + 0.2),
              spread: -0.74,
              easeIn: 0.95,
              easeOut: 0.15,
            },
            [seen],
          ),
          tube(
            {
              ...on,
              bright: b * 0.7,
              wide: 0.22,
              long: cell * 0.8,
              lift: cell * (i + 0.98),
              spread: 2.6,
              easeIn: 0.05,
              easeOut: 0.9,
              fade: 1.4,
            },
            [seen],
          ),
        ];
      })
    : [];
  return [mantle, body, core, ...shocks];
}

const KEROLOX: Look = {
  hot: [1, 0.84, 0.5],
  near: [1, 0.72, 0.3],
  far: [0.95, 0.3, 0.07],
  edge: [1, 0.42, 0.12],
  bright: 0.62,
  long: 57,
  rough: 3,
  shocks: 0.6,
  wide: 12,
  space: 0.4,
};
const HYDROLOX: Look = {
  hot: [0.86, 0.94, 1],
  near: [0.46, 0.66, 1],
  far: [0.62, 0.36, 0.72],
  edge: [0.6, 0.42, 0.85],
  bright: 0.32,
  long: 53,
  rough: 0.35,
  shocks: 1.5,
  wide: 11,
  space: 0.38,
};
const HYPERGOLIC: Look = {
  hot: [1, 0.92, 0.86],
  near: [1, 0.66, 0.48],
  far: [0.8, 0.36, 0.3],
  edge: [0.95, 0.45, 0.35],
  bright: 0.45,
  long: 40,
  rough: 0.4,
  shocks: 0.6,
  wide: 13,
  space: 0.4,
};
const SOLID: Look = {
  hot: [1, 0.97, 0.88],
  near: [1, 0.86, 0.55],
  far: [1, 0.5, 0.16],
  edge: [1, 0.6, 0.22],
  bright: 1.05,
  long: 75,
  rough: 3.2,
  shocks: 0,
  wide: 7,
  space: 0.75,
};
/** A reactor's: hot hydrogen with nothing burning in it, so all but unseen, a pale violet-pink; wide and soft. */
const NUCLEAR: Look = {
  hot: [0.95, 0.8, 1],
  near: [0.78, 0.58, 0.95],
  far: [0.5, 0.36, 0.72],
  edge: [0.66, 0.46, 0.86],
  bright: 0.13,
  long: 48,
  rough: 0.2,
  shocks: 0,
  wide: 18,
  space: 0.45,
};
/** Meant for space: a nozzle that has let the jet out already, so it spreads less there and stays faint. */
const high = (x: Look): Look => ({
  ...x,
  bright: x.bright * 0.75,
  rough: x.rough * 0.6,
  shocks: x.shocks * 0.6,
  wide: x.wide * 0.6,
});
const OWN: Record<string, Look> = {
  "eng.k1": KEROLOX,
  "eng.ruth": { ...KEROLOX, long: 48 },
  "eng.k420": KEROLOX,
  "eng.k1600": KEROLOX,
  "eng.e9": KEROLOX,
  "eng.k9": KEROLOX,
  "eng.m4": KEROLOX,
  "eng.k5": { ...KEROLOX, bright: 0.55 },
  // Two that burn with much oxygen: less soot, so clearer and bluer.
  "eng.twin": {
    ...KEROLOX,
    near: [1, 0.78, 0.5],
    far: [0.85, 0.36, 0.22],
    edge: [0.8, 0.45, 0.5],
    bright: 0.48,
    rough: 0.8,
    shocks: 0.8,
  },
  "eng.nk4": {
    ...KEROLOX,
    near: [1, 0.8, 0.52],
    far: [0.85, 0.38, 0.24],
    edge: [0.8, 0.45, 0.5],
    bright: 0.48,
    rough: 0.8,
    shocks: 0.8,
  },
  "eng.rs27": { ...KEROLOX, long: 62 },
  "eng.f1": { ...KEROLOX, bright: 0.8, long: 70, rough: 3.4, shocks: 0.3 },
  "eng.kvac": high(KEROLOX),
  "eng.v120": high(KEROLOX),
  "eng.rs25": HYDROLOX,
  "eng.h4": HYDROLOX,
  // Its nozzle's lining burns away with it.
  "eng.rs68": {
    ...HYDROLOX,
    near: [1, 0.6, 0.35],
    far: [0.95, 0.34, 0.14],
    edge: [1, 0.45, 0.2],
    bright: 0.55,
    rough: 1.1,
    shocks: 0.8,
  },
  "eng.rl10": high(HYDROLOX),
  "eng.hm7": high(HYDROLOX),
  "eng.vinci": high(HYDROLOX),
  "eng.h430": high(HYDROLOX),
  "eng.j2x": high(HYDROLOX),
  "eng.j5": high(HYDROLOX),
  "eng.aj10": high(HYPERGOLIC),
  "eng.lmde": high(HYPERGOLIC),
  "eng.oms": high(HYPERGOLIC),
  "eng.kestrel": high(HYPERGOLIC),
  "eng.nerva": high(NUCLEAR),
  // Hotter: a touch brighter and bluer.
  "eng.nerva2": high({
    ...NUCLEAR,
    hot: [0.88, 0.84, 1],
    near: [0.64, 0.6, 1],
    far: [0.42, 0.38, 0.8],
    edge: [0.54, 0.48, 0.94],
    bright: 0.17,
  }),
  "srb.24": { ...SOLID, long: 57 },
  "srb.48": { ...SOLID, long: 62 },
  "srb.40": SOLID,
  "srb.L": { ...SOLID, long: 84 },
};
/** A thruster's: small, clear and short, and wide as soon as it is out. */
const THRUSTER: Look = {
  hot: [1, 0.95, 0.9],
  near: [0.75, 0.84, 1],
  far: [0.45, 0.6, 1],
  edge: [0.6, 0.72, 1],
  bright: 1.5,
  long: 36,
  rough: 0.3,
  shocks: 0,
  wide: 9,
  space: 0.9,
};
const SMALL: Opening = {
  sea: [0.5, 1.1],
  space: [1, 1.7],
  reach: 1.8,
  fade: [1.5, 2.2],
};
/** Those of one thruster, for a nozzle as big as ours has: these, given for one of 1 m, or our own. */
export const thrusterFlames = (given = jet(THRUSTER, SMALL)) =>
  given.map((f) => sized(f, (x) => x * 0.034));
/** Those of a jetpack's nozzle: a thruster's, made small. */
export const packFlames = () =>
  jet(THRUSTER, SMALL).map((f) => sized(f, (x) => x * 0.013));
/** nozzles: how many it has side by side, whose jets run into one: each is fainter, or together they would be plain white. undefined: it has the ordinary plume of what it burns. */
export function ownFlames(id: string, nozzles = 1): GivenFlames | undefined {
  if (!Object.hasOwn(OWN, id)) return undefined;
  const x = OWN[id];
  return { flames: jet({ ...x, bright: x.bright / nozzles ** 0.4 }) };
}
