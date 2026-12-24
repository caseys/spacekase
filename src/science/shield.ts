import {
  add,
  dot,
  len,
  norm,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { partDef } from "../vessel/catalog";
import { attachedAt, orient, type Compiled } from "../vessel/craft";
import { PLATING, PLATING_WORTH } from "../vessel/plating";
import type { Rates } from "./radiation";

/**
 * How much radiation the ship itself keeps off a cabin: by what is in the way, each way out. A part is taken as a cylinder
 * as heavy as it is, its fuel included, so a full tank between the crew and the star is a good shelter and an empty one isn't.
 */
/** kg/m² that let a third through: belts are soft, the star's is harder, deep space goes through nearly anything. */
const BELT = 120;
const STAR = 260;
const DEEP = 1500;
/** Directions spread evenly all round. */
const ROUND: Vec3[] = Array.from({ length: 42 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 42;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.39996323;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});
interface Can {
  part: number;
  c: Vec3;
  ax: Vec3;
  r: number;
  h: number;
  /** kg/m³ */ dense: number;
}

/** kg/m² of it from the middle of a cylinder's neighbour `o` outward along d, as far as `far`. */
function through(o: Vec3, d: Vec3, k: Can, far = Infinity): number {
  const p: Vec3 = [o[0] - k.c[0], o[1] - k.c[1], o[2] - k.c[2]];
  const pa = dot(p, k.ax);
  const da = dot(d, k.ax);
  const q: Vec3 = [
    p[0] - k.ax[0] * pa,
    p[1] - k.ax[1] * pa,
    p[2] - k.ax[2] * pa,
  ];
  const e: Vec3 = [
    d[0] - k.ax[0] * da,
    d[1] - k.ax[1] * da,
    d[2] - k.ax[2] * da,
  ];
  let t0 = 0;
  let t1 = far;
  const A = dot(e, e);
  const B = dot(q, e);
  const C = dot(q, q) - k.r * k.r;
  if (A < 1e-9) {
    if (C > 0) return 0;
  } else {
    const D = B * B - A * C;
    if (D <= 0) return 0;
    const s = Math.sqrt(D);
    t0 = Math.max(t0, (-B - s) / A);
    t1 = Math.min(t1, (-B + s) / A);
  }
  if (Math.abs(da) < 1e-9) {
    if (Math.abs(pa) > k.h / 2) return 0;
  } else {
    const a = (-k.h / 2 - pa) / da;
    const b = (k.h / 2 - pa) / da;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t1 > t0 ? (t1 - t0) * k.dense : 0;
}

/** A nuclear engine's reactor, in craft space. up: the engine's own up, where its shield is. */
export interface Reactor {
  part: number;
  at: Vec3;
  up: Vec3;
}
/** Degrees off its up within which the shield is whole, and past which it is not in the way; and what it lets through. */
const WHOLE = 20;
const PAST = 35;
const LEAK = 0.01;
/** What somebody at p gets of a reactor's, as a share of what there is 10 m to its side. */
export function shineAt(x: Reactor, p: Vec3): number {
  const d = sub(p, x.at);
  const far = len(d);
  const off =
    far > 0
      ? (Math.acos(Math.max(-1, Math.min(1, dot(d, x.up) / far))) * 180) /
        Math.PI
      : 90;
  const k = Math.max(0, Math.min(1, (off - WHOLE) / (PAST - WHOLE)));
  return (
    (LEAK + (1 - LEAK) * k * k * (3 - 2 * k)) * (10 / Math.max(1, far)) ** 2
  );
}
/** The middle of a part, craft space. */
export function middle(p: Compiled["parts"][number]): Vec3 {
  return add(p.pos, scale(orient(p, [0, 1, 0]), partDef(p.def).h / 2));
}

export interface Shelter {
  /** Of each kind from all round, the share that gets in. */ belt: number;
  deep: number;
  /** Of the star's, from a direction in the ship's axes. */ star(
    d: Vec3,
  ): number;
  /** shineAt for the cabin, less what stands between. */ reactor(
    x: Reactor,
  ): number;
}
/** What shelters a cabin. prop: kg left by segment. An open seat is sheltered by the ship but has no walls. */
export function shelterOf(
  craft: Compiled,
  cabin: number,
  stage: number,
  prop: number[],
  lost: readonly number[] = [],
): Shelter {
  const own = craft.parts[cabin] && partDef(craft.parts[cabin].def).survival; // a skin that keeps it off by itself (deep space's own less well)
  if (own)
    return {
      belt: own.pass,
      deep: Math.min(1, own.pass * 10),
      star: () => own.pass,
      reactor: (x) => own.pass * shineAt(x, middle(craft.parts[cabin])),
    };
  const cans: Can[] = [];
  const gone = new Set(lost);
  let o: Vec3 = [0, 0, 0];
  let wall = 0;
  craft.parts.forEach((p, i) => {
    if (gone.has(i) || !attachedAt(craft, p.seg, stage)) return;
    const d = partDef(p.def);
    const ax = orient(p, [0, 1, 0]);
    const r = Math.max(0.05, (d.rTop + d.rBot) / 2);
    const h = Math.max(0.05, d.h);
    const pool = craft.pools[p.pool];
    const left =
      pool?.cap > 0
        ? Math.max(0, Math.min(1, (prop[p.pool] ?? 0) / pool.cap))
        : 0;
    const m = d.mass + (p.kg ?? 0) + (d.prop ?? 0) * left;
    const c: Vec3 = [
      p.pos[0] + (ax[0] * h) / 2,
      p.pos[1] + (ax[1] * h) / 2,
      p.pos[2] + (ax[2] * h) / 2,
    ];
    if (i === cabin) {
      o = c;
      if (!d.crew?.sit) wall = (0.6 * m) / (2 * Math.PI * r * (h + r));
      // plating inside the walls: dense, so it counts for more than its mass of hull
      if (p.plate)
        wall +=
          (PLATING_WORTH * (PLATING[p.plate]?.kg ?? 0)) /
          (2 * Math.PI * r * (h + r));
    } // most of a cabin's weight is in its walls
    else cans.push({ part: i, c, ax, r, h, dense: m / (Math.PI * r * r * h) });
  });
  const sum = (d: Vec3) => cans.reduce((n, k) => n + through(o, d, k), wall);
  const all = ROUND.map(sum);
  const mean = (by: number) =>
    all.reduce((n, x) => n + Math.exp(-x / by), 0) / all.length;
  const between = new Map<number, number>(); // by reactor
  const reactor = (x: Reactor) => {
    let share = between.get(x.part);
    if (share === undefined) {
      const far = len(sub(x.at, o));
      const d = norm(sub(x.at, o));
      const kg = cans.reduce(
        (n, k) => (k.part === x.part ? n : n + through(o, d, k, far)),
        wall,
      );
      between.set(x.part, (share = shineAt(x, o) * Math.exp(-kg / STAR)));
    }
    return share;
  };
  return {
    reactor,
    belt: mean(BELT),
    deep: mean(DEEP),
    star: (d) => Math.exp(-sum(d) / STAR),
  };
}
/** A suit stops next to nothing. */
export const SUIT: Omit<Shelter, "reactor"> = {
  belt: 0.92,
  deep: 1,
  star: () => 0.95,
};
/** What somebody gets, % a day. q: the ship's attitude. */
export function reaching(
  x: Rates,
  by: Omit<Shelter, "reactor">,
  q: Quat,
): number {
  return (
    x.belt * by.belt +
    x.deep * by.deep +
    (x.star > 0
      ? x.star * by.star(qRotate([-q[0], -q[1], -q[2], q[3]], x.sun))
      : 0)
  );
}
