// The near ocean's wave spectrum (CPU), shared by the page (nearOcean.ts) and the FFT worker (nearOceanFftWorker.ts).
export const N = 128; // FFT size per cascade
export const LOGN = 7;
export const LOOP = 600; // s: frequencies are quantised so the waves loop (float time)

// Sea state: a moderate breeze over a long fetch, plus an older swell.
export const SEA = {
  wind: 8,
  windDir: 0.6,
  fetch: 120_000,
  gamma: 3.3,
  swellHs: 1.0,
  swellDir: 0.25,
  swellLength: 140,
  swellSpread: 48,
  choppy: 1.1,
};

// ---- Spectrum (CPU; port of web-ocean's SIM_INIT) -------------------------------------------
export const GRAV = 9.81;
const SURF = 7.4e-5;
const omegaOf = (k: number) => Math.sqrt(GRAV * k + SURF * k * k * k);
const dOmegaOf = (k: number) => (GRAV + 3 * SURF * k * k) / (2 * omegaOf(k));
const wrapAngle = (a: number) =>
  a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
function jonswap(w: number, wp: number, alpha: number, gamma: number) {
  const sigma = w <= wp ? 0.07 : 0.09;
  const d = (w - wp) / (sigma * wp);
  const r = Math.exp(-0.5 * d * d);
  const q = wp / w;
  const q2 = q * q;
  return (
    ((alpha * GRAV * GRAV) / w ** 5) * Math.exp(-1.25 * q2 * q2) * gamma ** r
  );
}
function donelanBanner(theta: number, w: number, wp: number) {
  const ratio = w / wp;
  const beta =
    ratio < 0.95
      ? 2.61 * ratio ** 1.3
      : ratio < 1.6
        ? 2.28 * ratio ** -1.3
        : 10 ** (-0.4 + 0.8393 * Math.exp(-0.567 * Math.log(ratio * ratio)));
  const sh = 1 / Math.cosh(Math.max(-20, Math.min(20, beta * theta)));
  return (beta / (2 * Math.tanh(beta * Math.PI))) * sh * sh;
}
const cosSpread = (theta: number, s: number) =>
  (Math.sqrt(s + 0.25) / (2 * Math.sqrt(Math.PI))) *
  Math.abs(Math.cos(theta * 0.5)) ** (2 * s);
function spectrum(kx: number, kz: number) {
  const kl = Math.hypot(kx, kz);
  const w = omegaOf(kl);
  const theta = Math.atan2(kz, kx);
  const U = SEA.wind;
  const F = SEA.fetch;
  const alpha = 0.076 * ((U * U) / (F * GRAV)) ** 0.22;
  const wp = 22 * ((GRAV * GRAV) / (U * F)) ** (1 / 3);
  let S =
    jonswap(w, wp, alpha, SEA.gamma) *
    donelanBanner(wrapAngle(theta - SEA.windDir), w, wp);
  const ws = Math.sqrt((GRAV * 2 * Math.PI) / SEA.swellLength);
  const gs = 6;
  const hs4 = SEA.swellHs * 0.25;
  const alphaS =
    ((hs4 * hs4 * 5 * ws ** 4) / (GRAV * GRAV)) * (1 - 0.287 * Math.log(gs));
  S +=
    jonswap(w, ws, alphaS, gs) *
    cosSpread(wrapAngle(theta - SEA.swellDir), SEA.swellSpread);
  S *= Math.exp(-kl * kl * 0.0012 * 0.0012);
  return (S * dOmegaOf(kl)) / kl;
}
function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** h0 per element (h0(k), conj h0(-k)), wave data (kx, kz, quantised ω, 1/|k|), slope variance per cascade. */
export function buildSpectrum(Ls: number[]) {
  const C = Ls.length;
  const NN = N * N;
  const total = C * NN;
  const rnd = mulberry(1337);
  const g = new Float32Array(total * 2);
  for (let i = 0; i < total; i++) {
    const u1 = Math.max(1e-7, rnd());
    const u2 = rnd();
    const r = Math.sqrt(-2 * Math.log(u1));
    g[i * 2] = r * Math.cos(2 * Math.PI * u2);
    g[i * 2 + 1] = r * Math.sin(2 * Math.PI * u2);
  }
  const kMin: number[] = [];
  const kMax: number[] = [];
  for (let c = 0; c < C; c++) {
    kMin[c] = c === 0 ? Math.PI / Ls[0] : kMax[c - 1];
    kMax[c] =
      c < C - 1
        ? (2 * Math.PI * 6) / Ls[c + 1]
        : ((Math.PI * N) / Ls[c]) * 0.98;
  }
  const w0 = (2 * Math.PI) / LOOP;
  const h0 = new Float32Array(total * 4);
  const kb = new Float32Array(total * 4);
  const sigma2 = new Array<number>(C).fill(0);
  for (let c = 0; c < C; c++) {
    const L = Ls[c];
    const dk = (2 * Math.PI) / L;
    const amp = (kx: number, kz: number) => {
      const kl = Math.hypot(kx, kz);
      if (kl < 1e-5 || kl < kMin[c] || kl >= kMax[c]) return 0;
      return Math.sqrt(Math.max(spectrum(kx, kz), 0)) * dk * 0.5;
    };
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const nx = x >= N / 2 ? x - N : x;
        const ny = y >= N / 2 ? y - N : y;
        const kx = nx * dk;
        const kz = ny * dk;
        const kl = Math.hypot(kx, kz);
        const i = (c * N + y) * N + x;
        const m = (c * N + ((N - y) % N)) * N + ((N - x) % N);
        const a = amp(kx, kz);
        const b = amp(-kx, -kz);
        const ar = g[i * 2] * a;
        const ai = g[i * 2 + 1] * a;
        const br = g[m * 2] * b;
        const bi = g[m * 2 + 1] * b;
        h0.set([ar, ai, br, -bi], i * 4);
        kb.set(
          [kx, kz, Math.floor(omegaOf(kl) / w0) * w0, kl > 1e-5 ? 1 / kl : 0],
          i * 4,
        );
        sigma2[c] += 0.5 * kl * kl * (ar * ar + ai * ai + br * br + bi * bi);
      }
    }
  }
  return { h0, kb, sigma2 };
}

/**
 * A few dozen sinusoids standing in for the spectrum, for WebGL (a sum of Gerstner waves in the vertex shader).
 * `counts` is how many components per band, bands being wavelength ranges from long swell down to ripples; each band's
 * energy is the integral of the same spectrum, split evenly over its components, whose directions sit at quantiles of
 * the spectrum's angular spread at that wavelength. Wave vectors are whole multiples of 2π/tile, so the sum repeats
 * every `tile` metres, and ω is quantised like the FFT's so it loops every LOOP seconds.
 * A: (kx, kz, ω, amplitude) · B: (phase, |k|, wavelength, slope variance 0.5 k² a²).
 */
export const WAVE_BANDS = [400, 90, 30, 10, 3.5, 1.5]; // wavelength edges (m)
export function pickWaves(counts: number[], tile: number) {
  const rnd = mulberry(4242);
  const dk = (2 * Math.PI) / tile;
  const w0 = (2 * Math.PI) / LOOP;
  const A: number[][] = [];
  const B: number[][] = [];
  const NA = 72;
  const dth = (2 * Math.PI) / NA;
  const angular = (k: number) => {
    const e: number[] = [];
    for (let j = 0; j < NA; j++) {
      const th = -Math.PI + (j + 0.5) * dth;
      e.push(Math.max(0, spectrum(k * Math.cos(th), k * Math.sin(th))));
    }
    return e;
  };
  counts.forEach((n, b) => {
    const k0 = (2 * Math.PI) / WAVE_BANDS[b];
    const k1 = (2 * Math.PI) / WAVE_BANDS[b + 1];
    let sigma2 = 0;
    const KB = 16;
    for (let i = 0; i < KB; i++) {
      const ka = k0 * (k1 / k0) ** (i / KB);
      const kb = k0 * (k1 / k0) ** ((i + 1) / KB);
      const km = Math.sqrt(ka * kb);
      sigma2 += angular(km).reduce((s, v) => s + v, 0) * dth * km * (kb - ka);
    }
    const amp = Math.sqrt((2 * sigma2) / n) * 1.3; // a little livelier than the spectrum's own height
    // Shuffled pairing of wavelength and direction quantile, so long waves are not all on one side.
    const order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let i = 0; i < n; i++) {
      const k = k0 * (k1 / k0) ** ((i + 0.2 + rnd() * 0.6) / n);
      const e = angular(k);
      const total = e.reduce((s, v) => s + v, 0);
      const q = ((order[i] + 0.2 + rnd() * 0.6) / n) * total;
      let acc = 0;
      let j = 0;
      for (; j < NA - 1; j++) {
        acc += e[j];
        if (acc >= q) break;
      }
      const th = -Math.PI + (j + rnd()) * dth;
      let ix = Math.round((k * Math.cos(th)) / dk);
      const iz = Math.round((k * Math.sin(th)) / dk);
      if (!ix && !iz) ix = 1;
      const kx = ix * dk;
      const kz = iz * dk;
      const kl = Math.hypot(kx, kz);
      const w = Math.max(1, Math.floor(omegaOf(kl) / w0)) * w0;
      A.push([kx, kz, w, amp]);
      B.push([
        rnd() * 2 * Math.PI,
        kl,
        (2 * Math.PI) / kl,
        0.5 * kl * kl * amp * amp,
      ]);
    }
  });
  // Slope variance of everything shorter than the shortest band, down to the FFT's finest texel: roughness only.
  let tail = 0;
  const kEnd = (2 * Math.PI) / 0.36;
  const kS = (2 * Math.PI) / WAVE_BANDS[WAVE_BANDS.length - 1];
  for (let i = 0; i < 16; i++) {
    const ka = kS * (kEnd / kS) ** (i / 16);
    const kb = kS * (kEnd / kS) ** ((i + 1) / 16);
    const km = Math.sqrt(ka * kb);
    tail +=
      angular(km).reduce((s, v) => s + v, 0) *
      dth *
      km *
      (kb - ka) *
      km *
      km *
      0.5;
  }
  return { A, B, tail };
}

/** Shorter waves than this (m) don't move a ship. */
const SHORTEST = 4;
/** The waves that lift ships, for the sim (sim/float.ts): [kx, kz, ω, height, phase], the highest `n` of a spectrum. Together they are the surface that is drawn, but for its ripples. */
export function highest(h0: Float32Array, kb: Float32Array, n = 1500) {
  const all: number[][] = [];
  for (let i = 0; i < h0.length; i += 4) {
    const a = 2 * Math.hypot(h0[i], h0[i + 1]);
    const k = Math.hypot(kb[i], kb[i + 1]);
    if (a > 0 && k < (2 * Math.PI) / SHORTEST)
      all.push([kb[i], kb[i + 1], kb[i + 2], a, Math.atan2(h0[i + 1], h0[i])]);
  }
  return all.sort((a, b) => b[3] - a[3]).slice(0, n);
}
