import { massOfShip } from "./shipMass";
import { partDef, folds } from "../vessel/catalog";
import { Domes, SKIN, THROW } from "./dome";
import { breakName, canBreak, foldedAt, isGear } from "../vessel/breaking";
import type { Compiled } from "../vessel/craft";
import { baseOf } from "../vessel/dock";
import { groundHeight } from "../terrain/height";
import { BODIES, density, spin, surfaceVelocity, type Body } from "./bodies";
import { Contact, farUp, outline, type Rigid, type Session } from "./contact";
import { Loose, isLoose } from "./loose";
import { Statics } from "./statics";
import { hitOn, judge, type Hit, type Struck, type Verdict } from "./impact";
import { gap, shapeOf, type Hull, type Shape } from "./hull";
import { poseAt, type Track } from "./idle";
import { propagate } from "./kepler";
import { OneBlow, leaving, stillOn, strike } from "./knock";
import { against } from "./landingLimits";
import { aboard, blastSpeed, bursts, cracks, reach, thrown } from "./boom";
import type { FlightSave } from "./protocol";
import { wheelsOf } from "./wheels";
import {
  Quat,
  Vec3,
  add,
  conj,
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
import { atBody, qAbout, qBodyTurn, spinVec, turnedAbout } from "./axis";

/**
 * The other ships round the one being flown, and what happens when they touch. Ships are
 * solid: a step is never longer than the gap over the closing speed, and what is about to touch is held back by impulses
 * that both feel. A ship that is moved is awake: simulated here until it rests or coasts clear, then handed back.
 */

/**
 * mine: one's own, both move. linked: another player's, played with: it has its mass, but only its owner moves it.
 * other: it stops this end's ship and nothing more.
 */
export type How = "mine" | "linked" | "other";
export interface NearShip {
  id: string;
  name: string;
  how: How;
  craft: Compiled;
  hulls: Hull[];
  state: FlightSave;
  track: Track | null;
  /** It flies itself along a set way: only a touch takes it off that, not another ship coming near. */
  itself?: boolean;
  /** Another player's: where it is at time t, instead of state and track. */
  pose?: Pose;
  /** Another player's, as their game says (kg). */
  mass?: number;
  /** Another player's: its shield is up. */
  shield?: boolean;
  /** Another player's: a hole is open between the two shields. */
  open?: boolean;
}
export interface Pose {
  t: number;
  body: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  w: Vec3;
  landed: boolean;
  /** Its engines are burning. */ thrusting?: boolean;
}
/** What became of a ship this end moved. state: as it is now; gone: destroyed, and why. */
export interface Moved {
  id: string;
  awake: boolean;
  /** Parts of the ship this is about: what was said of one since broken or welded is no good. */ of?: number;
  state?: FlightSave;
  gone?: string;
  /** Broken in two: the part that comes away with all that hangs on it. */ split?: number;
}
/** To the other player: your ship was pushed (J, N·s, world axes) at this point of it (craft space). */
export interface Bump {
  id: string;
  J: Vec3;
  at: Vec3;
}

/** Something to see and hear. at: where, about the planet; speed: m/s of it; mine: it is on the ship flown; fuel: kg that went up. */
export interface Clash {
  kind: "thud" | "scrape" | "blast" | "vent";
  at: Vec3;
  n: Vec3;
  speed: number;
  mine: boolean;
  fuel?: number;
  /** The ground did it: `at` is from the ship. */ ground?: true;
}
/** A ship going up, not yet felt by the others. */
interface Blast {
  at: Vec3;
  fuel: number;
  from: string;
}

/** One ship as the solver moves it. Points are in its craft space; `mid` is its center of mass there. */
export interface Body3 {
  com: Vec3;
  v: Vec3;
  w: Vec3;
  q: Quat;
  /** 0: immovable. */
  invM: number;
  I: Vec3;
  m: number;
  mid: Vec3;
  hulls: Hull[];
  radius: number;
  on: (part: number) => boolean;
}
export interface Me extends Body3 {
  def: Compiled;
  stage: number;
  gear: boolean;
  thrusting: boolean;
}
interface Mate extends Body3 {
  ship: NearShip;
  awake: boolean;
  calm: number;
  ground: Contact;
  shaped: string;
  lost: Set<number>;
  broken: Set<number>;
  flats: Set<number>;
  strength: number;
  /** What the ground has done to it lately. */
  blow: OneBlow;
  dead: string;
  split?: number;
  /** The time it is at. */
  t: number;
  /** Linked: what the solver has given it (m/s, since t0) that its pose `from` didn't have yet. */
  shove?: { dv: Vec3; t0: number; from: Pose };
  /** Where its orbit or track last had it (led), and what of. */
  led?: {
    t: number;
    state: FlightSave;
    track: Track | null;
    pose?: Pose;
    at: Led;
  };
}
type Led = Pick<Pose, "body" | "r" | "v" | "q">;

/** m between two ships (their spheres) within which they are simulated together. */
const ENGAGE = 3;
/** m between two pieces within which they are solved. */
const MARGIN = 0.05;
const SLOP = 0.01;
const OUT = 0.3;
const FRICTION = 0.5;
const BOUNCE = 0.15;
const TURNS = 10;
/** m/s: a touch a ship at rest feels. */
const WAKES = 0.03;
/** m/s under which two beside each other drift as one. */
const DRIFT = 0.02;
/** m a shield stands off the two ships' spheres, and m/s it throws off what flies into it. */

const swing = (b: Body3, t: Vec3): Vec3 => {
  const l = qRotate(conj(b.q), t);
  return qRotate(b.q, [l[0] / b.I[0], l[1] / b.I[1], l[2] / b.I[2]]);
};
const speedAt = (b: Body3, r: Vec3): Vec3 => add(b.v, cross(b.w, r));
const push = (b: Body3, r: Vec3, J: Vec3) => {
  if (!b.invM) return;
  b.v = add(b.v, scale(J, b.invM));
  b.w = add(b.w, swing(b, cross(r, J)));
};
/** How much a push along u at r changes the speed there, 1/kg. */
const give = (b: Body3, r: Vec3, u: Vec3) => {
  if (!b.invM) return 0;
  const c = cross(r, u);
  return b.invM + dot(c, swing(b, c));
};
const toWorld = (b: Body3, p: Vec3): Vec3 =>
  add(b.com, qRotate(b.q, sub(p, b.mid)));
/** How far each of its folding wheels is open, as it was saved. */
const wheelsOpen = (s: FlightSave) => (i: number) =>
  s.mods?.[i]?.deploy?.at ?? 1;
/**
 * How far the furthest point of a ship is from `mid`. on: the parts that are still there. Asked several times a step:
 * a piece whose ball does not reach as far as the furthest point found so far is not gone through point by point.
 */
export const radiusOf = (
  hulls: Hull[],
  mid: Vec3,
  on: (part: number) => boolean,
) => {
  let m = 0;
  let first: Hull | null = null;
  let most = 0;
  const reach = (h: Hull) => {
    let l = localShape.get(h);
    if (!l) localShape.set(h, (l = shapeOf(h.part, h.pts)));
    return len(sub(l.c, mid)) + l.r;
  };
  const whole = (h: Hull) => {
    for (const p of h.pts) m = Math.max(m, len(sub(p, mid)));
  };
  // The piece that could reach furthest first: after it few others need a look.
  for (const h of hulls) {
    if (h.part >= 0 && !on(h.part)) continue;
    const far = reach(h);
    if (far > most || !first) {
      most = far;
      first = h;
    }
  }
  if (!first) return 0;
  whole(first);
  for (const h of hulls) {
    if (h === first || (h.part >= 0 && !on(h.part))) continue;
    // (the 1e-9: a ball's reach is rounded, and the answer must be the same to the last digit as going through them all)
    if (reach(h) + 1e-9 > m) whole(h);
  }
  return m;
};

interface Point {
  a: Body3;
  b: Body3;
  ra: Vec3;
  rb: Vec3;
  n: Vec3;
  t1: Vec3;
  t2: Vec3;
  d: number;
  key: string;
  kn: number;
  k1: number;
  k2: number;
  least: number;
  p: number;
  f: [number, number];
  /** The most it can push, N·s: what it pushes gives way. */ most: number;
}

export class Crowd {
  /** people: told of a blast by another ship, for those outside, who are no ships. */
  constructor(
    private readonly people: (at: Vec3, fuel: number) => void = () => {},
  ) {}
  private mates = new Map<string, Mate>();
  /** Torn-off parts, solid (loose.ts). */
  readonly loose = new Loose();
  /** What stands fixed on the ground, solid (statics.ts). */
  readonly statics = new Statics();
  private held = new Map<string, { p: number; f: [number, number] }>();
  /** Pieces that were in each other when first seen: they don't push until they have been apart. */
  private inside = new Set<string>();
  private seen = new Set<string>();
  private out: Moved[] = [];
  private bumps: Bump[] = [];
  private clashes: Clash[] = [];
  private blasts: Blast[] = [];
  /** When each pair last threw sparks. */
  private sparked = new Map<string, number>();
  /** Where the ship flown went up, about the planet. */
  blow(at: Vec3, fuel: number) {
    this.blasts.push({ at, fuel, from: "" });
  }
  /** Each ship's last blow: not again at once. */
  private struck = new Map<string, number>();
  /** And the push it was, N·s. */
  private took = new Map<string, number>();
  /** The flown ship's own shield is up. */
  up = false;
  /** How often a shield has thrown off a ship moved here. */
  bounced = 0;
  /** Pairs that have been seen outside each other's shield: only those are thrown off, so that nobody is flung who was inside when it came on. */
  private outside = new Set<string>();
  /** Other players' domes over their bases. */
  readonly domes = new Domes();
  /** The pieces are others now: what was measured between the old ones says nothing. */
  forget() {
    this.close.clear();
  }
  /** Where the flown ship bears on others, from its center of mass; and whether anything does. */
  holds: Vec3[] = [];
  touching = false;
  /** Something holds it up from below: it can come to rest there (a wall it has run into doesn't). */
  bears = false;

  get size() {
    return this.mates.size + this.loose.count;
  }
  /** Some ship or loose piece here is being simulated. */
  get busy() {
    for (const x of this.mates.values()) if (x.awake) return true;
    return this.loose.busy;
  }

  /** The ships within reach, as the page knows them. One that is awake keeps its own state: the page's is behind. */
  set(list: NearShip[], t: number) {
    this.close.clear();
    const now = new Set(list.map((s) => s.id));
    for (const [id, x] of this.mates) {
      if (!now.has(id)) {
        if (x.awake) this.release(x, t);
        this.mates.delete(id);
      }
    }
    for (const s of list) {
      const was = this.mates.get(s.id);
      if (was?.awake && s.how === "mine") {
        // Its state is kept, unless it is another ship now (broken in two, welded): then the page's, where it is and as it moves here.
        const other = s.craft.parts.length !== was.ship.craft.parts.length;
        const mid = was.mid;
        was.ship = {
          ...was.ship,
          hulls: s.hulls,
          craft: s.craft,
          how: s.how,
          ...(other ? { state: s.state } : {}),
        };
        if (other) {
          was.lost = new Set(s.state.lost);
          was.broken = new Set(s.state.broken ?? []);
          was.flats = new Set(s.state.flats ?? []);
          was.strength = s.state.strength;
        }
        delete was.split; // the page has had its say: a joint still to part is found again
        this.shape(was);
        // What it has lost moves its middle and changes its weight.
        const moved = qRotate(was.q, sub(was.mid, mid));
        was.com = add(was.com, moved);
        was.v = add(was.v, cross(was.w, moved));
        was.invM = 1 / was.m;
        continue;
      }
      const x: Mate = was ?? {
        ship: s,
        awake: false,
        calm: 0,
        ground: new Contact(),
        shaped: "",
        lost: new Set(),
        broken: new Set(),
        flats: new Set(),
        strength: 1,
        blow: new OneBlow(),
        dead: "",
        t,
        com: [0, 0, 0],
        v: [0, 0, 0],
        w: [0, 0, 0],
        q: [0, 0, 0, 1],
        invM: 0,
        I: [1, 1, 1],
        m: 1,
        mid: [0, 0, 0],
        hulls: [],
        radius: 0,
        on: () => true,
      };
      x.ship = s;
      delete x.split;
      x.lost = new Set(s.state.lost);
      x.broken = new Set(s.state.broken ?? []);
      x.flats = new Set(s.state.flats ?? []);
      x.strength = s.state.strength;
      this.shape(x);
      if (s.how === "linked" && s.mass! > 0 && s.mass! < 1e8) {
        x.I = scale(x.I, s.mass! / x.m);
        x.m = s.mass!;
      }
      if (!x.awake) x.invM = s.how === "linked" ? 1 / x.m : 0;
      this.mates.set(s.id, x);
    }
  }
  clear() {
    this.mates.clear();
    this.close.clear();
    this.numbers.clear();
    this.held.clear();
    this.inside.clear();
    this.seen.clear();
    this.struck.clear();
    this.outside.clear();
    this.domes.forget();
    this.statics.clear();
    this.took.clear();
    this.sparked.clear();
    this.clashes = [];
    this.blasts = [];
    this.out = [];
    this.bumps = [];
    this.holds = [];
    this.touching = this.bears = false;
  }

  /** A shield is between them: they never touch, and nothing here damages either. */
  private guarded(x: Mate) {
    return !x.ship.open && this.shielded(x.ship);
  }
  /** A shield is up, ours or theirs: nothing that happens between them does damage, through a hole in it either. */
  private shielded(s: NearShip) {
    return s.how !== "mine" && (this.up || !!s.shield);
  }

  private pair(me: Body3, b: Body3, x: Mate) {
    return `${b === me ? "" : (b as Mate).ship.id}/${x.ship.id}`;
  }
  /** Which of those moved here are now clear of which bubbles. */
  private mark(me: Body3, list: Mate[]) {
    for (const x of list) {
      for (const b of [me, ...list]) {
        if (b === x || (b !== me && (b as Mate).ship.how !== "mine")) continue;
        const key = this.pair(me, b, x);
        if (!this.guarded(x)) this.outside.delete(key);
        else if (len(sub(b.com, x.com)) - b.radius - x.radius - SKIN > MARGIN)
          this.outside.add(key);
      }
    }
  }
  /** These two are the bubble's business, not the pieces'. Inside it already (it came on, a link dropped): the pieces still hold. */
  private bubbled(me: Body3, a: Body3, b: Body3) {
    const x = [a, b].find((o) => o !== me && this.guarded(o as Mate)) as
      Mate | undefined;
    if (!x) return false;
    const other = x === a ? b : a;
    return (
      (other !== me && (other as Mate).ship.how !== "mine") ||
      this.outside.has(this.pair(me, other, x))
    );
  }

  /** Where the other players' ships are now. */
  poses(list: { id: string; pose: Pose }[]) {
    const put = new Set<number>();
    for (const { id, pose } of list) {
      const x = this.mates.get(id);
      if (!x) continue;
      x.ship.pose = pose;
      put.add(this.number(x));
    }
    // It may have been put elsewhere: what was measured to it says nothing. Between the others it still does.
    for (const pair of this.close.keys())
      if (put.has(Math.floor(pair / PAIR)) || put.has(pair % PAIR))
        this.close.delete(pair);
  }
  private shape(x: Mate) {
    const { craft: c, state: s, hulls } = x.ship;
    const mp = massOfShip(c, s, x.lost);
    x.mid = mp.com;
    x.m = mp.m;
    x.I = mp.I;
    x.hulls = hulls;
    x.on = stillOn(c, s.stageIdx, x.lost);
    x.radius = radiusOf(hulls, mp.com, x.on);
    x.shaped = "";
  }
  /** Where a ship that nobody has moved is at time t, by its orbit or its track. A step asks for it several times: worked out once. */
  private led(x: Mate, t: number): Led {
    const { state, track, pose } = x.ship;
    const was = x.led;
    if (
      was?.t === t &&
      was.state === state &&
      was.track === track &&
      was.pose === pose
    )
      return was.at;
    let at: Led;
    if (pose) {
      const h = Math.max(-30, Math.min(30, t - pose.t));
      const { r, v } =
        Math.abs(h) > 1e-6
          ? propagate(pose.r, pose.v, h, BODIES[pose.body].mu)
          : pose;
      at = { body: pose.body, r, v, q: pose.q };
    } else at = poseAt(state, track, t);
    x.led = { t, state, track, pose, at };
    return at;
  }
  /** Put a ship that nobody has moved where it is at time t. */
  private place(x: Mate, t: number) {
    const s = x.ship.state;
    const c = x.ship.craft;
    const p = x.ship.pose;
    const base: Vec3 = sub(x.mid, [0, baseOf(c, s), 0]);
    x.t = t;
    if (p) {
      const B = BODIES[p.body];
      if (p.landed) {
        const a = spin(B, t) - spin(B, p.t);
        x.q = qmul(qAbout(B, a), p.q);
        x.com = add(turnedAbout(B, p.r, a), qRotate(x.q, base));
        x.v = surfaceVelocity(B, x.com);
        x.w = spinVec(B);
        return;
      }
      const at = this.led(x, t);
      x.q = p.q;
      x.w = qRotate(p.q, p.w);
      x.v = at.v;
      x.com = add(at.r, qRotate(x.q, base));
      const k = x.shove;
      if (!k) return;
      // Theirs shows it once it has turned that way from where the pose of that moment led.
      const led = propagate(k.from.r, k.from.v, t - k.from.t, B.mu);
      if (
        t - k.t0 > 1.5 ||
        t < k.t0 ||
        dot(sub(at.v, led.v), k.dv) > 0.5 * dot(k.dv, k.dv)
      ) {
        delete x.shove;
        return;
      }
      x.v = add(x.v, k.dv);
      x.com = add(x.com, scale(k.dv, t - k.t0));
      return;
    }
    const at = this.led(x, t);
    const B = BODIES[at.body];
    x.q = at.q;
    x.com = add(at.r, qRotate(at.q, base));
    x.w = s.mode === "landed" ? spinVec(B) : [0, 0, 0];
    x.v = s.mode === "landed" ? surfaceVelocity(B, x.com) : at.v;
  }
  /**
   * A ball of radius R at p (about the planet) is in one of these ships or a loose piece: the way out of it, how deep it
   * is, how fast it goes there, and what it weighs (kg). Not what stands fixed: that is surroundings.ts's.
   */
  solidAt(
    p: Vec3,
    R: number,
    body: number,
    t: number,
    /** false: the pieces only (on the ground a person has other ships as posts from the page). */
    ships = true,
  ): Inside | null {
    let best: Inside | null = null;
    for (const x of ships ? this.mates.values() : []) {
      if (this.bodyOf(x, t) !== body) continue;
      if (!x.awake) this.place(x, t);
      best = deeper(best, x, p, R);
    }
    for (const x of this.loose.at(BODIES[body], t))
      best = deeper(best, x, p, R);
    return best;
  }
  private bodyOf(x: Mate, t: number) {
    return x.ship.pose
      ? x.ship.pose.body
      : x.awake
        ? x.ship.state.body
        : this.led(x, t).body;
  }

  /**
   * How long from t, at most dt, before some ship comes within reach of this one. me: the flown ship's middle and speed
   * at t + s. 0: it is now; dt: not within it. hurried: warping, which debris never stops.
   */
  meets(
    body: number,
    t: number,
    dt: number,
    radius: number,
    me: (s: number) => { com: Vec3; v: Vec3 },
    moving: boolean,
    hurried = false,
  ): number {
    if (this.busy) return 0;
    let first = dt;
    const mu = BODIES[body].mu;
    for (const x of this.mates.values()) {
      if (x.dead || this.bodyOf(x, t) !== body) continue;
      let s = 0;
      for (let i = 0; i < 2000 && s < first; i++) {
        this.place(x, t + s);
        const a = me(s);
        const d = len(sub(a.com, x.com)) - radius - x.radius - ENGAGE;
        const u = len(sub(a.v, x.v));
        if (d <= 0) {
          // Two at rest beside each other, or drifting as one, have nothing to do.
          if (
            !moving &&
            u < DRIFT &&
            (x.ship.state.mode === "landed" || d + ENGAGE > 0.3)
          )
            break;
          first = s;
          break;
        }
        // Nothing pulls them together faster than the tide over the distance between them (and thrust, near at hand).
        const A =
          ((3 * mu) / len(a.com) ** 3) * (d + radius + x.radius + ENGAGE) +
          (moving ? 30 : 0.001);
        // A bubble has no depth to catch what has gone a way into it: no least step worth the name.
        s += Math.max(
          this.guarded(x) ? 1e-5 : 0.005,
          Math.min(60, (-u + Math.sqrt(u * u + 2 * A * d)) / A),
        );
      }
    }
    const B = BODIES[body];
    first = this.loose.meets(B, t, first, radius, me, moving, hurried);
    return this.statics.meets(B, t, first, radius, me, moving);
  }
  /** Does something run into this ship, at rest, in the next dt s (or, perched on another, move under it)? */
  disturbs(
    body: number,
    t: number,
    dt: number,
    me: Body3,
    perched: boolean,
  ): boolean {
    let hit = false;
    for (const x of this.mates.values()) {
      if (
        x.dead ||
        x.ship.how === "other" ||
        this.guarded(x) ||
        this.bodyOf(x, t) !== body
      )
        continue;
      if (!x.awake) this.place(x, t);
      if (
        perched &&
        x.awake &&
        len(sub(x.v, surfaceVelocity(BODIES[body], x.com))) > 0.1 &&
        len(sub(x.com, me.com)) < x.radius + me.radius + ENGAGE
      ) {
        return true;
      }
      if (!x.awake && x.ship.state.mode === "landed") continue;
      this.pairs(me, x, dt, (a, b) => {
        const g = gap(a.s, b.s);
        const closing = dot(
          sub(speedAt(x, sub(g.b, x.com)), speedAt(me, sub(g.a, me.com))),
          g.n,
        );
        if (closing > WAKES && g.d < MARGIN + closing * dt) hit = true;
      });
    }
    return hit;
  }

  // ---- A step -------------------------------------------------------------------------------------------------
  /** A ship's pieces where it is now, those within reach of `near`: placed when first within reach, their points only when one is measured. Kept while it hasn't moved. */
  private shapes(
    b: Body3,
    near: Vec3,
    reach: number,
  ): { s: Shape; i: number }[] {
    let have = placed.get(b);
    if (have?.com !== b.com || have.q !== b.q || have.hulls !== b.hulls) {
      const [x, y, z, w] = b.q;
      const m = [
        1 - 2 * (y * y + z * z),
        2 * (x * y - w * z),
        2 * (x * z + w * y),
        2 * (x * y + w * z),
        1 - 2 * (x * x + z * z),
        2 * (y * z - w * x),
        2 * (x * z - w * y),
        2 * (y * z + w * x),
        1 - 2 * (x * x + y * y),
      ];
      // (as it is now: a piece placed later is placed as these were)
      const { com, mid } = b;
      const at = (p: Vec3): Vec3 => {
        const u = p[0] - mid[0];
        const v = p[1] - mid[1];
        const t = p[2] - mid[2];
        return [
          com[0] + m[0] * u + m[1] * v + m[2] * t,
          com[1] + m[3] * u + m[4] * v + m[5] * t,
          com[2] + m[6] * u + m[7] * v + m[8] * t,
        ];
      };
      placed.set(
        b,
        (have = { com, q: b.q, hulls: b.hulls, mid, m, at, all: [] }),
      );
    }
    // Where `near` is in the ship's own axes: a piece too far from it there is too far from it here, and is not placed.
    const { m, at, all, mid, com } = have;
    const u = near[0] - com[0];
    const v = near[1] - com[1];
    const w = near[2] - com[2];
    const own: Vec3 = [
      mid[0] + m[0] * u + m[3] * v + m[6] * w,
      mid[1] + m[1] * u + m[4] * v + m[7] * w,
      mid[2] + m[2] * u + m[5] * v + m[8] * w,
    ];
    const out: { s: Shape; i: number }[] = [];
    for (let i = 0; i < b.hulls.length; i++) {
      const h = b.hulls[i];
      if (h.part >= 0 && !b.on(h.part)) continue;
      let l = localShape.get(h);
      if (!l) localShape.set(h, (l = shapeOf(h.part, h.pts)));
      if (!within(l.c, own, reach + l.r + ROUNDED)) continue;
      let e = all[i];
      if (!e) {
        let pts: Vec3[] | null = null;
        e = all[i] = {
          s: {
            part: h.part,
            c: at(l.c),
            r: l.r,
            get pts() {
              return (pts ??= h.pts.map(at));
            },
          },
          i,
        };
      }
      if (within(e.s.c, near, reach + e.s.r)) out.push(e);
    }
    return out;
  }
  /**
   * The pairs of ships near each other. gone: how far they have moved against each other; far: how far apart two of their
   * pieces were when last measured, and how far the ships had moved by then: they need not be measured again until that
   * much more has been covered. Ships that part are forgotten: how they move from then on isn't kept.
   * at, qa, qb: how they were to each other when last looked at; go: how much of `gone` was for the step from there.
   */
  private close = new Map<
    number,
    {
      names: string;
      gone: number;
      far: Map<number, number>;
      at: Vec3;
      qa: Quat;
      qb: Quat;
      go: number;
    }
  >();
  /** A number for each ship and piece, so that a pair of them needs no string. */
  private numbers = new Map<string, number>();
  private number(b: Body3) {
    const id = (b as Mate).ship?.id ?? "";
    let n = this.numbers.get(id);
    if (n === undefined) this.numbers.set(id, (n = this.numbers.size));
    return n;
  }
  private beside(a: Body3, b: Body3, pair: number) {
    const at = sub(a.com, b.com);
    let c = this.close.get(pair);
    if (!c) {
      const names = pairName(a, b);
      c = { names, gone: 0, far: new Map(), at, qa: a.q, qb: b.q, go: 0 };
      this.close.set(pair, c);
      return c;
    }
    // A step may take them further than their speeds before it said: a blow in it, or another player's ship, which is put where its pose and the pushes on it have it.
    const did =
      len(sub(at, c.at)) +
      turnOf(c.qa, a.q) * a.radius +
      turnOf(c.qb, b.q) * b.radius;
    c.gone += Math.max(0, did - c.go);
    Object.assign(c, { at, qa: a.q, qb: b.q, go: 0 });
    return c;
  }
  /** The pairs of pieces of two ships that may touch within `ahead` s. */
  private pairs(
    a: Body3,
    b: Body3,
    ahead: number,
    visit: (
      x: { s: Shape; i: number },
      y: { s: Shape; i: number },
      reach: number,
    ) => void,
  ) {
    const fast = len(sub(a.v, b.v)) + len(a.w) * a.radius + len(b.w) * b.radius;
    const reach = MARGIN + fast * ahead;
    if (len(sub(a.com, b.com)) > a.radius + b.radius + reach) return;
    const A = this.shapes(a, b.com, b.radius + reach);
    const B = A.length ? this.shapes(b, a.com, a.radius + reach) : [];
    for (const x of A)
      for (const y of B)
        if (within(x.s.c, y.s.c, x.s.r + y.s.r + reach)) visit(x, y, reach);
  }
  /** The longest step, up to h, that takes nothing into anything (conservative advancement). */
  limit(h: number, me: Me, body: number, t: number): number {
    for (const x of this.mates.values())
      if (!x.awake && !x.dead && this.bodyOf(x, t) === body) this.place(x, t);
    const ships = this.all(me, body, t);
    this.mark(me, ships.slice(1) as Mate[]);
    const all = [
      ...ships,
      ...this.loose.near(BODIES[body], t, [me, ...this.mates.values()]),
    ];
    all.push(...this.statics.near(BODIES[body], t, all));
    for (const x of this.mates.values()) {
      if (x.dead || !this.guarded(x) || this.bodyOf(x, t) !== body) continue;
      for (const b of [me, ...this.mates.values()]) {
        if (b !== me && !(b as Mate).awake) continue;
        const d = sub(b.com, x.com);
        const far = len(d);
        const gap = far - b.radius - x.radius - SKIN;
        const closing = -dot(sub(b.v, x.v), scale(d, 1 / (far || 1)));
        if (gap > MARGIN && closing * h > gap)
          h = Math.max(1e-7, gap / closing);
      }
    }
    const n = all.map((b) => this.number(b));
    for (let i = 0; i < all.length; i++) {
      for (let k = i + 1; k < all.length; k++) {
        const a = all[i];
        const b = all[k];
        if ((!a.invM && !b.invM) || this.bubbled(me, a, b)) continue;
        // Sweep: the spheres first, along the straight line of this step.
        const rel = sub(a.v, b.v);
        const from = sub(a.com, b.com);
        const u2 = dot(rel, rel);
        const s = u2 > 0 ? Math.max(0, Math.min(h, -dot(from, rel) / u2)) : 0;
        if (len(add(from, scale(rel, s))) > a.radius + b.radius + MARGIN)
          continue;
        const { gone, far } = this.beside(a, b, n[i] * PAIR + n[k]);
        this.pairs(a, b, h, (x, y) => {
          const key = x.i * PAIR + y.i;
          const clear = far.get(key);
          if (
            clear !== undefined &&
            clear - gone >
              MARGIN +
                (len(rel) + len(a.w) * a.radius + len(b.w) * b.radius) * h
          ) {
            return;
          }
          const g = gap(x.s, y.s);
          far.set(key, g.d + gone);
          if (g.d <= MARGIN) return;
          const closing =
            Math.max(0, -dot(rel, g.n)) +
            len(a.w) * (len(sub(x.s.c, a.com)) + x.s.r) +
            len(b.w) * (len(sub(y.s.c, b.com)) + y.s.r);
          if (closing * h > g.d) h = Math.max(1e-7, g.d / closing);
        });
      }
    }
    return h;
  }
  private all(me: Me, body: number, t: number): Body3[] {
    return [
      me,
      ...[...this.mates.values()].filter(
        (x) => !x.dead && this.bodyOf(x, t) === body,
      ),
    ];
  }

  /**
   * One step of h seconds. The flown ship (me) has its forces in v and w already, and `ground` solves what it stands on
   * (null: nothing); it is moved, as are the ships here that are awake. struck: it takes a blow; false: that was the end
   * of it.
   */
  step(
    h: number,
    B: Body,
    t: number,
    me: Me,
    ground: Session | null,
    struck: Struck,
  ): boolean {
    const t0 = performance.now();
    this.holds = [];
    this.touching = this.bears = false;
    const turn: Vec3 = spinVec(B);
    const grounds: Session[] = ground ? [ground] : [];
    const here = [...this.mates.values()].filter(
      (x) => !x.dead && this.bodyOf(x, t) === B.id,
    );
    for (const x of here) if (!x.awake) this.place(x, t);
    // What comes from somebody else's computer may make no sense: nothing of it may get into what is moved here.
    const list = here.filter(
      (x) => x.com.every(Number.isFinite) && x.v.every(Number.isFinite),
    );
    this.mark(me, list);
    const posed = new Map(
      list
        .filter((x) => x.ship.how === "linked" && x.ship.pose)
        .map((x) => [x, x.v]),
    );
    // A ship coasting has nothing to hold it: it is free the moment anything is this near.
    for (const x of list) {
      if (
        !x.awake &&
        x.ship.how === "mine" &&
        !x.ship.itself &&
        x.ship.state.mode !== "landed" &&
        len(sub(x.com, me.com)) < x.radius + me.radius + ENGAGE &&
        !this.asOne(x, me)
      ) {
        this.wake(x, t);
      }
    }
    for (const x of list) if (x.awake) this.fall(x, B, t, h, turn, grounds);
    const pieces = this.loose.near(B, t, [me, ...this.mates.values()]);
    grounds.push(...this.loose.fall(pieces, B, t, h, turn));
    let all: Body3[] = [me, ...list, ...pieces];
    all.push(...this.statics.near(B, t, all));
    let points = this.contacts(all, h, t);
    // What a ship at rest feels wakes it, and it is moved like any other from this step on.
    let woke = false;
    for (const c of points) {
      for (const x of list) {
        if (
          (c.a !== x && c.b !== x) ||
          x.awake ||
          x.ship.how !== "mine" ||
          x.dead
        )
          continue;
        const other = c.a === x ? c.b : c.a;
        const rel = sub(speedAt(c.a, c.ra), speedAt(c.b, c.rb));
        const closing = -dot(rel, c.n);
        const sliding = len(add(rel, scale(c.n, closing)));
        if (c.d > MARGIN + Math.max(0, closing) * h) continue; // not there yet
        const moving = len(sub(other.v, surfaceVelocity(B, other.com))) > 0.1;
        if (
          (other.invM && (closing > WAKES || sliding > 0.1)) ||
          (moving && this.perched(x, B, t))
        ) {
          this.wake(x, t);
          woke = true;
        }
      }
    }
    // Litter is moved by a touch of something that moves.
    woke = this.loose.wakes(points, pieces, h, woke);
    if (woke) {
      for (const x of list)
        if (x.awake && x.t !== t + h) this.fall(x, B, t, h, turn, grounds);
      grounds.push(...this.loose.fall(pieces, B, t, h, turn));
      // Waking may have put another out, for the cap.
      all = all.filter((b) => !isLoose(b) || !b.dead);
      this.loose.again();
      points = this.contacts(all, h, t);
    }
    let alive = this.hit(points, t, me, struck);
    this.shields(h, B, me, list);
    for (const c of points) {
      const J = add(
        scale(c.n, c.p),
        add(scale(c.t1, c.f[0]), scale(c.t2, c.f[1])),
      );
      push(c.a, c.ra, J);
      push(c.b, c.rb, scale(J, -1));
    }
    const round = (out: boolean) => {
      for (const c of points) {
        let u = sub(speedAt(c.a, c.ra), speedAt(c.b, c.rb));
        const most = FRICTION * c.p;
        let f1 = c.f[0] - dot(u, c.t1) * c.k1;
        let f2 = c.f[1] - dot(u, c.t2) * c.k2;
        const l = Math.hypot(f1, f2);
        if (l > most) {
          f1 *= most / l;
          f2 *= most / l;
        }
        const F = add(scale(c.t1, f1 - c.f[0]), scale(c.t2, f2 - c.f[1]));
        c.f = [f1, f2];
        push(c.a, c.ra, F);
        push(c.b, c.rb, scale(F, -1));
        u = sub(speedAt(c.a, c.ra), speedAt(c.b, c.rb));
        const vn = dot(u, c.n);
        const least = out ? c.least : Math.min(0, c.least);
        const p = Math.min(c.most, Math.max(0, c.p + (least - vn) * c.kn));
        const J = scale(c.n, p - c.p);
        c.p = p;
        push(c.a, c.ra, J);
        push(c.b, c.rb, scale(J, -1));
      }
    };
    for (let i = 0; i < TURNS; i++) {
      for (const s of grounds) s.solve(true);
      round(true);
    }
    // Move: the grounded ones by their ground session, the rest here.
    if (ground) ground.move();
    else advance(me, h);
    for (const x of list) {
      if (x.awake && !x.dead) {
        const s = this.sessions.get(x);
        if (s) s.move();
        else advance(x, h);
      }
    }
    this.loose.move(pieces, h);
    for (let i = 0; i < 4; i++) {
      for (const s of grounds) s.solve(false);
      round(false);
    }
    for (const s of grounds) s.done();
    for (const [x, was] of posed) {
      const dv = sub(x.v, was);
      if (len(dv) > 1e-3) {
        x.shove = x.shove
          ? { ...x.shove, dv: add(x.shove.dv, dv) }
          : { dv, t0: t, from: x.ship.pose! };
      }
    }
    // What pushes in the next step to begin with is no more than the weight of the heaviest: a blow is over with its step.
    // (Carried on, it goes through something light between a ship and the ground, and throws the ship up.)
    const rest =
      ((h * B.mu) / dot(me.com, me.com)) *
      Math.max(me.m, ...list.map((x) => x.m));
    for (const p of pieces) p.ground.ease(rest);
    this.held.clear();
    for (const c of points) {
      const k = Math.min(1, rest / (c.p || 1));
      this.held.set(c.key, { p: c.p * k, f: [c.f[0] * k, c.f[1] * k] });
      if (c.p > 0 && (c.a === me || c.b === me)) {
        this.touching = true;
        this.holds.push(c.a === me ? c.ra : c.rb);
        // (n: the way it pushes a)
        this.bears ||= dot(c.n, norm(me.com)) * (c.a === me ? 1 : -1) > 0.7;
      }
    }
    this.scrapes(points, t, me);
    alive = this.explode(B, t, me, struck, alive);
    for (const x of list)
      if (x.awake && !x.dead) this.settle(x, B, t + h, h, me, points);
    this.loose.finish(pieces, B, t + h, h, points, [me, ...list], t0);
    return alive;
  }

  /**
   * The bubbles. Only what is moved here is thrown off, never the other player's. Not what rests on the ground; and in
   * flight not one coasting into which the other is burning: the other's own game throws that one off.
   */
  private shields(h: number, B: Body, me: Me, list: Mate[]) {
    for (const x of list) {
      for (const b of [me, ...list]) {
        if (
          b === x ||
          (b !== me && !((b as Mate).awake && (b as Mate).ship.how === "mine"))
        )
          continue;
        if (!this.guarded(x)) continue;
        const key = this.pair(me, b, x);
        const d = sub(b.com, x.com);
        const far = len(d);
        const n = scale(d, 1 / (far || 1));
        const gap = far - b.radius - x.radius - SKIN;
        const closing = -dot(sub(b.v, x.v), n);
        if (
          closing <= 0 ||
          gap - closing * h > MARGIN ||
          !this.outside.has(key)
        )
          continue;
        if (len(sub(b.v, surfaceVelocity(B, b.com))) < 0.1) continue;
        const theirs = !!x.ship.pose?.thrusting;
        if (b === me && theirs && !me.thrusting) continue;
        b.v = add(
          b.v,
          scale(
            n,
            closing + Math.max(THROW[0], Math.min(THROW[1], 0.3 * closing)),
          ),
        );
        this.bounced++;
      }
    }
  }

  private sessions = new Map<Body3, Session>();
  /** An awake ship's own forces for this step, and what it stands on. */
  private fall(
    x: Mate,
    B: Body,
    t: number,
    h: number,
    turn: Vec3,
    grounds: Session[],
  ) {
    x.t = t + h;
    const s = x.ship.state;
    const c = x.ship.craft;
    const l = len(x.com);
    const alt = l - B.radius;
    let a = scale(x.com, -B.mu / (l * l * l));
    const rho = B.atmosphere && alt < B.atmosphere.top ? density(B, alt) : 0;
    if (rho > 0) {
      const rel = sub(x.v, surfaceVelocity(B, x.com));
      const sp = len(rel);
      const chutes = c.chutes.reduce(
        (m, ch, i) =>
          m + (Number.isFinite(s.chuteT[i]) && x.on(ch.part) ? ch.cdA : 0),
        0,
      );
      const k = Math.min(
        1 / h,
        (0.5 * rho * sp * (c.cd[s.stageIdx] * c.area[s.stageIdx] + chutes)) /
          x.m,
      );
      a = sub(a, scale(rel, k));
    }
    x.v = add(x.v, scale(a, h));
    this.sessions.delete(x);
    if (farUp(B, t, x)) {
      x.ground.leave();
      return;
    }
    const gear = gearDown(c, s);
    const key = `${s.stageIdx} ${x.lost.size} ${x.broken.size} ${x.flats.size} ${gear}`;
    if (key !== x.shaped) {
      x.shaped = key;
      x.ground.shape(outlineOf(x, gear), x.mid);
    }
    // Left with its brakes on.
    const drives = new Map(
      (wheelsOf(c.parts)?.list ?? []).map((w) => [
        w.part,
        {
          turn: 0,
          v: 0,
          most: x.flats.has(w.part) ? w.tire.brake / 4 : w.tire.brake,
          grip: 1,
        },
      ]),
    );
    const session = x.ground.begin(
      B,
      t,
      x,
      x.mid,
      len(turn),
      h,
      drives,
      (point, raw, along, n, falls) => {
        const into = Math.min(raw, Math.max(0, falls));
        if (into < 0.5 && along < 2) return null;
        if (point.part >= 0 && !x.on(point.part)) return 0; // another corner of what has just come off
        const nose = Math.max(-1, Math.min(1, dot(qRotate(x.q, [0, 1, 0]), n)));
        const { speed, as, own } = against(
          {
            legs: gear && ![...x.lost, ...x.broken].some((i) => isLeg(c, i)),
            tough: c.tough[s.stageIdx],
            pod: null,
            drives: !!wheelsOf(c.parts)?.motor,
            flat: x.blow.on(t) ? new Set() : x.flats, // (the damper this blow spends is still good for the rest of it)
          },
          B.id,
          point,
          into,
          along,
          (Math.acos(nose) * 180) / Math.PI,
          dot(n, norm(x.com)) > 0.95,
        );
        const r = strike(c, point.part, speed, as, x.on, seatsOf(s));
        if (r.what === "bump") return null;
        const gives =
          r.part === point.part && (r.what === "off" || r.what === "fold");
        if (x.blow.same(t, r.what) && !gives) return null;
        const burst = bursts(c, s.prop, point.part, speed, as);
        this.take(
          x,
          burst
            ? { what: "destroy", part: point.part, speed, safe: as, burst }
            : { ...r, speed, safe: as },
          `hit the ground at ${speed.toFixed(1)} m/s`,
        );
        return x.dead ? Infinity : gives ? own : null;
      },
    );
    if (!session) return;
    grounds.push(session);
    this.sessions.set(x, session);
  }

  private contacts(all: Body3[], h: number, t: number): Point[] {
    const points: Point[] = [];
    const seen = new Set<string>();
    const n = all.map((b) => this.number(b));
    for (let i = 0; i < all.length; i++) {
      for (let k = i + 1; k < all.length; k++) {
        const a = all[i];
        const b = all[k];
        if (!a.invM && !b.invM) continue;
        const pair = n[i] * PAIR + n[k];
        // All that any point of one can have moved against the other in this step.
        const go =
          (len(sub(a.v, b.v)) + len(a.w) * a.radius + len(b.w) * b.radius) * h;
        // (as pairs has it: too far apart for any of their pieces to meet)
        if (!within(a.com, b.com, a.radius + b.radius + MARGIN + go)) {
          this.close.delete(pair);
          continue;
        }
        if (this.bubbled(all[0], a, b) || this.loose.passes(a, b, t)) continue;
        const near = this.beside(a, b, pair);
        const { names, far } = near;
        const gone = (near.gone += go);
        near.go = go;
        this.pairs(a, b, h, (x, y) => {
          const key = `${names} ${x.i} ${y.i}`;
          const own = x.i * PAIR + y.i;
          const clear = far.get(own);
          seen.add(key);
          if (
            clear !== undefined &&
            this.seen.has(key) &&
            clear - gone > MARGIN + 0.01
          )
            return;
          const g = this.loose.gapOf(a, b, x.s, y.s);
          far.set(own, g.d + gone);
          if (!this.seen.has(key) && g.d < -0.05) this.inside.add(key);
          if (this.inside.has(key)) {
            if (g.d > 0.005) this.inside.delete(key);
            return;
          }
          const rel = sub(
            speedAt(a, sub(g.a, a.com)),
            speedAt(b, sub(g.b, b.com)),
          );
          if (g.d > MARGIN + Math.max(0, -dot(rel, g.n)) * h) return;
          this.loose.spots(a, b, x.s, y.s, g).forEach((s, j) => {
            const ra = sub(s.p, a.com);
            const rb = sub(s.p, b.com);
            const n = g.n;
            const t1 = norm(
              cross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n),
            );
            const t2 = cross(n, t1);
            const k3 = (u: Vec3) => 1 / (give(a, ra, u) + give(b, rb, u));
            const warm = this.held.get(`${key} ${j}`) ?? {
              p: 0,
              f: [0, 0] as [number, number],
            };
            // It may close what is left of the gap in this step and no more; in each other, they are eased apart.
            const least =
              s.d > 0
                ? -s.d / h
                : s.d < -SLOP
                  ? Math.min(OUT, (-s.d - SLOP) * 5)
                  : 0;
            points.push({
              a,
              b,
              ra,
              rb,
              n,
              t1,
              t2,
              d: s.d,
              key: `${key} ${j}`,
              kn: k3(n),
              k1: k3(t1),
              k2: k3(t2),
              least,
              p: warm.p,
              f: warm.f,
              most: Infinity,
            });
            parts.set(points[points.length - 1], [x.s.part, y.s.part]);
          });
        });
      }
    }
    this.seen = seen;
    return points;
  }

  /** New blows: what they break, and the bounce. False: the flown ship is gone (both have still been pushed). */
  private hit(points: Point[], t: number, me: Me, struck: Struck): boolean {
    const worst = new Map<string, { c: Point; u: number }>();
    for (const c of points) {
      if (c.p > 0) continue;
      const u = -dot(sub(speedAt(c.a, c.ra), speedAt(c.b, c.rb)), c.n);
      // Only what gets there in this step.
      if (u < 0.5 || c.d + -u * 0.005 > MARGIN) continue;
      const names = c.key.slice(0, c.key.indexOf(" "));
      if (u > (worst.get(names)?.u ?? 0)) worst.set(names, { c, u });
      c.least = Math.max(c.least, BOUNCE * u);
    }
    let alive = true;
    /** What was struck there is no longer on its ship. */
    const gone = (c: Point) => {
      const [pa, pb] = parts.get(c)!;
      return (pa >= 0 && !c.a.on(pa)) || (pb >= 0 && !c.b.on(pb));
    };
    for (const [names, { c, u }] of worst) {
      if (t - (this.struck.get(names) ?? -Infinity) < 0.3) continue;
      const mu = c.kn;
      // Under the floor, a loose piece pushes and does nothing else: no damage, no event.
      if (this.loose.quiet(c.a, c.b, 0.5 * mu * u * u)) continue;
      if (gone(c)) continue; // an earlier of these blows has taken it off
      this.struck.set(names, t);
      const [pa, pb] = parts.get(c)!;
      this.took.set(names, mu * u * (1 + BOUNCE));
      this.clashes.push({
        kind: "thud",
        at: add(c.a.com, c.ra),
        n: c.n,
        speed: u,
        mine: c.a === (me as Body3) || c.b === (me as Body3),
      });
      const sides = [
        [c.a, c.b, c.ra],
        [c.b, c.a, c.rb],
      ] as const;
      // Both are judged before either loses anything.
      const blows = [hitOn(pa, u, mu, c.a), hitOn(pb, u, mu, c.b)];
      const other = (x: Body3) => (x as Mate).ship;
      for (let i = 0; i < 2; i++) {
        const [x, y, r] = sides[i];
        if (isLoose(x)) {
          // Whole, or past the shatter level and chaff.
          this.loose.struck(x, blows[i].speed);
        } else if (x === (me as Body3)) {
          const s = other(y);
          if (s.how === "other") continue;
          if (s.how === "linked") {
            this.bumps.push({
              id: s.id,
              J: scale(c.n, (i ? 1 : -1) * mu * u * (1 + BOUNCE)),
              at: add(qRotate(conj(y.q), sub(add(x.com, r), y.com)), y.mid),
            });
          }
          if (alive && !this.shielded(s)) alive = struck(blows[i], s.name);
        } else if (
          // What is fixed takes no damage.
          x.invM &&
          other(x).how === "mine" &&
          (y === (me as Body3) || other(y).how === "mine")
        ) {
          this.damage(x as Mate, blows[i]);
        }
      }
      // What it struck gave way: no more than that took is felt by either.
      const [ga, gb] = blows.map((b) => b.gave);
      if (ga === undefined && gb === undefined) continue;
      const all = points.filter((o) => {
        const [oa, ob] = parts.get(o)!;
        return (
          o.key.startsWith(`${names} `) &&
          ((ga !== undefined && oa === pa) || (gb !== undefined && ob === pb))
        );
      });
      const gave = Math.min(ga ?? Infinity, gb ?? Infinity);
      for (const o of all) o.most = (o.kn * gave) / all.length;
      this.struck.delete(names); // (what comes behind it may strike at once)
    }
    for (const c of points) if (c.most === Infinity && gone(c)) c.most = 0;
    return alive;
  }
  /** Sliding along each other with weight on it. */
  private scrapes(points: Point[], t: number, me: Me) {
    for (const c of points) {
      if (c.p <= 0) continue;
      const rel = sub(speedAt(c.a, c.ra), speedAt(c.b, c.rb));
      const slide = len(sub(rel, scale(c.n, dot(rel, c.n))));
      const names = c.key.slice(0, c.key.indexOf(" "));
      if (slide < 0.5 || t - (this.sparked.get(names) ?? -Infinity) < 0.08)
        continue;
      this.sparked.set(names, t);
      this.clashes.push({
        kind: "scrape",
        at: add(c.a.com, c.ra),
        n: c.n,
        speed: slide,
        mine: c.a === (me as Body3) || c.b === (me as Body3),
      });
    }
  }
  /**
   * What has gone up reaches what is near: one's own ships only (no wreckage of one player harms another's), and their
   * tanks may go up in turn. me: the ship flown (null: it is gone).
   */
  explode(
    B: Body,
    t: number,
    me: Me | null,
    struck: Struck | null,
    alive = true,
  ): boolean {
    for (let n = 0; n < this.blasts.length && n < 32; n++) {
      const b = this.blasts[n];
      if (b.from) this.people(b.at, b.fuel);
      this.clashes.push({
        kind: "blast",
        at: b.at,
        n: norm(b.at),
        speed: 0,
        mine: !b.from,
        fuel: b.fuel,
      });
      if (!reach(b.fuel)) continue;
      const hitting = (x: Body3) => {
        const d = sub(x.com, b.at);
        const l = len(d);
        const speed = blastSpeed(b.fuel, l - x.radius / 2);
        if (speed < 0.5) return null;
        let part = -1;
        let least = Infinity;
        for (const h of x.hulls) {
          if (h.part < 0 || !x.on(h.part)) continue;
          for (const p of h.pts) {
            const q = len(sub(toWorld(x, p), b.at));
            if (q < least) {
              least = q;
              part = h.part;
            }
          }
        }
        // A blast has no second mass: it is weighed by the whole of what it hits.
        const hit: Hit = { part, u: speed, mu: x.m, m: x.m, speed };
        return { hit, dv: scale(d, thrown(speed, x.m) / (l || 1)) };
      };
      for (const x of this.mates.values()) {
        if (
          x.dead ||
          x.ship.how !== "mine" ||
          x.ship.id === b.from ||
          this.bodyOf(x, t) !== B.id
        )
          continue;
        if (!x.awake) this.place(x, t);
        const h = hitting(x);
        if (!h) continue;
        this.wake(x, t);
        x.v = add(x.v, h.dv);
        this.damage(x, h.hit);
      }
      if (me && struck && b.from && alive) {
        const h = hitting(me);
        if (h) {
          me.v = add(me.v, h.dv);
          alive = struck(h.hit, "the blast");
        }
      }
    }
    this.blasts = [];
    return alive;
  }
  /** Cold fuel boiling off the ship flown: seen, not heard (speed 2). at: from the ship, not the planet's middle, or it
   * would be left behind by however far the ship has gone when it is drawn. */
  boiled(at: Vec3, out: Vec3) {
    this.clashes.push({ kind: "vent", at, n: out, speed: 2, mine: true });
  }
  /** The ground strikes the ship flown, or its hull slides over it: seen, heard and felt as with another ship. at: from the ship, as with boil-off. */
  ground(kind: "thud" | "scrape", at: Vec3, n: Vec3, speed: number) {
    this.clashes.push({ kind, at, n, speed, mine: true, ground: true });
  }
  /** Gas out of a hole in the ship flown, for whoever draws it. */
  vented(at: Vec3, out: Vec3, small = false) {
    this.clashes.push({
      kind: "vent",
      at,
      n: out,
      speed: small ? 1 : 0,
      mine: true,
    });
  }
  clashed(): Clash[] {
    const out = this.clashes;
    this.clashes = [];
    return out;
  }
  /** A blow on a ship nobody flies: what judge() says of it, done. */
  private damage(x: Mate, hit: Hit) {
    if (x.dead) return;
    const { craft: c, state: s } = x.ship;
    const target = {
      def: c,
      stage: s.stageIdx,
      gear: gearDown(c, s),
      fitted: x.on,
      prop: s.prop,
      seats: seatsOf(s),
    };
    const verdicts = judge(target, hit);
    hit.gave = verdicts[0].gave;
    for (const r of verdicts)
      this.take(x, r, `run into at ${r.speed.toFixed(1)} m/s`);
  }
  private take(x: Mate, r: Verdict, why: string) {
    if (x.dead || r.what === "bump") return;
    const s = x.ship.state;
    const c = x.ship.craft;
    const { part, speed } = r;
    if (r.what === "destroy") return this.kill(x, why);
    if (r.what === "off") {
      if (part >= 0)
        for (const i of leaving(c, part, x.on) ?? [part]) x.lost.add(i);
      x.on = stillOn(c, s.stageIdx, x.lost);
    } else if (r.what === "flat") x.flats.add(part);
    else if (r.what === "snap") x.broken.add(part);
    else if (r.what === "fold") {
      x.broken.add(part);
      const was = s.mods?.[part];
      if (was?.deploy)
        x.ship.state = {
          ...s,
          mods: {
            ...s.mods,
            [part]: {
              ...was,
              deploy: {
                ...was.deploy,
                at: Math.min(
                  was.deploy.at,
                  foldedAt(partDef(c.parts[part].def)),
                ),
              },
            },
          },
        };
    } else {
      // Its hull: as Wear.dents has it for the ship flown.
      x.strength = Math.max(0.4, x.strength - (r.what === "dent" ? 0.15 : 0.3));
      if (
        cracks(c, s.prop, part, speed, r.safe) ||
        (part >= 0 && canBreak(partDef(c.parts[part].def)))
      )
        x.broken.add(part);
      // (Held to another ship, it holds together too.)
      if (r.what === "split" && !s.dock) x.split ??= part;
    }
  }
  private kill(x: Mate, why: string) {
    if (x.dead) return;
    x.dead = why;
    this.blasts.push({
      at: x.com,
      fuel:
        aboard(x.ship.craft, x.ship.state.stageIdx, x.ship.state.prop) +
        x.ship.state.rcsProp,
      from: x.ship.id,
    });
    this.out.push({ id: x.ship.id, awake: false, gone: why });
  }

  /**
   * The other end says it ran into this ship: what of that push this end hasn't had. (Whoever is told of the other's
   * bounce before meeting it here feels only a graze of its own.) False: that was the end of it.
   */
  bumped(at0: Me, b: Bump, t: number, struck: Struck, move: () => Me): boolean {
    const x = this.mates.get(b.id);
    const key = `/${b.id}`;
    const all = len(b.J);
    if (
      x?.ship.how !== "linked" ||
      this.guarded(x) ||
      !(all > 0) ||
      !Number.isFinite(all) ||
      !b.at.every(Number.isFinite)
    ) {
      return true;
    }
    // Their word alone moves nothing: they have to be here, as far as a late pose can tell.
    this.place(x, t);
    const rel = len(sub(x.v, at0.v));
    if (
      !(
        len(sub(x.com, at0.com)) <
        x.radius + at0.radius + ENGAGE + 5 + 0.5 * rel
      )
    )
      return true;
    const j =
      all -
      (t - (this.struck.get(key) ?? -Infinity) < 1.5
        ? (this.took.get(key) ?? 0)
        : 0);
    if (!(j > 0.2 * all)) return true;
    this.struck.set(key, t);
    this.took.set(key, all);
    const me = move();
    const way = scale(b.J, 1 / all);
    const at = toWorld(me, b.at);
    const r = sub(at, me.com);
    const own = 1 / give(me, r, way);
    const mu = (own * x.m) / (own + x.m);
    const most = Math.min(5000, 2 * (rel + 3));
    const u = Math.min(j / mu, most) / (1 + BOUNCE);
    push(me, r, scale(way, Math.min(j, most * mu)));
    let part = -1;
    let least = Infinity;
    for (const h of me.hulls) {
      if (h.part < 0 || !me.on(h.part)) continue;
      for (const p of h.pts) {
        const d = len(sub(p, b.at));
        if (d < least) {
          least = d;
          part = h.part;
        }
      }
    }
    return this.shielded(x.ship) || struck(hitOn(part, u, mu, me), x.ship.name);
  }

  /** It is landed on another ship, or on air: nothing of it is near the ground. */
  private perched(x: Mate, B: Body, t: number): boolean {
    const s = x.ship.state;
    const c = x.ship.craft;
    if (s.mode !== "landed") return false;
    const g = new Contact();
    const body: Rigid = { com: x.com, v: x.v, w: x.w, q: x.q, m: x.m, I: x.I };
    g.shape(outlineOf(x, gearDown(c, s)), x.mid);
    g.look(B, t, body, x.mid);
    return g.clear > 0.3;
  }
  private wake(x: Mate, t: number) {
    if (x.awake) return;
    this.place(x, t);
    if (x.ship.state.mode !== "landed")
      x.w = qRotate(x.q, x.ship.state.w ?? [0, 0, 0]);
    x.awake = true;
    x.calm = 0;
    x.t = t;
    x.invM = 1 / x.m;
    x.shaped = "";
  }
  /** Drifting beside the flown ship as one, a little way off. */
  private asOne(x: Mate, me: Me) {
    return (
      len(sub(x.v, me.v)) < DRIFT &&
      len(sub(x.com, me.com)) > x.radius + me.radius + 0.3
    );
  }
  /** At rest, or coasting clear of everything: back to being a ship nobody simulates. */
  private settle(
    x: Mate,
    B: Body,
    t: number,
    h: number,
    me: Me,
    points: Point[],
  ) {
    const bears =
      x.ground.touching ||
      points.some((c) => c.p > 0 && (c.a === x || c.b === x));
    const slow =
      bears &&
      len(sub(x.v, surfaceVelocity(B, x.com))) +
        len(sub(x.w, spinVec(B))) * x.radius <
        0.05;
    x.calm = slow ? x.calm + h : 0;
    if (x.calm > 1.5) return this.release(x, t, true);
    const clear =
      !bears &&
      [me, ...this.mates.values()].every(
        (y) =>
          y === x || len(sub(y.com, x.com)) > x.radius + y.radius + 2 * ENGAGE,
      );
    // Or drifting beside it as one, a little way off: then nothing needs watching step by step.
    const beside = !bears && this.asOne(x, me);
    if ((clear || beside) && len(x.com) - B.radius > B.railsFloor)
      return this.release(x, t);
  }
  /** The ship as it is now, to be kept. */
  private state(x: Mate, t: number, rest: boolean): FlightSave {
    const s = x.ship.state;
    const B = BODIES[s.body];
    const base: Vec3 = sub([0, baseOf(x.ship.craft, s), 0], x.mid);
    // r: the bottom of the ship. v: of its middle, as place and the flight read it.
    const r = add(x.com, qRotate(x.q, base));
    const q = x.q;
    const v = x.v;
    const l = len(x.com);
    const up = l - B.radius > B.railsFloor;
    const out: FlightSave = {
      ...s,
      t,
      r,
      v,
      q,
      w: qRotate(conj(q), x.w),
      mode: rest ? "landed" : up ? "rails" : "flight",
      lost: [...x.lost],
      strength: x.strength,
      ...(x.broken.size ? { broken: [...x.broken] } : {}),
      ...(x.flats.size ? { flats: [...x.flats] } : {}),
      pad: null,
      throttle: 0,
    };
    delete out.pf;
    delete out.qpf;
    delete out.gh;
    delete out.press;
    if (rest) {
      const a = spin(B, t);
      out.pf = atBody(B, t, r);
      out.qpf = qmul(qBodyTurn(B, a), q);
      out.w = [0, 0, 0];
      out.gh = groundHeight(B.id, norm(out.pf), B.radius);
      const pressed = x.ground.pressed();
      if (Object.keys(pressed).length) out.press = pressed;
    }
    return out;
  }
  private release(x: Mate, t: number, rest = false) {
    const state = this.state(x, t, rest);
    this.out.push({
      id: x.ship.id,
      awake: false,
      of: x.ship.craft.parts.length,
      state,
    });
    x.ship = { ...x.ship, state, track: null };
    x.awake = false;
    x.invM = 0;
    x.calm = 0;
    this.sessions.delete(x);
  }
  /** What has become of the ships here since last asked. */
  report(t: number): Moved[] {
    const out = this.out;
    this.out = [];
    for (const [id, x] of this.mates) {
      if (x.dead) this.mates.delete(id);
      else if (x.awake) {
        out.push({
          id,
          awake: true,
          of: x.ship.craft.parts.length,
          state: this.state(x, x.t || t, false),
          ...(x.split === undefined || x.split < 0 ? {} : { split: x.split }),
        });
        if (x.split !== undefined) x.split = -1;
      } // told once
    }
    return out;
  }
  pushed(): Bump[] {
    const out = this.bumps;
    this.bumps = [];
    return out;
  }
  /** The flown ship is gone: whatever is moving is left as it is. */
  stop(t: number) {
    this.loose.hurry();
    for (const x of this.mates.values()) if (x.awake) this.release(x, t);
  }
  names(part: number, craft: Compiled) {
    return part >= 0 ? breakName(partDef(craft.parts[part].def)) : "hull";
  }
}

/** What Crowd.solidAt found: the way out, how deep (m), how fast it goes there, and its mass (kg). */
export interface Inside {
  n: Vec3;
  depth: number;
  v: Vec3;
  m: number;
}
const localShape = new WeakMap<Hull, Shape>();
/** best, or this body if the ball of radius R at p is deeper in it. */
function deeper(
  best: Inside | null,
  x: Body3,
  p: Vec3,
  R: number,
): Inside | null {
  if (len(sub(p, x.com)) > x.radius + R) return best;
  const l = add(qRotate(conj(x.q), sub(p, x.com)), x.mid);
  const at = shapeOf(-1, [l]);
  for (const h of x.hulls) {
    if (h.part >= 0 && !x.on(h.part)) continue;
    let s = localShape.get(h);
    if (!s) localShape.set(h, (s = shapeOf(h.part, h.pts)));
    if (len(sub(l, s.c)) > s.r + R) continue;
    const g = gap(at, s);
    if (R - g.d > (best?.depth ?? 0))
      best = {
        n: qRotate(x.q, g.n),
        depth: R - g.d,
        v: speedAt(x, sub(p, x.com)),
        m: x.m,
      };
  }
  return best;
}
const placed = new WeakMap<
  Body3,
  {
    com: Vec3;
    q: Quat;
    hulls: Hull[];
    mid: Vec3;
    /** Its turn as nine numbers, and a point of its own put where it is. */
    m: number[];
    at: (p: Vec3) => Vec3;
    /** By piece, those placed so far. */
    all: { s: Shape; i: number }[];
  }
>();
/** m by which a piece is taken to be nearer than reckoned in its ship's own axes: turning rounds. */
const ROUNDED = 1e-6;
/** No further apart than d (without the root, which is most of the work of a length). */
const within = (a: Vec3, b: Vec3, d: number) => {
  const x = a[0] - b[0];
  const y = a[1] - b[1];
  const z = a[2] - b[2];
  return x * x + y * y + z * z <= d * d;
};
/** The angle between two attitudes, rad. */
const turnOf = (p: Quat, q: Quat) => {
  const by = (s: number) =>
    Math.hypot(
      p[0] - s * q[0],
      p[1] - s * q[1],
      p[2] - s * q[2],
      p[3] - s * q[3],
    );
  return 4 * Math.asin(Math.min(1, Math.min(by(1), by(-1)) / 2));
};
/** Two numbers in one: a times this, and b. */
const PAIR = 2 ** 26;
const pairName = (a: Body3, b: Body3) =>
  `${(a as Mate).ship?.id ?? ""}/${(b as Mate).ship?.id ?? ""}`;
const parts = new WeakMap<Point, [number, number]>();
function advance(b: Body3, h: number) {
  const wm = len(b.w);
  b.com = add(b.com, scale(b.v, h));
  if (wm > 1e-12)
    b.q = qNorm(qmul(qAxisAngle(scale(b.w, 1 / wm), wm * h), b.q));
}
const seatsOf = (s: FlightSave) => s.crew?.aboard.map((p) => p.part) ?? [];
const isLeg = (c: Compiled, i: number) =>
  partDef(c.parts[i].def).kind === "leg";
/** What of a ship can touch the ground: not what has folded under it. */
const outlineOf = (x: Mate, gear: boolean) => {
  const { craft: c, state: s } = x.ship;
  return outline(
    c,
    s.stageIdx,
    gear,
    (i) => x.on(i) && !(x.broken.has(i) && isGear(partDef(c.parts[i].def))),
    wheelsOpen(s),
    x.flats,
    (i) => s.mods?.[i]?.level?.ext, // (its levelling feet, as far out as it was left with them)
  );
};
const gearDown = (c: Compiled, s: FlightSave) =>
  c.parts.some((p, i) => folds(partDef(p.def)) && s.mods?.[i]?.deploy?.open);
