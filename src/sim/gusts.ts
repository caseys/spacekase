import type { AirLoads } from "./aero";
import { type Body } from "./bodies";
import {
  add,
  cross,
  dot,
  norm,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";
import { atBody, atWorld } from "./axis";
import { poleOf } from "./pole";

/**
 * Rough air: gusts that rock a ship, strongest near the ground on a rough day and in a band high up, where the fast winds are.
 * They hang in the air and a ship flies through them, so the faster it goes the quicker they come; each fades into another within
 * a minute or so, the small ones sooner. They push one way as much as the other: there is no rising air to climb in. The same place at the same time is as rough for everybody who comes by.
 *
 * After the usual way to describe turbulence (Dryden, von Kármán): eddies of many sizes, the big ones strongest, and near the
 * ground none reaches further up than it stands.
 */
const SIZES = [640, 260, 105, 42, 17]; // m
const FALL = 0.79; // each size is this much weaker than the one 2 times larger
const PART = (() => {
  const a = SIZES.map((L) => FALL ** Math.log2(SIZES[0] / L));
  const all = Math.hypot(...a);
  return a.map((x) => x / all / 0.4); // 0.4: how much the noise below wanders about 0
})();
const FADE = 9; // m/s: one of size L gives way to the next in L / this, s

/** -1 to 1 at a whole place, always the same there. */
function at(x: number, y: number, z: number, k: number) {
  let h =
    Math.imul(x, 0x27d4eb2d) ^
    Math.imul(y, 0x165667b1) ^
    Math.imul(z, 0x1b873593) ^
    Math.imul(k, 0x2545f491);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x7fffffff - 1;
}
const ease = (u: number) => u * u * u * (u * (u * 6 - 15) + 10);
/** Smooth noise, one number each for seeds k, k + 1, ... */
function noise(x: number, y: number, z: number, k: number, to: number[]) {
  const X = Math.floor(x);
  const Y = Math.floor(y);
  const Z = Math.floor(z);
  const u = ease(x - X);
  const v = ease(y - Y);
  const w = ease(z - Z);
  for (let i = 0; i < to.length; i++) {
    let s = 0;
    for (let c = 0; c < 8; c++) {
      const a = c & 1;
      const b = (c >> 1) & 1;
      const d = c >> 2;
      s +=
        (a ? u : 1 - u) *
        (b ? v : 1 - v) *
        (d ? w : 1 - w) *
        at(X + a, Y + b, Z + d, k + i);
    }
    to[i] = s;
  }
}

const PATCH = 45_000; // m: how far it is from calm air to rough
const HOUR = 5_400; // s: how long that lasts
const two = [0, 0];
/** A shock in the air (worker.ts sets it): as hard as `hard`, until sim time `until`. */
export const shock = { hard: 0, until: -Infinity };
/** How hard it is at time t. */
export const shockAt = (t: number) => (t < shock.until ? shock.hard : 0);
/** How hard it blows about, m/s (the usual gust). r: world, from the body's middle, m; altitude: above sea level; height: above the ground, m. */
export function roughness(
  b: Body,
  r: Vec3,
  altitude: number,
  height: number,
  t: number,
) {
  const a = b.atmosphere;
  if (!a || altitude >= a.top) return 0;
  const n = t / HOUR;
  const p = atBody(b, t, r);
  noise(p[0] / PATCH + n, p[1] / PATCH, p[2] / PATCH - n, 90, two);
  const day = Math.max(0, Math.min(1, 0.5 + two[0]));
  const high = Math.max(0, Math.min(1, 0.5 + two[1] * 1.4));
  const H = a.scaleHeight;
  const low = Math.exp(-((Math.max(0, height) / (0.22 * H)) ** 2));
  const jet = Math.exp(-(((altitude / H - 1.5) / 0.4) ** 2));
  return Math.max(
    (a.rough ?? 1) *
      (low * (0.4 + 2.2 * day * day) +
        jet * 4 * high * high +
        0.2 * Math.exp(-altitude / (3 * H))),
    shockAt(t), // (in the air only: a shock is a thing of the air)
  );
}

const three = [0, 0, 0];
const next = [0, 0, 0];
/** The gust here, planet-fixed, m/s. strength: from roughness. */
export function gustAt(p: Vec3, height: number, strength: number, t: number) {
  const out: Vec3 = [0, 0, 0];
  if (!(strength > 0)) return out;
  const r = Math.hypot(...p) || 1;
  const up: Vec3 = [p[0] / r, p[1] / r, p[2] / r];
  for (const [i, L] of SIZES.entries()) {
    const n = (t * FADE) / L;
    const turn = (ease(n - Math.floor(n)) * Math.PI) / 2; // as strong all the while
    const seed = (k: number) => 1000 + (Math.floor(n) + k) * 16 + i * 3;
    noise(p[0] / L, p[1] / L, p[2] / L, seed(0), three);
    noise(p[0] / L, p[1] / L, p[2] / L, seed(1), next);
    for (let a = 0; a < 3; a++)
      three[a] = three[a] * Math.cos(turn) + next[a] * Math.sin(turn);
    const k = PART[i] * strength;
    const rise = three[0] * up[0] + three[1] * up[1] + three[2] * up[2];
    const held = 1 - Math.min(1, (2 * Math.max(0, height)) / L); // of the up and down in it
    for (let a = 0; a < 3; a++) out[a] += k * (three[a] - held * rise * up[a]);
  }
  return out;
}

/** What the gust adds to the push and the turning of the air on a ship, in its own axes. calm: what there is without it. */
export interface Jolt {
  F: Vec3;
  tau: Vec3;
}
/** air: the air on the ship in a gust that rolls by so much and blows so (none: in still air). */
export function joltOf(
  g: Gust,
  air: (roll?: number, gust?: Vec3) => AirLoads | null,
): Jolt | null {
  const calm = air();
  const l = air(g.roll, g.v);
  if (!calm || !l) return null;
  return {
    F: sub(l.F, calm.F),
    tau: sub(add(l.tau, l.damp), add(calm.tau, calm.damp)),
  };
}

const LATE = 0.25; // s
/** What steers it feels a gust a moment late: the torque it makes up for, h s on. was: null: it has been in this one for long. jolt: null: it fades. */
export const feels = (
  was: Vec3 | null,
  jolt: Jolt | null,
  h: number,
): Vec3 | null => {
  const old = Math.exp(-h / LATE);
  if (!jolt) return was && scale(was, old);
  return was ? add(scale(was, old), scale(jolt.tau, 1 - old)) : jolt.tau;
};

/** A gust on a ship: as it blows (world, m/s), and how the air turns about the ship's length, rad/s. */
export interface Gust {
  v: Vec3;
  roll: number;
}
/** r: world, from the body's middle; q: how the ship lies. surfaces: its wings and fins. */
export function gustOn(
  body: Body,
  r: Vec3,
  q: Quat,
  height: number,
  strength: number,
  t: number,
  surfaces: { pos: Vec3 }[],
): Gust {
  const half = surfaces.reduce((m, f) => Math.max(m, Math.abs(f.pos[0])), 1);
  const x = qRotate(q, [1, 0, 0]);
  const z = qRotate(q, [0, 0, 1]); // its belly
  const here = (k: number) => {
    const p = atBody(body, t, add(r, scale(x, k)));
    return atWorld(body, t, gustAt(p, height, strength, t));
  };
  const a = here(half);
  const b = here(-half);
  return {
    v: scale(add(a, b), 0.5),
    roll: -dot(sub(a, b), z) / (2 * half),
  };
}
/** Turning at w, after h s of a torque. I: how it resists turning about each axis. */
export const turnedBy = (w: Vec3, tau: Vec3, I: Vec3, h: number): Vec3 => [
  w[0] + (tau[0] / I[0]) * h,
  w[1] + (tau[1] / I[1]) * h,
  w[2] + (tau[2] / I[2]) * h,
];

/** A steady wind a mod gives as [east, north, up], m/s, at r: the same in the world. */
export function blowing(
  b: Body,
  r: Vec3,
  [east, north, up]: readonly [number, number, number],
): Vec3 {
  const u = norm(r);
  const e = norm(cross(poleOf(b), u));
  return add(add(scale(e, east), scale(cross(u, e), north)), scale(u, up));
}
