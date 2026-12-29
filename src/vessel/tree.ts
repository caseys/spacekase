import { shareOf } from "../sim/impact";
import { comesOff, heldOn, joint } from "../sim/knock";
import { partsAboard, type Aboard } from "../sim/massItems";
import { crashOf, partDef } from "./catalog";
import type { Compiled } from "./craft";

/**
 * The part tree of a ship, for passing stress from part to part. What is laid out once for each design (Tree), and what
 * each ship has of its own, by the parts still there and what is in them (LiveTree). Parts are by their number in
 * Compiled.parts. Masses are the parts' only: fairing shells and shrouds are no part's, and are left out.
 */

/** held: a tie crosses from what hangs on it on `on`, so the ship can't break in two there (knock.ts joint). */
export const HELD_TIED = 1;
/** held: a capsule or a seat hangs on it, so it can't come off (knock.ts leaving). Whether anyone sits there is divides(). */
export const HELD_CREW = 2;

export interface Tree {
  def: Compiled;
  /** The part each is fixed to (CPart.on), -1: none. */
  parent: Int16Array;
  /**
   * The part each comes away with, -1: none. The same as `parent`, but where ties hold a part: then the nearest one
   * that it can't be reached without.
   */
  hangsOn: Int16Array;
  /** The parts in preorder of `hangsOn`: all that comes away with one is in a row, itself first. */
  order: Uint16Array;
  /** Where each is in `order`, and where the run of what comes away with it ends. */
  from: Uint16Array;
  to: Uint16Array;
  /** m/s of a blow each takes, by itself (crashOf: before difficulty, the ship's own figure and a leg that is up). */
  limit: Float32Array;
  /** HELD_TIED. */
  tied: Uint8Array;
  /** knock.ts hanging() of each part, in its order, once asked. */
  walked: number[][];
}
export interface LiveTree extends Tree {
  /** kg of the parts before each place in `order`. */
  kg: Float64Array;
  /** The share of a blow that goes on into `parent` (impact.ts shareOf: not a leg that is down, which passes as a side joint). */
  share: Float32Array;
  /** The part that heads the group each is in (-1: it is gone). */
  group: Int16Array;
  /** HELD_TIED and HELD_CREW. */
  held: Uint8Array;
  /** Which parts the above go by (2: not asked yet). */
  there: Uint8Array;
}

/** The parts that can't be reached from a part with no parent once part `cut` is taken out, and it: what comes away with it. */
function awayWith(links: number[][], roots: number[], cut: number) {
  const reached = new Uint8Array(links.length);
  reached[cut] = 1;
  const next = roots.filter((k) => k !== cut);
  for (const k of next) reached[k] = 1;
  for (const i of next)
    for (const k of links[i])
      if (!reached[k]) {
        reached[k] = 1;
        next.push(k);
      }
  reached[cut] = 0;
  return links.flatMap((_, k) => (reached[k] ? [] : [k]));
}

/** Tree.hangsOn: `parent`, but for a ship with ties. */
function hangs(def: Compiled, parent: Int16Array) {
  if (!def.ties?.length) return parent;
  const links: number[][] = def.parts.map(() => []);
  const link = (a: number, b: number) => {
    links[a].push(b);
    links[b].push(a);
  };
  parent.forEach((on, k) => on >= 0 && link(k, on));
  for (const [a, b] of def.ties) link(a, b);
  const roots = def.parts.flatMap((_, k) => (parent[k] < 0 ? [k] : []));
  const out = new Int16Array(parent.length).fill(-1);
  // (of two such runs one is inside the other or they are apart: the longest first, so the nearest is written last)
  def.parts
    .map((_, i) => ({ i, away: awayWith(links, roots, i) }))
    .sort((a, b) => b.away.length - a.away.length)
    .forEach(({ i, away }) => {
      for (const k of away) if (k !== i) out[k] = i;
    });
  return out;
}

const trees = new WeakMap<Compiled, Tree>();
/** The tree of a design, laid out the first time it is asked for. */
export function treeOf(def: Compiled): Tree {
  let t = trees.get(def);
  if (t) return t;
  const n = def.parts.length;
  const parent = Int16Array.from(def.parts, (p) => p.on ?? -1);
  const hangsOn = hangs(def, parent);
  const under: number[][] = def.parts.map(() => []);
  const next: number[] = [];
  for (let k = n - 1; k >= 0; k--)
    (hangsOn[k] < 0 ? next : under[hangsOn[k]]).push(k);
  const order = new Uint16Array(n);
  const from = new Uint16Array(n);
  for (let at = 0; next.length; at++) {
    const k = next.pop()!;
    order[at] = k;
    from[k] = at;
    next.push(...under[k]);
  }
  const to = from.map((at) => at + 1);
  for (let at = n - 1; at >= 0; at--) {
    const k = order[at];
    const on = hangsOn[k];
    if (on >= 0) to[on] = Math.max(to[on], to[k]);
  }
  t = {
    def,
    parent,
    hangsOn,
    order,
    from,
    to,
    limit: Float32Array.from(def.parts, (p) => crashOf(partDef(p.def))),
    tied: Uint8Array.from(def.parts, (_, k) =>
      heldOn(def, k) ? HELD_TIED : 0,
    ),
    walked: [],
  };
  trees.set(def, t);
  return t;
}

/** A tree for one ship, its own to keep and never another's, even of the same design. Empty until refreshTree. */
export function liveTree(def: Compiled): LiveTree {
  const n = def.parts.length;
  return {
    ...treeOf(def),
    kg: new Float64Array(n + 1),
    share: new Float32Array(n),
    group: new Int16Array(n),
    held: new Uint8Array(n),
    there: new Uint8Array(n).fill(2),
  };
}

/** The masses summed anew, and nothing else: for fuel gone. After parts are lost, refreshTree. */
export function weighTree(
  t: LiveTree,
  aboard: Aboard,
  fitted: (i: number) => boolean,
) {
  const kg = new Float64Array(t.order.length);
  for (const x of partsAboard(t.def, aboard, fitted)) kg[x.part] = x.at.m;
  for (let at = 0; at < t.order.length; at++)
    t.kg[at + 1] = t.kg[at] + kg[t.order[at]];
}

/**
 * The masses, and, if which parts are there is not as it was, the shares, groups and what holds. Ask after staging or
 * breaking. A group is what knock.ts leaving() lets come off, or a length of the stack above a joint(), less the groups
 * inside it.
 */
export function refreshTree(
  t: LiveTree,
  aboard: Aboard,
  fitted: (i: number) => boolean,
) {
  weighTree(t, aboard, fitted);
  const { def } = t;
  let same = true;
  for (let k = 0; k < t.there.length; k++) {
    const there = fitted(k) ? 1 : 0;
    if (t.there[k] !== there) same = false;
    t.there[k] = there;
  }
  if (same) return;
  const crew = new Uint16Array(t.order.length + 1);
  t.order.forEach((k, at) => {
    const d = partDef(def.parts[k].def);
    crew[at + 1] =
      crew[at] + (t.there[k] && (d.crew || d.kind === "pod") ? 1 : 0);
  });
  for (let k = 0; k < t.there.length; k++)
    t.held[k] = t.tied[k] | (crew[t.to[k]] > crew[t.from[k]] ? HELD_CREW : 0);
  // (what ties hold is in `tied` already: joint() is asked without them, or it walks the ship over for every part)
  const untied = { ...def, ties: undefined };
  for (const k of t.order) {
    const on = t.hangsOn[k];
    // (parents come first in `order`, so theirs is set)
    const head = on < 0 ? -1 : t.group[on];
    // (leaving(), by what is laid out here: its own walk through ties is dear)
    const off = () =>
      def.parts[k].on !== undefined &&
      !(t.held[k] & HELD_CREW) &&
      comesOff(def, k, fitted);
    const cut = () => (!t.tied[k] && joint(untied, k, fitted) === k) || off();
    t.group[k] = !t.there[k] ? -1 : head < 0 || cut() ? k : head;
    t.share[k] = t.there[k] ? shareOf({ def, fitted }, k) : 0;
  }
}

/**
 * Part i and all that comes away with it, gone ones too: what knock.ts hanging() gives, i first, but not in its
 * order. It goes by `hangsOn`, not `parent`: with ties, a part need not be in the range of its parentOf().
 */
export const rangeOf = (t: Tree, i: number) =>
  t.order.subarray(t.from[i], t.to[i]);
/** Part x is in rangeOf(i): it is i, or comes away with it. */
export const inRangeOf = (t: Tree, i: number, x: number) =>
  t.from[x] >= t.from[i] && t.from[x] < t.to[i];
/** What i is fixed to, where a blow goes on to. Not containment: see rangeOf (ranges and groups go by `hangsOn`). */
export const parentOf = (t: Tree, i: number) => t.parent[i];
export const limitOfPart = (t: Tree, i: number) => t.limit[i];
/** kg of part i itself, and of it and all that comes away with it. */
export const massOf = (t: LiveTree, i: number) =>
  t.kg[t.from[i] + 1] - t.kg[t.from[i]];
export const hungMass = (t: LiveTree, i: number) =>
  t.kg[t.to[i]] - t.kg[t.from[i]];
export const passShare = (t: LiveTree, i: number) => t.share[i];
export const groupOf = (t: LiveTree, i: number) => t.group[i];
export const heldAt = (t: LiveTree, i: number) => t.held[i];
