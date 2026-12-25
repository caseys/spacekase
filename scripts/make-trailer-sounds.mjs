#!/usr/bin/env node
// Synthesizes the sounds the trailer's cut needs beyond the game's own (no samples, no credits). They are for the
// trailer only, so they go in the folder you give, not into public/sfx:
//   trailer_whoosh_1/2  a cut: a swish rising or falling, 0.8 s
//   trailer_riser       4 s of rising noise and pitch that stops dead, for a hit to land on
//   trailer_hit         a deep impact with a short airy tail, 2.6 s
//   trailer_sting       the end card: a dark E minor swell with a few high pings, 4.5 s
// Usage: node scripts/make-trailer-sounds.mjs <folder>
import { SR, TAU, rng, writeMp3 } from "./synth-lib.mjs";

const out = process.argv[2];
if (!out) throw new Error("Say which folder to put the sounds in");
const len = (s) => new Float32Array(Math.round(s * SR));
const noise = (n, r) => Float32Array.from({ length: n }, () => r() * 2 - 1);
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** One-pole low-pass; fc may change over time, as fc(t). */
function lowpass(x, fc) {
  const y = new Float32Array(x.length);
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const f = typeof fc === "function" ? fc(i / SR) : fc;
    s += (1 - Math.exp((-TAU * f) / SR)) * (x[i] - s);
    y[i] = s;
  }
  return y;
}
const lp2 = (x, fc) => lowpass(lowpass(x, fc), fc);
const highpass = (x, fc) => {
  const l = lowpass(x, fc);
  return x.map((v, i) => v - l[i]);
};
function softclip(x, k) {
  const d = Math.tanh(k);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(k * x[i]) / d;
}
function fadeEnd(x, sec) {
  const m = Math.round(sec * SR);
  for (let i = 0; i < m; i++) x[x.length - 1 - i] *= i / m;
}

function whoosh(r, up) {
  const secs = 0.8,
    x = noise(len(secs).length, r),
    [a, b] = up ? [450, 4200] : [4200, 600],
    y = highpass(
      lp2(x, (t) => a * Math.pow(b / a, t / secs)),
      220,
    );
  for (let i = 0; i < y.length; i++) {
    const t = i / SR;
    y[i] *= smooth(t / 0.35) * (1 - smooth((t - 0.35) / 0.45));
  }
  return y;
}

function riser(r) {
  const secs = 4,
    n = len(secs).length,
    air = lp2(noise(n, r), (t) => 300 * Math.pow(24, t / secs)),
    y = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR,
      k = t / secs,
      f = 180 * Math.pow(8, k);
    ph += (TAU * f) / SR;
    const saw = ((ph / TAU) % 1) * 2 - 1,
      trem = 1 + 0.5 * Math.sin(TAU * (6 + 12 * k) * t);
    y[i] = (air[i] * 1.2 + saw * 0.25) * k * k * trem;
  }
  fadeEnd(y, 0.008);
  return y;
}

function hit(r) {
  const n = len(2.6).length,
    y = new Float32Array(n),
    body = noise(n, r),
    boom = lowpass(body, 400),
    tail = lowpass(noise(n, r), 2500),
    click = highpass(noise(n, r), 1500);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += (TAU * (38 + 82 * Math.exp(-t / 0.09))) / SR;
    y[i] =
      Math.sin(ph) * Math.exp(-t / 0.5) +
      boom[i] * 2.4 * Math.exp(-t / 0.5) +
      click[i] * 0.5 * Math.exp(-t / 0.025) +
      tail[i] * 0.4 * Math.exp(-t / 0.9);
  }
  softclip(y, 1.5);
  fadeEnd(y, 0.4);
  return y;
}

function sting(r) {
  const n = len(4.5).length,
    y = new Float32Array(n);
  for (const [f, amp] of [
    [82.41, 0.9],
    [123.47, 0.5],
    [164.81, 0.45],
    [196, 0.3],
  ])
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      y[i] +=
        amp * Math.sin(TAU * f * t) * smooth(t / 0.8) * Math.exp(-t / 1.9);
    }
  for (const [f, at, amp] of [
    [659.25, 0, 0.3],
    [987.77, 0.12, 0.24],
    [1318.5, 0.26, 0.2],
  ])
    for (let i = Math.round(at * SR); i < n; i++) {
      const t = i / SR - at,
        a = Math.min(1, t / 0.004);
      y[i] += amp * a * Math.sin(TAU * f * t) * Math.exp(-t / 1.4);
    }
  const air = highpass(noise(n, r), 4000);
  for (let i = 0; i < n; i++)
    y[i] += air[i] * 0.05 * smooth(i / SR / 0.6) * Math.exp(-i / SR / 1.5);
  fadeEnd(y, 0.5);
  return y;
}

writeMp3("trailer_whoosh_1", whoosh(rng(101), true), 0.8, out);
writeMp3("trailer_whoosh_2", whoosh(rng(102), false), 0.8, out);
writeMp3("trailer_riser", riser(rng(103)), 0.8, out);
writeMp3("trailer_hit", hit(rng(104)), 0.75, out);
writeMp3("trailer_sting", sting(rng(105)), 0.7, out);
