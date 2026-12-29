import { plainly } from "../vessel/breaking";
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { qAbout, spinVec, turnedAbout, atBody, qBodyTurn } from "./axis";
import { dragOf } from "./aero";
import { density, spin, surfaceVelocity, type Body } from "./bodies";
import { Contact, farUp, type Session } from "./contact";
import type { Body3, NearShip } from "./crowd";
import {
  gap,
  touches,
  type Gap,
  type Hull,
  type Shape,
  type Spot,
} from "./hull";
import { limitOf, shatters } from "./impact";
import { propagate } from "./kepler";
import { massProps, type MassItem } from "./massprops";
import type { Piece, Snapshot } from "./protocol";
import { FUSE } from "./boom";
import { FUMES } from "./limits";
import {
  Quat,
  Vec3,
  add,
  cross,
  dot,
  len,
  norm,
  qNorm,
  qAxisAngle,
  qRotate,
  qmul,
  scale,
  sub,
} from "./vec";

/**
 * Loose pieces: parts torn off a ship (collide-everything-plan.md). Each is a solid body in the crowd's solver: hit by
 * and hitting the flown ship, and the ground, by its mass. They are kept to a few (the caps), come to rest as litter
 * that nothing moves but a hard touch, and go when nobody is near. Depth one: a piece stays whole or goes to chaff whole.
 */

/** J: the floor above. */
const FLOOR = 500;
/** s after it came off that a piece does no harm: the blow that tore it off has done its work. */
const FRESH = 1;
/** kg: under this a part is chaff from the start, not a piece. */
const MIN_KG = 5;
/** m/s a piece leaves the ship with, away from its middle. */
const KICK = 1;
/** s at rest on the ground before a piece is litter, and m/s it must be slower than. */
const SLEEP = 1;
const SLOW = 0.05;
/** Litter that old, and this far (m) from every ship, is retired to a picture. */
const RETIRE_AFTER = 60;
const RETIRE_AWAY = 200;
/** m between two ships within which they are simulated together (as crowd.ts), and m/s under which two drift as one. */
const ENGAGE = 3;
const DRIFT = 0.02;
const MARGIN = 0.05;
/** m/s: a touch litter feels. */
const WAKES = 0.03;
/** m from every ship beyond which a piece is forgotten. */
const FORGET_AWAY = 2000;

/** A loose piece as the solver moves it: a ship's Body3, with what only a piece has. */
export interface Piece3 extends Body3 {
  loose: true;
  id: number;
  /** As the solver asks of a ship: who, and that it is one's own (so it damages and is damaged like one's own ships). */
  ship: NearShip;
  parts: number[];
  name: string;
  /** J/kg: past 4 times this, a blow turns it to chaff. */
  limit: number;
  /** The body it flies about (BODIES index). */
  body: number;
  /** What it touches the ground with: the corners of its box. */
  ground: Contact;
  asleep: boolean;
  calm: number;
  /** It lies on something fixed (statics.ts), which lets it sleep as the ground does. */
  onFixed?: boolean;
  /** Litter: when it lay down, and where, in the planet's frame at spin angle a0 (as a landed ship's pose). */
  sleptAt: number;
  r0: Vec3;
  q0: Quat;
  a0: number;
  /** Past the shatter level: turned to chaff after this step. */
  shatter: boolean;
  dead: boolean;
  /** When it came off, s of game time. */
  born: number;
  /** kg of what it goes off with, FUSE after it came off (none: it stays whole). */
  fire?: number;
  /** Clear of everything, in vacuum: not stepped, flown by its orbit from here. */
  coast: { r: Vec3; v: Vec3; w: Vec3; q: Quat; t: number } | null;
  /** The step it last fell in. */
  fellAt: number;
}
export const isLoose = (b: Body3): b is Piece3 => (b as Piece3).loose === true;

/** What breakOff() knows when parts come off. All world vectors are about the planet. */
export interface Spawn {
  def: Compiled;
  stage: number;
  parts: number[];
  /** What the parts weigh, with what they hold (massItems). */
  items: MassItem[];
  /** kg in them of what can go off (boom.ts, volatile). */
  fire?: number;
  /** The ship's hulls (the pieces' are those of its parts). */
  hulls: Hull[];
  /** Where craft-space (0, 0, 0) is in the world, and the ship's attitude. */
  base: Vec3;
  q: Quat;
  /** When, s of game time. */
  t: number;
  /** The ship's middle, velocity and spin (world axes). */
  com: Vec3;
  v: Vec3;
  w: Vec3;
}

const turned = (q: Quat, w: Vec3, h: number): Quat => {
  const wm = len(w);
  return wm > 1e-12 ? qNorm(qmul(qAxisAngle(scale(w, 1 / wm), wm * h), q)) : q;
};

export class Loose {
  /**
   * The same on every device: what the sim does never depends on graphics. solid: awake pieces in the solver, all owners;
   * litter: pieces at rest; pairs and points: the GJK pairs and contact points a step may spend on pieces.
   */
  readonly caps = { solid: 16, litter: 32, pairs: 96, points: 64 };
  private list: Piece3[] = [];
  private next = 1;
  private out: NonNullable<Snapshot["gone"]> = [];
  /** Litter that fell asleep or woke since the last report: listed again. */
  private told = new Set<Piece3>();

  /** Wall time of Crowd.step while pieces are about: one line every 5 s (a printed count, not a limit). */
  private timing = { n: 0, sum: 0, max: 0, at: 0 };
  private timed(ms: number) {
    if (!this.list.length) return;
    const k = this.timing;
    k.n++;
    k.sum += ms;
    k.max = Math.max(k.max, ms);
    const now = performance.now();
    if (!k.at) k.at = now;
    if (now - k.at < 5000) return;
    console.log(
      `Crowd.step: ${(k.sum / k.n).toFixed(2)} ms mean, ${k.max.toFixed(2)} ms worst over ${k.n} steps; ${this.list.length} loose pieces, ${this.spent.pairs} pairs and ${this.spent.points} points in the last`,
    );
    this.timing = { n: 0, sum: 0, max: 0, at: now };
  }
  /** A blow of E joules with a loose piece on either side, under the floor: it pushes and does nothing else (no damage, no event, no sound). */
  quiet(a: Body3, b: Body3, E: number) {
    return (isLoose(a) || isLoose(b)) && E < FLOOR;
  }
  /** One of them has only just come off, among what it came off: they pass through each other. The ground and what is built still stop it. */
  passes(a: Body3, b: Body3, t: number) {
    const fresh = (x: Body3) => isLoose(x) && t - x.born < FRESH;
    return !!a.invM && !!b.invM && (fresh(a) || fresh(b));
  }
  /** What a step has spent on pieces: GJK pairs and contact points, against the caps. */
  private spent = { pairs: 0, points: 0 };
  /** The contacts are to be found again in this step: counted anew. */
  again() {
    this.spent = { pairs: 0, points: 0 };
  }
  /** How far apart two hulls are: past the cap on pairs with a piece, as two balls. */
  gapOf(a: Body3, b: Body3, A: Shape, B: Shape): Gap & { ball: boolean } {
    const ball =
      (isLoose(a) || isLoose(b)) && ++this.spent.pairs > this.caps.pairs;
    return Object.assign(ball ? across(A, B) : gap(A, B), { ball });
  }
  /** Where they touch: past the cap on points with a piece, the first of them only. */
  spots(
    a: Body3,
    b: Body3,
    A: Shape,
    B: Shape,
    g: Gap & { ball: boolean },
  ): Spot[] {
    const all = g.ball
      ? [{ p: scale(add(g.a, g.b), 0.5), d: g.d }]
      : touches(A, B, g);
    if (!isLoose(a) && !isLoose(b)) return all;
    const room = Math.max(0, this.caps.points - this.spent.points);
    this.spent.points += Math.min(all.length, room);
    return all.slice(0, room);
  }
  /** Pieces held, awake or at rest. */
  get count() {
    return this.list.length;
  }
  /** Some piece is awake and being stepped: time cannot skip. */
  get busy() {
    return this.list.some((p) => !p.asleep && !p.coast && !p.dead);
  }
  clear() {
    this.list = [];
    this.sessions.clear();
    this.out = [];
    this.told.clear();
  }

  /** The pieces to step on this body: awake and not coasting. */
  awake(body: number): Piece3[] {
    this.sweep();
    return this.list.filter(
      (p) => !p.asleep && !p.coast && !p.dead && p.body === body,
    );
  }
  /** Litter and coasting pieces, which do not move by themselves. */
  resting(body: number): Piece3[] {
    return this.list.filter(
      (p) => (p.asleep || p.coast) && !p.dead && p.body === body,
    );
  }
  private sweep() {
    if (this.list.some((p) => p.dead))
      this.list = this.list.filter((p) => !p.dead);
  }
  private solid() {
    return this.list.filter((p) => !p.asleep && !p.dead);
  }
  /** Every piece on this body where it is at t, litter and coasting ones too: for what only asks (Crowd.solidAt). */
  at(B: Body, t: number): Piece3[] {
    return this.list.filter((p) => {
      if (p.dead || p.body !== B.id) return false;
      if (p.asleep) this.place(p, B, t);
      else if (p.coast) this.coasting(p, B, t);
      return true;
    });
  }

  /** Make a piece of parts that have just come off. Returns its id, or -1 if it is chaff (too small, or put out by the cap). */
  make(s: Spawn, bodyId: number): number {
    const mp = massProps(s.items);
    const id = this.next++;
    const set = new Set(s.parts);
    const mine = s.hulls.filter((h) => set.has(h.part));
    const pts = mine.flatMap((h) => h.pts);
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const p of pts)
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], p[i]);
        hi[i] = Math.max(hi[i], p[i]);
      }
    if (!pts.length) {
      // No hulls told yet: a small box where the heaviest part stands.
      const q = s.def.parts[s.parts[0]].pos;
      for (let i = 0; i < 3; i++) {
        lo[i] = q[i] - 0.3;
        hi[i] = q[i] + 0.3;
      }
    }
    const corners: Vec3[] = [];
    for (const x of [lo[0], hi[0]])
      for (const y of [lo[1], hi[1]])
        for (const z of [lo[2], hi[2]]) corners.push([x, y, z]);
    const heavy = s.parts.reduce((a, b) =>
      partDef(s.def.parts[b].def).mass > partDef(s.def.parts[a].def).mass
        ? b
        : a,
    );
    const size = sub(hi, lo);
    // A box's own moments, as the least a piece turns with.
    const box = (a: number, b: number): number => (mp.m * (a * a + b * b)) / 12;
    const I: Vec3 = [
      Math.max(mp.I[0], box(size[1], size[2]), 0.01),
      Math.max(mp.I[1], box(size[0], size[2]), 0.01),
      Math.max(mp.I[2], box(size[0], size[1]), 0.01),
    ];
    const com = add(s.base, qRotate(s.q, mp.com));
    const out = norm(sub(com, s.com));
    const away: Vec3 = out.every(Number.isFinite) ? out : [1, 0, 0];
    const v = add(add(s.v, cross(s.w, sub(com, s.com))), scale(away, KICK));
    const hull: Hull = { part: heavy, pts: corners };
    const ground = new Contact();
    ground.shape(
      corners.map((c) => ({ c, leg: false, part: heavy })),
      mp.com,
    );
    const p: Piece3 = {
      loose: true,
      id,
      ship: {
        id: `p${id}`,
        name: `a torn-off ${plainly(partDef(s.def.parts[heavy].def).name).toLowerCase()}`,
        how: "mine",
      } as NearShip,
      parts: [...s.parts],
      name: partDef(s.def.parts[heavy].def).name.toLowerCase(),
      limit: limitOf(s.def, s.stage, heavy),
      body: bodyId,
      ground,
      asleep: false,
      calm: 0,
      sleptAt: 0,
      r0: com,
      q0: s.q,
      a0: 0,
      shatter: false,
      dead: false,
      born: s.t,
      ...(s.fire! > FUMES && { fire: s.fire }),
      coast: null,
      fellAt: NaN,
      com,
      v,
      w: [...s.w],
      q: s.q,
      invM: 1 / Math.max(mp.m, 0.001),
      I,
      m: mp.m,
      mid: mp.com,
      hulls: [hull],
      radius: corners.reduce((m, c) => Math.max(m, len(sub(c, mp.com))), 0),
      on: () => true,
    };
    if (mp.m < MIN_KG) {
      this.out.push({ id, chaff: true, last: this.pose(p) });
      return -1;
    }
    // Over the cap: the lightest, oldest solid piece (this one too) turns to chaff.
    const held = this.solid();
    if (held.length >= this.caps.solid) {
      const worst = lightest([...held, p]);
      this.chaff(worst);
      if (worst === p) return -1;
    }
    this.list.push(p);
    return id;
  }

  /** A piece turns to chaff whole. */
  chaff(p: Piece3) {
    if (p.dead) return;
    p.dead = true;
    this.out.push({ id: p.id, chaff: true, last: this.pose(p) });
  }
  /** A blow of this speed (weighed by the masses, as blow() takes it): whole, or past the shatter level and gone to chaff. */
  struck(p: Piece3, speed: number): boolean {
    if (!shatters(0.5 * speed * speed, p.limit)) return false;
    this.chaff(p);
    return true;
  }
  private forget(p: Piece3, pic: boolean) {
    if (p.dead) return;
    p.dead = true;
    this.out.push({
      id: p.id,
      chaff: false,
      ...(pic ? { last: this.pose(p) } : {}),
    });
  }
  /** Time warp past what is stepped: everything that is not coasting is a picture now. */
  hurry() {
    for (const p of this.list) if (!p.coast) this.forget(p, true);
    this.sweep();
  }

  private sessions = new Map<Piece3, Session>();
  /** Counts the steps (each begins with near), so that a piece falls once in one. */
  private stamp = 0;
  /** Gravity and drag on the awake pieces (each once in a step), and the ground sessions of those that stand on it. */
  fall(pieces: Piece3[], B: Body, t: number, h: number, turn: Vec3): Session[] {
    const out: Session[] = [];
    for (const p of pieces) {
      if (p.asleep || p.dead || p.fellAt === this.stamp) continue;
      p.fellAt = this.stamp;
      const s = this.fallOne(p, B, t, h, turn);
      if (s) {
        out.push(s);
        this.sessions.set(p, s);
      } else this.sessions.delete(p);
    }
    return out;
  }
  /** Move them: by their ground session, else on their own. */
  move(pieces: Piece3[], h: number) {
    for (const p of pieces) {
      if (p.asleep || p.dead) continue;
      const s = this.sessions.get(p);
      if (s) s.move();
      else {
        p.com = add(p.com, scale(p.v, h));
        p.q = turned(p.q, p.w, h);
      }
    }
  }
  /** Gravity and drag on a piece for h s, and what it stands on: the ground's session (null: clear of it). */
  private fallOne(
    p: Piece3,
    B: Body,
    t: number,
    h: number,
    turn: Vec3,
  ): Session | null {
    const l = len(p.com);
    const alt = l - B.radius;
    let a = scale(p.com, -B.mu / (l * l * l));
    const rho = B.atmosphere && alt < B.atmosphere.top ? density(B, alt) : 0;
    if (rho > 0) {
      const rel = sub(p.v, surfaceVelocity(B, p.com));
      // A ball of its size, a drag of 1: the area a box shows, about.
      const area = 0.5 * Math.PI * p.radius * p.radius;
      a = sub(
        a,
        scale(
          rel,
          Math.min(1 / h, dragOf(B, alt, len(rel), area, null, { rho }) / p.m),
        ),
      );
    }
    p.v = add(p.v, scale(a, h));
    if (farUp(B, t, p)) {
      p.ground.leave();
      return null;
    }
    return p.ground.begin(
      B,
      t,
      p,
      p.mid,
      len(turn),
      h,
      null,
      (_point, into, along) => {
        // The ground is hard: a piece takes it as a blow of that speed on its own mass.
        const speed = Math.hypot(into, along / 2);
        if (shatters(0.5 * speed * speed, p.limit)) p.shatter = true;
        return null;
      },
    );
  }

  /** Litter turns with the planet: put it where it is at t. */
  place(p: Piece3, B: Body, t: number) {
    const a = spin(B, t) - p.a0;
    p.q = qmul(qAbout(B, a), p.q0);
    p.com = turnedAbout(B, p.r0, a);
    p.v = surfaceVelocity(B, p.com);
    p.w = spinVec(B);
  }
  /** A coasting piece, where its orbit has it at t (not stepped, so only when it is looked at). */
  coasting(p: Piece3, B: Body, t: number) {
    const c = p.coast!;
    const at = propagate(c.r, c.v, t - c.t, B.mu);
    p.com = at.r;
    p.v = at.v;
    p.q = turned(c.q, c.w, t - c.t);
  }
  /** Lies down: at rest on the ground it is litter, moved by nothing. */
  private lie(p: Piece3, B: Body, t: number) {
    p.asleep = true;
    p.sleptAt = t;
    p.a0 = spin(B, t);
    p.r0 = p.com;
    p.q0 = p.q;
    p.invM = 0;
    p.v = surfaceVelocity(B, p.com);
    p.w = spinVec(B);
    p.calm = 0;
    p.ground.leave();
    this.told.add(p);
    // Litter over its cap: the oldest goes.
    const lit = this.list.filter((x) => x.asleep && !x.dead);
    if (lit.length > this.caps.litter) {
      const old = lit.reduce((a, b) => (b.sleptAt < a.sleptAt ? b : a));
      this.forget(old, true);
    }
  }
  /**
   * Litter is hit hard enough to move again (the solver found it struck). Always: left asleep it would be a wall of
   * endless mass. Over the cap the lightest of the others turns to chaff.
   */
  wake(p: Piece3) {
    if (!p.asleep || p.dead) return;
    const held = this.solid();
    if (held.length && held.length >= this.caps.solid)
      this.chaff(lightest(held));
    p.asleep = false;
    p.invM = 1 / p.m;
    p.calm = 0;
    this.told.add(p);
  }

  /** Litter that something moving touches hard enough wakes, as a ship at rest does. True (or woke already): some did, and the touches are to be found again. */
  wakes(
    points: { a: Body3; b: Body3; ra: Vec3; rb: Vec3; n: Vec3; d: number }[],
    pieces: Piece3[],
    h: number,
    woke = false,
  ): boolean {
    const at = (b: Body3, r: Vec3) => add(b.v, cross(b.w, r));
    for (const c of points) {
      for (const l of pieces) {
        if ((c.a !== l && c.b !== l) || !l.asleep) continue;
        const other = c.a === l ? c.b : c.a;
        const rel = sub(at(c.a, c.ra), at(c.b, c.rb));
        const closing = -dot(rel, c.n);
        const sliding = len(add(rel, scale(c.n, closing)));
        if (c.d > MARGIN + Math.max(0, closing) * h) continue;
        if (other.invM && (closing > WAKES || sliding > 0.1)) {
          this.wake(l);
          woke = true;
        }
      }
    }
    return woke;
  }
  /**
   * The pieces to take part in a step: those awake, and litter or coasting pieces near enough to something to be met.
   * A coasting piece that something has come up to is awake again. anchors: the flown ship and the others. Starts a step's count against the caps.
   */
  near(B: Body, t: number, anchors: Body3[]): Piece3[] {
    this.stamp++;
    this.spent = { pairs: 0, points: 0 };
    const awake = this.awake(B.id);
    const out = [...awake];
    anchors = [...anchors, ...awake];
    for (const p of this.resting(B.id)) {
      if (p.asleep) this.place(p, B, t);
      else this.coasting(p, B, t);
      const near = anchors.some(
        (a) =>
          len(sub(a.com, p.com)) <
          a.radius + p.radius + (p.asleep ? 100 : ENGAGE),
      );
      if (!near) continue;
      if (!p.asleep) this.rejoin(p, B, t);
      out.push(p);
    }
    return out;
  }
  /**
   * s until the flown ship (me: its middle and speed at s) comes within reach of litter or a coasting piece, at most
   * first; as Crowd.meets. hurried (warping): a coasting piece that would be met is forgotten, a picture on its path.
   */
  meets(
    B: Body,
    t: number,
    first: number,
    radius: number,
    me: (s: number) => { com: Vec3; v: Vec3 },
    moving: boolean,
    hurried: boolean,
  ): number {
    for (const x of this.resting(B.id)) {
      let s = 0;
      for (let i = 0; i < 2000 && s < first; i++) {
        if (x.asleep) this.place(x, B, t + s);
        else this.coasting(x, B, t + s);
        const a = me(s);
        const d = len(sub(a.com, x.com)) - radius - x.radius - ENGAGE;
        const u = len(sub(a.v, x.v));
        if (d <= 0) {
          if (!moving && x.asleep && u < DRIFT) break;
          if (hurried && x.coast) {
            this.forget(x, true);
            break;
          }
          first = s;
          break;
        }
        // Nothing pulls them together faster than the tide over the distance between them (and thrust, near at hand).
        const A =
          ((3 * B.mu) / len(a.com) ** 3) * (d + radius + x.radius + ENGAGE) +
          (moving ? 30 : 0.001);
        s += Math.max(
          0.005,
          Math.min(60, (-u + Math.sqrt(u * u + 2 * A * d)) / A),
        );
      }
    }
    return first;
  }

  /** The end of a step that began at wall time t0: see what became of the pieces (after), and time it. Those that went off just now. */
  finish(
    pieces: Piece3[],
    B: Body,
    t: number,
    h: number,
    points: { a: Body3; b: Body3; p: number }[],
    ships: Body3[],
    t0: number,
  ) {
    const off = this.after(B, t, h, points, ships);
    this.timed(performance.now() - t0);
    return off;
  }
  /**
   * After a step: pieces that were flagged shatter go to chaff; those at rest lie down; those clear of everything in
   * vacuum coast; those far from every ship are put away. ships: the flown one and the others moved or linked here.
   */
  private after(
    B: Body,
    t: number,
    h: number,
    points: { a: Body3; b: Body3; p: number }[],
    ships: Body3[],
  ) {
    const bearing = new Set<Body3>();
    for (const c of points)
      if (c.p > 0) {
        bearing.add(c.a);
        bearing.add(c.b);
      }
    const off: Piece3[] = [];
    if (!this.list.length) return off;
    // The ships that count: the flown one's, and those moved or linked here (not a far player's).
    const near = ships
      .filter((x) => (x as { ship?: NearShip }).ship?.how !== "other")
      .map((x) => x.com);
    for (const p of this.list) {
      if (p.dead || p.body !== B.id) continue;
      if (p.shatter) {
        this.chaff(p);
        continue;
      }
      if (p.fire && t - p.born >= FUSE) {
        const last = this.pose(p);
        this.out.push({ id: p.id, chaff: true, bang: p.fire, last });
        p.dead = true;
        off.push(p);
        continue;
      }
      if (p.asleep) {
        const far = this.far(p, near);
        if (t - p.sleptAt > RETIRE_AFTER && far > RETIRE_AWAY)
          this.forget(p, true);
        else if (far > FORGET_AWAY) this.forget(p, false);
        continue;
      }
      if (p.coast) continue;
      const far = this.far(p, near);
      if (far > FORGET_AWAY) {
        this.forget(p, false);
        continue;
      }
      const slow =
        (p.ground.touching || p.onFixed) &&
        len(sub(p.v, surfaceVelocity(B, p.com))) +
          len(sub(p.w, spinVec(B))) * p.radius <
          SLOW;
      p.calm = slow ? p.calm + h : 0;
      if (p.calm > SLEEP) {
        this.lie(p, B, t);
        continue;
      }
      if (
        len(p.com) - B.radius > B.railsFloor &&
        !p.ground.touching &&
        !bearing.has(p) &&
        this.list.every(
          (o) =>
            o === p ||
            o.dead ||
            len(sub(o.com, p.com)) > o.radius + p.radius + 12,
        ) &&
        ships.every((o) => len(sub(o.com, p.com)) > o.radius + p.radius + 12)
      ) {
        p.coast = { r: p.com, v: p.v, w: p.w, q: p.q, t };
      }
    }
    this.sweep();
    return off;
  }
  private far(p: Piece3, ships: Vec3[]) {
    let least = Infinity;
    for (const s of ships) least = Math.min(least, len(sub(s, p.com)));
    return least;
  }
  /** A coasting piece comes near a ship: it is stepped again from where its orbit has it. */
  rejoin(p: Piece3, B: Body, t: number) {
    if (!p.coast) return;
    this.coasting(p, B, t);
    p.w = p.coast.w;
    p.coast = null;
    p.calm = 0;
  }

  private pose(p: Piece3): Piece {
    return {
      id: p.id,
      parts: p.parts,
      mass: p.m,
      mid: p.mid,
      r: p.com,
      q: p.q,
      v: p.v,
      w: p.w,
      asleep: p.asleep,
    };
  }
  /** After every step, told to the page or not: those left behind at another world are forgotten, and those that coast are where their orbit has them. */
  tidy(B: Body, t: number) {
    for (const p of this.list) {
      if (p.dead) continue;
      if (p.body !== B.id) this.forget(p, false);
      else if (p.coast && !p.asleep) this.coasting(p, B, t);
    }
    this.sweep();
  }
  /** For the snapshot: awake pieces always, litter where it changed, and what has gone since last asked. */
  report(
    B: Body,
    t: number,
  ): {
    pieces?: Piece[];
    gone?: Snapshot["gone"];
  } {
    const pieces: Piece[] = [];
    this.tidy(B, t);
    for (const p of this.list) {
      if (p.asleep) {
        if (!this.told.has(p)) continue;
        this.place(p, B, t);
        pieces.push({
          ...this.pose(p),
          pf: atBody(B, t, p.com),
          qpf: qmul(qBodyTurn(B, spin(B, t)), p.q),
        });
        continue;
      }
      pieces.push(this.pose(p));
    }
    this.told.clear();
    const gone = this.out;
    this.out = [];
    return {
      ...(pieces.length ? { pieces } : {}),
      ...(gone.length ? { gone } : {}),
    };
  }
}

/** The lightest, and of those the oldest: the one the cap puts out. */
const lightest = (of: Piece3[]) =>
  of.reduce((a, b) => (b.m < a.m || (b.m === a.m && b.id < a.id) ? b : a));

/** Two pieces taken as balls: when there is no room for their hulls. */
export const across = (A: Shape, B: Shape): Gap => {
  const d = sub(A.c, B.c);
  const l = len(d);
  const n: Vec3 = l > 1e-9 ? scale(d, 1 / l) : [0, 1, 0];
  return {
    d: l - A.r - B.r,
    n,
    a: sub(A.c, scale(n, A.r)),
    b: add(B.c, scale(n, B.r)),
  };
};
