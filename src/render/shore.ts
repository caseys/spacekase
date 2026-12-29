// Waves on the beach: breakers rolling in, sheets of water running up the sand and draining back,
// foam, wet sand and a slow tide. Everything is a function of place and time (no simulation, no
// state), so it costs only the pixels within a few dozen metres of a shoreline, and the terrain's
// sand and the near ocean's water (nearOcean.ts) ask the same function and meet without a seam.
//
// Two levels: from a few hundred metres to ~4 km, smooth bands of foam and sheen; within
// SHORE.detail metres the foam tears into a net and the water's edge gets its ragged lobes.
//
// The idea, the ballistic swash, the trailing foam and the foam net are adapted from Shoreline by
// Jack Pendlebury (https://github.com/JackHP/shoreline), simplified and rewritten in TSL:
//
//   MIT License — Copyright (c) 2026 Jack Pendlebury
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

import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  bool,
  clamp,
  color,
  exp,
  float,
  floor,
  log2,
  max,
  min,
  mix,
  pow,
  sin,
  smoothstep,
  sqrt,
  texture,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

type Node = any;

/**
 * Set each frame by the near ocean. The chart is a flat, planet-fixed coordinate system (metres)
 * around the camera: chart = (dot(p − center, ex), dot(p − center, ez)) + off, p in render space.
 */
export const SHORE = {
  on: uniform(0), // 0: too high up, skip it all
  simple: uniform(0), // 1: the cheap version (one foam line, wet sand); 0: the rich one below
  detail: uniform(0), // distance within which the close-up version is drawn, m
  tide: uniform(0), // how far the tide has pushed the waterline up the beach, m
  center: uniform(new THREE.Vector3()),
  ex: uniform(new THREE.Vector3(1, 0, 0)),
  ez: uniform(new THREE.Vector3(0, 0, 1)),
  off: uniform(new THREE.Vector2()),
};
export const TIDE_RANGE = 4;
export const TIDE_PERIOD = 600; // ± m along the sand; s (sped up: you can watch it)

/** Slope of the sea bed off the beach (the terrain's own bed starts 30 m down). */
export const BED = 0.06;
const SHORE_RANGE = 4500; // view distance beyond which beaches have no waves, m
const SURF_OUT = 170;
const SIMPLE_OUT = 70; // the cheap version only reaches this far out to sea, m
const SIMPLE_RANGE = 1500; // and this far from the camera, m
const SWASH_IN = 22; // reach of the surf out to sea and up the sand, m
const T = 9; // wave period, s
const H0 = 1.6; // height of an average breaker, m
const R0 = 11; // mean run-up along the sand, m
const SWASH_G = 1.0; // what holds a sheet back on its way up, m/s²
const G = 9.81;
const C0 = 0.35; // extra depth in the wave speed, so bores reach the sand moving

// ---- Noise: four channels of tileable value noise with mips (64 cells across) ----------------
const CELLS = 64;
const SIZE = 256;
let noiseTex: THREE.DataTexture | null = null;
function bakeNoise() {
  if (noiseTex) return noiseTex;
  let s = 90210;
  const rnd = () =>
    (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const lat = Float32Array.from({ length: CELLS * CELLS * 4 }, rnd);
  const data = new Uint8Array(SIZE * SIZE * 4);
  const k = CELLS / SIZE;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const ix = Math.floor(x * k);
      const iy = Math.floor(y * k);
      const fx = x * k - ix;
      const fy = y * k - iy;
      const u = fx * fx * (3 - 2 * fx);
      const v = fy * fy * (3 - 2 * fy);
      const ix1 = (ix + 1) % CELLS;
      const iy1 = (iy + 1) % CELLS;
      for (let c = 0; c < 4; c++) {
        const at = (i: number, j: number) => lat[(j * CELLS + i) * 4 + c];
        const a = at(ix, iy) * (1 - u) + at(ix1, iy) * u;
        const b = at(ix, iy1) * (1 - u) + at(ix1, iy1) * u;
        data[(y * SIZE + x) * 4 + c] = Math.round((a * (1 - v) + b * v) * 255);
      }
    }
  }
  noiseTex = new THREE.DataTexture(
    data,
    SIZE,
    SIZE,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.needsUpdate = true;
  return noiseTex;
}
/** Four noises in 0..1 at p·freq cells; fw: metres per pixel (explicit mip, so it is fine inside branches). */
export function vnoise(
  p: Node,
  freq: number,
  fw: Node = float(0),
  shift: Node = vec2(0),
): Node {
  const lod = log2(max(fw.mul(freq * (SIZE / CELLS)), 1));
  return texture(bakeNoise(), p.mul(freq).add(shift).div(CELLS)).level(lod);
}

/** Foam as a net: solid where cover is high, tearing into strands, then islands, as it thins; an even tint far off. */
function lace(p: Node, cover: Node, fw: Node): Node {
  const c = clamp(cover, 0, 1);
  const bend = vnoise(p, 0.31, fw, vec2(time.mul(0.05), time.mul(0.03)))
    .xy.sub(0.5)
    .mul(1.8);
  const q = p
    .add(bend)
    .add(vnoise(p, 1.4, fw).xy.sub(0.5).mul(0.5))
    .toVar();
  const a = vnoise(q, 0.9, fw).toVar();
  const b = vnoise(q, 2.3, fw).toVar();
  const e = vnoise(q, 5.7, fw).toVar();
  const cc = c
    .mul(mix(a.b.mul(1.2).add(0.4), float(1), c.mul(c).mul(c)))
    .toVar();
  const th = cc.mul(cc).mul(0.4);
  const soft = fw.mul(0.5).add(0.012);
  const strand = (r: Node, w: Node) =>
    float(1).sub(smoothstep(w.sub(soft), w.add(soft.mul(2)), r));
  const s1 = strand(
    abs(a.r.mul(0.5).add(b.r.mul(0.3)).add(e.r.mul(0.2)).sub(0.5)),
    th.mul(a.g.add(0.5)),
  );
  const s2 = strand(
    abs(b.g.mul(0.6).add(e.g.mul(0.4)).sub(0.5)),
    th.mul(0.8).mul(b.b),
  );
  const holes = smoothstep(0.55, 0.7, e.b)
    .mul(0.5)
    .mul(float(1).sub(smoothstep(0.6, 0.95, cc)));
  const net = max(
    float(1).sub(s1.oneMinus().mul(s2.oneMinus())).mul(holes.oneMinus()),
    smoothstep(0.8, 0.97, cc),
  );
  return mix(
    net.mul(smoothstep(0.05, 0.3, cc)),
    pow(cc, 1.35),
    smoothstep(0.3, 1.2, fw),
  );
}

/** The net, looked up only where there is foam. */
export const foamLace = (p: Node, cover: Node, fw: Node): Node =>
  Fn(() => {
    const o = float(0).toVar();
    const c = cover.toVar();
    If(c.greaterThan(0.001), () => {
      o.assign(lace(p, c, fw));
    });
    return o;
  })();

// ---- Waves -------------------------------------------------------------------------------------
/** Speed of a wave u metres out, and the time it takes from there to the sand. */
const celerity = (u: Node) => sqrt(u.mul(BED).add(C0).mul(G));
const travel = (u: Node) =>
  celerity(u)
    .sub(Math.sqrt(C0 * G))
    .mul(2 / (G * BED));
/** Waves are a little oblique, and their crests wander over hundreds of metres. */
const clock = (q: Node, u: Node) =>
  time
    .add(travel(u))
    .add(q.x.mul(0.012))
    .add(vnoise(q, 1 / 260).r.mul(9))
    .div(T);
/** Wave k at q: seconds since its crest passed (tt), size, and some noise of its own. */
function wave(q: Node, kc: Node, k: Node) {
  const kk = k.mod(512);
  const big = vnoise(
    q,
    1 / 42,
    float(0),
    vec2(kk.mul(13.7), kk.mul(5.3)),
  ).toVar();
  const small = vnoise(
    q,
    1 / 7,
    float(0),
    vec2(kk.mul(3.1), kk.mul(9.7)),
  ).toVar();
  const set = sin(kk.mul(0.757).add(sin(kk.mul(0.298)).mul(1.7)))
    .mul(0.5)
    .add(0.5); // swell comes in sets
  const tt = kc
    .sub(k)
    .mul(T)
    .add(big.r.sub(0.5).mul(3.4))
    .add(small.g.sub(0.5).mul(0.5))
    .toVar();
  const amp = set.mul(0.45).add(0.55).mul(big.g.mul(0.9).add(0.5)).toVar();
  return { tt, amp, small };
}
/** Height of a wave of size amp u metres out, how broken it is, and its profile (steep front, long back). */
function breaker(u: Node, amp: Node, tt: Node) {
  const h = u.mul(BED).add(0.08);
  const hb = amp.mul(H0);
  const H = min(hb, h.mul(0.78)).mul(float(1).sub(smoothstep(60, SURF_OUT, u)));
  const broken = smoothstep(0.6, 0.95, hb.div(h.mul(0.78)));
  const front = tt.lessThan(0);
  const x = tt.div(0.4);
  const prof = front.select(exp(x.mul(x).negate()), exp(tt.negate().div(1.4)));
  const dProf = front.select(prof.mul(tt).mul(-2 / 0.16), prof.div(-1.4));
  return { H, broken, prof, dProf };
}

/** Height of the surf (m) u metres out at chart point q: for the near ocean's vertices. */
export const surfHeight = (q: Node, u: Node): Node =>
  Fn(() => {
    const o = float(0).toVar();
    // (the cheap version has no surf: the waves just die toward the beach)
    If(
      SHORE.simple
        .lessThan(0.5)
        .and(u.greaterThan(0))
        .and(u.lessThan(SURF_OUT)),
      () => {
        const kc = clock(q, u).toVar();
        const k0 = floor(kc).toVar();
        for (let j = -1; j <= 1; j++) {
          const w = wave(q, kc, k0.sub(j));
          const b = breaker(u, w.amp, w.tt);
          o.assign(max(o, b.H.mul(b.prof)));
        }
      },
    );
    return o;
  })();

/**
 * The shore at chart point q, s metres up the beach from the still-water line (negative: out to sea).
 * Gives (foam cover, sheet of water on the sand, how wet the sand is, slope of the surf toward the sea).
 * fw: metres per pixel. gate: skip it all where false.
 */
export const shoreAt = (
  q: Node,
  s0: Node,
  dist: Node,
  fw: Node,
  gate: Node = bool(true),
): Node =>
  Fn(() => {
    const o = vec4(0).toVar();
    const cheap = SHORE.simple.greaterThan(0.5);
    const range = cheap.select(float(SIMPLE_RANGE), float(SHORE_RANGE));
    If(
      SHORE.on
        .greaterThan(0)
        .and(gate)
        .and(dist.lessThan(range))
        .and(s0.greaterThan(cheap.select(float(-SIMPLE_OUT), float(-SURF_OUT))))
        .and(s0.lessThan(SWASH_IN)),
      () => {
        If(cheap, () => {
          // Cheap version: one soft foam line at the waterline that slowly advances and retreats
          // (a sine of time, ragged by one noise lookup), and the sand wet just above it.
          // The tide is already in s0. Same outputs as below, so terrain and water meet alike.
          const d = s0
            .sub(sin(time.mul(0.7)).mul(1.2).add(0.8))
            .sub(vnoise(q, 0.16, fw).b.sub(0.5).mul(2.6))
            .toVar(); // m above the line
          const foam = exp(d.mul(d).negate().div(d.lessThan(0).select(2, 0.4)));
          const film = float(1)
            .sub(smoothstep(0, 0.6, d))
            .mul(smoothstep(-0.5, 0.5, s0));
          const wet = max(
            film,
            float(1)
              .sub(smoothstep(0, 5, d))
              .mul(0.7),
          );
          o.assign(
            vec4(foam.mul(0.8), film, wet, 0).mul(
              smoothstep(range, range.mul(0.65), dist),
            ),
          );
        }).Else(() => {
          const close = dist.lessThan(SHORE.detail).toVar();
          const s = s0.toVar();
          // The water's edge is ragged: it wanders by a metre or so, and close up in lobes a hand to an arm across.
          const edge = smoothstep(-6, -1, s).toVar();
          const lobes = vnoise(q, 0.16, fw).b.sub(0.5).mul(2.6).toVar();
          If(close, () => {
            lobes.addAssign(
              vnoise(q, 1.5, fw)
                .r.sub(0.5)
                .mul(0.7)
                .add(vnoise(q, 5, fw).g.sub(0.5).mul(0.25)),
            );
          });
          s.addAssign(lobes.mul(edge));
          const u = max(s.negate(), 0).toVar();
          const kc = clock(q, u).toVar();
          const k0 = floor(kc).toVar();
          const c = celerity(u).toVar();
          const foam = float(0).toVar();
          const film = float(0).toVar();
          const wet = float(0).toVar();
          const top = float(0).toVar();
          const slope = float(0).toVar();
          const patchy = vnoise(q, 0.38, fw)
            .r.mul(0.6)
            .add(vnoise(q, 1.1, fw).g.mul(0.4))
            .toVar();
          for (let j = -1; j <= 2; j++) {
            const { tt, amp, small } = wave(q, kc, k0.sub(j));
            // What a broken wave leaves behind: solid at first, then a residue that lingers.
            const trail = (a: Node) =>
              exp(a.div(-1.7))
                .mul(patchy.mul(0.45).add(0.6))
                .add(exp(a.div(-12)).mul(patchy).mul(0.75));
            // Old foam thins out toward the waterline as the water drains back.
            const old = smoothstep(2, 6, tt).toVar();
            If(s.lessThan(0), () => {
              const b = breaker(u, amp, tt);
              const e = b.H.mul(b.prof);
              If(e.greaterThan(top), () => {
                top.assign(e);
                slope.assign(b.H.mul(b.dProf).div(c));
              });
              foam.assign(
                max(
                  foam,
                  b.broken
                    .mul(smoothstep(-0.35, 0, tt))
                    .mul(trail(max(tt, 0)))
                    .mul(mix(float(1), smoothstep(0, 3.5, u), old)),
                ),
              );
            }).Else(() => {
              const R = amp
                .mul(0.45)
                .add(0.55)
                .mul(small.r.mul(0.5).add(0.75))
                .mul(R0);
              const D = sqrt(R.mul(2 / SWASH_G)).mul(2);
              const x = tt.div(D);
              const reach = R.mul(4).mul(x).mul(x.oneMinus()).toVar(); // where the sheet's edge is now
              const left = sqrt(max(s.div(R).oneMinus(), 0)).toVar();
              const passed = tt.sub(D.mul(0.5).mul(left.oneMinus())); // since its front came by
              const under = smoothstep(0, 0.3, reach.sub(s))
                .mul(tt.greaterThan(0).select(1, 0))
                .toVar();
              const fresh = exp(passed.div(-0.5))
                .mul(0.95)
                .add(exp(passed.div(-5)).mul(0.5).mul(patchy));
              foam.assign(
                max(
                  foam,
                  under.mul(
                    mix(
                      trail(max(passed, 0)).mul(old.oneMinus()),
                      fresh,
                      smoothstep(0, 2.5, s),
                    ),
                  ),
                ),
              );
              film.assign(max(film, under));
              // Sand the sheet has drained off, and the line of foam it left at the top of its run.
              const dry = tt.sub(D.mul(0.5).mul(left.add(1)));
              wet.assign(
                max(
                  wet,
                  dry
                    .greaterThan(0)
                    .and(R.greaterThan(s))
                    .select(exp(dry.div(-28)), 0),
                ),
              );
              const m = s.sub(R).div(0.16);
              const since = tt.sub(D.mul(0.5));
              foam.assign(
                max(
                  foam,
                  since.greaterThan(0).select(
                    exp(m.mul(m).negate())
                      .mul(exp(since.div(-7)))
                      .mul(0.4),
                    0,
                  ),
                ),
              );
            });
          }
          // Sand in reach of the bigger waves never quite dries.
          wet.assign(
            max(
              max(wet, film),
              smoothstep(
                R0 * 1.15,
                R0 * 0.5,
                s.add(patchy.sub(0.5).mul(4)),
              ).mul(0.7),
            ),
          );
          If(close.and(foam.greaterThan(0.02)), () => {
            const far = smoothstep(SHORE.detail.mul(0.6), SHORE.detail, dist);
            foam.assign(
              mix(foamLace(q, foam, fw), pow(foam.min(1), 1.35), far),
            );
          }).Else(() => {
            foam.assign(pow(foam.min(1), 1.35));
          });
          o.assign(
            vec4(foam.mul(0.95), film, wet, slope).mul(
              smoothstep(SHORE_RANGE, SHORE_RANGE * 0.65, dist),
            ),
          );
        });
      },
    );
    return o;
  })();

export const WET_SAND = color(0x8a7a52);
/** Sea over the sloping bed: sand shows through the first metres. u: metres out from the waterline. */
export const overSand = (water: Node, u: Node): Node =>
  mix(
    WET_SAND.mul(mix(vec3(1), color(0x9fe0d8), smoothstep(0, 12, u)) as Node),
    water,
    exp(u.mul(BED * -1.3)).oneMinus(),
  );
/**
 * Sea depth for the colour bands: a shelf of sand that deepens slowly from the beach, instead of starting 30 m down, and
 * slopes away into the real depth some hundreds of metres out; here wide, there next to nothing (d1: the 900 m noise). s: as in shoreAt
 * (so by 1 km out it is the real depth whatever the noise).
 */
export const shelfDepth = (h: Node, s: Node, d1: Node): Node => {
  const pinch = smoothstep(0.08, 0.42, d1).mul(5); // in spots the deep comes almost up to the sand
  const out = s.negate().mul(d1.mul(0.7).add(1).max(0.4).add(pinch)).toVar();
  const sand = out.mul(-0.05).sub(out.mul(out).mul(5e-5));
  return mix(
    max(h, sand),
    h,
    max(smoothstep(250, 1_100, out), smoothstep(550, 950, s.negate())),
  ).min(0);
};
