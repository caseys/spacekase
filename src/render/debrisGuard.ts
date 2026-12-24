/**
 * Fair play between a ship and the stage it has just dropped, and the slicing that keeps a long
 * frame (page stall, warp, a tab coming back) from tunnelling a piece through the ship.
 */
import type { Vec3 } from "../sim/vec";

/** A freshly separated piece can't hurt the ship for this long (s of its own age)... */
export const GUARD_AGE = 2;
/** ...or until it has been clear of the ship once (hulls apart by this much, m, after MIN_CLEAR_AGE). */
const CLEAR_GAP = 0.5;
const MIN_CLEAR_AGE = 0.25;
/** A piece within this of the ship moves in slices of at most SLICE seconds, ship and piece over the same time. */
export const NEAR_DIST = 400;
export const SLICE = 0.05;
export const MAX_SLICES = 60;
/** Frames longer than this (hidden tab, restored save) are not swept: the ship's straight path is no guide. */
export const MAX_SWEPT = 10;

export function guarded(b: { guard: boolean; clear: boolean; age: number }) {
  return b.guard && !b.clear && b.age < GUARD_AGE;
}

/** Slices to cover a frame of dt seconds for a piece that is `near` the ship (1: as one step). */
export function slices(dt: number, near: boolean) {
  if (!near || dt <= SLICE || dt > MAX_SWEPT) return 1;
  return Math.min(MAX_SLICES, Math.ceil(dt / SLICE));
}

/** A ship pose at the end of a frame, and the time. */
export interface Fix {
  t: number;
  r: Vec3;
  v: Vec3;
}

/**
 * The ship at time t between two fixes (the last frame's and this one's): a cubic Hermite through
 * both positions and velocities, so a thrusting ship is where it really was, not on a straight line.
 * Returns the position and velocity.
 */
export function shipBetween(a: Fix, b: Fix, t: number): { r: Vec3; v: Vec3 } {
  const T = b.t - a.t;
  if (!(T > 0)) return { r: b.r, v: b.v };
  const s = Math.min(1, Math.max(0, (t - a.t) / T));
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  const d00 = (6 * s2 - 6 * s) / T;
  const d10 = 3 * s2 - 4 * s + 1;
  const d01 = (-6 * s2 + 6 * s) / T;
  const d11 = 3 * s2 - 2 * s;
  const r: Vec3 = [0, 0, 0];
  const v: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    r[i] = h00 * a.r[i] + h10 * T * a.v[i] + h01 * b.r[i] + h11 * T * b.v[i];
    v[i] = d00 * a.r[i] + d10 * a.v[i] + d01 * b.r[i] + d11 * b.v[i];
  }
  return { r, v };
}

/** Clear of the ship, and on the side it was dropped towards (side: unit vector from the ship, set at separation). */
export function isClear(
  b: { age: number; side: Vec3 },
  rel: Vec3,
  gap: number,
) {
  return (
    b.age > MIN_CLEAR_AGE &&
    gap > CLEAR_GAP &&
    rel[0] * b.side[0] + rel[1] * b.side[1] + rel[2] * b.side[2] > 0
  );
}
