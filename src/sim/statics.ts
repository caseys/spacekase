import type { Compiled } from "../vessel/craft";
import { MAX_HEIGHT } from "../terrain/height";
import { sitesOn } from "../terrain/sites";
import { atBody, atWorld, qAtWorld, spinVec } from "./axis";
import { surfaceVelocity, type Body } from "./bodies";
import type { Body3, NearShip } from "./crowd";
import { gap, shapeOf, type Hull, type Shape } from "./hull";
import { isLoose } from "./loose";
import {
  Pad,
  Town,
  buildingBlocks,
  towerRooms,
  type Block,
} from "./surroundings";
import { Vec3, add, cross, dot, len, norm, qRotate, scale, sub } from "./vec";

/**
 * What stands fixed on the ground, solid to ships and loose pieces (collide-everything-plan.md): buildings, the tower,
 * city blocks. The crowd reads them through this.
 */

/**
 * One of them as the solver takes it. invM 0: nothing moves or damages it. com, q: where it is at the step's time; v:
 * the ground's there (surfaceVelocity); w: spinVec; m any finite number, I [1, 1, 1]; on: () => true.
 */
export interface Fixed extends Body3 {
  invM: 0;
  /**
   * id: its own for as long as it stands (what is measured between pairs is kept by it), no spaces or slashes. name: as
   * in "Bumped into …". how: "mine", so that running into it damages as one's own ships do.
   */
  ship: Pick<NearShip, "id" | "name"> & { how: "mine" };
}

/** The most met at once, the nearest first. */
const MOST = 32;
/** m from a ship's hull within which a box takes part, and more by 0.05 s of its speed. */
const MARGIN = 2;
/** m from its ball at which the flown ship is near one; m/s, slower than which against the ground it rests. */
const ENGAGE = 1;
const DRIFT = 0.02;
/** m over the highest ground that anything stands to. */
const OVER = 200;
/** m: with nothing listed, there is nothing nearer than this. */
const CLEAR = 100;

/** A block ready to be measured: its middle and the box about it in its own axes (planet's frame), and it as a body. */
interface Still {
  at: Vec3;
  axes: [Vec3, Vec3, Vec3];
  half: Vec3;
  r: number;
  shape: Shape;
  body: Fixed;
}

/** m from p (planet's frame) to the box about it, 0 inside. */
function away(s: Still, p: Vec3): number {
  const d = sub(p, s.at);
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    const o = Math.max(0, Math.abs(dot(d, s.axes[i])) - s.half[i]);
    sum += o * o;
  }
  return Math.sqrt(sum);
}

const local = new WeakMap<Hull, Shape>();
const shapeIn = (h: Hull) => {
  let l = local.get(h);
  if (!l) local.set(h, (l = shapeOf(h.part, h.pts)));
  return l;
};
/**
 * A ship's pieces by the handful as they come, each handful in a ball (the ship's own axes): a box further than the
 * margin from the ball is as far from every piece in it, and none of them is placed or measured.
 */
interface Bunch {
  c: Vec3;
  r: number;
  from: number;
  to: number;
}
const BUNCH = 8;
const bunched = new WeakMap<Hull[], Bunch[]>();
function bunches(hulls: Hull[]): Bunch[] {
  let l = bunched.get(hulls);
  if (l) return l;
  l = [];
  for (let from = 0; from < hulls.length; from += BUNCH) {
    const of = hulls.slice(from, from + BUNCH).map(shapeIn);
    const c = scale(
      of.reduce((m, x) => add(m, x.c), [0, 0, 0] as Vec3),
      1 / of.length,
    );
    const r = Math.max(...of.map((x) => len(sub(x.c, c)) + x.r));
    l.push({ c, r, from, to: from + of.length });
  }
  bunched.set(hulls, l);
  return l;
}
/** m by which a ball is taken to be nearer than reckoned: turning it into place rounds. */
const ROUNDED = 1e-6;

export class Statics {
  private made = new WeakMap<Block, Still>();
  private count = 0;
  private town = new Town();
  private pad: { c: Compiled; pad: Pad } | null = null;

  /** Some box on this body could be met: asked before a flight with no ship or piece about looks ahead at all. */
  may(body: number): boolean {
    return body === 0 || sitesOn(body).length > 0;
  }

  private still(b: Block): Still {
    let s = this.made.get(b);
    if (s) return s;
    const axes: [Vec3, Vec3, Vec3] = [b.x, b.y, norm(cross(b.x, b.y))];
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const p of b.pts)
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], dot(p, axes[i]));
        hi[i] = Math.max(hi[i], dot(p, axes[i]));
      }
    let at: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++)
      at = add(at, scale(axes[i], (lo[i] + hi[i]) / 2));
    const pts = b.pts.map((p) => sub(p, at));
    const half = scale(sub(hi, lo), 0.5);
    const r = len(half);
    s = {
      at,
      axes,
      half,
      r,
      shape: shapeOf(-1, b.pts),
      body: {
        ship: { id: `b${++this.count}`, name: b.name, how: "mine" },
        com: at,
        v: [0, 0, 0],
        w: [0, 0, 0],
        q: [0, 0, 0, 1],
        invM: 0,
        I: [1, 1, 1],
        m: 1,
        mid: [0, 0, 0],
        hulls: [{ part: -1, pts }],
        radius: r,
        on: () => true,
      },
    };
    this.made.set(b, s);
    return s;
  }

  /** Those that could be within reach of p (planet's frame). */
  private *blocks(B: Body, p: Vec3, reach: number) {
    if (len(p) - B.radius > MAX_HEIGHT[B.id] + OVER) return;
    const site = Pad.near(B.id, p);
    if (site) {
      yield* buildingBlocks(site);
      if (this.pad) yield* this.pad.pad.towerBlocks(site);
    }
    if (B.id === 0) yield* this.town.blocks(p, reach);
  }

  /** The towers are built to the flown ship (the only one with its craft on it). */
  private towersFor(me: Body3 | undefined) {
    const c = (me as { def?: Compiled } | undefined)?.def;
    if (c && this.pad?.c !== c) this.pad = { c, pad: new Pad(c) };
  }

  /**
   * Those within reach of something moving, placed at t. anchors: the ships and pieces of this step, some at rest
   * (invM 0), which need none. Don't keep the array.
   */
  near(B: Body, t: number, anchors: Body3[]): readonly Fixed[] {
    this.towersFor(anchors[0]);
    const spin = spinVec(B);
    const found = new Map<Still, number>();
    for (const a of anchors) {
      const piece = isLoose(a) ? a : null;
      if (!a.invM) continue;
      const fast =
        len(sub(a.v, surfaceVelocity(B, a.com))) +
        len(sub(a.w, spin)) * a.radius;
      const margin = MARGIN + 0.05 * fast;
      const p = atBody(B, t, a.com);
      const reach = a.radius + margin;
      const placed = (c: Vec3) =>
        atBody(B, t, add(a.com, qRotate(a.q, sub(c, a.mid))));
      const groups = bunches(a.hulls);
      const balls: Vec3[] = [];
      // (a piece that is off: null)
      const spheres: ({ c: Vec3; r: number } | null)[] = [];
      const under: Still[] = [];
      for (const b of this.blocks(B, p, reach)) {
        const s = this.still(b);
        if (len(sub(p, s.at)) > s.r + reach || away(s, p) > reach) continue;
        let d = Infinity;
        scan: for (let k = 0; k < groups.length; k++) {
          const g = groups[k];
          const least = away(s, (balls[k] ??= placed(g.c))) - g.r - ROUNDED;
          if (least > margin || least >= d) continue;
          for (let i = g.from; i < g.to; i++) {
            let x = spheres[i];
            if (x === undefined) {
              const h = a.hulls[i];
              const l = shapeIn(h);
              x = spheres[i] =
                h.part >= 0 && !a.on(h.part)
                  ? null
                  : { c: placed(l.c), r: l.r };
            }
            if (!x) continue;
            d = Math.min(d, away(s, x.c) - x.r);
            if (d <= 0) break scan;
          }
        }
        if (d > margin) continue;
        found.set(s, Math.min(d, found.get(s) ?? Infinity));
        if (piece && d <= 0.1) under.push(s);
      }
      if (piece) piece.onFixed = on(B, t, piece, under, 0.08);
    }
    let list = [...found];
    if (list.length > MOST)
      list = list.sort((a, b) => a[1] - b[1]).slice(0, MOST);
    const q = qAtWorld(B, t);
    return list.map(([s]) => {
      const x = s.body;
      x.com = atWorld(B, t, s.at);
      x.q = q;
      x.v = surfaceVelocity(B, x.com);
      x.w = spin;
      return x;
    });
  }

  /** Is this ship, at rest, on one of them: has it a box under it to stand on? */
  holds(B: Body, t: number, me: Body3): boolean {
    this.towersFor(me);
    const p = atBody(B, t, me.com);
    const reach = me.radius + 0.5;
    const under = [...this.blocks(B, p, reach)]
      .map((b) => this.still(b))
      .filter((s) => away(s, p) <= reach);
    return on(B, t, me, under, 0.3);
  }

  /** s until the flown ship (me: its middle and speed at t + s) comes within reach of one, at most first; as Crowd.meets. */
  meets(
    B: Body,
    t: number,
    first: number,
    radius: number,
    me: (s: number) => { com: Vec3; v: Vec3 },
    moving: boolean,
  ): number {
    // At rest it has nothing to do with them, however near: not worth walking to one.
    const now = me(0);
    if (!moving && len(sub(now.v, surfaceVelocity(B, now.com))) < DRIFT)
      return first;
    let s = 0;
    for (let i = 0; i < 2000 && s < first; i++) {
      const a = me(s);
      const d = this.gapTo(B, t + s, a.com, radius);
      const u = len(sub(a.v, surfaceVelocity(B, a.com)));
      if (d <= 0) {
        // At rest beside a wall it has nothing to do with it.
        return !moving && u < DRIFT ? first : s;
      }
      const A = moving ? 30 : 0.001 + (3 * B.mu) / len(a.com) ** 2;
      s += Math.max(
        0.005,
        Math.min(60, (-u + Math.sqrt(u * u + 2 * A * d)) / A),
      );
    }
    return first;
  }
  /** m a ball at com has to go before it is near anything, or less. */
  private gapTo(B: Body, t: number, com: Vec3, radius: number): number {
    const high = len(com) - radius - B.radius - MAX_HEIGHT[B.id] - OVER;
    if (high > 0) return high;
    const p = atBody(B, t, com);
    let d = CLEAR;
    const near = (b: Block) => {
      d = Math.min(d, away(this.still(b), p) - radius - ENGAGE);
    };
    const site = Pad.near(B.id, p);
    if (site) {
      buildingBlocks(site).forEach(near);
      towerRooms(site).forEach(near);
    }
    if (B.id === 0)
      this.town.blocks(p, radius + ENGAGE + CLEAR / 4).forEach(near);
    return Math.min(d, B.id === 0 ? CLEAR / 4 : CLEAR);
  }
  /** A new flight: nothing kept. */
  clear() {
    this.made = new WeakMap();
    this.pad = null;
  }
}

/** Is one of these under x, holding it up, within so many m? */
function on(B: Body, t: number, x: Body3, under: Still[], within: number) {
  if (!under.length) return false;
  const up = norm(atBody(B, t, x.com));
  return x.hulls.some((h) => {
    if (h.part >= 0 && !x.on(h.part)) return false;
    const shape = shapeOf(
      h.part,
      h.pts.map((v) => atBody(B, t, add(x.com, qRotate(x.q, sub(v, x.mid))))),
    );
    return under.some((s) => {
      if (away(s, shape.c) > shape.r + within) return false;
      const g = gap(shape, s.shape);
      return g.d < within && dot(g.n, up) > 0.6;
    });
  });
}
