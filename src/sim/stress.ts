import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import {
  HELD_CREW,
  heldAt,
  hungMass,
  liveTree,
  passShare,
  refreshTree,
  type LiveTree,
} from "../vessel/tree";
import type { Level } from "./bodies";
import { difficulty } from "./difficulty";
import { SHARE_SIDE, type Target } from "./impact";
import { blow, comesOff } from "./knock";
import { ONE_BLOW } from "./limits";

/**
 * The stress in a ship's parts, moved as energy (J) from part to part over sim time. A part's share is what it holds
 * over what it takes, ½·kg·(safe speed)², so (speed/safe)²: difficulty().steps squared are its tiers. A part over what
 * it takes (one that broke off: what breaking it took) passes some of the rest one joint on, into its parent; what it
 * keeps fades, and what comes in adds to what is still there. No energy is made: all that was put in is in the parts or
 * in `absorbed`. A tick allocates nothing.
 */

/** What put the energy in: bits of Stress.kind. */
export const IMPACT = 1;
export const BLAST = 2;
export const GEAR = 4;
export const GEE = 8;
export const AIR = 16;

/** s of sim time between ticks. */
export const TICK = 0.02;
/**
 * s for a part's stress to fall to 1/e. The most a part keeps once it has passed on, folds² = 6.25 times what it takes,
 * is under QUIET after 0.41 s: inside ONE_BLOW.
 */
export const TAU = 0.1;
const FADE = Math.exp(-TICK / TAU);
/** A share under which a part is done with. */
const QUIET = 0.1;
/** Ticks after the last energy put in, after which what is left is absorbed: a cascade is over within ONE_BLOW. */
const LIFE = Math.floor(ONE_BLOW / TICK) - 1;
/** A joint that has broken passes nothing more: of what is left past that, this much gets through (a truly hard blow still does). */
const PAST = 0.02;

export interface Stress {
  tree: LiveTree;
  /** The world's level it is judged by (none: the one this game is in). */
  at?: Level;
  /** For each part, J: what it holds, the most it has held since it last became active, and what it takes (0: not sized, or gone). */
  E: Float64Array;
  peak: Float64Array;
  lim: Float64Array;
  /** J past which it comes off (Infinity: it can't), and whether it has. */
  give: Float64Array;
  broke: Uint8Array;
  /** m/s it takes, as it was sized: speed²/safe² is its share. */
  safe: Float64Array;
  /** The share of what is over that goes into its parent. */
  share: Float64Array;
  /** What put in what it holds. */
  kind: Uint8Array;
  /** The parts that hold something, and which those are. */
  active: Int16Array;
  is: Uint8Array;
  n: number;
  /** What is on its way, till the tick is done. */
  inbox: Float64Array;
  inKind: Uint8Array;
  to: Int16Array;
  nTo: number;
  /**
   * Rings, each written at its count modulo its length; a reader keeps its own place. left: parts that are done with
   * (their peak: peakOf). jarred: parts with others on them that went past bending, which jars those.
   */
  left: Int16Array;
  nLeft: number;
  jarred: Int16Array;
  nJarred: number;
  /** Ticks done, the tick that energy was last put in, s since the last tick. */
  tick: number;
  fed: number;
  time: number;
  deposited: number;
  absorbed: number;
}

export function stressOf(def: Compiled, at?: Level): Stress {
  const n = def.parts.length;
  const f = () => new Float64Array(n);
  const b = () => new Uint8Array(n);
  const k = () => new Int16Array(n);
  return {
    tree: liveTree(def),
    at,
    E: f(),
    peak: f(),
    lim: f(),
    give: f(),
    broke: b(),
    safe: f(),
    share: f(),
    kind: b(),
    active: k(),
    is: b(),
    n: 0,
    inbox: f(),
    inKind: b(),
    to: k(),
    nTo: 0,
    left: k(),
    nLeft: 0,
    jarred: k(),
    nJarred: 0,
    tick: 0,
    fed: 0,
    time: 0,
    deposited: 0,
    absorbed: 0,
  };
}

/** As new. */
export function clearStress(s: Stress) {
  for (const a of [s.E, s.peak, s.lim, s.inbox]) a.fill(0);
  for (const a of [s.broke, s.kind, s.is, s.inKind]) a.fill(0);
  s.n = s.nTo = s.nLeft = s.nJarred = 0;
  s.tick = s.fed = s.time = 0;
  s.deposited = s.absorbed = 0;
}

/** What part i takes. safe: m/s, as blow() has it; kg: what that is said of; off: it can come off. */
export function sizePart(
  s: Stress,
  i: number,
  safe: number,
  kg: number,
  off: boolean,
  share: number,
) {
  const { bends, folds } = difficulty(s.at).steps;
  const k = partDef(s.tree.def.parts[i].def).fin ? bends : folds;
  s.lim[i] = 0.5 * kg * safe * safe;
  s.give[i] = off ? k * k * s.lim[i] : Infinity;
  s.safe[i] = safe;
  s.share[i] = share;
}

/** All the parts anew: after staging or breaking, or fuel gone. m: the whole ship's kg. It allocates. */
export function sizeStress(s: Stress, ship: Target, m: number) {
  const { def, stage, gear, fitted, aboard } = ship;
  const t = s.tree;
  refreshTree(t, aboard, fitted);
  for (let i = 0; i < def.parts.length; i++) {
    if (!fitted(i)) {
      s.absorbed += s.E[i];
      s.E[i] = s.lim[i] = 0;
      continue;
    }
    const leg = gear && partDef(def.parts[i].def).kind === "leg";
    const off =
      def.parts[i].on !== undefined &&
      !(heldAt(t, i) & HELD_CREW) &&
      comesOff(def, i, fitted);
    const kg = off && !leg ? Math.min(m, Math.max(1, hungMass(t, i))) : m;
    // (asked a second time at its own figure: a frail part gives at less, and blow() says what)
    const own = blow(def, stage, i, 0, gear, fitted, [], s.at).safe;
    const { safe } = blow(def, stage, i, own, gear, fitted, [], s.at);
    sizePart(s, i, safe, kg, off, leg ? SHARE_SIDE : passShare(t, i));
  }
}

/** Part i starts to hold something: what it did before is over. */
function wake(s: Stress, i: number) {
  if (s.is[i]) return;
  s.is[i] = 1;
  s.active[s.n++] = i;
  s.peak[i] = s.broke[i] = s.kind[i] = 0;
}
/** J more in part i. */
function take(s: Stress, i: number, E: number, kind: number) {
  wake(s, i);
  const had = s.E[i];
  s.E[i] += E;
  s.kind[i] |= kind;
  if (s.E[i] > s.peak[i]) s.peak[i] = s.E[i];
  const { bends } = difficulty(s.at).steps;
  const past = bends * bends * s.lim[i];
  const t = s.tree;
  if (past && had <= past && s.E[i] > past && t.to[i] - t.from[i] > 1)
    s.jarred[s.nJarred++ % s.jarred.length] = i;
}

/** J put into part i. */
export function add(s: Stress, i: number, E: number, kind: number) {
  if (!(E > 0) || i >= s.E.length) return;
  // (at rest the clock starts with what is put in, so that a cascade goes the same whenever it comes)
  if (!s.n) s.time = s.tick = 0;
  s.deposited += E;
  if (i < 0 || !s.lim[i]) {
    s.absorbed += E;
    return;
  }
  take(s, i, E, kind);
  s.fed = s.tick;
}

/**
 * J of `e` in part i that its joint passes on: only what is past breaking it off, whether it came off or stays. A part
 * that can't come off passes what is past what it takes, but for one that was struck itself (broke), which is the end.
 */
function passed(s: Stress, i: number, e: number) {
  const eats = eatenBy(s, i);
  const left = e - eats;
  if (!(left > 0) || s.tree.parent[i] < 0) return 0;
  return Math.min(left, eats) * s.share[i] + Math.max(0, left - eats) * PAST;
}
const eatenBy = (s: Stress, i: number) =>
  s.give[i] < Infinity ? s.give[i] : s.broke[i] ? Infinity : s.lim[i];

/**
 * Part i has taken a blow of its own, E J in all, `was` of it told before: what its joint passes on goes into its
 * parent, to be gone through in the ticks to come.
 */
export function spill(s: Stress, i: number, E: number, kind: number, was = 0) {
  if (!s.lim[i]) return;
  add(s, s.tree.parent[i], passed(s, i, E) - passed(s, i, was), kind);
}

/** One part's turn in a tick: what is over goes on its way, what it keeps fades. */
function turn(s: Stress, i: number) {
  let e = s.E[i];
  if (s.tick - s.fed >= LIFE) {
    s.absorbed += e;
    s.E[i] = 0;
    return;
  }
  const eats = eatenBy(s, i);
  if (e > eats) {
    const on = s.tree.parent[i];
    const goes = passed(s, i, e);
    if (goes > 0) {
      if (!s.inbox[on]) s.to[s.nTo++] = on;
      s.inbox[on] += goes;
      s.inKind[on] |= s.kind[i];
    }
    s.absorbed += e - eats - goes;
    e = eats;
  }
  const kept = e * FADE < QUIET * s.lim[i] ? 0 : e * FADE;
  s.absorbed += e - kept;
  s.E[i] = kept;
}

/** One whole tick now, whatever the clock. */
function hop(s: Stress) {
  for (let a = 0; a < s.n; a++) turn(s, s.active[a]);
  // Every part has had its turn: those done with leave, and what was on its way comes in.
  let n = 0;
  for (let a = 0; a < s.n; a++) {
    const i = s.active[a];
    if (s.E[i] || s.inbox[i]) s.active[n++] = i;
    else {
      s.is[i] = 0;
      s.left[s.nLeft++ % s.left.length] = i;
    }
  }
  s.n = n;
  for (let a = 0; a < s.nTo; a++) {
    const i = s.to[a];
    take(s, i, s.inbox[i], s.inKind[i]);
    s.inbox[i] = s.inKind[i] = 0;
  }
  s.nTo = 0;
  s.tick++;
}

/** dt s of sim time: a tick for each 20 ms of it. Nothing held, nothing done. */
export function advance(s: Stress, dt: number) {
  if (!s.n) return;
  s.time += dt;
  while (s.time > TICK - 1e-9 && s.n) {
    s.time -= TICK;
    hop(s);
  }
}

/** The most part i has held since it last became active, as a share of what it takes. */
export const peakOf = (s: Stress, i: number) =>
  s.lim[i] ? s.peak[i] / s.lim[i] : 0;
