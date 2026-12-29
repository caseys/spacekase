import { BODIES } from "../sim/bodies";
import { add, cross, dot, norm, scale, type Vec3 } from "../sim/vec";
import { cities, type City } from "./height";
import { TOWNS } from "./townList";

/**
 * The small towns of Tellus, some two thousand between its cities (townList.ts). They are laid out, drawn and bumped into as
 * the cities are. Nobody's work is there: what asks for "the cities" doesn't get these. Pure maths, the same on any thread.
 */
const R = BODIES[0].radius;

// prettier-ignore
const FIRST = ["Ash", "Barrow", "Birch", "Bramble", "Cinder", "Clover", "Crow", "Dove", "Ember", "Fern", "Fox", "Gable",
  "Hazel", "Heron", "Hollow", "Honey", "Juniper", "Lark", "Maple", "Mill", "Moss", "Nettle", "Otter", "Plum", "Quill",
  "Raven", "Rowan", "Sorrel", "Thimble", "Willow"];
// prettier-ignore
const LAST = ["bank", "bridge", "bury", "combe", "croft", "dale", "field", "ford", "gate", "ham", "hurst", "ley", "mere",
  "moor", "ridge", "stead", "stow", "ton", "well", "wick"];

let list: City[] | null = null;
export function towns(): City[] {
  if (list) return list;
  const at = Array.from({ length: TOWNS.length / 5 }, (_, i): Vec3 =>
    norm([TOWNS[i * 5], TOWNS[i * 5 + 1], TOWNS[i * 5 + 2]]),
  );
  const all = [...at, ...cities().map((c) => c.dir)];
  list = at.map((dir, i): City => {
    const [r, h] = [TOWNS[i * 5 + 3], TOWNS[i * 5 + 4]];
    // Its highway, the x of its grid, goes toward the nearest other place. (How the grid is turned is in the seed: cityPlan.ts.)
    // (The one nearest has the largest dot: no vector made on the way, as this is every town against every other.)
    const to = all.reduce(
      (best, o) => (o !== dir && dot(o, dir) > dot(best, dir) ? o : best),
      scale(dir, -1),
    );
    const { east, north } = compass(dir);
    const turn = Math.atan2(dot(to, north), dot(to, east)) + 2 * Math.PI;
    const n = (i * 277 + 31) % (FIRST.length * LAST.length);
    return {
      dir,
      r,
      h,
      major: false,
      seed: 6283 * (200 + i) + (Math.round(turn * 1000) % 6283),
      name: FIRST[n % FIRST.length] + LAST[Math.floor(n / FIRST.length)],
      port: false,
    };
  });
  return list;
}

/** East at unit direction d, and the z of a layout there. */
function compass(d: Vec3) {
  const east = norm([-d[2], 0, d[0]]);
  return { east, north: cross(d, east) };
}
/** The way a place is stretched, as a unit vector there. */
export function alongOf(c: City): Vec3 {
  const { east, north } = compass(c.dir);
  const a = (c.seed % 6283) / 1000;
  return add(scale(east, Math.cos(a)), scale(north, Math.sin(a)));
}

/** By place, as the ground asks for them at every point: cubes of this size, each with the towns that are near any of it. */
const CUBE = 4000 / R;
const ROW = Math.ceil(2 / CUBE) + 3;
const cellOf = (x: number, y: number, z: number) =>
  (Math.floor((x + 1) / CUBE) * ROW + Math.floor((y + 1) / CUBE)) * ROW +
  Math.floor((z + 1) / CUBE);
const NONE: City[] = [];
let cells: Map<number, City[]> | null = null;
/** The towns that unit direction d is in, or some 1.5 km from. */
export function townsBy(d: Vec3): City[] {
  if (!cells) {
    cells = new Map();
    for (const c of towns()) {
      const m = (c.r * 1.5 + 1500) / R;
      const seen = new Set<number>();
      const steps = [-m, 0, m]; // (no further apart than a cube, so none is stepped over)
      for (const x of steps)
        for (const y of steps)
          for (const z of steps)
            seen.add(cellOf(c.dir[0] + x, c.dir[1] + y, c.dir[2] + z));
      for (const k of seen) cells.set(k, [...(cells.get(k) ?? []), c]);
    }
  }
  return cells.get(cellOf(d[0], d[1], d[2])) ?? NONE;
}
