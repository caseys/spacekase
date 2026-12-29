import { BODIES } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { surfaceHeight } from "./height";

/**
 * The ground from straight above, as a small picture made of heights alone: nothing of the scene is drawn for it. The predictor's
 * worker works it out (sim/predictWorker.ts), some rows at a time, so that it can answer others in between; render/groundMap.ts
 * shows it.
 */
/** c: the middle (planet-fixed, unit length) with east and north; half: m from there to an edge. */
export interface ChartAsk {
  body: number;
  c: Vec3;
  e: Vec3;
  n: Vec3;
  half: number;
}
/** Points along a side; and what of the hatching goes to each. */
export const CHART = 120;
const FINE = 3;
export const HATCH = CHART * FINE;
/** Where a chart lies on a picture of the whole world (render/mapOverlay.ts), in parts of its width and height; u goes round from mid, so that no chart is cut in two where the picture's ends meet. */
export interface Part {
  mid: number;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}
export interface Chart {
  part: Part;
  /** RGBA, CHART by CHART: hills in the light from the north-west. */
  land: Uint8ClampedArray<ArrayBuffer>;
  /** RGBA, HATCH by HATCH: lines over what is too steep to stand on. */
  hatch: Uint8ClampedArray<ArrayBuffer>;
}
/** Steeper than this, a lander's legs don't hold: 15°. */
const STEEP = Math.tan((15 * Math.PI) / 180);
/** m between points: with more, a slope between two says nothing of the ground to land on. */
const COARSE = 1500;

/** Rows between two rests: of heights, and of what costs little. */
const ROWS = 4;
const EASY = 24;

/** u (from mid) and v of a direction. */
const uAt = (x: number, z: number, mid: number) => {
  const u = Math.atan2(-z, x) / (2 * Math.PI) - mid;
  return u - Math.round(u);
};
const vAt = (y: number) => Math.acos(Math.max(-1, Math.min(1, y))) / Math.PI;

/** It rests at each yield. If the sites change meanwhile it has to be begun anew. */
export function* chartGround({
  body,
  c,
  e,
  n,
  half,
}: ChartAsk): Generator<void, Chart> {
  const B = BODIES[body];
  const R = B.radius;
  const N = CHART;
  const h = new Float32Array(N * N);
  let lo = Infinity;
  let hi = -Infinity;
  const mid = uAt(c[0], c[2], 0);
  let [u0, u1, v0, v1] = [0, 0, 1, 0];
  for (let j = 0; j < N; j++) {
    if (j && j % ROWS === 0) yield;
    const y = ((1 - (2 * (j + 0.5)) / N) * half) / R;
    for (let i = 0; i < N; i++) {
      const x = (((2 * (i + 0.5)) / N - 1) * half) / R;
      const q = 1 - x * x - y * y;
      if (q <= 0) {
        h[j * N + i] = NaN; // past its edge
        continue;
      }
      const z = Math.sqrt(q);
      const d: Vec3 = [
        e[0] * x + n[0] * y + c[0] * z,
        e[1] * x + n[1] * y + c[1] * z,
        e[2] * x + n[2] * y + c[2] * z,
      ];
      const u = uAt(d[0], d[2], mid);
      const v = vAt(d[1]);
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
      const at = surfaceHeight(body, d, R);
      h[j * N + i] = at;
      if (B.ocean && at <= 0) continue;
      lo = Math.min(lo, at);
      hi = Math.max(hi, at);
    }
  }
  hi = Math.max(lo + 1, hi);
  // the sea: ours, or darkened from its maker's color
  const own = B.sea?.color;
  const deep =
    own === undefined
      ? [18, 52, 84]
      : [own >> 16, (own >> 8) & 255, own & 255].map((x) => x * 0.7);
  const ramp = B.ocean
    ? [
        [44, 92, 58],
        [104, 118, 62],
        [150, 128, 88],
        [226, 230, 234],
      ]
    : [
        [48, 50, 58],
        [94, 92, 94],
        [142, 136, 128],
        [198, 192, 182],
      ];
  const step = (2 * half) / N;
  // Hills are drawn steeper than they are, seen from further off; from so far that each point stands for a whole range, less again.
  const relief = Math.min(8, 1 + step / 400) / Math.max(1, step / 1500);
  const land = new Uint8ClampedArray(N * N * 4);
  const hatch = new Uint8ClampedArray(HATCH * HATCH * 4);
  for (let j = 0; j < N; j++) {
    if (j % EASY === 0) yield;
    for (let i = 0; i < N; i++) {
      const o = j * N + i;
      const at = h[o];
      if (isNaN(at)) continue;
      const p = o * 4;
      land[p + 3] = 255;
      if (B.ocean && at <= 0) {
        land.set(deep, p);
        continue;
      }
      const f = Math.max(0, Math.min(2.999, ((at - lo) / (hi - lo)) * 3));
      const a = Math.floor(f);
      const west = h[j * N + Math.max(0, i - 1)];
      const north = h[Math.max(0, j - 1) * N + i];
      const dx = isNaN(west) ? 0 : at - west;
      const dy = isNaN(north) ? 0 : at - north;
      const light = Math.max(
        0.45,
        Math.min(1.4, 1 - ((dx + dy) / step) * relief),
      );
      for (let q = 0; q < 3; q++)
        land[p + q] =
          (ramp[a][q] + (ramp[a + 1][q] - ramp[a][q]) * (f - a)) * light;
      if (step > COARSE || Math.hypot(dx, dy) / step < STEEP) continue;
      for (let v = 0; v < FINE; v++)
        for (let u = 0; u < FINE; u++) {
          const X = i * FINE + u;
          const Y = j * FINE + v;
          if ((X + Y) % 5 > 1) continue;
          hatch.set([255, 95, 86, 215], (Y * HATCH + X) * 4);
        }
    }
  }
  // (a point more all round: these were the middles of its points)
  const du = Math.max(1e-4, u1 - u0) / N;
  const dv = Math.max(1e-4, v1 - v0) / N;
  const part = {
    mid,
    u0: Math.max(-0.5, u0 - du),
    u1: Math.min(0.5, u1 + du),
    v0: Math.max(0, v0 - dv),
    v1: Math.min(1, v1 + dv),
  };
  return { part, land, hatch };
}

/** Points along a side of what is laid over a chart. */
export const OVER = 128;
/** A piece cut from a picture of the whole world, and where it goes on the OVER by OVER that the chart's part of it is drawn to. */
export interface Cut {
  pic: ImageBitmap;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LayAsk {
  of: ChartAsk;
  part: Part;
  cuts: Cut[];
}
/** The picture as it lies over that chart: RGBA, OVER by OVER. g: a canvas of that size to read it from. Uses the cuts up; rests as chartGround does. */
export function* layOver(
  g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  { of, part, cuts }: LayAsk,
): Generator<void, Uint8ClampedArray<ArrayBuffer>> {
  for (const { pic, x, y, w, h } of cuts) {
    g.drawImage(pic, x, y, w, h);
    pic.close();
  }
  const from = g.getImageData(0, 0, OVER, OVER).data;
  const out = new Uint8ClampedArray(OVER * OVER * 4);
  const { c, e, n, half, body } = of;
  const R = BODIES[body].radius;
  const { mid, u0, u1, v0, v1 } = part;
  const to = (x: number) =>
    Math.max(0, Math.min(OVER - 1, Math.floor(x * OVER)));
  for (let j = 0; j < OVER; j++) {
    if (j % EASY === 0) yield;
    const y = ((1 - (2 * (j + 0.5)) / OVER) * half) / R;
    for (let i = 0; i < OVER; i++) {
      const x = (((2 * (i + 0.5)) / OVER - 1) * half) / R;
      const q = 1 - x * x - y * y;
      if (q <= 0) continue;
      const z = Math.sqrt(q);
      const u = uAt(
        e[0] * x + n[0] * y + c[0] * z,
        e[2] * x + n[2] * y + c[2] * z,
        mid,
      );
      const v = vAt(e[1] * x + n[1] * y + c[1] * z);
      const f =
        (to((v - v0) / (v1 - v0)) * OVER + to((u - u0) / (u1 - u0))) * 4;
      const o = (j * OVER + i) * 4;
      for (let k = 0; k < 4; k++) out[o + k] = from[f + k];
    }
  }
  return out;
}
