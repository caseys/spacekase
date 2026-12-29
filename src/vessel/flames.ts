import type { Curve } from "./curve";
import { badSound, type EngineSound } from "./sound";

/**
 * Flames that a part file draws itself ("flames" in its engine, or in one of its modes), in place of the ordinary ones:
 * layers of light over each other. Each is a tube open at both ends that begins at the engine and runs along the exhaust, or a
 * round glow that always faces the eye. What it looks like is set by dials, and drives turn those as the engine runs:
 * by the throttle, the air, the speed. render/flames.ts draws them; ksp/flames.ts makes them from Waterfall's.
 */
export const DIALS = {
  /** Tube: radius where it begins; glow: its width, m. */ wide: 1,
  /** m. */ long: 1,
  /** How far down the exhaust from the point it is at it begins, m. */ lift: 0,
  /** Times wide, times long, and lengths of itself further down. */ fat: 1,
  tall: 1,
  slip: 0,
  /** How it widens, in radii: at once, evenly, ever faster, and soon to a limit. */ flare: 0,
  spread: 0,
  burst: 0,
  bell: 0,
  bright: 1,
  /** How soon it fades along its length, and from where. */ fade: 0,
  hold: 0,
  /** Soft ends: shares of its length. */ easeIn: 0,
  easeOut: 0,
  /** Its edge seen from the side softer; its middle emptier. */ rim: 0,
  hollow: 0,
  /** How soon the first color gives way to the second. */ tint: 0,
  /** How strong the pattern is; how often it repeats round and along; how fast it runs, repeats a second. */ rough: 0,
  tileX: 1,
  tileY: 1,
  runX: 0,
  runY: 0,
  /** Lobes round it, and how deep the gaps between them. */ lobes: 0,
  gaps: 1,
  /** Glow: how much only from behind it is seen. */ aim: 0,
  r0: 1,
  g0: 1,
  b0: 1,
  r1: 1,
  g1: 1,
  b1: 1,
};
export type Dial = keyof typeof DIALS;
export const PATTERNS = ["clouds", "mist", "blobs", "specks", "grain", "cells"];
/** air: 1 at the home planet's sea level, 0 in space (the root of its density, so thin air still counts). mach: times the speed of sound. */
export const DRIVERS = ["throttle", "air", "mach"] as const;
export const WAYS = ["set", "times", "plus", "minus"] as const;
export interface Drive {
  dial: Dial;
  by: (typeof DRIVERS)[number];
  how: (typeof WAYS)[number];
  curve: Curve;
  /** It flickers by as much as this either way. */ jitter?: number;
}
export interface Flame {
  shape: "tube" | "glow";
  /** Where it begins: one point for each nozzle, part axes. */ at: [
    number,
    number,
    number,
  ][];
  /** The way it goes (default: straight down). */ way?: [
    number,
    number,
    number,
  ];
  pattern?: string;
  set: Partial<Record<Dial, number>>;
  drives?: Drive[];
}

const MOST = 40;
export const MOST_PLACES = 200;
const obj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e5;
const vec = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(num);
const only = (x: Record<string, unknown>, keys: string[]) =>
  Object.keys(x).find((k) => !keys.includes(k));
const curve = (v: unknown) =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.length <= 32 &&
  v.every(
    (k, i) =>
      Array.isArray(k) &&
      (k.length === 2 || k.length === 4) &&
      k.every(num) &&
      (!i || k[0] > v[i - 1][0]),
  );
/** What is wrong with a list of flames. An empty one: it has no flame at all. */
export function badFlames(v: unknown): string | undefined {
  if (!Array.isArray(v) || v.length > MOST)
    return `must be a list of at most ${MOST} flames`;
  const places = v.reduce((n, f) => n + (f?.at?.length ?? 0), 0);
  if (places > MOST_PLACES)
    return `must begin at ${MOST_PLACES} points at most, all together`;
  for (const f of v) {
    if (!obj(f)) return "must be flames, each { shape, at, set }";
    const odd = only(f, ["shape", "at", "way", "pattern", "set", "drives"]);
    if (odd) return `have an unknown field "${odd}"`;
    if (f.shape !== "tube" && f.shape !== "glow")
      return '"shape" must be "tube" or "glow"';
    if (
      !Array.isArray(f.at) ||
      !f.at.length ||
      f.at.length > 60 ||
      !f.at.every(vec)
    )
      return '"at" must be a list of points, [x, y, z]';
    if (f.way !== undefined && !(vec(f.way) && Math.hypot(...f.way) > 1e-6))
      return '"way" must be a direction, [x, y, z]';
    if (f.pattern !== undefined && !PATTERNS.includes(f.pattern))
      return `"pattern" must be one of ${PATTERNS.join(", ")}`;
    if (
      !obj(f.set) ||
      !Object.entries(f.set).every(
        ([k, x]) => Object.hasOwn(DIALS, k) && num(x),
      )
    )
      return `"set" must have only numbers, for ${Object.keys(DIALS).join(", ")}`;
    if (f.drives === undefined) continue;
    if (!Array.isArray(f.drives) || f.drives.length > 40)
      return '"drives" must be a list of at most 40';
    for (const d of f.drives)
      if (
        !obj(d) ||
        only(d, ["dial", "by", "how", "curve", "jitter"]) ||
        !Object.hasOwn(DIALS, String(d.dial)) ||
        !DRIVERS.includes(d.by) ||
        !WAYS.includes(d.how) ||
        !curve(d.curve) ||
        (d.jitter !== undefined && !num(d.jitter))
      )
        return `"drives" must each be { dial, by: ${DRIVERS.join(" or ")}, how: ${WAYS.join(" or ")}, curve: [[x, y], ...] }`;
  }
  return undefined;
}

/**
 * Flames that a mod gives an engine it doesn't bring itself (flames/<part id>.json), for a nozzle 1 m in radius with its rim
 * at 0: they are made as big as each of the engine's nozzles. modes: those of an engine with several, by id.
 */
export interface GivenFlames {
  sound?: EngineSound;
  flames?: Flame[];
  modes?: Record<string, Flame[]>;
}
/** Throws what is wrong with one. */
export function readGiven(v: unknown): GivenFlames {
  const bad = (what: string) => new Error(`"flames" ${what}`);
  if (
    !obj(v) ||
    only(v, ["flames", "modes", "sound"]) ||
    (!v.flames && !v.modes)
  )
    throw new Error("It must be { flames } or { modes: { <mode>: flames } }");
  if (v.modes !== undefined && !obj(v.modes))
    throw new Error('"modes" must be { <mode>: flames }');
  for (const x of [v.flames ?? [], ...Object.values(v.modes ?? {})]) {
    const why = badFlames(x);
    if (why) throw bad(why);
  }
  const why = v.sound && badSound(v.sound);
  if (why) throw new Error(`"sound" ${why}`);
  return v as GivenFlames;
}
/** A flame's lengths, all times k. */
export function sized(f: Flame, k: (x: number) => number): Flame {
  const set = { ...f.set };
  for (const d of LENGTHS) set[d] = k(set[d] ?? DIALS[d]);
  const drives = f.drives?.map((d) =>
    LENGTHS.includes(d.dial) && d.how !== "times"
      ? {
          ...d,
          curve: d.curve.map(([x, ...y]) => [x, ...y.map(k)]) as Curve,
          ...(d.jitter ? { jitter: k(d.jitter) } : {}),
        }
      : d,
  );
  return {
    ...f,
    at: f.at.map((p) => p.map(k) as [number, number, number]),
    set,
    ...(drives ? { drives } : {}),
  };
}
const LENGTHS: Dial[] = ["wide", "long", "lift"];
/** Flames for a nozzle of 1 m, on these. */
export function onNozzles(
  flames: Flame[],
  nozzles: readonly { x: number; z: number; r: number }[],
): Flame[] {
  return [...new Set(nozzles.map((n) => n.r))].flatMap((r) =>
    flames
      .map((f) => sized(f, (x) => x * r))
      .map((f) => ({
        ...f,
        at: nozzles
          .filter((n) => n.r === r)
          .flatMap((n) =>
            f.at.map(([x, y, z]): [number, number, number] => [
              x + n.x,
              y,
              z + n.z,
            ]),
          ),
      })),
  );
}
