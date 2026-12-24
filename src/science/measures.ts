import {
  AU_M,
  BODIES,
  density,
  soundSpeed,
  sunAt,
  type Body,
} from "../sim/bodies";
import { dot, norm, type Vec3 } from "../sim/vec";
import { seasonHeat, snowLying } from "../sim/season";
import { FIELDS } from "./radiation";
import { inWords } from "../sim/clock";
import { glowAt } from "../sim/nearHole";
import { atWorld } from "../sim/axis";

/**
 * What an instrument finds where it is. Worked out from the worlds as they fly (pull, air, how far from the star), so that what
 * the notebook says can be relied on; only what can't be is a word or two here.
 */
export const KINDS = [
  "temperature",
  "pressure",
  "gravity",
  "quakes",
  "air",
  "field",
  "goo",
  "materials",
] as const;
export type Kind = (typeof KINDS)[number];
export interface Spot {
  body: number;
  /** Planet-fixed, unit. */ place: readonly [number, number, number];
  /** m, above the sea and above the ground. */ altitude: number;
  height: number;
  situation: "landed" | "afloat" | "flying";
  time: number;
}
/** found: something for the notebook; say: what the instrument shows. n: the number, K, Pa or m/s². */
export interface Found {
  n?: number;
  found: boolean;
  say: string;
}

/** K that its air keeps it warmer by; Thalassa and the moons close to Magnus are kneaded warm from inside too. */
const WARM: Record<string, number> = {
  Tellus: 26,
  Nimbus: 430,
  Ochre: 5,
  Magnus: 50,
  Rime: 20,
  Thalassa: 148,
  Nebula: 15,
};
/** In the shade and by itself, of the air or the bare ground there, K. */
export function temperatureAt(s: Spot): number {
  const b = BODIES[s.body];
  const sun = sunAt(b, [0, 0, 0], s.time);
  const even =
    258 *
    Math.sqrt(AU_M / Math.max(1e9, sun.far)) *
    (sun.star.light?.power ?? 1) ** 0.25;
  const up = norm(atWorld(b, s.time, [...s.place] as Vec3));
  const high = dot(up, norm(sun.to)); // of the star: 1 overhead, below 0 at night
  const a = b.atmosphere;
  // Bare ground is baked by day, and by night it keeps very little.
  if (!a) return Math.max(even * 0.37, even * 1.4 * Math.max(0, high) ** 0.25);
  const thin = 1 / (1 + (a.seaLevelDensity * a.scaleHeight) / 800); // thin air evens out little
  const swing = even * (0.03 + 0.25 * thin) * high;
  const poles = -even * 0.22 * (a.seaLevelDensity > 4 ? 0.1 : 1);
  const y = s.place[1];
  let ground =
    even +
    (WARM[b.name] ?? 0) +
    swing +
    poles * (y * y - 0.3) +
    0.06 * even * seasonHeat(s.time, b.name, y);
  // Where there is snow on the ground, it freezes.
  const snow = a.oxygen ? snowLying(s.time, b.name, y) : 0;
  if (snow > 0)
    ground +=
      (Math.min(ground, 274 - 8 * snow + swing / 3) - ground) *
      Math.min(1, 3 * snow);
  // It gets colder going up, to about as high as the weather goes.
  const top = 0.75 * even + Math.min(WARM[b.name] ?? 0, 30);
  return Math.max(
    Math.min(ground, top),
    ground * (1 - (0.16 * Math.max(0, s.altitude)) / a.scaleHeight),
  );
}
/** Pa */
export const pressureAt = (b: Body, altitude: number) =>
  (density(b, Math.max(0, altitude)) * soundSpeed(b) ** 2) / 1.4;
export const pullAt = (b: Body, altitude: number) =>
  b.mu / (b.radius + altitude) ** 2;

const STILL = "Quite still: nothing moves in there any more";
const QUAKES: Record<string, string> = {
  Tellus: "Trembles now and then: its crust is in pieces, and they push",
  Selene: "Trembles faintly each time Tellus pulls at it",
  Nimbus: "A deep rumble: hot rock on the move",
  Ochre: "A small quake now and then. It is still cooling",
  Ignis: "Never still: Magnus kneads it, which is what melts it",
  Glacies: "The ice creaks as Magnus pulls at it",
  Thalassa: "Trembles often: Magnus keeps it warm inside",
};
const AIR: Record<string, string> = {
  Tellus: "Nitrogen, and a fifth oxygen: good to breathe",
  Nimbus: "Carbon dioxide, thick as soup, under clouds of acid",
  Ochre: "Carbon dioxide, and very little of it",
  Magnus: "Hydrogen and helium, the same as the star",
  Rime: "Hydrogen and helium, with methane that makes it blue",
  Thalassa: "Nitrogen and oxygen: good to breathe, and so engines can",
  Nebula: "Nitrogen and methane, and a haze that tars what it touches",
};
const celsius = (k: number) => `${Math.round(k - 273.15)} °C`.replace("-", "−");
const pascals = (p: number) =>
  p >= 1e6
    ? `${(p / 1e6).toFixed(1)} MPa`
    : p >= 1000
      ? `${(p / 1000).toFixed(p < 1e4 ? 1 : 0)} kPa`
      : `${Number(p.toPrecision(2))} Pa`;
const no = (say: string): Found => ({ found: false, say });
const yes = (say: string, n?: number): Found => ({
  found: true,
  say,
  ...(n === undefined ? {} : { n }),
});

/** Where a jar stands open: each is a line of its own in the notebook. */
export const WHERE = {
  ground: "on the ground",
  sea: "at sea",
  air: "in the air",
  space: "in space",
} as const;
export const whereOf = (s: Spot): keyof typeof WHERE =>
  s.situation === "landed"
    ? "ground"
    : s.situation === "afloat"
      ? "sea"
      : density(BODIES[s.body], Math.max(0, s.altitude)) > 0
        ? "air"
        : "space";
/** What became of the goo, and of a tray of materials, left open: by what was the matter there. The notebook keeps only which. */
const LEFT = {
  vacuum: [
    "Puffed up like a balloon: nothing presses on it out here",
    "Two clean bits of metal touched and stuck fast: there is no air to keep them apart",
  ],
  crushed: [
    "Was pressed flat by the air, and made no sound",
    "The hollow things were crushed, the solid ones didn't mind",
  ],
  hot: [
    "Boiled, with every sign of enjoying it",
    "The glue ran and the plastic curled up",
  ],
  thinCold: [
    "Puffed up and froze at the same time",
    "Rubber went as brittle as glass",
  ],
  thin: [
    "Puffed up and went dry on the outside",
    "The paint blistered: there was air under it",
  ],
  sea: [
    "Wanted to go for a swim",
    "The iron started to rust while it was being watched",
  ],
  air: ["Held on tight", "Everything rattled, nothing broke"],
  cold: ["Went as hard as a brick", "Rubber went as brittle as glass"],
  calm: [
    "Sat still and watched back",
    "Nothing happened to them. This is what the others are held up against",
  ],
} as const;
type Left = keyof typeof LEFT;
const leftSays = (kind: "goo" | "materials", how: string) =>
  Object.hasOwn(LEFT, how)
    ? LEFT[how as Left][kind === "goo" ? 0 : 1]
    : undefined;
function left(s: Spot): Left {
  const at = whereOf(s);
  if (at === "space") return "vacuum";
  const p = pressureAt(BODIES[s.body], s.altitude);
  const T = temperatureAt(s);
  if (p > 8e5) return "crushed";
  if (T > 370) return "hot";
  if (p < 2000) return T < 220 ? "thinCold" : "thin";
  if (at !== "ground") return at;
  return T < 220 ? "cold" : "calm";
}

/** What there is to find near a black hole: more than near a star, where nothing gets close enough. */
function measureHole(kind: Kind, s: Spot, b: Body): Found {
  const far = s.altitude + b.radius;
  if (far > HOLE_NEAR * b.radius)
    return no(
      `Too far from ${b.name}: come within ${km(HOLE_NEAR * b.radius)} km`,
    );
  switch (kind) {
    case "gravity": {
      const g = b.mu / far ** 2;
      return yes(`${g.toPrecision(3)} m/s²`, g);
    }
    case "temperature": {
      const T = glowAt(b, far);
      return yes(`${celsius(T)} in the glow of the gas`, T);
    }
    case "field":
      return yes(HOLE_FIELD);
    case "goo":
    case "materials":
      return yes(leftSays(kind, left(s))!);
    default:
      return no("There is no ground there, and no air");
  }
}
/** Radii: from here in the instruments find something. */
const HOLE_NEAR = 40;
const HOLE_FIELD =
  "A magnetic field wound up tight by the gas. It throws the two jets out along the axis";
export function measure(kind: Kind, s: Spot): Found {
  const b = BODIES[s.body];
  if (b?.hole) return measureHole(kind, s, b);
  if (!b || b.star) return no("No world near enough to measure");
  const p = pressureAt(b, s.altitude);
  const near = s.height < b.radius;
  switch (kind) {
    case "temperature": {
      if (p <= 0 && s.situation === "flying")
        return no("Nothing out here to take the temperature of");
      const T = temperatureAt(s);
      return yes(celsius(T), T);
    }
    case "pressure":
      return p > 0.01 ? yes(pascals(p), p) : no("No air");
    case "gravity": {
      const g = pullAt(b, s.altitude);
      return near
        ? yes(`${g.toPrecision(3)} m/s²`, g)
        : no(`Too far from ${b.name}: come within ${km(b.radius)} km`);
    }
    case "quakes":
      return s.situation === "landed"
        ? yes(QUAKES[b.name] ?? STILL)
        : no("It has to stand on the ground");
    case "air":
      return p > 0.1 && AIR[b.name]
        ? yes(AIR[b.name])
        : no("No air to look at");
    case "field": {
      const f = FIELDS[b.name];
      if (!(s.height < 2 * b.radius))
        return no(`Too far from ${b.name}: come within ${km(2 * b.radius)} km`);
      return yes(
        f
          ? `A magnetic field, leaning ${Math.round((f.tilt * 180) / Math.PI)}°${f.off ? " and well off its middle" : ""}. It reaches ${km(f.reach * b.radius)} km, and where there is a field there may be belts of radiation`
          : "No magnetic field of its own",
      );
    }
    default:
      return yes(leftSays(kind, left(s))!);
  }
}
const km = (m: number) =>
  Number((m / 1000).toPrecision(2)).toLocaleString("en-US");

// ---- What the notebook keeps of it, and says -------------------------------------------------------------------------
/** temperature: the coldest and the warmest near the ground, K. pressure: lowest and highest place it was taken, m and Pa. */
export interface Measured {
  temperature?: [number, number];
  pressure?: [number, number, number, number];
  gravity?: true;
  quakes?: true;
  air?: true;
  field?: true;
  goo?: Partial<Record<keyof typeof WHERE, string>>;
  materials?: Partial<Record<keyof typeof WHERE, string>>;
  /** Near a black hole: s a ship's clock fell behind, the most so far. */ behind?: number;
}
const LOW = 2000; // m over the ground: still its weather
/** Writes down what was found. '': nothing new; 'more': a little; 'new': something that wasn't known at all. */
export function jot(m: Measured, kind: Kind, s: Spot): "" | "more" | "new" {
  const f = measure(kind, s);
  if (!f.found) return "";
  if (kind === "temperature") {
    if (s.height > LOW && !BODIES[s.body].hole) return "";
    const n = Math.round(f.n!);
    const was = m.temperature;
    if (was && n >= was[0] && n <= was[1]) return "";
    m.temperature = was ? [Math.min(was[0], n), Math.max(was[1], n)] : [n, n];
    return was ? "more" : "new";
  }
  if (kind === "pressure") {
    const was = m.pressure;
    const h = Math.round(s.altitude);
    const at: [number, number] = [h, Number(f.n!.toPrecision(3))];
    if (!was) m.pressure = [...at, ...at];
    else if (h < was[0] - 200) m.pressure = [...at, was[2], was[3]];
    else if (h > was[2] + 500) m.pressure = [was[0], was[1], ...at];
    else return "";
    return was ? "more" : "new";
  }
  if (kind === "goo" || kind === "materials") {
    const at = whereOf(s);
    const was = (m[kind] ??= {});
    if (was[at]) return "";
    was[at] = left(s);
    return "new";
  }
  if (m[kind]) return "";
  m[kind] = true;
  return "new";
}
/** Where a world is stood on, or would be. */
const low = (b: Body) =>
  b.terrain?.recipe === "gas" ? "at the cloud tops" : "at the ground";
const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
function holeLines(b: Body, m: Measured): string[] {
  return [
    m.gravity &&
      `Pull: nothing that comes within ${km(b.radius)} km gets away again, light neither`,
    m.temperature &&
      `The gas glows: a hull was ${celsius(m.temperature[1])} hot at the most so far. Nearer it gets hotter fast`,
    m.field && `${HOLE_FIELD}: keep out of them`,
    m.behind &&
      `Time runs slower there: a ship's clock fell ${inWords(m.behind)} behind`,
  ].filter((x) => typeof x === "string");
}
/** What the notebook says of a world, from what was measured there. */
export function measuredLines(b: Body, m: Measured | undefined): string[] {
  if (!m) return [];
  const out: string[] = [];
  if (b.hole) out.push(...holeLines(b, m));
  else if (m.gravity) {
    const g = pullAt(b, 0);
    const home = pullAt(BODIES[0], 0);
    out.push(
      `Pull: ${g.toPrecision(3)} m/s² ${low(b)}${b === BODIES[0] ? "" : `, ${Math.round((100 * g) / home)}% of home`}. Getting away from it takes ${(Math.sqrt((2 * b.mu) / b.radius) / 1000).toPrecision(2)} km/s`,
    );
  }
  if (m.temperature && !b.hole) {
    const [a, z] = m.temperature.map(celsius);
    out.push(
      `Temperature near ${low(b).slice(3)}: ${a === z ? a : `${a} to ${z}`} so far`,
    );
  }
  if (m.pressure && b.atmosphere) {
    const [h, p, H, q] = m.pressure;
    out.push(
      `Air pressure: ${pascals(p)} ${h < 300 ? low(b) : `${km(h)} km up`}. ${
        H - h > b.atmosphere.scaleHeight / 2
          ? `It halves every ${((b.atmosphere.scaleHeight * Math.LN2) / 1000).toFixed(1)} km, and is gone ${km(b.atmosphere.top)} km up`
          : `Measure higher up too, to know how far it goes`
      }${H > h && q < p / 100 ? ". Parachutes have nothing to hold up there" : ""}`,
    );
  }
  if (m.air && AIR[b.name]) out.push(`Air: ${lower(AIR[b.name])}`);
  if (m.field && !b.hole)
    out.push(
      FIELDS[b.name]
        ? "It has a magnetic field"
        : "It has no magnetic field of its own",
    );
  if (m.quakes) out.push(`Ground: ${lower(QUAKES[b.name] ?? STILL)}`);
  for (const k of ["goo", "materials"] as const)
    for (const [at, how] of Object.entries(m[k] ?? {})) {
      const say = leftSays(k, String(how));
      if (say && Object.hasOwn(WHERE, at))
        out.push(
          `${k === "goo" ? "Goo" : "Materials"} ${WHERE[at as keyof typeof WHERE]}: ${lower(say)}`,
        );
    }
  return out;
}
