import { STEEP } from "../sim/alone";
import { BODIES, nextSoi, reframe, spin, surfaceVelocity } from "../sim/bodies";
import type { Track } from "../sim/idle";
import { propagate } from "../sim/kepler";
import type { FlightSave } from "../sim/protocol";
import {
  Quat,
  Vec3,
  add,
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
} from "../sim/vec";
import { MAX_HEIGHT, groundUnder } from "../terrain/height";
import { fromOrbit } from "../vessel/moor";
import { SHIP_LIMITS } from "../vessel/limits";
import type { Berth, Course, Stretch } from "./track";
import { atBody, atWorld, qAbout, qFixedTurn } from "../sim/axis";

/**
 * Where a ship is, was and will be, as everyone else may know it. Each viewer looks
 * it up at their own time. Up to its owner's clock it happened; after that it only will if nobody does anything.
 */
export type Seen =
  | { is: "ahead"; by: number } // not yet, for you
  | { is: "gone"; why: string }
  | { is: "undecided"; since: number; last: Stretch }
  | {
      is: "here";
      body: number;
      r: Vec3;
      v: Vec3;
      q: Quat;
      stage: number;
      underPower: boolean;
      sure: boolean;
    };

/** Past stretches kept. The oldest go first, whoever might still be behind them. */
export const KEEP = 16;
/** s that a ship is carried on past the last known point under thrust, and that a player who has dropped out is waited for. */
export const AWAY = 12;
/** ms without a word from a player's game after which they are taken to have dropped out. */
export const GONE = 2000;

/** The ship as it is now (track: its path from here, if it is coasting), and what will become of it if left alone. */
export function note(
  c: Course | null,
  s: FlightSave,
  track: Track | null,
): Course {
  const past = (c?.stretches ?? []).filter((x) => x.t0 < s.t);
  const lost = s.lost.slice(0, SHIP_LIMITS.marks);
  // (a wheel that has folded under it is not out)
  const under = (i: string) => !!s.broken?.includes(+i);
  const open = Object.entries(s.mods ?? {})
    .flatMap(([i, m]) => (m.deploy?.open && !(m.tires && under(i)) ? [+i] : []))
    .slice(0, SHIP_LIMITS.marks);
  const stage = s.stageIdx;
  const dock: Berth | undefined = s.dock && {
    off: s.dock.off,
    to: s.dock.to.map(({ a, id, part, end }) => ({ a, id, part, end })),
  };
  const holds = (x: Stretch) =>
    JSON.stringify("dock" in x ? x.dock : undefined);
  const add = (next: Stretch[], until: number | null): Course => {
    // Still on the stretch already recorded: nothing to add.
    const was = past.length
      ? seenAt({ stretches: past, until: null, lost, open }, s.t, s.t)
      : null;
    const last = past[past.length - 1];
    const same =
      was?.is === "here" &&
      last.on === next[0].on &&
      last.on !== "power" &&
      last.on !== "gone" &&
      last.stage === stage &&
      holds(last) === holds(next[0]) &&
      was.body === s.body &&
      len(sub(was.r, s.r)) < 0.5 &&
      len(sub(was.v, s.v)) < 0.005;
    const all = [...past, ...(same ? next.slice(1) : next)];
    const now = all.filter((x) => x.t0 <= s.t).length;
    return { stretches: all.slice(Math.max(0, now - KEEP)), until, lost, open };
  };
  if (s.mode === "landed") {
    return add(
      [
        {
          t0: s.t,
          on: "ground",
          body: s.body,
          pf: s.pf!,
          qpf: s.qpf!,
          stage,
          h: groundUnder(s.body, s.pf!),
        },
      ],
      null,
    );
  }
  if (s.mode === "flight" || !track) {
    return add(
      [{ t0: s.t, on: "power", body: s.body, r: s.r, v: s.v, q: s.q, stage }],
      s.t,
    );
  }
  const until = track.stop ?? track.until;
  return add(
    track.patches.map((p) => ({
      t0: p.t0,
      on: "coast" as const,
      body: p.body,
      r: p.r0,
      v: p.v0,
      q: s.q,
      stage,
      ...(dock ? { dock } : {}),
    })),
    isFinite(until) ? until : null,
  );
}
export function end(c: Course, t: number, why: string): Course {
  return {
    ...c,
    stretches: [
      ...c.stretches.filter((x) => x.t0 < t),
      { t0: t, on: "gone" as const, why },
    ].slice(-KEEP),
    until: null,
  };
}

/** Under its own power near the ground, free fall between two known points can lead below it (a rover drives on it): no lower than that. */
function above(B: (typeof BODIES)[number], r: Vec3, t: number): Vec3 {
  const l = len(r);
  if (l > B.radius + MAX_HEIGHT[B.id]) return r;
  const low = B.radius + groundUnder(B.id, atBody(B, t, r));
  return l < low ? scale(r, low / l) : r;
}
/** s between two known points under power that count as one push: further apart, it may have coasted or circled between. Held up, it can be as long as saves are apart. */
const ONE = 20;
const HELD = 90;
type Known = Extract<Stretch, { r: Vec3 }>;
/** Between two known points h s apart, u of the way: the smooth path through both at their speeds. Right for any steady push, so a plane flies level. */
function through(
  a: Known,
  b: Known,
  h: number,
  u: number,
): { r: Vec3; v: Vec3; q: Quat } {
  const d = sub(b.r, a.r);
  const w = u * u * (3 - 2 * u);
  const dw = (6 * u * (1 - u)) / h;
  const s = dot4(a.q, b.q) < 0 ? -u : u;
  return {
    r: add(
      add(a.r, scale(d, w)),
      add(scale(a.v, h * u * (1 - u) ** 2), scale(b.v, h * u * u * (u - 1))),
    ),
    v: add(
      scale(d, dw),
      add(scale(a.v, (1 - u) * (1 - 3 * u)), scale(b.v, u * (3 * u - 2))),
    ),
    q: qNorm([0, 1, 2, 3].map((i) => a.q[i] * (1 - u) + b.q[i] * s) as Quat),
  };
}
const dot4 = (a: Quat, b: Quat) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
/** Something held it up (wings, or engines) from a to b: it hardly fell. */
export function held(a: Known, b: Known): boolean {
  const l = len(b.r);
  const g = BODIES[b.body].mu / (l * l);
  const climb = (k: Known) => dot(k.v, norm(k.r));
  const over = dot(b.v, b.v) - climb(b) ** 2;
  const falls = g - over / l; // how it would fall by itself
  return (
    b.t0 - a.t0 <= HELD &&
    falls > 0.3 * g &&
    Math.abs(climb(b) - climb(a)) < 0.6 * falls * (b.t0 - a.t0)
  );
}
/** How a ship nobody has a hand on goes on: along its orbit, held level at its height, straight on where something holds it up but it climbs or sinks steeply (a parachute, a rocket), or easing to a stop on the ground. */
export type Way = "space" | "air" | "steep" | "ground";
/** m/s² that one on the ground eases to a stop with. */
export const EASY = 2;
/** m its middle is over the ground at most while it rolls, and m/s it climbs at most. */
const ROLLS = { high: 5, climb: 1 };
/** aloft: something holds it up (wings), so it doesn't fall as a thrown stone does. */
export function wayOf(
  body: number,
  r: Vec3,
  v: Vec3,
  t: number,
  aloft: boolean,
): Way {
  const B = BODIES[body];
  const l = len(r);
  if (
    l < B.radius + MAX_HEIGHT[B.id] + ROLLS.high &&
    l - B.radius - groundUnder(B.id, atBody(B, t, r)) < ROLLS.high &&
    Math.abs(dot(sub(v, surfaceVelocity(B, r)), r) / l) < ROLLS.climb
  )
    return "ground";
  if (!aloft) return "space";
  const over = sub(v, surfaceVelocity(B, r));
  return Math.abs(dot(norm(over), r) / l) < STEEP ? "air" : "steep";
}
/** Where it is h s on. turn: how its attitude has turned by then, before the one it had. */
export function onward(
  way: Way,
  body: number,
  r: Vec3,
  v: Vec3,
  t: number,
  h: number,
): { r: Vec3; v: Vec3; turn: Quat } {
  const B = BODIES[body];
  if (way === "space")
    return { ...propagate(r, v, h, B.mu), turn: [0, 0, 0, 1] };
  if (way === "steep") {
    const turn = qAbout(B, spin(B, t + h) - spin(B, t));
    const w = sub(v, surfaceVelocity(B, r));
    const to = above(B, qRotate(turn, add(r, scale(w, h))), t + h);
    return { r: to, v: add(qRotate(turn, w), surfaceVelocity(B, to)), turn };
  }
  // Over the ground, which turns with the planet: there its way is straight.
  const l = len(r);
  const up = scale(r, 1 / l);
  const w = sub(v, surfaceVelocity(B, r));
  const over = sub(w, scale(up, dot(w, up)));
  const fast = len(over);
  const k = way === "ground" ? Math.min(h, fast / EASY) : h;
  const far = fast * k - (way === "ground" ? (EASY * k * k) / 2 : 0);
  const left =
    way === "ground" ? Math.max(0, fast - EASY * Math.max(0, h)) : fast;
  const spun = qAbout(B, spin(B, t + h) - spin(B, t));
  const turn = qmul(
    spun,
    fast > 0.01 ? qAxisAngle(norm(cross(up, over)), far / l) : [0, 0, 0, 1],
  );
  let to = scale(qRotate(turn, up), l);
  if (way === "ground") {
    // (as high over the ground there as it was here)
    const high = l - B.radius - groundUnder(B.id, atBody(B, t, r));
    const under = B.radius + groundUnder(B.id, atBody(B, t + h, to));
    to = scale(to, (under + high) / l);
  } else to = above(B, to, t + h);
  return {
    r: to,
    v: add(
      qRotate(turn, scale(over, fast > 0.01 ? left / fast : 0)),
      surfaceVelocity(B, to),
    ),
    turn,
  };
}
/** What it is docked to at time t. */
export function berthAt(c: Course, t: number): Berth | undefined {
  const s = c.stretches[stretchAt(c, t)];
  return s && "dock" in s ? s.dock : undefined;
}
/** Which stretch it is on at time t (-1: before the first). */
export function stretchAt(c: Course, t: number): number {
  let i = c.stretches.length - 1;
  while (i >= 0 && c.stretches[i].t0 > t) i--;
  return i;
}
/** clock: its owner's. */
export function seenAt(c: Course, t: number, clock: number): Seen {
  const i = stretchAt(c, t);
  if (i < 0) return { is: "ahead", by: c.stretches[0].t0 - t };
  const s = c.stretches[i];
  const sure = t <= clock;
  if (s.on === "gone") return { is: "gone", why: s.why };
  if (c.until !== null && t > c.until + (s.on === "power" ? AWAY : 0)) {
    return { is: "undecided", since: c.until, last: s };
  }
  const B = BODIES[s.body];
  if (s.on === "ground") {
    const a = spin(B, t);
    const r = atWorld(B, t, s.pf);
    return {
      is: "here",
      body: s.body,
      r,
      v: surfaceVelocity(B, r),
      q: qmul(qFixedTurn(B, a), s.qpf),
      stage: s.stage,
      underPower: false,
      sure,
    };
  }
  const next = c.stretches[i + 1];
  if (s.on === "power" && next && "r" in next && next.body === s.body) {
    if (next.on === "power" && (next.t0 - s.t0 <= ONE || held(s, next))) {
      const p = through(s, next, next.t0 - s.t0, (t - s.t0) / (next.t0 - s.t0));
      return {
        is: "here",
        body: s.body,
        ...p,
        r: above(B, p.r, t),
        stage: s.stage,
        underPower: true,
        sure,
      };
    }
    // Thrusting between two known points: carry both towards this moment and go over from one to the other.
    const a = propagate(s.r, s.v, t - s.t0, B.mu);
    const b = propagate(next.r, next.v, t - next.t0, B.mu);
    const u = (t - s.t0) / (next.t0 - s.t0);
    const w = u * u * (3 - 2 * u);
    const mix = (x: Vec3, y: Vec3): Vec3 => [
      x[0] + (y[0] - x[0]) * w,
      x[1] + (y[1] - x[1]) * w,
      x[2] + (y[2] - x[2]) * w,
    ];
    return {
      is: "here",
      body: s.body,
      r: above(B, mix(a.r, b.r), t),
      v: mix(a.v, b.v),
      q: s.q,
      stage: s.stage,
      underPower: true,
      sure,
    };
  }
  const was = c.stretches[i - 1];
  const way =
    s.on === "power" && !next
      ? wayOf(
          s.body,
          s.r,
          s.v,
          s.t0,
          was?.on === "power" && was.body === s.body && held(was, s),
        )
      : "space";
  if (way !== "space") {
    const on = onward(way, s.body, s.r, s.v, s.t0, t - s.t0);
    return {
      is: "here",
      body: s.body,
      r: on.r,
      v: on.v,
      q: qmul(on.turn, s.q),
      stage: s.stage,
      underPower: true,
      sure,
    };
  }
  const at = propagate(s.r, s.v, t - s.t0, B.mu);
  const to = nextSoi(B, t, at.r);
  if (s.on === "power" && !to) at.r = above(B, at.r, t);
  const orbit = to
    ? { body: to.id, ...reframe(B, to, t, at.r, at.v) }
    : { body: s.body, ...at };
  return {
    is: "here",
    ...orbit,
    r: fromOrbit(orbit.r, s.dock),
    q: s.q,
    stage: s.stage,
    underPower: s.on === "power",
    sure,
  };
}
