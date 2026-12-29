#!/usr/bin/env node
// Synthesizes the layers for a bigger explosion into public/sfx (no samples, no ElevenLabs credits):
//   blast_crack_1..3   sharp detonation crack with a deep thump
//   blast_whoomp_1..2  fireball that swells in 0.2 s and is gone by about 1 s
//   blast_shock_1..2   shock front passing: low pressure sweep with dust
//   shatter_small_1..3 a few chunks of metal tearing apart
//   shatter_big_1..3   the ship turning to shards, then a long rain of fragments
// Usage: node scripts/make-blast-sounds.mjs
import { SR, TAU, rng, writeMp3 } from "./synth-lib.mjs";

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
const bandpass = (x, lo, hi) => highpass(lp2(x, hi), lo);

function softclip(x, k) {
  const d = Math.tanh(k);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(k * x[i]) / d;
}
function fadeEnd(x, sec) {
  const m = Math.round(sec * SR);
  for (let i = 0; i < m; i++) x[x.length - 1 - i] *= i / m;
}
/** Adds `src` into `out`, scaled, from time `at`. */
function mix(out, src, gain = 1, at = 0) {
  const o = Math.round(at * SR);
  for (let i = 0; i < src.length && o + i < out.length; i++)
    out[o + i] += src[i] * gain;
}
/** A sine whose pitch glides from f0 down to f1 with time constant tau. */
function sweep(n, f0, f1, tau, env) {
  const y = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t / tau))) / SR;
    y[i] = Math.sin(ph) * env(t);
  }
  return y;
}

function crack(r) {
  const n = len(1.5),
    out = len(1.5);
  const k = 0.85 + r() * 0.3;
  const hit = highpass(noise(n.length, r), 1200 * k).map(
    (v, i) =>
      v * Math.min(1, i / (0.0004 * SR)) * Math.exp((-(i / SR) * 62) / k),
  );
  mix(out, hit, 1.1);
  const slap = bandpass(noise(n.length, r), 500, 2400).map(
    (v, i) => v * Math.exp(-(i / SR) * 26),
  );
  mix(out, slap, 0.9, 0.014);
  mix(
    out,
    sweep(
      n.length,
      125 * k,
      36,
      0.07,
      (t) => Math.min(1, t / 0.003) * Math.exp(-t * 5.2),
    ),
    1.1,
  );
  const rumble = lp2(noise(n.length, r), 150).map(
    (v, i) => v * 7 * Math.exp(-(i / SR) * 2.4),
  );
  mix(out, rumble, 1);
  softclip(out, 1.7);
  fadeEnd(out, 0.08);
  return out;
}

function whoomp(r) {
  const T = 1.5,
    n = Math.round(T * SR);
  const env = (t) => smooth(t / 0.17) * Math.exp(-Math.max(0, t - 0.2) * 3.2);
  const fc = (t) =>
    t < 0.2
      ? 250 + 2350 * (t / 0.2) ** 1.5
      : 2600 * Math.exp(-(t - 0.2) * 3) + 150;
  const body = lowpass(lowpass(noise(n, r), fc), fc).map(
    (v, i) => v * 5 * env(i / SR),
  );
  const out = len(T);
  mix(out, body, 1);
  mix(
    out,
    sweep(n, 70, 34, 0.5, (t) => env(t)),
    0.55,
  );
  // the fire crackling as it burns off
  for (let t = 0.15; t < 1.1; t += 0.002) {
    if (r() > 0.14 * Math.exp(-t * 1.4)) continue;
    const click = noise(Math.round(0.003 * SR), r);
    mix(out, click, 0.5 * env(t) + 0.04, t);
  }
  softclip(out, 1.3);
  fadeEnd(out, 0.1);
  return out;
}

function shock(r) {
  const T = 2.4,
    n = Math.round(T * SR);
  const env = (t) => smooth(t / 0.4) * Math.exp(-Math.max(0, t - 0.4) * 1.8);
  const out = len(T);
  mix(
    out,
    lp2(noise(n, r), 90).map((v, i) => v * 9 * env(i / SR)),
    1,
  );
  mix(
    out,
    sweep(n, 52, 26, 0.9, (t) => env(t)),
    0.5,
  );
  const denv = (t) => smooth(t / 0.25) * Math.exp(-Math.max(0, t - 0.3) * 1.7);
  const dust = highpass(
    lowpass(noise(n, r), (t) => 400 + 1500 * Math.exp(-t * 1.6)),
    250,
  ).map((v, i) => v * 4 * denv(i / SR));
  mix(out, dust, 0.7);
  // grit blown along the ground
  for (let t = 0.1; t < 2; t += 0.002) {
    if (r() > 0.05 * denv(t) * 4) continue;
    mix(
      out,
      bandpass(noise(Math.round(0.004 * SR), r), 600, 4000),
      0.6 * denv(t),
      t,
    );
  }
  fadeEnd(out, 0.15);
  return out;
}

const RATIOS = [1, 2.32, 3.87, 6.1, 9.3];
/** One bit of metal being struck: a few inharmonic partials and a click. */
function ping(out, at, amp, f, decay, r) {
  const m = Math.round(Math.min(0.5, 6 / decay) * SR);
  const o = Math.round(at * SR);
  for (let k = 0; k < 4; k++) {
    const fk = f * RATIOS[k] * (0.97 + r() * 0.06);
    if (fk > 9000) break;
    const a = amp / (1 + k * 0.9);
    const dk = decay * (1 + k * 0.5);
    for (let i = 0; i < m && o + i < out.length; i++) {
      const t = i / SR;
      out[o + i] += Math.sin(TAU * fk * t) * Math.exp(-t * dk) * a;
    }
  }
  const c = Math.round(0.004 * SR);
  for (let i = 0; i < c && o + i < out.length; i++)
    out[o + i] += (r() * 2 - 1) * amp * 0.5 * (1 - i / c);
}

function shatterSmall(r) {
  const T = 1.3,
    out = len(T);
  mix(out, bandpass(noise(Math.round(0.12 * SR), r), 400, 3000), 0.8);
  mix(
    out,
    sweep(Math.round(0.3 * SR), 110, 55, 0.05, (t) => Math.exp(-t * 14)),
    0.5,
  );
  const hits = 5 + Math.floor(r() * 3);
  for (let h = 0; h < hits; h++) {
    const at = 0.02 + h * (0.06 + r() * 0.1);
    ping(
      out,
      at,
      (0.45 / (1 + h * 0.25)) * (0.7 + r() * 0.6),
      300 + r() * 1500,
      22 + r() * 30,
      r,
    );
  }
  fadeEnd(out, 0.1);
  return out;
}

function shatterBig(r) {
  const T = 3.6,
    out = len(T);
  mix(
    out,
    bandpass(noise(Math.round(0.5 * SR), r), 500, 4500).map(
      (v, i) => v * 1.6 * Math.exp(-(i / SR) * 9),
    ),
    0.9,
  );
  mix(
    out,
    sweep(Math.round(0.5 * SR), 90, 42, 0.08, (t) => Math.exp(-t * 8)),
    0.6,
  );
  // the ship coming apart: many pieces in the first moments
  for (let h = 0; h < 30; h++)
    ping(out, r() * 0.4, 0.25 + r() * 0.3, 250 + r() * 1800, 18 + r() * 30, r);
  // a few big chunks landing
  for (const t of [0.55, 0.95, 1.5, 2.1])
    ping(out, t + r() * 0.1, 0.35, 120 + r() * 200, 14 + r() * 10, r);
  // the long rain of small fragments, thinning out
  for (let t = 0.3; t < 3.3;) {
    const rate = 70 * Math.exp(-(t - 0.3) * 1.0) + 4;
    t += -Math.log(1 - r()) / rate;
    const fade = 0.35 + 0.65 * Math.exp(-(t - 0.3) / 1.4);
    ping(
      out,
      t,
      (0.04 + r() * 0.16) * fade,
      900 + r() * 5000,
      40 + r() * 60,
      r,
    );
  }
  fadeEnd(out, 0.2);
  return out;
}

const make = (name, fn, count, seed, peak) => {
  for (let v = 1; v <= count; v++)
    writeMp3(`${name}_${v}`, fn(rng(seed + v * 977)), peak);
};
make("blast_crack", crack, 3, 11, 0.6);
make("blast_whoomp", whoomp, 2, 23, 0.6);
make("blast_shock", shock, 2, 37, 0.7);
make("shatter_small", shatterSmall, 3, 41, 0.7);
make("shatter_big", shatterBig, 3, 53, 0.7);
