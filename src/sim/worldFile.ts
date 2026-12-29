/**
 * worldFile.ts: a world from a mod's file (worlds/<name>.json), read and checked. What can't work is refused, with its
 * moons; what is only unwise is taken, with a note. Every thread reads the same files and comes to the same list.
 */
import { G0, WIDER } from "../config";
import type { Added } from "./added";
import { EDGE, MOST_REACH } from "./galaxy";
import { numberOf } from "./worldNumber";
import { regionMapFrom, regionsFrom } from "./worldRegions";
import {
  HAZARD_KINDS,
  MOST_HARM,
  type Hazard,
  type HazardKind,
} from "./hazardKinds";
import {
  layersTop,
  MOST_LAYERS,
  MOST_OCTAVES,
  octavesOf,
  type Layer,
} from "../terrain/layers";
import { MOST_PICTURES, widest } from "../terrain/pictures";
import type {
  Atmosphere,
  Body,
  Falling,
  Field,
  Grow,
  Ore,
  Ring,
  Sea,
  Seasons,
  SkyLook,
} from "./bodies";

type Recipe = Body["terrain"]["recipe"];
type Look = Body["look"];
/** [e, i, Om, w]: how far from round, how far from the planet's equator (from home's, for planets), and which way. */
export type Shape = [number, number, number, number];

/** What became of one: loaded, or why not; and what its maker should know. */
export interface Verdict {
  id: string;
  name: string;
  mod: string;
  wrong?: string;
  /** Only because what it goes round isn't there. */ lost?: boolean;
  notes: string[];
}
/** What it is measured against. au: m, in the game's system. */
interface Known {
  ours: readonly Body[];
  au: number;
}

/** Formulas a mod can use: ours but Tellus's, which has home in it. */
const FORMULAS: readonly Recipe[] = [
  "selene",
  "rubble",
  "lava",
  "desert",
  "ice",
  "icewater",
  "gaia",
  "cloud",
  "gas",
];
const LOOKS: readonly Look[] = [
  "terra",
  "moon",
  "lava",
  "desert",
  "ice",
  "iceocean",
  "cloud",
  "gas",
  "dark",
];
export const MOST_WORLDS = 64;
/** All height pictures together, on each thread that has them. */
const RAD = Math.PI / 180;

class Wrong extends Error {}
const isObj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);

/** One level of a file: every value is asked for by name, and what is left over at the end was a mistake. */
class Fields {
  private readonly left: Set<string>;
  constructor(
    private readonly at: string,
    private readonly o: Record<string, unknown>,
  ) {
    this.left = new Set(Object.keys(o));
  }
  has(k: string) {
    return this.o[k] !== undefined;
  }
  /** What the file says, as it is, for a reader of its own. */
  raw(k: string): unknown {
    return this.take(k);
  }
  private take(k: string) {
    this.left.delete(k);
    return this.o[k];
  }
  name(k: string) {
    return `"${this.at}${k}"`;
  }
  num(k: string, least: number, most: number, otherwise?: number): number {
    const v = this.take(k);
    if (v === undefined && otherwise !== undefined) return otherwise;
    if (typeof v !== "number" || !(v >= least && v <= most))
      throw new Wrong(
        `${this.name(k)} must be a number from ${least} to ${most}`,
      );
    return v;
  }
  flag(k: string): boolean {
    const v = this.take(k);
    if (v !== undefined && typeof v !== "boolean")
      throw new Wrong(`${this.name(k)} must be true or false`);
    return v === true;
  }
  text(k: string, most: number): string {
    const v = this.take(k);
    if (typeof v !== "string" || !v.trim())
      throw new Wrong(`${this.name(k)} is missing`);
    // It is shown all over the game: nothing in it that a page would read as more than a name.
    const t = v.replace(/[<>&"'`\\]/g, "").trim();
    if (!t) throw new Wrong(`${this.name(k)} has no letters`);
    return t.slice(0, most);
  }
  one<T extends string>(k: string, of: readonly T[], otherwise?: T): T {
    const v = this.take(k);
    if (v === undefined && otherwise !== undefined) return otherwise;
    if (!of.includes(v as T))
      throw new Wrong(`${this.name(k)} must be one of ${of.join(", ")}`);
    return v as T;
  }
  color(k: string): number | undefined {
    const v = this.take(k);
    if (v === undefined) return undefined;
    if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v))
      throw new Wrong(`${this.name(k)} must be a color like "#8fbf7a"`);
    return parseInt(v.slice(1), 16);
  }
  /** A picture beside the world's file. */
  picture(k: string, kinds: string): string | undefined {
    const v = this.take(k);
    if (v === undefined) return undefined;
    if (
      typeof v !== "string" ||
      !new RegExp(`^[\\w.-]{1,80}\\.(?:${kinds})$`).test(v)
    )
      throw new Wrong(
        `${this.name(k)} must be the name of a ${kinds.replaceAll("|", " or ")} file`,
      );
    return v;
  }
  /** Red, green and blue, as numbers. */
  three(k: string, most: number): [number, number, number] {
    const v = this.take(k);
    if (
      !Array.isArray(v) ||
      v.length !== 3 ||
      !v.every((x) => typeof x === "number" && x >= 0 && x <= most)
    )
      throw new Wrong(
        `${this.name(k)} must be three numbers from 0 to ${most}`,
      );
    return v as [number, number, number];
  }
  inside(k: string): Fields | null {
    const v = this.take(k);
    if (v === undefined) return null;
    if (!isObj(v)) throw new Wrong(`${this.name(k)} must be { … }`);
    return new Fields(`${this.at}${k}.`, v);
  }
  /** true or false, or a block. */
  either(k: string): boolean | Fields {
    const v = this.take(k);
    if (v === undefined || typeof v === "boolean") return v === true;
    if (!isObj(v))
      throw new Wrong(`${this.name(k)} must be true, false or { … }`);
    return new Fields(`${this.at}${k}.`, v);
  }
  /** A list of numbers, each from -most to most. */
  list(k: string, most: number): number[] {
    const v = this.take(k);
    if (
      !Array.isArray(v) ||
      v.length > 4 ||
      !v.every((x) => typeof x === "number" && Math.abs(x) <= most)
    )
      throw new Wrong(
        `${this.name(k)} must be a few numbers from -${most} to ${most}`,
      );
    return v as number[];
  }
  /** A list of { … }. */
  many(k: string, most: number): Fields[] {
    const v = this.take(k);
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > most || !v.every(isObj))
      throw new Wrong(
        `${this.name(k)} must be a list of at most ${most} of { … }`,
      );
    return v.map((o, i) => new Fields(`${this.at}${k}[${i}].`, o));
  }
  end() {
    if (this.left.size)
      throw new Wrong(
        `it says ${[...this.left].map((k) => this.name(k)).join(", ")}, which the game doesn't know`,
      );
  }
}

/** The numbers of a sky and its clouds (SkyLook in bodies.ts), each with the most it can be, either way. */
const CLOUDS = {
  base: 1e5,
  top: 2e5,
  density: 10,
  stretch: 20,
  web: 1,
  wisp: 2,
  wind: 500,
  churn: 20,
  lightning: 1,
};
const SHEET = {
  height: 2e5,
  opacity: 1,
  cover: 1,
  size: 1e6,
  stretch: 20,
  wind: 500,
  ripples: 1,
  rippleSize: 1e5,
  pearl: 1,
  wisps: 1,
};
const SKY = {
  mie: 1e-3,
  hm: 1e5,
  haze: 10,
  cloudSize: 100,
  cover: 1,
  coverScale: 20,
};
const PATTERNS = [
  "belts",
  "stripes",
  "chevrons",
  "storms",
  "froth",
  "fronts",
] as const;
/** Numbers and colors, whichever of them there are. */
function some(
  f: Fields,
  numbers: Record<string, number>,
  colors: Record<string, number>,
) {
  const out: Record<string, unknown> = {};
  for (const [k, most] of Object.entries(numbers))
    if (f.has(k)) out[k] = f.num(k, -most, most);
  for (const [k, most] of Object.entries(colors))
    if (f.has(k)) out[k] = f.three(k, most);
  return out;
}
function skyOf(f: Fields): SkyLook {
  const sky = {
    // A blue sky, as home's, where nothing is said.
    rayleigh: [5.8e-6, 13.5e-6, 33.1e-6],
    mie: 4e-6,
    ...some(f, SKY, { rayleigh: 1e-3, ambient: 4 }),
  } as SkyLook;
  const c = f.inside("clouds");
  if (c) {
    const pattern = c.one("pattern", PATTERNS, "belts");
    sky.clouds = {
      pattern,
      ...some(c, CLOUDS, { color: 4, under: 4, glow: 4 }),
    };
    c.end();
  }
  const s = f.inside("sheet");
  if (s) {
    const height = s.num("height", 0, SHEET.height);
    const opacity = s.num("opacity", 0, 1);
    sky.sheet = {
      ...some(s, SHEET, { color: 4, glow: 4 }),
      height,
      opacity,
    };
    s.end();
  }
  f.end();
  return sky;
}
/** A sea or air that does harm: true, or its kind and how bad. */
function hazardOf(f: Fields, kind: HazardKind): Hazard | undefined {
  const h = f.either("hazard");
  if (!h) return undefined;
  if (h === true) return { kind, harm: 1 };
  const x: Hazard = {
    kind: h.one("kind", HAZARD_KINDS, kind),
    harm: h.num("harm", 0.05, MOST_HARM, 1),
  };
  h.end();
  return x;
}
/** Its sea: true for ours, or what is different about it. */
function seaOf(f: Fields): Sea {
  const sea: Sea = {
    ...(f.has("color") && { color: f.color("color") }),
    density: f.num("density", 0.2, 5, 1),
    shine: f.num("shine", 0, 3, 1),
    ...(f.has("fog") && { fog: f.color("fog") }),
    haze: f.num("haze", 0, 1, 0.5),
    ...(f.has("hazard") && { hazard: hazardOf(f, "corrosive") }),
  };
  f.end();
  return sea;
}
function airOf(f: Fields): Atmosphere {
  const sky = f.inside("sky");
  const air: Atmosphere = {
    seaLevelDensity: f.num("density", 1e-4, 500),
    scaleHeight: f.num("thins", 0.5, 200) * 1000,
    top: f.num("top", 1, 2000) * 1000,
    ...(f.flag("oxygen") && { oxygen: true }),
    ...(f.has("warm") && { warms: f.num("warm", 0, 1000) }),
    ...(f.has("sound") && { sound: f.num("sound", 50, 3000) }),
    ...(f.has("rough") && { rough: f.num("rough", 0, 5) }),
    ...(f.has("hazard") && { hazard: hazardOf(f, "toxic") }),
    ...(sky && { sky: skyOf(sky) }),
  };
  f.end();
  return air;
}
function fallOf(f: Fields): Falling {
  const x: Falling = {
    color: f.color("color") ?? 0xeef3f8,
    deepest: f.num("deepest", 0, 1, 0.9),
    speed: f.num("speed", 0.1, 20, 1.7),
    ...(f.flag("caps") && { caps: true }),
  };
  f.end();
  return x;
}
function seasonsOf(f: Fields): Seasons {
  const falls = f.inside("falls");
  const dry = f.inside("dry");
  const s: Seasons = {
    strength: f.num("strength", 0, 3, 1),
    ...(falls && { falls: fallOf(falls) }),
    ...(dry && { dry: fallOf(dry) }),
  };
  f.end();
  return s;
}

/** Its magnetic field as the file says it (false: none). soi and radius in m: a belt stays within its reach. */
function fieldOf(f: Fields, radius: number, soi: number): Field | undefined {
  const x = f.either("field");
  if (typeof x === "boolean") {
    if (x) throw new Wrong(`${f.name("field")} must be false or { … }`);
    return undefined;
  }
  const field: Field = {
    tilt: x.num("tilt", 0, 180, 0) * RAD,
    lon: x.num("turn", 0, 360, 0) * RAD,
    off: x.num("off", 0, 0.9, 0),
    reach: x.num("reach", 1, 200, 10),
    belts: x.many("belts", 3).map((b, i) => {
      const belt = {
        name: b.has("name") ? b.text("name", 24) : i ? `belt ${i + 1}` : "belt",
        at: b.num("at", 1.05, soi / radius),
        spread: b.num("spread", 0.05, 2, 0.2),
        peak: b.num("peak", 0, 10_000),
      };
      b.end();
      return belt;
    }),
  };
  x.end();
  return field;
}
/**
 * Where a file says nothing: a gas giant holds fierce belts; a solid world that is heavy enough and turns fast enough holds
 * ones like home's, the weaker the lighter it is; no other has a field.
 */
function usualField(
  recipe: Recipe,
  g: number,
  day: number,
  radius: number,
  soi: number,
): Field | undefined {
  const gas = recipe === "gas";
  if (!gas && (g < 4 || day > 12 * 3600)) return undefined;
  const k = g / G0;
  const belts = (
    gas
      ? [["inner belt", 2.5, 0.45, 2500]]
      : [
          ["inner belt", 2, 0.19, Math.round(60 * k)],
          ["outer belt", 4.4, 0.2, Math.round(25 * k)],
        ]
  )
    .map(([name, at, spread, peak]) => ({
      name: name as string,
      at: at as number,
      spread: spread as number,
      peak: peak as number,
    }))
    .filter((b) => b.at * radius < soi);
  if (!belts.length) return undefined;
  return { tilt: 0.17, lon: 1.2, off: 0, reach: gas ? 60 : 10, belts };
}
/** What the ground of such a world usually holds, by what it is like: ices make more fuel, bare rock is nearly all oxygen. */
const USUAL: Partial<Record<Recipe, Ore>> = {
  selene: { rich: 0.4, fuel: 0.2 },
  rubble: { rich: 0.55, fuel: 0.25 },
  lava: { rich: 0.6, fuel: 0.12 },
  desert: { rich: 0.5, fuel: 0.28 },
  ice: { rich: 0.7, fuel: 0.4 },
  icewater: { rich: 0.75, fuel: 0.45 },
  gaia: { rich: 0.35, fuel: 0.3 },
  cloud: { rich: 0.4, fuel: 0.3 },
};
function oreOf(f: Fields, recipe: Recipe): Ore | undefined {
  if (!f.has("ore")) return USUAL[recipe];
  const x = f.either("ore");
  if (x === false) return { rich: 0, fuel: 0 };
  if (x === true) throw new Wrong(`${f.name("ore")} must be false or { … }`);
  const ore = { rich: x.num("rich", 0, 1), fuel: x.num("fuel", 0, 1) };
  x.end();
  return ore;
}

const BLOCKS = ["noise", "ridges", "craters"] as const;
/** One building block of the ground (terrain/layers.ts): what it is, how big its features are, how high, how fine. */
function layerOf(f: Fields, km: number): Layer {
  const kind = f.one("kind", BLOCKS);
  const crater = kind === "craters";
  // How many features the first octave has across the world: one of 1.5 to 4,000.
  // (As fine as a file could say before worlds were made WIDER than written.)
  const size = crater ? 1 : f.num("size", km / 4000 / WIDER, km / 1.5);
  const l: Layer = {
    kind,
    freq: km / size,
    density: crater ? f.num("density", 0, 2, 0.6) : 0,
    height: crater
      ? f.num("strength", 0, 3, 1)
      : f.num("height", -50_000, 50_000),
    detail: crater ? 1 : f.num("detail", 1, 8, 4),
    seed: f.num("seed", 0, 9999, 0),
    abs: !crater && f.flag("abs"),
  };
  f.end();
  return l;
}

/** What can lie or grow: the kinds of terrain/scatter.ts. */
const GROWS = [
  "pebble",
  "rock",
  "boulder",
  "grass",
  "shrub",
  "tree",
  "pine",
  "mushroom",
  "spire",
  "plume",
  "icespike",
  "icetower",
  "crystal",
  "crystaltree",
  "geyser",
  "cactus",
] as const;
export const MOST_GROWS = 16;
/** How much of the ground one kind may cover (density times size squared), and all kinds together. */
export const MOST_COVER = 0.5;
export const MOST_COVER_ALL = 2;
/** Four numbers that go up: a place where something grows, with soft edges. */
function rampOf(f: Fields, k: string, most: number) {
  if (!f.has(k)) return undefined;
  const v = f.list(k, most);
  if (v.length !== 4 || v.some((x, i) => i && x < v[i - 1]))
    throw new Wrong(`${f.name(k)} must be four numbers that go up`);
  return v as [number, number, number, number];
}
function growOf(f: Fields): Grow {
  const g: Grow = {
    kind: f.one("kind", GROWS),
    density: f.num("density", 1e-6, 0.5),
    size: [0, 0],
    ...(f.has("color") && { color: f.color("color") }),
  };
  const size = f.list("size", 100);
  if (size.length !== 2 || !(size[0] > 0) || size[1] < size[0])
    throw new Wrong(`${f.name("size")} must be two numbers, the smaller first`);
  g.size = [size[0], size[1]];
  if (g.density * size[1] ** 2 > MOST_COVER * 1.01)
    throw new Wrong(
      `${f.name("density")} times the bigger size squared must be at most ${MOST_COVER}: it would cover the ground`,
    );
  const height = rampOf(f, "height", 100_000);
  const lat = rampOf(f, "lat", 90);
  const lon = rampOf(f, "lon", 360);
  f.end();
  return {
    ...g,
    ...(height && { height }),
    ...(lat && { lat }),
    ...(lon && { lon }),
  };
}

const airTop = (b: Body) =>
  b.radius + (b.atmosphere?.top ?? b.terrain.maxHeight);
const kilometers = (m: number) =>
  `${Math.round(m / 1000).toLocaleString("en-US")} km`;

/**
 * A world's file is written at a tenth of real size, like the worlds of ours that are typed in bodies.ts: its world is WIDER
 * times as wide, with the same pull, air and day; its hills and craters are still the metres across that the file says. What
 * goes round a planet or moon keeps its month, so its orbit is wider too. Stars and
 * the orbits round them are as written.
 */
/** wide: how many points the height picture has from west to east, if that is known. */
function groundOf(
  raw: Fields,
  known: Known,
  locked: boolean,
  radius: number,
  wide = widest(radius),
) {
  const g = raw.inside("ground");
  if (!g) throw new Wrong('"ground" is missing');
  const recipe = g.one("like", FORMULAS);
  const seed = g.num("seed", 0, 9999, 0);
  const height = g.num("height", 0, 3, 1);
  const file = g.picture("picture", "png");
  const shown = file !== undefined && {
    low: g.num("low", -100_000, 100_000),
    high: g.num("high", -100_000, 100_000),
    detail: g.num("detail", 0, 3, 1),
    wide,
  };
  const layers = g
    .many("layers", MOST_LAYERS)
    .map((f) => layerOf(f, radius / 1000));
  const grows = g.has("grows")
    ? g.many("grows", MOST_GROWS).map(growOf)
    : undefined;
  if (
    grows &&
    grows.reduce((n, x) => n + x.density * x.size[1] ** 2, 0) >
      MOST_COVER_ALL * 1.01
  )
    throw new Wrong(`"ground.grows" cover too much together`);
  const crowd = g.num("crowd", 0, 1, 1);
  g.end();
  if (layers.reduce((n, l) => n + octavesOf(l), 0) > MOST_OCTAVES)
    throw new Wrong(
      `"ground.layers" are too fine together: at most ${MOST_OCTAVES} octaves in all`,
    );
  if (layers.length && recipe === "gas")
    throw new Wrong("a gas giant has no ground to build from layers");
  const top = layers.length ? layersTop(layers, radius) : 0;
  const more = {
    ...(layers.length && { layers }),
    ...(grows && { grows }),
    ...(crowd !== 1 && { crowd }),
  };
  if (shown && recipe === "gas")
    throw new Wrong("a gas giant has no ground to take from a picture");
  if (shown && !(shown.high > shown.low))
    throw new Wrong('"ground.high" must be more than "ground.low"');
  if (recipe === "icewater" && !locked)
    throw new Wrong(
      'the ground "icewater" melts on the side toward its planet, so it needs "locked": true',
    );
  if (shown) {
    // The picture's highest, and the most our detail adds between its points (height.ts).
    const between = (2 * Math.PI * radius) / wide;
    const highest =
      (Math.max(0, shown.high) + between * shown.detail * 0.5) * height + top;
    return {
      recipe,
      seed,
      height,
      maxHeight: Math.ceil(highest),
      picture: shown,
      ...more,
    };
  }
  const ours = known.ours.filter((b) => b.terrain.recipe === recipe);
  // On a bigger world the rims of the biggest craters are higher (height.ts).
  const rims =
    recipe === "gas"
      ? 0
      : 0.0017 * Math.max(0, radius - Math.min(...ours.map((b) => b.radius)));
  const highest = Math.max(...ours.map((b) => b.terrain.maxHeight)) + rims;
  return {
    recipe,
    seed,
    height,
    maxHeight: Math.ceil(highest * height + top),
    ...more,
  };
}
/** Its rings, if it has any: flat, from `inner` to `outer` km out from its center, each leaning `tilt` degrees from its equator. */
function ringsOf(raw: Fields, radius: number, soi: number, mod: string) {
  const out: Ring[] = [];
  for (const r of raw.many("rings", 4)) {
    const inner = r.num("inner", 0, 1e9) * 1000 * WIDER;
    const outer = r.num("outer", 0, 1e9) * 1000 * WIDER;
    if (!(inner > radius * 1.02 && outer > inner && outer < soi * 0.5))
      throw new Wrong(
        `a ring must start above its world (${kilometers(radius * 1.02)} out) and end well inside its reach`,
      );
    const picture = r.picture("picture", "png|webp");
    out.push({
      inner,
      outer,
      tilt: r.num("tilt", 0, 180, 0) * RAD,
      color: r.color("color") ?? 0xd9d2c3,
      opacity: r.num("opacity", 0.05, 1, 0.7),
      bands: r.num("bands", 0, 1000, 0),
      ...(picture && { picture: `${mod}/${picture}` }),
    });
    r.end();
  }
  return out;
}
/** The normal maps tiled over its ground (look.tiles), by band. */
function tilesOf(
  t: Fields | null,
  mod: string,
): NonNullable<Body["paint"]>["tiles"] {
  if (!t) return undefined;
  const out: NonNullable<NonNullable<Body["paint"]>["tiles"]> = {
    bands: [0, 0.3, 0.6, 1],
  };
  for (const b of ["low", "mid", "high", "steep"] as const) {
    const o = t.inside(b);
    if (!o) continue;
    const picture = o.picture("picture", "png|webp");
    if (picture)
      out[b] = {
        picture: `${mod}/${picture}`,
        near: o.num("near", 1, 1e6),
        far: o.num("far", 1, 1e6),
      };
    o.end();
  }
  if (t.has("bands")) {
    out.bands = t.list("bands", 1);
    if (out.bands.length !== 4)
      throw new Wrong("tiles.bands must be four numbers from -1 to 1");
  }
  t.end();
  return out;
}
function lookOf(raw: Fields, recipe: Recipe, mod: string) {
  const l = raw.inside("look");
  if (!l) throw new Wrong('"look" is missing');
  const look = l.one("like", LOOKS);
  if ((look === "gas") !== (recipe === "gas"))
    throw new Wrong(
      'a gas giant has both its ground and its look like "gas", and no other world has either',
    );
  const paint: NonNullable<Body["paint"]> = {};
  for (const k of ["light", "dark", "rock", "glow"] as const) {
    const c = l.color(k);
    if (c !== undefined) paint[k] = c;
  }
  const picture = l.picture("picture", "png|jpg|jpeg|webp");
  if (picture && look === "terra")
    throw new Wrong(
      'the look "terra" makes its own colors: take another with a picture, such as "desert"',
    );
  if (picture) paint.picture = `${mod}/${picture}`;
  const normals = l.picture("normals", "png|jpg|jpeg|webp");
  if (normals && picture) paint.normals = `${mod}/${normals}`;
  const tiles = tilesOf(l.inside("tiles"), mod);
  if (tiles) paint.tiles = tiles;
  l.end();
  return { look, paint };
}
/** How much of its parent's reach a path that asks to fit (`fit`) may fill, with its own reach. */
const FITS = 0.85;
/** far: it may be as far out as another star's system goes; shines: it is a star itself. Round its parent: how big, how long, and whether it has the room. shrunk: how much of its size a path that asked to fit was left with. */
function pathOf(
  raw: Fields,
  parent: Body,
  mu: number,
  au: number,
  { far, shines }: { far: boolean; shines: boolean },
) {
  const o = raw.inside("orbit");
  if (!o) throw new Wrong('"orbit" is missing');
  // The same month round a planet WIDER² as heavy.
  const spread = Math.cbrt(WIDER * WIDER);
  let a = parent.star
    ? o.num("size", far ? 1e-4 : 0.01, far ? 2000 : 200) * au
    : o.num("size", 1, 1e9) * 1000 * spread;
  const e = o.num("stretch", 0, 0.89, 0);
  const shape: Shape = [
    e,
    o.num("lean", 0, 180, 0) * RAD,
    o.num("node", -360, 360, 0) * RAD,
    o.num("low", -360, 360, 0) * RAD,
  ];
  const phase0 = o.num("start", -360, 360, 0) * RAD;
  const fit = o.flag("fit");
  const line = o.color("color");
  // A reach the file says grows as the one we would work out does. A star's is its own.
  const grown = shines ? 1 : parent.star ? WIDER ** 0.8 : spread;
  const reach = o.has("reach")
    ? o.num("reach", 1, 1e11) * 1000 * grown
    : undefined;
  o.end();
  // (Two stars as heavy as each other: neither holds more than its side.)
  const k = Math.min(
    (mu / parent.mu) ** 0.4,
    shines ? 0.45 * (1 - e) : Infinity,
  );
  // Its reach goes with its size, so one proportion makes the whole path and reach fit.
  const room =
    (FITS * parent.soi) / (reach ? a * (1 + e) + reach : a * (1 + e + k));
  const shrunk = fit && room < 1 ? room : undefined;
  if (shrunk) a *= shrunk;
  const soi = reach ? reach * (shrunk ?? 1) : a * k;
  if (a * (1 + e) + soi > parent.soi)
    throw new Wrong(
      `its orbit leads out of the reach of ${parent.name}, which ends ${kilometers(parent.soi)} out`,
    );
  return {
    soi,
    line,
    shape,
    shrunk,
    orbit: { a, period: 2 * Math.PI * Math.sqrt(a ** 3 / parent.mu), phase0 },
  };
}

/** Red, green and blue as shares of light, from 0xrrggbb as a screen has it. */
const shares = (c: number) =>
  [c >> 16, (c >> 8) & 255, c & 255].map((x) =>
    x <= 10 ? x / 3294.6 : ((x / 255 + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
/** A star: round another (parent), or by itself at a fixed spot. */
function starFrom(
  f: Fields,
  x: Added,
  name: string,
  parent: Body | null,
  { au, ours }: Known,
): Body {
  const radius = f.num("radius", 5, 1e7) * 1000;
  const mu = f.num("gravity", 0.01, 1e13) * radius * radius;
  const day = f.num("day", 1e-4, 1e6, 600) * 3600;
  const hole = f.flag("hole");
  const l = f.inside("light");
  const color = l?.color("color") ?? 0xffffff;
  const light: NonNullable<Body["light"]> = {
    color: shares(color),
    power: l?.num("power", 0, 1000, 1) ?? 1,
    corona: l?.num("corona", 1.1, 20, 2.6) ?? 2.6,
    coronaColor: shares(
      l?.color("glow") ?? (l?.has("color") ? color : 0xffc773),
    ),
  };
  l?.end();
  let where: Pick<Body, "soi" | "orbit" | "shape" | "line" | "spot">;
  if (parent) {
    if (!parent.star) throw new Wrong("a star can only go round another star");
    if (ours.includes(parent))
      throw new Wrong(
        `a star can't go round ${parent.name}: leave out "around", and it gets a place of its own`,
      );
    const { shrunk: _, ...path } = pathOf(f, parent, mu, au, {
      far: true,
      shines: true,
    });
    where = path;
    const low = path.orbit.a * (1 - path.shape[0]);
    if (low - path.soi < parent.radius)
      throw new Wrong(`it comes down too near ${parent.name}`);
  } else {
    if (!f.has("at"))
      throw new Wrong(
        "there is no place left for it among the stars from mods: remove one",
      );
    const at = f.list("at", 20_000);
    if (at.length !== 3)
      throw new Wrong('"at" must be three numbers: where it stands, in AU');
    const reach = f.num("reach", 0.01, MOST_REACH);
    if (Math.hypot(...at) < reach + EDGE)
      throw new Wrong("it stands too near Helios for its reach");
    where = {
      soi: reach * au,
      spot: [at[0] * au, at[1] * au, at[2] * au],
    };
  }
  f.end();
  if (name in {}) throw new Wrong(`it can't be called "${name}"`);
  if (where.soi < radius * 1.5)
    throw new Wrong("its reach ends too near its surface");
  return {
    id: numberOf(x.id),
    name,
    radius,
    mu,
    rotationPeriod: day,
    spinPhase: 0,
    parent: parent?.id ?? null,
    star: true,
    ...(hole && { hole }),
    terrain: { recipe: "star", maxHeight: 0 },
    ocean: false,
    light,
    // As far up as at Helios, for its size.
    railsFloor: Math.min(radius * 0.9, 0.2 * where.soi),
    surfaceRefAlt: Math.min(radius * 1.8, 0.4 * where.soi),
    look: "star",
    ...where,
  };
}

function read(
  x: Added,
  parent: Body | null,
  known: Known,
): { b: Body; shrunk?: number; tiltLost?: boolean } {
  const f = new Fields("", x.file as Record<string, unknown>);
  const name = f.text("name", 24);
  if (parent) f.text("around", 100);
  if (f.flag("star")) return { b: starFrom(f, x, name, parent, known) };
  if (!parent) throw new Wrong('"around" must say what it goes round');
  const gas = (x.file as { ground?: { like?: unknown } }).ground?.like;
  const radius =
    f.num("radius", 5, gas === "gas" ? 20_000 : 2000) * 1000 * WIDER;
  const mu = f.num("gravity", 0.01, 100) * radius * radius;
  const locked = f.flag("locked");
  const { orbit, shape, soi, shrunk, line } = pathOf(f, parent, mu, known.au, {
    far: !known.ours.includes(parent),
    shines: false,
  });
  const day = locked ? orbit.period : f.num("day", 0.1, 100_000) * 3600;
  // Its axis: leaned from the reference pole (+Y, the one of every world, moons too), toward a direction.
  const tilt = f.num("tilt", 0, 180, 0) * RAD;
  const tiltTurn = f.num("tiltTurn", 0, 360, 0) * RAD;
  const facing = f.has("facing") ? f.num("facing", 0, 360) * RAD : 0.7;
  const terrain = groundOf(f, known, locked, radius, x.wide);
  const { recipe, maxHeight } = terrain;
  const { look, paint } = lookOf(f, recipe, x.id.split(".")[0]);
  const air = f.inside("air");
  const sea = f.either("sea");
  const seasons = f.inside("seasons");
  const regions = regionsFrom(f, (m) => new Wrong(m));
  const regionMap = regionMapFrom(f.raw("regionMap"), (m) => new Wrong(m));
  const rings = ringsOf(f, radius, soi, x.id.split(".")[0]);
  const atmosphere = air ? airOf(air) : undefined;
  const top = atmosphere?.top ?? 0;
  const field = f.has("field")
    ? fieldOf(f, radius, soi)
    : usualField(recipe, mu / radius ** 2, day, radius, soi);
  const ore = oreOf(f, recipe);
  const b: Body = {
    id: numberOf(x.id),
    name,
    radius,
    mu,
    rotationPeriod: day,
    spinPhase: facing,
    ...(field && { field }),
    ...(ore && { ore }),
    // (A world that keeps one face to its planet turns once a trip round it, about the axis its orbit is measured from: the one thing both can hold.)
    ...(tilt && !locked && { tilt, tiltTurn }),
    soi,
    parent: parent.id,
    terrain,
    ocean: !!sea,
    ...(line !== undefined && { line }),
    ...(sea && sea !== true && { sea: seaOf(sea) }),
    atmosphere,
    ...(seasons && { seasons: seasonsOf(seasons) }),
    ...(regions && { regions }),
    ...(regionMap && { regionMap }),
    ...(rings.length && { rings }),
    railsFloor: Math.max(top, maxHeight + 2000),
    surfaceRefAlt: Math.max(top, maxHeight + 3000),
    orbit,
    look,
    paint,
    shape,
  };
  f.end();
  if (look === "terra" && !b.ocean)
    throw new Wrong('the look "terra" shows water, so it needs "sea": true');
  if (name in {}) throw new Wrong(`it can't be called "${name}"`); // tables by name would find something there
  if (recipe === "gas" && (b.ocean || !atmosphere))
    throw new Wrong("a gas giant needs air, and can't have a sea");
  const low = orbit.a * (1 - shape[0]);
  if (low - soi < airTop(parent) || low - airTop(b) < airTop(parent))
    throw new Wrong(`it comes down too near ${parent.name}`);
  if (soi < airTop(b))
    throw new Wrong(
      "its pull is too weak, or its planet too near: nothing could go round it",
    );
  return { b, shrunk, tiltLost: !!tilt && locked };
}

/** What its maker should know, though it works. others: round the same parent. */
function notesOn(b: Body, others: readonly Body[]): string[] {
  const out: string[] = [];
  if (!b.orbit) return out;
  const band = (x: Body, more: number) => {
    const e = x.shape?.[0] ?? 0;
    return [x.orbit!.a * (1 - e) - more, x.orbit!.a * (1 + e) + more];
  };
  for (const o of others) {
    const [lo, hi] = band(b, b.soi);
    const [from, to] = band(o, o.soi);
    if (lo < to && from < hi)
      out.push(
        `Its orbit comes within the reach of ${o.name}: ships may be handed from one to the other suddenly`,
      );
  }
  if (b.terrain.maxHeight > b.radius / 10)
    out.push("Its mountains are very high for its size");
  return out;
}

/** The worlds in these files, after ours, and what became of each. */
export function readWorlds(files: readonly Added[], known: Known) {
  const bodies: Body[] = [];
  const verdicts = new Map<string, Verdict>();
  const byId = new Map<string, Body>();
  const all = () => [...known.ours, ...bodies];
  const say = (x: Added, wrong?: string) => {
    const n = isObj(x.file) ? x.file.name : undefined;
    const v: Verdict = {
      id: x.id,
      mod: x.mod,
      name: typeof n === "string" ? n.slice(0, 24) : x.id,
      notes: [],
      ...(wrong && { wrong }),
    };
    verdicts.set(x.id, v);
    return v;
  };
  /** Its parent: one of ours by name, or one of a mod's. undefined: not (yet) there. */
  const parentOf = (x: Added): Body | undefined => {
    const around = isObj(x.file) ? x.file.around : undefined;
    if (typeof around !== "string") return undefined;
    const of = around.includes(".")
      ? around
      : `${x.id.split(".")[0]}.${around}`;
    return (
      known.ours.find((b) => b.name.toLowerCase() === around.toLowerCase()) ??
      byId.get(of)
    );
  };
  /** Two stars that go round nothing keep out of each other's reach. */
  const apart = (b: Body) => {
    for (const o of bodies) {
      if (!o.spot) continue;
      const [x, y, z] = o.spot;
      const d = Math.hypot(b.spot![0] - x, b.spot![1] - y, b.spot![2] - z);
      if (d < b.soi + o.soi)
        throw new Wrong(`it stands too near another star, ${o.name}`);
    }
  };
  /** A star that goes round nothing. */
  const alone = (x: Added) =>
    isObj(x.file) && x.file.star === true && x.file.around === undefined;
  const add = (x: Added, parent: Body | null) => {
    const { b, shrunk, tiltLost } = read(x, parent, known);
    if (x.wrong) throw new Wrong(x.wrong);
    const room = [b, ...bodies].reduce(
      (n, o) => n + (o.terrain.picture?.wide ?? 0) ** 2,
      0,
    ); // (bytes: two for each point, half as high as wide)
    if (room > MOST_PICTURES)
      throw new Wrong("there are too many height pictures already");
    if (all().some((o) => o.id === b.id))
      throw new Wrong("it can't be told from another world: rename its file");
    if (bodies.length >= MOST_WORLDS)
      throw new Wrong(`there are ${MOST_WORLDS} worlds from mods already`);
    if (b.spot) apart(b);
    if (parent && !parent.star && parent.mu < b.mu)
      throw new Wrong(`it is heavier than ${parent.name}`);
    // Commands, seasons and mods go by name.
    if (all().some((o) => o.name.toLowerCase() === b.name.toLowerCase()))
      b.name = `${b.name} (${x.id})`;
    const v = say(x);
    v.name = b.name;
    v.notes = [
      ...(tiltLost
        ? [
            'Its "tilt" was left out: a world that is "locked" keeps one face to its planet, which a leaning axis could not do',
          ]
        : []),
      ...(shrunk
        ? [
            `Its orbit was made smaller, to ${Math.round(shrunk * 100)}%, to fit in the reach of ${parent!.name}`,
          ]
        : []),
      ...notesOn(
        b,
        all().filter((o) => o.orbit && o.parent === b.parent),
      ),
    ];
    bodies.push(b);
    byId.set(x.id, b);
  };
  // A moon may stand in the list before its planet: round and round until nothing more finds its parent.
  let wait = [...files];
  for (let more = true; more && wait.length;) {
    more = false;
    const later: Added[] = [];
    for (const x of wait) {
      const parent = parentOf(x);
      if (!parent && !alone(x)) {
        later.push(x);
        continue;
      }
      more = true;
      try {
        add(x, parent ?? null);
      } catch (e) {
        if (!(e instanceof Wrong)) throw e;
        say(x, e.message);
      }
    }
    wait = later;
  }
  for (const x of wait) {
    const around = isObj(x.file) ? x.file.around : undefined;
    const named = typeof around === "string";
    const why = named
      ? `there is no "${around.slice(0, 60)}" for it to go round`
      : '"around" must say what it goes round';
    say(x, why).lost = named;
  }
  return { bodies, verdicts: [...verdicts.values()] };
}
