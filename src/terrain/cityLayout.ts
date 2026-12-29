// A city's streets and buildings, from its seed alone (pure maths: same on any thread). Local frame: x east, z north,
// metres from the city centre, on a grid turned by a per-city angle. Downtown (centre) is dense and tall, outskirts low.
import { BODIES } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import {
  SMALL,
  bigPark,
  estate,
  hash2,
  join,
  outfield,
  outside,
  planOf,
  shut,
  streetHalf,
  type Plan,
} from "./cityPlan";
import { streetTrees } from "./cityTrees";
import { cities, dryIn, type City } from "./height";
import { apart, roadsBy } from "./roads";
import { sitesOn } from "./sites";
import { townsBy } from "./towns";

export interface CityLayout {
  /** per building: x, z, width, depth, height, seed */
  buildings: Float32Array;
  /** per piece of road: x, z, length, width, along-angle (rad), how far along its street its middle is, m, from junction to junction, m (the first is half of that along), and which of two that cross lies on top */
  roads: Float32Array;
  /** per block: x, z, how wide, how deep, and what it is laid with: 0 paving, 1 gardens, and where no houses are 2 a park, 3 a pond, 4 a parking lot, 5 a playing field, 7 crops, 6 a square (drawn by render/cityPlots.ts) */
  plots: Float32Array;
  /** Makes, per tree in a street: x, z, height, and a number of its own from 0 to 1. (Most who ask for a city have no use for them.) */
  trees: () => Float32Array;
  nBuildings: number;
  nRoads: number;
}

/** Numbers for each piece of road, each block and each tree. */
export const ROAD = 8;
export const PLOT = 5;
export const TREE = 4;
/** m, the longest piece (but for the last junction to junction). */
const PIECE = 400;

/** How built up it is, 0 at the edge and 1 in the middle, and whether a block that far out has houses on it. */
const density = (rho: number, edge: number) => 1 - (rho / edge) ** 1.4;
const houses = (c: City, g: Plan, i: number, j: number) => {
  if (outside(c, g, i, j) || bigPark(c, g, i, j) || estate(c, g, i, j))
    return false;
  const rho = Math.hypot(i, j) * g.pitch;
  return (
    rho <= g.edge && hash2(i, j, c.seed) <= 0.2 + 0.78 * density(rho, g.edge)
  );
};

/** What a block without houses is (see plots). */
const openAs = (c: City, i: number, j: number, big = false) => {
  const roll = hash2(i, j, c.seed + 10);
  if (big) return roll < 0.55 ? 2 : 3;
  return roll < 0.42
    ? 2
    : roll < 0.6
      ? 3
      : roll < 0.78
        ? 4
        : roll < 0.9
          ? 5
          : 6;
};

/** A block, or all of the big park it is in. */
const openOf = (g: Plan, i: number, j: number, park: number[] | null) => {
  if (!park) return blockOf(g, i, j);
  const [a, b, w, h] = park;
  const first = blockOf(g, a, b);
  const last = blockOf(g, a + w - 1, b + h - 1);
  return [first[0], last[1], first[2], last[3]];
};
/** Has somebody built a base where this town would be? (Then only its ground is there.) */
export const givesWay = (c: City) =>
  c.r < SMALL &&
  sitesOn(0).some(
    (s) =>
      Math.hypot(...s.up.map((x, k) => x - c.dir[k])) * BODIES[0].radius <
      c.r * 1.5 + 400,
  );

/** Is this place on Tellus in a street, or on a block with something on it? (Not in a park: trees may grow there.) */
export function inTown(d: Vec3): boolean {
  return (
    cities().some((c) => builtAt(c, d)) ||
    townsBy(d).some((c) => builtAt(c, d) && !givesWay(c))
  );
}
function builtAt(c: City, d: Vec3): boolean {
  const R = BODIES[0].radius;
  const q = c.dir;
  const away: Vec3 = [d[0] - q[0], d[1] - q[1], d[2] - q[2]];
  const rho = Math.hypot(...away) * R;
  if (rho > c.r) return false;
  const g = planOf(c);
  if (rho > g.edge) return false;
  const l = Math.hypot(q[0], q[2]);
  const e = [-q[2] / l, 0, q[0] / l];
  const x = (away[0] * e[0] + away[2] * e[2]) * R;
  const z =
    (away[0] * q[1] * e[2] +
      away[1] * (q[2] * e[0] - q[0] * e[2]) -
      away[2] * q[1] * e[0]) *
    R;
  const u = x * Math.cos(g.ang) + z * Math.sin(g.ang);
  const v = z * Math.cos(g.ang) - x * Math.sin(g.ang);
  const i = Math.round(u / g.pitch);
  const j = Math.round(v / g.pitch);
  if (outside(c, g, i, j))
    return outfields(c).has(
      `${2 * Math.floor(i / 2)},${2 * Math.floor(j / 2)}`,
    );
  if (estate(c, g, i, j)) return true;
  const park = bigPark(c, g, i, j);
  const [u0, u1, v0, v1] = openOf(g, i, j, park);
  return (
    u < u0 ||
    u > u1 ||
    v < v0 ||
    v > v1 ||
    houses(c, g, i, j) ||
    (park ? openAs(c, park[0], park[1], true) : openAs(c, i, j)) !== 2
  );
}

/** A block, from street to street, on the grid: from and to along x, from and to along z. */
const blockOf = (g: Plan, i: number, j: number) => [
  (i - 0.5) * g.pitch + streetHalf(g, 1, i - 1),
  (i + 0.5) * g.pitch - streetHalf(g, 1, i),
  (j - 0.5) * g.pitch + streetHalf(g, 0, j - 1),
  (j + 0.5) * g.pitch - streetHalf(g, 0, j),
];

const farmed = new Map<number, Set<string>>();
/** The fields just out of a city, by the first of the four blocks each is as big as: where it is dry and no road runs. */
function outfields(c: City): Set<string> {
  const had = farmed.get(c.seed);
  if (had) return had;
  const g = planOf(c);
  const all = new Set<string>();
  farmed.set(c.seed, all);
  if (c.r < SMALL) return all;
  const R = BODIES[0].radius;
  const [ca, sa] = [Math.cos(g.ang), Math.sin(g.ang)];
  const l = Math.hypot(c.dir[0], c.dir[2]);
  const e = [-c.dir[2] / l, 0, c.dir[0] / l];
  const [q, clear] = [c.dir, g.pitch * 1.45 + 45];
  const f: Vec3 = [q[1] * e[2], q[2] * e[0] - q[0] * e[2], -q[1] * e[0]];
  const near = roadsBy(c.dir, g.edge * 1.1, []).flatMap((r) =>
    r.at.flatMap((p, i) => {
      const o = r.at[i + 1] ?? p;
      const many = Math.ceil(apart(p, o) / 60) || 1;
      if (apart(p, c.dir) > g.edge * 1.2 + 2000) return [];
      return Array.from(
        { length: many },
        (_, t) => p.map((x, k) => x + ((o[k] - x) * t) / many) as Vec3,
      );
    }),
  );
  const m = Math.ceil(g.edge / g.pitch / 2) * 2;
  for (let a = -m; a <= m; a += 2)
    for (let b = -m; b <= m; b += 2) {
      if (!outfield(c, g, a, b)) continue;
      const on = (s: number, t: number) => {
        const [u, v] = [(a + s) * g.pitch, (b + t) * g.pitch];
        return [u * ca - v * sa, u * sa + v * ca];
      };
      if (
        ![-0.5, 0.5, 1.5].every((s) =>
          [-0.5, 0.5, 1.5].every((t) => {
            const [x, z] = on(s, t);
            return dryIn(c, x, z);
          }),
        )
      )
        continue;
      const [x, z] = on(0.5, 0.5);
      const at = q.map((w, k) => w + (e[k] * x + f[k] * z) / R) as Vec3;
      if (near.every((p) => apart(p, at) > clear)) all.add(`${a},${b}`);
    }
  return all;
}

export function cityLayout(c: City): CityLayout {
  const g = planOf(c);
  const { pitch, road, edge, ang, strip } = g;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  /** From the grid to east and north. */
  const at = (u: number, v: number) => [u * ca - v * sa, u * sa + v * ca];
  const dryAt = (u: number, v: number) => {
    const [x, z] = at(u, v);
    return dryIn(c, x, z);
  };
  const n = Math.ceil(edge / pitch) + 1;
  const b: number[] = [];
  const rd: number[] = [];
  const plots: number[] = [];
  /** The parks and ponds: from and to along x and z, and the kind. */
  const greens: number[][] = [];
  const lay = (
    [u0, u1, v0, v1]: number[],
    kind: number,
    dry = [u0, u1].every((u) => [v0, v1].every((v) => dryAt(u, v))),
  ) => {
    if (dry)
      plots.push(...at((u0 + u1) / 2, (v0 + v1) / 2), u1 - u0, v1 - v0, kind);
  };

  // Here and there a house stands on two blocks, and there is no street between them.
  const joined = new Map<string, number[]>();
  const closed = new Set<string>();
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const way = join(c, g, i, j);
      const [i2, j2] = way === 1 ? [i + 1, j] : [i, j + 1];
      if (!way || !houses(c, g, i, j) || !houses(c, g, i2, j2)) continue;
      const p = blockOf(g, i, j);
      const q = blockOf(g, i2, j2);
      const all = [p[0], q[1], p[2], q[3]];
      if (![all[0], all[1]].every((u) => dryAt(u, all[2]) && dryAt(u, all[3])))
        continue;
      joined.set(`${i},${j}`, all);
      joined.set(`${i2},${j2}`, []);
      closed.add(way === 1 ? `1,${i},${j}` : `0,${j},${i}`);
    }
  }

  // And a park on two or on four.
  const parks = new Map<string, number[]>();
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const park = bigPark(c, g, i, j);
      if (park?.[0] !== i || park[1] !== j) continue;
      const [, , w, h] = park;
      const all = openOf(g, i, j, park);
      const [p, q, r, t] = all;
      const mid = [(p + q) / 2, (r + t) / 2];
      if (
        ![p, mid[0], q].every((u) => [r, mid[1], t].every((v) => dryAt(u, v)))
      )
        continue;
      for (let a = 0; a < w; a++)
        for (let b = 0; b < h; b++) parks.set(`${i + a},${j + b}`, []);
      parks.set(`${i},${j}`, all);
      if (w > 1) for (let b = 0; b < h; b++) closed.add(`1,${i},${j + b}`);
      if (h > 1) for (let a = 0; a < w; a++) closed.add(`0,${j},${i + a}`);
    }
  }

  // Toward the edge of a city most blocks are four in one.
  for (let i = -n; i <= n; i++)
    for (let j = -n; j <= n; j++)
      for (const o of [0, 1] as const)
        if (estate(c, g, i, j) && shut(c, g, o, o ? i : j, o ? j : i))
          closed.add(o ? `1,${i},${j}` : `0,${j},${i}`);

  // Streets: a line between every pair of block rows/columns, clipped to the circle. A parkway is two with trees between.
  const open = new Set<string>();
  const lanes = (o: 0 | 1, k: number) => {
    const mid = (k + 0.5) * pitch;
    const apart = (road + strip) / 2;
    return g.wide[o].has(k) ? [mid - apart, mid + apart] : [mid];
  };
  // Along the grid's x, offset along its z; and along its z, offset along x.
  const on = (o: 0 | 1, s: number, off: number) =>
    o ? ([off, s] as const) : ([s, off] as const);
  const runs = (o: 0 | 1, k: number, i: number, off: number) => {
    const highway = c.r < SMALL && !o && !k; // it goes on out of town, as far as the ground is level
    const half = Math.sqrt(Math.max(0, edge * edge - off * off));
    const a = (i - 0.5) * pitch;
    return (
      a > -half &&
      a + pitch < half &&
      !closed.has(`${o},${k},${i}`) &&
      (highway ||
        !(o
          ? outside(c, g, k, i) && outside(c, g, k + 1, i)
          : outside(c, g, i, k) && outside(c, g, i, k + 1))) &&
      [0, 0.5, 1].every((t) => dryAt(...on(o, a + t * pitch, off)))
    );
  };
  const each = (does: (o: 0 | 1, k: number) => void) => {
    for (let k = -n; k <= n; k++)
      if (Math.abs((k + 0.5) * pitch) < edge)
        for (const o of [0, 1] as const) does(o, k);
  };
  each((o, k) => {
    for (let i = -n; i <= n; i++)
      if (lanes(o, k).some((off) => runs(o, k, i, off)))
        open.add(`${o},${k},${i}`);
  });
  /** Does nothing meet or cross street k between the two blocks this one is of? Then it has no junction there. */
  const past = (o: 0 | 1, k: number, i: number) => {
    const a = 2 * Math.floor(i / 2);
    return (
      open.has(`${o},${k},${a}`) &&
      open.has(`${o},${k},${a + 1}`) &&
      !open.has(`${1 - o},${a},${k}`) &&
      !open.has(`${1 - o},${a},${k + 1}`)
    );
  };
  each((o, k) => {
    const wide = g.wide[o].has(k);
    const mid = (k + 0.5) * pitch;
    for (const off of lanes(o, k)) {
      let from = NaN;
      let far = false;
      // From junction to junction, as far as it is dry, and in pieces short enough to follow the curve of the world.
      for (let i = -n; i <= n + 1; i++) {
        const a = (i - 0.5) * pitch;
        const is = i <= n && runs(o, k, i, off);
        const long = is && past(o, k, i);
        if (
          !Number.isNaN(from) &&
          (!is || long !== far || a - from >= PIECE - pitch)
        ) {
          const s = (from + a) / 2;
          // (With the junctions at its ends.)
          rd.push(...at(...on(o, s, off)), a - from + road, road);
          // (Junctions lie at half of `pitch`, and every pitch from there: of those two apart, the odd ones.)
          rd.push(ang + (o ? Math.PI / 2 : 0), far ? s - pitch / 2 : s);
          rd.push(far ? 2 * pitch : pitch, wide ? 1 + o : 0);
          from = NaN;
        }
        if (is && Number.isNaN(from)) [from, far] = [a, long];
      }
    }
    if (!wide) return;
    for (let i = -n; i <= n; i++) {
      if (!open.has(`${o},${k},${i}`)) continue;
      const a = (i - 0.5) * pitch + streetHalf(g, o ? 0 : 1, i - 1);
      const e = (i + 0.5) * pitch - streetHalf(g, o ? 0 : 1, i);
      const [p, q] = [mid - strip / 2, mid + strip / 2];
      lay(o ? [p, q, a, e] : [a, e, p, q], 1);
    }
  });

  const put = (
    u: number,
    v: number,
    w: number,
    d: number,
    h: number,
    seed: number,
  ) => {
    const [x, z] = at(u, v);
    if (dryIn(c, x, z)) b.push(x, z, w, d, h, seed);
  };
  // Blocks: each cell holds one to nine houses (a quarter of the cells are plazas and parks).
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const rho = Math.hypot(i, j) * pitch;
      if (outside(c, g, i, j)) continue;
      const dens = density(rho, edge);
      const block = blockOf(g, i, j);
      const [u0, u1, v0, v1] = block;
      const height = (s: number, least: number, more: number) =>
        Math.max(
          c.major ? 8 : 4,
          (c.major
            ? least + 200 * dens ** 3 * s * s
            : 4 + (c.r < SMALL ? 9 : 22) * dens * s * s) +
            6 * more,
        );
      const one = estate(c, g, i, j);
      if (one) {
        if (one[0] !== i || one[1] !== j) continue; // (the first of its blocks has it all)
        const all = openOf(g, i, j, one);
        if (hash2(i, j, c.seed + 15) < 0.5) {
          lay(all, 7);
          continue;
        }
        // Houses along its streets, and a green behind them.
        const [p, q, r, t] = all;
        const deep = pitch * 0.36;
        const green = [p + deep, q - deep, r + deep, t - deep];
        const rows = [
          [p, q, r, r + deep],
          [p, q, t - deep, t],
        ];
        if (green[1] - green[0] > deep && green[3] - green[2] > deep) {
          rows.push([p, p + deep, r + deep, t - deep]);
          rows.push([q - deep, q, r + deep, t - deep]);
          const had = plots.length;
          lay(green, 2);
          if (plots.length > had) greens.push([...green, 2]);
        } else lay([p, q, r + deep, t - deep], 1);
        rows.forEach((row, w) => {
          lay(row, 1);
          const long = w < 2;
          const [x0, x1] = long ? [row[0], row[1]] : [row[2], row[3]];
          const many = Math.max(1, Math.round((x1 - x0) / (pitch * 0.33)));
          const lot = (x1 - x0) / many;
          for (let z = 0; z < many; z++) {
            const s = hash2(i * 8 + w, j * 16 + z, c.seed + 16);
            if (s < 0.3) continue;
            const x = x0 + (z + 0.5) * lot;
            const y = long ? (row[2] + row[3]) / 2 : (row[0] + row[1]) / 2;
            const wide = lot * (0.45 + 0.35 * hash2(z, w, i * 31 + j));
            const broad = deep * (0.45 + 0.25 * s);
            put(
              long ? x : y,
              long ? y : x,
              long ? wide : broad,
              long ? broad : wide,
              height(s, 8, hash2(w, z, i + j)),
              hash2(i, j, w * 8 + z),
            );
          }
        });
        continue;
      }
      if (!houses(c, g, i, j)) {
        const big = parks.get(`${i},${j}`);
        if (big && !big.length) continue; // (the first of its blocks has it all)
        const kind = openAs(c, i, j, !!big);
        const had = plots.length;
        lay(big ?? block, kind);
        if (plots.length > had && kind < 4)
          greens.push([...(big ?? block), kind]);
        continue;
      }
      const two = joined.get(`${i},${j}`);
      if (two) {
        if (!two.length) continue; // (its neighbour's)
        lay(two, 0);
        const [p, q, r, t] = two;
        const s = hash2(i, j, c.seed + 2);
        const deep = 0.5 + 0.3 * hash2(j, i, c.seed + 2);
        const long = q - p > t - r;
        put(
          (p + q) / 2,
          (r + t) / 2,
          (q - p) * (long ? 0.88 : deep),
          (t - r) * (long ? deep : 0.88),
          (c.major ? 18 : 13.5) + (c.major ? 45 : 9) * dens * s,
          0.2 + 0.75 * s,
        );
        continue;
      }
      lay(block, c.major && dens > 0.3 ? 0 : 1);
      const sr = hash2(i, j, c.seed + 1);
      // Some downtown blocks are one big tower.
      const tower = c.major && dens > 0.55 && sr < 0.45;
      if (!tower && hash2(i, j, c.seed + 4) < 0.32) {
        // Cut in two and in two again, unevenly, so that big and small houses stand side by side.
        const small = c.major ? 26 : 17;
        const cut = (
          [p, q, r, t]: number[],
          id: number, // (1; its halves are 2 and 3, theirs 4 to 7)
        ): void => {
          const w = q - p;
          const d = t - r;
          const roll = hash2(i * 64 + id, j, c.seed + 6);
          if (Math.max(w, d) < small * 1.7 || (id > 3 && roll < 0.2)) {
            if (roll > 0.93) return; // a yard
            const fill = 0.68 + 0.22 * hash2(id, i, c.seed + j);
            const h = height(roll, 8, hash2(id, j, i));
            // (A pitched roof over a very wide house would be a hill.)
            put(
              (p + q) / 2,
              (r + t) / 2,
              w * fill,
              d * fill,
              w > 26 ? Math.max(h, 13.2) : h,
              hash2(i, j, id + 40),
            );
            return;
          }
          const f = 0.34 + 0.32 * roll;
          if (w > d) {
            cut([p, p + w * f, r, t], id * 2);
            cut([p + w * f, q, r, t], id * 2 + 1);
          } else {
            cut([p, q, r, r + d * f], id * 2);
            cut([p, q, r + d * f, t], id * 2 + 1);
          }
        };
        cut(block, 1);
        continue;
      }
      // The rest are split into 2 x 2 (or, in the outskirts, 3 x 3) lots.
      const lots = tower ? 1 : dens < 0.35 && sr < 0.6 ? 3 : 2;
      const lw = (u1 - u0) / lots;
      const ld = (v1 - v0) / lots;
      for (let a = 0; a < lots; a++) {
        for (let q = 0; q < lots; q++) {
          const s = hash2(i * 4 + a, j * 4 + q, c.seed + 2);
          if (lots > 1 && s < 0.14) continue;
          put(
            u0 + (a + 0.5) * lw,
            v0 + (q + 0.5) * ld,
            lw * (0.45 + 0.42 * hash2(i, j, a * 3 + q + 7)),
            ld * (0.45 + 0.42 * hash2(j, i, a * 5 + q + 9)),
            height(s, tower ? 40 : 8, hash2(a, q, i + j)),
            hash2(i, j, a * 2 + q),
          );
        }
      }
    }
  }
  for (const key of outfields(c)) {
    const [i, j] = key.split(",").map(Number);
    // (A track between one and the next.)
    lay(
      [
        (i - 0.5) * pitch + 3,
        (i + 1.5) * pitch - 3,
        (j - 0.5) * pitch + 3,
        (j + 1.5) * pitch - 3,
      ],
      7,
    );
  }
  return {
    buildings: new Float32Array(b),
    roads: new Float32Array(rd),
    plots: new Float32Array(plots),
    trees: () =>
      streetTrees(c, g, n, greens, (o, k, i) => open.has(`${o},${k},${i}`)),
    nBuildings: b.length / 6,
    nRoads: rd.length / ROAD,
  };
}
