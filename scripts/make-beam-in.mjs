#!/usr/bin/env node
// Synthesizes public/sfx/beam_in.mp3: a soft rising shimmer with sparkles that settles into a glassy chord (~1.6 s).
// Original sound, no samples and no ElevenLabs credits. Needs `ffmpeg` on the PATH. Usage: node scripts/make-beam-in.mjs
import { SR, writeMp3 } from "./synth-lib.mjs";

const DUR = 1.6,
  N = Math.round(SR * DUR);
const out = new Float32Array(N);

// Small seeded random so the file is the same on every run.
let seed = 20261220;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

// Rising voices: each glides upward, wobbles in volume, and comes in a little later than the one before.
const VOICES = 16;
for (let v = 0; v < VOICES; v++) {
  const start = (v / VOICES) * 0.7;
  const f0 = 330 * 2 ** ((v * 7) / 12 / 2.4); // fanned over about three octaves
  const f1 = f0 * 1.5; // each glides up a fifth
  const trem = 7 + rnd() * 8;
  const ph = rnd() * 6.283;
  let phase = rnd() * 6.283;
  for (let i = Math.floor(start * SR); i < N; i++) {
    const t = i / SR - start;
    const k = Math.min(1, t / 0.9);
    const f = f0 + (f1 - f0) * k * k;
    phase += (6.283185 * f) / SR;
    const env =
      Math.min(1, t / 0.25) *
      Math.exp(-Math.max(0, t - 0.7) * 3.2) *
      (0.6 + 0.4 * Math.sin(6.283185 * trem * t + ph));
    out[i] += Math.sin(phase) * env * 0.05;
  }
}

// Sparkles: short bright pings, more of them as it rises.
for (let s = 0; s < 46; s++) {
  const at = 0.05 + Math.pow(rnd(), 0.8) * 1.15;
  const f = 1800 + rnd() * 4200;
  const len = 0.05 + rnd() * 0.09;
  const amp = (0.05 + rnd() * 0.07) * (0.5 + at / 1.2);
  for (let i = 0; i < len * SR; i++) {
    const j = Math.floor(at * SR) + i;
    if (j >= N) break;
    const t = i / SR;
    out[j] +=
      Math.sin(6.283185 * f * t) *
      Math.min(1, t / 0.004) *
      Math.exp(-t * 55) *
      amp;
  }
}

// Settling chord: the shimmer ends on a soft open fifth with an octave, quick bloom and a gentle tail.
for (const [f, a] of [
  [659.25, 0.1],
  [987.77, 0.08],
  [1318.5, 0.05],
]) {
  for (let i = Math.floor(0.95 * SR); i < N; i++) {
    const t = i / SR - 0.95;
    out[i] +=
      Math.sin(6.283185 * f * t) *
      Math.min(1, t / 0.04) *
      Math.exp(-t * 4.5) *
      a;
  }
}

// Overall fade in and out; writeMp3 brings it to a gentle peak.
for (let i = 0; i < N; i++) {
  const t = i / SR;
  out[i] *= Math.min(1, t / 0.06) * Math.min(1, (DUR - t) / 0.12);
}
writeMp3("beam_in", out, 0.8);
