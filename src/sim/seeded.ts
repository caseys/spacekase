const f = new Float64Array(1);
const u = new Uint32Array(f.buffer);

/**
 * A random stream (0..1) that depends only on the numbers given (game time, position, velocity), so the same state
 * always rolls the same. The sim never uses Math.random: a saved flight must replay the same way.
 */
export function seeded(...state: number[]): () => number {
  let h = 0x9e3779b9;
  for (const x of state) {
    f[0] = x;
    for (const w of u) h = Math.imul(h ^ w, 0x85ebca6b) ^ (h >>> 15);
  }
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
