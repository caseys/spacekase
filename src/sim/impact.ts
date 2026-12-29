import { partDef, stacks } from "../vessel/catalog";
import { shapeOf } from "./hull";
import type { Vec3 } from "./vec";
import { groupOf, liveTree, massOf, refreshTree } from "../vessel/tree";
import type { Compiled } from "../vessel/craft";
import type { Level } from "./bodies";
import { difficulty } from "./difficulty";
import { blow, leaving, OneBlow, strike, type Blow } from "./knock";
import { bursts } from "./boom";
import { partsAboard, type Aboard } from "./massItems";
import {
  add,
  advance,
  BLAST,
  clearStress,
  GEAR,
  IMPACT,
  sizePart,
  sizeStress,
  spill,
  stressOf,
  TICK,
  type Stress,
} from "./stress";
import { ONE_BLOW } from "./limits";

/**
 * What a hard blow makes of a ship's part or a loose piece (collide-everything-plan.md, sections 2 and 3). Pure
 * functions, so the chain of section 3 can be added here beside them.
 */

/** A blow on one side of a contact, whoever struck: another ship, a loose piece, a fixed wall or a blast. */
export interface Hit {
  /** The part of the struck one (-1: a cover). */
  part: number;
  /** m/s closing at the contact (0: the struck one is immovable and takes nothing). */
  u: number;
  /** The effective mass at the contact, kg (a blast: the struck one's own). */
  mu: number;
  /** The struck one's whole mass, kg. */
  m: number;
  /** J of the contact's energy that comes to this side. */
  J: number;
  /** m/s of that by the whole mass, √(2J/m), never above u: what `blow()` takes. */
  speed: number;
  /** m/s the part struck is judged at, at most (hitOn; none: u). */
  top?: number;
  /** Which contact it is: within one blow, the same one again counts only what is more. */
  from: string;
  /** Of J, what the other part's wreck brought with it: out of the other ship's budget, not this one's. */
  carried?: number;
  /** A blast's (blasted): u is the speed the part is judged at, J its group's own. */
  blast?: true;
  /** Set by whoever judges it: m/s of the closing speed that the part struck took in giving way. */
  gave?: number;
}
/** What the solver hands the flown ship (Meeting.struck). name: what ran into it; quiet: debris, whose bumps go unsaid. False: that was the end of it. */
export type Struck = (hit: Hit, name: string, quiet?: boolean) => boolean;
/** The struck ship, as far as a blow cares. */
export interface Target {
  def: Compiled;
  stage: number;
  /** Its legs are down. */
  gear: boolean;
  fitted: (i: number) => boolean;
  /** What is in it. */
  aboard: Aboard;
  /** The parts its crew are in, one for each. */
  seats: readonly number[];
}
/** One thing a blow does: to this part, as of this speed against the safe one. */
export interface Verdict {
  what: Blow;
  /** (split: it parts at this one's joint) */
  part: number;
  speed: number;
  safe: number;
}

/**
 * What one side of a contact can do with its energy. K: its stiffness, J (what it takes); most: J that destroys it;
 * moves: the share of its ship's mass that goes where it goes (itself and what hangs on it; the airframe: all of it).
 */
export interface Strength {
  K: number;
  most: number;
  moves: number;
  /** kg of it that goes where the part goes (none: what cannot be moved). */
  kg?: number;
}
/** A wall, or what cannot be moved: it does not give. */
export const RIGID: Strength = { K: Infinity, most: Infinity, moves: 1 };

/**
 * A contact of u m/s through mu kg (of the two whole bodies), on part of body b. Its energy, ½·mu·u², is shared by the
 * two parts that meet as two springs pressed by one force: the softer takes more. But a part takes no more than destroys
 * it: what is over goes into the other, up to what destroys that, but the wreck of a part carries no more into it than
 * that part's share of the collision (moves × E0, J, the two ships' whole). The rest stays in the collision's budget
 * (crowd.ts allows) for what meets next, behind the part destroyed. own: this part's; other: the far one's (RIGID: all of
 * it is this side's). What cannot be moved takes none. k: of the contact's energy, how much there is to give.
 */
export function hitOn(
  part: number,
  u: number,
  mu: number,
  b: { m: number; invM: number },
  own: Strength,
  other: Strength,
  from: string,
  E0: number,
  k = 1,
): Hit {
  if (!b.invM) return { part, u: 0, mu, m: b.m, J: 0, speed: 0, from };
  const E = 0.5 * Math.min(mu, b.m) * u * u * k;
  let J = E;
  let mine = E;
  if (other.K !== Infinity) {
    mine = (E * other.K) / (own.K + other.K);
    const over = Math.max(0, E - mine - other.most);
    J = Math.min(own.most, mine + Math.min(over, other.moves * E0));
  }
  // (no faster than it is stopped or thrown: against what does not give, by all of the closing speed; between two, by the
  // other's share of their masses, so that two alike head-on are each as into a wall at their own speed. Never less than
  // the whole ship's energy says.)
  const kg = own.kg ?? b.m;
  const top = Math.max(
    Math.sqrt((2 * J) / b.m),
    u / (1 + kg / (other.kg ?? Infinity)),
  );
  // (where that is short of destroying it, it takes no more than that speed brings: the ledger of the crash goes by J,
  // and would count it as destroyed)
  const reach = 0.5 * kg * top ** 2;
  if (reach < own.most) J = Math.min(J, reach);
  const carried = other.K === Infinity ? 0 : Math.max(0, J - mine);
  const speed = Math.sqrt((2 * J) / b.m);
  return { part, u, mu, m: b.m, J, carried, speed, from, top };
}

/**
 * What a blast does to a ship of m kg: a blow on each group of its part tree (tree.ts: what can come off, a length of
 * the stack), on the part of it nearest the blast, nearest first. `part`, the nearest of all, and its group have `speed`,
 * what the ship is struck by; another group what `past` says the blast has so many m farther out, never more than
 * `speed`. Each is judged at that and given the energy of its own mass at it: all together never more than the whole
 * ship's at `speed`. far: m from the blast to each part that is on. Only the first carries the speed the ship is told
 * and jolted by.
 */
export function blasted(
  ship: Target,
  m: number,
  part: number,
  far: ReadonlyMap<number, number>,
  pts: ReadonlyMap<number, Vec3[]>,
  speed: number,
  past: (d: number) => number,
  from: string,
): Hit[] {
  const { def, fitted, aboard } = ship;
  const tree = liveTree(def);
  refreshTree(tree, aboard, fitted);
  const kg = new Map<number, number>();
  const near = new Map<number, number>();
  for (let i = 0; i < def.parts.length; i++) {
    if (!fitted(i)) continue;
    const g = groupOf(tree, i);
    kg.set(g, (kg.get(g) ?? 0) + massOf(tree, i));
    const d = far.get(i);
    const was = near.get(g);
    if (d !== undefined && (was === undefined || d < far.get(was)!))
      near.set(g, i);
  }
  const own = part < 0 ? -1 : groupOf(tree, part);
  const first = far.get(part) ?? 0;
  // (the blast's energy on the ship, shared by what each group shows it: its bounding radius squared over its distance
  // squared, no nearer than that radius)
  const E = 0.5 * m * speed * speed;
  const met = [...near]
    .map(([g, i]) => {
      const at = g === own ? speed : Math.min(speed, past(far.get(i)! - first));
      const all = [...pts].flatMap(([k, p]) =>
        fitted(k) && groupOf(tree, k) === g ? p : [],
      );
      const { r } = shapeOf(i, all);
      const w = r ? (r / Math.max(r, far.get(i)!)) ** 2 : 0;
      return { g, i: g === own ? part : i, at, w };
    })
    .filter((x) => x.at > 0)
    .sort((a, b) => +(b.g === own) - +(a.g === own) || far.get(a.i)! - far.get(b.i)!);
  const sum = met.reduce((t, x) => t + x.w, 0);
  return met.map(({ g, i, at, w }) => {
    const J = (E * w) / (sum || 1);
    const u = Math.min(at, Math.sqrt((2 * J) / Math.max(1, kg.get(g) ?? 0)));
    const jolt = g === own ? speed : 0;
    const f = `${from} ${g}`;
    return { part: i, u, mu: m, m, J, speed: jolt, from: f, blast: true };
  });
}

/** A part a ship has met in a crash: the most any contact of it has given that part, and what destroys it. */
export interface Met {
  hit: Hit;
  most: number;
}
/**
 * A crash is over. Only where a part it met took all that destroys it has anything been held back; then `left` J of a ship's own budget (its share of the collision, by the other's mass; all of it
 * against what does not give) has been dealt to none of its parts: it goes on into the parts it has met that are still
 * on, in the order met, each up to what destroys it. And where that is more than all its parts that are still on take, the
 * ship is lost whole: the airframe is struck with what destroys it, met or not. Each yields the contact to strike it with
 * anew (its J: all the part has had), and what that adds. m: the ship's kg.
 */
export function* leftover(
  met: Iterable<Met>,
  left: number,
  m: number,
  ship: Target,
  at?: Level,
) {
  const { def, fitted: on } = ship;
  const all = [...met];
  // (no cap bound: each contact was dealt in full, and nothing is left to hand on)
  if (!all.some((p) => p.hit.J >= p.most * (1 - 1e-9))) return;
  for (const p of all) {
    const { part } = p.hit;
    const J = Math.min(p.most, p.hit.J + left);
    if ((part >= 0 && !on(part)) || !(J > p.hit.J)) continue;
    const added = J - p.hit.J;
    left -= added;
    // (what is left of the crash goes in by its energy: the contact's own cap on the speed is past)
    p.hit = { ...p.hit, J, speed: Math.sqrt((2 * J) / m), top: p.hit.u };
    yield { hit: p.hit, added };
  }
  // (two that are through each other in one step meet nothing more: what stands behind is never touched)
  let rest = 0;
  let end: { part: number; most: number; had: number } | undefined;
  for (let i = 0; i < def.parts.length; i++) {
    if (!on(i)) continue;
    const { most } = strengthOf(ship, i, m, at);
    const had = Math.min(most, all.find((p) => p.hit.part === i)?.hit.J ?? 0);
    rest += most - had;
    if (!leaving(def, i, on)) end ??= { part: i, most, had };
  }
  if (!end || !(left > rest)) return;
  const { part, most: J, had } = end;
  const speed = Math.sqrt((2 * J) / m);
  const hit = { ...all[0].hit, part, J, speed, top: all[0].hit.u };
  yield { hit, added: J - had };
}

/** What part i and what hangs on it weigh, of a ship of m kg; the airframe (and a cover) is the whole ship. */
function hung(ship: Target, i: number, m: number) {
  const { def, fitted } = ship;
  const parts = leaving(def, i, fitted);
  if (!parts) return m;
  const kg = partsAboard(def, ship.aboard, fitted).reduce(
    (sum, x) => sum + (parts.includes(x.part) ? x.at.m : 0),
    0,
  );
  return Math.min(m, Math.max(1, kg));
}

/**
 * The struck part's strength. K: as stress.ts sizes it, ½·kg·safe² (a leg that is down bears the whole ship). most: what
 * takes it to the top of its ladder, as strike() judges it (comes()): off for what can come off; for the airframe, gone
 * (a tank with something in it goes up sooner). m: the ship's kg.
 */
export function strengthOf(
  ship: Target,
  part: number,
  m: number,
  at?: Level,
): Strength {
  const { def, stage, gear, fitted, aboard } = ship;
  const d = part >= 0 ? partDef(def.parts[part].def) : null;
  const { safe } = blow(def, stage, part, 0, gear, fitted, [], at);
  const { bends, folds, sheds, parts } = difficulty(at).steps;
  const kg = hung(ship, part, m);
  const off = !!leaving(def, part, fitted);
  const top = off
    ? d!.fin
      ? bends
      : folds
    : bursts(def, aboard.prop, part, Infinity, safe, at)
      ? sheds
      : parts;
  const leg = gear && d?.kind === "leg";
  return {
    K: 0.5 * (leg ? m : kg) * safe * safe,
    moves: kg / m,
    kg,
    // (a shade over: a rung is passed, not reached)
    most: 0.5 * kg * (top * safe) ** 2 * (1 + 1e-9),
  };
}

/**
 * The share of a blow's energy, past what breaking the part off took, that goes on into what it is fixed to. On the
 * side (a wing, a panel) the joint gives and little gets through; an end part on the axis is pushed into the stack and
 * passes more. Each brace on it carries some round the joint, up to the most a joint of that kind can.
 */
export const SHARE_SIDE = 0.3;
const SHARE_END = 0.6;
const SHARE_BRACE = 0.1;
const SHARE_MOST = 0.8;
export function shareOf(
  { def, fitted }: Pick<Target, "def" | "fitted">,
  i: number,
) {
  const p = def.parts[i];
  const side = !stacks(partDef(p.def)) || Math.hypot(p.pos[0], p.pos[2]) > 0.1;
  const braces = def.parts.filter(
    (x, k) =>
      fitted(k) &&
      partDef(x.def).brace &&
      (x.on === i ||
        def.ties?.some(
          ([a, b]) => (a === i && b === k) || (a === k && b === i),
        )),
  ).length;
  return Math.min(
    SHARE_MOST,
    (side ? SHARE_SIDE : SHARE_END) + braces * SHARE_BRACE,
  );
}

/** A blow on a ship, as far as what it does goes. */
interface Blown {
  def: Compiled;
  prop: readonly number[];
  there: (i: number) => boolean;
  seats: readonly number[];
  flats: ReadonlySet<number>;
  broken: ReadonlySet<number>;
  at?: Level;
}
/**
 * What a blow at `speed`, safe up to `safe`, on this part does now (knock.ts), or null: nothing new. same: OneBlow's,
 * for the blow under way (own: what that part itself takes). tank: it was struck itself, so a tank there may go up
 * (what came through a joint strikes none).
 */
export function verdictOf(
  s: Blown,
  part: number,
  speed: number,
  safe: number,
  same: (what: Blow, own: number) => boolean,
  tank = true,
) {
  const r = strike(s.def, part, speed, safe, s.there, s.seats, s.at);
  if (r.what === "bump") return null;
  const burst = tank && bursts(s.def, s.prop, part, speed, safe, s.at);
  if (r.what === "destroy" || burst)
    return {
      ...r,
      what: "destroy" as const,
      ...(burst ? { burst: true as const } : {}),
    };
  if (r.what === "flat" && s.flats.has(part)) return null;
  if (r.what === "snap" && s.broken.has(part)) return null;
  // (what stands out and gives way does not spare the hull behind it: it is no step of the hull's)
  const itself =
    r.what === "flat" ||
    r.what === "snap" ||
    r.what === "fold" ||
    (r.what === "off" && r.part === part);
  const had = same(itself ? "bump" : r.what, r.safe);
  // The hull itself: a blow goes on, and only what is worse than it has done does anything more.
  return had && !itself ? null : r;
}

/** What a part is judged against, m/s (landingLimits.ts, against). */
export interface Limits {
  safe: number;
  as: number;
  own: number;
  /** Another body's blow, not the ground's: what comes off may be smashed to bits, and it is told in its own words. */
  ram?: boolean;
  /** IMPACT, GEAR or BLAST (stress.ts), of a blow that strikes. */
  kind?: number;
}
/** A blow's coming onto one part (Blows.strike). */
export interface Strike extends Limits {
  /** (-1: a cover) */
  part: number;
  /** m/s that the part is judged at. */
  v: number;
  /** m/s it came at: all of a blow together never puts in more than ½·m of the most of these, squared. */
  into: number;
  /** J that came into the part; of a wheel or a leg (GEAR), into bending it. */
  J: number;
  /** IMPACT, GEAR or BLAST (stress.ts). */
  kind: number;
  /** Sim time. */
  t: number;
  /** A blast's: the ship's kg as it struck. That blow is weighed by it to its end, whatever it has lost since. */
  m?: number;
  /** A contact's (Hit): its J is this ship's share, and goes in at once. */
  from?: string;
  /** It comes off with what is in it, so no tank goes up in the ship. */
  off?: boolean;
}
/**
 * A contact's blow on a ship, as strike() takes it. What can come off is weighed by itself and what hangs on it; the
 * airframe by the whole ship. A leg that is down is judged the same way, and takes what `blow()` lets it.
 */
export function comes(
  ship: Target,
  hit: Hit,
  t: number,
  at?: Level,
): Strike {
  const { def, stage, gear, fitted } = ship;
  const { part, u } = hit;
  const parts = leaving(def, part, fitted);
  const kg = hung(ship, part, hit.m);
  const top = hit.top ?? u;
  const v = !u ? 0 : hit.blast ? u : Math.min(top, Math.sqrt((2 * hit.J) / kg));
  const { safe } = blow(def, stage, part, 0, gear, fitted, [], at);
  // (what it gives way at: no more of the contact's closing speed than that is felt by either)
  const { bends, folds } = difficulty(at).steps;
  const gives =
    parts && (partDef(def.parts[part].def).fin ? bends : folds) * safe;
  const own = gives ? Math.min(u, gives * Math.sqrt(kg / hit.mu)) : u;
  const { J, from } = hit;
  const lim = { safe, as: safe, own, ram: true };
  // (a blast bursts no tank past the part nearest it, as none through a joint)
  const off = !!parts || (!!hit.blast && !hit.speed);
  const kind = hit.blast ? BLAST : IMPACT;
  const weighed = hit.blast && { m: hit.m };
  return { part, v, into: u, J, kind, t, from, off, ...weighed, ...lim };
}

/** A ship as its blows go, flown (wear.ts) or not (crowd.ts). */
export interface Stricken {
  /** The ship as stress.ts sizes it, its mass, and what of it changes that. */
  sizing: () => [Target, number, string];
  /**
   * What a blow at v m/s on this part does, done (tank: it was struck itself). m/s that took out of it; null: the ship
   * holds; Infinity: that was the end of it.
   */
  judge: (part: number, v: number, as: Limits, tank: boolean) => number | null;
  /** A part with others on it has gone past bending. */
  jar: (part: number) => void;
}

/**
 * The same parts, joined the same way, as far as stress goes. A copy of a ship (each `near` message brings an unflown one
 * a new one) is no other ship; this is asked once for each copy, and only under a blow.
 */
const sameParts = (a: Compiled, b: Compiled) =>
  a.parts.length === b.parts.length &&
  a.parts.every((p, i) => {
    const q = b.parts[i];
    return p.def === q.def && p.on === q.on && p.seg === q.seg;
  }) &&
  String(a.ties) === String(b.ties);

/**
 * Every blow on one ship, and the stress of it (stress.ts) that goes on from the parts struck over sim time. strike():
 * the struck part's own verdict is given at once; pass(), when the step is over, puts into the ship what was struck in
 * it; step() takes it on. A ship nothing has struck costs nothing.
 */
export class Blows {
  constructor(private readonly at?: Level) {}
  private s?: Stress;
  private layout = "";
  /** J of each part that a verdict has been given on, and how far the jarred ring has been read. */
  private judged = new Float64Array(0);
  private read = 0;
  /** J that each source has put in during this blow, all of them together, and the blow's hardest, m/s. */
  // (keyed by part: two bodies hitting one part would count as one source)
  private had = new Map<number | string, number>();
  private used = 0;
  private fast = 0;
  /** A contact is in this blow. */
  private rammed = false;
  /** kg that a blow with a blast in it is weighed by: flown or not, the same (only the flown's mass follows its losses). */
  private weighed?: number;
  /** When the blow was last added to. */
  t = -Infinity;
  /** Of the step under way: the parts struck, the wheels and legs bent (J), and the hardest it came, m/s. */
  private hits = new Map<number, { J: number; v: number }>();
  private bent = new Map<number, number>();
  private into = 0;
  /** J that each bent wheel or leg has passed to its mount in this blow. */
  private mounts = new Map<number, { on: number; E: number }>();

  get busy() {
    return !!this.s?.n;
  }
  clear() {
    if (this.s) clearStress(this.s);
    this.judged.fill(0);
    this.read = 0;
    this.drop();
    this.fresh();
    this.t = -Infinity;
  }
  /** A new blow: what has been put in counts from here. */
  private fresh() {
    this.had.clear();
    this.mounts.clear();
    this.used = this.fast = 0;
    this.rammed = false;
    this.weighed = undefined;
  }
  /** What was struck in this step goes nowhere. */
  drop() {
    this.hits.clear();
    this.bent.clear();
    this.into = 0;
  }
  /**
   * The one way a blow comes onto a part: its verdict now, on the speed it is judged at. A wheel or a leg that is bent
   * passes its joint's share to what it is fixed to, which is judged as it arrives, on all that has come to it in this
   * blow. A contact's J is split already, and goes into the part here; the ground's waits for pass(). Returns what the
   * ship's judge() said of the part struck (Infinity too if the mount was the end of it).
   */
  strike(ship: Stricken, hit: Strike): number | null {
    // (sized before it is judged: what has come off is sized no more, and would pass nothing on)
    const of = hit.from === undefined ? null : ship.sizing();
    const stress = of && this.sized(...of, hit.m);
    const got = ship.judge(hit.part, hit.v, hit, !hit.off);
    if (!(hit.v > hit.safe) || got === Infinity) return got;
    if (!(hit.t - this.t < ONE_BLOW && hit.t >= this.t)) this.fresh();
    this.t = hit.t;
    // (only a blast has one)
    this.weighed = hit.m;
    this.into = Math.max(this.into, hit.into);
    const { part, J } = hit;
    if (stress) {
      this.rammed = true;
      // (a cover passes nothing on)
      if (part >= 0)
        this.put(
          stress,
          hit.m ?? of[1],
          hit.from!,
          part,
          J,
          hit.into,
          hit.kind,
        );
      return got;
    }
    if (hit.kind !== GEAR) {
      // (a cover passes nothing on)
      if (part >= 0 && J > (this.hits.get(part)?.J ?? -1))
        this.hits.set(part, { J, v: Math.min(hit.v, hit.into) });
      return got;
    }
    if (!(J > 0)) return got;
    const [target, m] = ship.sizing();
    const { def, stage, gear, fitted } = target;
    const on = def.parts[part].on ?? -1;
    if (on < 0) return got;
    this.bent.set(part, J);
    const E = J * shareOf(target, part);
    this.mounts.set(part, {
      on,
      E: Math.max(E, this.mounts.get(part)?.E ?? 0),
    });
    let all = 0;
    for (const x of this.mounts.values()) if (x.on === on) all += x.E;
    const v = Math.sqrt((2 * all) / m);
    const { safe } = blow(def, stage, on, v, gear, fitted, [], this.at);
    const mount = ship.judge(on, v, { safe, as: safe, own: safe }, true);
    return mount === Infinity ? Infinity : got;
  }
  /**
   * The step is over: what was struck in it goes into the ship (before what has come off is gone). Those the ground
   * struck had the ship's whole energy each, and share it.
   */
  pass(ship: Stricken) {
    if (this.hits.size || this.bent.size) {
      const [target, m, layout] = ship.sizing();
      const s = this.sized(target, m, layout);
      // (only the ground's: a contact's J comes already split, and is in already)
      for (const [i, { J, v }] of this.hits)
        this.put(s, m, i, i, J / this.hits.size, v, IMPACT);
      for (const [leg, J] of this.bent) {
        const on = target.def.parts[leg].on!;
        const E = J * shareOf(target, leg);
        this.put(s, m, -1 - leg, on, E, this.into, GEAR);
      }
    }
    this.drop();
  }
  /** Sized for the ship as it is. layout: changes when parts or legs do. */
  private sized(ship: Target, m: number, layout: string, weighed?: number) {
    // (sized anew when a blast's weighing begins or ends)
    if (weighed) [m, layout] = [weighed, `${layout} blast`];
    if (this.s?.tree.def !== ship.def) {
      if (this.s && sameParts(this.s.tree.def, ship.def))
        this.s.tree.def = ship.def;
      else {
        this.s = stressOf(ship.def, this.at);
        this.judged = new Float64Array(ship.def.parts.length);
      }
    }
    const { s } = this;
    if (!s.n) {
      clearStress(s);
      this.judged.fill(0);
      this.read = 0;
    }
    if (!s.n || layout !== this.layout) sizeStress(s, ship, m);
    this.layout = layout;
    return s;
  }
  /**
   * A blow at v m/s has put E J into part i so far (from: which contact it is; a source counts only what is more than it
   * had). All of them together never put in more than the ship had, ½·m·v².
   */
  private put(
    s: Stress,
    m: number,
    from: number | string,
    i: number,
    E: number,
    v: number,
    kind: number,
  ) {
    this.fast = Math.max(this.fast, v);
    const was = this.had.get(from) ?? 0;
    const more = Math.min(E - was, 0.5 * m * this.fast ** 2 - this.used);
    if (!(more > 0) || !s.lim[i]) return;
    this.had.set(from, was + more);
    this.used += more;
    // (one that can come off keeps what that takes; the airframe is the end of the line, and takes it all)
    if (s.give[i] < Infinity) spill(s, i, was + more, kind, was);
    else {
      add(s, i, more, kind);
      s.broke[i] = 1;
      this.judged[i] = s.E[i];
    }
  }
  /** h s of sim time go by: each part that now holds more than it takes is judged. */
  step(h: number, ship: Stricken) {
    const s = this.s;
    for (let left = h; s?.n && left > 1e-12; left -= TICK) {
      const tick = s.tick;
      advance(s, Math.min(left, TICK));
      if (s.tick === tick) continue;
      this.sized(...ship.sizing(), this.weighed);
      for (; this.read < s.nJarred; this.read++)
        ship.jar(s.jarred[this.read % s.jarred.length]);
      for (const i of [...s.active.subarray(0, s.n)]) {
        const E = s.E[i];
        if (!s.lim[i] || E <= s.lim[i] || E <= this.judged[i]) continue;
        this.judged[i] = E;
        const { def, stage, gear, fitted } = ship.sizing()[0];
        if (!fitted(i)) continue;
        const v = Math.min(this.fast, s.safe[i] * Math.sqrt(E / s.lim[i]));
        const { safe } = blow(def, stage, i, 0, gear, fitted, [], this.at);
        const lim = { safe, as: safe, own: safe, ram: this.rammed };
        ship.judge(i, v, lim, false);
        if (ship.sizing()[0].fitted(i)) continue;
        // (it came off: what was in it past breaking it off goes on into what it was fixed to: moved, no new blow)
        const { fed } = s;
        spill(s, i, E, s.kind[i]);
        s.fed = fed;
        s.E[i] = 0;
        this.sized(...ship.sizing(), this.weighed);
      }
    }
  }
}

/** Times a part's limit that a piece takes before it turns to chaff whole. */
export const SHATTER = 4;

/** J per kg: what a loose piece of this part takes before it is past coming off whole (½·(folds·safe)², with the safe speed `blow()` picks). */
export function limitOf(def: Compiled, stage: number, part: number): number {
  const { safe } = blow(def, stage, part, 0, false, () => true);
  return 0.5 * (difficulty().steps.folds * safe) ** 2;
}

/** A blow of `perKg` J per kg of the piece (½·speed², the speed weighed by the masses as `blow()` takes it) is past the shatter level. */
export const shatters = (perKg: number, limit: number) =>
  perKg > SHATTER * limit;

/** What settle() says a ship has come to: what is off it, and whether that was the end of it. */
export interface Settled {
  lost: number[];
  broken: number[];
  flats: number[];
  gone: boolean;
  /** It is to part at this one's joint. */
  split?: number;
}
/**
 * What these contacts, one blow, make of a ship, gone through to the end: by strike() and the ticks, as the live game has
 * it, but with no flight, ship or worker, so that the server can ask. level: the world's. left: J of the ship's own
 * budget that its contacts have not dealt (leftover). What a jarred ring breaks (wear.ts jarOnce) is not here: it takes
 * nothing off.
 */
export function settle(
  target: Target,
  hits: readonly Hit[],
  at: Level,
  left = 0,
): Settled {
  const { def, seats, aboard } = target;
  const lost = new Set<number>();
  const broken = new Set<number>();
  const flats = new Set<number>();
  const one = new OneBlow();
  const out: Settled = { lost: [], broken: [], flats: [], gone: false };
  const fitted = (i: number) => target.fitted(i) && !lost.has(i);
  const ship: Stricken = {
    sizing: () => [{ ...target, fitted }, hits[0].m, String(lost.size)],
    judge: (part, v, { as, own }, tank) => {
      if (out.gone) return null;
      const prop = aboard.prop;
      const s = { def, prop, there: fitted, seats, flats, broken, at };
      const r = verdictOf(s, part, v, as, (w) => one.same(0, w), tank);
      if (!r) return null;
      if (r.what === "destroy") {
        out.gone = true;
        return Infinity;
      }
      if (r.what === "off") {
        for (const i of leaving(def, r.part, fitted) ?? [r.part])
          if (i >= 0) lost.add(i);
        if (!def.parts.some((_, i) => fitted(i))) out.gone = true;
      } else if (r.what === "flat") flats.add(part);
      else if (r.what === "snap") broken.add(part);
      else if (r.what === "fold") broken.add(part);
      else if (r.what === "split") out.split ??= r.part;
      if (out.gone) return Infinity;
      const gives = r.what === "off" || r.what === "fold";
      return gives && r.part === part ? own : null;
    },
    jar() {},
  };
  const blows = new Blows(at);
  const met = new Map<number, Met>();
  const strike = (hit: Hit) =>
    blows.strike(ship, comes(ship.sizing()[0], hit, 0, at));
  for (const hit of hits) {
    if (out.gone) break;
    // (a blast's groups: one struck before may have taken this one with it)
    if (hit.blast && hit.part >= 0 && !fitted(hit.part)) continue;
    if (!hit.blast && !(hit.J <= (met.get(hit.part)?.hit.J ?? -1))) {
      const { most } = strengthOf(ship.sizing()[0], hit.part, hit.m, at);
      met.set(hit.part, { hit, most: met.get(hit.part)?.most ?? most });
    }
    strike(hit);
  }
  const still = { ...target, fitted };
  const more = leftover(met.values(), left, hits[0]?.m ?? 0, still, at);
  for (const { hit } of more) {
    if (out.gone) break;
    strike(hit);
  }
  blows.step(ONE_BLOW, ship);
  out.lost = [...lost];
  out.broken = [...broken];
  out.flats = [...flats];
  return out;
}
