import { partDef } from "../vessel/catalog";
import { attachedAt, orient, type Compiled } from "../vessel/craft";
import { RCS_POD } from "../config";
import { jetShare } from "../modules/tuning";
import { massProps } from "./massprops";
import { asBuilt, lumpsOf } from "./massItems";
import { wheelsOf } from "./reactionWheels";
import { add, cross, scale, sub, type Vec3 } from "./vec";

/** A pod's own thrusters add this many metres of lever to their thrust, to turn with. */
export const RCS_ARM = 1.5;

/** Where its thrusters are, and which way each pushes. */
export const jetsOf = (def: Compiled) =>
  def.parts.flatMap((p, i) => {
    const d = partDef(p.def);
    const pos = add(p.pos, orient(p, [0, d.h / 2, 0]));
    return (d.rcs?.dirs ?? []).map((u, k) => ({
      i,
      /** Which nozzle of its part (its limit: modules/tuning.ts). */ k,
      pos,
      dir: orient(p, u),
      F: d.rcs!.F,
    }));
  });
/** Which way each nozzle of a part pushes, ship axes. */
export const jetDirs = (
  part: string,
  at: { rot: number; pitch?: number; roll?: number },
) => {
  const turned = { rot: at.rot, pitch: at.pitch ?? 0, roll: at.roll ?? 0 };
  return (partDef(part).rcs?.dirs ?? []).map((u) => orient(turned, u));
};
/** Those of these that push the ship along axis a, the way of sign. A tilted one counts for both its axes. */
export const nozzlesFor = (dirs: Vec3[], a: number, sign: number) =>
  dirs.flatMap((d, k) => (sign * d[a] > 0.3 ? [k] : []));

// ---- A design's thrusters, weighed up (the builder's overlay, editor/balanceShow.ts) --------------------------------

/** The six ways to translate, by the index here: +X, -X, +Y, -Y, +Z, -Z of the ship, and what the flight keys call each. */
export const WAYS = ["right", "left", "forward", "back", "up", "down"].map(
  (name, i) => ({ axis: i >> 1, sign: i % 2 ? -1 : 1, name }),
);
/** As they are listed to a player: left and right, up and down, forward and back. */
export const LISTED = [1, 0, 4, 5, 2, 3];
export interface JetSums {
  /** The events gone by: all that can go with every thruster still on. */ k: number;
  /** The middle of what is left, tanks full. */ com: Vec3;
  /** N each way. */ push: number[];
  /** N·m each way's push turns it with, about X, Y and Z. */ turn: Vec3[];
  /** N·m it can turn itself with about each, by wheels and thrusters. */ hold: Vec3;
  /** rad/s² that gives. */ accel: Vec3;
}
type Jet = ReturnType<typeof jetsOf>[number];
/** The parts that push by jets: thruster blocks, and pods with their own. */
const pushes = (def: string) => !!partDef(def).rcs || !!RCS_POD[def];
/** After how many events the design is weighed. */
function eventsOf(c: Compiled) {
  const all = Math.max(0, ...c.segments.map((s) => s.detach + 1));
  return c.parts.reduce((k, p) => {
    const d = c.segments[p.seg].detach;
    return pushes(p.def) && d >= 0 ? Math.min(k, d) : k;
  }, all);
}
/** What it is after k events, its tanks full or empty. */
function weighed(c: Compiled, k: number, full: boolean) {
  const as = asBuilt(c);
  return massProps(
    lumpsOf(
      c,
      full ? as : { ...as, prop: c.pools.map(() => 0), rcsProp: 0 },
      k,
    ),
  );
}
/** What a nozzle turns the ship with about com when wide open, N·m. */
const turns = (j: Jet, com: Vec3) => scale(cross(sub(j.pos, com), j.dir), j.F);
/** How much of a nozzle pushes that way, 0 to 1. */
const toward = (j: Jet, way: (typeof WAYS)[number]) =>
  Math.max(0, way.sign * j.dir[way.axis]);

/** null: nothing on it pushes by jets. */
export function jetSums(c: Compiled): JetSums | null {
  if (!c.parts.some((p) => pushes(p.def))) return null;
  const k = eventsOf(c);
  const on = (i: number) => attachedAt(c, c.parts[i].seg, k);
  const { com, I } = weighed(c, k, true);
  const jets = jetsOf(c)
    .filter((j) => on(j.i))
    .map((j) => ({ ...j, F: j.F * jetShare(c.parts[j.i].mod, j.k) }));
  const pods = c.parts.reduce(
    (f, p, i) => f + (on(i) ? (RCS_POD[p.def]?.F ?? 0) : 0),
    0,
  );
  const sum = (of: (j: Jet) => number) => jets.reduce((s, j) => s + of(j), 0);
  const { wheel } = wheelsOf(
    c.parts,
    on,
    new Map(c.parts.flatMap((p, i) => (p.mod ? [[i, p.mod] as const] : []))),
  );
  const hold = [0, 1, 2].map((a) => {
    const way = (sign: number) =>
      sum((j) => Math.max(0, sign * turns(j, com)[a]));
    return wheel[a] + Math.min(way(1), way(-1)) + pods * RCS_ARM;
  }) as Vec3;
  return {
    k,
    com,
    push: WAYS.map((w) => pods + sum((j) => toward(j, w) * j.F)),
    // (the design's own, on every level: only flight trims it away on Easy)
    turn: WAYS.map((w) =>
      jets.reduce((t, j) => add(t, scale(turns(j, com), toward(j, w))), [
        0, 0, 0,
      ] as Vec3),
    ),
    hold,
    accel: hold.map((h, a) => h / I[a]) as Vec3,
  };
}
/** A push that misses the middle of the ship by more than this, m, turns it, however easily the wheels hold that. */
const CLOSE = 0.1;
/** How much of the turning there is on hand a push's unwanted turn takes, about the worst axis: under 0.01, none to speak of. */
export const unwanted = (s: JetSums, way: number) => {
  const share = Math.max(
    ...s.turn[way].map((t, a) => Math.abs(t) / Math.max(1, s.hold[a])),
  );
  const off = Math.hypot(...s.turn[way]) / Math.max(1, s.push[way]);
  return off > CLOSE ? Math.max(share, 0.01) : share;
};

/** Sweeps of the solve, how much it minds a limit coming down, and how much a way losing over half its push. */
const SWEEPS = 2000;
const HIGH = 0.002;
const KEEP = 100;

/**
 * A limit for each nozzle, percent, so that translating turns the ship as little as can be, weighed with its tanks full and
 * empty and without taking more than half of any way's push; a way that limits can't make any better keeps all of it.
 * By part index, its blocks only. Each nozzle in turn takes the value that is best with the others as they are.
 */
export function balanceJets(c: Compiled): Map<number, number[]> {
  const k = eventsOf(c);
  const coms = [weighed(c, k, true).com, weighed(c, k, false).com];
  const jets = jetsOf(c).filter(
    (j) =>
      attachedAt(c, c.parts[j.i].seg, k) &&
      c.parts[j.i].mod?.thrusters?.on !== false,
  );
  const pods = c.parts.reduce(
    (f, p) => f + (attachedAt(c, p.seg, k) ? (RCS_POD[p.def]?.F ?? 0) : 0),
    0,
  );
  // (torques are counted in what a nozzle of this ship makes, pushes in what each way had)
  const unit =
    jets.reduce((s, j) => s + Math.hypot(...turns(j, coms[0])), 0) /
      (jets.length || 1) || 1;
  const all = jets.map((j) => ({
    f: WAYS.map((w) => toward(j, w) * j.F),
    t: coms.map((com) =>
      WAYS.map((w) => scale(turns(j, com), toward(j, w) / unit)),
    ),
  }));
  const x = all.map(() => 1);
  const push = WAYS.map((_, d) => all.reduce((s, j) => s + j.f[d], pods));
  const half = push.map((p) => p / 2);
  const left = coms.map((_, w) =>
    WAYS.map((_, d) =>
      all.reduce((s, j) => add(s, j.t[w][d]), [0, 0, 0] as Vec3),
    ),
  );
  const before = measure();
  /** N·m of turn for each N of push, by weighing and way, with the limits as they are. */
  function measure() {
    return left.map((ways) =>
      ways.map((t, d) => Math.hypot(...t) / (push[d] || 1)),
    );
  }
  const set = (n: number, to: number) => {
    const by = to - x[n];
    const j = all[n];
    for (let d = 0; d < 6; d++) {
      push[d] += j.f[d] * by;
      for (let w = 0; w < coms.length; w++)
        left[w][d] = add(left[w][d], scale(j.t[w][d], by));
    }
    x[n] = to;
  };
  for (let sweep = 0; sweep < SWEEPS; sweep++)
    all.forEach((j, n) => {
      let slope = -HIGH;
      let curve = HIGH;
      for (let d = 0; d < 6; d++) {
        if (!j.f[d]) continue;
        for (let w = 0; w < coms.length; w++) {
          const t = j.t[w][d];
          const rest = sub(left[w][d], scale(t, x[n]));
          slope += t[0] * rest[0] + t[1] * rest[1] + t[2] * rest[2];
          curve += t[0] * t[0] + t[1] * t[1] + t[2] * t[2];
        }
      }
      let to = -slope / curve;
      // (with what it costs to leave a way under half its push, where it would)
      for (let again = 0; again < 3; again++) {
        let a = -slope;
        let b = curve;
        for (let d = 0; d < 6; d++) {
          const need = half[d] - (push[d] - j.f[d] * x[n]);
          if (!j.f[d] || j.f[d] * to >= need) continue;
          a += (KEEP * j.f[d] * need) / half[d] ** 2;
          b += (KEEP * j.f[d] ** 2) / half[d] ** 2;
        }
        to = a / b;
      }
      set(n, Math.max(0, Math.min(1, to)));
    });
  const after = measure();
  for (let d = 0; d < 6; d++)
    // (less of the same turn for less push is nothing gained)
    if (coms.every((_, w) => after[w][d] > 0.9 * before[w][d]))
      all.forEach((j, n) => j.f[d] && set(n, 1));
  const out = new Map<number, number[]>();
  jets.forEach((j, n) => {
    const own = out.get(j.i) ?? [];
    own[j.k] = Math.round(x[n] * 100);
    out.set(j.i, own);
  });
  return out;
}
