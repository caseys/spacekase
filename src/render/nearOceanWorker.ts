/// <reference lib="webworker" />
// Bakes the sea bed around the near ocean (nearOcean.ts): per texel its height (so the water is
// coloured by depth like the terrain's) and the distance and direction to the shore, for the surf. Grid points are in the near ocean's chart: (u, v) along the anchor's
// tangent axes, mapped orthographically onto the sphere.
import { hasBeaches, sampleTerrain } from "../terrain/height";

export interface BakeRequest {
  id: number;
  R: number;
  /** The world whose sea it is. */
  body: number;
  O: number[];
  ex: number[];
  ez: number[];
  cu: number;
  cv: number;
  size: number;
  n: number;
}
/** coarse: lowest height per 8×8 block (32 × 32 for n = 256), to find water near the camera cheaply. */
/** h: 4 per texel: bed height (−30 or deeper, also on land), metres up the beach from the waterline (± 2 km), unit (u, v) inland. Half floats, as its texture holds them. */
export interface BakeResult {
  id: number;
  h: Uint16Array;
  coarse: Float32Array;
  cu: number;
  cv: number;
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
/** x as a half float, cut off rather than rounded, as three.js does it. */
function half(x: number) {
  f32[0] = Math.max(-65504, Math.min(65504, x));
  const u = u32[0];
  const sign = (u >>> 16) & 0x8000;
  const e = ((u >>> 23) & 0xff) - 112; // rebias 127 → 15
  const m = u & 0x7fffff;
  if (e <= 0) return e < -10 ? sign : sign | ((m | 0x800000) >> (14 - e));
  return sign | (e << 10) | (m >> 13);
}

self.onmessage = (ev: MessageEvent<BakeRequest>) => {
  const { id, R, body, O, ex, ez, cu, cv, size, n } = ev.data;
  const beaches = hasBeaches(body);
  const h = new Uint16Array(n * n * 4);
  const m = n + 2;
  const A = new Float64Array(m * m); // A: with a border, for gradients
  const cn = n / 8;
  const coarse = new Float32Array(cn * cn).fill(Infinity);
  for (let j = -1; j <= n; j++) {
    for (let i = -1; i <= n; i++) {
      const u = cu + ((i + 0.5) / n - 0.5) * size;
      const v = cv + ((j + 0.5) / n - 0.5) * size;
      const w = Math.sqrt(Math.max(0, R * R - u * u - v * v));
      const d: [number, number, number] = [
        (O[0] * w + ex[0] * u + ez[0] * v) / R,
        (O[1] * w + ex[1] * u + ez[1] * v) / R,
        (O[2] * w + ex[2] * u + ez[2] * v) / R,
      ];
      const smp = sampleTerrain(body, d, R);
      const s = smp.h;
      // The continent field is zero at the coast and smooth; a world without one has only its height, which is zero at the waterline too.
      const field = beaches ? smp.aux : s;
      A[(j + 1) * m + i + 1] = field;
      if (i < 0 || j < 0 || i === n || j === n) continue;
      h[(j * n + i) * 4] = half(field < 0 ? Math.min(s, -30) : -30);
      const ci = (j >> 3) * cn + (i >> 3);
      if (s < coarse[ci]) coarse[ci] = s;
    }
  }
  const px = size / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = (j + 1) * m + i + 1;
      const o = (j * n + i) * 4;
      const gu = (A[k + 1] - A[k - 1]) / (2 * px);
      const gv = (A[k + m] - A[k - m]) / (2 * px);
      const g = Math.max(Math.hypot(gu, gv), 1e-7);
      h[o + 1] = half(Math.max(-2000, Math.min(2000, A[k] / g)));
      h[o + 2] = half(gu / g);
      h[o + 3] = half(gv / g);
    }
  }
  (self as DedicatedWorkerGlobalScope).postMessage(
    { id, h, coarse, cu, cv } satisfies BakeResult,
    [h.buffer, coarse.buffer],
  );
};
