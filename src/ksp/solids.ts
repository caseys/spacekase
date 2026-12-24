import type { Solid } from "../terrain/base.ts";

/**
 * What nobody can walk through of a building that is only a shape, as boxes. Its surface is marked in a grid, what can't
 * be reached from outside is filled in, and the rest is put together to as few boxes as go. So a hall one can see into
 * stays open. Slopes and round walls come out as steps.
 */
const MOST = 60;
const CELLS = 24;
/** The thinnest a box is, m: what is thinner can be flown through between two steps of the sim. */
const THIN = 0.3;

/** tris: nine numbers for each triangle, standing on y 0. */
export function solidsOf(tris: Float32Array): Solid[] {
  const lo = [Infinity, 0, Infinity];
  const hi = [-Infinity, 0, -Infinity];
  for (let i = 0; i < tris.length; i++) {
    const k = i % 3;
    if (k !== 1) lo[k] = Math.min(lo[k], tris[i]);
    hi[k] = Math.max(hi[k], tris[i]);
  }
  const size = hi.map((h, k) => h - lo[k]);
  let cell = Math.max(0.4, Math.max(...size) / CELLS);
  for (;;) {
    const out = boxes(tris, lo, size, cell);
    if (out.length <= MOST) return out;
    cell *= 1.25;
  }
}

function boxes(
  tris: Float32Array,
  lo: number[],
  size: number[],
  cell: number,
): Solid[] {
  // One empty cell all round, for the outside to be joined up.
  const n = size.map((s) => Math.max(1, Math.ceil(s / cell - 1e-6)) + 2);
  const at = (i: number, j: number, k: number) => (i * n[1] + j) * n[2] + k;
  const total = n[0] * n[1] * n[2];
  /** 0 not looked at, 1 surface, 2 outside. */
  const mark = new Uint8Array(total);
  /** What of each cell the surface reaches: least and most along each axis. */
  const reach = new Float32Array(total * 6);
  const touch = (p: number[]) => {
    if (p[1] < 0) return;
    const c = p.map((v, k) =>
      Math.min(n[k] - 2, 1 + Math.max(0, Math.floor((v - lo[k]) / cell))),
    );
    const q = at(c[0], c[1], c[2]);
    for (let k = 0; k < 3; k++) {
      reach[q * 6 + k] = mark[q] ? Math.min(reach[q * 6 + k], p[k]) : p[k];
      reach[q * 6 + 3 + k] = mark[q]
        ? Math.max(reach[q * 6 + 3 + k], p[k])
        : p[k];
    }
    mark[q] = 1;
  };
  for (let t = 0; t < tris.length; t += 9) {
    const [a, b, c] = [0, 3, 6].map((o) => tris.subarray(t + o, t + o + 3));
    const long = (p: Float32Array, q: Float32Array) =>
      Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const steps = Math.max(
      1,
      Math.ceil(Math.max(long(a, b), long(b, c), long(c, a)) / (cell / 2)),
    );
    for (let i = 0; i <= steps; i++)
      for (let j = 0; j <= steps - i; j++) {
        const [u, v] = [i / steps, j / steps];
        touch(
          [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * u + (c[k] - a[k]) * v),
        );
      }
  }
  // The outside, in from a corner. The ground is no way in.
  const open = [[0, n[1] - 1, 0]];
  mark[at(0, n[1] - 1, 0)] = 2;
  while (open.length) {
    const p = open.pop()!;
    for (let k = 0; k < 3; k++)
      for (const s of [-1, 1]) {
        const q = [...p];
        q[k] += s;
        if (q[k] < (k === 1 ? 1 : 0) || q[k] >= n[k]) continue;
        const o = at(q[0], q[1], q[2]);
        if (mark[o]) continue;
        mark[o] = 2;
        open.push(q);
      }
  }
  const free = Uint8Array.from(mark, (m, q) => {
    const j = Math.floor(q / n[2]) % n[1];
    return m !== 2 && j > 0 ? 1 : 0;
  });
  /** Are all cells from a up to b still to be put in a box? */
  const all = (a: number[], b: number[]) => {
    for (let i = a[0]; i < b[0]; i++)
      for (let j = a[1]; j < b[1]; j++)
        for (let k = a[2]; k < b[2]; k++) if (!free[at(i, j, k)]) return false;
    return true;
  };
  const out: Solid[] = [];
  for (let j = 1; j < n[1] - 1; j++)
    for (let i = 1; i < n[0] - 1; i++)
      for (let k = 1; k < n[2] - 1; k++) {
        if (!free[at(i, j, k)]) continue;
        const a = [i, j, k];
        const b = [i + 1, j + 1, k + 1];
        for (const axis of [2, 0, 1])
          for (;;) {
            const [from, to] = [[...a], [...b]];
            from[axis] = b[axis];
            to[axis]++;
            if (b[axis] >= n[axis] - 1 || !all(from, to)) break;
            b[axis]++;
          }
        for (let x = a[0]; x < b[0]; x++)
          for (let y = a[1]; y < b[1]; y++)
            for (let z = a[2]; z < b[2]; z++) free[at(x, y, z)] = 0;
        out.push(fitted(a, b));
      }
  return out;

  /** The box round cells a to b, no bigger than the surface in it reaches where there is one all along that side. */
  function fitted(a: number[], b: number[]): Solid {
    const r: number[] = [];
    for (let k = 0; k < 3; k++) {
      const [u, v] = [(k + 1) % 3, (k + 2) % 3];
      const edge = (c: number, side: 0 | 1) => {
        const wall = lo[k] + (c - 1 + side) * cell;
        let most = side ? -Infinity : Infinity;
        for (let p = a[u]; p < b[u]; p++)
          for (let q = a[v]; q < b[v]; q++) {
            const g = [0, 0, 0];
            g[k] = c;
            g[u] = p;
            g[v] = q;
            const o = at(g[0], g[1], g[2]);
            if (mark[o] !== 1) return wall;
            most = side
              ? Math.max(most, reach[o * 6 + 3 + k])
              : Math.min(most, reach[o * 6 + k]);
          }
        return most;
      };
      let from = edge(a[k], 0);
      let to = edge(b[k] - 1, 1);
      if (to - from < THIN) {
        // A floor or roof keeps its top.
        if (k === 1) from = to - THIN;
        else [from, to] = [(from + to - THIN) / 2, (from + to + THIN) / 2];
      }
      r.push(from, to);
    }
    return r.map((x) => Math.round(x * 100) / 100) as Solid;
  }
}
/** Where one can stand on them: the tops of those that are big enough for it. */
export const roofsFor = (solids: Solid[]): Solid[] =>
  solids
    .filter(([x0, x1, , , z0, z1]) => x1 - x0 >= 1 && z1 - z0 >= 1)
    .map(([x0, x1, , y1, z0, z1]) => [x0, x1, y1 - 0.4, y1 + 0.05, z0, z1]);
