/**
 * impacts.ts: holes that crashes and blasts leave in the ground. Each is one more thing the ground's formula adds up
 * (height.ts), so whatever asks for a height sees it: tiles, wrecks, ships and feet. Every thread has to be told the same
 * list (app/craters.ts). There can be hundreds: a place is only asked about those that reach it.
 */
import type { Vec3 } from "../sim/vec";
import { BODIES } from "../sim/bodies";

/** One as the world keeps it. */
export interface Impact {
  body: number;
  /** Where its middle is: unit, planet-fixed. */
  dir: Vec3;
  /** m, from the middle to the crest of its rim. */
  r: number;
  /** Any number: no two are ragged alike. */
  seed: number;
  /** The world's time it was made, s. */
  t: number;
  /** It came in aslant: which way (unit, level), and how many times as long as wide the hole is. */
  way?: Vec3;
  long?: number;
}
/** And as the ground has it now. left: how much of it time hasn't filled in yet, 0..1. */
export type Hole = Impact & { left: number };

/** Of its radius: how deep a new one is, how high its rim stands, how far out the thrown ground lies, and its pale dust where no air stops that. */
export const DEEP = 0.4;
const RIM = 0.09;
const THROWN = 4;
const DUST = 8;
const airy = (body: number) => !!BODIES[body].atmosphere;
/** How far from the middle one changes anything, m. */
export const impactReach = (i: Impact) =>
  i.r * (i.long ?? 1) * (airy(i.body) ? THROWN * 1.3 : DUST);

/** m to a side of the cells they are looked up by. */
const CELL = 500;
type Cells = Map<number, Hole[]>;
let all: readonly Hole[] = [];
const by = new Map<number, Cells>();
const key = (x: number, y: number, z: number) =>
  (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) |
  0;
/** list: the oldest first. */
export function setImpacts(list: readonly Hole[]) {
  all = list;
  by.clear();
  for (const i of list) {
    let cells = by.get(i.body);
    if (!cells) by.set(i.body, (cells = new Map()));
    const R = BODIES[i.body].radius;
    const m = impactReach(i);
    const [from, to] = [-m, m].map((o) =>
      i.dir.map((c) => Math.floor((c * R + o) / CELL)),
    );
    const keys = new Set<number>();
    for (let x = from[0]; x <= to[0]; x++)
      for (let y = from[1]; y <= to[1]; y++)
        for (let z = from[2]; z <= to[2]; z++) keys.add(key(x, y, z));
    for (const k of keys) {
      const had = cells.get(k);
      if (had) had.push(i);
      else cells.set(k, [i]);
    }
  }
}
export const impacts = () => all;
/** Those that change the ground within m of unit direction d. */
export const impactsBy = (body: number, d: Vec3, R: number, m: number) =>
  all.filter(
    (i) =>
      i.body === body &&
      Math.hypot(d[0] - i.dir[0], d[1] - i.dir[1], d[2] - i.dir[2]) * R <
        m + impactReach(i),
  );

const ease = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface Dent {
  /** m higher or lower. */
  h: number;
  /** How much of it is newly thrown up and bare, 0..1. */
  dug: number;
  /** How many boulders lie there, 0..1. */
  stones: number;
}
/** What they do to the ground at d (null: nothing). noise: smooth, -1..1, about 1 from hump to hump. */
export function impactAt(
  body: number,
  d: Vec3,
  R: number,
  noise: (x: number, y: number, z: number) => number,
): Dent | null {
  const cells = by.get(body);
  const near = cells?.get(
    key(
      Math.floor((d[0] * R) / CELL),
      Math.floor((d[1] * R) / CELL),
      Math.floor((d[2] * R) / CELL),
    ),
  );
  if (!near) return null;
  const air = airy(body);
  const out: Dent = { h: 0, dug: 0, stones: 0 };
  for (const { dir, r, seed, left, way: to, long = 1 } of near) {
    const at = [d[0] - dir[0], d[1] - dir[1], d[2] - dir[2]].map(
      (v) => (v * R) / r,
    );
    let far = Math.hypot(at[0], at[1], at[2]);
    if (far >= DUST * long * 1.3) continue;
    // Aslant, the hole is drawn out along its way, and most of what is thrown lands ahead.
    let ahead = 0;
    if (to) {
      const on = at[0] * to[0] + at[1] * to[1] + at[2] * to[2];
      ahead = (on / Math.max(far, 0.05)) * (long - 1);
      for (let c = 0; c < 3; c++) at[c] -= to[c] * on * (1 - 1 / long);
      far = Math.hypot(at[0], at[1], at[2]);
    }
    // Which way from the middle, for what differs from side to side: the line of its rim, and the rays.
    const way = at.map((v) => v / Math.max(far, 0.05));
    const bent = (k: number, s: number) =>
      noise(way[0] * k + seed + s, way[1] * k - seed, way[2] * k + s);
    const x = far / (1 + 0.13 * bent(1.6, 0) + 0.05 * bent(4, 9));
    const lumps = (k: number) =>
      noise(at[0] * k + seed, at[1] * k, at[2] * k - seed);
    const rim = RIM * r * (1 + 0.45 * bent(2.2, 3));
    const deep = DEEP * r;
    const h =
      x < 1
        ? // A bowl, its floor flat with what slid back in.
          -deep +
          (deep + rim) * ease(0.12, 1.12, x) * (1 / ease(0.12, 1.12, 1)) +
          0.05 * r * lumps(3.1) * (1 - x * x)
        : (rim / x ** 3 + 0.035 * r * lumps(2.3) * ease(3, 1.1, x)) *
          ease(THROWN, THROWN * 0.5, x);
    // (a new one takes the place of what was there, or one crash after another would dig to the middle of the world)
    out.h = out.h * (1 - left * ease(1.2, 0.8, x)) + h * left;
    const flung = far / Math.max(0.5, 1 + 0.8 * ahead);
    const ray = ease(0.05, 0.4, bent(3.4, 5) + 0.35 * bent(9, 1));
    const bare = Math.max(
      ease(2.6, 0.9, x) * (0.85 + 0.15 * lumps(2)),
      ray * (air ? ease(THROWN, 1.6, flung) : ease(DUST, 1.5, flung) * 0.8),
    );
    out.dug = Math.max(out.dug, bare * left);
    out.stones = Math.max(
      out.stones,
      (x < 0.8 ? 0.25 : ease(3.4, 1.1, x) * (0.6 + 0.4 * ray)) * left,
    );
  }
  return out;
}

/** World days one lies as it was made, and until it is gone: rain, wind and what grows see to it; with no air it takes far longer. */
const LIES = 20 * 86_400;
const GONE = 80 * 86_400;
const AIRLESS = 20;
/** It fills in so many steps: each has its ground built again. */
const STEPS = 20;
export function leftOf(i: Impact, t: number) {
  const slow = airy(i.body) ? 1 : AIRLESS;
  const x = (t - i.t) / slow;
  return Math.ceil(ease(GONE, LIES, x) * STEPS) / STEPS;
}

/** What strikes the ground. */
export interface Blow {
  /** kg, all of it. */ mass: number;
  /** What of it goes off, as kg of Kerolox (charge() in sim/boom.ts). */ charge: number;
  /** m² that it shows the way it goes: little nose first, much on its side. */ face: number;
}
/** m² of a round body so long and so thick that goes along v, its axis along nose (a unit vector). */
export function faceOf(long: number, radius: number, nose: Vec3, v: Vec3) {
  const fast = Math.hypot(...v);
  const on = fast
    ? Math.abs(nose[0] * v[0] + nose[1] * v[1] + nose[2] * v[2]) / fast
    : 1;
  return (
    Math.PI * radius ** 2 * on +
    2 * radius * long * Math.sqrt(Math.max(0, 1 - on * on))
  );
}
/** kg/m² behind its face of what neither drives deep nor flattens out; and N·s/m² of a blow after which a charge goes off well down in the ground. */
const FIRM = 1500;
const BURIED = 3e5;
/**
 * How big a hole it makes, m from its middle to its rim (0: only a scorch). speed: m/s, and sink: how much of that is
 * straight down. Aslant, much of the blow goes on along the ground; on its side it is spread out; and what goes off on
 * the ground, not in it, throws half its strength into the air. Larger than a real one for small crashes: it has to be
 * seen, and the ground has a point every 3 m.
 */
export function impactSize(
  { mass, charge, face }: Blow,
  speed: number,
  sink: number,
) {
  const behind = mass / Math.max(0.1, face);
  const deep = Math.max(0.4, Math.min(1.8, Math.sqrt(behind / FIRM)));
  const down = Math.max(0, sink);
  const blow = 0.5 * mass * speed * down * deep;
  const held = 0.5 + 0.5 * Math.min(1, (behind * down) / BURIED);
  const r = 5 * ((blow + 9e5 * charge * held) / 1e8) ** 0.3;
  return r < SMALLEST ? 0 : Math.min(45, r);
}
export const SMALLEST = 6;

const num = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x);
const way = (x: unknown): x is Vec3 =>
  Array.isArray(x) &&
  x.length === 3 &&
  x.every(num) &&
  Math.abs(Math.hypot(...(x as Vec3)) - 1) < 0.01;
/** Of what a file says there are, those that can be. */
export const soundImpacts = (list: unknown): Impact[] | undefined =>
  Array.isArray(list)
    ? (list as Impact[])
        .filter(
          (i) =>
            num(i?.body) &&
            way(i.dir) &&
            num(i.r) &&
            i.r >= SMALLEST &&
            i.r <= 45 &&
            num(i.seed) &&
            num(i.t) &&
            (i.way === undefined ||
              (way(i.way) && num(i.long) && i.long >= 1 && i.long <= 2)),
        )
        .slice(-300)
    : undefined;
