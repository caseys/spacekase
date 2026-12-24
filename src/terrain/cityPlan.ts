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

/** Is this block out of town? No place is a circle: each has its own length, width and bulges, and a ragged edge. */
export function outside(c: City, g: Plan, i: number, j: number) {
  // (With the streets round it.)
  if (Math.hypot(Math.abs(i) + 0.5, Math.abs(j) + 0.5) * g.pitch > g.edge)
    return true;
  // (The highway is the street between blocks 0 and 1.)
  const v = (c.r < SMALL ? j - 0.5 : j) / across(c);
  const rho = (Math.hypot(i, v) * g.pitch) / g.edge;
  if (rho < 0.5) return false;
  const a = Math.atan2(v, i);
  const s = c.seed % 97;
  return (
    rho >
    0.85 +
      0.08 * Math.sin(2 * a + s) +
      0.08 * Math.sin(3 * a + 2.3 * s) +
      0.06 * Math.sin(5 * a + 1.7 * s) +
      0.14 * (hash2(i, j, c.seed + 12) - 0.5)
  );
}

/** m from the middle of a street to its edge. way: 0 along the grid's x, 1 along its z. */
export const streetHalf = (g: Plan, way: 0 | 1, k: number) =>
  g.wide[way].has(k) ? g.road + g.strip / 2 : g.road / 2;

/** Is this block one with the next along x (1), with the next along z (2), or with neither (0)? Only even ones ask, so that no block is asked twice. */
export function join(c: City, g: Plan, i: number, j: number): 0 | 1 | 2 {
  if (i % 2 || j % 2) return 0;
  const roll = hash2(i, j, c.seed + 3);
  if (roll > 0.05 || bigPark(c, g, i, j)) return 0;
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
