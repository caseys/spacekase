/**
 * layers.ts: ground made of building blocks, for worlds from mods (ground.layers in a world's file): noise, ridges and craters,
 * each added to what is there. The same blocks our formulas are made of (height.ts hands them in), so a layer is one call
 * of what those do, and every thread comes to the same height. Only the size of our worlds is imported here.
 */
import { WIDER } from "../config.ts";

export interface Layer {
  kind: "noise" | "ridges" | "craters";
  /** noise and ridges: how many features the first octave has across a unit sphere (its radius over its size). */ freq: number;
  /** craters: how thickly they lie, as in our formulas (0.4 to 1.1). */ density: number;
  /** m, at most; for craters how deep they are next to ours (1). */ height: number;
  /** Octaves. */ detail: number;
  seed: number;
  /** noise: from 0 up, in place of up and down. */ abs: boolean;
}
export const MOST_LAYERS = 12;
/** All octaves of all layers together: what a height costs. */
export const MOST_OCTAVES = 48;
/** What a layer costs in octaves: craters look at 27 cells on 7 scales, about as much as 16 octaves of noise. */
export const octavesOf = (l: Layer) => (l.kind === "craters" ? 16 : l.detail);
/** How big the cells of each size of crater are, of the world's radius: so many metres, however wide the worlds are. */
export const CRATER_SCALES = [
  0.22, 0.11, 0.05, 0.02, 0.008, 0.0026, 0.0009,
].map((x) => x / WIDER);
/** The most the craters of one layer may raise the ground, m, at strength 1: a few of the highest rim of each size. The sum is cut at it, so the stated top holds at any density. */
export const craterTop = (R: number) =>
  2 *
  0.25 *
  CRATER_SCALES.reduce(
    (n, cell) =>
      n + Math.min(cell * 0.34 * R * 0.2, 500 + cell * 0.34 * R * 0.05),
    0,
  );
/** What the blocks of height.ts do, at a unit direction. craters: the seed shifts where they lie. */
export interface Blocks {
  fbm(d: readonly number[], freq: number, octaves: number, off: number): number;
  ridged(
    d: readonly number[],
    freq: number,
    octaves: number,
    off: number,
  ): number;
  craters(
    d: readonly number[],
    R: number,
    density: number,
    seed: number,
  ): number;
}

/** The height all layers make at a unit direction of a world of this radius, m. */
export function layered(
  layers: readonly Layer[],
  d: readonly number[],
  R: number,
  b: Blocks,
): number {
  let h = 0;
  for (const l of layers) {
    const off = l.seed * 7.13;
    if (l.kind === "craters")
      h += b.craters(d, R, l.density, l.seed) * l.height;
    else if (l.kind === "ridges")
      h += b.ridged(d, l.freq, l.detail, off) * l.height;
    else {
      const v = b.fbm(d, l.freq, l.detail, off);
      h += (l.abs ? (v + 1) / 2 : v) * l.height;
    }
  }
  return h;
}

/** The most they can add, m: a figure too low would let ships through the mountain tops. */
export function layersTop(layers: readonly Layer[], R: number): number {
  let top = 0;
  for (const l of layers)
    top += l.kind === "craters" ? l.height * craterTop(R) : Math.abs(l.height);
  return Math.ceil(top);
}
