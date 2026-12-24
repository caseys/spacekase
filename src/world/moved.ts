import { BODIES, SHRUNK } from "../sim/bodies";
import { elements } from "../sim/kepler";
import { lowOrbit } from "../sim/transfer";
import { type Vec3, cross, len, norm, scale } from "../sim/vec";
import type { FlightSave } from "../sim/protocol";
import { ORBITS, marksOf, type Contents, type Vessel } from "./store";

/** A saved flight from before the planets and moons came closer, put where it can go on (null: it can as it is). */
function moved(s: FlightSave): FlightSave | null {
  const B = BODIES[s.body];
  if (!B || s.mode === "landed") return null; // on the ground: the ground has not changed
  const R = len(s.r);
  // Round the star: everything there is smaller by the same amount, and as fast as it was.
  if (B.star) return { ...s, r: scale(s.r, SHRUNK) };
  const el = elements(s.r, s.v, B.mu);
  if (el.e < 1 && el.apoapsis < 0.8 * B.soi) return null;
  // It would leave sooner than it was meant to, for somewhere that has moved: a round orbit instead, the same way round.
  const r = Math.min(Math.max(R, lowOrbit(B)), 0.4 * B.soi);
  const up = norm(s.r);
  const h = cross(s.r, s.v);
  const n: Vec3 = len(h) > 1 ? norm(h) : [0, 1, 0];
  const to = {
    ...s,
    mode: "rails" as const,
    r: scale(up, r),
    v: scale(norm(cross(n, up)), Math.sqrt(B.mu / r)),
  };
  if (s.crew?.out.length) {
    to.crew = {
      aboard: [
        ...s.crew.aboard,
        ...s.crew.out.map(({ id, name, role, from }) => ({
          id,
          name,
          role,
          ...from,
        })),
      ],
      out: [],
    };
  } // back inside
  return to;
}

/** Bring a world up to the orbits of this version. The ships that were moved. */
export function settleOrbits(c: Contents): string[] {
  const w = c.world;
  if ((w.orbits ?? 1) >= ORBITS) return c.moved ?? [];
  const ids: string[] = [...(c.moved ?? [])];
  const fix = (v: Vessel) => {
    delete v.plan; // it led to where things were
    const s = moved(v.state);
    if (s) v.state = s;
    return !!s;
  };
  for (const v of c.vessels) if (fix(v)) ids.push(v.id);
  if (w.revert) {
    w.revert.launch.vessels.forEach(fix);
    for (const m of marksOf(w.revert)) {
      m.vessels.forEach(fix);
      m.save = moved(m.save) ?? m.save;
    }
  }
  w.orbits = ORBITS;
  return ids;
}
