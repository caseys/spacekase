import { hash2, streetHalf, type Plan } from "./cityPlan";
import type { City } from "./height";

/**
 * The trees in a city's streets: a row down the middle of each parkway, rows along both sides of some streets, and at some
 * junctions one on two, three or four of the corners. greens: the parks and ponds, from and to along x and z, and the kind. is: whether street k (way 0 along the grid's x, 1 along its z) is there
 * from junction i - 1 to junction i. For each: x east, z north, height, and a number of its own.
 */
export function streetTrees(
  c: City,
  g: Plan,
  n: number,
  greens: number[][],
  is: (way: 0 | 1, k: number, i: number) => boolean,
): Float32Array {
  const { pitch, road } = g;
  const ca = Math.cos(g.ang);
  const sa = Math.sin(g.ang);
  const out: number[] = [];
  const plant = (u: number, v: number, least: number, more: number) => {
    const r = hash2(Math.round(u * 8), Math.round(v * 8), c.seed);
    out.push(u * ca - v * sa, u * sa + v * ca, least + more * r, r);
  };
  const row = (
    way: 0 | 1,
    i: number,
    off: number,
    gap: number,
    least: number,
    more: number,
  ) => {
    const cross = way ? 0 : 1;
    const from = (i - 0.5) * pitch + streetHalf(g, cross, i - 1) + 5;
    const to = (i + 0.5) * pitch - streetHalf(g, cross, i) - 5;
    const many = Math.floor((to - from) / gap);
    for (let t = 0; t <= many; t++) {
      const s = from + (t * (to - from)) / many;
      plant(way ? off : s, way ? s : off, least, more);
    }
  };
  for (let k = -n; k <= n; k++) {
    const mid = (k + 0.5) * pitch;
    for (let i = -n; i <= n; i++) {
      for (const way of [0, 1] as const) {
        if (!is(way, k, i)) continue;
        if (g.wide[way].has(k)) row(way, i, mid, 10, 8, 4);
        // (The same for some blocks on end, so that it makes an avenue.)
        else if (hash2(k * 2 + way, Math.floor(i / 7), c.seed + 5) < 0.24) {
          row(way, i, mid - road * 0.41, 13, 5, 3);
          row(way, i, mid + road * 0.41, 13, 5, 3);
        }
      }
      // The junction of street k along x with street i along z.
      const roll = hash2(k, i, c.seed + 7);
      if (roll > 0.16 || !is(0, k, i) || !is(0, k, i + 1) || !is(1, i, k))
        continue;
      const corners = [
        [0, 1],
        [0, 2],
        [0, 1, 3],
        [0, 1, 2, 3],
      ][Math.floor((roll / 0.16) * 4)];
      const turn = Math.floor(hash2(i, k, c.seed + 9) * 4);
      for (const q of corners) {
        const a = ((q + turn + 0.5) * Math.PI) / 2;
        plant(
          (i + 0.5) * pitch +
            Math.sign(Math.cos(a)) * (streetHalf(g, 1, i) + 1.8),
          mid + Math.sign(Math.sin(a)) * (streetHalf(g, 0, k) + 1.8),
          6,
          4,
        );
      }
    }
  }
  // Parks and ponds have some along their edge.
  for (const [u0, u1, v0, v1] of greens) {
    const many = Math.round((u1 - u0 + v1 - v0) / 15);
    for (let q = 0; q < many; q++) {
      const r = hash2(q, Math.round(u0), c.seed + Math.round(v0));
      if (r < 0.3) continue;
      const a = ((q + r) / many) * 2 * Math.PI;
      const k = 0.5 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      plant(
        (u0 + u1) / 2 + Math.cos(a) * k * (u1 - u0 - 9),
        (v0 + v1) / 2 + Math.sin(a) * k * (v1 - v0 - 9),
        6,
        6,
      );
    }
  }
  // A big park has some all over.
  for (const [u0, u1, v0, v1, kind] of greens) {
    if (kind !== 2 || Math.max(u1 - u0, v1 - v0) < pitch) continue;
    const many = Math.round(((u1 - u0) * (v1 - v0)) / 500);
    for (let q = 0; q < many; q++) {
      const a = 0.08 + 0.84 * hash2(q, Math.round(v0), c.seed + Math.round(u0));
      const b = 0.08 + 0.84 * hash2(Math.round(u1), q, c.seed + Math.round(v1));
      plant(u0 + a * (u1 - u0), v0 + b * (v1 - v0), 6, 7);
    }
  }
  return new Float32Array(out);
}
