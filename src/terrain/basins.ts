/**
 * basins.ts: the great features of a world with no air, a short list each thread makes alike (the small craters are
 * height.ts's lattice): wide craters with flat floors, terraced walls and central peaks, worn to fresh, the pale rays round
 * the youngest, and Selene's flooded basins.
 */
type Noise = (x: number, y: number, z: number) => number;
type V = readonly number[];

/** 0 at a, 1 at b, and even at both ends. */
const ease = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Ring {
  x: number;
  y: number;
  z: number;
  /** Radius as a chord of the unit sphere. */ r: number;
}
const at = (lat: number, lon: number) => {
  const a = (lat * Math.PI) / 180;
  const o = (lon * Math.PI) / 180;
  return {
    x: Math.cos(a) * Math.cos(o),
    y: Math.sin(a),
    z: -Math.cos(a) * Math.sin(o),
  };
};

/** The basins, mostly on the side that faces home (longitude 180). flood: how much of it dark lava has filled. */
const BASINS = (
  [
    [27, 196, 0.34, 1],
    [22, 158, 0.21, 1],
    [-3, 146, 0.19, 1],
    [-21, 204, 0.19, 1],
    [1, 226, 0.27, 1],
    [-33, 166, 0.12, 0.8],
    [44, 146, 0.11, 1],
    [-38, 25, 0.33, 0.15],
    [26, 72, 0.13, 0.9],
    [52, 318, 0.18, 0],
  ] as const
).map(([lat, lon, r, flood]) => ({ ...at(lat, lon), r, flood }));

/** The youngest, their rays still on the ground. reach: how far the longest run, in its radii. */
const RAYED = (
  [
    [-41, 188, 0.045, 17],
    [9, 171, 0.042, 8],
    [14, 217, 0.02, 9],
    [-12, 118, 0.026, 7],
    [33, 20, 0.032, 11],
    [-6, 292, 0.022, 8],
  ] as const
).map(([lat, lon, r, reach]) => ({ ...at(lat, lon), r, reach }));

interface Great extends Ring {
  /** 0 fresh, 1 worn nearly away. */ age: number;
}
/** A world's wide craters, the oldest first. */
const lists = new Map<number, Great[]>();
function greats(seed: number, count: number): Great[] {
  let list = lists.get(seed);
  if (list) return list;
  let s = seed;
  const next = () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0;
    return (s >>> 0) / 4294967296;
  };
  list = [];
  for (let i = 0; i < count; i++) {
    const y = next() * 2 - 1;
    const o = next() * 2 * Math.PI;
    const k = Math.sqrt(1 - y * y);
    const r = 0.024 + 0.11 * next() ** 3.2;
    list.push({ x: k * Math.cos(o), y, z: k * Math.sin(o), r, age: next() });
  }
  list.sort((a, b) => b.age - a.age);
  lists.set(seed, list);
  return list;
}

const MARE_LEVEL = -350;

/** A crater with a flat floor, stepped walls and a peak, x radii from its middle. deep: m, when fresh. */
export function profile(x: number, deep: number, age: number, wide: boolean) {
  const depth = deep * (1 - 0.55 * age);
  const rim = deep * (0.24 - 0.14 * age);
  if (x >= 1) return rim * Math.max(0, 2 - x) ** 3;
  const floor = wide ? 0.6 : 0;
  const t = Math.max(0, (x - floor) / (1 - floor));
  // (worn walls slump: the steps go first, then the corner at the floor)
  const step = wide ? (1 - age) * 0.028 * Math.sin(t * 4 * Math.PI) : 0;
  const wall = Math.min(1, t + step) ** (2.2 - age);
  let h = -depth + (depth + rim) * wall;
  if (wide && x < 0.22 && age < 0.7)
    h += depth * 0.5 * (1 - (x / 0.22) ** 2) ** 2 * (1 - age);
  return h;
}

/** How pale the dust lies round a young crater: its streaked rays and the halo. x: radii from its middle. */
function rays(
  d: V,
  c: Ring & { reach: number },
  x: number,
  i: number,
  noise: Noise,
) {
  // Which way from its middle: an axis pair across the crater, and the streaks by that angle.
  const dx = d[0] - c.x;
  const dy = d[1] - c.y;
  const dz = d[2] - c.z;
  const ul = Math.hypot(c.z, c.x) || 1;
  const u = (dx * c.z - dz * c.x) / ul;
  const v =
    (dx * -c.x * c.y + dy * (c.x * c.x + c.z * c.z) + dz * -c.y * c.z) / ul;
  const l = Math.hypot(u, v) || 1;
  const streak = ease(
    0,
    0.55,
    noise((u / l) * 4 + i * 9, (v / l) * 4, x * 0.12) +
      0.6 * noise((u / l) * 13, (v / l) * 13 + i * 5, x * 0.25),
  );
  const ray = streak * ease(c.reach, c.reach * 0.2, x) * ease(0.9, 1.5, x);
  const halo = ease(2.6, 1.1, x) * (x < 0.9 ? 0.6 : 1);
  return Math.max(ray * 0.85, halo);
}

export interface Ground {
  h: number;
  /** 0 highland, 1 dark mare. */ mare: number;
  /** 0 to 1: fresh, pale dust. */ bright: number;
}

/** The great features laid on the highlands (h, m) at a unit direction. plain: noise that floods low ground here and there. */
export function greatGround(
  d: V,
  R: number,
  h: number,
  plain: number,
  noise: Noise,
): Ground {
  const [px, py, pz] = d;
  // One crooked edge for all of them: rims are never true circles.
  const wide = noise(px * 7, py * 7, pz * 7);
  const fine = noise(px * 23 + 5, py * 23, pz * 23);
  const bent = 1 + 0.17 * wide + 0.07 * fine;
  const far = (c: Ring) => (px - c.x) ** 2 + (py - c.y) ** 2 + (pz - c.z) ** 2;

  // Lava lies where noise says so too, on the near side: bays and lakes between the basins.
  let mare = ease(0.07, 0.3, plain) * ease(-0.2, 0.7, -px);
  let filled = 0;
  for (const b of BASINS) {
    const q = far(b);
    if (q >= (1.7 * b.r) ** 2) continue;
    const x = (Math.sqrt(q) / b.r) * bent;
    const rim = Math.max(0, 1 - ((x - 1.08) / 0.4) ** 2) ** 2;
    h += rim * (500 + 1400 * b.r) * (1 - 0.6 * b.flood);
    if (x < 1.08) h -= Math.max(0, 1 - (x / 1.08) ** 2) * (900 + 3600 * b.r);
    filled = Math.max(filled, b.flood * ease(1.1, 0.82, x));
  }
  mare = Math.max(mare, filled);
  if (mare > 0) {
    // Flat floors, with the low winding ridges the lava left as it sank.
    const ridge = 1 - Math.abs(noise(px * 31, py * 31 + 9, pz * 31));
    h += (MARE_LEVEL + 110 * ridge ** 8 - h) * mare;
  }

  for (const c of greats(7, 300)) {
    const q = far(c);
    if (q >= (2.2 * c.r) ** 2) continue;
    const x = (Math.sqrt(q) / c.r) * (1 + 0.09 * wide + 0.09 * fine);
    if (x >= 2) continue;
    const deep = Math.min(c.r * R * 0.2, 900 + c.r * R * 0.04);
    let add = profile(x, deep, c.age, c.r > 0.032);
    // Old ones in a mare were drowned by it: a faint ring is left.
    if (c.age > 0.35) add *= 1 - 0.9 * mare;
    else if (c.age < 0.1) mare *= 0.4 + 0.6 * ease(0.6, 1, x); // a young one dug into the lava
    h += add;
  }

  let bright = 0;
  for (let i = 0; i < RAYED.length; i++) {
    const c = RAYED[i];
    const q = far(c);
    if (q >= (c.reach * c.r) ** 2) continue;
    const x = (Math.sqrt(q) / c.r) * (1 + 0.06 * fine);
    if (x < 2) {
      h += profile(x, Math.min(c.r * R * 0.2, 900 + c.r * R * 0.05), 0, true);
      mare *= ease(0.7, 1.2, x);
    }
    bright = Math.max(bright, rays(d, c, x, i, noise));
  }
  return { h, mare, bright };
}

/** How far a young crater's rays run, in its radii, and the age under which it still has them. */
const REACH = 8;
const RAY_AGE = 0.05;

/** The wide craters of another world with no air, by its own seed: h to add (m), bright where fresh dust lies. */
export function strewn(
  d: V,
  R: number,
  seed: number,
  count: number,
  noise: Noise,
): { h: number; bright: number } {
  const [px, py, pz] = d;
  const bent =
    1 +
    0.09 * noise(px * 7, py * 7, pz * 7) +
    0.09 * noise(px * 23 + 5, py * 23, pz * 23);
  let h = 0;
  let bright = 0;
  const list = greats(seed, count);
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const young = c.age < RAY_AGE;
    const q = (px - c.x) ** 2 + (py - c.y) ** 2 + (pz - c.z) ** 2;
    if (q >= ((young ? REACH : 2.2) * c.r) ** 2) continue;
    const x = (Math.sqrt(q) / c.r) * bent;
    if (young)
      bright = Math.max(bright, rays(d, { ...c, reach: REACH }, x, i, noise));
    if (x < 2)
      h += profile(
        x,
        Math.min(c.r * R * 0.2, 900 + c.r * R * 0.04),
        c.age,
        c.r > 0.032,
      );
  }
  return { h, bright };
}
