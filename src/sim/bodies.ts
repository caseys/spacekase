import { G0, SYSTEM_SCALE as S, WIDER } from "../config";
import { EDGE, leanGalaxy, MIDDLE, MOST_REACH } from "./galaxy";
import { added, type Added } from "./added";
import { leanIn, poleOf } from "./pole";
import { airValue, windValue } from "./values";
import { Vec3, add, len, rotY, scale, sub } from "./vec";
import type { Layer } from "../terrain/layers";
import type { Hazard } from "./hazardKinds";
import type { Region, RegionMap } from "./regionTypes";
import { readWorlds, type Shape, type Verdict } from "./worldFile";

/** e, i, Om and w depend on the world's level (useLevel). */
export interface Orbit {
  a: number;
  period: number;
  phase0: number;
  e?: number;
  i?: number;
  Om?: number;
  w?: number;
}
/**
 * Sky look (render only): Rayleigh coefficients per colour channel (1/m; Tellus: 5.8e-6, 13.5e-6, 33.1e-6, a blue sky; more
 * and redder scatter makes a thicker, warmer one), Mie (haze/dust) coefficient, its scale height, ambient sky-fill colour
 * in the clouds (and, on a world from a mod, in the light near the ground), horizon haze amount (1 = Tellus), cloud tile size multiplier, cloud cover bias (-0.5 clear .. +0.5 overcast)
 * and cover noise frequency.
 */
export interface SkyLook {
  rayleigh: [number, number, number];
  mie: number;
  /** Coloured dust under a low sun: what the Mie light is multiplied by over the sky, and close round the sun. */
  dusk?: {
    sky: [number, number, number];
    halo: [number, number, number];
  };
  hm?: number;
  ambient?: [number, number, number];
  haze?: number;
  cloudSize?: number;
  cover?: number;
  coverScale?: number;
  clouds?: CloudLook;
  sheet?: CloudSheet;
}
/** How clouds lie over the whole world (render/sky.ts draws it to a map once): belts as on Tellus, stripes, chevrons swept back from the equator, spiral storms, froth of round cells, long thin fronts. */
export type CloudPattern =
  "belts" | "stripes" | "chevrons" | "storms" | "froth" | "fronts";
/** The clouds' main layer, which has depth; all optional, and Tellus's when left out. Colours are linear, 1 = white. */
export interface CloudLook {
  pattern?: CloudPattern;
  base?: number;
  top?: number; // m above the datum (1500, 4800); a base below 0 makes it lie on the ground as fog
  color?: [number, number, number];
  under?: [number, number, number]; // of the tops, and of the undersides and darker regions
  density?: number; // 1 = Tellus; a tall layer needs less
  stretch?: number; // > 1 draws the shapes out east to west
  web?: number; // 0 billows .. 1 strands and holes
  wisp?: number; // how far the edges fray (0.35)
  wind?: number; // m/s eastward, the whole layer
  churn?: number; // how fast the shapes change (1)
  glow?: [number, number, number]; // light of their own, seen at night
  lightning?: number; // flashes, 0..1
}
/** A second, thin layer at one height, above or below the other. */
export interface CloudSheet {
  height: number;
  opacity: number;
  cover?: number;
  size?: number; // m; 0..1; -0.5 clear .. 0.5 overcast; m across its features
  color?: [number, number, number];
  stretch?: number;
  wind?: number;
  ripples?: number;
  rippleSize?: number; // 0..1 rows of waves; m from one to the next
  pearl?: number; // 0..1 mother-of-pearl colours
  wisps?: number; // 0..1 drawn out into bent, feathery strands
  glow?: [number, number, number];
}
/** Its auroras, where the world has a magnetic field (render/aurora.ts): two colours of the body, the bright lower edge, the top; 0xrrggbb. */
export interface AuroraLook {
  body: [number, number];
  low: number;
  top: number;
}
export interface Atmosphere {
  seaLevelDensity: number;
  scaleHeight: number;
  top: number;
  /** speed of sound, m/s, where the one that follows from the rest is silly */ sound?: number;
  /** you can breathe it, and so can engines */ oxygen?: boolean;
  /** it does harm to whoever is out in it, and to parts where that fits (sim/hazard.ts) */ hazard?: Hazard;
  /** how gusty it is, 1 as at home (sim/gusts.ts) */ rough?: number;
  sky?: SkyLook;
  /** What its aurora looks like, by what the air is made of; left out, green with a pink edge. */
  aurora?: AuroraLook;
}
/** What falls in a body's cold season and lies on its ground: snow here, dust or frost later. */
export interface Falling {
  color: number; // 0xrrggbb, of what lies and of what falls
  deepest: number; // the most of the ground it lies on, 0..1
  speed: number; // how fast it falls, m/s
  caps?: boolean; // lies from the poles down, farther the harder the season
}
/**
 * A body's seasons (sim/season.ts has the calendar, which is its planet's year). strength: how much is felt, 1 as on
 * Tellus. falls: in the cold half of the year; dry: in the warm half. Left out where nothing does. global: it comes of
 * the orbit (warm near the star, cold far from it), the same all over the world, instead of the axis and latitude.
 */
export interface Seasons {
  strength: number;
  global?: boolean;
  falls?: Falling;
  dry?: Falling;
  rain?: number; // how hard it rains where it is not cold enough to snow (weather.ts), 0..1; none where left out
}
export const SNOWFALL: Falling = { color: 0xeef3f8, deepest: 0.9, speed: 1.7 };
/** Ochre: frost out from the poles in winter, dust settling out of the thin air in summer. */
const FROST: Falling = {
  color: 0xe8ddd6,
  deepest: 0.85,
  speed: 0.7,
  caps: true,
};
const DUST: Falling = { color: 0xd99a66, deepest: 0.7, speed: 0.4 };
/** Made-up snows: violet on Nimbus, and a radioactive-looking green on Nebula. */
const VIOLET: Falling = { color: 0xb996e6, deepest: 0.8, speed: 1.1 };
const GREEN: Falling = { color: 0x9df07a, deepest: 0.8, speed: 1.4 };

/** How a world's sea differs from ours, where its maker said (worlds from mods). What is left out is as home's. */
export interface Sea {
  /** 0xrrggbb: what the water looks like; our depth shading, foam and waves stay, tinted by it. */ color?: number;
  /** Next to water (1): how deep ships lie, how they bob, and what a landing does. */ density: number;
  /** How bright its sheen is next to ours (1). */ shine: number;
  /** The color of haze over it, and how strong. */ fog?: number;
  haze: number;
  /** It does harm to what lies in it: parts and people (sim/hazard.ts). */ hazard?: Hazard;
}
/** Something that lies or grows on a world, where its maker says: one of our rocks or plants, at a size, a thickness and a color, and where. */
export interface Grow {
  /** One of the kinds of terrain/scatter.ts. */ kind: string;
  /** Per m² where it grows. */ density: number;
  /** Heights of the smallest and the biggest, m. */ size: [number, number];
  /** 0xrrggbb, of rocks. */ color?: number;
  /** Where: ramps up from the first to the second, full to the third, ramps down to the fourth. Meters up; degrees north; degrees east. */
  height?: [number, number, number, number];
  lat?: [number, number, number, number];
  lon?: [number, number, number, number];
}
/** A flat ring round a world, for the eye only (render/rings.ts); nothing flies into it. */
export interface Ring {
  /** m from the world's center, edge to edge. */
  inner: number;
  outer: number;
  /** rad: how far its plane leans from the equator, round the line through longitude 0. */
  tilt: number;
  /** 0xrrggbb of what it is made of: of its bands, or a tint of its picture. */
  color: number;
  /** How thick its densest parts are, 0..1. */
  opacity: number;
  /** A strip of its look from the inside out, <mod>/<file>; without it, bands from `bands`. */
  picture?: string;
  /** Which bands it has, when it has no picture: any number. */
  bands?: number;
}
export interface Tile {
  picture: string;
  near: number;
  far: number;
}
export interface Body {
  /** None where left out. */
  rings?: Ring[];
  /** rad: how far its spin axis leans from +Y, the reference pole of every world (none: upright), and toward where (about +Y). */
  tilt?: number;
  tiltTurn?: number;
  seasons?: Seasons; // none where left out
  /** Named places, from a world's file (regions.ts); the game's own worlds have theirs in regionData.ts. */
  regions?: Region[];
  regionMap?: RegionMap;
  id: number;
  name: string;
  radius: number; // m
  mu: number; // m³/s²
  rotationPeriod: number; // s, about +Y
  spinPhase: number; // rad at t = 0
  soi: number; // sphere-of-influence radius, m (Infinity for the root)
  parent: number | null; // id of the body it orbits; null for a star that goes round nothing
  /** A star from a mod that goes round nothing: where it stands, from Helios, m. It never moves. */
  spot?: Vec3;
  /** Terrain recipe (see terrain/height.ts) and the highest the ground gets above the mean radius, m. */
  terrain: {
    recipe:
      | "tellus"
      | "selene"
      | "rubble"
      | "icefire"
      | "star"
      | "lava"
      | "desert"
      | "ice"
      | "icewater"
      | "gaia"
      | "cloud"
      | "gas";
    maxHeight: number;
    /** Another world by the same formula, and how high it is to ours (1). Only worlds from mods have them. */
    seed?: number;
    height?: number;
    /** Its shape is a picture's instead (terrain/pictures.ts): the heights of black and white, m, how strong our own detail is (1), and the points round its equator. */
    picture?: { low: number; high: number; detail: number; wide: number };
    /** Building blocks added to what is there (terrain/layers.ts). */
    layers?: Layer[];
    /** What lies and grows, as its maker said; left out, it follows from the look, at `crowd` of the thickness. */
    grows?: Grow[];
    crowd?: number;
  };
  /** A star: its children are planets, or smaller stars. */
  star?: boolean;
  /** A black hole: its radius is where nothing comes back from. What shines is the gas round it (render/blackHole.ts). It counts as a star. */
  hole?: true;
  /** A star's light: colour (relative; 1,1,1 = Tellus's sun), how bright it is to ours at the same distance, and the corona's size (× radius) and colour. */
  light?: {
    color: [number, number, number];
    power: number;
    corona: number;
    coronaColor: [number, number, number];
  };
  /** Sea covers everything below height 0 (the surface is flat at sea level there). */
  ocean: boolean;
  /** Its look and density, if they are not home's. */
  sea?: Sea;
  atmosphere?: Atmosphere;
  /** Below this altitude the vessel always uses physics (no rails warp). */
  railsFloor: number;
  /** Below this altitude the navball/SAS use surface-relative velocity. */
  surfaceRefAlt: number;
  /**
   * Orbit around `parent`, prograde. a: semi-major axis; period from the parent's μ; phase0: mean anomaly at
   * t = 0. Optional e (eccentricity), i (inclination to the equator), Om (longitude of the ascending node,
   * about +Y), w (argument of periapsis), all rad; omitted = circular and equatorial.
   */
  orbit?: Orbit;
  /** Its far ground glitters as it turns: detail is kept until it is finer than a pixel (render/groundNoise.ts SPARKLE). */
  sparkle?: boolean;
  look:
    | "terra"
    | "moon"
    | "star"
    | "lava"
    | "desert"
    | "ice"
    | "iceocean"
    | "cloud"
    | "gas"
    | "dark";
  /** Colors in place of its look's (render/worldColors.ts), 0xrrggbb: pale and dark ground, rock, and lava. Worlds from mods. */
  paint?: {
    light?: number;
    dark?: number;
    rock?: number;
    glow?: number;
    /** A picture laid round it: <mod>/<file>. */ picture?: string;
    /** Its normal map, laid the same way: <mod>/<file>. */ normals?: string;
    /** Normal maps tiled over its ground by height (low, mid, high) and slope (steep): <mod>/<file>, and repeats round the world near and far. bands: where low ends and high begins, as fractions of its height. */
    tiles?: {
      low?: Tile;
      mid?: Tile;
      high?: Tile;
      steep?: Tile;
      bands: number[];
    };
  };
  /** 0xrrggbb of its orbit's line in the map, where its maker said. Worlds from mods. */
  line?: number;
  /** How its orbit lies on every level but Easy. Ours have theirs in SHAPES. */
  shape?: Shape;
}

const R_T = 6_371_000 * S;
const MU_T = G0 * R_T * R_T;
const R_M = 1_737_400 * S;
const MU_M = 1.625 * R_M * R_M; // real lunar surface gravity
/** The orbit's size for that period, s. */
const sizeFor = (period: number, mu: number) =>
  Math.cbrt(mu * (period / (2 * Math.PI)) ** 2);

// Time. A day on Tellus, noon to noon, is 6 hours, and its year is 120 of them: 30 real days, four seasons of 30 days.
export const DAY = 6 * 3600;
export const YEAR_DAYS = 120;
export const YEAR = YEAR_DAYS * DAY;
const P_M = 12 * DAY; // Selene's month: ten a year
const A_M = sizeFor(P_M, MU_T);

// The star and the planets' orbits are 1/12 of real size, and the star's gravity is cut by as much: planets then move as fast
// as the real ones and trips cost what real ones do, but everything comes round twelve times as often. It can't be made
// much smaller: a planet's hold on its moons (its sphere of influence) shrinks too. The planets' distances are set in AU below.
const MU_REAL = 1.32712e20;
const AU_REAL = 1.496e11;
/** Of real distances. */
const K = YEAR / (2 * Math.PI * Math.sqrt(AU_REAL ** 3 / MU_REAL));
const AU = AU_REAL * K;
const MU_S = MU_REAL * K;
const R_S = 6.957e8 * K;
const SUN_ID = 3;

/** Where Tellus is at t = 0 (angle round the star): the star then lies toward (1, 0, 0.4) from the pad, a mid-morning sun. */
const START = 2.76108;
export const TELLUS: Body = {
  id: 0,
  name: "Tellus",
  radius: R_T,
  mu: MU_T,
  spinPhase: 0,
  rotationPeriod: (DAY * YEAR_DAYS) / (YEAR_DAYS + 1), // against the stars: going round the star takes back one turn a year
  soi: AU * (MU_T / MU_S) ** 0.4,
  atmosphere: {
    aurora: { body: [0x46ff8c, 0x28c8a0], low: 0xff5a96, top: 0x9a5cff },
    seaLevelDensity: 1.225,
    scaleHeight: 7_000,
    top: 70_000,
    oxygen: true,
    // The shader's defaults, under a sparse high cirrus.
    sky: {
      rayleigh: [5.8e-6, 13.5e-6, 33.1e-6],
      mie: 8e-6,
      clouds: { wind: 18 },
      sheet: {
        height: 9_000,
        opacity: 0.24,
        cover: -0.24,
        size: 18_000,
        color: [0.93, 0.96, 1],
        stretch: 3,
        wind: 40,
        wisps: 0.9,
      },
    },
  },
  parent: SUN_ID,
  terrain: { recipe: "tellus", maxHeight: 9_000 },
  ocean: true,
  orbit: { a: AU, period: YEAR, phase0: START },
  seasons: { strength: 1, falls: SNOWFALL, rain: 1 },
  railsFloor: 70_000,
  surfaceRefAlt: 70_000,
  look: "terra",
};

const MOON_PHASE = 1.0; // at launch (t = 0) Selene stands ~33° up in the east of the pad sky, ~40% lit
export const SELENE: Body = {
  id: 1,
  name: "Selene",
  radius: R_M,
  mu: MU_M,
  rotationPeriod: P_M,
  spinPhase: MOON_PHASE, // tidally locked: planet-fixed −X faces Tellus
  soi: A_M * (MU_M / MU_T) ** 0.4,
  parent: TELLUS.id,
  terrain: { recipe: "selene", maxHeight: 6_000 },
  ocean: false,
  railsFloor: 8_000,
  surfaceRefAlt: 15_000,
  orbit: { a: A_M, period: P_M, phase0: MOON_PHASE },
  look: "moon",
};

/**
 * A small, airless moon on a tilted, slightly eccentric orbit inside Selene's: plane-change and rendezvous practice. Its low
 * ground is ice, flat as a floor, with steam venting through it, and a few small volcanoes glow among the rubble.
 */
const R_C = 45_000 * WIDER;
const MU_C = 0.35 * R_C * R_C;
const A_C = sizeFor(4 * DAY, MU_T);
export const CINDER: Body = {
  id: 2,
  name: "Cinder",
  radius: R_C,
  mu: MU_C,
  rotationPeriod: 9 * 3600,
  spinPhase: 0.4,
  soi: A_C * (MU_C / MU_T) ** 0.4,
  parent: TELLUS.id,
  terrain: { recipe: "icefire", maxHeight: 1_800 },
  ocean: false,
  railsFloor: 3_000,
  surfaceRefAlt: 4_000,
  // Rust and ember: iron-rich rubble, a hint of the fire under it.
  paint: { light: 0x94604a, dark: 0x4a2a1e, rock: 0x6a4034 },
  orbit: {
    a: A_C,
    period: 2 * Math.PI * Math.sqrt(A_C ** 3 / MU_T),
    phase0: 2.6,
  },
  look: "moon",
};

export const SUN: Body = {
  id: SUN_ID,
  name: "Helios",
  radius: R_S,
  mu: MU_S,
  rotationPeriod: 25 * 86400,
  spinPhase: 0,
  soi: Infinity,
  parent: null,
  star: true,
  terrain: { recipe: "star", maxHeight: 0 },
  ocean: false,
  light: {
    color: [1, 1, 1],
    power: 1,
    corona: 2.6,
    coronaColor: [1, 0.78, 0.45],
  },
  railsFloor: 5e7,
  surfaceRefAlt: 1e8,
  look: "star",
};

// The other five planets (names are placeholders), at the system's compressed distances. Radii are 1/5 real
// and surface gravity is real, like Tellus, so every world is as easy (or hard) to leave as its real cousin. Nimbus and
// Ochre lie nearer to Tellus than Venus and Mars do to Earth, so that a ship built for KSP's Eve or Duna gets there.
const planetOrbit = (au: number, phase0: number): Orbit => ({
  a: au * AU,
  period: 2 * Math.PI * Math.sqrt((au * AU) ** 3 / MU_S),
  phase0,
});
const soiAround = (a: number, mu: number) => a * (mu / MU_S) ** 0.4;
const world = (
  o: Omit<Body, "mu" | "soi" | "parent" | "ocean"> & {
    g: number;
    au: number;
    phase0: number;
  },
): Body => {
  const radius = o.radius * WIDER;
  const mu = o.g * radius * radius;
  const a = o.au * AU;
  const { g: _g, au, phase0, ...rest } = o;
  return {
    ...rest,
    radius,
    mu,
    soi: soiAround(a, mu),
    parent: SUN_ID,
    ocean: false,
    orbit: planetOrbit(au, phase0),
  };
};

/** Pyra: hot, close in, airless, lava basins; no moons. */
export const PYRA = world({
  id: 4,
  name: "Pyra",
  radius: 244_000,
  g: 3.7,
  au: 0.35,
  phase0: 0.8,
  rotationPeriod: 20 * 86400,
  spinPhase: 0.3,
  terrain: { recipe: "lava", maxHeight: 7_000 },
  railsFloor: 9_000,
  surfaceRefAlt: 12_000,
  look: "lava",
});
/** Nimbus: thick air and a solid cloud deck. */
export const NIMBUS = world({
  id: 5,
  name: "Nimbus",
  radius: 600_000,
  g: 8.9,
  au: 0.8,
  phase0: 3.9,
  rotationPeriod: 60 * 86400,
  spinPhase: 1.1,
  terrain: { recipe: "cloud", maxHeight: 6_000 },
  atmosphere: {
    seaLevelDensity: 22,
    scaleHeight: 9_000,
    top: 120_000,
    rough: 0.4,
    sky: {
      rayleigh: [22e-6, 18e-6, 9e-6],
      mie: 26e-6,
      hm: 4_000,
      ambient: [0.75, 0.62, 0.35],
      haze: 1.4,
      cloudSize: 2.6,
      cover: 0.2,
      coverScale: 1.6,
      // A high, fast sulphur deck swept into chevrons, with brown scud under it.
      clouds: {
        pattern: "chevrons",
        base: 9_000,
        top: 16_000,
        color: [1, 0.86, 0.5],
        under: [0.62, 0.36, 0.14],
        density: 0.6,
        stretch: 2.6,
        wind: 110,
        churn: 2,
      },
      sheet: {
        height: 4_200,
        opacity: 0.55,
        cover: -0.05,
        size: 14_000,
        color: [0.75, 0.5, 0.24],
        stretch: 3,
        wind: 35,
      },
    },
  },
  railsFloor: 120_000,
  surfaceRefAlt: 120_000,
  look: "cloud",
  seasons: { strength: 1, falls: VIOLET },
});
/** Ochre: thin dusty air, dunes and canyons. */
export const OCHRE = world({
  id: 6,
  name: "Ochre",
  radius: 340_000,
  g: 3.7,
  au: 1.3,
  phase0: 5.1,
  rotationPeriod: 88_500,
  spinPhase: 2.0,
  terrain: { recipe: "desert", maxHeight: 12_000 },
  atmosphere: {
    seaLevelDensity: 0.02,
    scaleHeight: 11_000,
    top: 50_000,
    rough: 2,
    sky: {
      rayleigh: [6e-6, 5e-6, 3e-6],
      mie: 22e-6,
      // Butterscotch, with a blue glow round a small sun, as on Mars.
      dusk: { sky: [0.85, 0.48, 0.24], halo: [0.05, 0.09, 0.17] },
      hm: 6_000,
      ambient: [0.75, 0.5, 0.3],
      haze: 1.6,
      cloudSize: 0.9,
      cover: 0.14,
      coverScale: 3.2,
      // Dust storms rolling along the lowlands in fronts; far above, rippled ice cloud.
      clouds: {
        pattern: "fronts",
        base: -900,
        top: 3_800,
        color: [1, 0.58, 0.28],
        under: [0.55, 0.22, 0.08],
        density: 0.6,
        stretch: 1.3,
        wisp: 0.55,
        wind: 28,
        churn: 3,
      },
      sheet: {
        height: 17_000,
        opacity: 0.4,
        cover: -0.1,
        size: 22_000,
        color: [0.86, 0.93, 1],
        stretch: 2,
        wind: 60,
        ripples: 0.7,
        rippleSize: 3_600,
        wisps: 0.6,
      },
    },
  },
  railsFloor: 50_000,
  surfaceRefAlt: 50_000,
  look: "desert",
  seasons: { strength: 1, global: true, falls: FROST, dry: DUST },
});
/** Magnus: the gas giant; no surface, banded and stormy. */
export const MAGNUS = world({
  id: 7,
  name: "Magnus",
  radius: 7_000_000,
  g: 24.8,
  au: 3.2,
  phase0: 1.9,
  rotationPeriod: 36_000,
  spinPhase: 0.9,
  terrain: { recipe: "gas", maxHeight: 0 },
  atmosphere: {
    aurora: { body: [0xff7ac8, 0xa064ff], low: 0xff5aa0, top: 0xff9a3c },
    seaLevelDensity: 1.5,
    scaleHeight: 27_000,
    top: 800_000,
    rough: 1.3,
    sky: {
      rayleigh: [16e-6, 14e-6, 11e-6],
      mie: 12e-6,
      hm: 15_000,
      ambient: [0.6, 0.5, 0.35],
      haze: 0.6,
      cloudSize: 14,
      cover: -0.3,
      coverScale: 1.2,
      clouds: {
        pattern: "stripes",
        base: 4_000,
        top: 42_000,
        color: [1, 0.9, 0.7],
        under: [0.9, 0.56, 0.32],
        density: 0.06,
        stretch: 3.5,
        wind: 130,
        churn: 1.5,
        lightning: 0.6,
      },
      sheet: {
        height: 70_000,
        opacity: 0.14,
        cover: -0.05,
        size: 160_000,
        color: [1, 0.96, 0.88],
        stretch: 6,
        wind: 220,
        wisps: 0.7,
      },
    },
  },
  railsFloor: 800_000,
  surfaceRefAlt: 800_000,
  look: "gas",
  // A pale broad ring with a gap, well inside its nearest moon's path.
  rings: [
    {
      inner: 1.45 * 7_000_000 * WIDER,
      outer: 1.95 * 7_000_000 * WIDER,
      tilt: 0.0,
      color: 0xd9c9a8,
      opacity: 0.8,
      bands: 3,
    },
    {
      inner: 2.05 * 7_000_000 * WIDER,
      outer: 2.6 * 7_000_000 * WIDER,
      tilt: 0.0,
      color: 0xb7a58a,
      opacity: 0.55,
      bands: 11,
    },
  ],
});
/** Rime: the far ice world; frozen crust, thin air, landable. */
export const RIME = world({
  id: 8,
  name: "Rime",
  radius: 500_000,
  g: 6,
  au: 5.5,
  phase0: 0.4,
  rotationPeriod: 14 * 3600,
  spinPhase: 2.6,
  terrain: { recipe: "ice", maxHeight: 8_000 },
  atmosphere: {
    aurora: { body: [0x8cc8ff, 0xf0f8ff], low: 0xffffff, top: 0x5a9aff },
    seaLevelDensity: 0.4,
    scaleHeight: 12_000,
    top: 60_000,
    sky: {
      rayleigh: [9e-6, 13e-6, 22e-6],
      mie: 9e-6,
      hm: 5_000,
      ambient: [0.45, 0.6, 0.85],
      haze: 1.2,
      cloudSize: 0.8,
      cover: 0.2,
      coverScale: 2.4,
      // Ice fog lying in the low ground, hardly moving; mother-of-pearl cloud high up.
      clouds: {
        pattern: "belts",
        base: -700,
        top: 1_300,
        color: [0.86, 0.96, 1],
        under: [0.5, 0.72, 0.9],
        density: 0.35,
        stretch: 1,
        wisp: 0.6,
        wind: 4,
        churn: 0.5,
      },
      sheet: {
        height: 15_000,
        opacity: 0.6,
        cover: 0.06,
        size: 26_000,
        color: [0.92, 0.97, 1],
        stretch: 2.2,
        wind: 45,
        ripples: 0.25,
        rippleSize: 5_200,
        pearl: 0.85,
        wisps: 0.4,
      },
    },
  },
  railsFloor: 60_000,
  surfaceRefAlt: 60_000,
  look: "ice",
  seasons: { strength: 1, falls: SNOWFALL },
});

// Moons of the other planets (names are placeholders). Big ones are tidally locked. Each orbit sits well inside
// its planet's sphere of influence (checked below).
interface MoonSpec {
  name: string;
  parent: Body;
  radius: number;
  g: number;
  a: number;
  phase0: number;
  recipe: Body["terrain"]["recipe"];
  maxHeight: number;
  look: Body["look"];
  locked?: boolean;
  rot?: number;
  atmosphere?: Atmosphere;
  ocean?: boolean;
  seasons?: Seasons;
}
let nextId = 9;
const moon = (m: MoonSpec): Body => {
  const radius = m.radius * WIDER;
  const mu = m.g * radius * radius;
  const P = m.parent.mu;
  // Its month stays as it was: round a planet that many times as heavy, the orbit is wider.
  const a = m.a * Math.cbrt(WIDER * WIDER);
  const period = 2 * Math.PI * Math.sqrt(a ** 3 / P);
  const alt = m.atmosphere ? m.atmosphere.top : 0;
  return {
    id: nextId++,
    name: m.name,
    radius,
    mu,
    rotationPeriod: m.locked ? period : (m.rot ?? 10 * 3600),
    spinPhase: m.locked ? m.phase0 : 0.7,
    soi: a * (mu / P) ** 0.4,
    parent: m.parent.id,
    terrain: { recipe: m.recipe, maxHeight: m.maxHeight },
    ocean: !!m.ocean,
    atmosphere: m.atmosphere,
    seasons: m.seasons,
    railsFloor: Math.max(alt, m.maxHeight + 2_000),
    surfaceRefAlt: Math.max(alt, m.maxHeight + 3_000),
    orbit: { a, period, phase0: m.phase0 },
    look: m.look,
  };
};
const MOONS: Body[] = [
  // Nimbus: one small airless rock.
  moon({
    name: "Lumen",
    parent: NIMBUS,
    radius: 60_000,
    g: 0.5,
    a: 6_500_000,
    phase0: 1.0,
    recipe: "selene",
    maxHeight: 6_000,
    look: "moon",
    locked: true,
  }),
  // Ochre: two small captured rubble piles.
  moon({
    name: "Pulvis",
    parent: OCHRE,
    radius: 20_000,
    g: 0.25,
    a: 2_400_000,
    phase0: 0.5,
    rot: 26280,
    recipe: "rubble",
    maxHeight: 1_800,
    look: "moon",
  }),
  moon({
    name: "Scoria",
    parent: OCHRE,
    radius: 14_000,
    g: 0.2,
    a: 6_000_000,
    phase0: 3.5,
    rot: 70560,
    recipe: "rubble",
    maxHeight: 1_800,
    look: "dark",
  }),
  // Magnus: the moon system.
  moon({
    name: "Ignis",
    parent: MAGNUS,
    radius: 182_000,
    g: 1.8,
    a: 130_000_000,
    phase0: 0.3,
    recipe: "lava",
    maxHeight: 7_000,
    look: "lava",
    locked: true,
  }),
  moon({
    name: "Glacies",
    parent: MAGNUS,
    radius: 156_000,
    g: 1.3,
    a: 190_000_000,
    phase0: 2.1,
    recipe: "icewater",
    maxHeight: 1_500,
    look: "iceocean",
    locked: true,
    ocean: true,
  }),
  moon({
    name: "Thalassa",
    parent: MAGNUS,
    radius: 263_000,
    g: 1.4,
    a: 275_000_000,
    phase0: 4.0,
    recipe: "gaia",
    maxHeight: 4_500,
    look: "terra",
    locked: true,
    ocean: true,
    seasons: { strength: 1, falls: SNOWFALL, rain: 1 },
    atmosphere: {
      aurora: { body: [0x28c8b4, 0x3c8cff], low: 0xbee6ff, top: 0x5a78ff },
      seaLevelDensity: 1.1,
      scaleHeight: 7_500,
      top: 75_000,
      sound: 300,
      oxygen: true,
      sky: {
        rayleigh: [5.2e-6, 12.5e-6, 30e-6],
        mie: 9e-6,
        cloudSize: 1.1,
        cover: -0.1,
        coverScale: 2.2,
        // Spiral storms with clear sea between them, taller than Tellus's clouds, under streaks of cirrus.
        clouds: {
          pattern: "storms",
          base: 1_200,
          top: 7_500,
          color: [1, 1, 1],
          under: [0.72, 0.86, 0.95],
          density: 0.7,
          wind: 12,
          churn: 1.5,
          lightning: 0.35,
        },
        sheet: {
          height: 11_000,
          opacity: 0.35,
          cover: -0.08,
          size: 16_000,
          color: [1, 1, 1],
          stretch: 4,
          wind: 50,
          wisps: 0.8,
        },
      },
    },
  }),
  moon({
    name: "Nebula",
    seasons: { strength: 1, falls: GREEN },
    parent: MAGNUS,
    radius: 257_000,
    g: 1.35,
    a: 400_000_000,
    phase0: 5.4,
    recipe: "cloud",
    maxHeight: 6_000,
    look: "cloud",
    locked: true,
    atmosphere: {
      seaLevelDensity: 5.5,
      scaleHeight: 20_000,
      top: 200_000,
      rough: 0.6,
      sound: 300,
      sky: {
        rayleigh: [17e-6, 9e-6, 10e-6],
        mie: 12e-6,
        hm: 8_000,
        ambient: [0.8, 0.5, 0.25],
        haze: 1.6,
        cloudSize: 2.4,
        cover: -0.07,
        coverScale: 1.4,
        // Towering webs of plum and coral, lit from inside, with lightning; a teal veil below them.
        clouds: {
          pattern: "froth",
          base: 5_000,
          top: 19_000,
          color: [1, 0.36, 0.48],
          under: [0.28, 0.06, 0.52],
          density: 0.3,
          web: 0.85,
          wisp: 0.5,
          wind: -18,
          churn: 2.5,
          glow: [0.1, 0.5, 0.55],
          lightning: 1,
        },
        sheet: {
          height: 2_400,
          opacity: 0.4,
          cover: 0,
          size: 18_000,
          color: [0.3, 0.8, 0.75],
          stretch: 1.5,
          wind: 14,
          ripples: 0.5,
          rippleSize: 2_800,
          glow: [0.02, 0.16, 0.15],
        },
      },
    },
  }),
  moon({
    name: "Umbra",
    parent: MAGNUS,
    radius: 120_000,
    g: 1.0,
    a: 550_000_000,
    phase0: 1.4,
    recipe: "selene",
    maxHeight: 6_000,
    look: "dark",
    locked: true,
  }),
  moon({
    name: "Errant",
    parent: MAGNUS,
    radius: 40_000,
    g: 0.25,
    a: 690_000_000,
    phase0: 3.0,
    rot: 18360,
    recipe: "rubble",
    maxHeight: 1_800,
    look: "dark",
  }),
  moon({
    name: "Pax",
    parent: MAGNUS,
    radius: 18_000,
    g: 0.1,
    a: 840_000_000,
    phase0: 5.9,
    rot: 49320,
    recipe: "rubble",
    maxHeight: 1_800,
    look: "moon",
  }),
  // Rime: three small icy moons.
  moon({
    name: "Gelu",
    parent: RIME,
    radius: 90_000,
    g: 0.9,
    a: 24_000_000,
    phase0: 0.9,
    recipe: "ice",
    maxHeight: 8_000,
    look: "ice",
    locked: true,
  }),
  moon({
    name: "Frigus",
    parent: RIME,
    radius: 50_000,
    g: 0.5,
    a: 50_000_000,
    phase0: 3.7,
    rot: 112320,
    recipe: "ice",
    maxHeight: 8_000,
    look: "ice",
  }),
  moon({
    name: "Nix",
    parent: RIME,
    radius: 25_000,
    g: 0.3,
    a: 85_000_000,
    phase0: 5.2,
    rot: 12240,
    recipe: "rubble",
    maxHeight: 1_800,
    look: "dark",
  }),
];

/** Those of the game itself. Their numbers are in saves and in what the online world says: they stay, and new ones go at the end. */
export const OURS: readonly Body[] = [
  TELLUS,
  SELENE,
  CINDER,
  SUN,
  PYRA,
  NIMBUS,
  OCHRE,
  MAGNUS,
  RIME,
  ...MOONS,
];
/** What would become of these worlds, with ours and nothing else. */
export const tryWorlds = (files: readonly Added[]) =>
  readWorlds(files, { ours: OURS, au: AU });
const fromMods = tryWorlds(added());
/**
 * In the middle of the stars, in every world, the online one too. Its number is in saves: it stays. As heavy as fifty of Helios and far
 * too large for that, by eye: a real one of its size would throw past anything that came near at a good part of light's speed.
 */
export const HOLE: Body = {
  id: 1_000_000,
  name: "Vorago",
  radius: 0.02 * AU,
  mu: 50 * MU_S,
  rotationPeriod: 86400,
  spinPhase: 0,
  soi: MOST_REACH * AU,
  spot: [MIDDLE[0] * AU, MIDDLE[1] * AU, MIDDLE[2] * AU],
  parent: null,
  star: true,
  hole: true,
  terrain: { recipe: "star", maxHeight: 0 },
  ocean: false,
  light: {
    color: [1, 0.72, 0.42],
    power: 3,
    corona: 2.6,
    coronaColor: [1, 0.72, 0.42],
  },
  railsFloor: 0.018 * AU,
  surfaceRefAlt: 0.036 * AU,
  look: "star",
};
/** All the worlds there are, to go through. */
export const WORLDS: readonly Body[] = [...OURS, HOLE, ...fromMods.bodies];
/** What became of each world a mod brought. */
export const verdicts: readonly Verdict[] = fromMods.verdicts;
/** The same by number, to look one up: a number isn't a place in the list. */
export const BODIES: Readonly<Record<number, Body>> = Object.fromEntries(
  WORLDS.map((b) => [b.id, b]),
);

/**
 * How hard a world is to get around: chosen when it is made, and the same ever after, since ships move with the planets.
 * easy: every orbit is round and in one plane. standard: so are home's, Selene's and Ochre's, or nearly; a few others are
 * well out of it. hard: every orbit is stretched and tilted. The plane of the galaxy goes with it (GALAXY). Home leans on standard and hard: the star goes north and south through the year.
 */
export type Level = "easy" | "standard" | "hard";
export const LEVELS: readonly Level[] = ["easy", "standard", "hard"];
/**
 * Home's spin axis leans 20° from the plane the planets go round in (Standard and Hard), so the star goes north and south
 * through the year (the seasons). `LEAN_TURN` is toward where the star stands at t = 0, the first day of spring in the north
 * (sim/season.ts). Selene goes round home's equator, so trips to it stay easy; it is the trips to other planets that are
 * harder.
 */
export const LEAN = 0.35,
  LEAN_TURN = START;
/** Which planets lean, and how far (rad), on each level. Where the star stands at t = 0 is each one's first day of spring in the north. */
const LEANS: Record<Level, Record<string, number>> = {
  easy: {},
  standard: { Tellus: LEAN, Nimbus: 0.12, Rime: 0.4 },
  hard: { Tellus: LEAN, Nimbus: 0.12, Rime: 0.4, Magnus: 0.45 },
};
/** Moons that go round their planet's equator, and moons that go round in the plane their planet goes round the star in. The others keep their own, odd, planes. */
const EQUATOR: Record<Level, readonly string[]> = {
  easy: [],
  standard: ["Selene", "Pulvis", "Gelu"],
  hard: ["Selene", "Pulvis", "Gelu", "Ignis", "Glacies", "Thalassa", "Nebula"],
};
const IN_PLANE: Record<Level, readonly string[]> = {
  easy: [],
  standard: ["Cinder", "Scoria", "Frigus"],
  hard: ["Cinder", "Scoria", "Frigus", "Umbra", "Errant"],
};
const SHAPES: Record<Level, Record<string, Shape>> = {
  easy: {},
  standard: {
    Pyra: [0.05, 0.04, 0.6, 1.1],
    Nimbus: [0.01, 0.01, 2.0, 0.4],
    Ochre: [0.05, 0, 0, 6.3],
    Magnus: [0.04, 0.02, 5.2, 0.7],
    Rime: [0.08, 0.12, 3.3, 1.6],
    Cinder: [0.07, 0.1, 0.8, 1.3],
    Pulvis: [0.03, 0, 0, 0],
    Scoria: [0.06, 0, 1.0, 0],
    Umbra: [0.02, 0.15, 1.2, 0],
    Errant: [0.15, 0.25, 2.0, 0.8],
    Pax: [0.05, 0, 0, 0],
    Frigus: [0.04, 0, 0, 0],
    Nix: [0.1, 0.3, 1.5, 0],
  },
  hard: {
    // Home's path is flat (its axis leans instead). The others' planes are the old tilted ones seen from it: 2 to 11 degrees from home's.
    Tellus: [0.03, 0, 0, 0.6195],
    Pyra: [0.2, 0.181, 0.3388, 0.6093],
    Nimbus: [0.04, 0.0809, 3.5745, 2.5386],
    Ochre: [0.16, 0.0794, 0.1587, 1.7535],
    Magnus: [0.08, 0.0349, 0.1796, 0.1866],
    Rime: [0.14, 0.1825, 3.2015, 3.9148],
    Selene: [0.055, 0, 0, 2.0],
    Cinder: [0.15, 0.25, 0.8, 1.3],
    Lumen: [0.03, 0.15, 1.0, 0.3],
    Pulvis: [0.08, 0, 0, 0],
    Scoria: [0.12, 0, 0, 0],
    Ignis: [0.02, 0, 0, 0],
    Glacies: [0.02, 0, 0, 0.5],
    Thalassa: [0.03, 0, 0, 1.0],
    Nebula: [0.05, 0, 0, 0.2],
    Umbra: [0.05, 0, 0, 0],
    Errant: [0.15, 0, 0, 0.8],
    Pax: [0.05, 0.3, 5.0, 0],
    Gelu: [0.03, 0, 0, 0],
    Frigus: [0.08, 0, 0, 0],
    Nix: [0.1, 0.5, 1.5, 0],
  },
};
/** How far the plane of the galaxy is from the one the planets go round in, rad. Hard has the real 60 degrees. */
const GALAXY: Record<Level, number> = {
  easy: 0,
  standard: 0.17,
  hard: Math.PI / 3,
};
/** What stands among the stars, and where its file has it. */
const FILED = WORLDS.flatMap((b) => (b.spot ? [{ b, at: b.spot }] : []));
const ROUND: Shape = [0, 0, 0, 0];
function shapeOf(b: Body, to: Level): Shape {
  if (OURS.includes(b) && b.parent !== null) {
    const [e, , , w] = SHAPES[to][b.name] ?? ROUND;
    const p = BODIES[b.parent];
    if (EQUATOR[to].includes(b.name))
      return [e, p.tilt ?? 0, p.tiltTurn ?? 0, w];
    if (IN_PLANE[to].includes(b.name))
      return [e, p.orbit?.i ?? 0, p.orbit?.Om ?? 0, w];
  }
  if (!b.shape) return SHAPES[to][b.name] ?? ROUND;
  if (to === "easy") return ROUND;
  return b.shape;
}
export let level: Level = "standard";
/** Parts and money have to be earned in this world (progress/): not free building. */
export let earned = false;
/** Lay the planets out. Once, before anything flies, and in every worker that works with orbits. */
export function useLevel(to: Level, earn = false) {
  level = to;
  earned = earn;
  const turned = leanGalaxy(GALAXY[to]);
  for (const { b, at } of FILED) b.spot = turned(at);
  const later = (b: Body) =>
    OURS.includes(b) &&
    (EQUATOR[to].includes(b.name) || IN_PLANE[to].includes(b.name));
  const lay = (b: Body) => {
    const o = b.orbit!;
    [o.e, o.i, o.Om, o.w] = shapeOf(b, to);
    // (it stays about where it stood)
    if (b === SELENE) o.phase0 = MOON_PHASE - o.Om;
    if (b === TELLUS) {
      // the same morning everywhere
      const nu = START - o.Om - o.w;
      const E =
        2 * Math.atan(Math.sqrt((1 - o.e) / (1 + o.e)) * Math.tan(nu / 2));
      o.phase0 = E - o.e * Math.sin(E);
    }
    if (b.rotationPeriod === o.period)
      b.spinPhase = o.phase0 + o.w + (b.tilt ? 0 : o.Om); // always the same face to its planet
  };
  // Planets and the moons with planes of their own first; then the axes, which follow from where the star stands; then the rest.
  for (const b of OURS) b.tilt = b.tiltTurn = undefined;
  for (const b of WORLDS) if (b.orbit && !later(b)) lay(b);
  posT = NaN;
  for (const b of OURS) {
    const lean = LEANS[to][b.name];
    if (!lean) continue;
    const p = sub(bodyPos(b, 0), bodyPos(SUN, 0));
    b.tilt = lean;
    b.tiltTurn = b === TELLUS ? LEAN_TURN : Math.atan2(-p[2], p[0]);
  }
  for (const b of WORLDS) if (b.orbit && later(b)) lay(b);
  // A locked moon (always the same face to its planet) turns about its orbit's own axis, so the face does not wobble; a
  // moon with seasons that goes round its planet's equator has its planet's lean.
  for (const b of OURS) {
    const o = b.orbit;
    if (b.parent === null || !o) continue;
    if (b.rotationPeriod === o.period && o.i) {
      b.tilt = o.i;
      b.tiltTurn = o.Om ?? 0;
      b.spinPhase = o.phase0 + (o.w ?? 0);
    } else if (b.seasons && EQUATOR[to].includes(b.name)) {
      const p = BODIES[b.parent];
      b.tilt = p.tilt;
      b.tiltTurn = p.tiltTurn;
    }
  }
  posT = NaN;
  // The same morning at the pad whichever way the axis leans: turn the world until the star stands where it always did.
  TELLUS.spinPhase = 0;
  if (TELLUS.tilt) {
    const p = bodyPos(TELLUS, 0),
      q = bodyPos(SUN, 0);
    const s: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const phi = (v: Vec3) => Math.atan2(v[2], v[0]);
    TELLUS.spinPhase = phi(s) - phi(leanIn(TELLUS, s));
  }
}

// A moon whose orbit reaches outside its planet's sphere of influence would never be flyable: catch bad data early.
if (import.meta.env?.DEV) {
  for (const b of WORLDS) {
    if (b.parent === null || !b.orbit || !isFinite(BODIES[b.parent].soi))
      continue;
    const reach = b.orbit.a * (1 + (b.orbit.e ?? 0)) + b.soi;
    if (reach > BODIES[b.parent].soi) {
      console.warn(
        `${b.name}: orbit + SOI (${reach.toExponential(2)} m) exceeds ${BODIES[b.parent].name}'s SOI`,
      );
    }
  }
}
export const AU_M = AU;
/** This much smaller than it was in worlds made before version 2 of the orbits. */
export const SHRUNK = K;

/** What positions are measured from, if not Helios: see centerOn. */
let origin: Vec3 | null = null;
const HERE: Vec3 = [0, 0, 0];
/**
 * For the picture, on its own thread: measure every position (bodyPos) from the star of the system this body is in. So far
 * from Helios a number can't tell a centimeter, and things would tremble. What is between two places stays the same.
 */
export function centerOn(b: Body) {
  let c = b;
  while (c.parent !== null) c = BODIES[c.parent];
  const to = c.spot ?? null;
  if (to === origin) return;
  origin = to;
  posT = NaN;
}
/** Where that is, m from Helios. */
export const measuredFrom = (): Vec3 => origin ?? HERE;
function standsAt(b: Body): Vec3 {
  if (!origin) return b.spot ?? HERE;
  return b.spot === origin ? HERE : sub(b.spot ?? HERE, origin);
}
let posT = NaN;
const posAt = new Map<number, Vec3>();
/** Position of a body from Helios (or what centerOn chose), inertial: its orbit around its parent plus the parent's position. */
export function bodyPos(b: Body, t: number): Vec3 {
  if (!b.orbit || b.parent === null) return standsAt(b);
  // A frame asks for the same few bodies at the same time 100+ times: remember the last time's answers.
  // Callers share the returned array: never write into it.
  if (t !== posT) {
    posT = t;
    posAt.clear();
  }
  let p = posAt.get(b.id);
  if (!p) {
    p = add(
      bodyPos(BODIES[b.parent], t),
      orbitAt(b, b.orbit.phase0 + (2 * Math.PI * t) / b.orbit.period).r,
    );
    posAt.set(b.id, p);
  }
  return p;
}
/** Its velocity there. */
export function bodyVel(b: Body, t: number): Vec3 {
  if (!b.orbit || b.parent === null) return [0, 0, 0];
  return add(
    bodyVel(BODIES[b.parent], t),
    orbitAt(b, b.orbit.phase0 + (2 * Math.PI * t) / b.orbit.period).v,
  );
}

/**
 * Position and velocity on b's orbit (relative to its parent) at mean anomaly M. Circular equatorial
 * orbits take the simple path; others solve Kepler's equation and rotate the orbit plane into place.
 */
export function orbitAt(b: Body, M: number): { r: Vec3; v: Vec3 } {
  const o = b.orbit!;
  const e = o.e ?? 0;
  const inc = o.i ?? 0;
  const Om = o.Om ?? 0;
  const w = o.w ?? 0;
  if (e === 0 && inc === 0 && Om === 0 && w === 0) {
    const n = (2 * Math.PI) / o.period;
    return {
      r: [o.a * Math.cos(M), 0, -o.a * Math.sin(M)],
      v: [-o.a * n * Math.sin(M), 0, -o.a * n * Math.cos(M)],
    };
  }
  const mu = BODIES[b.parent!].mu;
  const Mw = M - 2 * Math.PI * Math.floor(M / (2 * Math.PI));
  let E = e < 0.8 ? Mw : Math.PI;
  for (let k = 0; k < 20; k++) {
    const d = (E - e * Math.sin(E) - Mw) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-13) break;
  }
  const nu = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(E), Math.cos(E) - e);
  const p = o.a * (1 - e * e);
  const rr = p / (1 + e * Math.cos(nu));
  const vk = Math.sqrt(mu / p);
  // Orbit plane: P toward the ascending node, Q' 90° ahead, tilted up by the inclination.
  const si = Math.sin(inc);
  const ci = Math.cos(inc);
  const sw = Math.sin(w);
  const cw = Math.cos(w);
  const ep: Vec3 = [cw, sw * si, -sw * ci];
  const eq: Vec3 = [-sw, cw * si, -cw * ci];
  const cn = Math.cos(nu);
  const sn = Math.sin(nu);
  const r: Vec3 = [
    rr * (cn * ep[0] + sn * eq[0]),
    rr * (cn * ep[1] + sn * eq[1]),
    rr * (cn * ep[2] + sn * eq[2]),
  ];
  const v: Vec3 = [
    vk * (-sn * ep[0] + (e + cn) * eq[0]),
    vk * (-sn * ep[1] + (e + cn) * eq[1]),
    vk * (-sn * ep[2] + (e + cn) * eq[2]),
  ];
  return { r: rotY(r, Om), v: rotY(v, Om) };
}

useLevel("standard");

/**
 * The star that shines on a body: the nearest one up from it, or itself. One at a time: what others there are is as far
 * off as any star in the sky.
 */
export function starOf(b: Body): Body {
  let c = b;
  while (!c.star && c.parent !== null) c = BODIES[c.parent];
  return c.star ? c : SUN;
}
/** The star a world belongs to in the end, where stars go round one another: that of the whole system. */
export function systemOf(b: Body): Body {
  let c = b;
  while (c.parent !== null) c = BODIES[c.parent];
  return c;
}
/** What stands in Helios's frame without going round it. */
const STANDING: readonly Body[] = WORLDS.filter((b) => b.spot);
const HELIOS_EDGE = EDGE * AU;
/** Between the stars: out of Helios's light, and in no other star's reach. Helios's frame goes on there for want of another. */
export const betweenStars = (body: Body, r: Vec3) =>
  body === SUN && len(r) > HELIOS_EDGE;
/** Why a ship is no more that came to the surface: how it hit, or that there is none. */
export const fateAt = (b: Body, how: string, safe: number, but: string) =>
  b.hole ? "it fell into the black hole" : `${how} (safe: ${safe} m/s${but})`;
/** What to call where a ship is. */
export const whereName = (body: Body, r: Vec3) =>
  betweenStars(body, r) ? "Between stars" : body.name;
/** The way to the sun of a place (from its body's middle, any length), and how strong it shines there: 1 as at Tellus, 0 between the stars. */
export function sunAt(body: Body, r: Vec3, t: number) {
  const star = starOf(body);
  const at =
    body === star ? r : add(sub(bodyPos(body, t), bodyPos(star, t)), r);
  const d = Math.max(1, len(at));
  return {
    star,
    to: scale(at, -1),
    far: d,
    strength: betweenStars(body, r)
      ? 0
      : (star.light?.power ?? 1) * (AU / d) ** 2,
  };
}
/** Whether a path that never comes back round `b` may lead to another star: worth following for much longer. */
export const leadsOn = (b: Body) => b === SUN || !!b.spot;
/** Whether b is one step in from the body `around`: it goes round it, or is another star and that one Helios. */
export const stepsInto = (b: Body, around: number) =>
  b.parent === around || (!!b.spot && around === SUN_ID);

// ---- Sphere-of-influence tree -----------------------------------------------------------
const CHILDREN: Record<number, Body[]> = Object.fromEntries(
  WORLDS.map((b) => [b.id, WORLDS.filter((c) => c.parent === b.id)]),
);
/** The bodies orbiting b (nearest first). */
export const childrenOf = (b: Body): readonly Body[] => CHILDREN[b.id];
for (const list of Object.values(CHILDREN))
  list.sort((x, y) => (x.orbit?.a ?? 0) - (y.orbit?.a ?? 0));

/** Every body in tree order: a body, then its moons (nearest first), each with their own moons. */
export const BODY_ORDER: readonly Body[] = (() => {
  const out: Body[] = [];
  const visit = (b: Body) => {
    out.push(b);
    CHILDREN[b.id].forEach(visit);
  };
  WORLDS.filter((b) => b.parent === null).forEach(visit);
  return out;
})();

/** The planets, nearest the star first, ours before those of other stars: bodies of a star, or a root with no star above it. */
export const PLANETS: readonly Body[] = WORLDS.filter((b) =>
  b.star ? false : b.parent === null || !!BODIES[b.parent].star,
).sort(
  (x, y) =>
    +(x.parent !== SUN_ID) - +(y.parent !== SUN_ID) ||
    (x.orbit?.a ?? 0) - (y.orbit?.a ?? 0),
);

/** The planet a body belongs to (itself, if it is one, or a star). */
export function planetOf(b: Body): Body {
  let c = b;
  while (!c.star && !PLANETS.includes(c) && c.parent !== null)
    c = BODIES[c.parent];
  return c;
}

/**
 * The body whose sphere of influence a vessel at r (relative to b, at time t) has moved into: one of
 * b's children, or b's parent once it is outside b's own (Helios's frame, for another star). Null while it is still inside b's.
 */
/** m from r (in b's frame) to the middle of the nearest body that goes round b; Infinity if none does. */
export function nearestChild(b: Body, t: number, r: Vec3): number {
  const here = CHILDREN[b.id].length ? bodyPos(b, t) : null;
  return Math.min(
    Infinity,
    ...CHILDREN[b.id].map((c) => len(sub(r, sub(bodyPos(c, t), here!)))),
  );
}
export function nextSoi(b: Body, t: number, r: Vec3): Body | null {
  const here = CHILDREN[b.id].length ? bodyPos(b, t) : null;
  for (const c of CHILDREN[b.id])
    if (len(sub(r, sub(bodyPos(c, t), here!))) < c.soi) return c;
  if (b === SUN)
    for (const s of STANDING) if (len(sub(r, s.spot!)) < s.soi) return s;
  if (!(len(r) > b.soi)) return null;
  return b.parent === null ? SUN : BODIES[b.parent];
}

/**
 * Whether an orbit around b (periapsis/apoapsis radii) can leave b's SOI or enter a child's: a cheap
 * test so searches only run for orbits that get near a boundary.
 */
export function mayChangeSoi(
  b: Body,
  periapsis: number,
  apoapsis: number,
): boolean {
  if (apoapsis > b.soi) return true;
  if (b === SUN)
    for (const s of STANDING) {
      const d = len(s.spot!);
      if (apoapsis >= d - s.soi && periapsis <= d + s.soi) return true;
    }
  for (const c of CHILDREN[b.id]) {
    if (!c.orbit) continue;
    const e = c.orbit.e ?? 0;
    if (
      apoapsis >= c.orbit.a * (1 - e) - c.soi &&
      periapsis <= c.orbit.a * (1 + e) + c.soi
    )
      return true;
  }
  return false;
}

/** Of the way out: who dips over the edge of a star's reach by less than this need not change hands, and would take ages to follow. */
const GRAZE = 1e-7;
/**
 * The soonest, s, a path about b can be `gap` m from where it is, rho from the middle. Until then it is no nearer b than
 * rho less that, which bounds how fast it can have become.
 */
function soonest(
  b: Body,
  rho: number,
  gap: number,
  v: number,
  vmax: number,
): number {
  const most =
    gap < 0.9 * rho
      ? Math.sqrt(v * v + 2 * b.mu * (1 / (rho - gap) - 1 / rho))
      : vmax;
  return Math.max(gap, GRAZE * rho) / Math.max(1e-9, Math.min(vmax, most));
}
/**
 * Where a vessel at r (relative to b, at most vmax fast) stands against b's SOI boundaries. A boundary of a
 * child lies somewhere inside that child's orbital band (radius range around b); the parent's lies beyond
 * b.soi. Outside every band the vessel cannot reach a boundary for `safe` seconds (the radial gap over
 * vmax), so searches can skip ahead; inside one (`inBand`) they sample every `step` (a fraction of the SOI
 * crossing time; Infinity when only the escape radius is near: use the caller's default).
 */
export function soiGuard(
  b: Body,
  r: Vec3,
  vNow: number,
  vmax: number,
): { safe: number; inBand: boolean; step: number } {
  const rho = len(r);
  let safe = Infinity;
  let step = Infinity;
  let inBand = false;
  const consider = (lo: number, hi: number, st: number) => {
    if (rho >= lo && rho <= hi) {
      inBand = true;
      step = Math.min(step, st);
    } else
      safe = Math.min(
        safe,
        (rho < lo ? lo - rho : rho - hi) / Math.max(vmax, 1e-9),
      );
  };
  for (const c of CHILDREN[b.id]) {
    if (!c.orbit) continue;
    const e = c.orbit.e ?? 0;
    const a = c.orbit.a;
    const vc = ((2 * Math.PI * a) / c.orbit.period) * (1 + e);
    consider(
      a * (1 - e) - c.soi,
      a * (1 + e) + c.soi,
      (0.35 * c.soi) / (vNow + vc),
    );
  }
  // Another star doesn't move, so the edge of its reach is no nearer than it is, from either side.
  if (b === SUN)
    for (const s of STANDING)
      safe = Math.min(
        safe,
        soonest(b, rho, len(sub(r, s.spot!)) - s.soi, vNow, vmax),
      );
  if (b.spot && rho < b.soi)
    return {
      safe: Math.min(safe, soonest(b, rho, b.soi - rho, vNow, vmax)),
      inBand,
      step,
    };
  if (isFinite(b.soi)) consider(b.soi, Infinity, Infinity);
  return { safe, inBand, step };
}

/** r/v relative to `from` re-expressed relative to `to` (any two bodies), at time t. */
export function reframe(
  from: Body,
  to: Body,
  t: number,
  r: Vec3,
  v: Vec3,
): { r: Vec3; v: Vec3 } {
  return {
    r: add(r, sub(bodyPos(from, t), bodyPos(to, t))),
    v: add(v, sub(bodyVel(from, t), bodyVel(to, t))),
  };
}
/** Rotation angle about its axis (+Y unless it has a tilt: see sim/axis.ts), same sense as three.js rotation.y. */
export const spin = (b: Body, t: number) =>
  b.spinPhase + (2 * Math.PI * t) / b.rotationPeriod;

/** Velocity of the co-rotating surface/atmosphere at body-relative position r. */
export function surfaceVelocity(b: Body, r: Vec3): Vec3 {
  const w = (2 * Math.PI) / b.rotationPeriod;
  if (!b.tilt) return [w * r[2], 0, -w * r[0]];
  const p = poleOf(b);
  return [
    w * (p[1] * r[2] - p[2] * r[1]),
    w * (p[2] * r[0] - p[0] * r[2]),
    w * (p[0] * r[1] - p[1] * r[0]),
  ];
}

/** Isothermal exponential atmosphere, shifted so density reaches exactly 0 at the top. */
export function density(b: Body, alt: number): number {
  const a = b.atmosphere;
  if (!a || alt >= a.top) return 0;
  const tail = Math.exp(-a.top / a.scaleHeight);
  const own =
    (a.seaLevelDensity * (Math.exp(-Math.max(alt, 0) / a.scaleHeight) - tail)) /
    (1 - tail);
  return airValue(b.id, "density", alt, own);
}
/** Speed of sound, m/s. Air gets colder going up, as far as the weather goes, and sound slower in it. */
export const soundSpeed = (b: Body, alt = 0) => {
  const a = b.atmosphere;
  if (!a) return 300;
  const low =
    a.sound ?? Math.sqrt((1.4 * b.mu * a.scaleHeight) / (b.radius * b.radius));
  const own =
    low * Math.sqrt(1 - 0.16 * Math.max(0, Math.min(1.5, alt / a.scaleHeight)));
  return airValue(b.id, "sound", alt, own);
};
/** How rough the air is here, `own` being the game's figure; a mod's table or factor changes it. */
export const turbulenceAt = (b: Body, alt: number, own: number) =>
  airValue(b.id, "turbulence", alt, own);
/** The wind a mod's table gives here (east, north, up, m/s), or null for none. */
export const windAt = (b: Body, alt: number) => windValue(b.id, alt);
export const pressureRatio = (b: Body, alt: number) =>
  b.atmosphere ? density(b, alt) / b.atmosphere.seaLevelDensity : 0;
