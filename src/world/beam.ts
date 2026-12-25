import { BODIES, bodyPos } from "../sim/bodies";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";

/**
 * Power by beam. Whatever sends serves everything that can take a beam and that it sees: nothing is aimed. The beam's
 * spot grows with the distance and shrinks with the sender's dish, and a taker gets the share of the spot it covers. A
 * planet in the way stops it; air takes some. Nothing here runs: who gets how much is dealt out when something changes
 * (app/beams.ts), and from then on each ship and base goes on by itself with what it was dealt, as with the power of a
 * base (world/grid.ts). Every number here is the game's own.
 */

/** The spot is this times the distance, over how wide the sender's dish is. */
const SPREAD = 3e-5;
/** What a taker makes of what falls on it. */
const BEST = 0.9;
/** What is left after one way through a sky of air, and the m along the ground after which air leaves 1/e. */
const SKY = 0.85;
const HAZE = 30e3;
/** m over the ground: whatever stands there sends and takes from a mast this high, so the horizon isn't at its feet. */
const MAST = 30;
/** A link worse than this is none. */
const LEAST = 0.02;
export interface End {
  id: string;
  /** Where it is at world time t: the body, and from its middle. */
  at(t: number): { body: number; r: Vec3 };
  /** It stands on the ground. */
  ground: boolean;
  /** s until it comes round again (0: it stands; Infinity: it never does). */
  round: number;
  /** m across: of all that takes a beam in, and of the dish it sends with. */
  takes: number;
  dish: number;
  /** W it can send now, and W it lacks. */
  send: number;
  want: number;
  /** It sends on what it takes, up to so many W. */
  relay?: number;
  /** What it shares power with by cable: no beam goes between those. */
  pool?: string;
  /** Where it stands or the orbit it is on, as far as a link depends on it: with this the same, the link is. */
  mark?: string;
}

/** Whether the straight line from a to b (from the star) clears the body at c with radius R. */
function clears(a: Vec3, b: Vec3, c: Vec3, R: number) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const k = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(c, a), ab) / l2)) : 0;
  return len(sub(add(a, scale(ab, k)), c)) >= R;
}

/** How much of what a sends reaches b at world time t, 0 to 1. */
export function reach(a: End, b: End, t: number): number {
  const pa = a.at(t);
  const pb = b.at(t);
  // (ground below the body's own radius is still above its horizon: the mast stands on the sphere at least)
  const lift = (e: End, p: { body: number; r: Vec3 }) =>
    add(
      bodyPos(BODIES[p.body], t),
      e.ground
        ? scale(norm(p.r), Math.max(len(p.r), BODIES[p.body].radius) + MAST)
        : p.r,
    );
  const xa = lift(a, pa);
  const xb = lift(b, pb);
  for (const id of new Set([pa.body, pb.body])) {
    const B = BODIES[id];
    if (!clears(xa, xb, bodyPos(B, t), B.radius)) return 0;
  }
  const d = len(sub(xb, xa));
  const spot = (SPREAD * d) / Math.max(0.1, a.dish);
  const part = Math.min(1, (b.takes / Math.max(spot, 1e-9)) ** 2);
  const air = (e: End, p: { body: number }) =>
    e.ground && !!BODIES[p.body].atmosphere;
  const through =
    air(a, pa) && air(b, pb) && pa.body === pb.body
      ? Math.exp(-d / HAZE)
      : air(a, pa) || air(b, pb)
        ? SKY
        : 1;
  const e = BEST * part * through;
  return e >= LEAST ? e : 0;
}

/** The same over the rounds they make: what a link is worth to those that go on by themselves. */
export function reachOver(a: End, b: End, t: number): number {
  const round = Math.max(a.round, b.round);
  if (!(round > 0) || !Number.isFinite(round)) return reach(a, b, t);
  // With one of them on the ground, the ground turns under the orbit: rounds from all through its day.
  const on = a.ground ? a : b.ground ? b : null;
  const day = on ? BODIES[on.at(t).body].rotationPeriod : 0;
  const rounds = day > 0 && Number.isFinite(day) ? 8 : 4;
  const gap = rounds === 8 ? Math.max(day / 8, round) : round;
  const n = 48;
  let sum = 0;
  for (let k = 0; k < rounds; k++)
    for (let i = 0; i < n; i++)
      sum += reach(a, b, t + k * gap + ((i + 0.5) / n) * round);
  const e = sum / (rounds * n);
  return e >= LEAST ? e : 0;
}

/**
 * Who gets how much: by id, W more than its own (less than 0: it sends that much more than it takes). The best links are
 * served first, nobody gets more than it lacks, and no sender gives more than it can. A relay passes on what a sender
 * can't bring somebody itself, once, and keeps none of it.
 */
export function dealBeams(
  ends: readonly End[],
  e: (a: End, b: End) => number,
): Map<string, number> {
  const out = new Map<string, number>();
  const lacks = new Map(ends.map((x) => [x.id, x.takes > 0 ? x.want : 0]));
  const left = new Map(ends.map((x) => [x.id, x.send]));
  const room = new Map(ends.map((x) => [x.id, x.relay ?? 0]));
  const plus = (m: Map<string, number>, id: string, w: number) =>
    m.set(id, (m.get(id) ?? 0) + w);
  const senders = ends.filter((x) => x.send > 0);
  const takers = ends.filter((x) => x.takes > 0 && x.want > 0);
  const apart = (a: End, b: End) => a !== b && !(a.pool && a.pool === b.pool);
  const serve = (all: { a: End; b: End; e: number; by?: End }[]) => {
    all.sort(
      (x, y) => y.e - x.e || (x.a.id + x.b.id < y.a.id + y.b.id ? -1 : 1), // (always the same way round)
    );
    for (const { a, b, e, by } of all) {
      const give = Math.min(
        lacks.get(b.id)!,
        left.get(a.id)! * e,
        by ? room.get(by.id)! : Infinity,
      );
      if (!(give > 0)) continue;
      plus(out, b.id, give);
      plus(out, a.id, -give / e);
      plus(lacks, b.id, -give);
      plus(left, a.id, -give / e);
      if (by) plus(room, by.id, -give);
    }
  };
  serve(
    senders.flatMap((a) =>
      takers
        .filter((b) => apart(a, b))
        .map((b) => ({ a, b, e: e(a, b) }))
        .filter((x) => x.e > 0),
    ),
  );
  serve(
    ends
      .filter((x) => x.relay && x.takes > 0)
      .flatMap((by) =>
        senders
          .filter((a) => apart(a, by))
          .map((a) => ({ a, in: e(a, by) }))
          .filter((x) => x.in > 0)
          .flatMap((x) =>
            takers
              .filter((b) => apart(by, b) && apart(x.a, b))
              .map((b) => ({ a: x.a, b, by, e: x.in * e(by, b) }))
              .filter((y) => y.e > 0),
          ),
      ),
  );
  for (const [id, w] of out) if (!w) out.delete(id);
  return out;
}
