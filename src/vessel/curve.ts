/**
 * A curve in a part file: [x, y] points from the lowest x up, joined by straight lines; or [x, y, in, out] with the slopes on
 * either side of the point, joined smoothly. Before the first point and after the last it stays level. Curves the importer
 * brings in can be used as they are (their points without slopes were rounded off where they came from; here the line is
 * straight).
 */
export type Curve = ([number, number] | [number, number, number, number])[];
export const MOST_POINTS = 32;

/** Its y at x, which may be below 0. */
export function at(c: Curve, x: number): number {
  const n = c.length;
  if (!(x > c[0][0])) return c[0][1];
  if (x >= c[n - 1][0]) return c[n - 1][1];
  let i = 1;
  while (c[i][0] < x) i++;
  const a = c[i - 1];
  const b = c[i];
  const w = b[0] - a[0];
  const t = (x - a[0]) / w;
  const line = (b[1] - a[1]) / w;
  const m0 = (a[3] ?? line) * w;
  const m1 = (b[2] ?? line) * w;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * a[1] +
    (t3 - 2 * t2 + t) * m0 +
    (3 * t2 - 2 * t3) * b[1] +
    (t3 - t2) * m1
  );
}
/** Never below 0: thrust, pull and their like can't be. */
export const along = (c: Curve, x: number) => Math.max(0, at(c, x));
/** Its highest y, also between its points: the slopes can take it above them. */
export function highest(c: Curve): number {
  let m = along(c, c[0][0]);
  for (let i = 1; i < c.length; i++) {
    for (let k = 1; k <= 16; k++)
      m = Math.max(
        m,
        along(c, c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / 16),
      );
  }
  return m;
}
/** What is wrong with it (undefined: nothing). most: the largest y. */
export function badCurve(v: unknown, most: number): string | undefined {
  const num = (x: unknown): x is number =>
    typeof x === "number" && Number.isFinite(x);
  if (
    !Array.isArray(v) ||
    v.length < 2 ||
    v.length > MOST_POINTS ||
    !v.every(
      (k) =>
        Array.isArray(k) && (k.length === 2 || k.length === 4) && k.every(num),
    )
  ) {
    return `must be 2 to ${MOST_POINTS} points, each [x, y] or [x, y, slope before, slope after]`;
  }
  if (v.some((k, i) => i && k[0] <= v[i - 1][0]))
    return "must have its points from the lowest x up";
  if (
    v.some(
      (k) =>
        k[1] < 0 || k[1] > most || k.some((x: number) => Math.abs(x) > 1e9),
    ) ||
    highest(v as Curve) > most * 1.001
  ) {
    return `must stay between 0 and ${most}`;
  }
  if (!v.some((k) => k[1] > 0)) return "must be above 0 somewhere";
}

/** kg/m³ at the home planet's sea level: what engines' figures and curves count as 1. */
export const HOME_AIR = 1.225;
/**
 * What a rocket with no curve gives (Isp, thrust or Δv) in air `air` times as dense as that: a line from vacuum through its
 * sea-level figure, on into thicker air, but never below half of the lower of the two: nothing pushes backwards.
 */
export const inAir = (vac: number, sl: number, air: number) =>
  Math.max(
    Math.min(vac, sl) / 2,
    Math.min(Math.max(vac, sl), vac + (sl - vac) * air),
  );
