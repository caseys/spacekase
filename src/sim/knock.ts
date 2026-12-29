import { crashOf, partDef, stacks, type PartDef } from "../vessel/catalog";
import {
  canBreak,
  isComputer,
  isFlimsy,
  isGear,
  isPropeller,
} from "../vessel/breaking";
import { attachedAt, type Compiled } from "../vessel/craft";
import { inRangeOf, rangeOf, treeOf } from "../vessel/tree";
import type { Level } from "./bodies";
import { difficulty, takes } from "./difficulty";
import { ONE_BLOW, SAFE_SPEED } from "./limits";

/**
 * What a blow does to a ship, whoever or whatever gave it: the ground (wear.ts, landing), a building or another ship
 * (impact.ts). It breaks in steps, by how many times the safe speed the blow is (difficulty.ts, Steps) and by what was
 * struck; the last of them, going up, only a truly hard crash comes to.
 */

/** What can come off without taking the rest along: what sits on the side, and an engine, nose cone or the like at either end. */
export function comesOff(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
) {
  const p = def.parts[i];
  const d = partDef(p.def);
  if (!stacks(d)) return true;
  if (
    def.parts.some(
      (x, k) =>
        x.on === i &&
        fitted(k) &&
        (!stacks(partDef(x.def)) ||
          Math.hypot(x.pos[0] - p.pos[0], x.pos[2] - p.pos[2]) > 0.1),
    )
  ) {
    return false; // something is fixed to its side, or to a point off its middle
  }
  if (d.crew || d.prop > 0 || d.kind === "pod" || d.kind === "solid")
    return false;
  const line = def.parts.filter(
    (x, k) =>
      k !== i &&
      fitted(k) &&
      stacks(partDef(x.def)) &&
      Math.hypot(x.pos[0] - p.pos[0], x.pos[2] - p.pos[2]) < 0.1,
  );
  return (
    line.length > 0 &&
    (line.every((x) => x.pos[1] > p.pos[1]) ||
      line.every((x) => x.pos[1] < p.pos[1]))
  );
}

/** The parts that hang on part i, and it. */
function under(def: Compiled, i: number) {
  const s = new Set([i]);
  for (let n = -1; n !== s.size;) {
    n = s.size;
    def.parts.forEach((p, k) => {
      if (p.on !== undefined && s.has(p.on)) s.add(k);
    });
  }
  return s;
}
/** hanging() in its order, worked out the first time it is asked (tree.ts keeps it). */
function walked(def: Compiled, i: number) {
  const n = def.parts.length;
  const under = rangeOf(treeOf(def), i);
  const walks = new Int32Array(n);
  // which walk through the parts finds k: a walk comes to a part only after what it is fixed to
  const walk = (k: number): number => {
    const on = def.parts[k].on!;
    return (walks[k] ||= on === i ? 1 : walk(on) + (on > k ? 1 : 0));
  };
  // (by walk, then by number: one number for both. Mostly they come in that order, and need no sorting)
  const found = new Uint32Array(under.length - 1);
  let sorted = true;
  for (let a = 0; a < found.length; a++) {
    found[a] = walk(under[a + 1]) * n + under[a + 1];
    if (a && found[a] < found[a - 1]) sorted = false;
  }
  if (!sorted) found.sort();
  const out = [i];
  for (const x of found) out.push(x % n);
  return out;
}
/**
 * What comes away with part i: what hangs on it, but for what is also joined to the rest of the ship (joins.ts), and all
 * that holds on to that. Without joins, all that hangs on it. i first, then in the order that walking through the parts,
 * over and again, would come to them. i is a part: -1 throws.
 */
export const hanging = (def: Compiled, i: number) =>
  new Set((treeOf(def).walked[i] ??= walked(def, i)));
/** Something past part i is joined to what isn't: the ship can't come apart there. */
export const heldOn = (def: Compiled, i: number) => {
  if (!def.ties?.length) return false;
  const s = under(def, i);
  return def.ties.some(([a, b]) => s.has(a) !== s.has(b));
};
/** Where a ship struck on part i would break in two: the part that comes away with all that hangs on it (-1: there is no joint there). */
export function joint(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
): number {
  const axial = (k: number) =>
    fitted(k) &&
    stacks(partDef(def.parts[k].def)) &&
    Math.hypot(def.parts[k].pos[0], def.parts[k].pos[2]) < 0.1;
  const ok = (k: number) => {
    const on = def.parts[k].on;
    return (
      on !== undefined &&
      on >= 0 &&
      axial(k) &&
      axial(on) &&
      // (without ties nothing is held, and no tree need be laid out: tree.ts asks this of a copy that has none)
      !(def.ties?.length && treeOf(def).tied[k])
    );
  };
  return i < 0
    ? -1
    : ok(i)
      ? i
      : def.parts.findIndex((p, k) => p.on === i && ok(k));
}

/** A break at joint k would leave some of the crew on each side of it. seats: the parts they are in, one for each. */
export function divides(def: Compiled, k: number, seats: readonly number[]) {
  const t = treeOf(def);
  const n = seats.filter((x) => inRangeOf(t, k, x)).length;
  return n > 0 && n < seats.length;
}

/** Part i and what would leave with it, or null: it is the airframe (it cannot come off, or somebody is in that). */
export function leaving(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
): number[] | null {
  if (i < 0 || def.parts[i].on === undefined || !comesOff(def, i, fitted))
    return null;
  const parts = [...hanging(def, i)].filter(fitted);
  const held = parts.some((k) => {
    const d = partDef(def.parts[k].def);
    return !!d.crew || d.kind === "pod";
  });
  return held ? null : parts;
}
const weigh = (def: Compiled, parts: Iterable<number>) =>
  [...parts].reduce((m, k) => m + partDef(def.parts[k].def).mass, 0);

/** The heaviest thing on the side of part i, which a jolt to that tears off first: a wing, an engine. Not what it stands on. -1: there is none. */
function loosest(def: Compiled, i: number, fitted: (i: number) => boolean) {
  let best = -1;
  let most = 0;
  def.parts.forEach((p, k) => {
    const d = partDef(p.def);
    if (p.on !== i || !fitted(k) || stacks(d) || isGear(d)) return;
    const parts = leaving(def, k, fitted);
    const m = parts ? weigh(def, parts) : 0;
    if (m > most) {
      most = m;
      best = k;
    }
  });
  return best;
}
/** Of the whole ship, what a part of it has to weigh for the ship to be in two halves, not a ship and a bit. */
const HALF = 0.15;
/** Where a ship struck on part i breaks in two, its crew together: the joint nearest to that, with a good part of the ship on either side if there is one (-1: it can't). */
export function breaksAt(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
  seats: readonly number[],
) {
  const on = def.parts.flatMap((_, k) => (fitted(k) ? [k] : []));
  const all = weigh(def, on);
  const midOf = (k: number) =>
    def.parts[k].pos[1] + partDef(def.parts[k].def).h / 2;
  const mid = on.reduce((s, k) => s + midOf(k), 0) / Math.max(1, on.length);
  const from = i < 0 ? mid : midOf(i);
  let best = -1;
  let least = Infinity;
  for (const k of on) {
    if (joint(def, k, fitted) !== k || divides(def, k, seats)) continue;
    const p = def.parts[k];
    const y = midOf(p.on!) > midOf(k) ? p.pos[1] + partDef(p.def).h : p.pos[1];
    const share = weigh(def, [...hanging(def, k)].filter(fitted)) / all;
    // (Of a part's two ends, the one towards the middle: what was struck breaks away.)
    const far =
      Math.abs(y - from) +
      0.01 * Math.abs(y - mid) +
      (Math.min(share, 1 - share) < HALF ? 100 : 0);
    if (far < least) {
      least = far;
      best = k;
    }
  }
  return best;
}

export type Blow =
  | "bump"
  /** A tyre bursts, or a leg's damper is spent. */
  | "flat"
  /** It stops working. */
  | "snap"
  | "dent"
  /** A leg or a wheel folds under the ship. */
  | "fold"
  /** The hull is pushed in: more than a dent. */
  | "crush"
  | "off"
  | "split"
  | "destroy";
/** How far down the steps each is. */
const RANK: Record<Blow, number> = {
  bump: 0,
  flat: 1,
  snap: 1,
  dent: 1,
  fold: 2,
  crush: 2,
  off: 3,
  split: 4,
  destroy: 5,
};
/** Of the hull's safe speed, what panels, dishes and a propeller take before they stop working. (All of it, in a world where ships come down softly.) */
const FRAGILE = 0.3;

/**
 * What a blow at `speed` does where part i is struck (-1: a cover), safe up to `safe`, and to which part it does it: a
 * blow on the hull may cost a wing. off: that one, and what leaving() says goes with it; split: it parts there. safe:
 * what that part itself takes.
 */
export function strike(
  def: Compiled,
  i: number,
  speed: number,
  safe: number,
  fitted: (i: number) => boolean,
  seats: readonly number[],
  at?: Level,
): { what: Blow; part: number; safe: number } {
  const is = (what: Blow, part = i) => ({ what, part, safe });
  const { soft, steps } = difficulty(at);
  const { bends, folds, sheds, parts } = steps;
  const over = speed / safe;
  const d: PartDef | null = i >= 0 ? partDef(def.parts[i].def) : null;
  const frail = !!d && (isFlimsy(d) || isPropeller(d));
  const stands = frail && !soft ? FRAGILE : 1;
  if ((frail || d?.kind === "engine") && over > stands && over <= folds)
    return { ...is("snap"), safe: safe * stands };
  if (over <= 1) return is("bump");
  const loose = !!leaving(def, i, fitted);
  if (d && loose) {
    if (isGear(d))
      return is(over <= bends ? "flat" : over <= folds ? "fold" : "off");
    if (over > folds || (d.fin && over > bends)) return is("off");
    if (canBreak(d) && !isComputer(d)) return is("snap");
  }
  if (over <= bends) return is("dent");
  if (over <= folds) return is("crush");
  if (over > parts) return is("destroy");
  const cut = over > sheds ? breaksAt(def, i, fitted, seats) : -1;
  if (cut >= 0) return is("split", cut);
  const torn = loosest(def, i, fitted);
  return torn >= 0 ? is("off", torn) : is(over > sheds ? "destroy" : "crush");
}

/** A blow goes on for a while: within it, only what is worse than it has done yet does anything more. */
export class OneBlow {
  private t = -Infinity;
  private rank = 0;
  /** This is still the last one, at t. */
  on(t: number) {
    return t - this.t < ONE_BLOW && t >= this.t;
  }
  /** It has done something in the tick that t is in. */
  now(t: number) {
    return t - this.t < 0.02 && t >= this.t;
  }
  /** It does nothing new; otherwise it is the worst yet. */
  same(t: number, what: Blow) {
    const on = this.on(t);
    const had = on ? this.rank : 0;
    this.t = t;
    this.rank = Math.max(had, RANK[what]);
    return on && RANK[what] <= had;
  }
}

/**
 * One ship running into another at `speed`, m/s: already weighed by the two masses (speed·√(mu/m), see crowd.ts), so it
 * stands for the energy the struck one takes. part: what was hit (-1: a cover). gear: its legs are down. seats: the parts
 * its crew are in, one for each. It is safe up to what the part struck takes (catalog.ts crashOf): a leg that is folded
 * as little as the hull, and nothing of a capsule on its own less than the capsule.
 */
export function blow(
  def: Compiled,
  stage: number,
  part: number,
  speed: number,
  gear: boolean,
  fitted: (i: number) => boolean,
  seats: readonly number[] = [],
  at?: Level,
): { what: Blow; part: number; safe: number } {
  const d = part >= 0 ? partDef(def.parts[part].def) : null;
  const own = !d
    ? SAFE_SPEED
    : d.kind === "leg" && !gear
      ? Math.min(crashOf(d), SAFE_SPEED)
      : crashOf(d);
  const safe = takes(Math.max(own, def.home[stage]), at);
  return strike(def, part, speed, safe, fitted, seats, at);
}
export const stillOn =
  (
    def: Compiled,
    stage: number,
    lost: ReadonlySet<number> | readonly number[],
  ) =>
  (i: number) =>
    attachedAt(def, def.parts[i].seg, stage) &&
    !("has" in lost ? lost.has(i) : lost.includes(i));
