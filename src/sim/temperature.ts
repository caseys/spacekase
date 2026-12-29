/**
 * How warm it is: one sum for the whole game, by world, distance from its star, latitude, height, season, snow and time of
 * day. A pure function of those, so that every player and thread gets the same. What the instruments read, what a ship's
 * skin heats or cools toward and what a spacewalker's suit feels.
 */
import { atWorld, sinLat } from "./axis";
import {
  BODIES,
  airWarmth,
  density,
  starWarmth,
  sunAt,
  warmthShare,
  type Atmosphere,
  type Body,
} from "./bodies";
import { T_AMBIENT } from "./limits";
import { seasonHeat, snowLying } from "./season";
import { dot, len, norm, type Vec3 } from "./vec";

/**
 * How long its air stays warm, up to a factor: the warmth it holds over each m² (its mass there, which is density × scale height, times the
 * heat it takes) against how fast it shines that away (T³, T being what the star alone would make of it). The heat it takes, J/(kg K), is
 * γ/(γ−1) × pull × scale height ÷ its own warmth.
 */
function holds(b: Body, a: Atmosphere, even: number) {
  const gamma = a.gamma ?? 1.4;
  const g = b.mu / (b.radius * b.radius);
  const takes =
    ((gamma / (gamma - 1)) * g * a.scaleHeight) / (even + (a.warms ?? 0));
  return (a.seaLevelDensity * a.scaleHeight * takes) / even ** 3;
}
/** Of home. */
const HOME_HOLDS = 0.608;
/** In the shade and by itself, of the air or the bare ground there, K. */
function airTemp(
  b: Body,
  up: Vec3,
  y: number,
  altitude: number,
  time: number,
): number {
  const sun = sunAt(b, [0, 0, 0], time);
  const even = starWarmth(sun.far, sun.star.light?.power);
  const high = dot(up, norm(sun.to)); // of the star: 1 overhead, below 0 at night
  const a = b.atmosphere;
  // Bare ground is baked by day, and by night it keeps very little.
  if (!a) return Math.max(even * 0.37, even * 1.4 * Math.max(0, high) ** 0.25);
  const evens = holds(b, a, even) / HOME_HOLDS;
  const thin = 1 / (1 + 10.7 * evens); // air that holds little warmth evens out little
  const far = 1.5 / (1 + 0.5 * evens); // the same of the poles and the seasons: home's 1; with next to no air 1.5, about Mars's
  const swing = even * (0.03 + 0.25 * thin) * high;
  const poles = -even * 0.22 * far;
  let ground =
    even +
    (a.warms ?? 0) +
    swing +
    poles * (y * y - 0.3) +
    0.06 * even * far * seasonHeat(time, b.name, y);
  // Where there is snow on the ground, it freezes.
  const snow = a.oxygen ? snowLying(time, b.name, y) : 0;
  if (snow > 0)
    ground +=
      (Math.min(ground, 274 - 8 * snow + swing / 3) - ground) *
      Math.min(1, 3 * snow);
  // It gets colder going up (bodies.ts), and what a place and an hour do to it fades: the cold layer on top is the same all over.
  const usual = airWarmth(b, a);
  const left =
    (usual.ground * warmthShare(b, altitude) - usual.cold) /
    (usual.ground - usual.cold);
  return usual.cold + (ground - usual.cold) * left;
}

/** The same, at a place as the science has it: its latitude and longitude are fixed to the world. */
export function temperatureAt(s: {
  body: number;
  /** Planet-fixed, unit. */ place: readonly [number, number, number];
  altitude: number;
  time: number;
}): number {
  const b = BODIES[s.body];
  const up = norm(atWorld(b, s.time, [...s.place] as Vec3));
  return airTemp(b, up, s.place[1], s.altitude, s.time);
}

/** kg/m³ of air at which it is all of what surrounds a thing. */
const FULL_AIR = 1.2;
/**
 * What surrounds a thing at r (from the world's middle) at t: K that it heats or cools toward, and how much air there is
 * to carry that to it, 0 (none: a ship's own cold day, T_AMBIENT) to 1.
 */
export function around(b: Body, r: Vec3, t: number) {
  const altitude = len(r) - b.radius;
  const rho = b.atmosphere ? density(b, Math.max(0, altitude)) : 0;
  const air = Math.min(1, Math.sqrt(Math.max(0, rho) / FULL_AIR));
  const K = air
    ? T_AMBIENT +
      (airTemp(b, norm(r), sinLat(b, r), altitude, t) - T_AMBIENT) * air
    : T_AMBIENT;
  return { K, air };
}
