import { groundHeight } from "../terrain/height";
import {
  folds,
  footOf,
  partDef,
  stacks,
  type PartDef,
} from "../vessel/catalog";
import { orient, type Compiled, type CPart } from "../vessel/craft";
import { levelFeet, type Foot } from "../modules/level";
import type { ModuleStates } from "../modules/types";
import { surfaceVelocity } from "./bodies";
import { fixedToWorld, poleOf, worldToFixed } from "./axis";
import { eachStops, strutMost, type Strut } from "./landingLimits";
import { ONE_BLOW } from "./limits";
import { spin as turnAt, type Body } from "./bodies";
import {
  levelAt,
  siteOn,
  sitesBy,
  sitesOn,
  toPad,
  toPlot,
  type Placed,
  type Strip,
} from "../terrain/sites";
import { limbs } from "./surroundings";
import { wheelsOf, type Wheel } from "./wheels";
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
} from "./vec";

/**
 * A ship on the ground: a rigid body that touches it with some of its points. Solved as impulses (no point may move into
 * the ground, and grip holds it up to a limit), not as springs, so a light probe and a heavy stack behave alike in any gravity.
 * Pushing out of the ground is soft and capped, so a ship set down a little too low isn't flung.
 */

/** A place on the ship that can touch the ground, craft space. part: whose it is (-1: a fairing's). */
export interface Touch {
  c: Vec3;
  leg: boolean;
  /** how far a leg gives, m */ gives?: number;
  part: number;
  wheel?: Wheel;
  /** The part of a wheel or a leg, whose strut takes up what comes onto it. */
  strut?: PartDef;
}
/** What a wheel does in a step: steered (rad, to the right), the speed it wants, and the most it pushes or brakes for that, N; grip: times the tire's own. */
export interface Drive {
  turn: number;
  v: number;
  most: number;
  grip: number;
}

const ROUND = 8;
/** The outermost points of what is on at this stage: hull, fins, and the feet of legs that are out. */
export function outline(
  def: Compiled,
  stage: number,
  gear: boolean,
  on: (part: number) => boolean,
  /** how far a folding wheel is open, 0..1: folded it touches nothing */ open: (
    part: number,
  ) => number = () => 1,
  /** Legs whose damper is spent: pressed all the way in, and they give no more. */
  spent?: ReadonlySet<number>,
  /** How far each of a part's levelling feet has gone out, m. */
  ext?: (part: number) => readonly number[] | undefined,
): Touch[] {
  const all: Touch[] = [];
  const ring = (part: number, at: (v: Vec3) => Vec3, y: number, r: number) => {
    for (let i = 0; i < ROUND; i++) {
      const a = ((i + 0.5) / ROUND) * 2 * Math.PI;
      all.push({
        c: at([r * Math.cos(a), y, r * Math.sin(a)]),
        leg: false,
        part,
      });
    }
  };
  def.parts.forEach((p, i) => {
    const d = partDef(p.def);
    if (!on(i) || !stacks(d)) return; // what only sits on the side: legs and fins are below, the rest is small
    const at = (v: Vec3) => add(p.pos, orient(p, v));
    if (!d.box) {
      ring(i, at, 0, d.rBot);
      ring(i, at, d.h, d.rTop);
      return;
    }
    for (const x of [-d.box[0], d.box[0]]) {
      for (const y of [0, d.h]) {
        for (const z of [-d.box[1], d.box[1]])
          all.push({ c: at([x, y, z]), leg: false, part: i });
      }
    }
  });
  for (const f of def.fairings) {
    const away = def.segments[f.seg].detach;
    if (away >= 0 && away < stage) continue;
    const at = (v: Vec3): Vec3 => [f.x + v[0], v[1], f.z + v[2]];
    ring(-1, at, f.y0, f.r);
    ring(-1, at, f.y1, f.r);
    all.push({ c: at([0, f.y1 + f.nose, 0]), leg: false, part: -1 });
  }
  const { rods, plates } = limbs(def.parts);
  for (const f of plates) {
    if (on(f.part)) {
      for (const [a, b] of f.poly) {
        all.push({
          c: add(f.o, add(scale(f.u, a), scale(f.v, b))),
          leg: false,
          part: f.part,
        });
      }
    }
  }
  if (gear) {
    for (const r of rods) {
      if (r.leg && r.r > 0.15 && on(r.part)) {
        // (a part with levelling feet touches with those, below)
        if (partDef(def.parts[r.part].def).feet) continue;
        const p = def.parts[r.part];
        const strut = partDef(p.def);
        const { at, travel } = footOf(strut);
        const done = !!spent?.has(r.part);
        all.push({
          c: add(p.pos, orient(p, done ? add(at, [0, travel, 0]) : at)),
          leg: true,
          gives: done ? 0 : travel,
          part: r.part,
          strut,
        });
      }
    }
  }
  def.parts.forEach((p, part) => {
    const d = partDef(p.def);
    if (!d.feet || !on(part) || (d.kind === "leg" && !gear)) return;
    const travel = d.foot?.travel ?? FEET_GIVE;
    const done = !!spent?.has(part);
    d.feet.forEach(({ at, down = DOWN }, n) => {
      const out = (ext?.(part)?.[n] ?? 0) - (done ? travel : 0);
      all.push({
        c: add(p.pos, orient(p, add(at, scale(down, out)))),
        leg: true,
        gives: done ? 0 : travel,
        part,
        strut: d,
      });
    });
  });
  for (const w of wheelsOf(def.parts, open)?.list ?? []) {
    if (
      on(w.part) &&
      (gear || !folds(partDef(def.parts[w.part].def))) &&
      (!w.tire.fold || open(w.part) > 0)
    ) {
      all.push({
        c: sub(w.hub, scale(w.up, w.tire.radius)),
        leg: false,
        part: w.part,
        wheel: w,
        strut: partDef(def.parts[w.part].def),
      });
    }
  }
  // What is left of a ship may be nothing that counts above (a lone side decoupler): it still lies on the ground.
  if (!all.length)
    def.parts.forEach((p, i) => {
      const d = partDef(p.def);
      if (!on(i)) return;
      const at = (v: Vec3) => add(p.pos, orient(p, v));
      ring(i, at, 0, d.rBot || 0.1);
      ring(i, at, d.h, d.rTop || 0.1);
    });
  // Only the outermost can touch level ground, whichever way the ship lies: the furthest each way.
  const keep = new Set<Touch>(all.filter((t) => t.leg || t.wheel));
  for (const el of [-88, -45, 0, 45, 88]) {
    for (let i = 0; i < ROUND; i++) {
      const e = (el * Math.PI) / 180;
      const a = ((i + 0.5) / ROUND) * 2 * Math.PI;
      const way: Vec3 = [
        Math.cos(e) * Math.cos(a),
        Math.sin(e),
        Math.cos(e) * Math.sin(a),
      ];
      let best: Touch | null = null;
      let far = -Infinity;
      for (const t of all) {
        const x = dot(t.c, way);
        if (x > far + 1e-6) {
          far = x;
          best = t;
        }
      }
      if (best) keep.add(best);
    }
  }
  return [...keep];
}

/** Levelling feet move only this near the ground, m. */
export const LEVEL_FROM = 30;
const FEET_SPEED = 1.5; // m/s a levelling foot goes in and out
const FEET_GIVE = 0.15; // m one gives, on a part that says nothing of it
const DOWN: Vec3 = [0, -1, 0]; // the way a foot goes, on a part that says nothing of it

/**
 * The levelling feet on the way down, h s of it: each goes toward where it meets the ground under it with the ship level
 * (modules/level.ts), or back in going up or switched off. It isn't called once the ship has touched, so they stay as they
 * are while it stands. True: some foot moved, and the outline is to be taken again.
 */
export function levelLegs(
  parts: CPart[],
  mods: ReadonlyMap<number, ModuleStates>,
  on: (part: number) => boolean,
  gear: boolean,
  B: Body,
  t: number,
  b: Rigid,
  com: Vec3,
  h: number,
): boolean {
  const up = norm(b.com);
  const climbing = dot(sub(b.v, surfaceVelocity(B, b.com)), up) > 0.5;
  const feet: (Foot & { s: Record<string, any>; n: number })[] = [];
  const idle: typeof feet = [];
  for (const [i, m] of mods) {
    const s = m.level;
    const p = parts[i];
    const d = p && partDef(p.def);
    if (!s || !d?.feet || !on(i)) continue;
    const out = s.on && !climbing && (gear || d.kind !== "leg");
    d.feet.forEach((f, n) =>
      (out ? feet : idle).push({
        at: add(p.pos, orient(p, f.at)),
        down: orient(p, f.down ?? DOWN),
        reach: f.reach,
        s,
        n,
      }),
    );
  }
  const a = turnAt(B, t);
  const want = feet.length
    ? levelFeet(feet, (at) => {
        const d = norm(
          worldToFixed(B, add(b.com, qRotate(b.q, sub(at, com))), a),
        );
        const g = groundHeight(B.id, d, B.radius);
        return B.radius + (B.ocean ? Math.max(0, g) : g);
      })
    : [];
  let moved = false;
  const most = FEET_SPEED * h;
  [...feet, ...idle].forEach(({ s, n }, k) => {
    const was: number = s.ext[n] ?? 0;
    const to = was + Math.max(-most, Math.min(most, (want[k] ?? 0) - was));
    if (s.ext[n] === to) return;
    s.ext[n] = to;
    moved ||= to !== was;
  });
  return moved;
}

/** Nothing of it can meet the ground in the next steps. The ground under it is only looked up below the highest there is (and what is built on that). */
export function farUp(
  B: Body,
  t: number,
  x: { com: Vec3; v: Vec3; radius: number },
): boolean {
  const alt = len(x.com) - B.radius;
  const near =
    3 * x.radius + 10 + len(sub(x.v, surfaceVelocity(B, x.com))) * 0.1;
  return (
    alt - (B.terrain.maxHeight + 200) > near ||
    alt -
      groundHeight(B.id, norm(worldToFixed(B, x.com, turnAt(B, t))), B.radius) >
      near
  );
}

/** The ship as the solver sees it, world axes about the body. w: rad/s, world axes; com: its center of mass. */
export interface Rigid {
  com: Vec3;
  v: Vec3;
  w: Vec3;
  q: Quat;
  m: number;
  /** about its own axes */ I: Vec3;
}

interface Spot extends Touch {
  /** The ground under it, as a plane in the planet's turning frame; from: where it was worked out. */
  from: Vec3 | null;
  p0: Vec3;
  n: Vec3;
  /** Above that plane, m. */
  s: number;
  push: number;
  grip: [number, number]; // impulses of the last step, to start the next from
  /** Of a strut, m/s: as Strut has them. */
  came: number;
  past: number;
}

const GRIP = 0.9; // friction of feet and hull on any ground
const SLIDE = 0.45; // and of a hull that is sliding over it,
const SLIDES = 3; // m/s, faster than this
const SLOP = 0.01; // m a point rests in the ground
const OUT = 1; // m/s, the fastest a point is pushed out of the ground
const SAG = 0.075; // m a wheel's suspension is pressed in standing still, in any gravity: so that all of them bear, on a small moon too
// A driven wheel's springs. Standing it is pressed in this share of its travel, so that it can follow a dip as far; from HALF of
// it on they stiffen, up to so many times at its end; and they go back out slower than they give, so a bump doesn't throw it.
const SIT = 0.35;
const HALF = 0.5;
const STIFF = 5;
const GIVES = 0.7;
const BACK = 1.4;
/** What the wheels share of a bump or a twist, as on a rocker: each bears about the same, and the body only heaves, pitches and rolls. */
const SHARE = 0.8;
/** How far below where it hangs by itself the others press such a wheel, a share of its travel. */
const DROOP = 0.5;
const LEG_HZ = 2.5; // how springy a leg is
/** Times as damped on the way out as on the way in: what a leg has absorbed is not sprung back. */
const LEG_BACK = 8;
const SOFT: Record<Body["terrain"]["recipe"], number> = {
  // m that what stands on it sinks in: dust gives, rock and ice don't
  tellus: 0.02,
  selene: 0.05,
  rubble: 0.06,
  icefire: 0.04,
  desert: 0.04,
  lava: 0.01,
  ice: 0.02,
  icewater: 0.01,
  gaia: 0.03,
  cloud: 0.02,
  gas: 0,
  star: 0,
};
const TURNS = 10; // rounds of solving
const BASE = 1; // m between the heights a slope is taken from

/** How far the surface of each runway is from the planet's middle, m; 0: it isn't known to be all one height. (New sites are new objects.) */
const paved = new WeakMap<Strip, number>();
/** m from each end of a runway's plot to where its flat surface begins: past the plot's margin, the earth and the tarmac's slope (terrain/ground.ts). */
const ENDS = 12;
/** The part of a runway's plot that is its surface, less so many m at every edge. */
const surfaceOf = (q: Strip, less: number): Strip => {
  const long = q.hy > q.hz;
  return {
    y: q.y,
    z: q.z,
    hy: q.hy - (long ? ENDS : q.side!) - less,
    hz: q.hz - (long ? q.side! : ENDS) - less,
  };
};
function measured(B: Body, s: Placed, q: Strip): number {
  const over = (o: Strip) =>
    Math.abs(o.y - q.y) < o.hy + q.hy && Math.abs(o.z - q.z) < o.hz + q.hz;
  const L = levelAt(s, B.radius);
  // Something else may stand on it, or another site's ground reach under it: then every place is looked up.
  if (
    s.strips.some((o) => o !== q && over(o)) ||
    s.decks.some((k) => k.boxes.some(over)) ||
    [s, ...s.pads].some((p) => {
      const at = toPad(s, p.up);
      return toPlot(q, at[1] * L, at[2] * L) < 80;
    }) ||
    sitesOn(B.id).some(
      (o) => o !== s && len(sub(o.up, s.up)) * B.radius < o.reach + s.reach,
    )
  )
    return 0;
  // The middle and the corners: the level ground of the home island is a round of its own, not made for the runway.
  const { hy, hz } = surfaceOf(q, 0.1);
  const at = [
    [0, 0],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ].map(([a, b]) => {
    const y = q.y + a * hy;
    const z = q.z + b * hz;
    const x = Math.sqrt(L * L - y * y - z * z);
    const d = norm(add(scale(s.up, x), add(scale(s.north, y), scale(s.z, z))));
    const g = groundHeight(B.id, d, B.radius);
    return B.ocean ? Math.max(0, g) : g;
  });
  return at.every((g) => Math.abs(g - at[0]) < 1e-6) ? B.radius + at[0] : 0;
}
/** On a runway, clear of its edges: how far its surface is from the planet's middle, m. 0: anywhere else. Exact, and asks nothing of the terrain. */
function runwayAt(B: Body, d: Vec3): number {
  for (const s of sitesBy(B.id, d)) {
    if (!s.strips.length) continue;
    const p = toPad(s, d);
    if (p[0] <= 0) continue;
    const L = levelAt(s, B.radius);
    for (const q of s.strips) {
      if (toPlot(surfaceOf(q, BASE), p[1] * L, p[2] * L) > 0) continue;
      let R = paved.get(q);
      if (R === undefined) paved.set(q, (R = measured(B, s, q)));
      return R;
    }
  }
  return 0;
}

/**
 * Told each point that comes against the ground, and how fast: into it and along it, m/s; falls: how fast the middle of
 * the ship goes into it, as the top of a tower that falls over is much faster than the tower; strut: what that of a wheel or
 * a leg has to do. It answers null (it holds),
 * or that it breaks off, taking this much of the speed with it, m/s; Infinity ends the step there.
 */
export type Met = (
  t: Touch,
  into: number,
  along: number,
  n: Vec3,
  falls: number,
  strut: Strut | null,
) => number | null;
/**
 * How far each wheel's height is off the plane that goes best through them all, m: what its body can't follow by heaving,
 * pitching or rolling. at: where they are along the ship and across it; s: their heights. Three wheels are never off it.
 */
function offPlane(at: [number, number][], s: number[]): number[] {
  const n = s.length;
  if (n < 4) return s.map(() => 0);
  const mid = (f: (i: number) => number) =>
    s.reduce((a, _, i) => a + f(i), 0) / n;
  const mx = mid((i) => at[i][0]);
  const mz = mid((i) => at[i][1]);
  const ms = mid((i) => s[i]);
  const xx = mid((i) => (at[i][0] - mx) ** 2);
  const zz = mid((i) => (at[i][1] - mz) ** 2);
  const xz = mid((i) => (at[i][0] - mx) * (at[i][1] - mz));
  const xs = mid((i) => (at[i][0] - mx) * (s[i] - ms));
  const zs = mid((i) => (at[i][1] - mz) * (s[i] - ms));
  const det = xx * zz - xz * xz;
  if (det < 1e-4) return s.map(() => 0); // all in one line
  const kx = (xs * zz - zs * xz) / det;
  const kz = (zs * xx - xs * xz) / det;
  return s.map((v, i) => v - ms - kx * (at[i][0] - mx) - kz * (at[i][1] - mz));
}

/** m/s: slower than this against the ground, a wheel or a leg is standing or rolling, not coming down. */
const COMES = 0.5;
/** s: about what a strut here takes to stop what is on it; what comes down within that comes down together. */
const TOGETHER = 0.03;
/** m: a hull further off the ground than this is not held up by legs that fold. */
const CRUMPLES = 5;
/** A step under way (Contact.begin). */
export interface Session {
  solve(out: boolean): void;
  move(): void;
  done(): void;
}
export class Contact {
  private spots: Spot[] = [];
  /** How far the furthest point is from the center of mass, m. */
  reach = 0;
  /** The least height of a point above the ground (Infinity: far up). */
  clear = Infinity;
  /** Some point bears on the ground. */
  touching = false;
  /** What the ground does to it, N, world axes. */
  force: Vec3 = [0, 0, 0];
  /** The hull slides over the ground: where it bears most (world axes, from the center of mass), up from there, and how fast, m/s. */
  scrapes: { r: Vec3; n: Vec3; speed: number } | null = null;
  /** Which way is up from the ground under its wheels, the planet's frame (null: far up, or it has none). */
  get slope(): Vec3 | null {
    const on = this.spots.filter((x) => x.wheel && x.from && x.s < 2);
    return on.length
      ? norm(on.reduce<Vec3>((s, x) => add(s, x.n), [0, 0, 0]))
      : null;
  }
  /** Which way is up from the ground it touches, the planet's frame (null: it touches none). */
  get ground(): Vec3 | null {
    const on = this.spots.filter((x) => x.from && x.s < 0.1);
    return on.length
      ? norm(on.reduce<Vec3>((s, x) => add(s, x.n), [0, 0, 0]))
      : null;
  }
  /** What a pilot at the controls of this ship adds (crew/skill.ts pilotEdge): its struts push so much harder before they give. */
  edge = 0;
  /**
   * kg that each leg and wheel had to stop in the blow under way, by part, and when that began. flat: of each good leg, as
   * they would all come down together (Strut.flat).
   */
  private stops = {
    t: -Infinity,
    kg: new Map<number, number>(),
    flat: new Map<number, NonNullable<Strut["flat"]>>(),
  };
  /** Legs that folded in this blow: what each still pushes with as it crumples (N, along n), over how much further, m. */
  private crumple: { c: Vec3; n: Vec3; F: number; left: number }[] = [];
  /** When its last step began. */
  private last = -Infinity;
  /** How it moved when that step ended. */
  private left: Vec3 | null = null;
  private blowOn(t: number) {
    return t >= this.stops.t && t - this.stops.t <= ONE_BLOW;
  }
  /** Its legs are in a blow still: one that folds in it does not end it, and the speed it came down at stays what it was. */
  legsTake(t: number) {
    return this.stops.flat.size > 0 && this.blowOn(t);
  }
  /** Each wheel, by part: whether it bears, and the push along the way it rolls, N. */
  readonly wheels = new Map<number, { on: boolean; push: number }>();

  /** A new shape: staged, broken, or legs out. com: craft space. */
  shape(points: Touch[], com: Vec3) {
    // (a strut that has just bent is in the same blow still)
    const had = new Map(this.spots.map((x) => [x.part, x.strut && x]));
    this.spots = points.map((t) => ({
      ...t,
      from: null,
      p0: [0, 0, 0],
      n: [0, 1, 0],
      s: Infinity,
      push: 0,
      grip: [0, 0],
      came: (t.strut && had.get(t.part)?.came) ?? 0,
      past: (t.strut && had.get(t.part)?.past) ?? 0,
    }));
    this.reach = Math.max(0, ...points.map((t) => len(sub(t.c, com))));
    this.clear = Infinity;
    this.touching = false;
  }
  /** How far each leg or wheel is pressed in, m, by part; less than 0: a wheel the others press down into a dip. */
  pressed(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const x of this.spots) {
      if ((x.leg || x.wheel) && x.s < -SLOP)
        out[x.part] = Math.round((-x.s - SLOP) * 1000) / 1000;
      else if (x.wheel && x.push > 0 && x.s > SLOP)
        out[x.part] = Math.round(-x.s * 1000) / 1000;
    }
    return out;
  }
  /** Far from the ground: nothing is kept. */
  leave() {
    this.left = null;
    this.stops.t = -Infinity;
    if (this.clear === Infinity && !this.touching) return;
    this.clear = Infinity;
    this.touching = false;
    for (const x of this.spots) {
      x.s = Infinity;
      x.push = 0;
      x.grip = [0, 0];
    }
  }

  private under(x: Spot, B: Body, p: Vec3) {
    const l = len(p);
    const d = scale(p, 1 / l);
    const far = x.s > 2;
    if (
      x.from &&
      len(sub(p, scale(x.from, l / len(x.from)))) < (far ? 0.5 : 0.15)
    ) {
      x.s = dot(sub(p, x.p0), x.n);
      if (far ? x.s > 2 : x.s < 2) return;
    }
    // At speed every point is over new ground at every step: on a runway that costs nothing.
    const flat = runwayAt(B, d);
    if (flat) {
      x.from = p;
      x.p0 = scale(d, flat);
      x.n = d;
      x.s = l - flat;
      return;
    }
    const soft = siteOn(B.id, d, B.radius) ? 0 : SOFT[B.terrain.recipe];
    const at = (u: Vec3): Vec3 =>
      scale(
        u,
        B.radius -
          soft +
          (B.ocean
            ? Math.max(0, groundHeight(B.id, u, B.radius))
            : groundHeight(B.id, u, B.radius)),
      );
    x.from = p;
    x.p0 = at(d);
    x.n = d;
    x.s = l - len(x.p0);
    if (x.s > 2) return; // its slope doesn't matter yet
    const e1 = norm(cross(Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], d));
    const e2 = cross(d, e1);
    const k = BASE / 2 / B.radius;
    const side = (e: Vec3, f: number) => at(norm(add(d, scale(e, f * k))));
    const n = norm(
      cross(sub(side(e1, 1), side(e1, -1)), sub(side(e2, 1), side(e2, -1))),
    );
    x.n = dot(n, d) < 0 ? scale(n, -1) : n;
    x.s = dot(sub(p, x.p0), x.n);
  }
  /** Where the points are over the ground now. t: the time; com: craft space. */
  look(B: Body, t: number, b: Rigid, com: Vec3) {
    const a = turnAt(B, t);
    this.clear = Infinity;
    for (const x of this.spots) {
      if (x.wheel) {
        // round: it bears where the ground meets its rim
        const { hub, up, fwd, tire } = x.wheel;
        const axle = cross(fwd, up);
        const n = x.from
          ? qRotate(
              [-b.q[0], -b.q[1], -b.q[2], b.q[3]],
              fixedToWorld(B, x.n, a),
            )
          : up;
        const rim = sub(n, scale(axle, dot(n, axle)));
        x.c = sub(hub, scale(dot(rim, up) > 0.2 ? norm(rim) : up, tire.radius));
      }
      this.under(
        x,
        B,
        worldToFixed(B, add(b.com, qRotate(b.q, sub(x.c, com))), a),
      );
      this.clear = Math.min(this.clear, x.s);
    }
  }

  /** What each point begins the next step with, N·s, is no more than this. */
  ease(most: number) {
    for (const x of this.spots)
      if (x.push > most) {
        x.push = most;
        x.grip = [0, 0];
      }
  }
  /**
   * One step of h seconds: forces are in v and w already; moves the ship and leaves it with the speeds it has after.
   * spin: the ground's own turning, rad/s about +Y.
   */
  step(
    B: Body,
    t: number,
    b: Rigid,
    com: Vec3,
    spin: number,
    h: number,
    drives: ReadonlyMap<number, Drive> | null,
    met: Met,
  ): boolean {
    const s = this.begin(B, t, b, com, spin, h, drives, met);
    if (!s) return false;
    for (let i = 0; i < TURNS; i++) s.solve(true);
    s.move();
    for (let i = 0; i < 4; i++) s.solve(false);
    s.done();
    return true;
  }
  /**
   * The same step in pieces, so that what else bears on the ship (other ships: crowd.ts) is solved along with the ground.
   * Null: it broke.
   */
  begin(
    B: Body,
    t: number,
    b: Rigid,
    com: Vec3,
    spin: number,
    h: number,
    drives: ReadonlyMap<number, Drive> | null,
    met: Met,
  ): Session | null {
    // (gone back in time, a saved flight: that blow has not been)
    if (t < this.last) this.stops.t = -Infinity;
    this.last = t;
    // (what the forces on it alone have done since: nothing here has pushed it yet)
    const pulled = this.left && sub(b.v, this.left);
    this.look(B, t, b, com);
    const a = turnAt(B, t);
    this.touching = false;
    this.force = [0, 0, 0];
    this.scrapes = null;
    this.wheels.clear();
    const inv: Quat = [-b.q[0], -b.q[1], -b.q[2], b.q[3]];
    const turn: Vec3 = scale(poleOf(B), spin);
    const swing = (t: Vec3): Vec3 => {
      const l = qRotate(inv, t);
      return qRotate(b.q, [l[0] / b.I[0], l[1] / b.I[1], l[2] / b.I[2]]);
    };
    const speed = (r: Vec3, g: Vec3): Vec3 => sub(add(b.v, cross(b.w, r)), g);
    /** That along the ground. */
    const over = (r: Vec3, g: Vec3, n: Vec3) => {
      const u = speed(r, g);
      return sub(u, scale(n, dot(u, n)));
    };
    let on = this.spots.flatMap((x) => {
      if (x.s > 0.5 + h * 20 + h * len(sub(b.v, cross(turn, b.com)))) {
        x.push = 0;
        x.grip = [0, 0];
        return [];
      }
      const r = qRotate(b.q, sub(x.c, com));
      const n = fixedToWorld(B, x.n, a);
      const g = cross(turn, add(b.com, r));
      // A wheel's first way along the ground is the way it rolls.
      const D = (x.wheel ? drives?.get(x.part) : null) ?? null;
      let t1: Vec3 | null = null;
      if (x.wheel) {
        const { up, fwd } = x.wheel;
        const f = qRotate(
          b.q,
          D?.turn ? qRotate(qAxisAngle(up, -D.turn), fwd) : fwd,
        );
        const l = sub(f, scale(n, dot(f, n)));
        if (len(l) > 0.3) t1 = norm(l);
      }
      const rolls = !!t1;
      t1 ??= norm(cross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n));
      const t2 = cross(n, t1);
      const give = (way: Vec3) => {
        const c = cross(r, way);
        const j = swing(c);
        return { j, k: 1 / (1 / b.m + dot(c, j)) };
      };
      return [
        {
          x,
          r,
          n,
          t1,
          t2,
          g,
          D,
          mu: x.wheel
            ? GRIP * x.wheel.tire.grip * (D?.grip ?? 1)
            : x.leg || len(over(r, g, n)) < SLIDES
              ? GRIP
              : SLIDE,
          roll: rolls ? (D ? D.most * h : 0) : Infinity,
          gives: x.wheel ? x.wheel.tire.travel : (x.gives ?? 0),
          N: give(n),
          A: give(t1),
          C: give(t2),
          s: x.s,
          /** s when the step began. */ s0: x.s,
          droop: x.wheel?.tire.motor ? DROOP * x.wheel.tire.travel : 0,
          /** m of its height that the other wheels take. */ off: 0,
          /** kg that its strut has to stop. */ kg: 0,
          /** Of a strut at its stop: what Strut has, and whether it got there just now. */
          past: 0,
          hits: false,
          /** N·s that its strut pushes with in a step at the most. */ most: Infinity,
          /** m/s that it moves into the ground as the step begins. */ into: 0,
          /** A leg whose foot gets to the ground within this step. */ lands: false,
        },
      ];
    });
    // Those that can reach the ground share its bumps; one over a hole deeper than that hangs, and has no part in it.
    const pack = on.filter((o) => o.droop > 0 && o.s < o.droop);
    offPlane(
      pack.map((o) => [
        dot(o.x.wheel!.hub, o.x.wheel!.fwd),
        dot(o.x.wheel!.hub, cross(o.x.wheel!.fwd, o.x.wheel!.up)),
      ]),
      pack.map((o) => o.s),
    ).forEach((x, i) => (pack[i].off = SHARE * x));
    const kick = (way: Vec3, e: { j: Vec3 }, p: number) => {
      b.v = add(b.v, scale(way, p / b.m));
      b.w = add(b.w, scale(e.j, p));
    };
    const gone: { o: (typeof on)[number]; took: number; p: number }[] = []; // p: N·s
    const mid = sub(b.v, cross(turn, b.com));
    const comes = (o: (typeof on)[number]) => -dot(speed(o.r, o.g), o.n);
    /** What each good leg has to stop where they all come down together, near the ground or not. n: up from it. */
    const flatShares = (n: Vec3) => {
      const legs = this.spots.filter((x) => x.leg && x.strut && x.gives);
      const turns = legs.map((x) => cross(qRotate(b.q, sub(x.c, com)), n));
      const swings = turns.map(swing);
      const moves = (i: number, by: number) =>
        1 / b.m + dot(turns[i], swings[by]);
      const kg = eachStops(
        legs.map(() => 1),
        moves,
      );
      return new Map(
        legs.map((x, i) => {
          const alone = 1 / moves(i, i);
          return [
            x.part,
            { kg: kg[i] || alone, pushes: Math.max(kg[i], alone) },
          ] as const;
        }),
      );
    };
    /** What a wheel or a leg has to stop, beside those that are down with it, or a moment later, and still coming. */
    const bears = (o: (typeof on)[number]) => {
      const known = this.blowOn(t) && this.stops.kg.get(o.x.part);
      if (known) return known;
      // (legs: those that are down before its travel is used up, however fast that is, or a harder blow would be shared by more)
      const all = on.filter(
        (x) =>
          x === o ||
          ((x.x.wheel ?? x.x.leg) &&
            comes(x) > COMES &&
            (o.x.leg ? x.s - o.s < o.gives : x.s < TOGETHER * comes(x))),
      );
      const turns = all.map((x) => cross(x.r, x.n));
      const kg = eachStops(
        all.map(comes),
        (i, by) => dot(all[i].n, all[by].n) / b.m + dot(turns[i], all[by].N.j),
      );
      // (one that gives way in the blow leaves the others no more than they had: it was still pushing)
      if (!this.blowOn(t)) {
        this.stops = { t, kg: new Map(), flat: flatShares(o.n) };
        this.crumple = [];
      }
      const had = this.stops.kg;
      all.forEach(({ x }, i) => {
        if (kg[i] > 0)
          had.set(x.part, Math.min(kg[i], had.get(x.part) ?? Infinity));
      });
      // (nothing: the others stop it too, and it is off the ground again as they do)
      return kg[all.indexOf(o)] > 0 ? had.get(o.x.part)! : 0;
    };
    for (const o of on) {
      const { x } = o;
      const u = speed(o.r, o.g);
      const into = -dot(u, o.n);
      const meets = o.s - into * h < 0;
      o.into = into;
      if (x.strut) {
        o.kg =
          (meets && o.gives && into > COMES
            ? bears(o)
            : this.blowOn(t) && this.stops.kg.get(x.part)) || o.N.k;
        if (o.s > 0) {
          x.came = Math.max(0, into);
          x.past = 0;
        }
      }
      if (!meets) continue;
      if (x.strut && o.s <= (o.gives ? -o.gives : into * h)) {
        o.past = x.past + Math.max(0, into);
        o.hits = into > COMES;
      }
      const along = len(add(u, scale(o.n, into)));
      const took = met(
        o.x,
        into,
        along,
        o.n,
        -dot(mid, o.n),
        x.strut
          ? {
              kg: o.kg,
              pushes: Math.max(o.kg, o.N.k),
              came: x.came,
              past: o.past,
              flat: this.stops.flat.get(x.part),
            }
          : null,
      );
      if (took === null) continue;
      if (took === Infinity) return null;
      const kg = x.strut ? o.kg : o.N.k;
      gone.push({ o, took, p: kg * Math.max(0, Math.min(into, took)) });
    }
    // A leg that folds pushes on as its strut did while it crumples, until the hull is down: no more than stops it, so it
    // lifts nothing.
    if (this.legsTake(t)) {
      const room = Math.min(
        ...this.spots.flatMap((x) => (x.leg || x.wheel ? [] : [x.s])),
      );
      if (room > 0 && room < CRUMPLES)
        for (const { o } of gone) {
          const { leg, strut, part, c } = o.x;
          if (!leg || !strut || !o.gives) continue;
          const kg = this.stops.flat.get(part)?.pushes ?? Math.max(o.kg, o.N.k);
          const F = strutMost(strut, kg, this.edge);
          this.crumple.push({ c, n: o.n, F, left: room });
        }
      for (const f of this.crumple) {
        const r = qRotate(b.q, sub(f.c, com));
        const way = -dot(speed(r, cross(turn, add(b.com, r))), f.n) * h;
        if (f.left <= 0 || way <= 0) continue;
        const j = swing(cross(r, f.n));
        const k = 1 / (1 / b.m + dot(cross(r, f.n), j));
        const share = Math.min(1, f.left / way);
        kick(f.n, { j }, Math.min((k * way) / h, f.F * h * share));
        f.left -= way * share;
      }
    }
    if (gone.length) {
      // All of the hull that gives way at once takes no more out of the ship than the strongest of it alone. (A wheel or a leg
      // has only its own share of the ship to stop.)
      const hull = gone.filter(({ o }) => !o.x.strut);
      const all = hull.reduce((sum, g) => sum + g.p, 0);
      const most = b.m * Math.max(0, ...hull.map((g) => g.took));
      if (all > most) for (const g of hull) g.p *= most / all;
      for (const { o, p } of gone) kick(o.n, o.N, p);
      on = on.filter((o) => !gone.some((g) => g.o === o));
    }
    for (const o of on) {
      // (one that others help stop it is no weaker for it)
      if (o.x.strut) {
        const kg = Math.max(o.kg, o.N.k);
        o.most = strutMost(o.x.strut, kg, this.edge) * h;
        // A leg coming down pushes for the share of the step that its foot is within its travel, not for whole steps: or
        // what it takes out would go by where the steps happen to fall. Of the step it meets the ground in, that is what of
        // its way is past the gap; of the one its travel ends in, what is left of it.
        if (o.x.leg && o.into > COMES && o.s > -o.gives) {
          const on = o.s > 0 ? Math.max(0, 1 - o.s / (o.into * h)) : 1;
          const way = (o.into - o.most / kg) * h; // if it pushed all the step
          const left = o.gives + Math.min(0, o.s);
          o.lands = o.s > 0 && on > 0;
          o.most *= way > left ? Math.min(on, left / way) : on;
        }
      }
      kick(o.n, o.N, o.x.push);
      kick(o.t1, o.A, o.x.grip[0]);
      kick(o.t2, o.C, o.x.grip[1]);
    }
    // Soft: it takes a few steps to push a point out, and never faster than OUT.
    const spring = (hz: number, damp: number) => {
      const om = 2 * Math.PI * hz;
      const a1 = 2 * damp + h * om;
      const a2 = h * om * a1;
      return { soft: a2 / (1 + a2), fade: 1 / (1 + a2), rate: om / a1 };
    };
    const hard = spring(Math.min(30, 0.25 / h), 10);
    const leg = spring(LEG_HZ, 1);
    const back = spring(LEG_HZ, LEG_BACK);
    // (not one that an engine lifts off its feet: that is no spring back)
    const rises = (n: Vec3) =>
      dot(sub(b.v, cross(turn, b.com)), n) > 0 &&
      !(pulled && dot(pulled, n) > 0);
    const g0 = B.mu / (B.radius * B.radius);
    const hz = (sag: number) =>
      Math.max(0.25, Math.min(1.8, Math.sqrt(g0 / sag) / (2 * Math.PI)));
    const tire = spring(hz(SAG), 0.9);
    const springs = new Map(
      on.flatMap((o) => {
        if (!o.droop) return [];
        const x = Math.min(1, Math.max(0, -o.s / o.gives - HALF) / (1 - HALF));
        const out = dot(speed(o.r, o.g), o.n) > 0;
        return [
          [
            o,
            spring(
              hz(Math.max(SAG, SIT * o.gives)) *
                Math.sqrt(1 + (STIFF - 1) * x * x),
              out ? BACK : GIVES,
            ),
          ] as const,
        ];
      }),
    );
    const round = (out: boolean) => {
      for (const o of on) {
        // Grip first, so that what holds the ship out of the ground has the last word.
        const u = speed(o.r, o.g);
        const was = o.x.grip;
        const most = o.mu * o.x.push;
        let f1 = Math.max(
          -o.roll,
          Math.min(o.roll, was[0] - o.A.k * (dot(u, o.t1) - (o.D?.v ?? 0))),
        );
        let f2 = was[1] - o.C.k * dot(u, o.t2);
        const l = Math.hypot(f1, f2);
        if (l > most) {
          f1 *= most / l;
          f2 *= most / l;
        }
        kick(o.t1, o.A, f1 - was[0]);
        kick(o.t2, o.C, f2 - was[1]);
        o.x.grip = [f1, f2];
      }
      for (const o of on) {
        const away = dot(speed(o.r, o.g), o.n);
        const old = o.x.push;
        let p = old;
        const k =
          springs.get(o) ??
          (o.x.wheel ? tire : o.gives && rises(o.n) ? back : leg);
        const springy = () =>
          Math.min(
            o.most,
            old -
              o.N.k * k.soft * (away + k.rate * (o.s - o.off + SLOP)) -
              k.fade * old,
          );
        // (as it was when the step began: what its travel has left over is judged before anything stops it)
        if (o.gives && o.s0 > -o.gives) {
          // A leg gives way like a spring with its damper, so the others come down before it has thrown the ship over.
          if (!out) continue;
          p = o.s > o.droop && !o.lands ? 0 : springy();
        } else if (out && o.s > 0) p -= o.N.k * (away + o.s / h);
        else if (out) {
          p -=
            o.N.k *
              hard.soft *
              (away +
                Math.max(-OUT, hard.rate * Math.min(0, o.s + SLOP + o.gives))) +
            hard.fade * old;
          if (o.gives) p = Math.max(p, springy()); // pressed in all the way: the spring still pushes, or it would stay there
        } else if (old > 0) p -= o.N.k * away; // only what it has met: the rest is for the next step
        o.x.push = Math.max(0, p);
        kick(o.n, o.N, o.x.push - old);
      }
    };
    return {
      solve: round,
      // The ship is moved here; the rounds after it take out the pushing, so that none of it is left as speed.
      move: () => {
        const q0 = b.q;
        const wm = len(b.w);
        b.com = add(b.com, scale(b.v, h));
        if (wm > 1e-12)
          b.q = qNorm(qmul(qAxisAngle(scale(b.w, 1 / wm), wm * h), q0));
        for (const o of on) o.s += dot(speed(o.r, o.g), o.n) * h;
      },
      done: () => {
        this.left = b.v;
        let most = 0;
        for (const o of on) {
          // Bearing more at its stop than it can: were it to give, what is on it would go on that much faster. (The blow that
          // brought it there is counted by its speed: the solver stops that with whichever leg comes first.)
          if (o.x.strut)
            o.x.past = o.hits
              ? o.past
              : -o.gives < o.s0
                ? 0
                : Math.max(
                    0,
                    o.x.past + (o.x.push - o.most) / Math.max(o.kg, o.N.k),
                  );
          if (!o.x.wheel && !o.x.leg && o.x.push > most) {
            const v = len(over(o.r, o.g, o.n));
            most = o.x.push;
            this.scrapes = v > SLIDES ? { r: o.r, n: o.n, speed: v } : null;
          }
          this.force = add(
            this.force,
            scale(
              add(
                scale(o.n, o.x.push),
                add(scale(o.t1, o.x.grip[0]), scale(o.t2, o.x.grip[1])),
              ),
              1 / h,
            ),
          );
          if (o.x.wheel)
            this.wheels.set(o.x.part, {
              on: o.x.push > 0,
              push: o.x.grip[0] / h,
            });
        }
        this.touching = on.some((o) => o.x.push > 0);
      },
    };
  }

  /** Its weight falls between the points that bear it: standing, not leaning. down: the way it is pulled. */
  stands(
    b: Rigid,
    com: Vec3,
    down: Vec3,
    /** and where it bears on other ships, from its center of mass */ also: Vec3[] = [],
  ): boolean {
    const g = norm(down);
    const e1 = norm(cross(Math.abs(g[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], g));
    const e2 = cross(g, e1);
    const at = [
      ...this.spots
        .filter((x) => x.s < 0.03)
        .map((x) => qRotate(b.q, sub(x.c, com))),
      ...also,
    ]
      .map((r) => {
        return Math.atan2(dot(r, e2), dot(r, e1));
      })
      .sort((x, y) => x - y);
    // All round it: no gap of half a turn or more.
    return (
      at.length > 2 &&
      at.every(
        (x, i) =>
          (i + 1 < at.length ? at[i + 1] : at[0] + 2 * Math.PI) - x <
          Math.PI - 0.01,
      )
    );
  }
}
