import { isOut, openShare, silkOf } from "./chutes";
import { massOfShip } from "./shipMass";
import { without, type Aboard } from "./massItems";
import { partDef, folds, tempLimit } from "../vessel/catalog";
import { skinAfter, T_AMBIENT } from "./limits";
import { Domes, SKIN, THROW } from "./dome";
import { breakName, foldedAt, isGear } from "../vessel/breaking";
import { attachedAt, type Compiled } from "../vessel/craft";
import { flamesOf } from "./engineHeat";
import { baseOf } from "../vessel/dock";
import { groundHeight } from "../terrain/height";
import { dragOf } from "./aero";
import {
  BODIES,
  density,
  level,
  spin,
  surfaceVelocity,
  type Body,
} from "./bodies";
import { Contact, farUp, outline, type Rigid, type Session } from "./contact";
import { Loose, isLoose } from "./loose";
import { Statics } from "./statics";
import {
  blasted,
  Blows,
  comes,
  hitOn,
  leftover,
  RIGID,
  SHATTER,
  strengthOf,
  settle,
  verdictOf,
  type Hit,
  type Met,
  type Strength,
  type Struck,
  type Stricken,
  type Target,
  type Verdict,
} from "./impact";
import { difficulty, takes } from "./difficulty";
import { gap, shapeOf, type Hull, type Shape } from "./hull";
import { poseAt, type Track } from "./idle";
import { propagate } from "./kepler";
import { OneBlow, leaving, stillOn } from "./knock";
import { ONE_BLOW } from "./limits";
import { jarOnce, weakened } from "./wear";
import { BLAST, GEAR, IMPACT } from "./stress";
import { against, comesAt } from "./landingLimits";
import {
  FAR,
  LITTLE,
  airAt,
  blastSpeed,
  falloff,
  charge,
  cracks,
  pushes,
  reach,
  thrown,
} from "./boom";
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
 * solid: what would get into something within a step is stepped on its own through it, never longer than the gap over
 * the closing speed, and what is about to touch is held back by impulses that both feel. A ship that is moved is awake:
 * simulated here until it rests or coasts clear, then handed back.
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
  /** Nobody can fly it (Vessel.debris). */
  debris?: true;
  /** Debris: t when it came off. */
  born?: number;
  /** Another player's: where it is at time t, instead of state and track. */
  pose?: Pose;
  /** Another player's, as their game says (kg). */
  mass?: number;
  /** Another player's: its shield is up. */
  shield?: boolean;
  /** Another player's: a hole is open between the two shields. */
  open?: boolean;
  /** Another player's: nothing between the two does damage, though no shield is up (the server has it so: src/online/harm.ts). */
  safe?: boolean;
  /** Another player's: what its flame burns off the ship flown waits for the server's word (engineHeat.ts). */
  asks?: boolean;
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
  /** How hard, 0 to 1, as its owner's game says: its flames are worked out from that (theirFlames). */ throttle?: number;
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

/**
 * Harm between the ship flown and another player's (id), as this game works it out, for the server to hear (wire.ts Harm).
 * mine: parts the ship flown lost by it, which it has lost; gone: all of it. theirs: what theirs must have lost, which
 * only its owner's game does to it. lit: nothing was
 * lost; theirs stands in a flame of the ship flown now, which is all this game can say of what that does to it.
 */
export interface Harm {
  id: string;
  kind: "hit" | "flame" | "blast";
  lit?: true;
  /** No ship takes this unharmed, by a wide margin: theirs must have lost something, whatever its game says (SURE_BLOW, SURE_FLUX). */
  sure?: true;
  /** A flame's: `mine` has not come off yet, and does when the server says so (EngineHeat.word). */ held?: true;
  mine: number[];
  gone?: true;
  theirs: number[];
  theirsGone?: true;
}

/** A Harm not yet told: when it was struck, their ship, what theirs was struck by, what was on the ship flown then, and what of that has come off. */
interface Owed {
  t: number;
  id: string;
  their: Mate;
  me: Me;
  had: number[];
  mine: Set<number>;
  target: Target;
  hits: Hit[];
  sure: boolean;
  /** The crash it is, for what theirs has not been dealt of its own budget. */
  crash?: Crash;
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
/** A flame of the ship flown (engineHeat.ts): where its nozzle is, about the planet, the way it blows, how far and how wide at the mouth (m), and the W in it that what stands in it takes. */
export interface Flame {
  at: Vec3;
  back: Vec3;
  far: number;
  mouth: number;
  spread: number;
  power: number;
  /** Another player's ship it is of (theirFlames); none: the ship flown. */ of?: string;
  /** What it burns off the ship flown waits for the server's word (NearShip.asks). */ hold?: boolean;
}
/** Why a ship nobody flies is gone, by what struck it last. */
const runInto = (v: number) => `run into at ${v.toFixed(1)} m/s`;
const hitGround = (v: number) => `hit the ground at ${v.toFixed(1)} m/s`;
/** W/m² a flame puts on a point (about the planet): none outside its cone or past its reach. */
const fluxAt = (f: Flame, p: Vec3) => {
  const to = sub(p, f.at);
  const along = dot(to, f.back);
  if (along <= 0 || along >= f.far) return 0;
  const wide = f.mouth + f.spread * along;
  if (len(sub(to, scale(f.back, along))) > wide) return 0;
  return (f.power / (Math.PI * wide * wide)) * (1 - along / f.far);
};
/** m/s of a blow, at realistic strength, and W/m² of a flame (what holds a skin at 3000 K) that no ship takes unharmed: far past what any part is made for. */
const SURE_BLOW = 100;
const SURE_FLUX = 0.8 * 5.67e-8 * 3000 ** 4;
/** s a part of another ship is past what it takes before a flame has it off. */
const BURNS_AFTER = 2;
/** K at which a torn-off part in a flame burns up: what a plain hull takes (a piece doesn't keep what its parts were). */
const LOOSE_BURNS = 1300;
/** Something going up, not yet felt by the others. */
interface Blast {
  at: Vec3;
  /** What goes off, kg of Kerolox, and what it pushes with, the blow counted in (boom.ts pushes). */
  fuel: number;
  force: number;
  /** The ship it was ("": the one flown). */
  from: string;
  /** When `at` was where it went up, and what it went up with: it is carried on to when it reaches the others. */
  since?: number;
  of?: Body3;
  /** One set off between steps: where the step it died in ended, which is as far as those awake have got. */
  till?: number;
  /** A piece that came off: the page has been told (loose.ts bang), and it only pushes and dents. */
  piece?: true;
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
  /** What is in it, and the parts its crew are in. */
  aboard(): Aboard;
  seats(): number[];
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
  /** It has lost something since it was last weighed (reshape). */
  lighter?: true;
  /** What the ground has done to it lately. */
  blow: OneBlow;
  /** How it came down on the ground, m/s over it: what it was doing when it last touched nothing, and when. */
  came: { t: number; v: Vec3 };
  dead: string;
  /** K of each part that a flame has heated (scorch), and for how many s it has been past what it takes. */
  hot?: Map<number, { K: number; over: number }>;
  /** Linked: when it was last told to stand in a flame of the ship flown (harmed()). */
  litAt?: number;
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
/** m from the ship flown within which debris in the air is simulated. */
const DEBRIS_REACH = 3000;
/** Debris awake at once, at most: by the quality level (the page says), never under 8. */
const DEBRIS_AWAKE = 8;
let awakeMost = DEBRIS_AWAKE; // (of the module: a new flight's crowd keeps to it too)
export const setDebrisAwake = (most: number) =>
  void (awakeMost = Math.max(DEBRIS_AWAKE, most || 0));
/** s for which a piece that has come off counts as new. */
const NEWBORN = 2;
const newborn = (b: Body3, t: number) => {
  const s = (b as Partial<Mate>).ship;
  return !!s?.debris && t - (s.born ?? -Infinity) < NEWBORN;
};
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
/**
 * Small steps of those going through a touch by themselves, in one step of the flight, before the rest of it is taken in
 * one. A few are what it takes; only what spins hard at a gap a hair over MARGIN asks for thousands.
 */
const SMALL_STEPS = 64;
/** m/s at which what touches strikes (hit): under it, it only pushes. */
const STRIKES = 0.5;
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

/** The hardest contact of two parts in a step. names: of the two bodies; key: and of the parts. */
interface Touch {
  c: Point;
  u: number;
  names: string;
  key: string;
}
/** J that two bodies closing at u m/s have between them, by their whole masses: what slides past is none of it. */
function closingEnergy(a: Body3, b: Body3, u: number) {
  const M = !a.invM ? b.m : !b.invM ? a.m : (a.m * b.m) / (a.m + b.m);
  return 0.5 * M * u * u;
}
/** J that these bodies move with about their common centre (about what is fixed, where something among them is). */
function motionOf(bodies: readonly Body3[]) {
  const moved = bodies.filter((b) => b.invM);
  const fixed = bodies.find((b) => !b.invM);
  const M = moved.reduce((s, b) => s + b.m, 0);
  const V =
    fixed?.v ??
    moved.reduce((s, b) => add(s, scale(b.v, b.m / M)), [0, 0, 0] as Vec3);
  let has = 0;
  for (const b of moved) {
    const v = len(sub(b.v, V));
    const w = qRotate(conj(b.q), b.w);
    const spins = b.I[0] * w[0] ** 2 + b.I[1] * w[1] ** 2 + b.I[2] * w[2] ** 2;
    has += 0.5 * (b.m * v * v + spins);
  }
  return has;
}
/** Of each contact's energy, ½·mu·u², how much there is to give: those that touch in one step have between them no more than they move with. */
function sharesOf(found: readonly Touch[]) {
  const top = new Map<Body3, Body3>();
  const of = (b: Body3): Body3 => {
    const up = top.get(b);
    return up && up !== b ? of(up) : b;
  };
  for (const { c } of found) top.set(of(c.a), of(c.b));
  const sets = new Map<Body3, { E: number; bodies: Set<Body3> }>();
  for (const { c, u } of found) {
    const k = of(c.a);
    let s = sets.get(k);
    if (!s) sets.set(k, (s = { E: 0, bodies: new Set() }));
    s.E += 0.5 * c.kn * u * u;
    s.bodies.add(c.a).add(c.b);
  }
  const share = new Map<Body3, number>();
  for (const [k, { E, bodies }] of sets) {
    const has = motionOf([...bodies]);
    share.set(k, E > has ? has / E : 1);
  }
  return found.map(({ c }) => share.get(of(c.a))!);
}

/** The part (-1: none) with a corner nearest, by `far`. */
function nearestPart(
  hulls: readonly Hull[],
  on: (part: number) => boolean,
  far: (p: Vec3, part: number) => number,
) {
  let part = -1;
  let least = Infinity;
  for (const h of hulls) {
    if (h.part < 0 || !on(h.part)) continue;
    for (const p of h.pts) {
      const d = far(p, h.part);
      if (d < least) {
        least = d;
        part = h.part;
      }
    }
  }
  return part;
}

/** What has met between two bodies in one blow (names: theirs), and of the ships, the parts it has met. */
interface Crash {
  t: number;
  E0: number;
  E: number;
  /** It is over, and what was left of it has gone where it goes. */
  done?: true;
  sides: Map<Mate | "me", Side>;
}
interface Side {
  m: number;
  /** Of the collision's energy, the share that is its own: the other's mass of both (all, against what does not give). */
  own: number;
  /** J of it that has been dealt: to its own parts, and by their wrecks into the other ship. */
  used: number;
  /** What ran into it. */
  name: string;
  quiet?: boolean;
  met: Map<number, Met>;
}
/** A crash is over when nothing has met for this long, s (still within the one blow). */
const OVER = ONE_BLOW - 0.05;

/** A ship's mass and, of a collision's energy with o, its own share: by the other's mass, all if that cannot be moved. */
const ownShare = (b: { m: number }, o: { m: number; invM: number }) => ({
  m: b.m,
  own: o.invM ? o.m / (b.m + o.m) : 1,
});
/** J of side i's budget that a contact dealt: to its own part, less what the other's wreck brought, and what its wreck took over. */
const used = (two: readonly Hit[], i: number) =>
  two[i].J - (two[i].carried ?? 0) + (two[1 - i].carried ?? 0);

/** What each contact pushed with, to begin the next step with. */
type Held = Map<string, { p: number; f: [number, number] }>;
type Loosed = ReturnType<Loose["near"]>;
/** The step under way, as those going through it by themselves need it. most: of a push kept over a step so long. */
interface Run {
  h: number;
  /** How far of it they can go before the first touch. */
  first: number;
  B: Body;
  t: number;
  me: Me;
  /** All of the step, in its order: a pair is named and kept by which of the two comes first. */
  all: Body3[];
  list: Mate[];
  still: Set<Body3>;
  apart: Set<Body3>;
  pieces: Loosed;
  struck: Struck;
  most: (h: number) => number;
}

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
  /** Where the ship flown last was, about the planet, and what was touching or about to be in the last step: debris is ranked by these. */
  private from: Vec3 = [0, 0, 0];
  private met = new Set<Body3>();
  /** Torn-off parts, solid (loose.ts). */
  readonly loose = new Loose();
  /** What stands fixed on the ground, solid (statics.ts). */
  readonly statics = new Statics();
  private held: Held = new Map();
  /** Pieces that were in each other when first seen: they don't push until they have been apart. */
  private inside = new Set<string>();
  private seen = new Set<string>();
  private out: Moved[] = [];
  private bumps: Bump[] = [];
  private harms: Harm[] = [];
  /** Harm whose blow is still going through the ship flown: told when that is over, with all it has taken off it. */
  private owed: Owed[] = [];
  private clashes: Clash[] = [];
  private blasts: Blast[] = [];
  /** Loose pieces a flame has warmed (scorch): K, and s past what they take. */
  private warm = new WeakMap<object, { K: number; over: number }>();
  /** When each pair last threw sparks. */
  private sparked = new Map<string, number>();
  /** Blasts gone off so far: each has a name of its own in what a blow has put in (impact.ts put). */
  private blown = 0;
  /**
   * The ship flown, where and when the last step saw the end of it. flight.ts keeps it where that step began, which is not
   * where it went up.
   */
  private died?: { at: Vec3; of: Body3; since: number; till: number };
  /** The ship flown has gone up, at `at` about the planet unless a step here saw it. */
  blow(at: Vec3, fuel: number, force: number) {
    this.blasts.push({ at, ...this.died, fuel, force, from: "" });
  }
  /** Each ship's last blow: not again at once. */
  private struck = new Map<string, number>();
  /** With another player's ship: the push of its contacts this end has had, and of those it says it had, N·s. t: the last. */
  private pushedBy = new Map<string, { t: number; said: number; got: number }>();
  /** Parts of the ship flown that their word struck, by ship and part: not again by a contact found here. */
  private byWord = new Map<string, number>();
  /** Between two bodies, within one blow: the energy the collision had (E0, J), and what of it has been dealt. */
  private dealt = new Map<string, Crash>();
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

  /** Nothing but debris is awake here. */
  get debrisOnly() {
    const up = [...this.mates.values()].filter((x) => x.awake);
    return up.length > 0 && up.every((x) => x.ship.debris) && !this.loose.busy;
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
        this.reshape(was);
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
        came: { t: -Infinity, v: [0, 0, 0] },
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
    this.met.clear();
    this.died = undefined;
    this.close.clear();
    this.numbers.clear();
    this.held.clear();
    this.inside.clear();
    this.seen.clear();
    this.struck.clear();
    this.outside.clear();
    this.domes.forget();
    this.statics.clear();
    this.pushedBy.clear();
    this.byWord.clear();
    this.dealt.clear();
    this.sparked.clear();
    this.clashes = [];
    this.blasts = [];
    this.out = [];
    this.bumps = [];
    // (it was that ship's: what is owed or not yet read would be told as the next one's)
    this.harms = [];
    this.owed = [];
    this.holds = [];
    this.touching = this.bears = false;
  }

  /** A shield is between them: they never touch, and nothing here damages either. */
  private guarded(x: Mate) {
    return !x.ship.open && this.shielded(x.ship);
  }
  /** A shield is up, ours or theirs: nothing that happens between them does damage, through a hole in it either. */
  private shielded(s: NearShip) {
    return s.how !== "mine" && (this.up || !!s.shield || !!s.safe);
  }
  /**
   * A blow between the ship flown and another player's (x). mine: on the ship flown, and done to it. theirs: on theirs
   * (null: not known here), where it is only worked out what it must have lost: their game does it. False: the ship flown
   * is gone.
   */
  private between(
    me: Me,
    x: Mate,
    mine: Hit,
    theirs: Hit | null,
    struck: Struck,
    t: number,
    crash?: { names: string; most: number; used: number },
  ): boolean {
    const { id } = x.ship;
    // (one telling for each ship and step: whatever else of the two was struck then comes under it)
    let owed = this.owed.find((o) => o.t === t && o.id === id);
    if (!owed) {
      const had = me.def.parts.flatMap((_, i) => (me.on(i) ? [i] : []));
      const target = targetOf(x);
      // (as it is now: what their game says it has lost by the time it is told is not taken off first)
      const on = target.def.parts.map((_, i) => target.fitted(i));
      target.fitted = (i) => on[i];
      const mine = new Set<number>();
      const got = { t, id, their: x, me, had, mine, target, hits: [], sure: false };
      this.owed.push((owed = got));
    }
    if (theirs && crash) {
      const side = { name: "", ...ownShare(x, me) };
      this.meet(crash.names, x, side, theirs, crash.most, crash.used);
      owed.crash = this.dealt.get(crash.names);
      owed.hits.push(theirs);
      owed.sure ||= theirs.u >= takes(SURE_BLOW);
    }
    const alive = struck(mine, x.ship.name, x.ship.debris);
    this.gather(owed);
    if (!alive) {
      this.owed = this.owed.filter((o) => o !== owed);
      this.tellOwed(owed, true);
    }
    return alive;
  }
  /** What of the ship flown has come off since, of what was on: not what has been staged off. */
  private gather({ me, had, mine }: Owed) {
    for (const i of had)
      if (!me.on(i) && attachedAt(me.def, me.def.parts[i].seg, me.stage))
        mine.add(i);
  }
  private tellOwed(o: Owed, gone: boolean) {
    const { id, mine, target, hits, sure, crash } = o;
    const side = crash?.sides.get(o.their);
    const left = crash && side ? this.undealt(crash, side) : 0;
    const got = hits.length ? settle(target, hits, level, left) : null;
    // (given once, though several tellings are of one crash)
    if (hits.length && side) side.used += left;
    const theirs = got?.lost ?? [];
    if (!(mine.size || gone || theirs.length || got?.gone || sure)) return;
    this.harms.push({
      id,
      kind: "hit",
      mine: [...mine],
      ...(gone ? { gone: true as const } : {}),
      theirs,
      ...(got?.gone ? { theirsGone: true as const } : {}),
      ...(sure ? { sure } : {}),
    });
  }
  /** What is owed and over is told (def: the ship flown's now; another than it was, its parts are no longer those). */
  private settleOwed(t: number, def?: Compiled) {
    this.owed = this.owed.filter((o) => {
      if (!def || def === o.me.def) {
        this.gather(o);
        if (t >= o.t && t - o.t < ONE_BLOW) return true;
      }
      this.tellOwed(o, false);
      return false;
    });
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
  /** What it has lost moves its middle and changes its weight. */
  private reshape(x: Mate) {
    delete x.lighter;
    const mid = x.mid;
    this.shape(x);
    const moved = qRotate(x.q, sub(x.mid, mid));
    x.com = add(x.com, moved);
    x.v = add(x.v, cross(x.w, moved));
    if (x.awake) x.invM = 1 / x.m;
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
   * Debris in the air near the ship flown (at: its middle) is awake, as a piece is from the moment it comes off; what is
   * far is left to itself again, and all of it when warping. What is left to itself is moved as in no air, so warp takes
   * what is in the air only if the ship flown can warp (warps), and one left so a while is not woken from there.
   */
  private rouse(
    body: number,
    t: number,
    at: Vec3,
    hurried: boolean,
    warps: boolean,
  ) {
    this.from = at;
    // (more than the cap only just after it has dropped)
    for (const x of this.debrisUp().slice(awakeMost)) this.release(x, t);
    const wanted: Mate[] = [];
    for (const x of this.mates.values()) {
      const s = x.ship;
      if (!s.debris || s.how !== "mine" || x.dead) continue;
      if (!x.awake) {
        // (its state is old: the idle run brings it down)
        if (s.state.mode !== "flight" || t - s.state.t > 1) continue;
        this.place(x, t);
      }
      const B = BODIES[body];
      const here =
        this.bodyOf(x, t) === body &&
        !(hurried && (warps || len(x.com) - B.radius > B.railsFloor));
      if (here && len(sub(x.com, at)) < DEBRIS_REACH) wanted.push(x);
      else if (x.awake) this.release(x, t);
    }
    wanted.sort((a, b) => this.rank(a, b));
    for (const x of wanted) this.wake(x, t);
    this.met.clear(); // (the steps to come say anew)
  }
  /** Which of two pieces of debris has the better claim to being awake: one being met, then the nearer to the ship flown. */
  private rank(a: Mate, b: Mate) {
    // (one awake gives up its place only to one nearer by more than ENGAGE: two as far off don't take turns)
    const far = (x: Mate) =>
      len(sub(x.com, this.from)) - (x.awake ? ENGAGE : 0);
    return (
      Number(this.met.has(b)) - Number(this.met.has(a)) ||
      far(a) - far(b) ||
      (a.ship.id < b.ship.id ? -1 : 1)
    );
  }

  /**
   * How long from t, at most dt, before some ship comes within reach of this one. me: the flown ship's middle and speed
   * at t + s. 0: it is now; dt: not within it. hurried: warp is asked for, which debris never stops; warps: the ship
   * flown can go that fast now.
   */
  /** A crash is not over yet, or is to be gone through: to be stepped, however far apart they are by now. */
  ending(t: number) {
    for (const d of this.dealt.values())
      if (!d.done && t >= d.t && t - d.t < 1) return true;
    return false;
  }
  meets(
    body: number,
    t: number,
    dt: number,
    radius: number,
    me: (s: number) => { com: Vec3; v: Vec3 },
    moving: boolean,
    hurried = false,
    warps = hurried,
  ): number {
    this.rouse(body, t, me(0).com, hurried, warps);
    if (this.busy || this.ending(t)) return 0;
    let first = dt;
    const mu = BODIES[body].mu;
    for (const x of this.mates.values()) {
      // (debris never holds warp back)
      if (x.dead || (hurried && x.ship.debris) || this.bodyOf(x, t) !== body)
        continue;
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
    return this.sweep(h, me, all);
  }
  /**
   * How far of h these can be stepped together before something is in something. found: told of each two that would be
   * before h is up.
   */
  private sweep(
    h: number,
    me: Me,
    all: Body3[],
    found?: (a: Body3, b: Body3) => void,
  ): number {
    let short = h;
    const among = new Set<Body3>(all);
    for (const x of this.mates.values()) {
      if (x.dead || !this.guarded(x) || !among.has(x)) continue;
      for (const b of [me, ...this.mates.values()]) {
        if (b !== me && !(b as Mate).awake) continue;
        if (!among.has(b)) continue;
        const d = sub(b.com, x.com);
        const far = len(d);
        const gap = far - b.radius - x.radius - SKIN;
        const closing = -dot(sub(b.v, x.v), scale(d, 1 / (far || 1)));
        if (gap > MARGIN && closing * h > gap) {
          short = Math.min(short, Math.max(1e-7, gap / closing));
          found?.(b, x);
        }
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
        // (told of them, each two are gone through for themselves: none is passed over for what another two have found)
        let step = found ? h : short;
        this.pairs(a, b, step, (x, y) => {
          const key = x.i * PAIR + y.i;
          const clear = far.get(key);
          if (
            clear !== undefined &&
            clear - gone >
              MARGIN +
                (len(rel) + len(a.w) * a.radius + len(b.w) * b.radius) * step
          ) {
            return;
          }
          const g = gap(x.s, y.s);
          far.set(key, g.d + gone);
          const closing =
            Math.max(0, -dot(rel, g.n)) +
            len(a.w) * (len(sub(x.s.c, a.com)) + x.s.r) +
            len(b.w) * (len(sub(y.s.c, b.com)) + y.s.r);
          // (touching: the contacts hold it. One that strikes is told: what it pushes may fly into a third)
          if (g.d <= MARGIN) {
            if (closing > STRIKES) found?.(a, b);
            return;
          }
          if (closing * step > g.d) {
            step = Math.max(1e-7, g.d / closing);
            short = Math.min(short, step);
            found?.(a, b);
          }
        });
      }
    }
    return short;
  }
  /**
   * Those that would be in something within h, and all that are within reach of them: they are stepped on their own
   * (through). still: what nothing moves, which is met from both sides.
   */
  private headingIn(h: number, me: Me, all: Body3[], still: Set<Body3>) {
    const out = new Set<Body3>();
    /** m/s the fastest two of them close at: a blow passes on no more than twice that. */
    let fast = 0;
    const first = this.sweep(h, me, all, (a, b) => {
      out.add(a).add(b);
      fast = Math.max(fast, len(sub(a.v, b.v)));
    });
    for (const b of still) out.delete(b);
    // (a set goes on to what is added to it)
    for (const a of out)
      for (const b of all)
        if (
          !out.has(b) &&
          !still.has(b) &&
          within(
            a.com,
            b.com,
            a.radius + b.radius + MARGIN + (len(sub(a.v, b.v)) + 2 * fast) * h,
          )
        )
          out.add(b);
    return { apart: out, first };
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
    this.from = me.com;
    this.settleOwed(t, me.def);
    this.holds = [];
    this.touching = this.bears = false;
    const gone = this.blasts.length;
    this.died = undefined;
    const turn: Vec3 = spinVec(B);
    const grounds: Session[] = ground ? [ground] : [];
    const here = [...this.mates.values()].filter(
      (x) => !x.dead && this.bodyOf(x, t) === B.id,
    );
    for (const x of here) if (!x.awake) this.place(x, t);
    // (weighed anew at the next step, as the ship flown is)
    for (const x of here) if (x.lighter) this.reshape(x);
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
        // (the cap or not: asleep, it would be a wall to the ship flown)
        this.wake(x, t, true);
      }
    }
    for (const x of list) if (x.awake) this.fall(x, B, t, h, turn, grounds);
    const pieces = this.loose.near(B, t, [me, ...this.mates.values()]);
    grounds.push(...this.loose.fall(pieces, B, t, h, turn));
    let all: Body3[] = [me, ...list, ...pieces];
    const statics = this.statics.near(B, t, all);
    all.push(...statics);
    const still = new Set<Body3>([
      ...statics,
      ...list.filter((x) => x.ship.how === "other"),
    ]);
    // What is about to run into something goes through it by itself, after the rest has been solved and moved.
    const { apart, first } = this.headingIn(h, me, all, still);
    for (const b of apart) this.met.add(b); // (to be met: awake, however far down the cap)
    const rest = () =>
      apart.size ? all.filter((b) => !apart.has(b)) : (all as Body3[]);
    const before = { seen: this.seen, held: this.held };
    let points = this.contacts(rest(), me, h, t);
    let woke = this.roused(points, pieces, list, B, t, h, me);
    if (woke) {
      for (const x of list)
        if (x.awake && x.t !== t + h) this.fall(x, B, t, h, turn, grounds);
      grounds.push(...this.loose.fall(pieces, B, t, h, turn));
      // Waking may have put another out, for the cap.
      all = all.filter((b) => !isLoose(b) || !b.dead);
      this.loose.again();
      points = this.contacts(rest(), me, h, t);
    }
    let alive = this.hit(points, t, me, struck);
    alive = this.onward(t, { me, struck }, alive);
    this.stamp(gone, me, t, t);
    if (!alive) this.die(me, t, t + h);
    this.born(pieces, B, t);
    this.shields(h, B, me, list, (b) => !apart.has(b));
    this.press(points, grounds);
    // Move: the grounded ones by their ground session, the rest here.
    if (!apart.has(me)) {
      if (ground) ground.move();
      else advance(me, h);
    }
    for (const x of list) {
      if (x.awake && !x.dead && !apart.has(x)) {
        const s = this.sessions.get(x);
        if (s) s.move();
        else advance(x, h);
      }
    }
    this.loose.move(
      pieces.filter((p) => !apart.has(p)),
      h,
    );
    const heaviest = Math.max(me.m, ...list.map((x) => x.m));
    const kept: Held = new Map();
    const most = (dt: number) => ((dt * B.mu) / dot(me.com, me.com)) * heaviest;
    let ran: Point[] = [];
    if (apart.size) {
      const seen = this.seen;
      this.seen = before.seen;
      this.held = before.held;
      const run = {
        h,
        first,
        B,
        t,
        me,
        all,
        list,
        still,
        apart,
        pieces,
        struck,
        most,
      };
      ({ alive, points: ran } = this.through(run, alive));
      this.seen = new Set([...seen, ...this.seen]);
      for (const [key, was] of this.held) kept.set(key, was);
    }
    this.ease(points, grounds);
    for (const [x, was] of posed) if (!apart.has(x)) this.shoved(x, was, t);
    for (const p of pieces) p.ground.ease(most(h));
    this.keep(points, me, most(h), kept);
    this.held = kept;
    points = [...points, ...ran];
    this.met = new Set([...apart, ...points.flatMap((c) => [c.a, c.b])]);
    this.scrapes(points, t, me);
    alive = this.explode(B, t + h, me, struck, alive);
    for (const x of list) if (x.awake) this.ripple(x, h);
    for (const x of list)
      if (x.awake && !x.dead) this.settle(x, B, t + h, h, me, points);
    for (const p of this.loose.finish(
      pieces,
      B,
      t + h,
      h,
      points,
      [me, ...list],
      t0,
    )) {
      const fuel = Math.min(LITTLE, p.fire ?? 0);
      const at = p.com;
      this.blasts.push({ at, fuel, force: fuel, from: "a piece", piece: true });
    }
    alive = this.explode(B, t + h, me, struck, alive);
    if (!alive) this.die(me, t + h, t + h);
    return alive;
  }

  /**
   * What a blow in this step has torn off the ship flown, where it was then (wear.ts shed), joins the pieces: moved with
   * the rest for what is left of the step, or it would be left that far behind.
   */
  private born(pieces: Loosed, B: Body, t: number): Loosed {
    const out = this.loose
      .awake(B.id)
      .filter((p) => p.born === t && !pieces.includes(p));
    pieces.push(...out);
    return out;
  }
  private die(me: Me, since: number, till: number) {
    this.died ??= { at: me.com, of: me, since, till };
  }
  /**
   * The blasts from `from` on were set off before anything moved: by the ship flown (its place as of t: flight.ts moves it
   * when the step is done), or by a ship here (as of now).
   */
  private stamp(from: number, me: Me, t: number, now: number) {
    for (const b of this.blasts.slice(from)) {
      b.since = b.from ? now : t;
      b.of ??= me;
    }
  }
  /** What a ship at rest feels wakes it, and it is moved like any other from this step on; litter too. */
  private roused(
    points: Point[],
    pieces: Loosed,
    list: Mate[],
    B: Body,
    t: number,
    h: number,
    me: Me,
  ): boolean {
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
          this.wake(x, t, other === me);
          woke = true;
        }
      }
    }
    // Litter is moved by a touch of something that moves.
    return this.loose.wakes(points, pieces, h, woke);
  }
  /** The contacts push: what they pushed with last, then turn about with the grounds. */
  private press(points: Point[], grounds: Session[]) {
    for (const c of points) {
      const J = add(
        scale(c.n, c.p),
        add(scale(c.t1, c.f[0]), scale(c.t2, c.f[1])),
      );
      push(c.a, c.ra, J);
      push(c.b, c.rb, scale(J, -1));
    }
    for (let i = 0; i < TURNS; i++) {
      for (const s of grounds) s.solve(true);
      this.round(points, true);
    }
  }
  /** After the move: the pushing apart is taken out of the speeds again. */
  private ease(points: Point[], grounds: Session[]) {
    for (let i = 0; i < 4; i++) {
      for (const s of grounds) s.solve(false);
      this.round(points, false);
    }
    for (const s of grounds) s.done();
  }
  private round(points: Point[], out: boolean) {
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
  }
  /** What the solver gave another player's ship, which its pose does not have yet. */
  private shoved(x: Mate, was: Vec3, t: number) {
    const dv = sub(x.v, was);
    if (len(dv) <= 1e-3) return;
    x.shove = x.shove
      ? { ...x.shove, dv: add(x.shove.dv, dv) }
      : { dv, t0: t, from: x.ship.pose! };
  }
  /**
   * What pushes in the next step to begin with is no more than the weight of the heaviest (most): a blow is over with its
   * step. (Carried on, it goes through something light between a ship and the ground, and throws the ship up.) And what
   * bears on the ship flown.
   */
  private keep(points: Point[], me: Me, most: number, held: Held) {
    for (const c of points) {
      const k = Math.min(1, most / (c.p || 1));
      held.set(c.key, { p: c.p * k, f: [c.f[0] * k, c.f[1] * k] });
      if (c.p > 0 && (c.a === me || c.b === me)) {
        this.touching = true;
        this.holds.push(c.a === me ? c.ra : c.rb);
        // (n: the way it pushes a)
        this.bears ||= dot(c.n, norm(me.com)) * (c.a === me ? 1 : -1) > 0.7;
      }
    }
  }
  /**
   * The step again for those about to run into something (apart) and no others: in as many small ones as it takes to
   * reach the touch and go through it. Their own forces are in their speeds already, and the ground has had its say.
   */
  private through(run: Run, alive: boolean) {
    const { h, B, t, me, list, still, apart, pieces, struck, most } = run;
    const turn = spinVec(B);
    const hit: Point[] = [];
    let moving = [...apart];
    // (gone already: it goes on by itself to where the step ends, and the others are still judged)
    if (!alive && moving.includes(me)) {
      advance(me, h);
      moving = moving.filter((b) => b !== me);
    }
    const gone = (b: Body3) =>
      isLoose(b) ? b.dead : b !== me && !!(b as Mate).dead;
    const placed = list.filter((x) => apart.has(x) || still.has(x));
    for (let s = 0, n = 0; h - s > 1e-9; n++) {
      const now = t + s;
      for (const x of placed) if (!x.awake) this.place(x, now);
      const posed = placed.filter(
        (x) => x.ship.how === "linked" && x.ship.pose,
      );
      const was = posed.map((x) => x.v);
      moving = moving.filter((b) => !gone(b));
      if (!moving.length) break;
      const among = () => {
        const out = run.all.filter(
          (b) =>
            !gone(b) &&
            (moving.includes(b) || (still.has(b) && list.includes(b as Mate))),
        );
        out.push(...this.statics.near(B, now, out));
        return out;
      };
      this.loose.again();
      const before = this.blasts.length;
      let all = among();
      // (the first has been measured already, and is not measured again: what is kept of it would pass some over)
      // (past SMALL_STEPS the rest in one: what is about to touch in it is still held back, by contacts that reach ahead)
      const dt = !s
        ? run.first
        : n < SMALL_STEPS
          ? this.sweep(h - s, me, all)
          : h - s;
      const up = new Set(list.filter((x) => x.awake));
      let points = this.contacts(all, me, dt, now);
      if (this.roused(points, pieces, list, B, now, dt, me)) {
        const grounds: Session[] = [];
        for (const x of list)
          if (x.awake && !up.has(x)) this.fall(x, B, now, h - s, turn, grounds);
        grounds.push(...this.loose.fall(pieces, B, now, h - s, turn));
        this.press([], grounds);
        all = among();
        this.loose.again();
        points = this.contacts(all, me, dt, now);
        this.ease([], grounds);
      }
      const ok = this.hit(points, now, me, struck);
      const dies = alive && !ok;
      this.stamp(before, me, run.t, now);
      /** The ship flown is stepped here; otherwise it has been moved to where the step ends already. */
      const flies = moving.includes(me);
      const join = () => {
        // (what comes off it where the step ends is there already)
        for (const p of this.born(pieces, B, run.t))
          if (flies) {
            run.all.push(p);
            moving.push(p);
          }
      };
      join();
      this.shields(dt, B, me, list, (b) => apart.has(b));
      this.press(points, []);
      // The blows have changed how they go: no further than takes nothing into anything at the speeds they have now.
      const go = n < SMALL_STEPS ? this.sweep(dt, me, all) : dt;
      for (const b of moving)
        if (b === me || isLoose(b) || (b as Mate).awake) advance(b, go);
      this.ease(points, []);
      posed.forEach((x, i) => this.shoved(x, was[i], now));
      // What has gone up is felt at once, as far as this small step goes.
      let ended = dies;
      if (this.blasts.length) {
        const awake = new Set(list.filter((x) => x.awake));
        const late = new Set<Body3>(
          [me, ...awake].filter((b) => !moving.includes(b)),
        );
        const living = alive && !dies;
        const till = { has: (b: Body3) => late.has(b), till: t + h };
        if (!this.explode(B, now + go, me, struck, living, till) && living)
          ended = true;
        join();
        // (woken by it, and not stepped here: on to where the step ends)
        for (const x of list)
          if (x.awake && !awake.has(x) && !moving.includes(x)) {
            advance(x, t + h - now - go);
            x.t = t + h;
          }
      }
      if (moving.includes(me)) {
        this.holds = [];
        this.bears = false;
      }
      const held: Held = new Map();
      this.keep(points, me, most(go), held);
      this.held = held;
      hit.push(...points);
      s += go;
      // (gone, it is no longer stepped: the others are, to the end)
      if (ended) {
        // (as of where it is now: it has moved)
        this.die(me, flies ? now + go : t + h, t + h);
        alive = false;
        if (flies) advance(me, h - s);
        moving = moving.filter((b) => b !== me);
      }
    }
    return { alive, points: hit };
  }

  /**
   * The bubbles. Only what is moved here is thrown off, never the other player's. Not what rests on the ground; and in
   * flight not one coasting into which the other is burning: the other's own game throws that one off.
   */
  private shields(
    h: number,
    B: Body,
    me: Me,
    list: Mate[],
    of: (b: Body3) => boolean,
  ) {
    for (const x of list) {
      for (const b of [me, ...list]) {
        if (
          b === x ||
          !of(b) ||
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
      const q = 0.5 * rho * sp * sp;
      const open = c.chutes.map((ch, i) =>
        isOut(s.chuteT[i]) && x.on(ch.part)
          ? openShare(t - s.chuteT[i], ch.half, q)
          : 0,
      );
      const i = s.stageIdx;
      // (tail first it meets the air blunt; side on, as nose first: nothing else holds it here)
      const on = sp > 1 ? dot(qRotate(x.q, [0, 1, 0]), rel) / sp : 1;
      const end = 1 + Math.max(0, -on) * (c.back[i] - 1);
      const held =
        dragOf(B, alt, sp, c.cd[i] * c.area[i] * end, c.wave[i], { rho }) +
        dragOf(B, alt, sp, silkOf(c, open), null, { rho });
      a = sub(a, scale(rel, Math.min(1 / h, held / x.m)));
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
    const wheels = wheelsOf(c.parts)?.list;
    const drives = wheels
      ? new Map(
          wheels.map((w) => [
            w.part,
            {
              turn: 0,
              v: 0,
              most: x.flats.has(w.part) ? w.tire.brake / 4 : w.tire.brake,
              grip: 1,
            },
          ]),
        )
      : null;
    if (!x.ground.touching && !x.ground.legsTake(t))
      x.came = { t, v: sub(x.v, surfaceVelocity(B, x.com)) };
    const g = B.mu / B.radius ** 2;
    const legs = c.parts.filter((_, i) => isLeg(c, i) && x.on(i)).length;
    const blows = this.blowsOn(x);
    blows.drop();
    const session = x.ground.begin(
      B,
      t,
      x,
      x.mid,
      len(turn),
      h,
      drives,
      (point, raw, along, n, falls, bears) => {
        const spent = x.blow.on(t) ? new Set<number>() : x.flats; // (the damper this blow spends is still good for the rest of it)
        const strut =
          point.wheel || (point.leg && !spent.has(point.part)) ? bears : null;
        const came = comesAt(
          strut?.came ?? raw,
          Math.max(0, -dot(x.came.v, n)),
          t - x.came.t,
          falls,
          gear && legs > 0,
          point.part >= 0 ? partDef(c.parts[point.part].def) : undefined,
        );
        const into = strut ? raw : came;
        if (into < 0.5 && along < 2 && !strut?.past) return null;
        if (point.part >= 0 && !x.on(point.part)) return 0; // another corner of what has just come off
        const nose = Math.max(-1, Math.min(1, dot(qRotate(x.q, [0, 1, 0]), n)));
        const tail = c.heatBot[s.stageIdx].id;
        const {
          speed,
          as,
          own,
          bends,
          gear: onGear,
        } = against(
          {
            legs: gear && ![...x.lost, ...x.broken].some((i) => isLeg(c, i)),
            tail: tail >= 0 && x.on(tail) ? tail : -1,
            each: (x.m * g) / Math.max(1, legs),
            tough: c.tough[s.stageIdx],
            home: c.home[s.stageIdx],
            pod: null,
            flat: spent,
            part: (i) => partDef(c.parts[i].def),
          },
          B.id,
          point,
          into,
          along,
          (Math.acos(nose) * 180) / Math.PI,
          dot(n, norm(x.com)) > 0.95,
          strut,
          came,
        );
        this.rammed.delete(x);
        const why = hitGround(speed);
        const got = blows.strike(
          this.stricken(x, t, () => why),
          {
            part: point.part,
            v: speed,
            into,
            safe: as,
            as,
            own,
            J: onGear ? (bends ?? 0) : 0.5 * x.m * Math.min(speed, into) ** 2,
            kind: onGear ? GEAR : IMPACT,
            t,
          },
        );
        return x.dead ? Infinity : got;
      },
    );
    if (x.dead) blows.drop();
    else blows.pass(this.stricken(x, t, () => ""));
    if (!session) return;
    grounds.push(session);
    this.sessions.set(x, session);
  }

  /** Ships nobody flies whose last blow was another body's, not the ground's. */
  private rammed = new WeakSet<Mate>();
  /** The blows of each ship nobody flies (impact.ts). */
  private blows = new WeakMap<Mate, Blows>();
  private blowsOn(x: Mate) {
    let blows = this.blows.get(x);
    if (!blows) this.blows.set(x, (blows = new Blows()));
    return blows;
  }
  /** Such a ship as its blows go: by the rules the ship flown goes by (wear.ts), at sim time t. */
  private stricken(x: Mate, t: number, why: (v: number) => string): Stricken {
    const { craft: c } = x.ship;
    return {
      sizing: () => {
        const s = x.ship.state;
        const gear = gearDown(c, s);
        const ship = {
          def: c,
          stage: s.stageIdx,
          gear,
          fitted: x.on,
          aboard: s,
          seats: seatsOf(s),
        };
        return [ship, x.m, `${s.stageIdx} ${x.lost.size} ${gear} ${x.m}`];
      },
      judge: (part, v, { as, own, kind }, tank) => {
        const s = x.ship.state;
        const r = verdictOf(
          {
            def: c,
            prop: s.prop,
            there: x.on,
            seats: seatsOf(s),
            flats: x.flats,
            broken: x.broken,
          },
          part,
          v,
          as,
          (what) => x.blow.same(t, what),
          tank,
        );
        if (!r) return null;
        this.take(x, { ...r, speed: v, safe: as }, why(v), t, part, kind);
        if (x.dead) return Infinity;
        const gives = r.what === "off" || r.what === "fold";
        return gives && r.part === part ? own : null;
      },
      jar: (i) => {
        if (!x.dead) this.jar(x, i, true, t);
      },
    };
  }
  /** h s of sim time: what a ship's blows put into it goes on from part to part (stress.ts). */
  private ripple(x: Mate, h: number) {
    const blows = this.blows.get(x);
    if (!blows?.busy || x.dead) return;
    const why = this.rammed.has(x) ? runInto : hitGround;
    const now = this.stricken(x, blows.t, why);
    blows.step(h, {
      sizing: now.sizing,
      jar: now.jar,
      judge: (...of) => (x.dead ? null : now.judge(...of)),
    });
  }
  /** When each part of a ship nobody flies last jarred what is on it (wear.ts jarOnce). */
  private jarredAt = new WeakMap<Mate, Map<number, number>>();
  private jar(x: Mate, part: number, hard: boolean, t = x.t) {
    const { craft: c, state: s } = x.ship;
    let jarred = this.jarredAt.get(x);
    if (!jarred) this.jarredAt.set(x, (jarred = new Map()));
    const i = jarOnce(
      jarred,
      t,
      c,
      part,
      hard,
      (k) => x.on(k) && !x.broken.has(k),
      (k) => s.mods?.[k]?.deploy?.at > 0.2,
      seatsOf(s).length > 0,
    );
    if (i >= 0) x.broken.add(i);
  }

  private contacts(all: Body3[], me: Me, h: number, t: number): Point[] {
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
        if (this.bubbled(me, a, b) || this.loose.passes(a, b, t)) continue;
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
          // (measured where they are now: this step's travel is still to come)
          far.set(own, g.d + gone - go);
          // (a piece just come off touches what it left: its spring alone parts them)
          const deep = newborn(a, t) || newborn(b, t) ? 0.005 : -0.05;
          if (!this.seen.has(key) && g.d < deep) this.inside.add(key);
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

  /** The ledger of pushes with another player's ship, begun anew after a lull. */
  private pushedWith(key: string, t: number) {
    let l = this.pushedBy.get(key);
    if (!l || !(t - l.t < 1.5 && t >= l.t))
      this.pushedBy.set(key, (l = { t, said: 0, got: 0 }));
    l.t = t;
    return l;
  }
  /** The ship flown, as far as a blow cares. */
  private flown(me: Me) {
    return {
      def: me.def,
      stage: me.stage,
      gear: me.gear,
      fitted: me.on,
      aboard: me.aboard(),
      seats: me.seats(),
    };
  }
  /** The strength of the part struck of a body (impact.ts): a wall, or what cannot be moved, does not give. */
  private strength(x: Body3, part: number, me: Me): Strength {
    if (!x.invM) return RIGID;
    // (a piece: the most is what turns it to chaff)
    if (isLoose(x))
      return {
        K: (x.m * x.limit) / difficulty().steps.folds ** 2,
        most: SHATTER * x.m * x.limit * (1 + 1e-9),
        moves: 1,
        kg: x.m,
      };
    const of = x === (me as Body3) ? this.flown(me) : targetOf(x as Mate);
    return strengthOf(of, part, x.m);
  }
  /**
   * Of this step's energy between two bodies (E), how much there is to give: all that is dealt within one blow is no
   * more than the collision had. names: of the two. What is then dealt of it is for the caller to add (spend).
   */
  private allows(
    names: string,
    a: Body3,
    b: Body3,
    u: number,
    E: number,
    t: number,
  ) {
    const was = this.dealt.get(names);
    const on = was && t - was.t < ONE_BLOW && t >= was.t ? was : null;
    // (and no more than they move with: a spinning tip closes faster than the two have to give)
    const has = Math.min(closingEnergy(a, b, u), motionOf([a, b]));
    // (the hardest they have been seen to close in this blow)
    const E0 = Math.max(on?.E0 ?? 0, has);
    const k = Math.min(1, Math.max(0, Math.min(has, E0 - (on?.E ?? 0))) / E);
    const sides = on?.sides ?? new Map();
    this.dealt.set(names, { t, E0, E: on?.E ?? 0, sides });
    return k;
  }
  private spend(names: string, J: number) {
    this.dealt.get(names)!.E += J;
  }
  /** A part of a ship has been met in a crash: hit, and `used`, J of its own budget that this contact dealt. */
  private meet(
    names: string,
    who: Mate | "me",
    side: Omit<Side, "met" | "used">,
    hit: Hit,
    most: number,
    used: number,
  ) {
    const { sides } = this.dealt.get(names)!;
    let s = sides.get(who);
    if (!s) sides.set(who, (s = { ...side, used: 0, met: new Map() }));
    s.used += used;
    if (!(hit.J <= (s.met.get(hit.part)?.hit.J ?? -1)))
      s.met.set(hit.part, { hit, most });
  }
  /** J of a ship's own budget in a crash that is still undealt. */
  private undealt(d: Crash, s: Side) {
    return Math.max(0, Math.min(d.E0 * s.own - s.used, d.E0 - d.E));
  }
  /**
   * A crash that is over: what each ship has not been dealt of its own budget goes on into the parts it met (impact.ts
   * leftover), never out of the other's. Those of another player's ship are its own game's. flown: null once the ship
   * flown is gone, and then nothing more can meet: the others' shares go on at once. False: that was the end of the ship
   * flown.
   */
  private onward(
    t: number,
    flown: { me: Me; struck: Struck } | null,
    alive: boolean,
  ) {
    for (const d of this.dealt.values()) {
      // (one left unstepped for long is past: nothing of it comes later)
      if (d.done || (flown && t - d.t < OVER) || !(t - d.t < 1)) continue;
      d.done = true;
      for (const [who, side] of d.sides) {
        if (who === "me" ? !flown : who.ship.how !== "mine") continue;
        const ship =
          who === "me"
            ? this.flown(flown!.me)
            : { ...targetOf(who), fitted: (i: number) => who.on(i) };
        const left = this.undealt(d, side);
        const more = leftover(side.met.values(), left, side.m, ship);
        for (const { hit, added } of more) {
          if (who === "me" ? !alive : who.dead) break;
          d.E += added;
          side.used += added;
          if (who === "me") alive = flown!.struck(hit, side.name, side.quiet);
          else {
            this.wake(who, t, true);
            // (never back: its own time may be a step on, and a blow before the last would count as a new one)
            who.t = Math.max(who.t, t);
            this.damage(who, hit);
          }
        }
      }
    }
    return alive;
  }
  /** New blows: what they break, and the bounce. False: the flown ship is gone (both have still been pushed). */
  private hit(points: Point[], t: number, me: Me, struck: Struck): boolean {
    // The hardest contact of each two parts that meet.
    const worst = new Map<string, Touch>();
    for (const c of points) {
      if (c.p > 0) continue;
      const u = -dot(sub(speedAt(c.a, c.ra), speedAt(c.b, c.rb)), c.n);
      // Only what gets there in this step.
      if (u < STRIKES || c.d + -u * 0.005 > MARGIN) continue;
      const names = c.key.slice(0, c.key.indexOf(" "));
      const [pa, pb] = parts.get(c)!;
      const key = `${names} ${pa} ${pb}`;
      if (u > (worst.get(key)?.u ?? 0)) worst.set(key, { c, u, names, key });
      c.least = Math.max(c.least, BOUNCE * u);
    }
    let alive = true;
    /** What was struck there is no longer on its ship. */
    const gone = (c: Point) => {
      const [pa, pb] = parts.get(c)!;
      return (pa >= 0 && !c.a.on(pa)) || (pb >= 0 && !c.b.on(pb));
    };
    // All that strike in this step, hardest first, before any of it is judged.
    const found = [...worst.values()]
      .filter(
        ({ c, u, names }) =>
          t - (this.struck.get(names) ?? -Infinity) >= 0.3 &&
          // Under the floor, a loose piece pushes and does nothing else: no damage, no event.
          !this.loose.quiet(c.a, c.b, 0.5 * c.kn * u * u) &&
          !this.wasSaid(c, names, me, t) &&
          !gone(c),
      )
      .sort((x, y) => y.u - x.u);
    const share = sharesOf(found);
    // (and no pair more than its collision had, over the steps of one blow)
    const pairs = new Map<string, { c: Point; u: number; E: number }>();
    for (const [n, { c, u, names }] of found.entries()) {
      // (hardest first: the first of two bodies is how fast they close)
      const had = pairs.get(names) ?? { c, u, E: 0 };
      had.E += 0.5 * c.kn * u * u * share[n];
      pairs.set(names, had);
    }
    for (const [names, { c, u, E }] of pairs) {
      const k = this.allows(names, c.a, c.b, u, E, t);
      found.forEach((f, n) => f.names === names && (share[n] *= k));
    }
    /** Ships that have been seen, heard and told of the push. */
    const first = new Set<string>();
    for (const [n, { c, u, names, key }] of found.entries()) {
      const mu = c.kn;
      if (gone(c)) continue; // an earlier of these blows has taken it off
      const [pa, pb] = parts.get(c)!;
      const told = first.has(names);
      if (!told) {
        first.add(names);
        this.struck.set(names, t);
        this.clashes.push({
          kind: "thud",
          at: add(c.a.com, c.ra),
          n: c.n,
          speed: u,
          mine: c.a === (me as Body3) || c.b === (me as Body3),
        });
      }
      const sides = [
        [c.a, c.b, c.ra],
        [c.b, c.a, c.rb],
      ] as const;
      // Both are judged before either loses anything.
      const sa = this.strength(c.a, pa, me);
      const sb = this.strength(c.b, pb, me);
      const { E0 } = this.dealt.get(names)!;
      const blows = [
        hitOn(pa, u, mu, c.a, sa, sb, key, E0, share[n]),
        hitOn(pb, u, mu, c.b, sb, sa, key, E0, share[n]),
      ];
      this.spend(names, blows[0].J + blows[1].J);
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
            // (each part that met: their end strikes what its own ship was struck on)
            this.pushedWith(`/${s.id}`, t).got += mu * u * (1 + BOUNCE);
            this.bumps.push({
              id: s.id,
              J: scale(c.n, (i ? 1 : -1) * mu * u * (1 + BOUNCE)),
              at: add(qRotate(conj(y.q), sub(add(x.com, r), y.com)), y.mid),
            });
          }
          if (!alive || this.shielded(s)) continue;
          if (x.invM) {
            const side = { name: s.name, quiet: s.debris, ...ownShare(x, y) };
            const most = (i ? sb : sa).most;
            this.meet(names, "me", side, blows[i], most, used(blows, i));
          }
          alive =
            s.how === "linked"
              ? this.between(me, y as Mate, blows[i], blows[1 - i], struck, t, {
                  names,
                  most: (i ? sa : sb).most,
                  used: used(blows, 1 - i),
                })
              : struck(blows[i], s.name, s.debris);
        } else if (
          // What is fixed takes no damage.
          x.invM &&
          other(x).how === "mine" &&
          (y === (me as Body3) || other(y).how === "mine")
        ) {
          const side = { name: other(y)?.name ?? "", ...ownShare(x, y) };
          const most = (i ? sb : sa).most;
          this.meet(names, x as Mate, side, blows[i], most, used(blows, i));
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
      // (two that both give are two springs in a row: the energy each takes adds up, as their speeds squared)
      const gave =
        ga === undefined || gb === undefined
          ? (ga ?? gb)!
          : Math.min(u, Math.hypot(ga, gb));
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
    /** Those already moved on to a later time than t. */
    on?: { has: (x: Body3) => boolean; till: number },
  ): boolean {
    for (let n = 0; n < this.blasts.length && n < 32; n++) {
      const b = this.blasts[n];
      const id = this.blown++;
      const time = (x: Body3) =>
        on?.has(x) ? on.till : ((x as Mate).awake && b.till) || t;
      // (it is met where it has got to by the time each is at: all of them fly on at a great speed)
      if (b.of) b.since ??= time(b.of);
      const at = (when: number) =>
        b.of ? add(b.at, scale(b.of.v, when - b.since!)) : b.at;
      const now = at(t);
      if (b.from) this.people(now, b.fuel);
      if (!b.piece)
        this.clashes.push({
          kind: "blast",
          at: now,
          n: norm(now),
          speed: 0,
          mine: !b.from,
          fuel: b.fuel,
        });
      const R = reach(b.force, airAt(B, now));
      if (!R) continue;
      const hitting = (x: Body3, ship: () => Target) => {
        const from = at(time(x));
        const d = sub(x.com, from);
        const l = len(d);
        const speed = Math.min(
          blastSpeed(b.force, l - x.radius / 2, R),
          b.piece ? FAR : Infinity,
        );
        if (speed < 0.5) return null;
        const far = new Map<number, number>();
        const pts = new Map<number, Vec3[]>();
        const part = nearestPart(x.hulls, x.on, (p, i) => {
          const had = pts.get(i);
          if (had) had.push(p);
          else pts.set(i, [p]);
          const to = len(sub(toWorld(x, p), from));
          if (to < (far.get(i) ?? Infinity)) far.set(i, to);
          return to;
        });
        const past = (more: number) =>
          falloff(b.force, l - x.radius / 2 + more, R);
        const name = `blast ${id}`;
        const hits = blasted(ship(), x.m, part, far, pts, speed, past, name);
        return { hits, dv: scale(d, thrown(speed, x.m) / (l || 1)) };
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
        const h = hitting(x, () => targetOf(x));
        if (!h) continue;
        this.wake(x, t, true);
        x.v = add(x.v, h.dv);
        for (const hit of h.hits)
          if (hit.part < 0 || x.on(hit.part)) this.damage(x, hit);
      }
      if (me && struck && b.from && alive) {
        const h = hitting(me, () => this.flown(me));
        if (h) {
          me.v = add(me.v, h.dv);
          // (one already gone with a group struck before it is passed over there: meeting.ts)
          for (const hit of h.hits)
            if (!(alive = struck(hit, "the blast"))) break;
        }
      }
    }
    this.blasts = [];
    return alive;
  }
  /**
   * The flames of other players' ships that burn within reach of `near` now: each engine of theirs whose staging has fired
   * and that is still on, at the throttle their pose gives. Only of those played with, and none through a shield, ours or
   * theirs. Each game burns its own ship in them (engineHeat.ts); nothing here changes theirs.
   */
  theirFlames(B: Body, t: number, near: Vec3): Flame[] {
    const out: Flame[] = [];
    for (const x of this.mates.values()) {
      const power = x.ship.pose?.throttle ?? 0;
      if (
        !(power > 0) ||
        x.dead ||
        x.ship.how !== "linked" ||
        this.shielded(x.ship) ||
        this.bodyOf(x, t) !== B.id
      )
        continue;
      if (!x.awake) this.place(x, t);
      if (len(sub(x.com, near)) > 200) continue;
      const c = x.ship.craft;
      const k = x.ship.state.stageIdx;
      out.push(
        ...flamesOf(
          c,
          c.engines
            .filter(
              (e) => e.stage >= 0 && e.stage < k && attachedAt(c, e.seg, k),
            )
            .map((e) => [e, power] as const),
          (p) => toWorld(x, p),
          (d) => qRotate(x.q, d),
        ).map((f) => ({ ...f, of: x.ship.id, hold: !!x.ship.asks })),
      );
    }
    return out;
  }
  /**
   * The flames of the ship flown on the ships here, over dt: what stands in one heats up as a skin does (limits.ts), and
   * past what it takes it comes off; a capsule or the part all hangs on, and that is the ship's end. One's own ships only,
   * as with a blast, and the torn-off parts that lie or fly about. Called only while an engine burns.
   */
  scorch(B: Body, t: number, flames: readonly Flame[], dt: number) {
    for (const x of this.mates.values()) {
      if (x.dead || x.ship.how === "other" || this.bodyOf(x, t) !== B.id)
        continue;
      if (!x.awake) this.place(x, t);
      if (x.ship.how === "linked") {
        this.stands(x, flames, t);
        continue;
      }
      // (Not a flame of another player's that the server has a say in: it can only be asked about the ship flown.)
      const near = flames.filter(
        (f) => !f.hold && len(sub(x.com, f.at)) < f.far + x.radius,
      );
      if (!near.length && !x.hot?.size) continue;
      const flux = new Map<number, number>();
      for (const i of x.hot?.keys() ?? []) flux.set(i, 0);
      for (const f of near)
        for (const h of x.hulls) {
          if (h.part < 0 || !x.on(h.part)) continue;
          let most = 0;
          for (const p of h.pts) {
            const to = sub(toWorld(x, p), f.at);
            const along = dot(to, f.back);
            if (along <= 0 || along >= f.far) continue;
            const wide = f.mouth + f.spread * along;
            if (len(sub(to, scale(f.back, along))) > wide) continue;
            most = Math.max(
              most,
              (f.power / (Math.PI * wide * wide)) * (1 - along / f.far),
            );
          }
          if (most > 0) flux.set(h.part, (flux.get(h.part) ?? 0) + most);
        }
      const c = x.ship.craft;
      for (const [i, q] of flux) {
        const was = x.hot?.get(i);
        const K = skinAfter(was?.K ?? T_AMBIENT, q, Infinity, dt);
        if (!q && K < T_AMBIENT + 5) {
          x.hot?.delete(i);
          continue;
        }
        const d = partDef(c.parts[i].def);
        const over = K >= tempLimit(d, "top") ? (was?.over ?? 0) + dt : 0;
        (x.hot ??= new Map()).set(i, { K, over });
        if (over < BURNS_AFTER) continue;
        x.hot.delete(i);
        this.wake(x, t, true);
        if (c.parts[i].on === undefined || d.kind === "pod")
          this.kill(x, `burned up in an engine's flame (${d.short})`);
        else
          this.take(
            x,
            { what: "off", part: i, speed: 0, safe: 0 },
            "burned off by an engine's flame",
          );
        if (x.dead) break;
      }
    }
    // Torn-off parts lying or flying about: each heats as one, and past what a plain hull takes it is gone in bits.
    for (const p of this.loose.at(B, t)) {
      let q = 0;
      for (const f of flames) {
        if (len(sub(p.com, f.at)) > f.far + p.radius) continue;
        for (const h of p.hulls)
          for (const pt of h.pts) {
            const to = sub(toWorld(p, pt), f.at);
            const along = dot(to, f.back);
            if (along <= 0 || along >= f.far) continue;
            const wide = f.mouth + f.spread * along;
            if (len(sub(to, scale(f.back, along))) > wide) continue;
            q = Math.max(
              q,
              (f.power / (Math.PI * wide * wide)) * (1 - along / f.far),
            );
          }
      }
      const was = this.warm.get(p);
      if (!q && !was) continue;
      const K = skinAfter(was?.K ?? T_AMBIENT, q, Infinity, dt);
      if (!q && K < T_AMBIENT + 5) {
        this.warm.delete(p);
        continue;
      }
      const over = K >= LOOSE_BURNS ? (was?.over ?? 0) + dt : 0;
      this.warm.set(p, { K, over });
      if (over >= BURNS_AFTER) this.loose.chaff(p);
    }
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
  /** A contact's blow on a ship nobody flies (impact.ts). */
  private damage(x: Mate, hit: Hit) {
    if (x.dead) return;
    this.rammed.add(x);
    const now = this.stricken(x, x.t, runInto);
    const lim = comes(now.sizing()[0], hit, x.t);
    const got = this.blowsOn(x).strike(now, lim);
    if (got !== null && got !== Infinity) hit.gave = got;
  }
  /** struck: the part the blow came on (r.part: what gives). kind: of the blow (stress.ts). */
  private take(
    x: Mate,
    r: Verdict,
    why: string,
    t = x.t,
    struck = r.part,
    kind?: number,
  ) {
    if (x.dead || r.what === "bump") return;
    const s = x.ship.state;
    const c = x.ship.craft;
    const { part, speed } = r;
    if (r.what === "destroy") return this.kill(x, why, speed);
    if (r.what === "off") {
      if (part >= 0)
        for (const i of leaving(c, part, x.on) ?? [part]) x.lost.add(i);
      x.ship.state = { ...s, ...without(c, s, x.lost) };
      x.on = stillOn(c, s.stageIdx, x.lost);
      x.lighter = true;
      // (with nothing left of it there is nothing to stop it: it would fall through the ground)
      if (!c.parts.some((_, i) => x.on(i))) this.kill(x, why, speed);
      // (what takes another part off dents the hull it struck too, as on the ship flown: wear.ts hurt)
      else if (part !== struck && kind !== BLAST)
        this.dent(x, r, struck, t);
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
      this.dent(x, r, kind === BLAST && r.what === "split" ? part : struck, t);
      // (Held to another ship, it holds together too.)
      if (r.what === "split" && !x.ship.state.dock) x.split ??= part;
    }
  }
  /** Its hull: as Wear.dents has it for the ship flown. */
  private dent(x: Mate, r: Verdict, part: number, t: number) {
    const { craft: c, state: s } = x.ship;
    x.strength = weakened(x.strength, r.what);
    if (!x.broken.has(part) && cracks(c, s.prop, part, r.speed, r.safe))
      x.broken.add(part);
    else this.jar(x, part, r.what !== "dent", t);
  }
  /** speed: m/s of the blow that did it, weighed by its whole mass (0: none did). */
  private kill(x: Mate, why: string, speed = 0) {
    if (x.dead) return;
    x.dead = why;
    const { craft: c, state: s } = x.ship;
    const fuel = charge(
      c,
      s.prop,
      (seg) => attachedAt(c, seg, s.stageIdx),
      [...x.lost],
      s.rcsProp,
    );
    this.blasts.push({
      at: x.com,
      fuel,
      force: pushes(fuel, x.m, speed),
      from: x.ship.id,
      of: x,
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
    // Several come for one collision, one for each part that met: what this end has had of their sum is not had again.
    const ledger = this.pushedWith(key, t);
    ledger.said += all;
    const j = Math.min(all, ledger.said - ledger.got);
    if (!(j > 0.2 * all)) return true;
    ledger.got += j;
    this.struck.set(key, t);
    const me = move();
    const way = scale(b.J, 1 / all);
    const at = toWorld(me, b.at);
    const r = sub(at, me.com);
    const own = 1 / give(me, r, way);
    const mu = (own * x.m) / (own + x.m);
    const most = Math.min(5000, 2 * (rel + 3));
    const u = Math.min(j / mu, most) / (1 + BOUNCE);
    push(me, r, scale(way, Math.min(j, most * mu)));
    const part = nearestPart(me.hulls, me.on, (p) => len(sub(p, b.at)));
    if (this.shielded(x.ship)) return true;
    // Their part: the nearest of theirs to where they say it touched.
    const there = toWorld(me, b.at);
    const theirs = nearestPart(x.hulls, x.on, (p) =>
      len(sub(toWorld(x, p), there)),
    );
    this.byWord.set(`${key} ${part}`, t);
    // (all they say of one collision, no more than the two can have had: ½ the reduced mass, at this speed)
    const M = (me.m * x.m) / (me.m + x.m);
    const E = 0.5 * mu * u * u;
    const was = this.dealt.get(key);
    const on = was && t - was.t < ONE_BLOW && t >= was.t ? was : null;
    const E0 = Math.max(on?.E0 ?? 0, 0.5 * M * u * u);
    const k = E > 0 ? Math.min(1, (E0 - (on?.E ?? 0)) / E) : 0;
    const ours = this.strength(me, part, me);
    // (theirs may be asleep here: it gives all the same)
    const far = strengthOf(targetOf(x), theirs, x.m);
    const from = `${key} ${part}`;
    const mine = hitOn(part, u, mu, me, ours, far, from, E0, k);
    const their = { m: x.m, invM: 1 };
    const other = hitOn(theirs, u, mu, their, far, ours, from, E0, k);
    const sides = on?.sides ?? new Map();
    const spent = (on?.E ?? 0) + mine.J + other.J;
    this.dealt.set(key, { t, E0, E: spent, sides });
    const share = ownShare(me, { m: x.m, invM: 1 });
    const side = { name: x.ship.name, quiet: x.ship.debris, ...share };
    this.meet(key, "me", side, mine, ours.most, used([mine, other], 0));
    return this.between(me, x, mine, null, struck, t);
  }
  /** Their word has struck this part of the ship flown already: a contact found here is the same. */
  private wasSaid(c: Point, names: string, me: Me, t: number) {
    if (c.a !== (me as Body3) && c.b !== (me as Body3)) return false;
    const at = this.byWord.get(
      `${names} ${parts.get(c)![c.a === (me as Body3) ? 0 : 1]}`,
    );
    return at !== undefined && t >= at && t - at < ONE_BLOW;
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
  /**
   * Debris past the cap stays asleep, unless one with a lesser claim can go instead. force: it is being damaged, or the
   * ship flown is at it: one goes.
   */
  private wake(x: Mate, t: number, force = false) {
    if (x.awake) return;
    if (x.ship.debris && x.ship.how === "mine") {
      const up = this.debrisUp();
      if (up.length >= awakeMost) {
        const last = up[up.length - 1];
        if (!force && this.rank(last, x) < 0) return;
        this.release(last, t);
      }
    }
    this.place(x, t);
    if (x.ship.state.mode !== "landed")
      x.w = qRotate(x.q, x.ship.state.w ?? [0, 0, 0]);
    x.awake = true;
    x.calm = 0;
    x.t = t;
    x.invM = 1 / x.m;
    x.shaped = "";
  }
  /** The debris of this game's that is awake, the best claim first. */
  private debrisUp() {
    return [...this.mates.values()]
      .filter(
        (y) => y.awake && !y.dead && y.ship.debris && y.ship.how === "mine",
      )
      .sort((a, b) => this.rank(a, b));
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
    this.ripple(x, ONE_BLOW); // (nothing steps it after this: its blow is gone through first)
    if (x.dead) return;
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
  /** A step that the page isn't told of leaves things as the telling would (report, and Loose's). */
  tidy(B: Body, t: number) {
    for (const [id, x] of this.mates) if (x.dead) this.mates.delete(id);
    this.loose.tidy(B, t);
  }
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
  /** A flame of another player's ship (whose) has burned these parts off the ship flown, or all of it (gone). */
  burnt(whose: string, parts: number[], gone: boolean) {
    if (!parts.length && !gone) return;
    this.harms.push({
      id: whose,
      kind: "flame",
      mine: parts,
      ...(gone ? { gone: true as const } : {}),
      theirs: [],
    });
  }
  /** A flame of another player's ship (whose) is about to burn this part off the ship flown: it waits for the server's word. */
  burning(whose: string, part: number) {
    this.harms.push({
      id: whose,
      kind: "flame",
      mine: [part],
      theirs: [],
      held: true,
    });
  }
  /** Another player's ship stands in a flame of the ship flown: told once a second, for when its game says what that burned (src/online/harm.ts). */
  private stands(x: Mate, flames: readonly Flame[], t: number) {
    if (this.shielded(x.ship) || t - (x.litAt ?? -Infinity) < 1) return;
    const own = flames.filter(
      (f) => !f.of && len(sub(x.com, f.at)) < f.far + x.radius,
    );
    let most = 0;
    for (const f of own)
      for (const h of x.hulls)
        if (h.part < 0 || x.on(h.part))
          for (const p of h.pts)
            most = Math.max(most, fluxAt(f, toWorld(x, p)));
    if (!(most > 0)) return;
    x.litAt = t;
    this.harms.push({
      id: x.ship.id,
      kind: "flame",
      mine: [],
      theirs: [],
      lit: true,
      ...(most >= SURE_FLUX && difficulty().engineHeat !== "warns"
        ? { sure: true as const }
        : {}),
    });
  }
  /**
   * What is still owed, told now. gone: the ship flown is, by this blow only while that is still going on. Kept as owed for
   * a ship that is flown on after all: only what comes off it from now is told again.
   */
  private tellAll(t: number, gone: boolean) {
    for (const o of this.owed) {
      this.gather(o);
      this.tellOwed(o, gone && t >= o.t && t - o.t < ONE_BLOW);
      o.had = o.had.filter((i) => !o.mine.has(i));
      o.mine = new Set();
      o.hits = [];
      o.sure = false;
    }
  }
  /**
   * Harm between the ship flown and other players' since last asked. leaving: it may be about to be left, so what is still
   * owed is told now; gone: it is destroyed.
   */
  harmed(t?: number, leaving?: { gone: boolean }): Harm[] {
    if (t !== undefined) {
      if (leaving) this.tellAll(t, leaving.gone);
      else this.settleOwed(t);
      if (leaving?.gone) this.owed = [];
    }
    const out = this.harms;
    this.harms = [];
    return out;
  }
  /** The flown ship is gone: whatever is moving is left as it is. */
  stop(t: number) {
    this.tellAll(t, true);
    this.owed = [];
    this.onward(t, null, false);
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
/** The same whichever comes first; the ship flown's "" before any. */
const pairName = (a: Body3, b: Body3) =>
  [(a as Mate).ship?.id ?? "", (b as Mate).ship?.id ?? ""].sort().join("/");
const parts = new WeakMap<Point, [number, number]>();
function advance(b: Body3, h: number) {
  const wm = len(b.w);
  b.com = add(b.com, scale(b.v, h));
  if (wm > 1e-12)
    b.q = qNorm(qmul(qAxisAngle(scale(b.w, 1 / wm), wm * h), b.q));
}
/** A ship nobody here flies, as far as a blow cares. */
const targetOf = ({ ship: { craft: c, state: s }, on }: Mate): Target => ({
  def: c,
  stage: s.stageIdx,
  gear: gearDown(c, s),
  fitted: on,
  aboard: s,
  seats: seatsOf(s),
});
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
