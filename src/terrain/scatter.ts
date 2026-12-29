// Ground scatter rules (shared by the chunk worker, which places instances, and the
// renderer, which draws them). Pure data and maths: no DOM.

import { OUT, isBuiltOn, onStrip, siteDistance, underShack } from "./sites";
import { inTown } from "./cityLayout";
import { thrives } from "./climate";
import { noise3, smooth as sm } from "./height";
import { OURS, WORLDS, type Body, type Grow } from "../sim/bodies";

export type ScatterKind =
  | "pebble"
  | "rock"
  | "boulder"
  | "grass"
  | "shrub"
  | "tree"
  | "pine"
  | "mushroom"
  | "spire"
  | "plume"
  | "icespike"
  | "icetower"
  | "crystal"
  | "crystaltree"
  | "geyser"
  | "cactus";

/** Plants: stand radially upright (not on the slope normal), sink only a little, keep their size ratio, grow in patches. */
export const PLANTS = new Set<ScatterKind>([
  "grass",
  "shrub",
  "tree",
  "pine",
  "mushroom",
  "spire",
  "plume",
  "icespike",
  "icetower",
  "crystal",
  "crystaltree",
  "geyser",
  "cactus",
]);

export interface ScatterRule {
  kind: ScatterKind;
  body: number;
  /** What its chance numbers start from; for the game's own it is their place in RULES, which must not change. */
  key?: number;
  density: number; // per m² where the mask is 1
  size: [number, number];
  tier: number; // generated on terrain tiles at most this many levels above the finest (stones: by the level, render/terrain.ts)
  /** Mask 0..1 from height (m), aux, steepness (1 − cosθ) and distance from the nearest launch site (m), and where it is (a unit direction in the planet's frame) for those that go by place. */
  mask: (
    h: number,
    aux: number,
    steep: number,
    site: number,
    dx?: number,
    dy?: number,
    dz?: number,
  ) => number;
  /** Metres kept clear around a launch site (default 75: the pad, its ramp and the trench exits). */
  clear?: number;
  /** Alien species shown on Tellus only when asked for with ?flora=name,… (until worlds of their own exist). */
  preview?: boolean;
}

/** Tiles up to so many levels above the finest have pictures of what grows where they have none of it: on the coarser of them, of clumps. */
export const WOOD_TIERS = 5;
export const CLUMP = 5; // trees in one; on the coarsest tiles twice as many, each clump larger
export const LARGER = 1.4;
/** At least so much of a full wood stands on every quality level, the same near and far. */
export const WOODED = 0.75;
/** What there are pictures of. */
export const FAR_KINDS: readonly ScatterKind[] = [
  "tree",
  "pine",
  "mushroom",
  "spire",
  "plume",
  "icespike",
  "icetower",
  "crystal",
  "crystaltree",
  "geyser",
  "cactus",
];
/** Those that look the same from all round. The rest turn when their picture gives way to the plant, so that is far off, on every quality level. */
export const EVEN: ReadonlySet<string> = new Set([
  "tree",
  "pine",
  "mushroom",
  "geyser",
]);
/** What a picture shows: one plant, a clump, or one that is drawn itself until it is out of range (and casts its shadow by this). */
export const WOOD = { one: 0, clump: 1, past: 2 };
/** Which way one of that height (m) is turned, rad. (By its height, so that its picture is turned the same: render/farWoods.ts.) */
export const TURNED = 13;
export const yawOf = (tall: number) => ((tall * TURNED) % 1) * Math.PI * 2;
/** That, of which kind (its place in FAR_KINDS), and its height (m), in one number. */
export const woodNumber = (kind: number, what: number, tall: number) =>
  4 * kind + what + Math.min(0.99, tall / 128);

export const RULES: ScatterRule[] = [
  // Selene: regolith pebbles everywhere, rocks thicker on slopes and in highlands, rare boulders.
  {
    kind: "pebble",
    body: 1,
    density: 0.12,
    size: [0.08, 0.3],
    tier: 0,
    mask: () => 1,
  },
  {
    kind: "rock",
    body: 1,
    density: 0.006,
    size: [0.4, 1.4],
    tier: 1,
    mask: (_h, aux, s) => 0.4 + 0.6 * sm(0.03, 0.2, s) - 0.25 * aux,
  },
  {
    kind: "boulder",
    body: 1,
    density: 0.0004,
    size: [2, 6],
    tier: 2,
    mask: (_h, aux, s) => 0.5 + sm(0.05, 0.25, s) - 0.3 * aux,
  },
  // Tellus: grass and shrubs on green lowland, rocks where it's dry, steep or high.
  {
    kind: "grass",
    body: 0,
    density: 0.22,
    size: [0.35, 0.8],
    tier: 0,
    mask: (h, _a, s) =>
      sm(6, 20, h) * (1 - sm(600, 1600, h)) * (1 - sm(0.06, 0.16, s)),
  },
  {
    kind: "shrub",
    body: 0,
    density: 0.0018,
    size: [0.8, 2.2],
    tier: 1,
    mask: (h, _a, s) =>
      sm(10, 40, h) * (1 - sm(900, 1700, h)) * (1 - sm(0.08, 0.2, s)),
  },
  // Trees: broadleaf on the lowlands, pines higher up, in patches (the worker clumps plants).
  // Kept 220 m off the pad so the exhaust and the ascent stay clear; drawn to ~1.5 km (see scatterMesh).
  {
    kind: "tree",
    body: 0,
    density: 0.003,
    size: [7, 15],
    tier: 2,
    clear: 220,
    mask: (h, _a, s) =>
      sm(10, 30, h) * (1 - sm(220, 420, h)) * (1 - sm(0.08, 0.2, s)),
  },
  {
    kind: "pine",
    body: 0,
    density: 0.003,
    size: [8, 18],
    tier: 2,
    clear: 220,
    mask: (h, _a, s) =>
      sm(120, 260, h) * (1 - sm(800, 1300, h)) * (1 - sm(0.1, 0.25, s)),
  },
  // Alien tree-size structures, for other worlds later: previewed on Tellus's island with ?flora=mushroom,spire,plume (or all).
  {
    kind: "mushroom",
    body: 0,
    preview: true,
    density: 0.0006,
    size: [14, 32],
    tier: 2,
    clear: 250,
    mask: (h, _a, s, d) =>
      sm(8, 20, h) *
      (1 - sm(0.08, 0.2, s)) *
      sm(300, 500, d) *
      (1 - sm(7000, 9500, d)),
  },
  {
    kind: "spire",
    body: 0,
    preview: true,
    density: 0.0003,
    size: [24, 50],
    tier: 3,
    clear: 250,
    mask: (h, _a, s, d) =>
      sm(8, 20, h) *
      (1 - sm(0.08, 0.2, s)) *
      sm(300, 500, d) *
      (1 - sm(7000, 9500, d)),
  },
  {
    kind: "plume",
    body: 0,
    preview: true,
    density: 0.0006,
    size: [10, 24],
    tier: 2,
    clear: 250,
    mask: (h, _a, s, d) =>
      sm(8, 20, h) *
      (1 - sm(0.08, 0.2, s)) *
      sm(300, 500, d) *
      (1 - sm(7000, 9500, d)),
  },
  {
    kind: "rock",
    body: 0,
    density: 0.004,
    size: [0.4, 1.6],
    tier: 1,
    mask: (h, _a, s) =>
      h <= 0 ? 0 : 0.15 + sm(0.06, 0.2, s) + sm(800, 2000, h),
  },
  {
    kind: "boulder",
    body: 0,
    density: 0.0003,
    size: [2, 5],
    tier: 2,
    mask: (h, _a, s) =>
      h <= 0 ? 0 : sm(0.1, 0.3, s) + 0.6 * sm(1500, 2600, h),
  },
];

const GRASS = RULES.find((r) => r.kind === "grass" && r.body === 0)!;
/**
 * How grassy Tellus is at unit direction d (height h, steepness): 0..1, for the close-up grass (render/grass.ts).
 * The same rule and clumping as the tufts the chunk worker places, a little more generous so meadows join up.
 */
export function grassAt(
  dx: number,
  dy: number,
  dz: number,
  h: number,
  steep: number,
  R: number,
): number {
  const site = siteDistance(0, [dx, dy, dz], R);
  if (
    (site < OUT + 40 && isBuiltOn(0, [dx, dy, dz], R)) ||
    inTown([dx, dy, dz]) ||
    onStrip(0, [dx, dy, dz], R) ||
    underShack(0, [dx, dy, dz], R)
  )
    return 0;
  const clump = Math.min(
    1,
    Math.max(
      0.12,
      0.62 + 1.3 * noise3((dx * R) / 40, (dy * R) / 40, (dz * R) / 40),
    ),
  );
  return GRASS.mask(h, 0, steep, site, dx, dy, dz) * clump * sm(72, 84, site);
}

/**
 * Where flowers grow among the grass (grassy: grassAt there), for render/flowers.ts: a whole number, which mix of them,
 * and a fraction, how thick they stand. Some stretches of country have meadows and others none; where there are any,
 * they lie in patches; and what grows in them changes from one part of the land to the next. None in the cold north and south.
 */
export function meadowAt(
  dx: number,
  dy: number,
  dz: number,
  R: number,
  grassy: number,
): number {
  if (grassy < 0.1) return 0;
  return beds(
    dx,
    dy,
    dz,
    R,
    sm(0.1, 0.4, grassy) * (1 - sm(0.8, 0.9, Math.abs(dy))),
  );
}
function beds(dx: number, dy: number, dz: number, R: number, room: number) {
  const at = (m: number, off: number) =>
    noise3((dx * R) / m + off, (dy * R) / m, (dz * R) / m);
  const country = sm(-0.1, 0.2, at(9_000, 9)) * room;
  if (country < 0.02) return 0;
  const patch = sm(0, 0.35, at(70, 7) + 0.35 * at(19, 3));
  const mix = Math.floor(
    Math.min(4.99, Math.max(0, 2.5 + 4.2 * at(5_000, 57))),
  );
  return mix + 0.99 * country * patch;
}

// ---- Other worlds: each gets its own flora (render/flora.ts), by body id. Heights are metres over the datum (sea level 0). ----
const calm = (s: number) => 1 - sm(0.07, 0.2, s);
const world = (body: number, rules: Omit<ScatterRule, "body">[]) => {
  for (const r of rules) RULES.push({ ...r, body });
};
// Pyra (4, lava): glassy crystal spikes on the cooled crust.
world(4, [
  {
    kind: "crystal",
    density: 0.0007,
    size: [4, 14],
    tier: 2,
    mask: (h, a, s) => sm(-200, 400, h) * (1 - a) * calm(s),
  },
]);
// Nimbus (5, cloud plains): plume trees and giant mushrooms in the lowlands.
world(5, [
  {
    kind: "plume",
    density: 0.0012,
    size: [10, 26],
    tier: 2,
    mask: (h, a, s) =>
      sm(-100, 200, h) * (1 - sm(1200, 1800, h)) * calm(s) * (0.4 + 0.6 * a),
  },
  {
    kind: "mushroom",
    density: 0.0008,
    size: [16, 36],
    tier: 2,
    mask: (h, a, s) =>
      sm(-100, 200, h) * (1 - sm(1200, 1800, h)) * calm(s) * (1 - a),
  },
]);
// Ochre (6, desert): columns and wind-carved spires.
world(6, [
  {
    kind: "cactus",
    density: 0.0009,
    size: [5, 14],
    tier: 2,
    mask: (h, a, s) =>
      sm(-300, 400, h) * (1 - sm(2500, 3500, h)) * calm(s) * (0.3 + 0.7 * a),
  },
  {
    kind: "spire",
    density: 0.0002,
    size: [20, 46],
    tier: 3,
    mask: (h, a, s) => sm(600, 1600, h) * (1 - a) * (1 - sm(0.1, 0.3, s)),
  },
]);
// Rime (8, ice): ice spikes and towers.
world(8, [
  {
    kind: "icespike",
    density: 0.0012,
    size: [5, 18],
    tier: 2,
    mask: (_h, a, s) => calm(s) * (0.3 + 0.7 * a),
  },
  {
    kind: "icetower",
    density: 0.0004,
    size: [20, 55],
    tier: 3,
    mask: (h, _a, s) => sm(300, 900, h) * calm(s),
  },
]);
// Ignis (12, lava): crystals on the crust. Glacies (13): spikes and towers on the shell, geysers along the cracks.
world(12, [
  {
    kind: "crystal",
    density: 0.0007,
    size: [4, 14],
    tier: 2,
    mask: (h, a, s) => sm(-200, 400, h) * (1 - a) * calm(s),
  },
]);
world(13, [
  {
    kind: "icespike",
    density: 0.0012,
    size: [5, 18],
    tier: 2,
    mask: (h, _a, s) => sm(30, 120, h) * calm(s),
  },
  {
    kind: "icetower",
    density: 0.0003,
    size: [20, 55],
    tier: 3,
    mask: (h, _a, s) => sm(220, 420, h) * calm(s),
  },
  {
    kind: "geyser",
    density: 0.0005,
    size: [30, 90],
    tier: 3,
    mask: (h, a, s) => sm(0.55, 0.8, a) * sm(40, 120, h) * calm(s),
  },
]);
// Nebula (15, hazy orange): mushrooms and plumes.
world(15, [
  {
    kind: "mushroom",
    density: 0.0009,
    size: [16, 36],
    tier: 2,
    mask: (h, a, s) => sm(-100, 200, h) * calm(s) * (1 - a),
  },
  {
    kind: "plume",
    density: 0.0009,
    size: [10, 26],
    tier: 2,
    mask: (h, a, s) => sm(-100, 200, h) * calm(s) * (0.4 + 0.6 * a),
  },
]);
// Umbra (16, dark): crystal trees and crystals. Gelu (19), Frigus (20): ice spikes.
world(16, [
  {
    kind: "crystaltree",
    density: 0.0008,
    size: [10, 28],
    tier: 2,
    mask: (_h, a, s) => calm(s) * (0.3 + 0.7 * a),
  },
  {
    kind: "crystal",
    density: 0.0004,
    size: [4, 12],
    tier: 2,
    mask: (_h, _a, s) => calm(s),
  },
]);
for (const id of [19, 20]) {
  world(id, [
    {
      kind: "icespike",
      density: 0.001,
      size: [5, 16],
      tier: 2,
      mask: (_h, a, s) => calm(s) * (0.3 + 0.7 * a),
    },
  ]);
}

/** Where the flowers of other worlds grow (render/alienFlowers.ts), 0..1 by height, the terrain's aux and steepness. */
const ALIEN_BEDS: Record<
  number,
  (h: number, aux: number, steep: number) => number
> = {
  4: (h, a, s) => sm(-200, 400, h) * (1 - a) * calm(s),
  5: (h, _a, s) => sm(-100, 200, h) * (1 - sm(1200, 1800, h)) * calm(s),
  6: (h, _a, s) => sm(-300, 400, h) * (1 - sm(2500, 3500, h)) * calm(s),
  8: (_h, _a, s) => calm(s),
  14: (h, _a, s) => sm(3, 12, h) * (1 - sm(900, 1700, h)) * calm(s),
  15: (h, _a, s) => sm(-100, 200, h) * calm(s),
  16: (_h, _a, s) => calm(s),
};
/** As meadowAt, for those: the whole number (0..4) is how much of the second kind there is among the first. */
export function alienBedAt(
  body: number,
  d: [number, number, number],
  R: number,
  h: number,
  aux: number,
  steep: number,
): number {
  const room = ALIEN_BEDS[body]?.(h, aux, steep) ?? 0;
  if (
    room < 0.02 ||
    isBuiltOn(body, d, R) ||
    onStrip(body, d, R) ||
    underShack(body, d, R)
  )
    return 0;
  return beds(...d, R, room);
}

// Look-dev: every alien species on Tellus's island with ?flora=all (or by name).
const PV = (h: number, _a: number, s: number, d: number) =>
  sm(8, 20, h) *
  (1 - sm(0.08, 0.2, s)) *
  sm(300, 500, d) *
  (1 - sm(7000, 9500, d));
for (const [kind, size, density] of [
  ["icespike", [5, 18], 0.0006],
  ["icetower", [20, 55], 0.0002],
  ["crystal", [4, 14], 0.0006],
  ["crystaltree", [10, 28], 0.0005],
  ["geyser", [30, 90], 0.0002],
  ["cactus", [5, 14], 0.0005],
] as const) {
  RULES.push({
    kind,
    body: 0,
    preview: true,
    density,
    size: [size[0], size[1]],
    tier: 2,
    clear: 250,
    mask: PV,
  });
}

// Cinder (body 2) and the other rocky worlds (ids 4-6, 8: Pyra, Nimbus, Ochre, Rime) scatter pebbles and rocks like Selene.
const ROCKY = RULES.filter((r) => r.body === 1);
// Thalassa (14) is Earth-like: it takes Tellus's living-world rules (grass, shrubs, trees, pines, rocks).
for (const r of RULES.filter((x) => x.body === 0 && !x.preview))
  RULES.push({ ...r, body: 14 });
// What grows there goes by the climate (climate.ts), where the place is given.
for (const r of RULES.filter(
  (x) => (x.body === 0 || x.body === 14) && !x.preview,
)) {
  const { kind, body, mask } = r;
  if (!["tree", "pine", "shrub", "grass"].includes(kind)) continue;
  r.mask = (h, a, s, d, dx, dy, dz) => {
    const m = mask(h, a, s, d, dx, dy, dz);
    return m > 0 && dx !== undefined
      ? m * thrives(kind, body, dx, dy!, dz!, h)
      : m;
  };
}
for (const id of [
  2,
  4,
  5,
  6,
  8,
  ...Array.from({ length: 12 }, (_, k) => 9 + k).filter((k) => k !== 14),
]) {
  RULES.push(...ROCKY.map((r) => ({ ...r, body: id })));
}

// Worlds from mods: what their maker says lies and grows there, else what lies and grows on the one of ours made the same way,
// as thickly as `crowd` says. By the same numbers, whatever other mods are on.
const LIKE: Partial<Record<Body["terrain"]["recipe"], number>> = {
  selene: 1,
  rubble: 2,
  lava: 4,
  cloud: 5,
  desert: 6,
  ice: 8,
  icewater: 13,
  gaia: 14,
};
const OWN_RULES = [...RULES.entries()];
const DEG = 180 / Math.PI;
/** Soft edges: 0 up to a, rising to 1 at b (a step where they meet). */
const edge = (a: number, b: number, x: number) =>
  b > a ? sm(a, b, x) : x >= a ? 1 : 0;
/** Where something grows, from four numbers that go up: ramp up, full, ramp down. */
const ramp = (r: readonly number[] | undefined, x: number) =>
  r ? edge(r[0], r[1], x) * (1 - edge(r[2], r[3], x)) : 1;
/** A longitude range may run past the date line (to 360): the best of the angle, a turn up and a turn down. */
const around = (r: readonly number[] | undefined, x: number) =>
  r ? Math.max(ramp(r, x), ramp(r, x + 360), ramp(r, x - 360)) : 1;
const TIER: Partial<Record<ScatterKind, number>> = {
  pebble: 0,
  grass: 0,
  rock: 1,
  shrub: 1,
  spire: 3,
  icetower: 3,
  geyser: 3,
};
/** A rule from what a maker said: kinds that stand on slopes less than plants do, nothing under water. */
function growRule(g: Grow, id: number, key: number, sea: boolean): ScatterRule {
  const kind = g.kind as ScatterKind;
  const plant = PLANTS.has(kind);
  return {
    kind,
    body: id,
    key,
    density: g.density,
    size: g.size,
    tier: TIER[kind] ?? 2,
    mask: (h, _a, s, _d, dx = 0, dy = 0, dz = 0) =>
      (sea && h <= 0 ? 0 : 1) *
      ramp(g.height, h) *
      ramp(g.lat, Math.asin(Math.max(-1, Math.min(1, dy))) * DEG) *
      around(g.lon, Math.atan2(-dz, dx) * DEG) *
      (plant ? 1 - sm(0.08, 0.2, s) : 1 - 0.7 * sm(0.3, 0.6, s)),
  };
}
for (const { id, terrain, ocean, look } of WORLDS.slice(OURS.length)) {
  if (terrain.grows) {
    terrain.grows.forEach((g, i) => {
      // (Grass and shrubs have meshes only on worlds that look like home.)
      if ((g.kind === "grass" || g.kind === "shrub") && look !== "terra")
        return;
      RULES.push(growRule(g, id, (id * 31 + i * 7919) & 0x3fffffff, ocean));
    });
    continue;
  }
  if (terrain.crowd === 0) continue;
  for (const [key, r] of OWN_RULES)
    if (r.body === LIKE[terrain.recipe])
      RULES.push({
        ...r,
        body: id,
        key,
        // (Those of dry worlds don't know of water: nothing lies on it.)
        ...(ocean && { mask: (h, ...x) => (h <= 0 ? 0 : r.mask(h, ...x)) }),
        ...(terrain.crowd !== undefined && {
          density: r.density * terrain.crowd,
        }),
      });
}

/** The color of this world's rocks, if its maker gave one: that of what it says lies there, else its rock color. Ours have none. */
export const rockColorOf = (b: Body): number | undefined =>
  b.terrain.grows?.find(
    (g) =>
      g.color !== undefined && ["pebble", "rock", "boulder"].includes(g.kind),
  )?.color ?? b.paint?.rock;

/** Small deterministic PRNG. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
