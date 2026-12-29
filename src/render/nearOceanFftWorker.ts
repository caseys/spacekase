/// <reference lib="webworker" />
// The near ocean's waves for the WebGL fallback (nearOcean.ts), where there are no compute passes: per cascade the
// spectrum at time t and four complex 128 × 128 inverse FFTs (what Sim does on the GPU), posted as half-float RGBA.
// disp = (Dx, h, Dz, jxz), deriv = (sx, sz, jxx, jzz), same as the WebGPU storage textures.
import { inStorm } from "../sim/float";
import { LOGN, N, SEA } from "./oceanSpectrum";

export type FftRequest =
  | { type: "init"; C: number; h0: Float32Array; kb: Float32Array }
  /** spare: the `out` of a frame the page is done with, to be filled again. */
  | {
      type: "frame";
      id: number;
      t: number;
      rough: number;
      spare?: Uint16Array;
    };
/** disp then deriv per cascade, each N × N × 4 half floats, in one buffer. */
export interface FftResult {
  id: number;
  t: number;
  out: Uint16Array;
  ms: number;
}

const NN = N * N;
const HALF = N / 2;
// e^{iπ m / HALF}: the stage twiddle for k of p is entry k · HALF / p.
const twC = new Float64Array(HALF);
const twS = new Float64Array(HALF);
for (let m = 0; m < HALF; m++) {
  twC[m] = Math.cos((Math.PI * m) / HALF);
  twS[m] = Math.sin((Math.PI * m) / HALF);
}
// Per stage and element index i of 0..HALF: where the butterfly reads and writes (same for every line).
const k0 = new Int32Array(LOGN * HALF); // twiddle entry
const jo = new Int32Array(LOGN * HALF); // output index of the first
for (let s = 0; s < LOGN; s++) {
  const p = 1 << s;
  for (let i = 0; i < HALF; i++) {
    const k = i % p;
    k0[s * HALF + i] = k * (HALF / p);
    jo[s * HALF + i] = 2 * i - k;
  }
}

let C = 0;
let h0: Float32Array = new Float32Array(0);
let kb: Float32Array = new Float32Array(0);
// Four complex fields (interleaved re, im), each ping-ponging between a and b.
const fa = [0, 1, 2, 3].map(() => new Float64Array(NN * 2));
const fb = [0, 1, 2, 3].map(() => new Float64Array(NN * 2));

/** In-place inverse FFT (unnormalised, as the GPU's) of field f, rows then columns; the result ends in fa[f]. */
function fft2(f: number) {
  let src = fa[f];
  let dst = fb[f];
  for (let axis = 0; axis < 2; axis++) {
    const es = axis === 0 ? 1 : N; // step between elements of a line
    const ls = axis === 0 ? N : 1; // step between lines
    for (let s = 0; s < LOGN; s++) {
      const p = 1 << s;
      const base = s * HALF;
      for (let line = 0; line < N; line++) {
        const lb = line * ls;
        for (let i = 0; i < HALF; i++) {
          const m = k0[base + i];
          const wr = twC[m];
          const wi = twS[m];
          const a = (lb + i * es) * 2;
          const b = (lb + (i + HALF) * es) * 2;
          const o = jo[base + i];
          const o0 = (lb + o * es) * 2;
          const o1 = (lb + (o + p) * es) * 2;
          const ur = src[b];
          const ui = src[b + 1];
          const tr = ur * wr - ui * wi;
          const ti = ur * wi + ui * wr;
          const xr = src[a];
          const xi = src[a + 1];
          dst[o0] = xr + tr;
          dst[o0 + 1] = xi + ti;
          dst[o1] = xr - tr;
          dst[o1 + 1] = xi - ti;
        }
      }
      const t = src;
      src = dst;
      dst = t;
    }
  }
  // 14 stages: an even count, so the result is back in fa[f].
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function half(x: number) {
  f32[0] = x;
  const u = u32[0];
  const sign = (u >>> 16) & 0x8000;
  const e = ((u >>> 23) & 0xff) - 112; // rebias 127 → 15
  const m = u & 0x7fffff;
  if (e <= 0) {
    if (e < -10) return sign;
    const mm = m | 0x800000;
    const sh = 14 - e;
    return sign | ((mm + (1 << (sh - 1))) >> sh);
  }
  if (e >= 31) return sign | 0x7c00;
  return sign | ((e << 10) + ((m + 0x1000) >> 13));
}

let more: Float32Array = new Float32Array(0);

function frame(
  id: number,
  t: number,
  rough: number,
  out: Uint16Array = new Uint16Array(C * 2 * NN * 4),
) {
  const t0 = performance.now();
  const chop = SEA.choppy;
  const [A0, A1, B0, B1] = fa;
  for (let c = 0; c < C; c++) {
    // h(k,t) = h0(k) e^{-iwt} + conj(h0(-k)) e^{iwt}; displacement, slopes and Jacobian terms.
    for (let n = 0; n < NN; n++) {
      const i = (c * NN + n) * 4;
      const ph = kb[i + 2] * t;
      const high = 1 + rough * more[c * NN + n];
      const er = Math.cos(ph) * high;
      const ei = Math.sin(ph) * high;
      // h0.xy · conj(e) + h0.zw · e
      const hr = h0[i] * er + h0[i + 1] * ei + h0[i + 2] * er - h0[i + 3] * ei;
      const hi = h0[i + 1] * er - h0[i] * ei + h0[i + 2] * ei + h0[i + 3] * er;
      const kx = kb[i];
      const kz = kb[i + 1];
      const ik = kb[i + 3];
      // ih = i·h
      const ihr = -hi;
      const ihi = hr;
      const sx = chop * kx * ik;
      const sz = chop * kz * ik;
      const mxz = -(chop * kx * kz * ik);
      const mxx = -(chop * kx * kx * ik);
      const mzz = -(chop * kz * kz * ik);
      const dxr = ihr * sx;
      const dxi = ihi * sx;
      const dzr = ihr * sz;
      const dzi = ihi * sz;
      const jr = hr * mxz;
      const ji = hi * mxz;
      const n2 = n * 2;
      // A0 = Dx + i·Dz, A1 = h + i·jxz
      A0[n2] = dxr - dzi;
      A0[n2 + 1] = dxi + dzr;
      A1[n2] = hr - ji;
      A1[n2 + 1] = hi + jr;
      // B0 = i·h·kx + i·(i·h·kz), B1 = jxx + i·jzz
      B0[n2] = ihr * kx - ihi * kz;
      B0[n2 + 1] = ihi * kx + ihr * kz;
      B1[n2] = hr * mxx - hi * mzz;
      B1[n2 + 1] = hi * mxx + hr * mzz;
    }
    for (let f = 0; f < 4; f++) fft2(f);
    const od = c * 2 * NN * 4;
    const ov = od + NN * 4;
    for (let n = 0; n < NN; n++) {
      const n2 = n * 2;
      const d = od + n * 4;
      out[d] = half(A0[n2]); // Dx
      out[d + 1] = half(A1[n2]); // h
      out[d + 2] = half(A0[n2 + 1]); // Dz
      out[d + 3] = half(A1[n2 + 1]); // jxz
      const v = ov + n * 4;
      out[v] = half(B0[n2]); // sx
      out[v + 1] = half(B0[n2 + 1]); // sz
      out[v + 2] = half(B1[n2]); // jxx
      out[v + 3] = half(B1[n2 + 1]); // jzz
    }
  }
  (self as DedicatedWorkerGlobalScope).postMessage(
    { id, t, out, ms: performance.now() - t0 } satisfies FftResult,
    [out.buffer],
  );
}

self.onmessage = (ev: MessageEvent<FftRequest>) => {
  const m = ev.data;
  if (m.type === "init") {
    C = m.C;
    h0 = m.h0;
    kb = m.kb;
    more = Float32Array.from({ length: kb.length / 4 }, (_, i) =>
      inStorm(Math.hypot(kb[i * 4], kb[i * 4 + 1]) || 1),
    );
  } else if (C) {
    frame(m.id, m.t, m.rough, m.spare); // the page asks only when the last answer is in
  }
};
