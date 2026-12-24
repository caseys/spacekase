import { groundHeight } from "../terrain/height";
import { folds, footOf, partDef, stacks } from "../vessel/catalog";
import { orient, type Compiled } from "../vessel/craft";
import { fixedToWorld, poleOf, worldToFixed } from "./axis";
import { spin as turnAt, type Body } from "./bodies";
import { siteOn } from "../terrain/sites";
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
        all.push({
          c: orientFoot(def, r.part),
          leg: true,
          gives: footOf(partDef(def.parts[r.part].def)).travel,
          part: r.part,
        });
      }
    }
  }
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
      });
    }
  }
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
const orientFoot = (def: Compiled, i: number) => {
  const p = def.parts[i];
  return add(p.pos, orient(p, footOf(partDef(p.def)).at));
};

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
}

const GRIP = 0.9; // friction of feet and hull on any ground
const SLOP = 0.01; // m a point rests in the ground
const OUT = 1; // m/s, the fastest a point is pushed out of the ground
const SAG = 0.075; // m a wheel's suspension is pressed in standing still, in any gravity: so that all of them bear, on a small moon too
const LEG_HZ = 2.5; // how springy a leg is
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
  /** Each wheel, by part: whether it bears, and the push along the way it rolls, N. */
  readonly wheels = new Map<number, { on: boolean; push: number }>();

  /** A new shape: staged, broken, or legs out. com: craft space. */
  shape(points: Touch[], com: Vec3) {
    this.spots = points.map((t) => ({
      ...t,
      from: null,
      p0: [0, 0, 0],
      n: [0, 1, 0],
      s: Infinity,
      push: 0,
      grip: [0, 0],
    }));
    this.reach = Math.max(0, ...points.map((t) => len(sub(t.c, com))));
    this.clear = Infinity;
    this.touching = false;
  }
  /** How far each leg is pressed in, m, by part. */
  pressed(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const x of this.spots) {
      if ((x.leg || x.wheel) && x.s < -SLOP)
        out[x.part] = Math.round((-x.s - SLOP) * 1000) / 1000;
    }
    return out;
  }
  /** Far from the ground: nothing is kept. */
  leave() {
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

  /**
   * One step of h seconds: forces are in v and w already; moves the ship and leaves it with the speeds it has after.
   * spin: the ground's own turning, rad/s about +Y. met: told each point that comes against the ground, and how fast
   * (into it, along it, m/s). It answers null (it holds), or that it breaks off, taking this much of the speed with it, m/s;
   * Infinity ends the step there.
   */
  step(
    B: Body,
    t: number,
    b: Rigid,
    com: Vec3,
    spin: number,
    h: number,
    drives: ReadonlyMap<number, Drive> | null,
    met: (t: Touch, into: number, along: number, n: Vec3) => number | null,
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
    met: (t: Touch, into: number, along: number, n: Vec3) => number | null,
  ): Session | null {
    this.look(B, t, b, com);
    const a = turnAt(B, t);
    this.touching = false;
    this.force = [0, 0, 0];
    this.wheels.clear();
    const inv: Quat = [-b.q[0], -b.q[1], -b.q[2], b.q[3]];
    const turn: Vec3 = scale(poleOf(B), spin);
    const swing = (t: Vec3): Vec3 => {
      const l = qRotate(inv, t);
      return qRotate(b.q, [l[0] / b.I[0], l[1] / b.I[1], l[2] / b.I[2]]);
    };
    const speed = (r: Vec3, g: Vec3): Vec3 => sub(add(b.v, cross(b.w, r)), g);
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
          mu: GRIP * (x.wheel ? x.wheel.tire.grip * (D?.grip ?? 1) : 1),
          roll: rolls ? (D ? D.most * h : 0) : Infinity,
          gives: x.wheel ? x.wheel.tire.travel : (x.gives ?? 0),
          N: give(n),
          A: give(t1),
          C: give(t2),
          s: x.s,
        },
      ];
    });
    const kick = (way: Vec3, e: { j: Vec3 }, p: number) => {
      b.v = add(b.v, scale(way, p / b.m));
      b.w = add(b.w, scale(e.j, p));
    };
    const gone = new Set<Spot>();
    for (const o of on) {
      const u = speed(o.r, o.g);
      const into = -dot(u, o.n);
      if (o.s - into * h >= 0) continue;
      const took = met(o.x, into, len(add(u, scale(o.n, into))), o.n);
      if (took === null) continue;
      if (took === Infinity) return null;
      gone.add(o.x);
      kick(o.n, o.N, o.N.k * Math.max(0, Math.min(into, took)));
    }
    if (gone.size) on = on.filter((o) => !gone.has(o.x));
    for (const o of on) {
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
    const tire = spring(
      Math.max(
        0.25,
        Math.min(
          1.8,
          Math.sqrt(B.mu / (B.radius * B.radius) / SAG) / (2 * Math.PI),
        ),
      ),
      0.9,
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
        const k = o.x.wheel ? tire : leg;
        const springy = () =>
          old - o.N.k * k.soft * (away + k.rate * (o.s + SLOP)) - k.fade * old;
        if (o.gives && o.s > -o.gives) {
          // A leg gives way like a spring with its damper, so the others come down before it has thrown the ship over.
          if (!out) continue;
          p = o.s > 0 ? 0 : springy();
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
        for (const o of on) {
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
