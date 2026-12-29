/**
 * How somebody gets about on foot by how much they weigh there. A step is a fall caught by the next foot, so the less the
 * weight, the slower a walk has to be; faster than that they leave the ground and bound, as on the Moon. Feet hold only by
 * the weight on them: with little of it, getting going, turning and stopping all take their time.
 */
import type { Out } from "./eva";
import { add, len, scale, sub, type Vec3 } from "./vec";

const HOME = 9.8;
/** m/s on foot at home. */
const WALK = 2.5;
const RUN = 9;
/** m/s²: with less weight than this they bound instead of running, this fast and this high (m). */
const LIGHT = 4;
const BOUND = 5.2;
const HIGH = 0.2;
/** s: on a small world they go no faster than their feet could stop them from in this. */
const STOPS = 4;
/** What holds a foot, as a share of the weight on it: 14 m/s² at home. */
export const HOLDS = 14 / HOME;

/** How far a stick has to be pushed for them to run. */
export const RUNS = 0.92;
/** m/s, by weight (m/s²). */
export const walkPace = (g: number) =>
  WALK * Math.min(1, Math.sqrt(Math.max(0, g) / HOME));
const runPace = (g: number) =>
  g < LIGHT
    ? Math.max(walkPace(g), Math.min(BOUND, HOLDS * g * STOPS))
    : RUN * Math.min(1, Math.sqrt(g / HOME));
/** The most that m/s over the ground change by in h s of standing on it. */
const grip = (g: number, h: number) => HOLDS * Math.min(g, HOME) * h;

/** A long way at one pace: after so many s of it they go faster, by so many s later as many times as fast. */
const SOON = 3;
const FULL = 8;
const LONG = { walk: 2, run: 1.6 };
/** s they have kept going, walking or running. */
export interface Kept {
  t: number;
  runs: boolean;
}
/** How many times as fast they go for having kept it up. Stopping begins it anew, and so does going from a walk to a run or back. */
export function keptUp(
  o: { kept?: Kept },
  goes: boolean,
  runs: boolean,
  h: number,
): number {
  if (!goes) {
    delete o.kept;
    return 1;
  }
  if (o.kept?.runs !== runs) o.kept = { t: 0, runs };
  o.kept.t += h;
  const k = Math.max(0, Math.min(1, (o.kept.t - SOON) / (FULL - SOON)));
  return 1 + (LONG[runs ? "run" : "walk"] - 1) * k * k * (3 - 2 * k);
}

/** In the air between two steps. */
export interface Hop {
  /** m over the ground, and m/s up. */ y: number;
  v: number;
  /** m/s it began with. */ v0: number;
  /** Which foot is ahead. */ foot: number;
  /** Asked to jump meanwhile: as soon as a foot is down. */ leap?: true;
}
/** Somebody on foot, for as long as one of their steps lasts. */
type Walker = Pick<Out, "gv" | "hop">;

/**
 * h s on foot, wanting to go `want` (m/s over the ground), in bounds or not. Between two bounds nothing pushes them, so they go on as they were.
 * True: a foot is down, and they jump now, as they were asked to.
 */
export function strides(
  o: Walker,
  want: Vec3,
  g: number,
  h: number,
  bounds: boolean,
): boolean {
  const to = (most: number) => {
    const dv = sub(want, o.gv);
    const l = len(dv);
    o.gv = l <= most ? want : add(o.gv, scale(dv, most / l));
  };
  const up = Math.sqrt(2 * g * HIGH);
  const was = o.hop;
  if (was) {
    was.y += was.v * h - (g * h * h) / 2;
    was.v -= g * h;
    if (was.y > 0) return false;
    delete o.hop;
    // (one foot down for a moment: it can turn them by as much as it takes the blow, and pushes off again)
    to(HOLDS * (bounds ? 2 : 1) * up);
    if (was.leap) return true;
  } else to(grip(g, h));
  if (bounds && len(o.gv) > walkPace(g))
    o.hop = { y: 0, v: up, v0: up, foot: was?.foot ? 0 : 1 };
  return false;
}

/**
 * What they are after on foot, m/s, and whether they leave the ground for it. glides: never (in a headset the view would
 * go up and down with them).
 */
export function paceOn(g: number, runs: boolean, glides: boolean) {
  return {
    top: runs ? runPace(g) : walkPace(g),
    bounds: runs && g < LIGHT && !glides,
  };
}
/** Somebody bounding along (hopShown), dt s later: how far through it then, and how much higher they are, m. */
export function boundsOn(hop: number, g: number, dt: number) {
  const high = (x: number) => 4 * HIGH * (x % 1) * (1 - (x % 1));
  const lasts = 2 * Math.sqrt((2 * HIGH) / g);
  const now = (((hop + dt / lasts) % 2) + 2) % 2;
  return { hop: now, up: high(now) - high(hop) };
}
/** For those who draw it: how far through a bound, 0..1, plus 1 for the other foot. */
export const hopShown = (o: { hop?: Hop }) =>
  o.hop && {
    hop: o.hop.foot + Math.min(0.999, (1 - o.hop.v / (o.hop.v0 || 1)) / 2),
  };
