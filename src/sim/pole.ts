import type { Vec3 } from "./vec";

/**
 * A world's spin axis: leaned `tilt` from the one reference pole (+Y, the same for every world, whatever it goes round), toward
 * the direction `turn` about +Y. No tilt is the upright axis every world had before, and the functions then do exactly what
 * a plain turn about +Y does.
 */
export interface Lean {
  tilt?: number;
  tiltTurn?: number;
}
const rotX = (v: Vec3, a: number): Vec3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
};
const rotY = (v: Vec3, a: number): Vec3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};
/** Which way the axis points, a unit vector: [0, 1, 0] for an upright one. */
export const poleOf = (b: Lean): Vec3 =>
  b.tilt ? rotY(rotX([0, 1, 0], b.tilt), b.tiltTurn ?? 0) : [0, 1, 0];
/** From the frame its axis is +Y in to the frame of the reference pole (the lean alone, not the turn). */
export const leanOut = (b: Lean, v: Vec3): Vec3 =>
  b.tilt ? rotY(rotX(v, b.tilt), b.tiltTurn ?? 0) : v;
/** The other way. */
export const leanIn = (b: Lean, v: Vec3): Vec3 =>
  b.tilt ? rotX(rotY(v, -(b.tiltTurn ?? 0)), -b.tilt) : v;
