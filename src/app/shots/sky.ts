/**
 * What the sky will do next, along the path the ship will fly: when the sun comes up or goes down, when a moon (or the
 * planet a moon goes round) rises or sets, when a moon starts or stops hiding the sun. Worked out when the path is,
 * never each frame.
 */
import {
  BODIES,
  bodyPos,
  childrenOf,
  sunAt,
  type Body,
} from "../../sim/bodies";
import { propagate } from "../../sim/kepler";
import type { Patch } from "../../sim/predict";
import { add, dot, len, scale, sub, type Vec3 } from "../../sim/vec";

export type SkyKind = "sunrise" | "sunset" | "eclipse" | "moonrise";
export interface SkyEvent {
  kind: SkyKind;
  /** Sim time, s. */
  t: number;
  /** The moon (or planet) it is about. */
  body?: number;
  /** Coming (a rise, the shadow ending) or going. */
  rise: boolean;
}
/** How far ahead it looks, s, and in how many steps at most. */
const AHEAD = 3 * 3600;
const STEPS = 400;

/** Which body hides the sun from there (null: none). */
function shade(B: Body, r: Vec3, t: number): number | null {
  const sun = sunAt(B, r, t);
  if (B.star) return null;
  const at = add(bodyPos(B, t), r);
  const to = scale(sun.to, 1 / sun.far);
  const parent =
    B.parent === null || BODIES[B.parent].star ? [] : [BODIES[B.parent]];
  for (const b of [B, ...parent, ...childrenOf(B)]) {
    const oc = sub(bodyPos(b, t), at);
    const along = dot(oc, to);
    // (half way through the soft edge the game draws, as sunlight() has it)
    const edge = b.atmosphere ? 12_000 : 500;
    if (along > 0 && len(sub(oc, scale(to, along))) < b.radius + edge)
      return b.id;
  }
  return null;
}
/** The bodies that can rise there: its moons, and what it goes round unless that is a star. */
const risers = (B: Body) => [
  ...childrenOf(B),
  ...(B.parent !== null && !BODIES[B.parent].star ? [BODIES[B.parent]] : []),
];
/** Over the horizon seen from r (relative to B), as a number that turns positive as it comes up. */
function above(B: Body, r: Vec3, t: number, m: Body) {
  const d = sub(sub(bodyPos(m, t), bodyPos(B, t)), r);
  const up = scale(r, 1 / len(r));
  const dip = Math.sqrt(Math.max(0, 1 - (B.radius / len(r)) ** 2));
  return dot(d, up) / len(d) + dip;
}

/** What happens next along the first patch of the path, each kind once, the soonest first. */
export function skyAhead(path: readonly Patch[], now: number): SkyEvent[] {
  const p = path[0];
  if (!p) return [];
  const B = BODIES[p.body];
  const span = Math.min(
    AHEAD,
    p.t1 - now,
    Number.isFinite(p.el.period) ? p.el.period * 1.05 : AHEAD,
  );
  if (!(span > 0)) return [];
  const step = Math.max(2, span / STEPS);
  const at = (t: number) => propagate(p.r0, p.v0, t - p.t0, B.mu).r;
  const moons = risers(B);
  const state = (t: number) => {
    const r = at(t);
    return {
      shade: shade(B, r, t),
      up: moons.map((m) => above(B, r, t, m) > 0),
    };
  };
  const out: SkyEvent[] = [];
  const seen = new Set<string>();
  const note = (e: SkyEvent) => {
    const key = `${e.kind}${e.rise}`;
    if (!seen.has(key)) out.push(e);
    seen.add(key);
  };
  /** The moment between two times at which what f says changes. */
  const when = (a: number, b: number, f: (t: number) => unknown) => {
    const fa = f(a);
    for (let i = 0; i < 12; i++) {
      const m = (a + b) / 2;
      if (f(m) === fa) a = m;
      else b = m;
    }
    return b;
  };
  let was = state(now);
  for (let t = now + step; t <= now + span; t += step) {
    const is = state(t);
    if (is.shade !== was.shade) {
      const by = is.shade ?? was.shade!;
      const kind = by === B.id ? "sunrise" : "eclipse";
      note({
        kind: kind === "sunrise" && is.shade !== null ? "sunset" : kind,
        t: when(t - step, t, (x) => shade(B, at(x), x)),
        body: by === B.id ? undefined : by,
        rise: is.shade === null,
      });
    }
    moons.forEach((m, i) => {
      if (is.up[i] === was.up[i] || is.up[i] === false) return;
      // (only rising: setting is the same picture, the other way round)
      const rises = when(t - step, t, (x) => above(B, at(x), x, m) > 0);
      // A moon in the dark is drawn dark: only by day.
      if (shade(B, at(rises), rises) === null)
        note({ kind: "moonrise", t: rises, body: m.id, rise: true });
    });
    was = is;
  }
  return out.sort((a, b) => a.t - b.t);
}
