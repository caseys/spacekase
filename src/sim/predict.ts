import {
  BODIES,
  Body,
  childrenOf,
  leadsOn,
  mayChangeSoi,
  nextSoi,
  reframe,
  soiGuard,
} from "./bodies";
import { Elements, elements, propagate, timeToRadius } from "./kepler";
import { Vec3, dot, len, scale } from "./vec";
import { MAX_HEIGHT, surfaceHeight } from "../terrain/height";
import { atBody } from "./axis";

export type PatchEnd = "none" | "soi" | "impact";
export interface Patch {
  body: number;
  r0: Vec3;
  v0: Vec3;
  t0: number; // state at patch start, relative to body
  t1: number; // end time (start + period for a closed, uninterrupted orbit)
  end: PatchEnd;
  el: Elements;
}

/** s: the same between stars, where there may be nothing for years. */
const STAR_HORIZON = 1000 * 365 * 86400;
/** How many times round is looked ahead for another world, or for the nearest to the target. */
export const AHEAD = 9;
const OPEN_HORIZON = 30 * 86400; // s, how far to search along escape trajectories

/**
 * Time from t until the trajectory meets the actual terrain (or sea), or null.
 * Analytic entry into the shell that holds all terrain, then steps sized by the
 * clearance over the ground and a bisection at the crossing.
 */
export function terrainImpact(
  B: Body,
  r: Vec3,
  v: Vec3,
  t: number,
): number | null {
  const top = B.radius + MAX_HEIGHT[B.id];
  const tIn = len(r) <= top ? 0 : timeToRadius(r, v, B.mu, top);
  if (tIn === null) return null;
  const clear = (dt: number) => {
    const s = propagate(r, v, dt, B.mu);
    const d = scale(atBody(B, t + dt, s.r), 1 / len(s.r));
    return { f: len(s.r) - B.radius - surfaceHeight(B.id, d, B.radius), s };
  };
  let a = tIn;
  let ca = clear(a);
  if (ca.f <= 0) return a;
  for (let i = 0; i < 2000; i++) {
    const speed = len(ca.s.v);
    const b = a + Math.min(30, Math.max(0.25, (ca.f / speed) * 0.7));
    const cb = clear(b);
    if (cb.f <= 0) {
      let lo = a;
      let hi = b;
      for (let k = 0; k < 30 && hi - lo > 1e-3; k++) {
        const mid = (lo + hi) / 2;
        if (clear(mid).f <= 0) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    // Climbed back out of the terrain shell without touching: no impact this pass.
    if (len(cb.s.r) > top && dot(cb.s.r, cb.s.v) > 0) return null;
    a = b;
    ca = cb;
  }
  return null;
}

/** Whether it goes all the way round at least once, before it meets another world or for good. */
export const goesRound = (p: Patch) =>
  p.el.e < 1 &&
  (p.end === "none" || (p.end === "soi" && p.t1 - p.t0 >= p.el.period));

/**
 * Patched-conic trajectory prediction: follow the Kepler orbit in the current SOI,
 * find impact or SOI transitions by sampling + bisection, and continue in the
 * next body's frame. Same rules as the flight sim's rails mode. laps: how many times round the first orbit to look for another
 * body; only once through air or among mountains, which change the orbit or end it.
 */
export function predict(
  bodyId: number,
  r: Vec3,
  v: Vec3,
  t: number,
  maxPatches = 4,
  laps = 1,
): Patch[] {
  const out: Patch[] = [];
  let body = bodyId;
  for (let p = 0; p < maxPatches; p++) {
    const B = BODIES[body];
    const el = elements(r, v, B.mu);
    const closed = el.e < 1;
    const checkImpact = el.periapsis < B.radius + MAX_HEIGHT[body];
    const checkSoi = mayChangeSoi(B, el.periapsis, el.apoapsis);
    const span = closed ? el.period : OPEN_HORIZON;
    if (!checkImpact && !checkSoi) {
      out.push({ body, r0: r, v0: v, t0: t, t1: t + span, end: "none", el });
      break;
    }
    const step = closed
      ? Math.min(Math.max(el.period / 720, 5), 2000)
      : childrenOf(B).length
        ? 1000
        : 120;
    const at = (time: number) => propagate(r, v, time - t, B.mu);
    const hitSoi = (time: number) => nextSoi(B, time, at(time).r) !== null;
    // Impact time is analytic; SOI changes are found by sampling up to it.
    const dImp = checkImpact ? terrainImpact(B, r, v, t) : null;
    const on = leadsOn(B);
    const clear = el.periapsis > B.radius + B.railsFloor;
    const search =
      on && el.a < 0
        ? STAR_HORIZON
        : closed && clear && !checkImpact && !p
          ? span * laps
          : span;
    const searchEnd = t + (dImp !== null ? Math.min(search, dImp) : search);

    let prev = t;
    let end: PatchEnd = "none";
    let tEnd = t + span;
    if (dImp !== null && t + dImp <= t + span) {
      end = "impact";
      tEnd = t + dImp;
    }
    if (checkSoi) {
      // Sample for an SOI change, skipping ahead while the orbit is clear of every boundary band and sampling
      // finely (a fraction of the crossing time) inside one, so small fast SOIs are never stepped over.
      const vmax = Math.sqrt(
        B.mu *
          Math.max(0, 2 / Math.max(el.periapsis, on ? B.radius : 1) - 1 / el.a),
      );
      for (;;) {
        if (!(prev < searchEnd)) break; // (also when either is no number)
        const sc = at(prev);
        const g = soiGuard(
          B,
          sc.r,
          Math.hypot(sc.v[0], sc.v[1], sc.v[2]),
          vmax,
        );
        const dt = g.inBand
          ? Math.max(0.5, Math.min(step, g.step))
          : Math.max(1, Math.min(g.safe * 0.9, searchEnd - prev));
        const tt = Math.min(prev + dt, searchEnd);
        if (hitSoi(tt)) {
          let lo = prev;
          let hi = tt;
          for (let i = 0; i < 40 && hi - lo > 0.01; i++) {
            const mid = (lo + hi) / 2;
            if (hitSoi(mid)) hi = mid;
            else lo = mid;
          }
          end = "soi";
          tEnd = hi;
          break;
        }
        prev = tt;
      }
    }
    out.push({ body, r0: r, v0: v, t0: t, t1: tEnd, end, el });
    if (end !== "soi") break;

    // Continue in the new frame.
    const s = at(tEnd);
    const to = nextSoi(B, tEnd, s.r);
    if (!to) break;
    ({ r, v } = reframe(B, to, tEnd, s.r, s.v));
    body = to.id;
    t = tEnd;
  }
  return out;
}

/** State on a predicted trajectory at time t (null if t is outside it). */
export function stateAt(
  patches: Patch[],
  t: number,
): { patch: Patch; r: Vec3; v: Vec3 } | null {
  for (const p of patches) {
    if (t >= p.t0 && (t <= p.t1 || (p.end === "none" && p.el.e < 1))) {
      const s = propagate(p.r0, p.v0, t - p.t0, BODIES[p.body].mu);
      return { patch: p, ...s };
    }
  }
  return null;
}
