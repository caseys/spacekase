// Terrain height: one deterministic function used by the simulation (ground
// contact, radar altitude) and the renderer (terrain chunks), so what you see is
// what you land on. Input: planet-fixed unit direction. Output: metres above the
// body's mean radius. Pure TypeScript, no DOM: runs in any worker.

import { greatGround, profile, strewn } from "./basins";
import { LAUNCH_SITE, WIDER } from "../config";
import {
  EASE,
  HOME,
  PAD_RAISE,
  graded,
  padsUp,
  sitesBy,
  tarmacUp,
  toLevel,
} from "./sites";
import { BODIES, SELENE, WORLDS } from "../sim/bodies";
import { INLAND, PORTS } from "./cityList";
import { townsBy } from "./towns";
import { CRATER_SCALES, layered, type Blocks } from "./layers";
import { impactAt } from "./impacts";
import { pictureAt } from "./pictures";
import type { Vec3 } from "../sim/vec";
import { ICE_LEVEL, VOLCANOES, cone } from "./vents";

// ---- 3D simplex noise (Gustavson), seeded ------------------------------------------
const GRAD = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];
const PERM = new Uint8Array(512);
const PERM12 = new Uint8Array(512);
{
  let s = 0x2f6b9a31;
  const rnd = () =>
    ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0) >>> 0) /
    4294967296;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
    PERM12[i] = PERM[i] % 12;
  }
}
const F3 = 1 / 3;
const G3 = 1 / 6;

/** Simplex noise in [-1, 1]. */
export function noise3(x: number, y: number, z: number): number {
  const s = (x + y + z) * F3;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const k = Math.floor(z + s);
  const t = (i + j + k) * G3;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const z0 = z - (k - t);
  let i1;
  let j1;
  let k1;
  let i2;
  let j2;
  let k2;
  if (x0 >= y0) {
    if (y0 >= z0) {
      i1 = 1;
      j1 = 0;
      k1 = 0;
      i2 = 1;
      j2 = 1;
      k2 = 0;
    } else if (x0 >= z0) {
      i1 = 1;
      j1 = 0;
      k1 = 0;
      i2 = 1;
      j2 = 0;
      k2 = 1;
    } else {
      i1 = 0;
      j1 = 0;
      k1 = 1;
      i2 = 1;
      j2 = 0;
      k2 = 1;
    }
  } else {
    if (y0 < z0) {
      i1 = 0;
      j1 = 0;
      k1 = 1;
      i2 = 0;
      j2 = 1;
      k2 = 1;
    } else if (x0 < z0) {
      i1 = 0;
      j1 = 1;
      k1 = 0;
      i2 = 0;
      j2 = 1;
      k2 = 1;
    } else {
      i1 = 0;
      j1 = 1;
      k1 = 0;
      i2 = 1;
      j2 = 1;
      k2 = 0;
    }
  }
  const x1 = x0 - i1 + G3;
  const y1 = y0 - j1 + G3;
  const z1 = z0 - k1 + G3;
  const x2 = x0 - i2 + 2 * G3;
  const y2 = y0 - j2 + 2 * G3;
  const z2 = z0 - k2 + 2 * G3;
  const x3 = x0 - 1 + 0.5;
  const y3 = y0 - 1 + 0.5;
  const z3 = z0 - 1 + 0.5;
  const ii = i & 255;
  const jj = j & 255;
  const kk = k & 255;
  let n = 0;
  const corner = (tt: number, g: number, a: number, b: number, c: number) => {
    if (tt < 0) return 0;
    tt *= tt;
    const gr = GRAD[g];
    return tt * tt * (gr[0] * a + gr[1] * b + gr[2] * c);
  };
  n += corner(
    0.6 - x0 * x0 - y0 * y0 - z0 * z0,
    PERM12[ii + PERM[jj + PERM[kk]]],
    x0,
    y0,
    z0,
  );
  n += corner(
    0.6 - x1 * x1 - y1 * y1 - z1 * z1,
    PERM12[ii + i1 + PERM[jj + j1 + PERM[kk + k1]]],
    x1,
    y1,
    z1,
  );
  n += corner(
    0.6 - x2 * x2 - y2 * y2 - z2 * z2,
    PERM12[ii + i2 + PERM[jj + j2 + PERM[kk + k2]]],
    x2,
    y2,
    z2,
  );
  n += corner(
    0.6 - x3 * x3 - y3 * y3 - z3 * z3,
    PERM12[ii + 1 + PERM[jj + 1 + PERM[kk + 1]]],
    x3,
    y3,
    z3,
  );
  return 32 * n;
}

/** What makes a world from a mod another one than ours of the same formula: added to wherever noise is looked up, and to what craters start from. 0 for ours. */
let shift = 0;
let dice = 0;
/** One layer of noise, for this world. */
const wave = (x: number, y: number, z: number) =>
  noise3(x + shift, y + shift, z - shift);

function fbm(d: Vec3, freq: number, oct: number, off = 0): number {
  let a = 1;
  let f = freq;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += a * wave(d[0] * f + off, d[1] * f - off, d[2] * f + 2 * off);
    norm += a;
    a *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}
function ridged(d: Vec3, freq: number, oct: number, off = 0): number {
  let a = 1;
  let f = freq;
  let sum = 0;
  let norm = 0;
  let w = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(wave(d[0] * f + off, d[1] * f + off, d[2] * f - off));
    n *= n * w;
    w = Math.min(1, n * 2);
    sum += a * n;
    norm += a;
    a *= 0.5;
    f *= 2.1;
  }
  return sum / norm;
}
/** 0 at a, 1 at b, and even at both ends. */
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---- Bodies -------------------------------------------------------------------------
export interface Sample {
  /** How much of it is bare, thrown up by an impact (impacts.ts), 0..1. */
  dug?: number;
  h: number;
  aux: number;
} // aux: Tellus = the continent field (0 at the coast, + inland), Selene = maria (0..1)

const SITE = LAUNCH_SITE;

/**
 * Tellus's homeland: this far from the launch site (rad; 255 km) its coasts and cities lie as many metres off as they did
 * before the worlds were made WIDER: the island, its sea, and the three ports that the weather jobs go to.
 */
const HOMELAND = 0.2;
/** For a distance from home (rad), the one the land there is looked up at: WIDER times as far in the homeland, easing back to the same at the far side. */
function lookedUp(a: number) {
  if (a <= HOMELAND) return a * WIDER;
  const w = Math.PI - HOMELAND;
  const t = (a - HOMELAND) / w;
  return (
    (2 * t ** 3 - 3 * t ** 2 + 1) * HOMELAND * WIDER +
    (t ** 3 - 2 * t ** 2 + t) * w * WIDER +
    (3 * t ** 2 - 2 * t ** 3) * Math.PI +
    (t ** 3 - t ** 2) * w
  );
}
/** Where on Tellus what is looked up at that distance lies (lookedUp the other way round). */
function liesAt(b: number) {
  let lo = 0;
  let hi = Math.PI;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (lookedUp(mid) < b) lo = mid;
    else hi = mid;
  }
  return lo;
}
/** d moved straight toward home or away from it, to the distance `to` makes of its own. */
function fromHome(d: Vec3, to: (a: number) => number): Vec3 {
  const c = d[0] * SITE[0] + d[1] * SITE[1] + d[2] * SITE[2];
  const x = d[0] - c * SITE[0];
  const y = d[1] - c * SITE[1];
  const z = d[2] - c * SITE[2];
  const side = Math.hypot(x, y, z);
  if (!side) return d;
  const a = to(Math.atan2(side, c));
  const k = Math.sin(a) / side;
  const along = Math.cos(a);
  return [
    along * SITE[0] + k * x,
    along * SITE[1] + k * y,
    along * SITE[2] + k * z,
  ];
}

function tellusRaw(d: Vec3, R: number): Sample {
  // Continents, with land guaranteed around the launch site. They, and the island, are looked up at g (lookedUp): far off
  // they are WIDER times the size, at home not. Hills and mountains keep their size everywhere.
  const g = fromHome(d, lookedUp);
  const ds = Math.hypot(g[0] - SITE[0], g[1] - SITE[1], g[2] - SITE[2]);
  let c = fbm(g, 1.8, 7, 11.3) - 0.02;
  const isl = smooth(0.012, 0.035, ds); // island ~11 km radius
  c = Math.max(c, 0.14 * (1 - isl) - isl); // floor fades to -1, so no seam
  let h: number;
  if (c < 0) h = c * 5000 - 30;
  else {
    const land = smooth(0, 0.35, c);
    const hills = fbm(d, 38 * WIDER, 5, 3.1) * 260 * land;
    const m = ridged(d, 11 * WIDER, 6, 7.7);
    const mountains = m * m * 5200 * smooth(0.12, 0.42, c);
    h = c * 700 + Math.max(-c * 700, hills) + mountains;
    h += fbm(d, R / 160, 3, 1.7) * 7 * land; // metre-scale roughness for close range
    // Launch-island relief: hills and a low ridge ring 4-10 km out, clear of the flat pad zone
    // (flattened below) and fading before the coast so the beach stays low.
    // The coast itself wanders, so it also fades over the last ~250 m to the water.
    const rel =
      smooth(0.006, 0.011, ds) *
      (1 - smooth(0.013, 0.018, ds)) *
      smooth(0.003, 0.022, c);
    h += rel * (fbm(g, 140, 4, 8.3) * 90 + ridged(g, 70, 4, 2.9) ** 2 * 420);
  }
  // Flatten the launch site.
  const f = smooth(0.0028, 0.008, ds);
  h = (HOME.height - PAD_RAISE) * (1 - f) + h * f;
  return { h, aux: c };
}

/** Thalassa: a habitable moon of Magnus: Earth-like continents, shallow seas, green lowlands and mountains; no launch island (aux: the continent field, as Tellus's). */
function gaia(d: Vec3, R: number): Sample {
  const c = fbm(d, 2.1, 7, 41.7) - 0.04;
  let h: number;
  if (c < 0) h = c * 4200 - 25;
  else {
    const land = smooth(0, 0.3, c);
    const hills = fbm(d, 44 * WIDER, 5, 13.1) * 220 * land;
    const m = ridged(d, 12 * WIDER, 6, 27.7);
    h =
      c * 600 +
      Math.max(-c * 600, hills) +
      m * m * 3600 * smooth(0.14, 0.45, c);
    h += fbm(d, R / 160, 3, 21.7) * 7 * land;
  }
  return { h, aux: c };
}

// ---- Cities ------------------------------------------------------------------------------------
// A few big cities and some small ones on Tellus's flat lowlands, found once (deterministically, so the sim,
// workers and renderer all agree), and ports on its coasts (cityList.ts). The ground under each is levelled to its
// centre height, so buildings sit on it; a port's goes down to the water and no further.
// render/cities.ts draws them and the terrain shader lights them from orbit.
export interface City {
  dir: Vec3;
  /** radius, m (the built-up area) */ r: number;
  /** ground height, m */ h: number;
  major: boolean;
  seed: number;
  name: string;
  /** It stands on a coast: part of its circle is sea. */ port: boolean;
}
let CITY_LIST: City[] | null = null;
/** m over the sea a port stands, and the continent field (Sample.aux) from which its ground is level: some 200 m from the water (at home; 400 far off). */
const QUAY = 6;
const LEVEL = 0.004;
/** Can something be built here: x m east and z m north of the middle of a city? */
export function dryIn(c: City, x: number, z: number): boolean {
  if (!c.port) return true;
  const R = BODIES[0].radius;
  const d = c.dir;
  const l = Math.hypot(d[0], d[2]);
  const e = [-d[2] / l, 0, d[0] / l];
  const p: Vec3 = [
    d[0] + (e[0] * x + d[1] * e[2] * z) / R,
    d[1] + ((d[2] * e[0] - d[0] * e[2]) * z) / R,
    d[2] + (e[2] * x - d[1] * e[0] * z) / R,
  ];
  const k = Math.hypot(...p);
  return tellusRaw([p[0] / k, p[1] / k, p[2] / k], R).aux > LEVEL;
}
export function cities(): City[] {
  if (CITY_LIST) return CITY_LIST;
  const R = BODIES[0].radius;
  let s = 0x9e3779b1;
  const rnd = () =>
    ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0) >>> 0) /
    4294967296;
  const out: City[] = [];
  const spot = (r: number, minSep: number, major: boolean) => {
    for (let tries = 0; tries < 4000; tries++) {
      const z = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const q = Math.sqrt(1 - z * z);
      const d: Vec3 = [q * Math.cos(a), z, q * Math.sin(a)];
      if (Math.hypot(d[0] - SITE[0], d[1] - SITE[1], d[2] - SITE[2]) < HOMELAND)
        continue; // none inland nearer home than the ports
      if (Math.abs(z) > 0.82) continue; // no polar cities
      if (
        out.some(
          (c) =>
            Math.hypot(d[0] - c.dir[0], d[1] - c.dir[1], d[2] - c.dir[2]) <
            minSep,
        )
      )
        continue;
      const h0 = tellusRaw(d, R).h;
      if (h0 < 12 || h0 > 160) continue;
      // Flat enough all round (rim samples within 60 m of the centre, none under water).
      let ok = true;
      const ar = r / R;
      for (let k = 0; k < 8 && ok; k++) {
        const t = (k / 8) * Math.PI * 2;
        const e: Vec3 = [-d[2], 0, d[0]];
        const el = Math.hypot(e[0], e[2]) || 1;
        const ex = e[0] / el;
        const ez = e[2] / el;
        const nx = d[1] * ez;
        const ny = d[2] * ex - d[0] * ez;
        const nz = -d[1] * ex;
        const p: Vec3 = [
          d[0] + (ex * Math.cos(t) + nx * Math.sin(t)) * ar * 1.3,
          d[1] + ny * Math.sin(t) * ar * 1.3,
          d[2] + (ez * Math.cos(t) + nz * Math.sin(t)) * ar * 1.3,
        ];
        const pl = Math.hypot(p[0], p[1], p[2]);
        p[0] /= pl;
        p[1] /= pl;
        p[2] /= pl;
        const hp = tellusRaw(p, R).h;
        if (hp < 4 || Math.abs(hp - h0) > 70) ok = false;
      }
      if (!ok) continue;
      out.push({
        dir: d,
        r: major ? r * 0.42 : r, // (looked for with room to spare)
        h: h0,
        major,
        seed: Math.floor(rnd() * 1e9),
        name: INLAND[out.length],
        port: false,
      });
      return;
    }
  };
  for (let i = 0; i < 3; i++) spot(7000 + rnd() * 2000, 0.9, true);
  for (let i = 0; i < 11; i++) spot(1500 + rnd() * 1500, 0.3, false);
  PORTS.forEach(([name, at, r], i) => {
    const l = Math.hypot(...at);
    out.push({
      dir: fromHome([at[0] / l, at[1] / l, at[2] / l], liesAt),
      r,
      h: QUAY,
      major: false,
      seed: 7919 * (i + 1),
      name,
      port: true,
    });
  });
  CITY_LIST = out;
  return out;
}

/** Tellus with the ground levelled under each city and town (smoothly, out to 1.5 × its radius). */
function tellus(d: Vec3, R: number): Sample {
  const base = tellusRaw(d, R);
  const level = (c: City) => {
    const cd = d[0] * c.dir[0] + d[1] * c.dir[1] + d[2] * c.dir[2];
    const reach = (c.r * 1.5) / R;
    if (cd < 1 - reach * reach * 0.5) return; // cos of the angle: outside the area
    const ang = Math.acos(Math.min(1, cd)) * R;
    const f = smooth(c.r * 0.95, c.r * 1.5, ang);
    if (c.port && base.aux <= 0) return; // the sea stays the sea
    const h = c.port ? c.h * smooth(0, LEVEL, base.aux) : c.h;
    base.h = h * (1 - f) + base.h * f;
  };
  for (const c of cities()) level(c);
  for (const c of townsBy(d)) level(c);
  return base;
}

// Craters: jittered cells at several scales on the unit sphere.
function hash(x: number, y: number, z: number, s: number) {
  let h =
    Math.imul(x, 0x8da6b343) ^
    Math.imul(y, 0xd8163841) ^
    Math.imul(z, 0xcb1ab31f) ^
    Math.imul(s, 0x165667b1);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/** The pale dust of the young ones among the craters just made, 0 to 1 (only where they differ in age: vary). */
let fresh = 0;
/** The id of the world being sampled where it is one of ours with no air (its craters are of all ages), else 0. */
let bare = 0;
/** under: only those with cells smaller than this (of the world's radius). vary: some are worn shallow, some new. */
function craters(
  d: Vec3,
  R: number,
  density: number,
  under = 1,
  vary = bare > 0,
): number {
  let total = 0;
  fresh = 0;
  CRATER_SCALES.forEach((cell, si) => {
    if (cell > under) return;
    const qx = d[0] / cell;
    const qy = d[1] / cell;
    const qz = d[2] / cell;
    const fx = Math.floor(qx);
    const fy = Math.floor(qy);
    const fz = Math.floor(qz);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (let c = -1; c <= 1; c++) {
          const X = fx + a;
          const Y = fy + b;
          const Z = fz + c;
          // Where craters thin out, the last ones sink away: one would otherwise stop dead where the density crosses its number.
          const left = density * 0.3 - hash(X, Y, Z, dice + si * 7 + 1);
          if (left <= 0) continue;
          // Only the cells next to this one are looked at, and a crater can reach further (its centre is moved onto the sphere): it is gone by the edge of what looks at it.
          const edge = Math.min(
            qx - X + 1,
            X + 2 - qx,
            qy - Y + 1,
            Y + 2 - qy,
            qz - Z + 1,
            Z + 2 - qz,
          );
          // Crater centre: random point in the cell, projected onto the sphere.
          let px = (X + hash(X, Y, Z, dice + si * 7 + 2)) * cell;
          let py = (Y + hash(X, Y, Z, dice + si * 7 + 3)) * cell;
          let pz = (Z + hash(X, Y, Z, dice + si * 7 + 4)) * cell;
          const pl = Math.hypot(px, py, pz);
          if (pl < 1e-9) continue;
          px /= pl;
          py /= pl;
          pz /= pl;
          const rc =
            cell * (0.08 + 0.26 * hash(X, Y, Z, dice + si * 7 + 5) ** 2);
          const x = Math.hypot(d[0] - px, d[1] - py, d[2] - pz) / rc;
          if (x >= 2) continue;
          // Mature bowl: depth ≈ 0.1 × diameter, walls under ~20°, a low rim and ejecta apron.
          // Big (complex) craters are relatively shallower.
          const young = vary ? hash(X, Y, Z, dice + si * 7 + 6) : 0.6;
          const depth =
            Math.min(rc * R * 0.2, 500 + rc * R * 0.05) *
            (vary ? 0.3 + young : 1);
          const rim = depth * 0.25;
          const q = 1 - x * x;
          // (only the sizes that the maps and the far tiles can hold)
          if (vary && young > 0.965 && si < 3)
            fresh = Math.max(fresh, smooth(2, 0.9, x));
          // Away from Selene the larger ones have the flat floors, steps and peaks of the great ones.
          total +=
            (bare && bare !== SELENE.id && si < 3
              ? profile(x, depth, 1 - young, rc * R > 3000)
              : x < 1
                ? -depth * q * q + rim * x ** 4
                : rim * (2 - x) ** 2) *
            smooth(0, 0.12, edge) *
            smooth(0, 0.006, left);
        }
      }
    }
  });
  return total;
}

/** Selene itself: highlands, the great features (basins.ts) and the lattice of small craters. aux: how dark the ground is. */
function luna(d: Vec3, R: number): Sample {
  const rough = fbm(d, 9, 3, 9.1);
  const base = fbm(d, 1.9, 5, 4.4);
  const g = greatGround(d, R, 500 + rough * 800, base, noise3);
  let h = g.h + craters(d, R, 1 - 0.7 * g.mare, 1, true) * (1 - 0.3 * g.mare);
  h += fbm(d, R / 150, 3, 2.2) * 1.5;
  // Greys: highlands mottled, with smoother, darker plains between; the maria of several ages, and black patches in them.
  const [x, y, z] = d;
  const plains = smooth(0.05, 0.45, noise3(x * 5.3, y * 5.3, z * 5.3));
  const age = noise3(x * 4.1 + 11, y * 4.1, z * 4.1);
  const black = smooth(0.2, 0.8, noise3(x * 6, y * 6 + 3, z * 6));
  const high = 0.13 + 0.16 * rough + 0.17 * plains;
  // (the lava came in many flows, each its own grey)
  const flows = noise3(x * 17, y * 17, z * 17 + 7);
  const sea = Math.min(
    1,
    Math.max(0.62, 0.8 + 0.3 * age) + 0.16 * black + 0.07 * flows,
  );
  let aux = high + (sea - high) * g.mare;
  aux = Math.max(0, Math.min(1, aux)) * (1 - 0.9 * Math.max(g.bright, fresh));
  return { h, aux };
}

/** A world with no air has great craters of its own over its formula: dug into h as far as `dug`, and how pale the young ones' dust is. */
function great(d: Vec3, R: number, count: number, dug = 1) {
  if (!bare) return { h: 0, bright: 0 };
  fresh = 0;
  const g = strewn(d, R, bare, count, noise3);
  return { h: g.h * dug, bright: g.bright };
}

function selene(d: Vec3, R: number): Sample {
  if (bare === SELENE.id) return luna(d, R);
  const base = fbm(d, 1.6, 5, 4.4);
  const mare = smooth(0.05, 0.25, base);
  let h = (1 - mare) * (900 + fbm(d, 6 * WIDER, 5, 9.1) * 900) - mare * 1300;
  const g = great(d, R, 220, 1 - 0.8 * mare);
  h += g.h + craters(d, R, 1 - 0.55 * mare);
  h += fbm(d, R / 150, 3, 2.2) * 1.5;
  return { h, aux: mare * (1 - g.bright) };
}

/** A small, dark, lumpy rubble pile, thick with craters (Ochre's moons; Cinder's ground under its ice). */
function rubble(d: Vec3, R: number): Sample {
  let h =
    fbm(d, 2.4 * WIDER, 4, 6.7) * 420 + ridged(d, 5 * WIDER, 3, 1.9) * 160;
  const g = great(d, R, 200);
  h += g.h + craters(d, R, 1.1) * 0.7;
  h += fbm(d, R / 70, 3, 3.3) * 2;
  return { h, aux: 0 };
}

/**
 * Cinder: the rubble pile, its low ground filled to one level with ice (flat enough to stand on), and a few volcanoes
 * (terrain/vents.ts).
 */
function icefire(d: Vec3, R: number): Sample {
  // Wide low basins, where the ice lies, among the rubble.
  const basin = smooth(0.05, -0.3, fbm(d, 1.3, 3, 4.1));
  let h = rubble(d, R).h - basin * 700;
  for (const v of VOLCANOES) {
    const x = Math.hypot(d[0] - v.at[0], d[1] - v.at[1], d[2] - v.at[2]) * R;
    h += cone(x, v.high, v.foot);
  }
  // The ice: a smooth max with the level, so the shore bends up gently and the middle is flat.
  const k = 24;
  const under = ICE_LEVEL - h;
  const filled = ICE_LEVEL + 0.5 * (Math.hypot(under, k) - under);
  // aux: up to 0.5, how much the ice covers; above it, how thick it lies (0.5 + half of it, full at 350 m).
  return {
    h: Math.max(h, filled),
    aux: smooth(-20, 30, under) * 0.5 + smooth(30, 350, under) * 0.5,
  };
}

/** Pyra: dark basalt with glowing lava basins (aux = lava amount). */
function lava(d: Vec3, R: number): Sample {
  const basin = smooth(0.05, -0.2, fbm(d, 2.3, 4, 3.3));
  let h =
    fbm(d, 3 * WIDER, 5, 5.5) * 1100 +
    ridged(d, 7 * WIDER, 4, 2.1) * 2400 * (1 - basin) -
    basin * 900;
  h += great(d, R, 35, 0.8 * (1 - basin)).h + craters(d, R, 0.5) * 0.8;
  h += fbm(d, R / 90, 3, 1.3) * 3;
  return { h, aux: basin };
}
/** Nimbus: low rolling plains under cloud (aux: tone). */
function cloud(d: Vec3, R: number): Sample {
  const h =
    fbm(d, 1.7, 5, 8.8) * 1400 +
    ridged(d, 4.5 * WIDER, 4, 3.4) *
      1500 *
      smooth(0.1, 0.5, fbm(d, 1.2, 3, 2.2)) +
    fbm(d, R / 120, 3, 4.4) * 3;
  return { h, aux: smooth(-0.3, 0.4, fbm(d, 3.1, 3, 1.1)) };
}
/** Ochre: dunes, canyons and a few big craters (aux: light/dark ground). */
function desert(d: Vec3, R: number): Sample {
  const canyon =
    1 -
    Math.abs(
      wave(
        d[0] * 5.5 * WIDER + 3.1,
        d[1] * 5.5 * WIDER,
        d[2] * 5.5 * WIDER - 1.7,
      ),
    );
  let h =
    fbm(d, 1.9, 6, 2.7) * 3200 +
    ridged(d, 8 * WIDER, 5, 6.1) * 3600 -
    smooth(0.9, 0.98, canyon) * 1800;
  h += craters(d, R, 0.4) * 0.7;
  h += fbm(d, R / 100, 3, 5.5) * 4;
  return { h, aux: smooth(-0.4, 0.5, fbm(d, 4.2, 4, 7.7)) };
}
/** Rime: cracked ice crust and old craters (aux: blue ice vs frost). */
function ice(d: Vec3, R: number): Sample {
  const k = 9 * WIDER;
  const crack = 1 - Math.abs(wave(d[0] * k + 1.3, d[1] * k + 4.1, d[2] * k));
  let h =
    fbm(d, 2.6, 5, 9.9) * 1300 +
    ridged(d, 6 * WIDER, 4, 4.4) * 1800 -
    smooth(0.93, 0.99, crack) * 500;
  // (ice sags: the great ones are shallow)
  const g = great(d, R, 200, 0.5);
  h += g.h + craters(d, R, bare ? 0.6 : 0.35) * 0.7;
  h += fbm(d, R / 90, 3, 2.2) * 2;
  const frost = bare ? 1 - 0.85 * Math.max(g.bright, fresh) : 1;
  return { h, aux: smooth(-0.3, 0.5, fbm(d, 3.3, 4, 6.6)) * frost };
}
/**
 * Glacies: an ocean world under an ice shell, tidally locked. The Magnus-facing hemisphere (body-fixed −X) is warmed by the
 * giant's tides and radiation, so the shell has melted into open sea around the sub-planet point, ringed by broken pack ice;
 * the far side is cracked, ridged ice (aux: blue crack ice vs frost). Sea level is 0.
 */
function icewater(d: Vec3, R: number): Sample {
  const k = 7 * WIDER;
  const crack =
    1 - Math.abs(wave(d[0] * k + 5.3, d[1] * k + 1.9, d[2] * k + 8.1));
  const shell =
    fbm(d, 2.2, 4, 3.3) * 420 +
    ridged(d, k, 4, 1.7) * 360 -
    smooth(0.9, 0.985, crack) * 260 +
    240;
  const facing = -d[0] + fbm(d, 3.4, 3, 9.1) * 0.16; // 1 at the sub-planet point
  const melt = smooth(0.32, 0.5, facing);
  const floes =
    smooth(0.58, 0.75, fbm(d, 26 * WIDER, 3, 6.6)) *
    smooth(0.18, 0.34, facing) *
    (1 - smooth(0.42, 0.55, facing));
  let h =
    shell * (1 - melt) +
    (-700 + fbm(d, 5 * WIDER, 3, 2.9) * 90) * melt +
    floes * 60 * melt;
  h += craters(d, R, 0.12) * 0.25 * (1 - melt);
  h += fbm(d, R / 90, 3, 2.2) * 1.5 * (1 - melt);
  return {
    h,
    aux:
      smooth(-0.3, 0.5, fbm(d, 3.3, 4, 6.6)) * 0.6 +
      smooth(0.9, 0.97, crack) * 0.4,
  };
}
const flat = (): Sample => ({ h: 0, aux: 0 });
const RECIPES: Record<string, (d: Vec3, R: number) => Sample> = {
  tellus,
  selene,
  rubble,
  icefire,
  star: flat,
  gas: flat,
  lava,
  cloud,
  desert,
  ice,
  icewater,
  gaia,
};

/** How thick small craters lie where a picture gives the shape, by the formula it is said to be like. */
const PITTED: Record<string, number> = {
  selene: 0.8,
  rubble: 1,
  lava: 0.4,
  desert: 0.25,
  ice: 0.3,
  icewater: 0.1,
};
/** The ground of a picture. Its points lie a few hundred metres to a few km apart: between them it is ours, rougher where the picture is steep. */
function pictured(
  bodyId: number,
  d: Vec3,
  R: number,
  like: string,
  p: { low: number; high: number; detail: number; wide: number },
): Sample {
  const { v, change } = pictureAt(bodyId, d);
  let h = p.low + v * (p.high - p.low);
  const apart = (2 * Math.PI * R) / p.wide;
  const steep = Math.min(1, (change * (p.high - p.low)) / apart);
  if (p.detail > 0) {
    const f = R / (apart * 1.5);
    const oct = Math.max(2, Math.min(9, Math.ceil(Math.log2(apart / 6))));
    let more = fbm(d, f, oct, 5.7) * apart * (0.012 + 0.2 * steep);
    more += fbm(d, R / 120, 3, 3.1) * 2;
    if (PITTED[like])
      more += craters(d, R, PITTED[like], (apart * 2) / R) * 0.7;
    h += more * p.detail;
  }
  // Lava lies in the low places; elsewhere pale and dark ground in patches.
  const aux =
    like === "lava"
      ? smooth(0.3, 0.12, v)
      : smooth(-0.3, 0.4, fbm(d, 3.1, 4, 1.1));
  return { h, aux };
}

/** The blocks of this file, for ground made of layers (layers.ts). */
const BLOCKS: Blocks = {
  fbm,
  ridged,
  craters: (d, R, density, seed) => {
    const was = dice;
    dice += seed * 13;
    const h = craters(d as Vec3, R, density);
    dice = was;
    return h;
  },
};

/** The ground as nature left it (and cities made it), without the launch sites. */
export function natural(bodyId: number, d: Vec3, R: number): Sample {
  const { recipe, seed, height, picture, layers } = BODIES[bodyId].terrain;
  if (seed === undefined) {
    bare = BODIES[bodyId].atmosphere ? 0 : bodyId;
    const own = RECIPES[recipe](d, R);
    bare = 0;
    return own;
  }
  shift = seed * 17.31;
  dice = seed * 101;
  let out: Sample;
  if (picture) out = pictured(bodyId, d, R, recipe, picture);
  // Layers alone: the formula's hills are scaled away, but patches of pale and dark ground are left.
  else if (layers && height === 0)
    out = {
      h: 0,
      aux: recipe === "lava" ? 0 : smooth(-0.3, 0.4, fbm(d, 3.1, 4, 1.1)),
    };
  else out = RECIPES[recipe](d, R);
  out.h *= height ?? 1;
  if (layers) out.h += layered(layers, d, R, BLOCKS);
  shift = dice = 0;
  return out;
}

export function sampleTerrain(bodyId: number, d: Vec3, R: number): Sample {
  const out = natural(bodyId, d, R);
  const hit = impactAt(bodyId, d, R, noise3);
  if (hit) {
    out.h += hit.h;
    out.dug = hit.dug;
  }
  const near = sitesBy(bodyId, d);
  // First the far ends of every deep cut and fill, then the level ground itself: a pad next to a runway's bank stays level.
  // (The home island is made for what is built on it: tellusRaw.)
  for (const s of near) {
    if (!s.strips.length || s.id === HOME.id || toLevel(s, d, R) < EASE)
      continue;
    const at = s.ground;
    out.h = at + graded(s, d, R, out.h - at);
  }
  for (const s of near) {
    if (s.id === HOME.id || toLevel(s, d, R) >= EASE) continue;
    const at = s.ground;
    return { ...out, h: at + graded(s, d, R, out.h - at) };
  }
  return out;
}

/** Height of the solid (or water) surface: oceans count as ground at sea level. */
export function surfaceHeight(bodyId: number, d: Vec3, R: number): number {
  const h = sampleTerrain(bodyId, d, R).h;
  return BODIES[bodyId].ocean ? Math.max(h, 0) : h;
}

/** Highest the terrain can reach, to skip height lookups well above it. */
export const MAX_HEIGHT: Readonly<Record<number, number>> = Object.fromEntries(
  WORLDS.map((b) => [b.id, b.terrain.maxHeight]),
);

/** Oceans cover everything below height 0 (workers: heights are clamped to sea level). */
export const isOcean = (bodyId: number) => BODIES[bodyId].ocean;
/**
 * Worlds with real beaches: their aux is the continent field, smooth and 0 at the waterline, so the distance to the water is
 * known on both sides of it (surf, wet sand and shallows: render/shore.ts). A picture or layers move the coast off that line.
 */
export const hasBeaches = (bodyId: number) => {
  const { recipe, picture, layers } = BODIES[bodyId].terrain;
  return (recipe === "tellus" || recipe === "gaia") && !picture && !layers;
};
/** Bodies with weather get a cloud-coverage channel in their data map. */
export const hasClouds = (bodyId: number) => !!BODIES[bodyId].atmosphere;

/** Outward surface normal (planet-fixed) at direction d, from heights `baseline` metres apart. */
export function surfaceNormal(
  bodyId: number,
  d: Vec3,
  R: number,
  baseline = 4,
): Vec3 {
  const ref: Vec3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cx = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const nz = (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const e1 = nz(cx(ref, d));
  const e2 = cx(d, e1);
  const k = baseline / R;
  const at = (x: Vec3) => {
    const u = nz(x);
    const r = R + surfaceHeight(bodyId, u, R);
    return [u[0] * r, u[1] * r, u[2] * r] as Vec3;
  };
  const p0 = at(d);
  const p1 = at([d[0] + e1[0] * k, d[1] + e1[1] * k, d[2] + e1[2] * k]);
  const p2 = at([d[0] + e2[0] * k, d[1] + e2[1] * k, d[2] + e2[2] * k]);
  const n = nz(
    cx(
      [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
      [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]],
    ),
  );
  return n[0] * d[0] + n[1] * d[1] + n[2] * d[2] < 0
    ? [-n[0], -n[1], -n[2]]
    : n;
}

/** Cloud coverage 0..1 on Tellus: storm belts near the equator and mid-latitudes, clear subtropics. */
export function cloudCoverage(d: Vec3): number {
  const lat = Math.abs(d[1]);
  const belts =
    0.55 * Math.exp(-(((lat - 0.05) / 0.12) ** 2)) +
    0.45 * Math.exp(-(((lat - 0.8) / 0.15) ** 2));
  // (Weather is the same size on a wider world; the belts go by latitude.)
  const n =
    fbm(d, 3.2 * WIDER, 5, 21.7) * 0.9 + fbm(d, 11 * WIDER, 3, 5.3) * 0.35;
  return Math.min(1, Math.max(0, n + belts - 0.05));
}

/**
 * Solid ground for contact (landing, debris): the terrain, or the raised launch-pad deck where it
 * stands (the flame trench between the deck halves stays open, apart from the launch table at
 * its centre), with the ramps and stairs up to it, or a runway's tarmac. Planet-fixed unit direction d.
 */
export function groundHeight(bodyId: number, d: Vec3, R: number): number {
  const h = surfaceHeight(bodyId, d, R) + tarmacUp(bodyId, d, R);
  return Math.max(h, padsUp(bodyId, d, R));
}
/** The same under a planet-fixed point. */
export function groundUnder(bodyId: number, pf: Vec3): number {
  const l = Math.hypot(pf[0], pf[1], pf[2]);
  return groundHeight(
    bodyId,
    [pf[0] / l, pf[1] / l, pf[2] / l],
    BODIES[bodyId].radius,
  );
}
/** A point where the ground was h high, moved up or down with it to where that is now: the terrain changes as the game is worked on. */
export function onGround(bodyId: number, pf: Vec3, h: number): Vec3 {
  const d = groundUnder(bodyId, pf) - h;
  const k = 1 + d / Math.hypot(pf[0], pf[1], pf[2]);
  return Math.abs(d) < 0.01 ? pf : [pf[0] * k, pf[1] * k, pf[2] * k];
}
