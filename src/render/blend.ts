/** One smooth skin round several solids that flow into each other, given how far a point is from them (below 0: inside). */
type Field = (x: number, y: number, z: number) => number;
type Three = readonly [number, number, number];

/** Two distances as one: where both are near, a fillet about k wide. */
export function join(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** The skin where the field is 0, from a corner over so many steps: one point in each cell it goes through. */
export function skin(field: Field, from: Three, n: Three, step: number) {
  const [nx, ny, nz] = n;
  const row = nx;
  const layer = nx * ny;
  const f = new Float32Array(layer * nz);
  for (let k = 0, c = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++, c++)
        f[c] = field(
          from[0] + i * step,
          from[1] + j * step,
          from[2] + k * step,
        );
  const p: number[] = [];
  const at = new Int32Array(f.length).fill(-1);
  const along = [1, row, layer];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const c = i + j * row + k * layer;
        const sum = [0, 0, 0];
        let cuts = 0;
        for (let e = 0; e < 12; e++) {
          // The cell's edges: four along each axis.
          const d = e >> 2;
          const [u, w] = [(d + 1) % 3, (d + 2) % 3];
          const [a, b] = [e & 1, (e >> 1) & 1];
          const s = c + a * along[u] + b * along[w];
          const [f0, f1] = [f[s], f[s + along[d]]];
          if (f0 < 0 === f1 < 0) continue;
          sum[d] += f0 / (f0 - f1);
          sum[u] += a;
          sum[w] += b;
          cuts++;
        }
        if (!cuts) continue;
        at[c] = p.length / 3;
        [i, j, k].forEach((o, d) =>
          p.push(from[d] + (o + sum[d] / cuts) * step),
        );
      }
  // Where an edge goes through the skin, the four cells round it share a square.
  const t: number[] = [];
  for (let c = 0; c < f.length; c++)
    for (let d = 0; d < 3; d++) {
      const e = c + along[d];
      if (e >= f.length || f[c] < 0 === f[e] < 0) continue;
      const [u, w] = [along[(d + 1) % 3], along[(d + 2) % 3]];
      const q = [at[c], at[c - u], at[c - u - w], at[c - w]];
      if (q.some((x) => x === undefined || x < 0)) continue;
      if (f[c] > 0) q.reverse();
      t.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    }
  return { p, i: t };
}
