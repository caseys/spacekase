/**
 * bentLight.ts: how light runs past a black hole that does not turn, as a table for one distance of the eye. A ray stays in
 * one plane, so all there is to know of it is how its distance goes with the angle round the hole: u = 1/r, with
 * u'' = -u + 1.5 u² (radius of the hole = 1). Two numbers find a place on it: which way the ray left the eye, and how far
 * round it has come. Nothing is stepped through where it is drawn.
 */

/** Rays, half of them those that fall in, thickest where the two kinds meet; and places along each. */
export const RAYS = 384;
export const STEPS = 192;
/** rad: how far round they are followed: once and a half, for the image of the image of the disc. */
export const ROUND = 3 * Math.PI;
const HALF = RAYS / 2;

/** rad from straight away: rays that left the eye further round than this fall in. */
export function edgeOf(r: number) {
  const u = 1 / r;
  const s = Math.asin(Math.min(1, u / Math.sqrt(4 / 27 + u * u * u)));
  return r > 1.5 ? Math.PI - s : s;
}
/** For each place: u, how much further round the ray ends than a straight one (0 for those that fall in), u', and nothing. */
export function bend(r: number, out: Record<number, number>) {
  const edge = edgeOf(r);
  const h = ROUND / (STEPS - 1) / 2;
  for (let i = 0; i < RAYS; i++) {
    const falls = i < HALF;
    const s = Math.max(0.004, (falls ? HALF - 1 - i : i - HALF) / (HALF - 1));
    const way = falls ? edge + (Math.PI - edge) * s ** 3 : edge * (1 - s ** 3);
    const from = Math.min(Math.PI - 1e-3, Math.max(1e-3, way));
    let u = 1 / r;
    let v = -u / Math.tan(from);
    let end = falls ? from : ROUND;
    let gone = false;
    for (let k = 0; k < STEPS; k++) {
      const at = 4 * (k * RAYS + i);
      out[at] = u;
      out[at + 2] = v;
      for (let j = 0; j < 2 && !gone; j++) {
        const was = u;
        v += (h / 2) * u * (1.5 * u - 1);
        u += h * v;
        v += (h / 2) * u * (1.5 * u - 1);
        if (u <= 0) {
          // (It has left for good: held there.)
          if (!falls) end = h * (2 * k + j + was / (was - u));
          gone = true;
          u = Math.min(u, -0.02);
          v = 0;
        }
        if (u > 4) {
          gone = true;
          u = 4;
          v = 0;
        }
      }
    }
    for (let k = 0; k < STEPS; k++) {
      out[4 * (k * RAYS + i) + 1] = end - from;
    }
  }
  return edge;
}
