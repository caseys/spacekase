import { dryIn, type City } from "./height";

/** The grid of a city: where its streets run, which of them are parkways, and which blocks are one. Pure maths. */
export interface Plan {
  /** m: from junction to junction, how wide a street is, how far out they go, and how wide the green is in the middle of a parkway */
  pitch: number;
  road: number;
  edge: number;
  strip: number;
  /** How the grid is turned, rad. */
  ang: number;
  /** The streets that are parkways: of those along the grid's x, and of those along its z. Street k runs (k + 0.5) pitches from the middle. */
  wide: [Set<number>, Set<number>];
}

export const hash2 = (x: number, y: number, s: number) => {
  let h =
    Math.imul(x | 0, 0x8da6b343) ^
    Math.imul(y | 0, 0xd8163841) ^
    Math.imul(s | 0, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

/** Is most of this street on land? (Only a port has some in the sea.) */
function ashore(c: City, g: Plan, way: number, k: number) {
  const off = (k + 0.5) * g.pitch;
  let dry = 0;
  for (let t = -4; t <= 4; t++) {
    const s = (t / 5) * g.edge;
    const [u, v] = way ? [off, s] : [s, off];
    const x = u * Math.cos(g.ang) - v * Math.sin(g.ang);
    dry += +dryIn(c, x, u * Math.sin(g.ang) + v * Math.cos(g.ang));
  }
  return dry > 4;
}

const plans = new Map<number, Plan>();
export function planOf(c: City): Plan {
  const had = plans.get(c.seed);
  if (had) return had;
  const g: Plan = {
    pitch: c.major ? 110 : 70,
    road: c.major ? 14 : 9,
    strip: c.major ? 10 : 7,
    edge: c.r * 0.92,
    ang: (c.seed % 6283) / 1000,
    wide: [new Set(), new Set()],
  };
  // None in a small town, one in a small city, up to five in a big city, none right beside another.
  const many = c.major
    ? 5
    : c.r > 2600
      ? 3
      : c.r > 2000
        ? 2
        : c.r > SMALL
          ? 1
          : 0;
  const reach = Math.floor((g.edge * 0.55) / g.pitch);
  for (let t = 0, q = 0; t < 40 && q < many; t++) {
    const way = (q + c.seed) % 2;
    const on = g.wide[way];
    const k = Math.round((hash2(t, 3, c.seed + 8) * 2 - 1) * reach);
    if ([...on].some((x) => Math.abs(x - k) < 5) || !ashore(c, g, way, k))
      continue;
    on.add(k);
    q++;
  }
  // Through half of the small towns the highway is one.
  if (c.r < SMALL && hash2(6, 8, c.seed) < 0.5) g.wide[0].add(0);
  plans.set(c.seed, g);
  return g;
}

/** How far a place goes across its grid's x, as a share of how far it goes along it. Most small towns are strung along their highway. */
export function across(c: City) {
  const roll = hash2(5, 8, c.seed);
  if (c.r >= SMALL) return 0.68 + 0.32 * roll;
  return roll < 0.75 ? 0.3 + 0.27 * roll : 0.6 + 1.2 * (roll - 0.75);
}
/** m: a small town, and not a city, reaches no further. */
export const SMALL = 1200;

/** How far out this spot of the grid (in blocks) is, 0 in the middle, and where the town ends that way, both in shares of its reach. */
function outward(c: City, g: Plan, i: number, j: number) {
  // (The highway is the street between blocks 0 and 1.)
  const v = (c.r < SMALL ? j - 0.5 : j) / across(c);
  const a = Math.atan2(v, i);
  const s = c.seed % 97;
  return [
    (Math.hypot(i, v) * g.pitch) / g.edge,
    0.85 +
      0.08 * Math.sin(2 * a + s) +
      0.08 * Math.sin(3 * a + 2.3 * s) +
      0.06 * Math.sin(5 * a + 1.7 * s),
  ];
}

/** Is this block out of town? No place is a circle: each has its own length, width and bulges, and a ragged edge. A city's edge goes by fours of blocks, as they are one there (estate). */
export function outside(c: City, g: Plan, i: number, j: number) {
  if (c.r >= SMALL && outward(c, g, i, j)[0] >= 0.5) {
    const [a, b] = [2 * Math.floor(i / 2), 2 * Math.floor(j / 2)];
    return beyond(c, g, a, b) || ragged(c, g, a + 0.5, b + 0.5, a, b);
  }
  // (With the streets round it.)
  if (Math.hypot(Math.abs(i) + 0.5, Math.abs(j) + 0.5) * g.pitch > g.edge)
    return true;
  return ragged(c, g, i, j, i, j);
}
/** Do the four blocks from this one on reach past where the ground is level? */
const beyond = (c: City, g: Plan, a: number, b: number) =>
  Math.hypot(Math.abs(a + 0.5) + 1, Math.abs(b + 0.5) + 1) * g.pitch > g.edge;
function ragged(c: City, g: Plan, u: number, v: number, i: number, j: number) {
  const [rho, end] = outward(c, g, u, v);
  return rho >= 0.5 && rho > end + 0.14 * (hash2(i, j, c.seed + 12) - 0.5);
}

/**
 * Toward the edge of a city up to four blocks are one, with no street through it: a field, or houses round a green. The
 * first of them, and how many along x and z. Null: this block is one by itself, or in a big park.
 */
export function estate(
  c: City,
  g: Plan,
  i: number,
  j: number,
): [number, number, number, number] | null {
  if (c.r < SMALL) return null;
  let a = 2 * Math.floor(i / 2);
  let b = 2 * Math.floor(j / 2);
  const [rho, end] = outward(c, g, a + 0.5, b + 0.5);
  const much = Math.min(1, Math.max(0, (rho / end - 0.5) / 0.3));
  if (hash2(a, b, c.seed + 13) >= much) return null;
  if (outside(c, g, i, j) || bigPark(c, g, a, b)) return null;
  // (A parkway goes on through.)
  const w = g.wide[1].has(a) ? 1 : 2;
  const h = g.wide[0].has(b) ? 1 : 2;
  if (w === 1) a = i;
  if (h === 1) b = j;
  if (w * h === 1) return null;
  if (outside(c, g, a, b) || outside(c, g, a + w - 1, b + h - 1)) return null;
  const [ca, sa] = [Math.cos(g.ang), Math.sin(g.ang)];
  for (const s of [0, 0.5, 1])
    for (const t of [0, 0.5, 1]) {
      const [u, v] = [(a - 0.5 + s * w) * g.pitch, (b - 0.5 + t * h) * g.pitch];
      if (!dryIn(c, u * ca - v * sa, u * sa + v * ca)) return null;
    }
  return [a, b, w, h];
}

/** Four blocks just out of a city, from (a, b), both even: is there room for a field? */
export function outfield(c: City, g: Plan, a: number, b: number) {
  if (c.r < SMALL || !outside(c, g, a, b) || beyond(c, g, a, b)) return false;
  const [rho, end] = outward(c, g, a + 0.5, b + 0.5);
  const roll = hash2(a, b, c.seed + 14);
  return rho > 0.5 && roll < 0.95 - (rho / end - 1) * 1.6;
}

/** Is there no street here, between junctions i - 1 and i of street k, as the blocks on both sides of it are one? */
export function shut(c: City, g: Plan, way: 0 | 1, k: number, i: number) {
  const [a, b] = way ? [k, i] : [i, k];
  const one = bigPark(c, g, a, b) ?? estate(c, g, a, b);
  return !!one && one[way ? 2 : 3] > 1 && one[way ? 0 : 1] === k;
}

/** m from the middle of a street to its edge. way: 0 along the grid's x, 1 along its z. */
export const streetHalf = (g: Plan, way: 0 | 1, k: number) =>
  g.wide[way].has(k) ? g.road + g.strip / 2 : g.road / 2;

/** Where a street comes to its end at the edge of a city: along which axis (0 the grid's x, 1 its z) and which way it leaves, and that spot on the grid, m. */
export interface StreetEnd {
  way: 0 | 1;
  k: number;
  out: 1 | -1;
  u: number;
  v: number;
}
const ends = new Map<number, StreetEnd[]>();
/** All of them, as cityLayout draws the streets: from junction to junction, wherever there is a block on either side and it is dry. */
export function streetEnds(c: City): StreetEnd[] {
  const had = ends.get(c.seed);
  if (had) return had;
  const g = planOf(c);
  const n = Math.ceil(g.edge / g.pitch) + 1;
  const [ca, sa] = [Math.cos(g.ang), Math.sin(g.ang)];
  const dry = (u: number, v: number) =>
    dryIn(c, u * ca - v * sa, u * sa + v * ca);
  const all: StreetEnd[] = [];
  for (const way of [0, 1] as const)
    for (let k = -n; k <= n; k++) {
      const off = (k + 0.5) * g.pitch;
      const on = (s: number) =>
        way ? ([off, s] as const) : ([s, off] as const);
      const open = (i: number) => {
        const [a, b] = way
          ? [outside(c, g, k, i), outside(c, g, k + 1, i)]
          : [outside(c, g, i, k), outside(c, g, i, k + 1)];
        return (
          !(a && b) &&
          [-0.5, 0, 0.5].every((t) => dry(...on((i + t) * g.pitch)))
        );
      };
      for (const out of [1, -1] as const)
        for (let i = n; i > -n; i--) {
          if (!open(out * i)) continue;
          // (It ends further in, behind a field, or a house stands in it.)
          const [a, b] = way ? [k, out * i] : [out * i, k];
          if (shut(c, g, way, k, out * i) || join(c, g, a, b) === 2 - way)
            break;
          const [u, v] = on(out * (i + 0.5) * g.pitch);
          all.push({ way, k, out, u, v });
          break;
        }
    }
  ends.set(c.seed, all);
  return all;
}

/** Is this block one with the next along x (1), with the next along z (2), or with neither (0)? Only even ones ask, so that no block is asked twice. */
export function join(c: City, g: Plan, i: number, j: number): 0 | 1 | 2 {
  if (i % 2 || j % 2) return 0;
  const roll = hash2(i, j, c.seed + 3);
  if (roll > 0.05 || bigPark(c, g, i, j) || estate(c, g, i, j)) return 0;
  const way = roll < 0.025 ? 1 : 2;
  return g.wide[way === 1 ? 1 : 0].has(way === 1 ? i : j) ? 0 : way;
}

/** The blocks that are one big park with this one: the first of them, and how many along x and z (2 by 2, or 2 in a row). Null: it is in none. */
export function bigPark(
  c: City,
  g: Plan,
  i: number,
  j: number,
): [number, number, number, number] | null {
  const a = 2 * Math.floor(i / 2);
  const b = 2 * Math.floor(j / 2);
  const roll = hash2(a, b, c.seed + 11);
  if (roll > 0.05) return null;
  const w = roll < 0.032 ? 2 : 1;
  const h = roll < 0.014 || roll >= 0.032 ? 2 : 1;
  if (i - a >= w || j - b >= h) return null;
  // Not across a parkway, and not over the edge of town.
  if ((w > 1 && g.wide[1].has(a)) || (h > 1 && g.wide[0].has(b))) return null;
  return outside(c, g, a, b) ||
    outside(c, g, a + w - 1, b) ||
    outside(c, g, a, b + h - 1) ||
    outside(c, g, a + w - 1, b + h - 1)
    ? null
    : [a, b, w, h];
}
