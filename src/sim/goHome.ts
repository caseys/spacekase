import { BODIES, orbitAt, thinTo, type Body } from "./bodies";
import { elements, propagate } from "./kepler";
import { toNode, type Plan } from "./plan";
import { predict } from "./predict";
import { escape, lowOrbit } from "./transfer";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";

// From an orbit round a moon back to its planet, in one burn: down into the air where there is enough to stop in,
// or past it in a low orbit's height.

const LEAD = 60; // s, soonest a burn may be
/** Home from a moon: air this thick (kg/m³) is met on the first pass, 30 km up at Tellus. */
const ENTRY_AIR = 0.00825;
/** Coming home from a moon, a low point under this, m, is coming in steep; over this share of the air's depth, high. */
export const STEEP = 5_000;
export const HIGH = 0.7;
/** Home from a low orbit: the burn brings the low point to where the air is this thick (kg/m³), 25 km up at home. */
export const DIP_AIR = 0.02;
/** m/s: a world left this fast or faster is met too fast to live through, on the way back. A limit of ships, not of the world. */
const TOO_FAST = 6_000;

/** The low point to come home to (from the centre), and whether it is in the air. Thin air doesn't stop a ship, and a giant's is met too fast to live through. */
export function homeHeight(P: Body): { rp: number; air: boolean } {
  const a = P.atmosphere;
  const fast = Math.sqrt((2 * P.mu) / P.radius) > TOO_FAST;
  return a && a.seaLevelDensity > 0.1 && !fast
    ? {
        rp: P.radius + thinTo(P, ENTRY_AIR),
        air: true,
      }
    : { rp: lowOrbit(P), air: false };
}

/** r, v: a closed orbit round the moon `from` at time t. pe: how low to come by the planet, from its centre (left out: into its air, or a low orbit's height). */
export function planReturn(
  from: number,
  r: Vec3,
  v: Vec3,
  t: number,
  pe?: number,
): Plan {
  const M = BODIES[from];
  const P = M.parent === null ? null : BODIES[M.parent];
  if (!P || P.star) return { error: `${M.name} is not a moon` };
  const el = elements(r, v, M.mu);
  if (!(el.e < 1)) return { error: `Get into orbit around ${M.name} first` };
  const { rp, air } = pe ? { rp: pe, air: false } : homeHeight(P);
  const low = M.radius + Math.max(M.atmosphere?.top ?? 0, M.terrain.maxHeight);
  const moon = (at: number) =>
    orbitAt(M, M.orbit!.phase0 + (2 * Math.PI * at) / M.orbit!.period);
  /** Sideways speed, at R from the planet and climbing at vr, that gives the low point wanted. */
  const side = (R: number, vr: number) =>
    Math.sqrt(
      (vr * vr + 2 * P.mu * (1 / rp - 1 / R)) / ((R * R) / (rp * rp) - 1),
    );
  /** Speed to be left with, free of the moon: climbing at vr, and round the planet in a plane turned by `turn` from the moon's. */
  const away = (at: number, vr: number, turn: number) => {
    const m = moon(at);
    const up = norm(m.r);
    const n = norm(cross(m.r, m.v));
    const fw = cross(n, up);
    const R = len(m.r);
    return sub(
      add(
        scale(up, vr),
        scale(
          add(scale(fw, Math.cos(turn)), scale(n, Math.sin(turn))),
          side(R, vr),
        ),
      ),
      m.v,
    );
  };
  const ship = (at: number) => propagate(r, v, at - t, M.mu);
  const vm = len(moon(t).v);
  interface Try {
    at: number;
    vr: number;
    turn: number;
    dv: number;
  }
  const weigh = (at: number, vr: number, turn: number): Try | null => {
    if (at < t + LEAD) return null;
    const s = ship(at);
    const w = escape(s.r, away(at, vr, turn), M.mu, low);
    return w ? { at, vr, turn, dv: len(sub(w, s.v)) } : null;
  };
  let found: {
    at: number;
    r: Vec3;
    v: Vec3;
    v1: Vec3;
    dv: number;
    miss: number;
  } | null = null;
  // Another moon can be in the way: then a few orbits later.
  for (const later of [0, 1, 2, 4, 8, 16]) {
    let best: Try | null = null;
    const t0 = t + LEAD + later * el.period;
    const look = (c: Try | null) => {
      if (c && (!best || c.dv < best.dv)) best = c;
    };
    for (let i = 0; i < 120; i++) {
      for (let j = -3; j <= 3; j++) {
        for (let k = 0; k < 6; k++)
          look(
            weigh(t0 + (el.period * i) / 120, j * 0.15 * vm, (k * Math.PI) / 3),
          );
      }
    }
    let a = el.period / 120;
    let b = 0.08 * vm;
    let c = 0.5;
    for (let n = 0; n < 40 && best; n++, a *= 0.8, b *= 0.8, c *= 0.8) {
      const o: Try = best;
      for (const x of [-1, 0, 1]) {
        for (const y of [-1, 0, 1])
          for (const z of [-1, 0, 1])
            look(weigh(o.at + x * a, o.vr + y * b, o.turn + z * c));
      }
    }
    if (!best) continue;
    // Fly it as the map does, and put right what the low point misses by.
    const { at, vr, turn } = best as Try;
    const s = ship(at);
    let w = away(at, vr, turn);
    for (let k = 0; k < 30; k++) {
      const v1 = escape(s.r, w, M.mu, low);
      if (!v1) break;
      const q = predict(from, s.r, v1, at, 2)[1];
      if (q?.body !== P.id) break;
      const up = norm(q.r0);
      const climb = dot(q.v0, up);
      const flat = sub(q.v0, scale(up, climb));
      const miss = Math.abs(q.el.periapsis - rp);
      if (!found || miss < found.miss)
        found = { at, r: s.r, v: s.v, v1, dv: len(sub(v1, s.v)), miss };
      if (miss < 200) break;
      w = add(w, scale(norm(flat), side(len(q.r0), climb) - len(flat)));
    }
    // The way down must be clear, all of it.
    if (found && found.miss < 2_000) {
      const ps = predict(from, found.r, found.v1, found.at, 3);
      if (ps[1].end !== "soi") break;
    }
    found = null;
  }
  if (!found)
    return { error: `No clean way back to ${P.name} from this orbit` };
  return {
    node: toNode(found.at, found.r, found.v, sub(found.v1, found.v)),
    note: air
      ? `Home to ${P.name}: down through the air, ${Math.round((rp - P.radius) / 1000)} km up at the lowest`
      : `Back to ${P.name}, then a burn to stay in a low orbit`,
  };
}
