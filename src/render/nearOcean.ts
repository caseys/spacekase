// Close-range ocean: Tessendorf FFT waves on a camera-centred displaced grid, only near the sea.
//
// The wave spectrum (JONSWAP wind sea + swell, Donelan-Banner spreading), the per-frame spectrum
// evolution with choppy displacement and Jacobian terms, and the slope-variance (LEAN) roughness
// follow web-ocean by Maksymilian Dendura (https://github.com/noniv/web-ocean), ported from its
// WGSL to TypeScript / three.js TSL:
//
//   MIT License — Copyright (c) 2026 Maksymilian Dendura
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
//   and associated documentation files (the "Software"), to deal in the Software without
//   restriction, including without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
//   Software is furnished to do so, subject to the following conditions: The above copyright
//   notice and this permission notice shall be included in all copies or substantial portions of
//   the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
//   PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
//   LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
//   DEALINGS IN THE SOFTWARE.
//
// Differences: 2–3 cascades of 128² (not 6 × 256²), the spectrum is built on the CPU, the FFT is
// a Stockham radix-2 in plain compute passes (no shared memory), there are no persistent foam maps
// (whitecaps come straight from the Jacobian), and unresolved cascades fade into the roughness
// analytically instead of through mip chains. Far out the surface hands over to the terrain's own
// water shading (terrain.ts waterLook), which sinks under this patch so the two never z-fight.

import type { Waves } from "../sim/float";
import { worldsName } from "../sim/added";
import { hasBeaches } from "../terrain/height";
import { pictureFor } from "../terrain/pictures";
import * as THREE from "three/webgpu";
import {
  bool,
  clamp,
  color,
  cos,
  dFdx,
  dFdy,
  float,
  Fn,
  fwidth,
  instanceIndex,
  instancedArray,
  max,
  mix,
  normalize,
  positionGeometry,
  positionView,
  pow,
  sin,
  smoothstep,
  sqrt,
  texture,
  textureStore,
  time,
  transformNormalToView,
  uniform,
  uniformArray,
  uvec2,
  varying,
  vec2,
  vec3,
  vec4,
  positionWorld,
} from "three/tsl";
import { noCrewShadow } from "./crewShadow";
import { VIVID, strongly } from "./vivid";
import { groundLit, pointShine, pointTint } from "./sharedLights";
import { broad, pixelSize } from "./groundNoise";
import {
  SHORE,
  TIDE_PERIOD,
  TIDE_RANGE,
  BED,
  foamLace,
  overSand,
  shelfDepth,
  shoreAt,
  surfHeight,
  vnoise,
} from "./shore";
import {
  OCEAN_HOLE,
  waterSpec,
  glintColor,
  livingLight,
  nightGlow,
  overReef,
  seabed,
  waterColor,
  waterLook,
  seaIce,
  polarIce,
  waterRoughness,
  openSea,
  waterSkyLight,
} from "./terrain";
import { Q } from "../quality";
import { bodyPos, spin, type Body } from "../sim/bodies";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "../sim/vec";
import type { Ripple } from "./splash";
import type { BakeRequest, BakeResult } from "./nearOceanWorker";

type Node = any;

import {
  GRAV,
  LOGN,
  LOOP,
  N,
  SEA,
  buildSpectrum,
  highest,
  pickWaves,
} from "./oceanSpectrum";
import type { FftRequest, FftResult } from "./nearOceanFftWorker";
import { vrStep } from "./vrLog";
import { atBody, fixedToWorld } from "../sim/axis";
import { skies } from "../sim/weather";
import { quatOf } from "./turn";

/** Patch sizes per cascade count. Uneven ratios, so the tiles never line up into a visible repeat. */
const CASC_L: Record<number, number[]> = { 2: [500, 47], 3: [611, 127, 23.3] };
/** Radius of the near ocean (m); beyond it the terrain's water takes over. */
export const OCEAN_RADIUS = 3000;
const SHORE_ALT = 6000; // above this the beaches have no waves either
const MAX_ALT = 3000; // above this the near ocean is off (and costs nothing)
const SINK = 3; // terrain water under the patch sinks this far (m)
const BAKE_N = 256;
const BAKE_SIZE = 2 * (OCEAN_RADIUS + 1500);
const BAKE_MOVE = 1200;
const REANCHOR = 30_000; // m from the chart anchor before it moves (one-frame pattern pop)
/** WebGL: the waves are a sum of Gerstner components in the vertex shader (no worker, no textures). `?oceanfft` brings the worker's FFT back. */
const WANT_FFT = new URLSearchParams(location.search).has("oceanfft");
const SUM_TILE = 1024; // m: the sum repeats this far, so the chart offset is wrapped to it (float-safe phases)
/** Components per wavelength band (see WAVE_BANDS) at the two ocean qualities: 16 and 12. */
const SUM_COUNTS: Record<number, number[]> = {
  2: [1, 2, 3, 3, 3],
  3: [2, 3, 4, 4, 3],
};

// ---- GPU simulation ---------------------------------------------------------------------------
const cmul = (a: Node, b: Node) =>
  vec2(a.x.mul(b.x).sub(a.y.mul(b.y)), a.x.mul(b.y).add(a.y.mul(b.x)));
const mulI = (a: Node) => vec2(a.y.negate(), a.x);

const spectra = new Map<string, ReturnType<typeof reckon>>();
const reckon = (L: number[]) => {
  const s = buildSpectrum(L);
  return { ...s, high: highest(s.h0, s.kb) };
};
/** Every sea has the same waves, and to work them out takes 13 ms. */
function spectrumOf(L: number[]) {
  const key = L.join();
  let s = spectra.get(key);
  if (!s) {
    spectra.clear(); // (1.5 MB each: another is only asked for as the quality changes)
    spectra.set(key, (s = reckon(L)));
  }
  return s;
}

class Sim {
  readonly disp: THREE.Texture[] = []; // (Dx, h, Dz, jxz)
  readonly deriv: THREE.Texture[] = []; // (sx, sz, jxx, jzz)
  /** WebGL fallback only: a second texture of each; the surface blends the two by uBlend. */
  readonly dispB: THREE.DataTexture[] = [];
  readonly derivB: THREE.DataTexture[] = [];
  readonly uBlend = uniform(0);
  readonly nodes: Node[] = [];
  readonly uTime = uniform(0);
  /** How bad the weather is, 0..1 (inStorm). */
  readonly uRough = uniform(0);
  readonly sigma2: number[];
  /** Its waves as the sim needs them, to lift ships. */
  readonly high: number[][];
  worker: Worker | null = null;
  /** WebGL default: a sum of waves (A: kx, kz, ω, amplitude; B: phase, |k|, wavelength, slope variance) instead of textures. */
  readonly sum: { A: Node; B: Node; n: number; tail: number } | null = null;

  /** A texture of the waves at uv: on WebGPU as written by the compute passes, on WebGL the blend of the two uploaded frames. */
  tex(kind: "disp" | "deriv", c: number, uv: Node, lod = false): Node {
    const cur = kind === "disp" ? this.disp[c] : this.deriv[c];
    const a = texture(cur, uv);
    if (!this.worker) return lod ? a.level(float(0)) : a;
    const other = kind === "disp" ? this.dispB[c] : this.derivB[c];
    const b = texture(other, uv);
    return mix(
      lod ? a.level(float(0)) : a,
      lod ? b.level(float(0)) : b,
      this.uBlend,
    );
  }

  /** How many times its usual height a wave of this length has in the weather there is (inStorm). */
  higher(length: Node): Node {
    return smoothstep(12, 50, length).mul(0.9).add(0.3).mul(this.uRough).add(1);
  }

  constructor(
    readonly L: number[],
    mode: "gpu" | "fft" | "sum" = "gpu",
  ) {
    const cpu = mode === "fft";
    const C = L.length;
    const NN = N * N;
    const total = C * NN;
    if (mode === "sum") {
      const w = pickWaves(SUM_COUNTS[C], SUM_TILE);
      const v4 = (a: number[][]) =>
        uniformArray(
          a.map((r) => new THREE.Vector4(r[0], r[1], r[2], r[3])),
          "vec4",
        );
      this.sum = { A: v4(w.A), B: v4(w.B), n: w.A.length, tail: w.tail };
      this.sigma2 = [];
      this.high = w.A.map((a, i) => [...a, w.B[i][0]]);
      return;
    }
    const { sigma2, high, ...sea } = spectrumOf(L);
    // (the worker takes them away with it)
    const [h0, kb] = [sea.h0, sea.kb].map((x) => (cpu ? x.slice() : x));
    this.sigma2 = sigma2;
    this.high = high;
    if (cpu) {
      // No compute passes (WebGL): a worker does the spectrum and the FFTs, the page uploads half-float frames.
      const mk = () => {
        const t = new THREE.DataTexture(
          new Uint16Array(NN * 4),
          N,
          N,
          THREE.RGBAFormat,
          THREE.HalfFloatType,
        );
        t.magFilter = t.minFilter = THREE.LinearFilter;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.generateMipmaps = false;
        t.needsUpdate = true;
        return t;
      };
      for (let c = 0; c < C; c++) {
        this.disp.push(mk());
        this.deriv.push(mk());
        this.dispB.push(mk());
        this.derivB.push(mk());
      }
      this.worker = new Worker(
        new URL("./nearOceanFftWorker.ts", import.meta.url),
        { type: "module" },
      );
      this.worker.postMessage(
        { type: "init", C, h0, kb } satisfies FftRequest,
        [h0.buffer, kb.buffer],
      );
      return;
    }
    const h0B = instancedArray(h0, "vec4");
    const kB = instancedArray(kb, "vec4");
    const A = [instancedArray(total, "vec4"), instancedArray(total, "vec4")];
    const B = [instancedArray(total, "vec4"), instancedArray(total, "vec4")];
    const chop = float(SEA.choppy);
    this.buffers = [h0B, kB, ...A, ...B].map((b) => b.value);

    // h(k,t) = h0(k) e^{-iwt} + conj(h0(-k)) e^{iwt}; displacement, slopes and Jacobian terms,
    // two real fields packed per complex number.
    this.nodes.push(
      Fn(() => {
        const i = instanceIndex;
        const kv = kB.element(i).toVar();
        const H0 = h0B.element(i).toVar();
        const ph = kv.z.mul(this.uTime);
        const e = vec2(cos(ph), sin(ph))
          .mul(this.higher(float(2 * Math.PI).mul(kv.w)))
          .toVar();
        const h = cmul(H0.xy, vec2(e.x, e.y.negate()))
          .add(cmul(H0.zw, e))
          .toVar();
        const ih = mulI(h).toVar();
        const kx = kv.x;
        const kz = kv.y;
        const ik = kv.w;
        const Dx = ih.mul(chop.mul(kx).mul(ik));
        const Dz = ih.mul(chop.mul(kz).mul(ik));
        const jxz = h.mul(chop.mul(kx).mul(kz).mul(ik).negate());
        const jxx = h.mul(chop.mul(kx).mul(kx).mul(ik).negate());
        const jzz = h.mul(chop.mul(kz).mul(kz).mul(ik).negate());
        A[0].element(i).assign(vec4(Dx.add(mulI(Dz)), h.add(mulI(jxz))));
        B[0]
          .element(i)
          .assign(vec4(ih.mul(kx).add(mulI(ih.mul(kz))), jxx.add(mulI(jzz))));
      })().compute(total),
    );

    // Inverse FFT: Stockham radix-2, rows then columns, ping-ponging between the two buffer pairs.
    let g = 0;
    for (const axis of ["row", "col"] as const) {
      for (let s = 0; s < LOGN; s++, g++) {
        const src = g % 2;
        const dst = 1 - src;
        const p = 1 << s;
        const half = N / 2;
        this.nodes.push(
          Fn(() => {
            const t = instanceIndex;
            const i = t.mod(half).toVar();
            const line = t.div(half).toVar();
            const idx = (e: Node) =>
              axis === "row"
                ? line.mul(N).add(e)
                : line.div(N).mul(N).add(e).mul(N).add(line.mod(N));
            const k = i.mod(p).toVar();
            const ang = float(k).mul(Math.PI / p);
            const w = vec2(cos(ang), sin(ang)).toVar();
            const j = i.mul(2).sub(k).toVar();
            const i0 = idx(i).toVar();
            const i1 = idx(i.add(half)).toVar();
            const o0 = idx(j).toVar();
            const o1 = idx(j.add(p)).toVar();
            for (const buf of [A, B]) {
              const u0 = buf[src].element(i0).toVar();
              const u1 = buf[src].element(i1).toVar();
              const tw = vec4(cmul(u1.xy, w), cmul(u1.zw, w)).toVar();
              buf[dst].element(o0).assign(u0.add(tw));
              buf[dst].element(o1).assign(u0.sub(tw));
            }
          })().compute(total / 2),
        );
      }
    }

    for (let c = 0; c < C; c++) {
      const mk = () => {
        const t = new THREE.StorageTexture(N, N);
        t.type = THREE.HalfFloatType;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.generateMipmaps = false;
        return t;
      };
      const dT = mk();
      const vT = mk();
      this.disp.push(dT);
      this.deriv.push(vT);
      this.nodes.push(
        Fn(() => {
          const i = instanceIndex;
          const gi = i.add(c * NN);
          const a = A[0].element(gi).toVar();
          const b = B[0].element(gi);
          const uv = uvec2(i.mod(N), i.div(N));
          textureStore(dT, uv, vec4(a.x, a.z, a.y, a.w)).toWriteOnly();
          textureStore(vT, uv, b).toWriteOnly();
        })().compute(NN),
      );
    }
  }

  // Frames from the worker alternate between the textures of disp/deriv (A) and dispB/derivB; times in running seconds.
  frames = 0;
  tOld = 0;
  tNew = 0;
  pending = false;
  lastAsk = 0;
  /** Worker time per frame (ms), for the dev console. */
  workerMs = 0;

  /** The frames that A and B hold, and one that neither does any more: the worker fills it again. */
  private readonly held: Uint16Array[] = [];
  spare?: Uint16Array;

  /** Frame `out` (t seconds) goes into the texture that holds the older frame; one upload per frame. */
  push(out: Uint16Array, t: number) {
    const NN = N * N * 4;
    const toB = this.frames % 2 === 1;
    const old = this.held[+toB];
    this.held[+toB] = out;
    if (this.frames === 0) this.held[1] = out;
    else if (!this.held.includes(old)) this.spare = old;
    for (let c = 0; c < this.L.length; c++) {
      const set = (tex: THREE.DataTexture[], o: number) => {
        tex[c].image.data = out.subarray(o, o + NN);
        tex[c].needsUpdate = true;
      };
      set((toB ? this.dispB : this.disp) as THREE.DataTexture[], c * 2 * NN);
      set(
        (toB ? this.derivB : this.deriv) as THREE.DataTexture[],
        c * 2 * NN + NN,
      );
      if (this.frames === 0) {
        set(this.dispB, c * 2 * NN);
        set(this.derivB, c * 2 * NN + NN);
      }
    }
    this.tOld = this.frames === 0 ? t : this.tNew;
    this.tNew = t;
    this.frames++;
  }

  /** Blend of the two frames at running time t: 0 is texture A, 1 is B. */
  blendAt(t: number) {
    const u =
      this.tNew > this.tOld
        ? Math.max(0, Math.min(1, (t - this.tOld) / (this.tNew - this.tOld)))
        : 1;
    const newestB = (this.frames - 1) % 2 === 1;
    return newestB ? u : 1 - u;
  }

  /** The compute passes' own, on the graphics chip. */
  private readonly buffers: THREE.BufferAttribute[] = [];
  dispose() {
    this.worker?.terminate();
    for (const b of this.buffers) b.dispose();
    this.disp.forEach((t) => t.dispose());
    this.deriv.forEach((t) => t.dispose());
    this.dispB.forEach((t) => t.dispose());
    this.derivB.forEach((t) => t.dispose());
  }
}

// ---- Surface mesh --------------------------------------------------------------------------------
/** Polar grid: a centre fan, then rings spaced geometrically out to `R` (spacing grows with distance). */
function polarGrid(M: number, K: number, r1: number, R: number) {
  const q = (R / r1) ** (1 / (K - 1));
  const pos = new Float32Array((1 + M * K) * 3);
  const nrm = new Float32Array((1 + M * K) * 3);
  for (let i = 0; i < 1 + M * K; i++) nrm[i * 3 + 1] = 1;
  for (let k = 0; k < K; k++) {
    const r = r1 * q ** k;
    for (let m = 0; m < M; m++) {
      const a = (2 * Math.PI * (m + (k % 2) * 0.5)) / M;
      const v = 1 + k * M + m;
      pos[v * 3] = r * Math.cos(a);
      pos[v * 3 + 2] = r * Math.sin(a);
    }
  }
  const idx: number[] = [];
  for (let m = 0; m < M; m++) idx.push(0, 1 + ((m + 1) % M), 1 + m);
  for (let k = 0; k < K - 1; k++) {
    for (let m = 0; m < M; m++) {
      const a = 1 + k * M + m;
      const b = 1 + k * M + ((m + 1) % M);
      const c = a + M;
      const d = b + M;
      if (k % 2 === 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, d, c, a, b, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  return { geo, spacing: q - 1 };
}

interface Frame {
  O: Vec3;
  ex: Vec3;
  ez: Vec3;
}

/** How much of a fire's light foam sends on, beside what falls on it as on any surface. */
const FOAM_SHINE = 0.6;
/**
 * The sea where something fell in: a hole that closes and swells up again, rings running out from it, and foam that
 * spreads and dies away. y: m up; slope of that; foam 0..1.
 */
function rings(at: Node, high: Node, p: Node): Record<string, Node> {
  const off = p.sub(at.xy);
  const d = off.length().max(0.01);
  const t = at.z.max(0);
  const on = at.z.greaterThanEqual(0).select(float(1), float(0));
  const wide = at.w;
  const k = float(2 * Math.PI).div(wide.mul(2.2)); // the waves are a little over the hull's width long
  const w = sqrt(k.mul(GRAV));
  const front = w.div(k).mul(0.62).mul(t).add(wide); // the group is slower than its waves
  const broadness = wide.mul(2).add(t.mul(0.7));
  const x = d.sub(front).div(broadness);
  const size = high
    .mul(0.09)
    .min(1.2)
    .mul(pow(float(0.5), t.div(4)))
    .mul(smoothstep(0, 0.4, t))
    .mul(
      sqrt(wide.div(d.max(wide)))
        .mul(0.7)
        .add(0.3),
    )
    .mul(pow(float(Math.E), x.mul(x).negate()))
    .mul(on);
  const phase = k.mul(d).sub(w.mul(t));
  const c = d.div(wide.mul(1.5));
  const hole = pow(float(Math.E), c.mul(c).negate())
    .mul(high.mul(0.12).min(1.5))
    .mul(sin(t.mul(2.6)))
    .mul(pow(float(0.5), t.div(0.9)))
    .mul(on);
  const reach = wide.mul(1.6).add(high.mul(0.55).mul(sqrt(t.min(9)).mul(0.75)));
  const left = on.mul(float(1).sub(smoothstep(1.5, 20, t)));
  const patch = float(1)
    .sub(smoothstep(reach.mul(0.45), reach, d))
    .mul(left)
    .mul(0.78);
  const crest = smoothstep(0.35, 1, cos(phase).mul(size).mul(2.2)).mul(0.7);
  return {
    y: size.mul(cos(phase)).sub(hole),
    slope: off.div(d).mul(
      size
        .mul(k)
        .mul(sin(phase))
        .negate()
        .add(hole.mul(c).mul(2).div(wide.mul(1.5))),
    ),
    foam: max(patch, crest),
  };
}

export class NearOcean {
  readonly group = new THREE.Group();
  /** Dev switch: false forces the near ocean off (for A/B timing). */
  enabled = true;
  /** Dev switches: waves on the beach, and their close-up version. */
  beaches = true;
  nearBeach = true;
  active = false;

  private sim: Sim | null = null;
  private mesh: THREE.Mesh | null = null;
  private cascades = 0;
  private uOffWave = [0, 1, 2].map(() => uniform(new THREE.Vector2())); // chart offset wrapped to each cascade's tile
  private readonly uOffTile = uniform(new THREE.Vector2()); // chart offset wrapped to SUM_TILE (the Gerstner sum)
  private readonly uOffChart = uniform(new THREE.Vector2());
  private readonly uO = uniform(new THREE.Vector3(0, 1, 0));
  private readonly uEx = uniform(new THREE.Vector3(1, 0, 0));
  private readonly uEz = uniform(new THREE.Vector3(0, 0, 1));
  private readonly uBakeC = uniform(new THREE.Vector2());
  private readonly uHasBake = uniform(0);
  /** Where things have fallen in (splash.ts): from the middle of the grid, m; age, s (under 0: none); how wide, m. And how high. */
  private readonly uFell = [0, 1].map(() => ({
    at: uniform(new THREE.Vector4(0, 0, -1, 1)),
    high: uniform(0),
  }));
  private readonly hTex: THREE.DataTexture;

  private frame: Frame | null = null;
  private frameId = 0;
  private worker: Worker | null = null;
  /** Gives the worker the picture a mod's world has its ground from, once. */
  private bring: (body: number) => void = () => {};
  private bakePending = false;
  private bake: {
    frameId: number;
    cu: number;
    cv: number;
    coarse: Float32Array;
  } | null = null;
  private t = 0;
  private fftN = 0;
  private fftSince = performance.now();
  /** Running seconds, not wrapped. */
  private run = 0;
  private last = performance.now();
  private readonly frustum = new THREE.Frustum();
  private readonly m4 = new THREE.Matrix4();

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private body: Body,
  ) {
    this.hTex = new THREE.DataTexture(
      new Uint16Array(BAKE_N * BAKE_N * 4),
      BAKE_N,
      BAKE_N,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    this.hTex.magFilter = this.hTex.minFilter = THREE.LinearFilter;
    this.hTex.wrapS = this.hTex.wrapT = THREE.ClampToEdgeWrapping;
    this.hTex.needsUpdate = true;
    // (On the graphics chip: our copy isn't needed.)
    this.hTex.onUpdate = () => {
      this.hTex.image.data = null;
    };
    this.group.visible = false;
  }

  /** The sea it draws is that of this world: a change starts the chart, the bake and the water over. */
  /** The sea of the world the ship is at (else home's), followed and drawn for this frame. look: the time its weather is of. rel: a world position seen from the camera. */
  follow(
    at: Body,
    home: Body,
    t: number,
    look: number,
    camWorld: Vec3,
    rel: (p: Vec3) => Vec3,
    camera: THREE.Camera,
    ripples: (body: number) => Ripple[],
  ) {
    const sea = at.ocean ? at : home;
    this.setBody(sea);
    const p = bodyPos(sea, t);
    const eye = atBody(sea, t, sub(camWorld, p));
    // The sea takes some seconds to rise and settle, in time warp too.
    const now = performance.now();
    if (len(eye) - sea.radius < MAX_ALT) {
      const { front } = skies(look, sea, norm(eye), 0);
      const step = this.active ? (now - this.last) / 8000 : 1;
      this.rough += Math.max(-step, Math.min(step, front - this.rough));
    }
    this.update(eye, rel(p), spin(sea, t), camera, ripples(sea.id));
  }
  /** The waves that are drawn, for ships to ride (null: none are). t: the game's time that is shown. */
  waves(t: number): Waves | null {
    const { frame: f, sim } = this;
    if (!f || !sim || !this.active) return null;
    return {
      body: this.body.id,
      O: f.O,
      ex: f.ex,
      ez: f.ez,
      at: this.t - t,
      list: sim.high,
      rough: this.rough,
    };
  }
  private rough = 0;
  setBody(b: Body) {
    if (b === this.body) return;
    this.body = b;
    this.frame = null;
    this.bake = null;
    this.bakePending = false;
    this.frameId++;
    this.uHasBake.value = 0;
    this.hide();
    this.build(0);
  }

  private cheap = false;
  /** Home's sea, made behind the loading view: as it is first come near it held up two frames, 20 ms each. */
  ahead() {
    if (this.enabled && Q().ocean && !this.cascades) this.build(Q().ocean);
  }
  askKernels() {
    if (this.sim?.nodes.length) void this.renderer.compute(this.sim.nodes);
  }
  private build(cascades: number, cheap = false) {
    const gpu = !!(this.renderer.backend as { isWebGPUBackend?: boolean })
      .isWebGPUBackend;
    this.sim?.dispose();
    if (this.mesh) {
      this.mesh.geometry.dispose();
      (this.mesh.material as THREE.Material).dispose();
      this.group.remove(this.mesh);
    }
    this.sim = null;
    this.mesh = null;
    this.cascades = cascades;
    this.cheap = cheap;
    if (!cascades) return;
    const sim = (this.sim = new Sim(
      CASC_L[cascades],
      gpu && !cheap ? "gpu" : WANT_FFT && !cheap ? "fft" : "sum",
    ));
    // The sum costs components x vertices a frame, so its grid is much coarser: 128 x 120 = 15k vertices (16 waves) at
    // High, 96 x 100 = 9.6k (12 waves) below. FFT grids: 61k and 24k.
    const { geo, spacing } = sim.sum
      ? cascades >= 3
        ? polarGrid(128, 120, 0.8, OCEAN_RADIUS)
        : polarGrid(96, 100, 1, OCEAN_RADIUS)
      : cascades >= 3
        ? polarGrid(256, 240, 0.4, OCEAN_RADIUS)
        : polarGrid(160, 150, 0.6, OCEAN_RADIUS);
    const mesh = (this.mesh = new THREE.Mesh(geo, this.material(sim, spacing)));
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    // After the solids, which go nearest first, and before the sky (backdrop.ts, 0.5): sea that a ship or a dune stands in
    // front of is then passed over by the depth test, not lit and then drawn over.
    mesh.renderOrder = 0.4;
    this.group.add(mesh);
  }

  private material(sim: Sim, spacingK: number): THREE.MeshPhysicalNodeMaterial {
    const R = this.body.radius;
    const Rn = OCEAN_RADIUS;
    const mat = strongly(
      noCrewShadow(groundLit(new THREE.MeshPhysicalNodeMaterial())),
      VIVID.sea,
    );
    const L = sim.L;

    // Vertex: sample the displacement of each cascade fine enough for this ring's spacing.
    const gp = positionGeometry.xz;
    const r = gp.length();
    const chart = gp.add(this.uOffChart);
    const spacing = r.mul(spacingK).max(0.02);
    const edgeOf = (rr: Node) =>
      float(1).sub(smoothstep(Rn * 0.55, Rn * 0.9, rr));
    let disp: Node = vec3(0);
    if (!sim.sum)
      L.forEach((Lc, c) => {
        const lmin = (2 * Lc) / N;
        const fade = float(1).sub(smoothstep(lmin * 0.75, lmin * 3, spacing));
        disp = disp.add(
          sim
            .tex("disp", c, gp.add(this.uOffWave[c]).div(Lc), true)
            .xyz.mul(fade),
        );
      });
    // Toward a beach the open-sea waves die down and the surf (shore.ts) takes over, riding the tide.
    const bedAt = (ch: Node) =>
      texture(this.hTex, ch.sub(this.uBakeC).div(BAKE_SIZE).add(0.5)).level(
        float(0),
      );
    const uV = bedAt(chart)
      .y.mul(this.uHasBake)
      .sub(SHORE.tide)
      .negate()
      .toVar(); // m out from the waterline
    const surfY = surfHeight(chart, uV).mul(
      float(1).sub(smoothstep(3, 9, spacing)),
    );
    const tideY = SHORE.tide
      .mul(BED)
      .mul(float(1).sub(smoothstep(60, 400, uV)));
    // WebGL: a sum of Gerstner waves, evaluated here every frame. The slopes, fold terms and unresolved slope
    // variance come from the same components and go to the fragment as varyings.
    let sumS: Node = vec2(0);
    let sumJ: Node = vec3(0);
    let sumUnres: Node = float(0);
    if (sim.sum) {
      const { A, B, n, tail } = sim.sum;
      const xy = gp.add(this.uOffTile);
      const deepV = smoothstep(5, 160, uV);
      const eV = edgeOf(r);
      const dW = eV.mul(mix(float(0.04), float(1), deepV));
      const gustV = mix(
        float(0.6),
        float(1.25),
        smoothstep(
          0.3,
          0.7,
          vnoise(chart, 1 / 170, float(0), vec2(time.mul(0.02), 0)).r,
        ),
      );
      const chop = SEA.choppy;
      let sx: Node = float(0);
      let sz: Node = float(0);
      let jx: Node = float(0);
      let jz: Node = float(0);
      let jc: Node = float(0);
      let un: Node = float(tail);
      for (let i = 0; i < n; i++) {
        const a = A.element(i);
        const b = B.element(i);
        const th = a.x
          .mul(xy.x)
          .add(a.y.mul(xy.y))
          .sub(a.z.mul(sim.uTime))
          .add(b.x);
        const sn = sin(th);
        const cs = cos(th);
        // Components shorter than about three vertices fade out (they would shimmer); six or more are kept whole.
        const fade = float(1).sub(smoothstep(b.z.div(6), b.z.div(3), spacing));
        const calm = mix(float(0.4), float(0.1), smoothstep(40, 80, b.z))
          .mul(mix(float(1), gustV, float(1).sub(smoothstep(8, 16, b.z))))
          .toVar();
        const cd = mix(calm, float(1), deepV);
        const amp = a.w.mul(sim.higher(b.z)).toVar();
        const wd = fade.mul(dW).mul(amp);
        const wf = fade.mul(eV).mul(cd).mul(amp);
        const hx = a.x.div(b.y);
        const hz = a.y.div(b.y);
        disp = disp.add(
          vec3(hx.mul(sn).mul(-chop), cs, hz.mul(sn).mul(-chop)).mul(wd),
        );
        sx = sx.sub(a.x.mul(sn).mul(wf));
        sz = sz.sub(a.y.mul(sn).mul(wf));
        const c2 = cs.mul(wf).mul(-chop);
        jx = jx.add(hx.mul(a.x).mul(c2));
        jz = jz.add(hz.mul(a.y).mul(c2));
        jc = jc.add(hx.mul(a.y).mul(c2));
        un = un.add(float(1).sub(fade.mul(fade)).mul(cd).mul(cd).mul(b.w));
      }
      sumS = vec2(sx, sz);
      sumJ = vec3(jx, jz, jc);
      sumUnres = un;
    } else {
      disp = disp
        .mul(edgeOf(r))
        .mul(mix(float(0.04), float(1), smoothstep(5, 160, uV)));
    }
    const fell = this.uFell.map((f) => rings(f.at, f.high, gp));
    mat.positionNode = vec3(
      gp.x.add(disp.x),
      disp.y
        .add(fell[0].y)
        .add(fell[1].y)
        .add(surfY)
        .add(tideY)
        .sub(r.mul(r).div(2 * R)),
      gp.y.add(disp.z),
    );
    const cl2 = chart.dot(chart);
    const dirV = normalize(
      this.uO
        .mul(sqrt(float(R * R).sub(cl2)))
        .add(this.uEx.mul(chart.x))
        .add(this.uEz.mul(chart.y)),
    );

    // Fragment.
    const gF = varying(gp);
    const chartF = varying(chart);
    const dirF = varying(dirV);
    const rF = gF.length();
    const wEdge = edgeOf(rF);
    const fp = max(fwidth(gF).length(), 1e-4); // metres per pixel
    const bed = texture(
      this.hTex,
      chartF.sub(this.uBakeC).div(BAKE_SIZE).add(0.5),
    ).toVar();
    const sF = mix(float(-1000), bed.y.sub(SHORE.tide), this.uHasBake).toVar(); // m up the beach
    mat.maskNode = sF.lessThan(0); // the terrain's sand takes over
    const deep = smoothstep(5, 160, sF.negate());
    // Gusts: patches a few hundred metres across where the ripples are stronger or calmer.
    const gust = mix(
      float(0.6),
      float(1.25),
      smoothstep(
        0.3,
        0.7,
        vnoise(chartF, 1 / 170, fp, vec2(time.mul(0.02), 0)).r,
      ),
    );
    let s: Node = vec2(0);
    let jxx: Node = float(0);
    let jzz: Node = float(0);
    let jxz: Node = float(0);
    let unres: Node = float(0);
    if (sim.sum) {
      s = varying(sumS);
      const J3: Node = varying(sumJ);
      jxx = J3.x;
      jzz = J3.y;
      jxz = J3.z;
      unres = varying(sumUnres);
    } else
      L.forEach((Lc, c) => {
        const texel = Lc / N;
        const calm = mix(float(c === 0 ? 0.1 : 0.4), float(1), deep).mul(
          c === L.length - 1 ? gust : float(1),
        ); // inshore, and by gust
        // Cascades finer than the pixel fade out; their slope variance moves into the roughness.
        const keep = float(1)
          .sub(smoothstep(texel, texel * 4, fp))
          .mul(wEdge);
        const w = keep.mul(calm);
        const uv = gF.add(this.uOffWave[c]).div(Lc);
        const d = sim.tex("deriv", c, uv);
        const a = sim.tex("disp", c, uv);
        s = s.add(d.xy.mul(w));
        jxx = jxx.add(d.z.mul(w));
        jzz = jzz.add(d.w.mul(w));
        jxz = jxz.add(a.w.mul(w));
        unres = unres.add(
          float(1).sub(keep.mul(keep)).mul(calm.mul(calm)).mul(sim.sigma2[c]),
        );
      });
    const fellF = this.uFell.map((f) => rings(f.at, f.high, gF));
    for (const f of fellF) s = s.add(f.slope);
    const dist = positionView.z.negate();
    const shore = shoreAt(chartF, sF, dist, fp).toVar();
    const sl = vec2(
      s.x.div(max(jxx.add(1), 0.15)),
      s.y.div(max(jzz.add(1), 0.15)),
    )
      .sub(bed.zw.mul(shore.w))
      .toVar();
    const nLocal = normalize(
      vec3(sl.x.negate(), 1, sl.y.negate()).add(vec3(gF.x, 0, gF.y).div(R)),
    );
    const nFFT = transformNormalToView(nLocal);
    // LEAN-style roughness: a floor matching the terrain's water, the unresolved cascades, and the
    // slope change across the pixel (specular anti-aliasing), as a GGX roughness.
    const dsx = dFdx(sl);
    const dsy = dFdy(sl);
    const aaVar = dsx.dot(dsx).add(dsy.dot(dsy)).mul(0.25).min(0.02);
    const slopeVar = float(1e-4).add(unres.mul(0.35)).add(aaVar);
    const roughFFT = clamp(pow(slopeVar.mul(2), 0.25), 0.1, 1);

    // Seabed depth from the bake, for the terrain's colour bands and surf.
    const d1 = broad(dirF.mul(R / 900), pixelSize().div(900));
    const h = shelfDepth(mix(float(-200), bed.x, this.uHasBake), sF, d1);
    const fringe = smoothstep(-45, -2, sF)
      .mul(0.22)
      .mul(smoothstep(2_500, 5_000, dist)); // as the terrain's
    const wl = waterLook(
      this.body,
      h,
      dirF,
      dist,
      bool(true),
      rF.greaterThan(Rn * 0.55),
      max(shore.x, fringe),
      chartF,
      fp,
    ); // terrain chop only where the FFT fades
    // Whitecaps where the surface folds (Jacobian below ~0.5), broken up by a little noise.
    const J = jxx.add(1).mul(jzz.add(1)).sub(jxz.mul(jxz));
    const whitecap = foamLace(
      chartF,
      clamp(sim.uRough.mul(0.1).add(0.76).sub(J).mul(3), 0, 1),
      fp,
    ).mul(wEdge);
    const thrown = foamLace(
      chartF,
      clamp(max(fellF[0].foam, fellF[1].foam), 0, 1),
      fp,
    );
    const foam = max(max(wl.foam, whitecap), thrown);
    // The sea freezes at the poles (terrain.ts polarIce), as the far sea does.
    const cap = (
      this.body.look === "terra" ? polarIce(this.body, dirF, d1) : float(0)
    ).toVar();
    const matt = max(foam, cap).toVar(); // (ice has no waves and no sky in it)
    const look = { ...wl, foam: matt };
    const n = normalize(
      mix(
        nFFT
          .add(wl.wave.mul(float(1).sub(wEdge)).mul(float(1).sub(foam)))
          .add(wl.stir.mul(wEdge)),
        transformNormalToView(vec3(gF.x.div(R), 1, gF.y.div(R))),
        cap,
      ),
    );

    const fire = pointShine(positionWorld).toVar();
    const bars = seabed(h, dirF.mul(R), pixelSize(), bool(true), sF).toVar();
    const open = overReef(waterColor(this.body, bars.x, d1, dirF), bars.y);
    const water = seaIce(open, cap, float(0), dirF.mul(R), pixelSize()).toVar();
    mat.colorNode = mix(
      mix(
        overSand(water, sF.negate().max(0)),
        water,
        smoothstep(1_500, 5_000, dist),
      ),
      (color(0xf2f6f8) as Node).mul(pointTint(fire)),
      foam.mul(float(1).sub(cap)),
    );
    mat.normalNode = n;
    // As rough as the far sea at the edge, by as much as the waves are too small to see before it.
    const total = sim.sigma2.reduce((a, b) => a + b, 0) || 0.011; // (the sum of waves keeps none)
    const rough = openSea(d1)
      .mul(clamp(unres.div(total), 0, 1))
      .toVar();
    mat.emissiveNode = waterSkyLight(n, look, !!this.body.atmosphere, rough)
      .add(nightGlow())
      .add(
        livingLight(this.body, wl, foam, h, d1, n, chartF, dist).mul(
          float(1).sub(cap),
        ),
      )
      // (Bubbles take in the light of a fire from any side, and pass it on.)
      .add(fire.mul(foam).mul(FOAM_SHINE));
    mat.roughnessNode = mix(
      waterRoughness(matt, rough),
      // (What was thrown up is wet bubbles, which glint; old foam is matte.)
      mix(roughFFT, mix(float(0.85), float(0.42), thrown), matt),
      wEdge,
    );
    mat.specularIntensityNode = float(waterSpec(this.body.sea));
    mat.specularColorNode = glintColor(rough);
    mat.metalnessNode = float(0);
    return mat;
  }

  private rest = 0;
  private request(f: Frame, cu: number, cv: number) {
    clearTimeout(this.rest);
    if (!this.worker) {
      this.worker = new Worker(
        new URL("./nearOceanWorker.ts", import.meta.url),
        { type: "module", name: worldsName() },
      );
      this.bring = pictureFor(this.worker);
      this.worker.onmessage = (ev: MessageEvent<BakeResult>) => {
        this.bakePending = false;
        // Not needed for a while, it goes, with the memory it holds.
        clearTimeout(this.rest);
        this.rest = window.setTimeout(() => {
          this.worker?.terminate();
          this.worker = null;
        }, 20_000);
        const r = ev.data;
        if (r.id !== this.frameId) return; // baked for an old chart
        this.hTex.image.data = r.h;
        this.hTex.needsUpdate = true;
        this.uBakeC.value.set(r.cu, r.cv);
        this.uHasBake.value = 1;
        this.bake = { frameId: r.id, cu: r.cu, cv: r.cv, coarse: r.coarse };
      };
    }
    this.bakePending = true;
    this.bring(this.body.id);
    const req: BakeRequest = {
      id: this.frameId,
      R: this.body.radius,
      body: this.body.id,
      O: f.O,
      ex: f.ex,
      ez: f.ez,
      cu,
      cv,
      size: BAKE_SIZE,
      n: BAKE_N,
    };
    this.worker.postMessage(req);
  }

  /** Any sea in the bake within `r` of chart point (u, v)? */
  private waterWithin(u: number, v: number, r: number) {
    const b = this.bake!;
    const cn = BAKE_N / 8;
    const cell = BAKE_SIZE / cn;
    const reach = r + cell * 0.71;
    for (let j = 0; j < cn; j++) {
      for (let i = 0; i < cn; i++) {
        if (b.coarse[j * cn + i] > -0.5) continue;
        const x = b.cu + ((i + 0.5) / cn - 0.5) * BAKE_SIZE - u;
        const y = b.cv + ((j + 0.5) / cn - 0.5) * BAKE_SIZE - v;
        if (x * x + y * y < reach * reach) return true;
      }
    }
    return false;
  }

  /** WebGL: ask the worker for the next frame (when the last one is in, about 18 times a second) and blend the two newest. */
  private feedWorker(sim: Sim, now: number) {
    const w = sim.worker!;
    if (!sim.pending && now - sim.lastAsk > 55) {
      sim.pending = true;
      sim.lastAsk = now;
      const t = this.run;
      const sent = now;
      w.onmessage = (ev: MessageEvent<FftResult>) => {
        sim.pending = false;
        if (sim !== this.sim) return;
        sim.push(ev.data.out, t);
        sim.workerMs = ev.data.ms;
        // Kept with the headset's steps (vrLog.ts): what the worker costs there and how often a frame comes (every 20 s).
        this.fftN++;
        if (performance.now() - this.fftSince > 20000) {
          if (this.fftN > 1)
            vrStep(
              "sea waves worker",
              `${ev.data.ms.toFixed(1)} ms a frame, ${(this.fftN / ((performance.now() - this.fftSince) / 1000)).toFixed(1)} frames/s, round trip ${(performance.now() - sent).toFixed(0)} ms`,
              true,
            );
          this.fftSince = performance.now();
          this.fftN = 0;
        }
        (window as unknown as { __oceanFft?: object }).__oceanFft = {
          workerMs: ev.data.ms,
          roundTripMs: performance.now() - sent,
        };
      };
      const { spare } = sim;
      sim.spare = undefined;
      w.postMessage(
        {
          type: "frame",
          id: 0,
          t: t % LOOP,
          rough: this.rough,
          spare,
        } satisfies FftRequest,
        spare ? [spare.buffer] : [],
      );
    }
    // Shown a little behind, so two frames bracket it. The worker's t is mod LOOP: track it unwrapped.
    if (sim.frames) sim.uBlend.value = sim.blendAt(this.run - 0.09);
  }

  private hide() {
    this.active = false;
    this.group.visible = false;
    OCEAN_HOLE.depth.value = 0;
  }

  /**
   * camPF: camera in the planet-fixed frame; bodyRel: body centre − render origin; spin: the body's
   * rotation angle. Runs the wave compute only when the near ocean will be drawn.
   */
  update(
    camPF: Vec3,
    bodyRel: Vec3,
    spin: number,
    camera: THREE.Camera,
    fell: Ripple[] = [],
  ) {
    const now = performance.now();
    // Never cut short: ships ride these waves by the game's clock, and slide down one that lags behind.
    const dt = (now - this.last) / 1000;
    this.t = (this.t + dt) % LOOP;
    this.run += dt;
    this.last = now;
    const R = this.body.radius;
    const alt = len(camPF) - R;
    // WebGPU: compute passes write storage textures. WebGL (a headset): a worker does the FFTs, see Sim.
    // The lowest level has no near ocean, but where something fell in it wakes the cheap one (shader-sum waves, any backend)
    // for as long as the ripples last: the hole, rings and foam.
    const cheap = !Q().ocean;
    const want = this.enabled ? Q().ocean || (fell.length ? 2 : 0) : 0;
    if (alt > SHORE_ALT) {
      this.hide();
      SHORE.on.value = 0;
      return;
    }
    const up = norm(camPF);
    const foot = scale(up, R);
    // Chart: tangent axes at an anchor near the camera, kept while the camera stays within reach.
    if (!this.frame || len(sub(foot, scale(this.frame.O, R))) > REANCHOR) {
      const ref: Vec3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const ex = norm(cross(ref, up));
      this.frame = { O: up, ex, ez: cross(ex, up) };
      this.frameId++;
      this.bake = null;
      this.uHasBake.value = 0;
    }
    const f = this.frame;
    const rel = sub(foot, scale(f.O, R));
    const cu = dot(rel, f.ex);
    const cv = dot(rel, f.ez);
    // Beach waves run at every quality; Low gets only the simpler, farther version.
    const ex = norm(sub(f.ex, scale(up, dot(f.ex, up))));
    const ez = cross(ex, up);
    const p = add(bodyRel, fixedToWorld(this.body, foot, spin));
    // Surf and tide where there are beaches: other seas have the waves alone.
    const sandy = hasBeaches(this.body.id);
    SHORE.on.value = this.beaches && sandy ? 1 : 0;
    // Simple beach waves on the lowest level and on WebGL (a headset), live like other settings.
    SHORE.simple.value =
      Q().shore === "simple" ||
      !(this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend
        ? 1
        : 0;
    SHORE.detail.value =
      this.nearBeach && sandy ? [0, 0, 130, 260][Q().ocean] : 0;
    SHORE.tide.value = sandy
      ? TIDE_RANGE * Math.sin((now / 1000 / TIDE_PERIOD) * 2 * Math.PI)
      : 0;
    SHORE.center.value.set(...p);
    SHORE.ex.value.set(...fixedToWorld(this.body, ex, spin));
    SHORE.ez.value.set(...fixedToWorld(this.body, ez, spin));
    SHORE.off.value.set(cu, cv);
    if (!want || alt > MAX_ALT + 500) {
      this.hide();
      return;
    }
    if (
      !this.bakePending &&
      (!this.bake ||
        Math.hypot(cu - this.bake.cu, cv - this.bake.cv) > BAKE_MOVE)
    ) {
      this.request(f, cu, cv);
    }
    if (
      alt > MAX_ALT ||
      !this.bake ||
      !this.waterWithin(cu, cv, OCEAN_RADIUS)
    ) {
      this.hide();
      return;
    }

    // Placement: tangent frame at the camera's foot, axes parallel to the chart's.
    this.group.position.set(p[0], p[1], p[2]);
    this.m4.makeBasis(
      new THREE.Vector3(...ex),
      new THREE.Vector3(...up),
      new THREE.Vector3(...ez),
    );
    this.group.quaternion
      .setFromRotationMatrix(this.m4)
      .premultiply(quatOf(this.body, spin));
    this.group.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(
      this.m4.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
      camera.coordinateSystem,
      camera.reversedDepth,
    );
    if (
      !this.frustum.intersectsSphere(
        new THREE.Sphere(this.group.position, OCEAN_RADIUS),
      )
    ) {
      this.hide();
      return;
    }

    if (want !== this.cascades || cheap !== this.cheap) this.build(want, cheap);
    const sim = this.sim!;
    sim.L.forEach((l, c) =>
      this.uOffWave[c].value.set(((cu % l) + l) % l, ((cv % l) + l) % l),
    );
    this.uOffChart.value.set(cu, cv);
    this.uOffTile.value.set(
      ((cu % SUM_TILE) + SUM_TILE) % SUM_TILE,
      ((cv % SUM_TILE) + SUM_TILE) % SUM_TILE,
    );
    this.uO.value.set(...f.O);
    this.uEx.value.set(...f.ex);
    this.uEz.value.set(...f.ez);
    sim.uTime.value = this.t;
    sim.uRough.value = this.rough;
    const newest = [...fell].sort((a, b) => a.age - b.age);
    this.uFell.forEach((u, i) => {
      const x = newest[i];
      if (!x) return void (u.at.value.z = -1);
      const off = sub(x.at, foot);
      u.at.value.set(dot(off, ex), dot(off, ez), x.age, x.wide);
      u.high.value = x.high;
    });
    if (sim.worker) this.feedWorker(sim, now);
    else if (sim.nodes.length) void this.renderer.compute(sim.nodes);
    OCEAN_HOLE.center.value.copy(this.group.position);
    OCEAN_HOLE.radius.value = OCEAN_RADIUS;
    OCEAN_HOLE.depth.value = SINK;
    this.group.visible = true;
    this.active = true;
  }
}
