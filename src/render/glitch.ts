import type { Level, Levels, System } from "../sim/faults";

/**
 * How a failing system looks on a meter: one look for every meter and screen, so a glitch always reads the same.
 * Pure: the same (system, level, time, slot) gives the same look, so there is nothing to keep and nothing to save.
 *
 * It moves in steps of 1/8 s (the cockpit reads its numbers about ten times a second, and a glitch is a stutter
 * more than a wobble). Level 1 blinks now and then; 2 jolts and dims often; 3 jolts all the time and drops out.
 */
export interface Look {
  /** Which way and how far a needle or bar is thrown, −1..1 (scaled by the level: level 1 never moves). */
  dx: number;
  dy: number;
  /** How much it darkens, 0..1. */
  dim: number;
  /** It has dropped out: dark, or a needle that fell to nothing. */
  out: boolean;
}
export const STEADY: Look = { dx: 0, dy: 0, dim: 0, out: false };

/** Steps a second. */
const STEP = 8;
/** Of every 16 steps: jolted, dimmed, dropped out, by level. */
const JOLT = [0, 0, 5, 16];
const DIM = [0, 2, 6, 10];
const OUT = [0, 0, 1, 5];
const THROW = [0, 0, 0.55, 1];

/** A hash of three whole numbers, 0..1: whatever it is given, each gives the same answer each time. */
function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b);
  h = Math.imul(h ^ (c | 0), 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
const SYSTEMS: System[] = [
  "power",
  "comms",
  "heat",
  "fuel",
  "cabin",
  "oxygen",
  "hull",
];

/**
 * The look of one meter of a system at a level at time t (s). slot: which meter it is, so that two on one system
 * don't stutter in step. Level 0 (or none) is steady.
 */
export function glitch(
  system: System,
  level: Level | undefined,
  t: number,
  slot = 0,
): Look {
  if (!level) return STEADY;
  const step = Math.floor(t * STEP);
  const k = SYSTEMS.indexOf(system) * 31 + slot * 7;
  const roll = (n: number) => hash(step, k + n, 17);
  const jolted = roll(0) * 16 < JOLT[level];
  const side = jolted ? roll(1) * 2 - 1 : 0;
  const up = jolted ? roll(2) * 2 - 1 : 0;
  return {
    dx: side * THROW[level],
    dy: up * THROW[level],
    dim: roll(3) * 16 < DIM[level] ? 0.35 + 0.5 * roll(4) : 0,
    out: roll(5) * 16 < OUT[level],
  };
}

/** Does a screen or meter need to be painted again, and how? A short text for a cache key: the same text means the same look. */
export const lookKey = (l: Look) =>
  l === STEADY || (!l.dx && !l.dy && !l.dim && !l.out)
    ? ""
    : `${l.dx.toFixed(1)},${l.dy.toFixed(1)},${l.dim.toFixed(1)},${+l.out}`;

/** Is any system failing? Meters skip all of this when nothing is. */
export const anyFault = (l: Levels) => Object.keys(l).length > 0;
