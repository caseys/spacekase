import { airHeat } from "./limits";
import { catchable, ladderOf, slideAll, type Ladder } from "./ladderSlide";
import { gap, unit, type Hull } from "./evaHull";
import {
  HOLDS,
  hopShown,
  keptUp,
  paceOn,
  strides,
  walkPace,
  type Hop,
  type Kept,
} from "./gait";
import { wearsOff } from "./gLoad";
import {
  CLIMBS,
  HAUL,
  NO_WEIGHT,
  WALKS,
  edge,
  pace,
  reach,
  type Probe,
  type Top,
} from "./climbing";
import {
  CLIMB_DOWN,
  LET_GO,
  PUSH_OFF,
  PUSH_UP,
  CLEAR_OF,
  STEP_DOWN,
  type WayOut,
} from "./wayOut";
import { G0 } from "../config";
import { seeded } from "./seeded";
import { PACK_ACC, exitOf, HALF, sitting, stand } from "./evaPose";
import { crowded, stepsOut } from "./stepsOut";
import {
  GET_UP,
  flingAll,
  knocked,
  lies,
  loses,
  settles,
  turnTo,
} from "./flung";
import { CHUTE_Q, airOn, pullsOwn, ripcord, steerClear } from "./evaChute";
import { Suits } from "./suits";
import { Aboard, POD_WARN, airLeft } from "./aboard";
import { kgOfPerson, wears, type Kit } from "../vessel/kit";
import { asPilot, canMend, skill } from "../crew/skill";
import { isOnline } from "../plugins/choices";
import { oxygenUse } from "./suitHeat";
import { difficulty, takes } from "./difficulty";
import type { Body as Person } from "./unwell";
import { CabinAir, type CabinSave } from "./cabinAir";
import {
  isAdrift,
  isPerson,
  attachedAt,
  orient,
  type CCrew,
  type Compiled,
  type FairingDoor,
} from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import { MAX_HEIGHT } from "../terrain/height";
import { padBy, type Placed } from "../terrain/sites";
import {
  BODIES,
  type Body,
  density,
  mayChangeSoi,
  nextSoi,
  reframe,
  soiGuard,
  spin,
  surfaceVelocity,
  BREATHES,
  oxygenPresses,
} from "./bodies";
import { elements, propagate, timeToRadius } from "./kepler";
import type {
  EvaInput,
  EvaSnap,
  SimEvent,
  Snapshot,
  InOrbit,
  OnGround,
} from "./protocol";
import {
  Pad,
  Town,
  limbs,
  plateHit,
  postFloor,
  postHit,
  rodHit,
  type Out as Hit,
  type Plate,
  type Post,
  type Rod,
} from "./surroundings";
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
  qFromBasis,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
} from "./vec";
import { atBody, atWorld, worldToFixed } from "./axis";

/**
 * The crew outside (EVA), over who is aboard (aboard.ts). Each is a small body of their own: on foot
 * (fixed to the turning ground), climbing a ladder (fixed to the ship), swimming, or free: falling,
 * jumping, flying the jetpack, hanging under a parachute, standing on the hull. Positions are the
 * middle of the body, relative to `body`, inertial, like the ship's. Body axes: +Y head, +Z ahead.
 */
const WALK_HULL = 1.5; // m/s along a hull, where quicker would skate
const RUN_HULL = 3.8;
const SWIM = 1.1;
export const CLIMB = 1.1; // m/s
export const JUMP = 3.1; // m/s: what edges in reach are reckoned by, and a jump off a hull without weight
/** m/s up: a jump let go of at once, and one held for all of RISE s. A quarter and three fifths of a metre on Tellus. */
export const JUMP_TAP = 2.2;
const JUMP_FULL = 3.5;
export const RISE = 0.25;
/** s in the air that a jump let go of at once is to last at most: where they weigh little it is a smaller push, not a flight of a minute. */
const TAP_AIR = 3;
export const jumpTap = (g: number) => Math.min(JUMP_TAP, (g * TAP_AIR) / 2);
/** s a jump pushes on even if already let go of: how the button is held comes after the press. */
const SLACK = 0.08;
/** s a jump pushes in all, its button down for held s. */
const lasts = (held: number) => Math.min(RISE, Math.max(SLACK, held));
/** The one push of the suit's jets in a jump: s it shows, and m/s it gives, up and the way they steer. */
const PUFF_T = 0.15;
const PUFF_UP = 2;
const PUFF_ON = 0.8;
/** The jets take a jump back down no faster than this, m/s: slow enough to land on their feet. */
const PUFF_DOWN = 3;
/** m/s² they can steer a jump by, and the weight under which it is less: never enough to stay up by. */
const STEER = 0.8;
const STEER_G = 2;
/** What a hand that catches the hull gives by, without a headset: how stiff the arm is (1/s²), how damped (1/s), and the most speed it takes up, m/s. */
const ARM = { k: 60, c: 11, most: 1.5 };
/** The line to the ship, m: how long, over how much of its end they are slowed (at most by EASE m/s²), and how fast it pulls them in. */
export const LINE = 100;
const LINE_END = 20;
const EASE = 3;
const REEL = 2;
/** The least they slow by as they slide and roll, as a share of what they would at home. */
const SCRAPES = 0.3;
/** Of the speed along the ground, what a touch takes where they weigh next to nothing (at home none); and the m/s down that make it one. */
const SNAGS = 0.45;
const TOUCH = 0.15;
/** m/s²: with less weight than this they bounce less, or they would be up again for half a minute. */
const BOUNCES = 1.6;
/** What a jump's push has given after t s of it where g pulls, (m/s)²: by energy, held all through it gets as high as a jump at JUMP_FULL does, on any world. */
function given(t: number, g: number) {
  const tap = jumpTap(g);
  // (where a tap is a small hop, most of the push comes late, so that a short press stays one)
  const late = 1 + 6 * (1 - tap / JUMP_TAP);
  const part = Math.max(0, Math.min(1, t / RISE));
  return (JUMP_FULL ** 2 - tap ** 2) * Math.pow(part, late);
}
/** s of RISE left after h more of it where g pulls, the m/s going up then, and the s of it that pushed, if any. 0 s left: the push is over. However long h is: let go of, it is pushed no further than SLACK. */
export function springs(
  left: number,
  held: boolean,
  up: number,
  h: number,
  g: number,
) {
  if (h <= 0 && held) return { left, up };
  const k = Math.min(h, held ? left : left - (RISE - SLACK));
  if (k <= 1e-6) return { left: 0, up };
  const t = RISE - left;
  return {
    left: left - k < 1e-6 ? 0 : left - k,
    pushed: k,
    up: Math.sqrt(Math.max(0, up) ** 2 + given(t + k, g) - given(t, g)),
  };
}
export const PACK_DV = 600; // m/s in a full pack
/** Of a full pack: from here down it is low, and said to be. */
const PACK_LOW = 0.2;
const PACK_KG = 10; // of the ship's monopropellant to fill one
/** s of oxygen in a full suit in this world. What is left of one (Out.o2) goes by the world's clock, flown or not. */
export const suitAir = () => difficulty().suitAir;
/** dt s have gone by with nobody flying their ship: what they have used of their suit's, where the air can't be breathed. */
export function usedUnflown(o: Out, dt: number): Out {
  const B = BODIES[o.body];
  if (dt <= 0 || o.cast || oxygenPresses(B, len(o.r) - B.radius) > BREATHES)
    return o;
  const o2 = Math.max(0, (o.o2 ?? suitAir()) - dt * oxygenUse(o));
  return { ...o, o2 };
}
const O2_WARN = [3600, 600]; // s left: say so, and stop time warp
const TUMBLE_AT = 8; // m/s into something: off their feet
const ARMS = 3; // m from where they are that a hand can hold them to at once
const GRIP_Q = 5000; // Pa of wind that pulls anyone off a ladder
const REACH = 1.6; // m from the hatch to climb in
export const REACH_SEAT = 4; // the same to an open seat: they swing themselves up
const REACH_UNDER = 4; // the same when the ship lies on its hatch: they dig their way in
/**
 * The same on foot to an open seat no higher than this over one's middle, so that something low is got into from
 * wherever one comes up to it: a glider from behind its tail or at its wing's tip.
 */
const REACH_AROUND = 6.5;
const LOW_SEAT = 2;
const FIX_REACH = 2.6; // m, for an engineer's work
/** At x, z from the shell's middle, before (or in) its door. */
const before = ({ turn, off, half }: FairingDoor, x: number, z: number) =>
  x * Math.sin(turn) + z * Math.cos(turn) > 0 &&
  Math.abs(x * Math.cos(turn) - z * Math.sin(turn) - off) < half;
const R_LOW = 0.27; // collision spheres: legs, chest and head, m along the body from its middle (which is low: HALF)
const BALLS = [-0.22, 0.22, 0.66];
/** The same against a loose piece: the last two stop them, and leave under them what is low enough to step over (0.35 m). */
const AT_PIECE = [BALLS[0], 0.35 + R_LOW - HALF, BALLS[2]];
/** m over somebody's middle that has to be clear of the ship where they get out beside it. */
const OVERHEAD = 2.4;
/** m from the soles to the top of a head, as they are drawn (render/crewModel.ts) and as they collide. */
export const TALL = HALF + BALLS[2] + R_LOW;

export interface Out {
  id: string;
  name: string;
  role: string;
  level?: number;
  from: { part: number; seat: number };
  body: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  w: Vec3;
  mode: "ground" | "free" | "ladder" | "swim" | "tumble";
  /** On foot or swimming: direction in the planet's frame, speed over the ground there, and which way they face. */
  pf: Vec3;
  gv: Vec3;
  face: Vec3;
  ladder: number;
  s: number; // on a ladder: which part's, and how far up it the feet are
  hull: boolean; // free, but standing on the ship
  pack: boolean;
  dv: number;
  jet: Vec3;
  match: boolean;
  chute: number;
  torn: boolean; // chute: s since it opened, -1 not open
  air?: number; // out of a survival pod: when its air is gone (CCrew.air)
  used: boolean; // the parachute has been open and wants repacking
  o2: number; // s of oxygen left
  /** Waiting by a wreck's beacon (world/castaways.ts): on their suit's reserve, and none of it is used. */
  cast?: true;
  /** How fouled their suit is with gas, 0..1 (haze.ts). Absent: clean. */
  foul?: number;
  /** How ill hard g has made them, 0..1 (gLoad.ts). Absent: not. */
  queasy?: number;
  /** How hot (to 100) or cold (to -100) they are (suitHeat.ts). Absent: comfortable. cooked: too far, no work until better. */
  heat?: number;
  cooked?: true;
  lamp: boolean;
  still: number;
  graceT: number; // graceT: s before a ladder or ground can be caught again
  /** s still pulling themselves up onto an edge. */ haul?: number;
  /** The edge in reach ahead, and s until it is looked for again. */
  ledge?: Top | null;
  look?: number;
  /** On foot, and in the air between two steps (gait.ts). */ hop?: Hop;
  /** How long they have kept walking or running (gait.ts). */ kept?: Kept;
  /** Thrown by a blast: however they come down, they get up again. */
  flung?: true;
  /** s until they are on their feet again. */
  down?: number;
  /** What they wear and carry, if it is not all as they started (src/vessel/kit.ts). */
  kit?: Kit;
  /** On a line to the ship, made fast at this part's hatch; reel: it pulls them in. */
  line?: { part: number; reel?: true };
  /** The parachute they are repacking (its part), and s left of it. */
  work?: { part: number; left: number };
}
/** A jump under way. Not saved: without it the rest of the jump is only a fall. */
interface Jumping {
  /** s it still pushes, while the button is held. */ rise?: number;
  /** s it has pushed: no more than that can be taken back. */ pushed?: number;
  /** Nobody has said yet for how long the button was down; and once they have, how long it pushes in all, s. */
  asks?: true;
  until?: number;
  /** Their jets have their one push left. */ boost?: true;
  /** That push, as it shows: s left of it, and the jets' way (body axes). */
  puff?: { t: number; jet: Vec3 };
}
/** auto: it was sent off by itself, so its computer flies it with nobody aboard, as a probe core would. */
export interface CrewSave {
  cabin?: CabinSave;
  aboard: CCrew[];
  out: Out[];
  auto?: true;
}

export interface Fix {
  kind: "chute" | "hull" | "tire" | "part" | "engine";
  part: number;
  name: string;
  job?: "engineer" | "scientist";
  /** An engine with no start left. */
  out?: boolean;
  /** s of work, for what isn't done at once; and what keeps anybody from doing it now. */
  takes?: number;
  bars?: string;
}
/** Is this work for them? Repriming an engine takes experience: an engineer from level 2, a commander from 3. */
const able = (who: { role: string; level?: number }, f: Fix) =>
  !f.job ||
  (f.kind === "engine" ? skill(who, f.job) >= 1 : canMend(who, f.job));
/** What the crew need of the flight. */
export interface CrewShip {
  /** Where they are (planet's frame), with the waves if they swim. */
  ride(o: { body: number; mode: string; pf: Vec3 }): Vec3;
  readonly def: Compiled;
  readonly t: number;
  readonly body: Body;
  readonly r: Vec3;
  readonly v: Vec3;
  readonly q: Quat;
  readonly w: Vec3;
  readonly base: number;
  readonly stageIdx: number;
  readonly whole: boolean;
  /** Landing legs down; the tower's walkway still at the hatch. */
  readonly gear: boolean;
  readonly arms: boolean;
  /** What getting out of it is now. */
  readonly way: WayOut;
  fitted(part: number): boolean;
  /** The air reaches it: not in a fairing still on, nor a cargo bay with its doors shut. */
  inWind(part: number): boolean;
  /** How far it has opened, 0 shut .. 1 all the way (a part that deploys; 0 for one that doesn't). */
  deployed(part: number): number;
  /** It moves by physics: in flight, or settling or falling over on the ground. */
  readonly loose: boolean;
  /** Nobody is at the controls. */
  readonly unmanned?: boolean;
  /** What is felt aboard, m/s²: less than a little, and a hand holds anything on it. */
  readonly felt: number;
  ground(body: Body, d: Vec3): { R: number; n: Vec3; water: boolean };
  /** Loose pieces are about; some other ship or piece is on the move. */
  readonly pieces: boolean;
  readonly stirred: boolean;
  /**
   * Another ship or a loose piece a ball of radius R at p (about this planet) is in: the way out, how deep, and its speed
   * there. ships false: pieces only.
   */
  other(
    p: Vec3,
    R: number,
    body: number,
    t: number,
    ships?: boolean,
  ): { n: Vec3; depth: number; v: Vec3 } | null;
  say(m: string): void;
  emit(e: SimEvent): void;
  /** Work within reach of a point (craft space): a wheel, something broken, a chute to repack, the hull. job: who it takes, if not just anybody. onFoot: whoever asks stands on the ground. */
  fixable(at: Vec3, reach: number, onFoot?: boolean): Fix[];
  /** What is broken about this part, if anything. */
  fault(part: number): Fix | null;
  /** hand: how good they are at it, 0..4. */
  fix(f: Fix, hand: number): boolean;
  /** Take up to this much monopropellant, kg: how much there was. */
  mono(kg: number): number;
  /** Somebody outside has come in through a hatch (a fouled suit brings fumes, haze.ts). */
  came(o: Out): void;
  /** How unwell they are, 0 to 3, and who does a repair in that state (unwell.ts). */
  unwell(o: Person): number;
  hands(o: Person): { role: string; level?: number } | null;
  /** An explosion's flash on these (suitHeat.ts). */
  flash(at: Vec3, fuel: number, who: Out[]): void;
}
const NO_INPUT: EvaInput = {
  move: [0, 0, 0],
  climb: 0,
  run: false,
  face: null,
};
export class Crew extends Aboard {
  out: Out[] = [];
  private input = new Map<string, EvaInput>();
  private readonly suits: Suits;
  private readonly ladders: Ladder[] = [];
  private readonly hulls: Hull[] = [];
  private rods: Rod[] = [];
  private plates: Plate[] = [];
  private readonly pad: Pad;
  private readonly town = new Town();
  /** Trees and rocks near whoever is outside, as drawn (the main thread sends them). */
  private posts: { body: number; list: Post[] } = { body: -1, list: [] };
  /** Who has just bailed out, and s for which the ship doesn't touch them yet. */
  private readonly clear = new Map<string, number>();
  /** The air of a cabin with no airlock. */
  readonly cabin: CabinAir;

  constructor(ship: CrewShip) {
    super(ship);
    this.suits = new Suits(ship, (o, why) => this.lose(o, why));
    this.cabin = new CabinAir(ship, {
      out: (id) => this.act(id, "out"), // (as anybody goes: what they have goes with them)
      in: (id) => this.act(id, "board"),
    });
    this.pad = new Pad(ship.def);
    this.reshape();
  }
  /** Where the ship's ladders, hatches and walls are: again when its joints have moved. */
  override reshape() {
    super.reshape();
    const { def } = this.ship;
    ({ rods: this.rods, plates: this.plates } = limbs(def.parts));
    this.ladders.length = this.hulls.length = 0;
    if (this.alone) return; // (their own suit is nothing to touch)
    def.parts.forEach((p, part) => {
      const d = partDef(p.def);
      const at = (v: Vec3) => add(p.pos, orient(p, v));
      if (d.ladder) {
        this.ladders.push(
          ladderOf(
            {
              part,
              base: at(d.ladder.base),
              up: orient(p, d.ladder.up),
              out: orient(p, d.ladder.out),
              len: d.ladder.len,
            },
            d,
            () => this.ship.deployed(part),
          ),
        );
      }
      if (d.box) {
        // flat and long: a row of round ones as wide as it is narrow
        const [hx, hz] = d.box;
        const r = Math.min(hx, hz);
        const far = Math.max(hx, hz) - r;
        const n = Math.ceil(far / r) + 1;
        if (r > 0.2) {
          for (let i = 0; i < n; i++) {
            const s = n > 1 ? far * ((2 * i) / (n - 1) - 1) : 0;
            this.hulls.push({
              base: at(hx > hz ? [s, 0, 0] : [0, 0, s]),
              axis: orient(p, [0, 1, 0]),
              h: d.h,
              r0: r,
              r1: r,
              part,
            });
          }
        }
      } else if (
        Math.max(d.rTop, d.rBot) > 0.2 &&
        d.kind !== "leg" &&
        d.kind !== "fin" &&
        d.kind !== "light"
      ) {
        this.hulls.push({
          base: p.pos,
          axis: orient(p, [0, 1, 0]),
          h: d.h,
          r0: d.rBot,
          r1: d.rTop,
          part,
        });
      }
    });
  }

  /** Somebody on their own (world/persons.ts): the flown thing is their suit, and there is no ship. */
  private get alone() {
    return isPerson(this.ship.def.parts[0]?.def);
  }
  /** Free above the air and the mountains, with nothing that pushes: on a path of their own. */
  coasting(o: Out) {
    return this.coasts(o, this.input.get(o.id) ?? NO_INPUT);
  }

  auto = false;
  /** How fast a lift took each of them up in the last step, m/s: not saved, since the next one says it anew. */
  private readonly lifted = new Map<string, number>();
  private readonly midJump = new WeakMap<Out, Jumping>();
  /** How long the button was down, said before the foot was down that the jump starts from. */
  private readonly early = new WeakMap<Out, number>();
  /** Holding the hull: how far their arm still gives, and how fast that changes (the ship's axes). Not saved: it is over in a moment. */
  private readonly gives = new WeakMap<Out, { x: Vec3; v: Vec3 }>();
  save(): CrewSave {
    return structuredClone({
      aboard: this.aboard,
      out: this.out,
      ...(this.auto && { auto: true as const }),
      ...this.cabin.save(),
    });
  }
  restore(s: CrewSave) {
    const c = structuredClone(s);
    this.aboard = c.aboard;
    this.auto = !!c.auto;
    this.cabin.restore(c.cabin);
    this.input.clear();
    this.out = c.out.map((o) => ({
      ...o,
      used: o.used ?? false,
      o2: o.o2 ?? suitAir(),
    })); // saved before suits had oxygen
  }

  // ---- Between craft space and the world ---------------------------------------------------------
  private world(c: Vec3): Vec3 {
    const s = this.ship;
    return add(s.r, qRotate(s.q, [c[0], c[1] - s.base, c[2]]));
  }
  /** lag: s before the ship's own time (substeps run behind it). */
  private local(r: Vec3, lag = 0): Vec3 {
    const s = this.ship;
    const l = qRotate(conj(s.q), sub(r, lag ? sub(s.r, scale(s.v, lag)) : s.r));
    return [l[0], l[1] + s.base, l[2]];
  }
  /** Velocity of the bit of ship at craft point c. */
  private velAt(c: Vec3): Vec3 {
    const s = this.ship;
    return add(s.v, qRotate(s.q, cross(s.w, [c[0], c[1] - s.base, c[2]])));
  }

  // ---- What the player asks for ----------------------------------------------------------------------
  setInput(id: string, { held, ...i }: EvaInput) {
    this.input.set(id, i);
    const o = this.get(id);
    if (o && held !== undefined) this.letGo(o, held);
    // A hand on the hull takes their weight: off their feet.
    if (o?.mode === "ground" && this.canHold(i)) o.mode = "free";
  }
  /** flat: x, y, z of the foot, radius, height, 1 if its top can be stood on; planet frame. */
  setPosts(body: number, flat: number[]) {
    const list: Post[] = [];
    for (let k = 0; k + 5 < flat.length; k += 6) {
      list.push({
        p: [flat[k], flat[k + 1], flat[k + 2]],
        r: flat[k + 3],
        h: flat[k + 4],
        stand: !!flat[k + 5],
      });
    }
    this.posts = { body, list };
  }
  /** Their hand keeps them where it is: a real one wherever they are, but in too much wind; else only where they weigh nothing. */
  private canHold({ hold }: EvaInput) {
    if (!hold) return false;
    return this.light || (!!hold.hand && (!!hold.land || !this.blown()));
  }
  /** Too much wind along the ship for anybody to hold on to it. */
  private blown() {
    const s = this.ship;
    const wind = sub(s.v, surfaceVelocity(s.body, s.r));
    const rho = density(s.body, len(s.r) - s.body.radius);
    return 0.5 * rho * dot(wind, wind) > GRIP_Q;
  }
  /** So little is felt aboard that a hand holds anything on it: adrift, or standing on a small world. */
  private get light() {
    return this.ship.felt < NO_WEIGHT;
  }
  /** They fall along with the ship: not on their feet, nor by a ship at rest on a world, however small. */
  private weightless(o: Out) {
    const { felt, loose, body } = this.ship;
    // (a ship up in orbit, or none, says nothing of somebody low over the ground)
    if (
      !this.adrift(o) &&
      (this.alone || body.id !== o.body || inOrbit(this.ship))
    )
      return false;
    return (
      this.light && o.mode !== "ground" && o.mode !== "swim" && (loose || !felt)
    );
  }
  private get(id: string) {
    return this.out.find((o) => o.id === id);
  }

  /** Someone outside, at once somewhere else (the settings' Development): on a world's ground, or in orbit. */
  teleport(id: string, to: InOrbit | OnGround) {
    const o = this.get(id);
    if (!o) return;
    this.fold(o);
    delete o.haul;
    delete o.down;
    delete o.hop;
    delete o.flung;
    delete o.work;
    o.ledge = null;
    o.match = o.hull = false;
    o.jet = [0, 0, 0];
    o.w = [0, 0, 0];
    o.graceT = 1;
    const B = BODIES[to.body];
    o.body = B.id;
    if (!("ground" in to)) {
      o.mode = "free";
      o.r = [to.r[0], to.r[1], to.r[2]];
      o.v = [to.v[0], to.v[1], to.v[2]];
      return;
    }
    const d = to.ground;
    const ref: Vec3 = Math.abs(d[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0];
    o.mode = "ground";
    o.pf = scale(d, this.ship.ground(B, d).R + HALF);
    o.face = norm(sub(ref, scale(d, dot(ref, d))));
    o.gv = [0, 0, 0];
    o.r = atWorld(B, this.ship.t, o.pf);
    o.v = surfaceVelocity(B, o.r);
  }

  act(id: string, what: string) {
    if (what === "out") return this.leave(id);
    const o = this.get(id);
    if (!o) return;
    const s = this.ship;
    switch (what) {
      case "jump":
        // (a new press: what was still to be said, or was kept, of the one before is not this one's)
        delete this.midJump.get(o)?.asks;
        this.early.delete(o);
        if (o.mode === "ladder") {
          const L = this.ladderOf(o.ladder);
          this.drop(o, L ? scale(qRotate(s.q, L.out), 1) : [0, 0, 0]);
        } else if (o.mode === "ground" && o.hop) o.hop.leap = true;
        else if (o.mode === "ground" || o.hull) this.leap(o);
        else this.puff(o);
        break;
      case "grab":
        if (o.mode === "ladder") this.drop(o, [0, 0, 0]);
        else {
          const g = this.canGrab(o);
          if (g) this.grab(o, g);
          else s.say("No ladder within reach");
        }
        break;
      case "board":
        this.board(o);
        break;
      case "ledge":
        this.haulUp(o);
        break;
      case "pack":
        o.pack = !o.pack;
        o.match = false;
        if (!o.pack) s.say("Jetpack off");
        else if (o.dv <= 0) s.say("Jetpack on: it is empty");
        else
          s.say(
            `Jetpack on, ${Math.ceil((o.dv / PACK_DV) * 100)}% left${
              this.lifts(o) || this.adrift(o)
                ? ""
                : ": too weak to lift them here, it only softens a fall"
            }`,
          );
        s.emit({ type: "eva", what: "pack", id });
        break;
      case "match":
        if (!o.pack || o.mode !== "free")
          s.say("Turn the jetpack on to match the ship's speed");
        else if (s.body.id !== o.body) s.say("The ship is too far away");
        else o.match = !o.match;
        break;
      case "line":
        if (o.line) {
          delete o.line;
          s.say(`${o.name} is off the line`);
        } else if (this.clips(o)) {
          o.line = { part: this.clips(o)!.part };
          s.say(`${o.name} is on the line`);
        }
        break;
      case "reel":
        if (!o.line) break;
        if (o.line.reel) delete o.line.reel;
        else if (!this.light) s.say("The line waits for the engines to stop");
        else o.line.reel = true;
        break;
      case "chute":
        ripcord(o, s);
        break;
      case "lamp":
        o.lamp = !o.lamp;
        break;
      case "fix": {
        if (o.work) {
          delete o.work;
          s.say(`${o.name} let go of the parachute`);
          break;
        }
        const f = this.fixFor(o);
        if (f && f !== "own" && f.bars) s.say(f.bars);
        else if (f && f !== "own" && f.takes) {
          o.work = {
            part: f.part,
            left: f.takes / (1 + skill(o, "engineer") / 4),
          };
          s.say(`${o.name} is at work on the parachute: stay by it`);
        } else if (f === "own") {
          s.say(
            o.torn
              ? `${o.name} mended and repacked their parachute`
              : `${o.name} repacked their parachute`,
          );
          o.used = o.torn = false;
          s.emit({ type: "eva", what: "fix", id });
        } else if (f) {
          if (s.fix(f, skill(o, "engineer")))
            s.emit({ type: "eva", what: "fix", id });
        } else if (this.needs(o)) {
          const n = this.needs(o)!;
          s.say(
            n.expert
              ? `It takes an experienced engineer to reprime the ${n.name}`
              : `It takes ${n.job === "engineer" ? "an engineer" : "a scientist"} to mend the ${n.name.toLowerCase()}`,
          );
        } else {
          s.say(
            o.torn
              ? "It takes an engineer to mend a torn parachute"
              : "Nothing to repack or mend within reach",
          );
        }
        break;
      }
    }
  }

  protected ladderOf(part: number) {
    return this.ladders.find((l) => l.part === part);
  }
  private leave(id: string) {
    const s = this.ship;
    const c = this.aboard.find((x) => x.id === id);
    if (!c || !s.whole) return;
    const hatch = this.hatches.get(c.part);
    const L = this.ladderOf(c.part);
    const bails = s.way === "bail";
    if (!hatch || !s.fitted(c.part)) return s.say("There is no way out");
    const B = s.body;
    const wind = sub(s.v, surfaceVelocity(B, s.r));
    const q = 0.5 * density(B, len(s.r) - B.radius) * dot(wind, wind);
    if (q > GRIP_Q * 0.6 && !bails)
      return s.say(
        hatch.open
          ? "Too much wind to let go"
          : "Too much wind to open the hatch",
      );
    const o = stepsOut(c, s, "ladder", c.dv ?? PACK_DV);
    // (the jetpack is filled only once they are really out: the hatch may be blocked)
    const goes = () => {
      if (!hatch.open) o.dv = this.filled(o.dv);
      if (!bails && inOrbit(s)) o.line = { part: c.part };
      this.out.push(o);
    };
    if (bails) {
      const { at, out: way } = exitOf(hatch.p)!;
      const out = add(at, scale(way, 0.9));
      if (this.blocked(out, c.part)) return s.say("The hatch is blocked");
      this.cabin.blow();
      this.aboard = this.aboard.filter((x) => x !== c);
      o.mode = "free";
      o.r = this.world(out);
      o.v = add(
        this.velAt(out),
        scale(qRotate(s.q, way), L ? PUSH_OFF : PUSH_UP),
      );
      this.clear.set(id, CLEAR_OF);
      goes();
      s.say(`${c.name} bailed out`);
      return s.emit({ type: "eva", what: "out", id });
    }
    if (hatch.open) {
      const { up } = hatch.open;
      const { p } = sitting(hatch.p, c.seat)!;
      const out = add(p, scale(up, 0.75));
      if (this.blocked(out, c.part)) return s.say("There is no room to get up");
      this.aboard = this.aboard.filter((x) => x !== c);
      const low = this.overGround(p);
      o.mode = "free";
      if (low !== null && low < 3) this.beside(o, p);
      else {
        o.r = this.world(out);
        o.v = add(this.velAt(out), scale(qRotate(s.q, up), 0.3));
        o.q = qmul(s.q, sitting(hatch.p)!.q);
      }
      goes();
      s.say(`${c.name} got up`);
      return s.emit({ type: "eva", what: "out", id });
    }
    if (!L) {
      // A cabin with no ladder: over the side and down beside it, or out onto a walkway; else they are off it at once.
      const { at, out: way } = exitOf(hatch.p)!;
      const out = add(at, scale(way, 0.75));
      const low = this.overGround(at);
      const down = low !== null && low < CLIMB_DOWN;
      if (!down && this.blocked(out, c.part))
        return s.say("The hatch is blocked");
      if (!this.cabin.opens(id, false, this.aboard.length > 1)) return;
      this.aboard = this.aboard.filter((x) => x !== c);
      o.mode = "free";
      o.r = this.world(out);
      o.v = add(this.velAt(out), scale(qRotate(s.q, way), 0.3));
      if (s.way === "exit") this.beside(o, at, down ? Infinity : STEP_DOWN);
      goes();
      s.say(`${c.name} is outside`);
      return s.emit({ type: "eva", what: "out", id });
    }
    const at = this.onLadder(o, L);
    const under = this.buried(hatch.at);
    if (
      (!under && this.blocked(at, c.part)) ||
      this.out.some(
        (x) =>
          x.mode === "ladder" &&
          x.ladder === c.part &&
          Math.abs(x.s - o.s) < 0.7,
      )
    ) {
      return s.say("The hatch is blocked");
    }
    if (!this.cabin.opens(id, false, this.aboard.length > 1, hatch.lock))
      return;
    this.aboard = this.aboard.filter((x) => x !== c);
    if (under) this.beside(o, hatch.at);
    // Onto the walkway or the ground, if it is only a step down; else they hold on to the ladder.
    else if (s.way !== "exit" || !this.beside(o, hatch.at, STEP_DOWN))
      this.pose(o, L);
    goes();
    s.say(`${c.name} is outside`);
    s.emit({ type: "eva", what: "out", id });
  }
  /** Those in seats that stand open (or, when the ship goes up, everyone): thrown out of them, m/s, tumbling in their suits. */
  throwClear(speed: number, all = false) {
    const s = this.ship;
    for (const c of [...this.aboard]) {
      const hatch = this.hatches.get(c.part);
      const at = hatch?.open?.p ?? hatch?.at;
      if (!hatch || !at || (!all && !hatch.open)) continue;
      this.aboard = this.aboard.filter((x) => x !== c);
      const roll = seeded(s.t, speed, ...s.r, ...s.v, c.part, c.seat);
      const way = norm([roll() - 0.5, roll() - 0.5, roll() - 0.5]);
      this.out.push({
        ...stepsOut(c, s, "tumble", c.dv ?? PACK_DV),
        r: this.world(at),
        v: add(this.velAt(at), scale(way, speed)),
        w: [speed, speed * 0.4, -speed * 0.6],
        graceT: 1,
      });
      s.say(`${c.name} was thrown clear`);
      s.emit({ type: "eva", what: "tumble", id: c.id });
    }
  }
  /** Something went up at this place (world): whoever is out near it is thrown (flung.ts). who: only these; least: m/s. */
  blast(at: Vec3, fuel: number, who = this.out, least = 0) {
    const s = this.ship;
    s.flash(at, fuel, who);
    for (const o of flingAll(who, at, fuel, least, s, (o) => {
      const pf = atBody(s.body, s.t, o.r);
      return this.ground(s.body, pf, norm(pf)).R + HALF;
    })) {
      this.fold(o);
      s.emit({ type: "eva", what: "tumble", id: o.id });
    }
  }
  /** m from this bit of the ship down to the ground (null: far above it). */
  private overGround(at: Vec3): number | null {
    const s = this.ship;
    const pf = atBody(s.body, s.t, this.world(at));
    const l = len(pf);
    return l < s.body.radius + MAX_HEIGHT[s.body.id] + 50
      ? l - s.ground(s.body, scale(pf, 1 / l)).R
      : null;
  }
  /** Is this bit of the ship down in the dirt (it lies on it), so that nobody could stand there? */
  private buried(at: Vec3) {
    const s = this.ship;
    const pf = atBody(s.body, s.t, this.world(at));
    const l = len(pf);
    return (
      l < s.body.radius + MAX_HEIGHT[s.body.id] + 50 &&
      l < s.ground(s.body, scale(pf, 1 / l)).R + 0.5
    );
  }
  /** Out from under the ship: on the ground beside it, as near the hatch as there is room. most: no further down than this, right by the hatch and dry; else false. */
  private beside(o: Out, hatch: Vec3, most = Infinity) {
    const s = this.ship;
    const B = s.body;
    const from = atBody(B, s.t, this.world(hatch));
    const up = norm(from);
    const e = norm(cross(Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], up));
    const n = cross(up, e);
    const seen = qRotate(conj(s.q), atWorld(B, s.t, up));
    for (let r = 0.5; r < (most < Infinity ? 2.5 : 12); r += 0.25) {
      for (let k = 0; k < 16; k++) {
        const t = (k * Math.PI) / 8;
        const d = norm(
          add(from, add(scale(e, r * Math.cos(t)), scale(n, r * Math.sin(t)))),
        );
        const g = this.ground(B, scale(d, len(from)), d);
        if (len(from) - g.R > most || (g.water && most < Infinity)) continue;
        const pf = scale(d, g.R + HALF);
        const at = this.local(atWorld(B, s.t, pf));
        if (this.push(at, seen)) continue;
        // (beside a plane, not under its belly or a wing)
        if (most === Infinity && this.overhead(at, seen)) continue;
        if (crowded(this.out, B, s.t, pf)) continue;
        o.mode = g.water ? "swim" : "ground";
        o.pf = pf;
        o.face = sub(pf, from);
        this.rest(o, s.t);
        return true;
      }
    }
    if (most === Infinity) o.mode = "free";
    return false;
  }
  /** Some of the ship is over somebody standing there, within reach of their head (craft space; at: their middle). */
  private overhead(at: Vec3, up: Vec3) {
    const s = this.ship;
    for (let k = 0.6; k <= OVERHEAD; k += 0.3) {
      const p = add(at, scale(up, k));
      if (this.hulls.some((h) => s.fitted(h.part) && gap(h, p).d < 0.3))
        return true;
      if (this.plates.some((q) => s.fitted(q.part) && plateHit(q, p, 0.3)))
        return true;
    }
    return false;
  }
  /** Is a fairing, or another part, where someone would stand (craft space)? */
  private blocked(at: Vec3, own: number) {
    const s = this.ship;
    for (const f of s.def.fairings) {
      if (
        attachedAt(s.def, f.seg, s.stageIdx) &&
        at[1] > f.y0 &&
        at[1] < f.y1 + f.nose &&
        Math.hypot(at[0] - f.x, at[2] - f.z) < f.r + 0.3 &&
        // (its door is open while the crew arm is there)
        !(s.arms && f.door && before(f.door, at[0] - f.x, at[2] - f.z))
      ) {
        return true;
      }
    }
    return this.hulls.some(
      (h) => h.part !== own && s.fitted(h.part) && gap(h, at).d < 0.12,
    );
  }
  private board(o: Out) {
    const s = this.ship;
    // (in a headset, holding on to the ship or on it, they are in from wherever that is)
    const i = this.input.get(o.id);
    const on =
      !!i?.vr &&
      (o.hull ||
        o.mode === "ladder" ||
        !!(i.hold && !i.hold.land) ||
        !!this.canGrab(o));
    const pod = this.nearHatch(o) ?? (on ? this.nearHatch(o, true) : null);
    if (pod === null) return s.say("Get closer to the hatch to climb in");
    const free = this.freeSeats(pod);
    const seat = this.hatches.get(pod)!.lock
      ? -1
      : o.from.part === pod && free.includes(o.from.seat)
        ? o.from.seat
        : free[0];
    if (seat === undefined)
      return s.say(
        this.hatches.get(pod)!.open
          ? "That seat is taken"
          : "No seat free in there",
      );
    if (this.hatches.get(pod)!.open) {
      this.aboard.push({
        id: o.id,
        name: o.name,
        role: o.role,
        level: o.level,
        part: pod,
        seat,
        dv: o.dv,
        o2: o.o2,
        used: o.used || o.chute >= 0,
        torn: o.torn,
        ...(o.queasy && { queasy: o.queasy }),
      });
      this.remove(o);
      s.say(`${o.name} is in the seat`);
      return s.emit({ type: "eva", what: "board", id: o.id });
    }
    const { lock } = this.hatches.get(pod)!;
    if (!this.cabin.opens(o.id, true, this.aboard.length > 0, lock)) return;
    const dv = this.filled(o.dv);
    const short = Math.round((100 * dv) / PACK_DV);
    const air = this.airOf(pod, o.air);
    this.aboard.push({
      id: o.id,
      name: o.name,
      role: o.role,
      level: o.level,
      part: pod,
      seat,
      dv,
      ...(air !== undefined && { air }),
      ...(o.queasy && { queasy: o.queasy }),
    });
    this.remove(o);
    s.say(
      `${o.name} is aboard: oxygen full, jetpack ${short >= 100 ? "full" : `at ${short}% (no monopropellant left to fill it)`}`,
    );
    s.came(o);
    s.emit({ type: "eva", what: "board", id: o.id });
  }
  /** Somebody has learned something. */
  train(id: string, level: number) {
    for (const c of [...this.aboard, ...this.out])
      if (c.id === id) c.level = level;
  }
  /** Anyone the time that passes matters to. */
  get abroad() {
    return (
      this.out.length > 0 ||
      this.exposed.length > 0 ||
      this.sealed.length > 0 ||
      this.cabin.busy
    );
  }
  /** A jetpack topped up from the ship's monopropellant, as far as that goes. */
  private filled(dv: number) {
    const kg = (1 - dv / PACK_DV) * PACK_KG;
    return kg > 1e-6
      ? Math.min(PACK_DV, dv + (this.ship.mono(kg) / PACK_KG) * PACK_DV)
      : dv;
  }
  /** The jetpack is stronger than the pull here. Where it isn't, it still pushes: a softer fall, a longer jump. */
  private lifts(o: Out) {
    return PACK_ACC > BODIES[o.body].mu / dot(o.r, o.r);
  }
  /** Above the air and the mountains. */
  private adrift(o: Out) {
    return len(o.r) > BODIES[o.body].radius + BODIES[o.body].railsFloor;
  }
  private fold(o: Out) {
    if (o.chute >= 0) {
      o.chute = -1;
      o.used = true;
    }
  }
  protected remove(o: { id: string }) {
    this.out = this.out.filter((x) => x.id !== o.id);
    this.input.delete(o.id);
  }
  private nearHatch(o: Out, anywhere = false): number | null {
    const s = this.ship;
    if (!s.whole || s.body.id !== o.body || o.mode === "tumble") return null;
    const at = this.local(o.r);
    let best: number | null = null;
    let bd = Infinity;
    for (const [part, h] of this.hatches) {
      if (this.shut(part)) continue;
      const d = len(sub(at, h.at));
      const full = h.lock || this.freeSeats(part).length ? 0 : REACH_AROUND; // the nearest, but one with room before one without
      const low =
        !!h.open &&
        o.mode === "ground" &&
        len(this.world(h.at)) - len(o.r) < LOW_SEAT;
      const reaches = () =>
        d < (low ? REACH_AROUND : REACH_UNDER) &&
        // (from the ground they pull themselves up)
        (low ||
          d <
            (h.open || (o.mode === "ground" && s.way === "exit")
              ? REACH_SEAT
              : REACH) ||
          this.buried(h.at)) &&
        !this.blocked(at, part);
      if (
        d + full < bd &&
        s.fitted(part) &&
        len(sub(o.v, this.velAt(at))) < 5 &&
        (anywhere || reaches())
      ) {
        best = part;
        bd = d + full;
      }
    }
    return best;
  }
  /** What they could repack or mend here: any of them a parachute, the ship's or their own; hulls and torn canopies take an engineer. */
  private fixFor(o: Out) {
    const who = this.ship.hands(o);
    if (!who) return null;
    const f = this.work(o).find((x) => able(who, x));
    if (f) return f;
    return (o.mode === "ground" || o.hull) &&
      (o.torn ? canMend(who, "engineer") : o.used)
      ? ("own" as const)
      : null;
  }
  private work(o: Out) {
    const s = this.ship;
    return s.whole && s.body.id === o.body && o.mode !== "tumble"
      ? s.fixable(this.local(o.r), FIX_REACH, o.mode === "ground")
      : [];
  }
  /** dt s more at the parachute: it has to stay in reach, and the ship to coast or lie still. */
  private toil(o: Out, dt: number) {
    if (!o.work) return;
    const { part } = o.work;
    const s = this.ship;
    const f = this.work(o).find((x) => x.kind === "chute" && x.part === part);
    if (!f || f.bars) {
      delete o.work;
      return s.say(f?.bars ?? `${o.name} is out of reach of the parachute`);
    }
    o.work.left -= dt;
    if (o.work.left > 0) return;
    delete o.work;
    if (s.fix(f, skill(o, "engineer")))
      s.emit({ type: "eva", what: "fix", id: o.id });
  }
  /** Something broken here that somebody else would have to mend. */
  private needs(o: Out) {
    const f = this.work(o).find(
      (x) => (x.kind === "part" || x.out) && !able(o, x),
    );
    return f
      ? {
          name: f.name,
          job: f.job!,
          ...(f.kind === "engine" && { expert: true as const }),
        }
      : null;
  }

  // ---- Ladders ----------------------------------------------------------------------------------------
  private onLadder(o: { s: number }, L: Ladder): Vec3 {
    return add(add(L.base, scale(L.up, o.s + HALF)), scale(L.out, 0.26));
  }
  private lo = -0.75;
  private hi(L: Ladder) {
    return L.len - 0.5;
  }
  private pose(o: Out, L: Ladder) {
    const at = this.onLadder(o, L);
    const s = this.ship;
    const z = scale(L.out, -1);
    o.r = this.world(at);
    o.v = this.velAt(at);
    o.body = s.body.id;
    o.q = qmul(s.q, qFromBasis(cross(L.up, z), L.up, z));
  }
  private canGrab(o: Out): { L: Ladder; s: number } | null {
    const s = this.ship;
    if (
      !s.whole ||
      s.body.id !== o.body ||
      o.mode === "ladder" ||
      o.mode === "tumble"
    )
      return null;
    const at = this.local(o.r);
    let best: { L: Ladder; s: number } | null = null;
    let bd = 0.95;
    for (const L of this.ladders) {
      if (!catchable(L, s)) continue;
      const k = Math.max(
        this.lo,
        Math.min(this.hi(L), dot(sub(at, L.base), L.up) - HALF),
      );
      const d = len(sub(at, this.onLadder({ s: k }, L)));
      if (d < bd) {
        bd = d;
        best = { L, s: k };
      }
    }
    return best && len(sub(o.v, this.velAt(at))) < 6 ? best : null;
  }
  private grab(o: Out, g: { L: Ladder; s: number }) {
    o.mode = "ladder";
    o.ladder = g.L.part;
    o.s = g.s;
    o.hull = false;
    o.match = false;
    o.jet = [0, 0, 0];
    this.fold(o);
    this.pose(o, g.L);
    this.ship.emit({ type: "eva", what: "grab", id: o.id });
  }
  private drop(o: Out, push: Vec3) {
    o.mode = "free";
    o.v = add(o.v, push);
    o.w = [0, 0, 0];
    o.graceT = 0.4;
  }
  private climb(o: Out, i: EvaInput, h: number) {
    const s = this.ship;
    const L = this.ladderOf(o.ladder);
    if (!L || !s.whole || !s.fitted(L.part)) {
      o.mode = "tumble";
      o.still = 0;
      o.w = [1.5, 0.6, 1];
      return;
    }
    if (this.blown()) {
      this.pose(o, L);
      this.drop(o, scale(qRotate(s.q, L.out), 2));
      o.mode = "tumble";
      o.w = [2, 1, 1];
      return s.say(`${o.name} lost their grip`);
    }
    // A ladder that slides in takes whoever is on it along, and lets them go once there is nothing to hold.
    o.s = Math.min(o.s, this.hi(L));
    if (L.len < 0.5) {
      this.pose(o, L);
      return this.drop(o, scale(qRotate(s.q, L.out), 0.5));
    }
    if (i.climb) {
      const u = this.ship.unwell(o);
      const want =
        o.s +
        i.climb *
          CLIMB *
          difficulty().pace[u] *
          (i.run && u < difficulty().run ? 1.6 : 1) *
          h;
      const lim = Math.max(this.lo, Math.min(this.hi(L), want));
      if (want !== lim) {
        // Off this ladder's end: on to the next one, if it carries on from here.
        const at = this.onLadder(o, L);
        const dir = scale(L.up, Math.sign(i.climb));
        for (const N of this.ladders) {
          if (N === L) continue;
          // Over a gap between the two as well: to its nearest rung, if that is within an arm's length and farther on.
          const k = Math.max(
            this.lo,
            Math.min(
              this.hi(N),
              dot(sub(add(at, scale(dir, 0.12)), N.base), N.up) - HALF,
            ),
          );
          const way = sub(this.onLadder({ s: k }, N), at);
          if (
            !catchable(N, s) ||
            dot(N.up, L.up) < 0.7 ||
            dot(way, dir) <= 0 ||
            len(way) > 0.75
          ) {
            continue;
          }
          o.ladder = N.part;
          o.s = k;
          this.pose(o, N);
          return;
        }
      }
      o.s = lim;
      this.pose(o, L);
      if (i.climb < 0) {
        // down onto the ground
        const B = s.body;
        const a = spin(B, s.t);
        const pf = atBody(B, s.t, o.r);
        const d = norm(pf);
        const g = this.ground(B, pf, d);
        if (len(o.r) < g.R + HALF) {
          o.v = surfaceVelocity(B, o.r); // (they step off it: how fast the ship goes stays with the ship)
          this.land(o, d, g, a);
        }
        // No more rungs, and the ground is near: they let go.
        // (and never further down than they could get back up)
        else if (
          want < lim &&
          s.way === "exit" &&
          len(o.r) <
            g.R + Math.min(LET_GO, reach(s.body.mu / s.body.radius ** 2, JUMP))
        )
          this.drop(o, scale(qRotate(s.q, L.out), 0.5));
      }
    } else this.pose(o, L);
  }

  // ---- Stepping -----------------------------------------------------------------------------------------
  /** Who outside needs small steps, and why (time warp is then held down); null if nobody does. */
  get holds(): string | null {
    for (const o of this.out) {
      const i = this.input.get(o.id) ?? NO_INPUT;
      if (this.idle(o, i) || this.coasts(o, i)) continue;
      return `${o.name} is ${
        o.mode === "ladder"
          ? "climbing"
          : o.mode === "ground"
            ? "walking"
            : o.mode === "swim"
              ? "swimming"
              : o.mode === "tumble"
                ? "tumbling"
                : o.hull
                  ? "standing on the ship"
                  : o.chute >= 0
                    ? "under a parachute"
                    : o.pack && (o.match || len(i.move))
                      ? "using the jetpack"
                      : "falling"
      }`;
    }
    return null;
  }
  get busy() {
    return this.holds !== null;
  }
  /** Holding still on a ladder, the ground or the water: where they are follows from that, however long the step. */
  private idle(o: Out, i: EvaInput) {
    return o.mode === "ladder"
      ? !i.climb
      : (o.mode === "ground" || o.mode === "swim") &&
          !len(i.move) &&
          !o.hop &&
          len(o.gv) < 0.01;
  }
  /** Drifting above the air and the mountains: no forces, so any step will do, until they come down to the floor (see coast). */
  private coasts(o: Out, i: EvaInput) {
    const B = BODIES[o.body];
    return (
      o.mode === "free" &&
      !o.match &&
      !o.hull &&
      !i.hold &&
      (!o.pack || !len(i.move)) &&
      len(o.r) > B.radius + B.railsFloor
    );
  }
  /** Along their orbit for dt from time t, changing planets on the way, but no lower than the floor: `took` is how long that was. */
  private coast(
    o: Out,
    t: number,
    dt: number,
  ): { r: Vec3; v: Vec3; body: number; took: number } {
    let B: Body = BODIES[o.body];
    let r = o.r;
    let v = o.v;
    let took = 0;
    while (took < dt) {
      const el = elements(r, v, B.mu);
      const floor = B.radius + B.railsFloor;
      const soi = mayChangeSoi(B, el.periapsis, el.apoapsis);
      let h = dt - took;
      if (soi) {
        const g = soiGuard(
          B,
          r,
          len(v),
          Math.sqrt(
            B.mu * Math.max(0, 2 / Math.max(el.periapsis, 1) - 1 / el.a),
          ),
        );
        h = Math.min(
          h,
          g.inBand
            ? Math.max(0.5, Math.min(60, g.step))
            : Math.max(1, g.safe * 0.9),
        );
      }
      const down =
        el.periapsis < floor ? timeToRadius(r, v, B.mu, floor) : null;
      if (down !== null && down < h) {
        // just under it, where small steps take over
        const s = propagate(r, v, down + 0.01, B.mu);
        return { ...s, body: B.id, took: took + down + 0.01 };
      }
      ({ r, v } = propagate(r, v, h, B.mu));
      took += h;
      const to = soi ? nextSoi(B, t + took, r) : null;
      if (to) {
        ({ r, v } = reframe(B, to, t + took, r, v));
        B = to;
      }
    }
    return { r, v, body: B.id, took: dt };
  }
  /** How much of dt can go by before someone adrift comes down to the air or the mountains, or is low on oxygen, and why. */
  reach(dt: number): { dt: number; why: string } | null {
    let first: { dt: number; why: string } | null = null;
    const breath = (o: { name: string; o2?: number; heat?: number }) => {
      const o2 = o.o2 ?? suitAir();
      const use = oxygenUse(o);
      const low = O2_WARN.find((w) => o2 > w && o2 - dt * use <= w);
      if (low !== undefined && (o2 - low) / use < (first?.dt ?? dt)) {
        first = {
          dt: Math.min(dt, (o2 - low + 0.01) / use),
          why: `${o.name} has ${low / 60} minutes of oxygen left`,
        };
      }
    };
    if (dt > 0.1 && !this.air({ body: this.ship.body.id, r: this.ship.r })) {
      this.exposed.forEach(breath);
      for (const c of this.sealed) {
        // stop where there is something to say, or nothing left
        const left = c.air! - this.ship.t;
        const low = [...POD_WARN, 0].find((w) => left > w && left - dt <= w);
        if (low !== undefined && left - low < (first?.dt ?? dt)) {
          first = {
            dt: Math.min(dt, left - low + 0.01),
            why: low
              ? `The pod has ${airLeft(low)} of air left`
              : "The pod ran out of air and its crew are lost",
          };
        }
      }
    }
    if (dt > 0.1) {
      first = this.suits.soonest([...this.out, ...this.exposed], dt, first);
      for (const o of this.out) {
        if (!this.air(o)) breath(o);
        if (!this.coasts(o, this.input.get(o.id) ?? NO_INPUT)) continue;
        const { took, body } = this.coast(o, this.ship.t, dt);
        if (took < (first?.dt ?? dt)) {
          first = {
            dt: took,
            why: `${o.name} is ${BODIES[body].atmosphere ? "entering the atmosphere" : "nearing the surface"}`,
          };
        }
      }
    }
    return first;
  }
  /** Advance everyone outside over the dt that brought the ship to its present time. */
  step(dt: number) {
    const s = this.ship;
    slideAll(this.ladders, (part) => s.deployed(part));
    for (const c of this.exposed) this.endure(c, dt);
    this.suits.cabin(this.aboard, dt);
    this.breathePod(dt);
    this.lifted.clear();
    for (const { id: body } of new Set(this.out.map((o) => BODIES[o.body]))) {
      const on = this.out.filter(
        (o) => o.body === body && (o.mode === "ground" || o.mode === "swim"),
      );
      const feet = on.map((o) => sub(o.pf, scale(norm(o.pf), HALF)));
      this.pad.stepLifts(dt, body, feet).forEach((by, i) => {
        const o = on[i];
        o.pf = add(o.pf, by);
        if (dt > 0) this.lifted.set(o.id, dot(by, norm(o.pf)) / dt);
      });
    }
    for (const [id, left] of this.clear)
      if (left > dt) this.clear.set(id, left - dt);
      else this.clear.delete(id);
    for (const o of [...this.out]) {
      lies(o, dt);
      if (o.mode !== "ground") delete o.hop;
      if (o.mode !== "free" || (o.hull && !o.graceT)) this.midJump.delete(o);
      if (o.haul) o.haul = Math.max(0, o.haul - dt);
      // (flat on their back, or half way up an edge: nothing they'd do)
      let i = (!o.down && !o.haul && this.input.get(o.id)) || NO_INPUT;
      if (i.hold && !this.canHold(i)) i = { ...i, hold: null };
      if (!i.hold || i.hold.hand) this.gives.delete(o);
      this.lookUp(o, dt);
      if (!this.suits.step(o, dt)) continue;
      if (!this.air(o) && !this.breathe(o, dt)) continue;
      pullsOwn(o, s);
      if (this.coasts(o, i) && dt > 0.1) {
        ({ r: o.r, v: o.v, body: o.body } = this.coast(o, s.t - dt, dt));
        this.tether(o, i, dt);
        continue;
      }
      if (this.idle(o, i) && !this.near(o) && !this.atHand(o)) {
        o.graceT = 0;
        o.jet = [0, 0, 0];
        if (o.mode === "ladder") this.climb(o, i, dt);
        else this.rest(o, s.t);
        continue;
      }
      // Shorter steps by a ship going fast over the ground, which would else be through them between two.
      const by = this.near(o) && this.low(o.r) ? this.shipSpeed() : 0;
      const n = Math.min(
        250,
        Math.max(1, Math.ceil(dt / Math.max(0.004, Math.min(0.02, 0.4 / by)))),
      );
      const h = dt / n;
      for (let k = 1; k <= n && this.out.includes(o); k++) {
        const lag = dt - k * h;
        o.graceT = Math.max(0, o.graceT - h);
        if (o.mode === "ladder") this.climb(o, i, h);
        else if (o.mode === "ground" || o.mode === "swim")
          this.walk(o, i, h, s.t - lag);
        else this.fly(o, i, h, s.t - lag, lag);
      }
      const to = o.mode === "free" ? nextSoi(BODIES[o.body], s.t, o.r) : null;
      if (to) {
        ({ r: o.r, v: o.v } = reframe(BODIES[o.body], to, s.t, o.r, o.v));
        o.body = to.id;
      }
      this.tether(o, i, dt);
    }
    // (once everybody has come along with the ship)
    for (const o of this.out) this.toil(o, dt);
    // (last: whoever goes out once the air is, begins where the ship is now)
    this.cabin.step(dt);
  }

  /** dt s have gone by: what hard g did to people wears off. flying: underG is told of it. */
  settles(dt: number, flying: boolean) {
    wearsOff(this.aboard, dt, flying);
    wearsOff(this.out, dt, false);
  }

  /** dt on their own oxygen. False: it ran out. */
  private breathe(
    o: {
      id: string;
      name: string;
      o2?: number;
      heat?: number;
      cast?: true;
    },
    dt: number,
  ): boolean {
    // Those waiting by a beacon are on their suits' reserve: nobody is lost by waiting to be fetched.
    if (o.cast || isAdrift(this.ship.def.parts[0]?.def)) return true;
    const was = o.o2 ?? suitAir();
    const now = (o.o2 = was - dt * oxygenUse(o));
    if (now <= 0) {
      this.lose(o, "out of oxygen");
      return false;
    }
    const low = O2_WARN.find((w) => was > w && now <= w);
    if (low !== undefined)
      this.ship.say(`${o.name} has ${low / 60} minutes of oxygen left`);
    return true;
  }
  /** In an open seat: what the air, or the lack of it, does to them. */
  private endure(c: CCrew, dt: number) {
    const s = this.ship;
    const B = s.body;
    const at = this.hatches.get(c.part)!.open!.p;
    if (!this.suits.seated(c, dt)) return;
    if (!this.air({ body: B.id, r: s.r }) && !this.breathe(c, dt)) return;
    const rho = density(B, len(s.r) - B.radius);
    if (
      rho > 0 &&
      sears(B, rho, len(sub(s.v, surfaceVelocity(B, s.r)))) &&
      !this.blocked(at, c.part)
    ) {
      this.lose(c, "burned up");
    }
  }

  /** Standing where a ship that moves could hit them. */
  private near(o: Out) {
    const s = this.ship;
    return (
      !this.alone &&
      o.mode !== "ladder" &&
      s.loose &&
      s.whole &&
      s.body.id === o.body &&
      len(sub(o.r, s.r)) < 80
    );
  }
  /** On foot with a piece at hand, or a ship that something set moving: it could run into them. */
  private atHand(o: Out) {
    const s = this.ship;
    return (
      (o.mode === "ground" || o.mode === "swim") &&
      (s.pieces || s.stirred) &&
      // (where they are now: o.r is of the step before, and the ground has turned since)
      !!s.other(atWorld(BODIES[o.body], s.t, o.pf), 2, o.body, s.t, s.stirred)
    );
  }
  /**
   * On foot at `to` (planet's frame), among loose pieces and ships set moving: where that leaves them, or null: one ran into
   * them, and they are off their feet. A piece at rest stops them. (Ships at rest are posts, which the page sends.)
   */
  private among(o: Out, to: Vec3, up: Vec3, h: number, t: number): Vec3 | null {
    const s = this.ship;
    const B = BODIES[o.body];
    const ball = (to: Vec3, k: number, R: number, ships: boolean) => {
      const p = atWorld(B, t, add(to, scale(up, k)));
      const hit = s.other(p, R, B.id, t, ships);
      if (!hit) return null;
      const into = dot(sub(hit.v, surfaceVelocity(B, p)), hit.n);
      return { ...hit, into };
    };
    // (one ball round all of them first: nearly always nothing is there)
    if (!ball(to, BALLS[1], 0.75, s.stirred)) return to;
    // however deep in it they are, they come out of it no faster than this
    let most = (len(o.gv) + takes(TUMBLE_AT) / 3) * h;
    for (const k of AT_PIECE) {
      for (const ships of s.stirred ? [false, true] : [false]) {
        const hit = ball(to, k, R_LOW, ships);
        if (!hit) continue;
        if (hit.into > takes(TUMBLE_AT) / 3) {
          this.knock(o, hit.n, hit.into, t);
          return null;
        }
        if (ships || k === AT_PIECE[0]) continue;
        const n = atBody(B, t, hit.n);
        const out = sub(n, scale(up, dot(n, up)));
        const by = Math.min(most, hit.depth * len(out));
        if (by <= 0) continue;
        to = add(to, scale(norm(out), by));
        most -= by;
      }
    }
    return to;
  }
  /** A ship or a piece ran into them at `into` m/s of its own, pushing along n (world). */
  private knock(o: Out, n: Vec3, into: number, t: number) {
    const B = BODIES[o.body];
    knocked(o, B, scale(n, into), atWorld(B, t, o.face));
    this.fold(o);
    this.ship.emit({ type: "eva", what: "tumble", id: o.id });
  }
  /** Down where the ground's speed is what a ship's is measured by. */
  private low(r: Vec3) {
    const B = this.ship.body;
    return len(r) < B.radius + MAX_HEIGHT[B.id] + 1000;
  }
  /** The ship's speed over the ground, m/s. */
  private shipSpeed() {
    const s = this.ship;
    return len(sub(s.v, surfaceVelocity(s.body, s.r)));
  }
  private groundVel(o: Out): Vec3 {
    const B = BODIES[o.body];
    return add(surfaceVelocity(B, o.r), atWorld(B, this.ship.t, o.gv));
  }
  private land(o: Out, d: Vec3, g: { R: number; water: boolean }, a: number) {
    // They run on at what speed they came down with, as far as the blow of it lets their feet hold them.
    const B = BODIES[o.body];
    const over = worldToFixed(B, sub(o.v, surfaceVelocity(B, o.r)), a);
    const fell = -dot(over, d);
    const on = add(over, scale(d, fell));
    const l = len(on);
    const held = HOLDS * Math.max(0, fell);
    o.gv = g.water || o.down || l <= held ? [0, 0, 0] : scale(on, 1 - held / l);
    o.mode = g.water ? "swim" : "ground";
    delete o.flung;
    this.midJump.delete(o);
    o.hull = false;
    o.match = false;
    o.jet = [0, 0, 0];
    this.fold(o);
    o.face = worldToFixed(BODIES[o.body], qRotate(o.q, [0, 0, 1]), a);
    o.pf = scale(d, g.R + (g.water ? -0.05 : HALF));
    this.rest(o, this.ship.t);
  }
  /** On the ground: the world pose follows from where they are in the planet's frame. */
  private rest(o: Out, t: number) {
    const B = BODIES[o.body];
    const at = this.ship.ride(o);
    o.r = atWorld(
      B,
      t,
      o.hop ? add(at, scale(norm(o.pf), Math.max(0, o.hop.y))) : at,
    );
    o.v = add(surfaceVelocity(B, o.r), atWorld(B, t, o.gv));
    o.q = stand(norm(o.r), atWorld(B, t, o.face));
  }
  /** Off the ground, or the hull, with a jump. */
  private leap(o: Out) {
    // (off a hull without weight it is a push off, and the jetpack is what brings them back)
    const off = o.hull && this.weightless(o);
    const g = BODIES[o.body].mu / dot(o.r, o.r);
    o.v = add(
      o.mode === "ground" ? this.groundVel(o) : o.v,
      scale(norm(o.r), off ? JUMP : jumpTap(g)),
    );
    if (!off) {
      const held = this.early.get(o);
      this.midJump.set(o, {
        rise: RISE,
        boost: true,
        ...(held === undefined
          ? { asks: true as const }
          : { until: lasts(held) }),
      });
    }
    o.mode = "free";
    o.hull = false;
    o.graceT = 0.15;
    this.ship.emit({ type: "eva", what: "jump", id: o.id });
  }
  /** Is their one push in the air still to be had? */
  private canPuff(o: Out) {
    return (
      !!this.midJump.get(o)?.boost &&
      o.mode === "free" &&
      !o.hull &&
      o.chute < 0 &&
      o.dv > 0 &&
      wears(o, "jet")
    );
  }
  private puff(o: Out) {
    if (!this.canPuff(o)) return;
    const up = norm(o.r);
    const move = (this.input.get(o.id) ?? NO_INPUT).move;
    const on = add(move, scale(up, -dot(move, up)));
    // (a fall is stopped first, but no more of one than the push itself)
    const rises = PUFF_UP + Math.min(PUFF_UP, Math.max(0, -dot(o.v, up)));
    let dv = add(scale(up, rises), scale(on, PUFF_ON / Math.max(1, len(on))));
    dv = scale(dv, Math.min(1, o.dv / len(dv)));
    o.v = add(o.v, dv);
    this.burn(o, scale(dv, 1 / PUFF_T), PUFF_T);
    o.jet = qRotate(conj(o.q), norm(dv));
    this.midJump.set(o, { puff: { t: PUFF_T, jet: o.jet } });
  }
  /** The jump button was down for so many s. Word of it can come late (a slow frame, the line to another player): what the jump has been given too much is taken back. */
  private letGo(o: Out, held: number) {
    // (bounding, the jump waits for a foot to be down)
    if (o.mode === "ground" && o.hop?.leap) return void this.early.set(o, held);
    const j = this.midJump.get(o);
    if (!j?.asks) return;
    delete j.asks;
    j.until = lasts(held);
    const on = j.pushed ?? 0;
    if (on <= j.until) return;
    const g = BODIES[o.body].mu / dot(o.r, o.r);
    const after = (t: number) => Math.sqrt(jumpTap(g) ** 2 + given(t, g));
    o.v = add(o.v, scale(norm(o.r), after(j.until) - after(on)));
    delete j.rise;
  }
  /** The jump's push while it is held, and the jets' as it shows. */
  private spring(o: Out, i: EvaInput, h: number) {
    const j = this.midJump.get(o);
    if (j?.puff && (j.puff.t -= h) > 0) o.jet = j.puff.jet;
    else delete j?.puff;
    if (!j?.rise) return;
    const up = norm(o.r);
    const was = dot(o.v, up);
    const g = BODIES[o.body].mu / dot(o.r, o.r);
    const on = RISE - j.rise;
    const next =
      j.until === undefined
        ? springs(j.rise, !!i.jump, was, h, g)
        : springs(j.rise, j.until > on, was, Math.min(h, j.until - on), g);
    o.v = add(o.v, scale(up, next.up - was));
    if (next.pushed) j.pushed = (j.pushed ?? 0) + next.pushed;
    if (next.left) j.rise = next.left;
    else delete j.rise;
  }
  private walk(o: Out, i: EvaInput, h: number, t: number) {
    const s = this.ship;
    const B = BODIES[o.body];
    const swim = o.mode === "swim";
    // Up on the jetpack, where it is strong enough to lift them. Elsewhere it fires, and they stay down.
    const jets = o.pack && o.dv > 0 && dot(i.move, norm(o.r)) > 0.3;
    if (jets && this.lifts(o)) {
      o.v = this.groundVel(o);
      o.mode = "free";
      o.graceT = 0.3;
      return;
    }
    o.jet = [0, 0, 0];
    if (jets) this.burn(o, scale(norm(o.r), PACK_ACC), h);
    const up = norm(o.pf);
    const flat = (v: Vec3) => sub(v, scale(up, dot(v, up)));
    const m = flat(atBody(B, t, i.move));
    const ml = len(m);
    const u = this.ship.unwell(o);
    const g0 = B.mu / dot(o.pf, o.pf);
    const runs = i.run && u < difficulty().run && ml > 0.05;
    const { top: fast, bounds } = paceOn(g0, runs, !!i.vr || jets);
    const kept = keptUp(o, ml > 0.05 && !swim && !jets, runs, h);
    const top = (swim ? SWIM : fast * kept) * difficulty().pace[u];
    const want =
      ml > 0.05
        ? scale(m, (top * (jets ? 1 : Math.min(1, ml))) / ml)
        : ([0, 0, 0] as Vec3);
    if (swim) {
      const dv = sub(want, o.gv);
      const dl = len(dv);
      o.gv = dl <= 3 * h ? want : add(o.gv, scale(dv, (3 * h) / dl));
    } else if (strides(o, want, g0, h, bounds)) {
      o.gv = flat(o.gv);
      return this.leap(o);
    }
    o.gv = flat(o.gv);
    if (ml > 0.05) {
      // turn toward where they're going
      const f = unit(flat(o.face), [0, 0, 1]);
      const to = norm(m);
      const c = cross(f, to);
      const ang = Math.atan2(dot(c, up), dot(f, to));
      const turn = Math.sign(ang) * Math.min(Math.abs(ang), 9 * h);
      o.face = qRotate(qAxisAngle(up, turn), f);
    }
    let part = 1;
    const going = len(o.gv);
    if (!swim && going > 0.05) {
      const a = add(o.pf, scale(o.gv, 0.5 / going));
      const rise = this.ground(B, a, norm(a)).R - (len(o.pf) - HALF);
      // (a drop is slow to get down too, but no wall)
      part = pace(Math.abs(rise) / 0.5);
      if (!part && rise < 0) part = 1;
      if (!part) o.gv = [0, 0, 0];
    }
    let to = add(o.pf, scale(o.gv, h * part));
    // Round the ship, not through it.
    if (s.whole && s.body.id === o.body) {
      const at = this.local(atWorld(B, t, to), s.t - t);
      const push = this.push(at, qRotate(conj(s.q), norm(o.r)));
      if (push) {
        const n = qRotate(s.q, push.n);
        const foot = atBody(B, t, s.r);
        // It came down on them, or ran into them: off their feet. A ship weighs tons, so a third of the speed of a fall will do.
        const hit = s.loose
          ? dot(sub(this.velAt(at), surfaceVelocity(B, o.r)), n)
          : 0; // its own speed: running into it is no blow
        if (hit > takes(TUMBLE_AT) / 3) return this.knock(o, n, hit, t);
        // Pushed down by what is overhead: out from under it, away from the ship.
        let p = flat(atBody(B, t, n));
        if (len(p) < 0.3) {
          p = scale(
            unit(flat(sub(to, foot)), flat(o.face)),
            Math.min(1, (2 * h) / Math.max(1e-3, push.depth)),
          );
        }
        to = add(to, scale(p, push.depth));
      }
    }
    if (s.pieces || s.stirred) {
      const at = this.among(o, to, up, h, t);
      if (!at) return;
      to = at;
    }
    // Nor through anything standing on the ground, or each other.
    for (let k = 0; k < 2; k++) {
      const hit = this.around(B, to, up);
      if (hit) to = add(to, scale(flat(hit.n), hit.depth));
    }
    for (const x of this.out) {
      if (
        x === o ||
        x.body !== o.body ||
        (x.mode !== "ground" && x.mode !== "swim")
      )
        continue;
      const e = sub(to, x.pf);
      const y = dot(e, up);
      const side = sub(e, scale(up, y));
      const l = len(side);
      if (l < 0.5 && l > 1e-6 && Math.abs(y) < TALL)
        to = add(to, scale(side, (0.5 - l) / l));
    }
    const d = norm(to);
    const g = this.ground(B, to, d);
    const was = len(o.pf);
    const now = g.R + (g.water ? -0.05 : HALF);
    const run = Math.max(1e-4, len(o.gv) * h);
    if (!swim && !g.water && now - was > 0.3 + run * 1.6) {
      o.gv = [0, 0, 0];
      return this.rest(o, t);
    } // a wall
    if (!g.water && was - now > 0.3 + run) {
      // off an edge
      o.r = atWorld(B, t, to);
      o.v = add(surfaceVelocity(B, o.r), atWorld(B, t, o.gv));
      o.mode = "free";
      o.graceT = 0.1;
      return;
    }
    o.mode = g.water ? "swim" : "ground";
    o.pf = scale(d, now);
    this.rest(o, t);
  }

  /** What an edge is looked for in: the ground and what stands on it, and the ship. */
  private probe(): Probe {
    const s = this.ship;
    const B = s.body;
    const t = s.t;
    return {
      floor: (pf) => {
        const d = norm(pf);
        const R = this.ground(B, pf, d).R;
        return { R, bare: R <= s.ground(B, d).R + 0.01 };
      },
      into: (pf) => {
        const up = norm(pf);
        const hit = this.around(B, pf, up);
        if (hit && hit.depth > 0.02) return hit.n;
        if (!s.whole) return null;
        const at = this.local(atWorld(B, t, pf));
        const push = this.push(at, qRotate(conj(s.q), atWorld(B, t, up)));
        if (!push || push.depth <= 0.02) return null;
        return atBody(B, t, qRotate(s.q, push.n));
      },
    };
  }
  /** A few times a second, for whoever is being steered: is there an edge ahead to pull up onto? */
  private lookUp(o: Out, dt: number) {
    if ((o.look = (o.look ?? 0) - dt) > 0) return;
    o.look = 0.25;
    o.ledge = null;
    const s = this.ship;
    const onFoot = o.mode === "ground";
    if (!onFoot && !(o.mode === "free" && o.hull)) return;
    if (o.down || o.haul || !this.input.has(o.id)) return;
    if (o.body !== s.body.id || this.weightless(o)) return;
    const B = s.body;
    o.ledge = edge(
      this.probe(),
      onFoot ? o.pf : atBody(B, s.t, o.r),
      onFoot ? o.face : atBody(B, s.t, o.face),
      reach(B.mu / (B.radius * B.radius), JUMP),
    );
  }
  private haulUp(o: Out) {
    const to = o.ledge;
    if (!to || o.haul) return;
    const s = this.ship;
    const B = s.body;
    const face = o.mode === "ground" ? o.face : atBody(B, s.t, o.face);
    o.ledge = null;
    o.haul = HAUL;
    delete o.hop;
    o.gv = [0, 0, 0];
    if (to.solid && s.whole) {
      o.r = atWorld(B, s.t, to.pf);
      o.v = this.velAt(this.local(o.r));
      o.face = atWorld(B, s.t, face);
      o.mode = "free";
      o.hull = true;
      o.graceT = 0;
    } else {
      o.face = face;
      o.mode = "ground";
      o.hull = false;
      o.pf = to.pf;
      this.rest(o, s.t);
    }
    s.emit({ type: "eva", what: "grab", id: o.id });
  }

  /** The pad there whose tower's walkway reaches out to a ship standing on it. */
  private armsAt(s: Placed) {
    const c = this.ship;
    if (!c.arms) return null;
    const pf = atBody(c.body, c.t, c.r);
    return Pad.near(c.body.id, pf) === s ? padBy(s, pf) : null;
  }
  /** The ground under a place in the planet's frame, or a deck or rock there that they can stand on. */
  protected ground(B: Body, pf: Vec3, d: Vec3, still = false) {
    const g = this.ship.ground(B, d);
    const feet = len(pf) - HALF;
    let top = -Infinity;
    const site = Pad.near(B.id, pf);
    if (site)
      top = this.pad.floor(
        site,
        pf,
        feet,
        0.6,
        still ? null : this.armsAt(site),
      );
    if (this.posts.body === B.id)
      for (const q of this.posts.list)
        top = Math.max(top, postFloor(q, pf, d, feet));
    return top > g.R ? { R: top, n: d, water: false } : g;
  }
  /** What a body in the planet's frame is into, other than the ship: the tower, a tree, a rock, a building. */
  private around(B: Body, pf: Vec3, up: Vec3): Hit | null {
    let best: Hit | null = null;
    const take = (h: Hit | null) => {
      if (h && (!best || h.depth > best.depth)) best = h;
    };
    const feet = len(pf) - HALF;
    const site = Pad.near(B.id, pf);
    if (site)
      for (const k of BALLS)
        take(
          this.pad.hit(site, add(pf, scale(up, k)), R_LOW, this.armsAt(site)),
        );
    if (site)
      for (const q of this.pad.posts(site))
        take(postHit(q, pf, up, R_LOW, feet));
    if (this.posts.body === B.id)
      for (const q of this.posts.list) take(postHit(q, pf, up, R_LOW, feet));
    if (B.id === 0) take(this.town.hit(pf, R_LOW));
    return best;
  }

  /** How far a standing body at craft point `at` (its up there: `up`) is into the hull, and which way is out. */
  private push(at: Vec3, up: Vec3): { n: Vec3; depth: number } | null {
    const s = this.ship;
    if (Math.abs(at[0]) + Math.abs(at[2]) > 30) return null;
    let best: { n: Vec3; depth: number } | null = null;
    for (const h of this.hulls) {
      if (!s.fitted(h.part)) continue;
      for (const k of BALLS) {
        const g = gap(h, add(at, scale(up, k)));
        if (g.d < R_LOW && (!best || R_LOW - g.d > best.depth))
          best = { n: g.n, depth: R_LOW - g.d };
      }
    }
    for (const k of BALLS) {
      const p = add(at, scale(up, k));
      const take = (h: Hit | null) => {
        if (h && (!best || h.depth > best.depth)) best = h;
      };
      for (const q of this.rods)
        if (s.fitted(q.part) && (!q.leg || s.gear)) take(rodHit(q, p, R_LOW));
      for (const q of this.plates)
        if (s.fitted(q.part)) take(plateHit(q, p, R_LOW));
    }
    return best;
  }

  /** The jetpack pushes for h s: what that takes out of it, and how it shows. */
  private burn(o: Out, push: Vec3, h: number) {
    const eff =
      o.role === "pilot" || o.role === "commander"
        ? 1 / (1.2 + 0.1 * skill(asPilot(o, isOnline()), "pilot"))
        : 1;
    const was = o.dv;
    o.dv = Math.max(0, o.dv - len(push) * h * eff);
    const low = PACK_LOW * PACK_DV;
    if (was > low && o.dv <= low && o.dv > 0)
      this.ship.say(`${o.name}'s jetpack: ${PACK_LOW * 100}% left`);
    o.jet = qRotate(conj(o.q), scale(push, 1 / PACK_ACC));
    if (o.dv > 0) return;
    this.ship.say(`${o.name}'s jetpack is empty`);
    this.ship.emit({ type: "eva", what: "empty", id: o.id });
  }

  private fly(o: Out, i: EvaInput, h: number, t: number, lag: number) {
    const s = this.ship;
    const B = BODIES[o.body];
    const near = !this.alone && s.whole && s.body.id === o.body;
    const alt = len(o.r) - B.radius;
    const gAt = (r: Vec3) => {
      const r2 = dot(r, r);
      return scale(r, -B.mu / (r2 * Math.sqrt(r2)));
    };
    const up = norm(o.r);
    const free = o.mode === "free";
    let a = gAt(o.r);
    let push: Vec3 = [0, 0, 0];
    o.jet = [0, 0, 0];
    this.spring(o, i, h);
    if (free && i.hold?.land && this.cling(o, i, h, t)) return;
    if (free && i.hold && !i.hold.land && near)
      return this.clasp(o, i, h, lag, t);
    const walks = o.hull && !o.match && dot(i.move, up) <= 0.3; // on the hull, on their feet
    if (free && o.pack && o.dv > 0 && !walks) {
      if (len(i.move) > 0.05) {
        const acc = PACK_ACC * difficulty().pace[this.ship.unwell(o)];
        push = scale(i.move, acc / Math.max(1, len(i.move)));
        o.match = false;
      } else if (o.match && (near || this.alone)) {
        // Another ship, if that is the one they are at.
        const by =
          this.alone || (alt > B.railsFloor && len(sub(o.r, s.r)) > 30)
            ? s.other(o.r, 25, B.id, t)
            : null;
        const own = this.alone ? o.v : this.velAt(this.local(o.r, lag));
        const dv = sub(by ? by.v : own, o.v);
        const l = len(dv);
        if (l < 0.02) o.match = false;
        else push = scale(dv, Math.min(PACK_ACC, l / h) / l);
      }
      if (len(push) > 0) this.burn(o, push, h);
    } else if (
      free &&
      !o.hull &&
      len(i.move) > 0.05 &&
      alt < MAX_HEIGHT[B.id]
    ) {
      // A little say in a jump or under the canopy.
      if (o.chute >= 0) push = scale(i.move, 2.5);
      else {
        const lift = dot(i.move, up);
        const g = len(a);
        push = scale(
          sub(i.move, scale(up, lift)),
          STEER * Math.min(1, g / STEER_G),
        );
        // Down sooner, by the suit's jets.
        const falls = -dot(sub(o.v, surfaceVelocity(B, o.r)), up);
        if (lift < -0.3 && falls < PUFF_DOWN && o.dv > 0 && wears(o, "jet")) {
          const down = scale(up, -Math.min(PACK_ACC, (PUFF_DOWN - falls) / h));
          this.burn(o, down, h);
          push = add(push, down);
        }
      }
    }
    push = add(push, steerClear(o, this.out));
    a = add(a, push);
    const r1 = add(add(o.r, scale(o.v, h)), scale(a, 0.5 * h * h));
    let v1 = add(o.v, scale(add(a, add(gAt(r1), push)), 0.5 * h));
    const rho = density(B, alt);
    if (rho > 0) {
      const air = surfaceVelocity(B, r1);
      const rel = sub(v1, air);
      const sp = len(rel);
      const q = 0.5 * rho * sp * sp;
      if (o.chute >= 0) {
        o.chute += h;
        if (q > CHUTE_Q) {
          o.chute = -1;
          o.torn = true;
          s.say(`${o.name}'s parachute tore: opened too fast`);
        }
      }
      const cda = airOn(o.chute);
      v1 = add(
        air,
        scale(rel, 1 / (1 + (0.5 * rho * sp * cda * h) / kgOfPerson(o))),
      );
      if (sears(B, rho, sp)) return this.lose(o, "burned up");
    }
    const was = o.r;
    o.r = r1;
    o.v = v1;

    // The ship's hull: out of it, and off it (or standing on it).
    const wasHull = o.hull;
    o.hull = false;
    // Low down, a ship going fast over the ground runs into people; thrown once, they are clear of it until they are up.
    const low = near && s.loose && this.low(o.r);
    const passes = low && o.flung && this.shipSpeed() > takes(TUMBLE_AT) / 3;
    if (near && !passes && !this.clear.has(o.id)) {
      const at = this.local(o.r, lag);
      const hit = this.push(at, qRotate(conj(s.q), qRotate(o.q, [0, 1, 0])));
      if (hit) {
        const n = qRotate(s.q, hit.n);
        const vs = this.velAt(at);
        const rel = sub(o.v, vs);
        const vn = dot(rel, n);
        const into = low ? dot(sub(vs, surfaceVelocity(B, o.r)), n) : 0;
        const fast = takes(TUMBLE_AT) / 3;
        if (!wasHull && into > fast && vn < -fast)
          return this.knock(o, n, into, t);
        o.r = add(o.r, scale(n, hit.depth));
        // (on a steep face the push into it is small: still on it while barely parting)
        if (vn < 0 || (wasHull && vn < 0.1)) {
          if (this.bump(o, -vn)) return;
          const side = sub(rel, scale(n, vn));
          const stands =
            free && dot(n, up) > CLIMBS && len(gAt(o.r)) > 0.05 && !inOrbit(s);
          o.hull = stands && vn > -3;
          if (o.hull) {
            const steep = dot(n, up) < WALKS;
            let m = sub(i.move, scale(n, dot(i.move, n)));
            // Pushing into a steep side is climbing it: all of the push goes up its face.
            if (steep && len(m) > 0.02) m = scale(norm(m), len(i.move));
            const u = this.ship.unwell(o);
            o.v = add(
              vs,
              scale(
                m,
                (steep
                  ? WALK_HULL / 3
                  : i.run && u < difficulty().run
                    ? RUN_HULL
                    : Math.min(WALK_HULL, walkPace(len(gAt(o.r))))) *
                  difficulty().pace[u],
              ),
            );
            // (holding on: its weight doesn't draw them down the face)
            const g = gAt(o.r);
            if (steep)
              o.r = sub(o.r, scale(sub(g, scale(n, dot(g, n))), (h * h) / 2));
            if (len(m) > 0.05) o.face = m;
          } else o.v = add(vs, add(scale(side, 0.9), scale(n, -vn * 0.25)));
        }
      }
    }
    // Nor through another ship. (On the ground those are posts: the page sends them.)
    if (alt > B.railsFloor) {
      for (const k of BALLS) {
        const hit = s.other(add(o.r, qRotate(o.q, [0, k, 0])), R_LOW, B.id, t);
        if (!hit) continue;
        const rel = sub(o.v, hit.v);
        const vn = dot(rel, hit.n);
        o.r = add(o.r, scale(hit.n, hit.depth));
        if (vn >= 0) continue;
        if (this.bump(o, -vn)) return;
        o.v = add(
          hit.v,
          add(scale(sub(rel, scale(hit.n, vn)), 0.9), scale(hit.n, -vn * 0.25)),
        );
      }
    }
    // The ground.
    if (len(o.r) < B.radius + MAX_HEIGHT[B.id] + 50) {
      const sa = spin(B, t);
      const hit = this.around(B, atBody(B, t, o.r), norm(atBody(B, t, o.r)));
      if (hit) {
        const n = atWorld(B, t, hit.n);
        const vs = surfaceVelocity(B, o.r);
        const rel = sub(o.v, vs);
        const vn = dot(rel, n);
        o.r = add(o.r, scale(n, hit.depth));
        if (vn < 0) {
          if (this.bump(o, -vn)) return;
          o.v = add(vs, sub(rel, scale(n, vn * 1.2)));
        }
      }
      let pf = atBody(B, t, o.r);
      let d = norm(pf);
      let g = this.ground(B, pf, d);
      const tall = g.R + HALF - len(o.r);
      if (
        tall > 0.9 &&
        tall > len(sub(o.v, surfaceVelocity(B, o.r))) * h * 1.5
      ) {
        // a step in the ground too high to be under them: its side
        const up0 = norm(was);
        const vs = surfaceVelocity(B, was);
        const rel = sub(o.v, vs);
        const vu = dot(rel, up0);
        const side = sub(rel, scale(up0, vu));
        if (this.bump(o, len(side))) return;
        o.r = scale(up0, len(o.r));
        o.v = add(vs, scale(up0, vu));
        pf = atBody(B, t, o.r);
        d = norm(pf);
        g = this.ground(B, pf, d);
      }
      const low = o.mode === "tumble" ? 0.3 : HALF;
      if (len(o.r) < g.R + (g.water ? 0.05 : low)) {
        const n = atWorld(B, t, g.n);
        const vs = surfaceVelocity(B, o.r);
        const rel = sub(o.v, vs);
        const vn = dot(rel, n);
        if (vn < 0 || len(o.r) < g.R) {
          if (g.water) {
            if (loses(o, -vn / 1.2))
              return this.lose(o, `hit the water at ${(-vn).toFixed(0)} m/s`);
            if (-vn > 2) s.emit({ type: "eva", what: "splash", id: o.id });
            return this.land(o, d, g, sa);
          }
          if (this.bump(o, Math.max(-vn, len(rel) * 0.6))) return;
          if (o.mode !== "tumble" && !(o.graceT > 0 && vn > -0.5)) {
            if (-vn > 1.5) s.emit({ type: "eva", what: "land", id: o.id });
            return this.land(o, d, g, sa);
          }
          // Tumbling: bounce and slide to a stop.
          o.r = scale(norm(o.r), g.R + low);
          // (the lighter they are there, the longer they slide and roll, within reason)
          const g1 = len(gAt(o.r));
          const slow = Math.max(SCRAPES, Math.min(1, g1 / G0));
          // (skipping along, hardly on the ground at all, it is each touch that takes their speed)
          const grabs = 1 - SNAGS * (1 - Math.min(1, g1 / G0));
          const side = sub(rel, scale(n, vn));
          o.v = add(
            vs,
            add(
              scale(
                side,
                Math.max(0, 1 - 2.2 * slow * h) * (vn < -TOUCH ? grabs : 1),
              ),
              scale(n, vn < -1 ? -vn * 0.3 * Math.min(1, g1 / BOUNCES) : 0),
            ),
          );
          o.w = scale(o.w, Math.max(0, 1 - 2 * slow * h));
          o.still = len(rel) < 1 ? o.still + h : 0;
          if (o.still > settles(o)) {
            o.mode = "ground";
            o.still = 0;
            o.down = GET_UP;
            return this.land(o, d, g, sa);
          }
        }
      }
    }
    if (
      o.mode === "tumble" &&
      o.hull === false &&
      alt > B.railsFloor &&
      (o.still += h) > 2.5
    ) {
      o.mode = "free";
      o.still = 0;
    } // adrift: they steady themselves

    // Which way up. Flying, they turn with the view; falling, they get their feet under them; adrift, they keep turning.
    if (o.mode === "free" && (o.hull || wasHull))
      o.q = turnTo(o.q, stand(norm(o.r), o.face), 8 * h);
    else if (o.mode === "free" && i.face && (o.pack || !len(a))) {
      o.q = turnTo(o.q, i.face, 3 * h);
      o.w = [0, 0, 0];
    } else if (
      o.mode === "free" &&
      alt < Math.max(MAX_HEIGHT[B.id], B.atmosphere ? 20_000 : 0)
    ) {
      o.q = turnTo(o.q, stand(norm(o.r), qRotate(o.q, [0, 0, 1])), 3 * h);
      o.w = [0, 0, 0];
    } else {
      const wl = len(o.w);
      if (wl > 1e-6)
        o.q = qNorm(qmul(o.q, qAxisAngle(scale(o.w, 1 / wl), wl * h)));
    }
  }
  /** Where a line can be clipped on by them: they have hold of the ship, in orbit. */
  private clips(o: Out) {
    const s = this.ship;
    if (o.line || this.alone || !s.whole || s.body.id !== o.body) return null;
    const hold = this.input.get(o.id)?.hold;
    if (!inOrbit(s) || !(o.mode === "ladder" || (hold && !hold.land)))
      return null;
    const at = this.local(o.r);
    let best: { part: number; d: number } | null = null;
    for (const [part, h] of this.hatches) {
      const d = len(sub(h.at, at));
      if (s.fitted(part) && d < (best?.d ?? LINE / 2)) best = { part, d };
    }
    return best;
  }
  /** The line to the ship, dt s more of it: it never pulls at the ship, stops them at its end, and brings them in if they ask. */
  private tether(o: Out, i: EvaInput, dt: number) {
    const { line } = o;
    if (!line) return;
    const s = this.ship;
    const hatch = this.hatches.get(line.part);
    const lost = this.alone || !s.whole || !hatch || !s.fitted(line.part);
    if (lost || o.mode === "ground" || o.mode === "swim") {
      delete o.line;
      return;
    }
    // (one of the two has crossed into another world's reach, the other is about to)
    if (s.body.id !== o.body) return;
    if (o.mode === "ladder" || i.hold) {
      delete line.reel;
      return;
    }
    const fast = this.world(hatch.at);
    const d = sub(o.r, fast);
    const far = len(d);
    const base = this.velAt(hatch.at);
    if (far > LINE - LINE_END) {
      const n = scale(d, 1 / far);
      const rel = sub(o.v, base);
      const vn = dot(rel, n);
      const most = Math.sqrt(2 * EASE * Math.max(0, LINE - far));
      if (far >= LINE - 0.05) {
        o.r = add(fast, scale(n, Math.min(far, LINE)));
        if (vn > 0) {
          o.v = base;
          if (vn > 0.1) s.say("End of the line: reel in, or disconnect");
        }
      } else if (vn > most) o.v = sub(o.v, scale(n, vn - most));
    }
    if (!line.reel) return;
    // (their own push takes over)
    if (len(i.move) > 0.3) {
      delete line.reel;
      return;
    }
    if (!this.light || dt > 0.5) return;
    o.match = false;
    const { at, out } = exitOf(hatch.p)!;
    const to = add(at, scale(out, 0.9));
    const p = this.local(o.r);
    const left = len(sub(to, p));
    if (left < 0.3) {
      delete line.reel;
      o.v = this.velAt(p);
      return;
    }
    // Round the ship, whose length is along y, to the hatch's side of it.
    const wide = Math.hypot(to[0], to[2]) + 1;
    const [a, b] = [Math.atan2(p[2], p[0]), Math.atan2(to[2], to[0])];
    const turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
    const round = Math.hypot(p[0], p[2]) > 0.5 && Math.abs(turn) > 0.6;
    const by = a + Math.sign(turn) * 0.6;
    const next: Vec3 = round
      ? [wide * Math.cos(by), to[1], wide * Math.sin(by)]
      : to;
    const way = qRotate(s.q, norm(sub(next, p)));
    const want = add(this.velAt(p), scale(way, Math.min(REEL, 0.2 + left / 2)));
    // (it takes them up gently)
    const dv = sub(want, o.v);
    const l = len(dv);
    o.v = l <= EASE * dt ? want : add(o.v, scale(dv, (EASE * dt) / l));
  }
  /** Held by a hand to something that stands on the planet. False: it isn't by them. */
  private cling(o: Out, i: EvaInput, h: number, t: number): boolean {
    const B = BODIES[o.body];
    const { to, v } = i.hold!;
    // (o.r is of the step before, and the ground has turned since)
    if (len(sub(to, atBody(B, t - h, o.r))) > ARMS) return false;
    const hit = this.around(B, to, norm(to));
    let pf = hit ? add(to, scale(hit.n, hit.depth)) : to;
    const d = norm(pf);
    const g = this.ground(B, pf, d);
    if (!g.water && len(pf) < g.R + HALF) pf = scale(d, g.R + HALF);
    o.r = atWorld(B, t, pf);
    o.v = add(surfaceVelocity(B, o.r), atWorld(B, t, v));
    o.hull = o.match = false;
    o.w = [0, 0, 0];
    o.q = turnTo(o.q, i.face ?? stand(norm(o.r), atWorld(B, t, o.face)), 3 * h);
    return true;
  }
  /** h s more of an arm that gives: how far from `at`, where the hand would have them, they still are, and how fast that goes. */
  private give(o: Out, at: Vec3, h: number, lag: number) {
    const s = this.ship;
    let g = this.gives.get(o);
    if (!g) {
      const back = conj(s.q);
      // (o.r is of the step before)
      const x = sub(this.local(add(o.r, scale(o.v, h)), lag), at);
      const v = qRotate(back, sub(o.v, this.velAt(at)));
      const l = len(v);
      g = { x, v: l > ARM.most ? scale(v, ARM.most / l) : v };
      if (len(x) > ARMS) g = { x: [0, 0, 0], v: [0, 0, 0] };
      this.gives.set(o, g);
    }
    // (too long a step for a spring: it has settled)
    if (h > 0.05) g.x = g.v = [0, 0, 0];
    g.v = add(g.v, scale(add(scale(g.x, ARM.k), scale(g.v, ARM.c)), -h));
    g.x = add(g.x, scale(g.v, h));
    return g;
  }
  /** Held to the ship by a hand: they are where that has them, out of its hull. */
  private clasp(o: Out, i: EvaInput, h: number, lag: number, t: number) {
    const s = this.ship;
    const { to, v } = i.hold!;
    let at: Vec3 = [to[0], to[1] + s.base, to[2]];
    let by = v;
    if (!i.hold!.hand) {
      // Their arm takes them up softly. A real hand has them at once: the player's eyes go with it.
      const give = this.give(o, at, h, lag);
      at = add(at, give.x);
      by = add(v, give.v);
    }
    const hit = this.push(at, qRotate(conj(s.q), qRotate(o.q, [0, 1, 0])));
    if (hit) at = add(at, scale(hit.n, hit.depth));
    o.r = sub(this.world(at), scale(s.v, lag));
    // A hull low over the ground (a wing, a belly): their feet stay on the ground, not in it.
    const pf = atBody(s.body, t, o.r);
    const g = this.ground(s.body, pf, norm(pf));
    if (!g.water && len(o.r) < g.R + HALF) o.r = scale(norm(o.r), g.R + HALF);
    o.v = add(this.velAt(at), qRotate(s.q, by));
    o.hull = o.match = false;
    o.w = [0, 0, 0];
    if (i.face) o.q = turnTo(o.q, i.face, 3 * h);
  }
  /** Ran into something at `speed`. True if that was the end of them. */
  private bump(o: Out, speed: number): boolean {
    if (loses(o, speed)) {
      this.lose(o, `impact at ${speed.toFixed(0)} m/s`);
      return true;
    }
    if (speed > takes(TUMBLE_AT) && o.mode !== "tumble") {
      o.mode = "tumble";
      o.still = 0;
      o.hull = false;
      this.fold(o);
      const k = Math.min(9, speed * 0.6);
      o.w = [k, k * 0.3, -k * 0.5];
      this.ship.emit({ type: "eva", what: "tumble", id: o.id });
    }
    return false;
  }
  /** Why the last to be lost was: the flight of somebody on their own says it as their end. */
  lostTo = "";
  protected override lose(o: { id: string; name: string }, why: string) {
    this.lostTo = why;
    this.remove(o);
    super.lose(o, why);
  }

  snapshot(): Snapshot["crew"] {
    const s = this.ship;
    return {
      ...this.cabin.view(this.aboard.length > 1),
      way: s.way,
      mostG: this.mostG,
      auto: this.auto,
      aboard: this.aboard.filter((c) => s.fitted(c.part)),
      lifts: this.pad.liftsView,
      out: this.out.map((o): EvaSnap => {
        const near = !this.alone && s.whole && s.body.id === o.body;
        const L = o.mode === "ladder" ? this.ladderOf(o.ladder) : undefined;
        const z = L && scale(L.out, -1);
        const lift = this.lifted.get(o.id);
        return {
          id: o.id,
          body: o.body,
          r: o.r,
          v: o.v,
          q: o.q,
          mode: o.mode,
          gv: o.gv,
          ...(lift && o.mode === "ground" && { lift }),
          hull: o.hull,
          pack: o.pack,
          dv: o.dv / PACK_DV,
          jet: o.jet,
          lamp: o.lamp,
          climb: o.s,
          ...(o.down ? { down: o.down } : {}),
          ...hopShown(o),
          chute: o.chute < 0 ? 0 : Math.min(1, 0.1 + (o.chute / 2.5) ** 2),
          at:
            L && z
              ? {
                  p: sub(this.onLadder(o, L), [0, s.base, 0]),
                  q: qFromBasis(cross(L.up, z), L.up, z),
                }
              : null,
          hatch: this.nearHatch(o) !== null,
          weightless: this.weightless(o),
          ...((at) =>
            at &&
            near && {
              line: {
                at: sub(at, [0, s.base, 0]),
                long: LINE,
                ...(o.line!.reel && { reel: true as const }),
              },
            })(o.line && this.hatches.get(o.line.part)?.at),
          ...(this.clips(o) && { clip: true as const }),
          // (Not onto the desk in the radio shack.)
          ...(o.ledge && !this.pad.shackBy(o)?.inside && { ledge: true }),
          ...(o.haul && { haul: o.haul }),
          ...(this.canPuff(o) && { puff: true as const }),
          grab: !!this.canGrab(o),
          ...((f) => ({
            fix: f === "own" ? f : (f?.kind ?? null),
            fixName: f && f !== "own" ? f.name : null,
          }))(this.fixFor(o)),
          ...(o.work && { fixing: o.work.left }),
          needs: this.needs(o),
          shack: this.pad.shackBy(o),
          o2: o.o2,
          ...(o.heat && { heat: o.heat }),
          ...(o.foul && { foul: o.foul }),
          ...((u) => u > 0 && { unwell: u })(s.unwell(o)),
          air: this.air(o),
          ready: !o.used && !o.torn,
          apart: near ? len(sub(o.r, s.r)) : null,
          drift: near ? len(sub(o.v, this.velAt(this.local(o.r)))) : null,
        };
      }),
    };
  }
}
/** That world's air, this thick, at this speed is more than a suit can take. */
const sears = (b: Body, rho: number, v: number) =>
  airHeat(v, rho, 0.3, b.atmosphere?.heats) > 2.5e5;
/** Up here ship and crew fall together, so the hull is nothing to stand on. */
const inOrbit = (s: CrewShip) => len(s.r) > s.body.radius + s.body.railsFloor;
