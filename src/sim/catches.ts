/** Where a burn's handle catches as it is pulled: the orbit gets round, as high as the target's, or into its plane. */
import { elements } from "./kepler";
import { frameAt } from "./queue";
import { add, cross, dot, len, scale, type Vec3 } from "./vec";

type Axis = "pg" | "nm" | "rd";
export interface Pull {
  /** Where the burn is, from the body it is round, and its Δv so far. */
  r: Vec3;
  v: Vec3;
  mu: number;
  dv: Record<Axis, number>;
  axis: Axis;
  /** m/s on that axis, after this step. */
  to: number;
  /** The target, if it goes round the same body: any place on its way, and its name. */
  target: { r: Vec3; v: Vec3; name: string } | null;
}
export interface Catch {
  at: number;
  say: string;
}

/** How far the lowest of a V or a dip lies between a and b. */
function lowest(f: (x: number) => number, a: number, b: number) {
  for (let i = 0; i < 60; i++) {
    const m = (b - a) / 3;
    if (f(a + m) < f(b - m)) b -= m;
    else a += m;
  }
  return (a + b) / 2;
}
/** Where f is 0 between a and b, on either side of which its sign differs. */
function zero(f: (x: number) => number, a: number, b: number) {
  const up = f(a) < 0;
  for (let i = 0; i < 50; i++) {
    const m = (a + b) / 2;
    if (f(m) < 0 === up) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

/** The first catch that this step of a pull comes past, if any. */
export function catchOf(p: Pull): Catch | null {
  const from = p.dv[p.axis];
  const step = Math.sign(p.to - from) * 1e-3;
  if (!step) return null;
  const f = frameAt(p.r, p.v);
  const speed = (x: number) => {
    const d = { ...p.dv, [p.axis]: x };
    return [scale(f.P, d.pg), scale(f.N, d.nm), scale(f.R, d.rd)].reduce(
      add,
      p.v,
    );
  };
  const found: Catch[] = [];
  /** Past the lowest of g: it still falls at the start of the step, and rises at its end. */
  const dip = (g: (x: number) => number, say: (least: number) => string) => {
    const rises = (x: number) => g(x + step) > g(x - step);
    if (rises(from) || !rises(p.to)) return;
    const at = lowest(g, from, p.to);
    const words = say(g(at));
    if (words) found.push({ at, say: words });
  };
  const { target } = p;
  if (p.axis === "nm") {
    if (target) {
      const n = cross(target.r, target.v);
      dip(
        (x) => {
          const h = cross(p.r, speed(x));
          return Math.atan2(len(cross(h, n)), dot(h, n));
        },
        (least) => {
          const deg = (least * 180) / Math.PI;
          return deg < 0.05
            ? `In ${target.name}'s plane`
            : `${deg.toFixed(1)}° off ${target.name}'s plane`;
        },
      );
    }
  } else {
    const orbit = (x: number) => elements(p.r, speed(x), p.mu);
    dip(
      (x) => orbit(x).e,
      (e) => (e < 0.003 ? "Circular" : e < 0.03 ? "Nearly circular" : ""),
    );
    if (target) {
      const T = elements(target.r, target.v, p.mu);
      for (const [name, side] of [
        ["Ap", -1],
        ["Pe", 1],
      ] as const) {
        /** m above the target's way, there where this end of the orbit points. */
        const over = (x: number) => {
          const el = orbit(x);
          const way = scale(el.P, side);
          const nu = Math.atan2(dot(way, T.Q), dot(way, T.P));
          return (
            (side < 0 ? el.apoapsis : el.periapsis) -
            T.p / (1 + T.e * Math.cos(nu))
          );
        };
        if (over(from) < 0 === over(p.to) < 0) continue;
        const at = zero(over, from, p.to);
        // (not where the ends change places, and it jumps past 0)
        if (Math.abs(over(at)) < T.p * 1e-3)
          found.push({ at, say: `${name} at ${target.name}'s height` });
      }
    }
  }
  found.sort((a, b) => Math.abs(a.at - from) - Math.abs(b.at - from));
  return found[0] ?? null;
}
