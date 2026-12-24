import { cross, dot, len, norm, type Vec3 } from "./vec";

/**
 * Straight-line fall: no sideways speed at all (launched straight up from a pole, or dropped). Its angular momentum is
 * zero, so the orbit has no plane, no semi-latus rectum and no periapsis direction, and the usual formulas give NaN.
 * Here the orbit is a line through the centre, which has closed forms of its own.
 */
export const isRadial = (r: Vec3, v: Vec3, mu: number) => {
  const h = cross(r, v);
  return dot(h, h) < 1e-8 * mu * len(r); // (the usual formulas lose e < 1 or e > 1 to rounding well before that: NaN)
};

/** Any unit vector across r, so that a plane can be named for a line. */
export const across = (r: Vec3): Vec3 => {
  const u = norm(r);
  return norm(cross(u, Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
};

const TAU = 2 * Math.PI;
const wrap = (x: number) => ((x % TAU) + TAU) % TAU;

/**
 * Where it is on its line, as a mean anomaly M (rising in time, 0 at the centre). Bound: M runs 0..2π, with the far end
 * at π. Unbound: M = sinh x - x, negative while falling in. n: its rate, rad/s. Both are of the unfolded orbit
 * r = A(1 - cos x) (bound) or A(cosh x - 1) (unbound).
 */
function line(r: Vec3, v: Vec3, mu: number) {
  const rm = len(r);
  const E = dot(v, v) / 2 - mu / rm;
  const out = dot(r, v) >= 0;
  if (E < -1e-10 * (mu / rm)) {
    const A = -mu / (2 * E);
    const x = Math.acos(Math.max(-1, Math.min(1, 1 - rm / A)));
    const n = Math.sqrt(mu / (A * A * A));
    const at = (q: number) => {
      const y = Math.acos(Math.max(-1, Math.min(1, 1 - q / A)));
      return y - Math.sin(y);
    };
    return {
      bound: true as const,
      n,
      M: out ? x - Math.sin(x) : TAU - (x - Math.sin(x)),
      // the way in: M at radius q, on the fall
      inAt: (q: number) => TAU - at(q),
      far: Math.PI,
    };
  }
  const A = E > 1e-10 * (mu / rm) ? mu / (2 * E) : Infinity; // (parabolic, or too nearly to tell)
  const n = Math.sqrt(mu / (A * A * A));
  const at = (q: number) => {
    if (!isFinite(A)) return (Math.SQRT2 / 3) * q ** 1.5; // t * sqrt(mu), parabolic
    const y = Math.acosh(1 + q / A);
    return Math.sinh(y) - y;
  };
  const sign = out ? 1 : -1;
  return {
    bound: false as const,
    n: isFinite(A) ? n : Math.sqrt(mu),
    M: sign * at(rm),
    inAt: (q: number) => -at(q),
    far: NaN,
  };
}

/** Seconds until it falls to radius R (null: it is climbing away for good). R is below where it is. */
export function radialToRadius(
  r: Vec3,
  v: Vec3,
  mu: number,
  R: number,
): number | null {
  const l = line(r, v, mu);
  const dM = l.inAt(R) - l.M;
  if (l.bound) return wrap(dM) / l.n;
  return dM >= 0 ? dM / l.n : null;
}

/** Seconds until the centre (periapsis) and the far end of the line (apoapsis: NaN if it never turns back). */
export function radialPeAp(r: Vec3, v: Vec3, mu: number) {
  const l = line(r, v, mu);
  if (l.bound) return { toPe: wrap(-l.M) / l.n, toAp: wrap(l.far - l.M) / l.n };
  return { toPe: -l.M / l.n, toAp: NaN };
}
