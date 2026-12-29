/// <reference lib="webworker" />
import { noise3, smooth } from "../terrain/height";

// Bakes the galaxy band as an equirectangular map in galactic coordinates (u: longitude,
// v: latitude), linear RGB as half floats. Structure: a gaussian band that thickens toward the
// core, broken into clumpy star clouds by fbm, cut by dark ridged dust lanes along the plane.

const toHalf = (() => {
  const f = new Float32Array(1);
  const i = new Uint32Array(f.buffer);
  return (v: number) => {
    f[0] = v;
    const x = i[0];
    const e = ((x >>> 23) & 0xff) - 127 + 15;
    const m = x & 0x7fffff;
    const s = (x >>> 16) & 0x8000;
    if (e <= 0) return s;
    if (e >= 31) return s | 0x7c00;
    return s | (e << 10) | (m >>> 13);
  };
})();

const fbm = (x: number, y: number, z: number, oct: number) => {
  let a = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < oct; o++) {
    a += amp * noise3(x * f, y * f, z * f);
    f *= 2.03;
    amp *= 0.5;
  }
  return a;
};
const ridged = (x: number, y: number, z: number, oct: number) => {
  let a = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < oct; o++) {
    const n = 1 - Math.abs(noise3(x * f + 11, y * f, z * f - 7));
    a += amp * n * n;
    f *= 2.1;
    amp *= 0.5;
  }
  return a;
};

// Nebulae (not realistic, just pretty): faint wispy clouds of violet and green-teal, a few
// scattered over the sky. One shared wisp field, shaped per patch by a soft angular falloff.
const NEBULAE = (() => {
  let seed = 4242;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const list: { x: number; y: number; z: number; r: number; I: number }[] = [];
  for (let n = 0; n < 11; n++) {
    const lon = rnd() * 2 * Math.PI;
    const lat = Math.asin(rnd() * 2 - 1) * 0.8;
    list.push({
      x: Math.cos(lat) * Math.cos(lon),
      y: Math.sin(lat),
      z: Math.cos(lat) * Math.sin(lon),
      r: 0.18 + rnd() * 0.42,
      I: 0.5 + rnd() * 0.8,
    });
  }
  return list;
})();
const VIOLET = [0.55, 0.22, 0.8];
const TEAL = [0.12, 0.62, 0.42];
const ROSE = [0.75, 0.2, 0.42];

self.onmessage = (ev: MessageEvent<{ W: number; H: number }>) => {
  const { W, H } = ev.data;
  const out = new Uint16Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    const lat = (0.5 - (j + 0.5) / H) * Math.PI;
    const cb = Math.cos(lat);
    const sb = Math.sin(lat);
    for (let i = 0; i < W; i++) {
      const lon = ((i + 0.5) / W) * 2 * Math.PI - Math.PI; // 0 = galactic centre
      const x = cb * Math.cos(lon);
      const y = sb;
      const z = cb * Math.sin(lon);
      // Core proximity: 1 at the centre, 0 on the far side.
      const core =
        Math.max(0, Math.cos(lon)) ** 3 * Math.exp(-((lat / 0.2) ** 2));
      const width = 0.06 + 0.07 * Math.max(0, Math.cos(lon)) ** 2; // rad, band half-thickness
      const band = Math.exp(-((lat / width) ** 2));
      const halo = Math.exp(-((lat / (width * 2.5)) ** 2)) * 0.07;
      const clouds = smooth(-0.35, 0.55, fbm(x * 3.2, y * 3.2, z * 3.2, 6));
      const grain = 0.75 + 0.5 * fbm(x * 24, y * 24, z * 24, 3);
      let I =
        (band * (0.35 + 0.9 * clouds) * grain + halo) * (0.55 + 1.6 * core);
      const plain = 0.13; // rad: how thick the band is from the middle, all the way round
      const round =
        Math.exp(-((lat / plain) ** 2)) * (0.35 + 0.9 * clouds) * grain +
        Math.exp(-((lat / (plain * 2.5)) ** 2)) * 0.07;
      // Dust lanes: dark filaments hugging the plane, strongest toward the core.
      const lane = ridged(x * 5, y * 9, z * 5, 4);
      const dustBand = Math.exp(
        -(((lat - 0.015 * Math.sin(lon * 3)) / (width * 0.45)) ** 2),
      );
      I *=
        1 -
        0.85 *
          dustBand *
          smooth(0.35, 0.75, lane) *
          (0.5 + 0.5 * Math.max(0, Math.cos(lon)));
      // The same clouds seen from the middle of it all: as bright whichever way one looks.
      const even =
        round *
        1.1 *
        (1 -
          0.6 *
            Math.exp(-((lat / (plain * 0.45)) ** 2)) *
            smooth(0.35, 0.75, lane));
      // Colour: warm old stars at the core, bluish young star clouds out along the arms.
      const warm = Math.min(1, core * 1.6 + 0.15);
      const r = 0.7 + 0.3 * warm;
      const g = 0.74 + 0.14 * warm;
      const b = 0.9 - 0.2 * warm;
      const k = (j * W + i) * 4;
      const s = 0.045;
      let R = I * r * s;
      let G = I * g * s;
      let B = I * b * s;
      // Nebulae: patch weight, then wisps (soft fbm) laced with brighter filaments (ridged).
      let wPatch = 0;
      for (const n of NEBULAE) {
        const c = x * n.x + y * n.y + z * n.z;
        if (c < 0.5) continue;
        const ang = Math.acos(Math.min(1, c));
        wPatch += n.I * Math.exp(-((ang / n.r) ** 2));
      }
      if (wPatch > 0.01) {
        const wisp = smooth(
          -0.15,
          0.6,
          fbm(x * 4.5 + 3, y * 4.5, z * 4.5 - 5, 5),
        );
        const fil = ridged(x * 7 - 2, y * 7 + 4, z * 7, 4);
        const neb = wPatch * wisp * (0.45 + 1.2 * fil * fil) * 0.022;
        // Hue drifts across each cloud: violet ↔ teal, with a little rose.
        const hue = smooth(
          -0.3,
          0.3,
          fbm(x * 1.6 - 9, y * 1.6 + 2, z * 1.6, 3),
        );
        const rose =
          smooth(0.25, 0.6, fbm(x * 2.2 + 5, y * 2.2, z * 2.2 + 8, 2)) * 0.5;
        for (let ch = 0; ch < 3; ch++) {
          const col =
            (VIOLET[ch] * (1 - hue) + TEAL[ch] * hue) * (1 - rose) +
            ROSE[ch] * rose;
          if (ch === 0) R += neb * col;
          else if (ch === 1) G += neb * col;
          else B += neb * col;
        }
      }
      // (Alpha: how many times as bright it is seen from there.)
      const more = (even - I) * s;
      const all = (R + G + B) / 3;
      out[k] = toHalf(R);
      out[k + 1] = toHalf(G);
      out[k + 2] = toHalf(B);
      out[k + 3] = toHalf(
        Math.min(12, Math.max(0, 1 + more / Math.max(all, 1e-5))),
      );
    }
  }
  (self as unknown as Worker).postMessage(out, [out.buffer]);
};
