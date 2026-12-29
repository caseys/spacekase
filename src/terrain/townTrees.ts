import { cross, dot, norm, type Vec3 } from "../sim/vec";
import { cityLayout, givesWay, TREE } from "./cityLayout";
import { FACES } from "./cube";
import { cities, type City } from "./height";
import { towns } from "./towns";

/** Each city's street trees, 5 numbers each: the way up there, height, and a number of its own. Laid out when the ground there is first asked for. */
const grown = new Map<number, Float64Array>();
function treesOf(c: City, R: number) {
  const had = grown.get(c.seed);
  if (had) return had;
  const trees = cityLayout(c).trees();
  const east = norm([-c.dir[2], 0, c.dir[0]]);
  const north = cross(c.dir, east); // (the z of the layout)
  const out = new Float64Array((trees.length / TREE) * 5);
  for (let o = 0, q = 0; o < trees.length; o += TREE, q += 5) {
    const d = norm(
      c.dir.map(
        (x, k) => x + (east[k] * trees[o] + north[k] * trees[o + 1]) / R,
      ) as Vec3,
    );
    out.set([...d, trees[o + 2], trees[o + 3]], q);
  }
  grown.set(c.seed, out);
  return out;
}

/** The trees of Tellus's streets on one tile of the ground: a matrix each, about the tile's middle, after those in out. share: of them all. */
export function townTrees(
  out: number[],
  tile: { face: number; s0: number; t0: number; size: number },
  center: Vec3,
  R: number,
  share: number,
) {
  const { n, u, v } = FACES[tile.face];
  const mid = norm(center);
  const reach = tile.size * R; // (more than from its middle to a corner)
  for (const c of [...cities(), ...towns()]) {
    if (
      Math.hypot(...c.dir.map((x, k) => x - mid[k])) * R > c.r + reach ||
      dot(c.dir, n) < 0 ||
      givesWay(c)
    )
      continue;
    const trees = treesOf(c, R);
    for (let q = 0; q < trees.length; q += 5) {
      const d: Vec3 = [trees[q], trees[q + 1], trees[q + 2]];
      const h = trees[q + 3];
      const own = trees[q + 4];
      const s = (Math.atan(dot(d, u) / dot(d, n)) * 4) / Math.PI - tile.s0;
      const t = (Math.atan(dot(d, v) / dot(d, n)) * 4) / Math.PI - tile.t0;
      if (s < 0 || t < 0 || s >= tile.size || t >= tile.size) continue;
      if ((own * 7919) % 1 >= share) continue;
      // Upright, turned any way.
      const a = norm(cross(Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], d));
      const b = cross(d, a);
      const cos = Math.cos(own * 2 * Math.PI) * h;
      const sin = Math.sin(own * 2 * Math.PI) * h;
      const r = R + c.h + 0.15;
      out.push(a[0] * cos + b[0] * sin);
      out.push(a[1] * cos + b[1] * sin);
      out.push(a[2] * cos + b[2] * sin, 0);
      out.push(d[0] * h, d[1] * h, d[2] * h, 0);
      out.push(a[0] * sin - b[0] * cos);
      out.push(a[1] * sin - b[1] * cos);
      out.push(a[2] * sin - b[2] * cos, 0);
      out.push(d[0] * r - center[0], d[1] * r - center[1]);
      out.push(d[2] * r - center[2], 1);
    }
  }
}
