/// <reference lib="webworker" />
import { BODIES } from "../sim/bodies";
import { cubeDir } from "./cube";
import { cloudCoverage, hasClouds, isOcean, sampleTerrain } from "./height";
import { climateAt } from "./climate";

// Bakes one cube face of a body's data map: RGBA half floats =
// (height m, aux, steepness 1 − cosθ, cloud coverage), with a 1-texel border.
export interface AtlasRequest {
  body: number;
  R: number;
  face: number;
  N: number;
}
/** Or the whole world, small, for its ball from afar (render/distantBodies.ts): W by H, north row first, longitude 0 in the middle. */
export interface BallRequest {
  body: number;
  R: number;
  ball: { W: number; H: number };
}
/** Of each point: height m, aux, cloud cover, and where things live (climateAt) °C and how dry (else 0). */
export interface Ball {
  h: Float32Array;
  aux: Float32Array;
  cloud: Float32Array;
  T: Float32Array;
  dry: Float32Array;
}

function ball({ body, R, ball: { W, H } }: BallRequest): Ball {
  const n = () => new Float32Array(W * H);
  const out: Ball = { h: n(), aux: n(), cloud: n(), T: n(), dry: n() };
  const clouds = hasClouds(body);
  const lives = BODIES[body].look === "terra";
  for (let y = 0; y < H; y++) {
    const lat = Math.PI / 2 - ((y + 0.5) / H) * Math.PI;
    const [cl, sl] = [Math.cos(lat), Math.sin(lat)];
    for (let x = 0; x < W; x++) {
      const f = ((x + 0.5) / W - 0.5) * 2 * Math.PI;
      const d: [number, number, number] = [
        cl * Math.cos(f),
        sl,
        -cl * Math.sin(f),
      ];
      const s = sampleTerrain(body, d, R);
      const k = y * W + x;
      out.h[k] = s.h;
      out.aux[k] = s.aux;
      if (clouds) out.cloud[k] = cloudCoverage(d);
      if (lives) {
        const c = climateAt(body, d[0], d[1], d[2], s.h);
        out.T[k] = c.T;
        out.dry[k] = c.dry;
      }
    }
  }
  return out;
}

// Shared scratch: a pair of arrays per call is ~50 M allocations a bake, and the workers stall each other on them.
const f32 = new Float32Array(1);
const i32 = new Int32Array(f32.buffer);
function toHalf(v: number): number {
  f32[0] = v;
  const x = i32[0];
  const s = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 0xff) - 112;
  const m = x & 0x7fffff;
  if (e <= 0) return s;
  if (e >= 31) return s | 0x7c00;
  return s | (e << 10) | (m >> 13);
}

self.onmessage = (ev: MessageEvent<AtlasRequest | BallRequest>) => {
  if ("ball" in ev.data) {
    const data = ball(ev.data);
    (self as DedicatedWorkerGlobalScope).postMessage(
      { ball: data },
      Object.values(data).map((a) => a.buffer),
    );
    return;
  }
  const { body, R, face, N } = ev.data;
  const W = N + 2;
  const M = W + 2; // texels incl. border; plus a ring for slopes
  const pos = new Float64Array(M * M * 3);
  const H = new Float64Array(M * M);
  const A = new Float64Array(M * M);
  const D = new Float64Array(M * M * 3);
  for (let y = 0; y < M; y++) {
    for (let x = 0; x < M; x++) {
      // Texel x of the block sits at s = -1 + (x - 0.5) * 2 / N (x = 0 is the border).
      const d = cubeDir(
        face,
        -1 + ((x - 1 - 0.5) * 2) / N,
        -1 + ((y - 1 - 0.5) * 2) / N,
      );
      const smp = sampleTerrain(body, d, R);
      const hd = isOcean(body) ? Math.max(0, smp.h) : smp.h;
      const k = y * M + x;
      H[k] = smp.h;
      A[k] = smp.aux;
      D.set(d, k * 3);
      pos.set([d[0] * (R + hd), d[1] * (R + hd), d[2] * (R + hd)], k * 3);
    }
  }
  const out = new Uint16Array(W * W * 4);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      const k = (y + 1) * M + (x + 1);
      const at = (dx: number, dy: number, c: number) =>
        pos[((y + 1 + dy) * M + (x + 1 + dx)) * 3 + c];
      const ax = at(1, 0, 0) - at(-1, 0, 0);
      const ay = at(1, 0, 1) - at(-1, 0, 1);
      const az = at(1, 0, 2) - at(-1, 0, 2);
      const bx = at(0, 1, 0) - at(0, -1, 0);
      const by = at(0, 1, 1) - at(0, -1, 1);
      const bz = at(0, 1, 2) - at(0, -1, 2);
      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const cosT = Math.abs(
        nx * D[k * 3] + ny * D[k * 3 + 1] + nz * D[k * 3 + 2],
      );
      const cov = hasClouds(body)
        ? cloudCoverage([D[k * 3], D[k * 3 + 1], D[k * 3 + 2]])
        : 0;
      const o = (y * W + x) * 4;
      out[o] = toHalf(H[k]);
      out[o + 1] = toHalf(A[k]);
      out[o + 2] = toHalf(1 - cosT);
      out[o + 3] = toHalf(cov);
    }
  }
  (self as DedicatedWorkerGlobalScope).postMessage({ face, data: out }, [
    out.buffer,
  ]);
};
