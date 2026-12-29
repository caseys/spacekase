import { across, isRadial, radialPeAp, radialToRadius } from "./radial";
import { Vec3, add, scale, dot, cross, len, norm, sub } from "./vec";

// Stumpff functions for universal-variable Kepler propagation.
export function stumpffC(z: number): number {
  if (z > 1e-8) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-8) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 0.5 - z / 24;
}
export function stumpffS(z: number): number {
  if (z > 1e-8) {
    const s = Math.sqrt(z);
    return (s - Math.sin(s)) / (s * s * s);
  }
  if (z < -1e-8) {
    const s = Math.sqrt(-z);
    return (Math.sinh(s) - s) / (s * s * s);
  }
  return 1 / 6 - z / 120;
}

/**
 * Exact two-body propagation of (r0, v0) by dt seconds around a body with
 * gravitational parameter mu. Works for elliptic, parabolic and hyperbolic
 * orbits; elliptic dt is wrapped to one period so huge time warp stays stable.
 */
export function propagate(
  r0v: Vec3,
  v0v: Vec3,
  dt: number,
  mu: number,
): { r: Vec3; v: Vec3 } {
  const r0 = len(r0v);
  const v0 = len(v0v);
  const vr0 = dot(r0v, v0v) / r0;
  const alpha = 2 / r0 - (v0 * v0) / mu; // 1/a
  const sqmu = Math.sqrt(mu);

  if (alpha > 1e-12) {
    const period = (2 * Math.PI) / Math.sqrt(mu * alpha * alpha * alpha);
    dt %= period;
  }
  if (dt === 0) return { r: [...r0v], v: [...v0v] };

  // Solve the universal Kepler equation F(x) = 0. F is strictly increasing in x
  // (dF/dx = r > 0), so a bracketed Newton iteration always converges, including
  // near-parabolic flybys where plain Newton can diverge.
  const k = (r0 * vr0) / sqmu;
  const F = (x: number) => {
    const z = alpha * x * x;
    return (
      k * x * x * stumpffC(z) +
      (1 - alpha * r0) * x * x * x * stumpffS(z) +
      r0 * x -
      sqmu * dt
    );
  };
  const dF = (x: number) => {
    const z = alpha * x * x;
    return (
      k * x * (1 - z * stumpffS(z)) +
      (1 - alpha * r0) * x * x * stumpffC(z) +
      r0
    );
  };
  let x =
    alpha > 1e-12
      ? sqmu * alpha * dt
      : Math.sign(dt) * Math.cbrt(6 * sqmu * Math.abs(dt));
  let lo: number;
  let hi: number;
  // Very fast past a star, the guess is far too high, and from there Newton comes down one step of the exponent at a time.
  if (alpha < 0) {
    const most = 60 / Math.sqrt(-alpha);
    x = Math.min(most, Math.max(-most, x));
  }
  if (dt > 0) {
    lo = 0;
    hi = Math.max(x, 1e-6);
    while (F(hi) < 0) {
      lo = hi;
      hi *= 2;
    }
  } else {
    hi = 0;
    lo = Math.min(x, -1e-6);
    while (F(lo) > 0) {
      hi = lo;
      lo *= 2;
    }
  }
  x = Math.min(Math.max(x, lo), hi);
  for (let i = 0; i < 200; i++) {
    const f = F(x);
    if (f < 0) lo = x;
    else hi = x;
    let xn = x - f / dF(x);
    if (!(xn > lo && xn < hi)) xn = (lo + hi) / 2;
    if (Math.abs(xn - x) < 1e-12 * Math.max(1, Math.abs(xn))) {
      x = xn;
      break;
    }
    x = xn;
  }

  const z = alpha * x * x;
  const C = stumpffC(z);
  const S = stumpffS(z);
  const f = 1 - ((x * x) / r0) * C;
  const g = dt - ((x * x * x) / sqmu) * S;
  const r = add(scale(r0v, f), scale(v0v, g));
  const rm = len(r);
  const fdot = (sqmu / (rm * r0)) * (alpha * x * x * x * S - x);
  const gdot = 1 - ((x * x) / rm) * C;
  return { r, v: add(scale(r0v, fdot), scale(v0v, gdot)) };
}

export interface Elements {
  e: number; // eccentricity
  a: number; // semi-major axis (negative for hyperbolic)
  p: number; // semi-latus rectum
  periapsis: number; // radius
  apoapsis: number; // radius (Infinity if not bound)
  period: number; // seconds (Infinity if not bound)
  P: Vec3; // unit vector to periapsis
  Q: Vec3; // unit vector 90° ahead in the orbit plane
}

export function elements(r: Vec3, v: Vec3, mu: number): Elements {
  const h = cross(r, v);
  const hm = len(h);
  const rm = len(r);
  const ev = sub(scale(cross(v, h), 1 / mu), scale(r, 1 / rm));
  const e = len(ev);
  const energy = dot(v, v) / 2 - mu / rm;
  const a = -mu / (2 * energy);
  const p = (hm * hm) / mu;
  const flat = isRadial(r, v, mu);
  const P = flat ? scale(norm(r), -1) : e <= 1e-9 ? norm(r) : norm(ev); // (a line: it is the far end that is where the ship is)
  const Q = flat ? across(r) : cross(norm(h), P);
  const bound = flat ? energy < 0 : e < 1;
  return {
    e,
    a,
    p,
    P,
    Q,
    periapsis: p / (1 + e),
    apoapsis: bound ? (flat ? a * 2 : p / (1 - e)) : Infinity,
    period: bound ? 2 * Math.PI * Math.sqrt((a * a * a) / mu) : Infinity,
  };
}

/** Straight up from the plane of an orbit, unit length. Going straight up or down there is none: then of one that has that line in it. */
export const upOf = ({ P, Q }: Pick<Elements, "P" | "Q">): Vec3 => cross(P, Q);

/**
 * The other way from elements(): where a ship on this ellipse is (relative to its body, +Y up, prograde counterclockwise seen from
 * above) and how fast, from the classic elements (angles in radians; M the mean anomaly). null: it is not a closed orbit.
 */
export function stateAt(
  a: number,
  e: number,
  inc: number,
  lpe: number,
  lan: number,
  M: number,
  mu: number,
): { r: Vec3; v: Vec3 } | null {
  if (!(a > 0) || !(e >= 0 && e < 1)) return null;
  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < 40; i++)
    E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const b = Math.sqrt(1 - e * e);
  const k = Math.sqrt(mu * a) / (a * (1 - e * Math.cos(E)));
  const xp = a * (Math.cos(E) - e);
  const yp = a * b * Math.sin(E);
  const vx = -k * Math.sin(E);
  const vy = k * b * Math.cos(E);
  // Perifocal to the plane, as everywhere (z up), then to ours with up as +Y.
  const [cw, sw] = [Math.cos(lpe), Math.sin(lpe)];
  const [co, so] = [Math.cos(lan), Math.sin(lan)];
  const [ci, si] = [Math.cos(inc), Math.sin(inc)];
  const turn = (x: number, y: number): Vec3 => {
    const u = cw * x - sw * y;
    const w = sw * x + cw * y;
    return [co * u - so * ci * w, si * w, -(so * u + co * ci * w)];
  };
  return { r: turn(xp, yp), v: turn(vx, vy) };
}

/** Time from now until periapsis and apoapsis (apoapsis NaN for open orbits). */
export function timeToPeAp(
  r: Vec3,
  v: Vec3,
  mu: number,
): { toPe: number; toAp: number } {
  if (isRadial(r, v, mu)) return radialPeAp(r, v, mu);
  const el = elements(r, v, mu);
  const nu = Math.atan2(dot(r, el.Q), dot(r, el.P));
  const e = el.e;
  if (e < 1) {
    const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2));
    const M = E - e * Math.sin(E);
    const n = Math.sqrt(mu / el.a ** 3);
    const wrap = (x: number) =>
      ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return { toPe: wrap(-M) / n, toAp: wrap(Math.PI - M) / n };
  }
  const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
  const M = e * Math.sinh(F) - F;
  const n = Math.sqrt(mu / (-el.a) ** 3);
  return { toPe: -M / n, toAp: NaN };
}

/** Mean anomaly for true anomaly nu (elliptic or hyperbolic). */
function meanAnomaly(e: number, nu: number): number {
  if (e < 1) {
    const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2));
    return E - e * Math.sin(E);
  }
  const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
  return e * Math.sinh(F) - F;
}

/**
 * Time until the orbit next descends through radius R (e.g. hits the surface),
 * computed analytically so fast flybys can't be stepped over. null if it never does.
 */
export function timeToRadius(
  r: Vec3,
  v: Vec3,
  mu: number,
  R: number,
): number | null {
  const el = elements(r, v, mu);
  if (el.periapsis >= R) return null;
  if (len(r) <= R) return 0;
  if (isRadial(r, v, mu)) return radialToRadius(r, v, mu, R);
  const nuR = -Math.acos(Math.max(-1, Math.min(1, (el.p / R - 1) / el.e))); // inbound crossing
  const nuNow = Math.atan2(dot(r, el.Q), dot(r, el.P));
  const dM = meanAnomaly(el.e, nuR) - meanAnomaly(el.e, nuNow);
  if (el.e < 1) {
    const n = Math.sqrt(mu / el.a ** 3);
    return (((dM % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / n;
  }
  const n = Math.sqrt(mu / (-el.a) ** 3);
  return dM >= 0 ? dM / n : null;
}

/** Time from now until true anomaly nu (next pass on a closed orbit; negative if already past on an open one). */
export function timeToAnomaly(
  r: Vec3,
  v: Vec3,
  mu: number,
  nu: number,
): number {
  const el = elements(r, v, mu);
  const dM =
    meanAnomaly(el.e, nu) -
    meanAnomaly(el.e, Math.atan2(dot(r, el.Q), dot(r, el.P)));
  const n = Math.sqrt(mu / Math.abs(el.a) ** 3);
  return (
    (el.e < 1 ? ((dM % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) : dM) / n
  );
}
