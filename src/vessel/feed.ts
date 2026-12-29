import { partDef, type PartDef } from "./catalog";
import {
  isGrip,
  segments,
  type AsFlown,
  type CEngine,
  type Compiled,
  type CraftPart,
} from "./craft";
import { batteryLevel } from "../sim/power";
import type { FlightSave } from "../sim/protocol";
import { docks } from "./pointSize";
import { PROPELLANTS, engineFuel, takes } from "./propellants";
import { allLocked } from "./tanks";

/** What feeding needs of a ship. */
export type Layout = Pick<Compiled, "pools" | "segments">;

/** A part that joins two stage pieces: a side decoupler, a stack decoupler, a docking port (where it is docked, as a stack decoupler's). */
const joins = (d: PartDef) =>
  d.kind === "radial" || d.kind === "decoupler" || docks(d);
/** Has this part the fuel switch (CraftPart.feeds): one that joins two pieces, unless its part fixes it open or shut, or a part that lets no fuel through but by a switch (PartDef.feed). */
export const letsThrough = (d: PartDef) =>
  joins(d) ? typeof d.feed !== "boolean" : d.feed === "switch";
/** Does fuel go through this one: as its part fixes it, else as its switch stands. */
const open = (p: CraftPart) => {
  const d = partDef(p.part);
  return joins(d) && typeof d.feed === "boolean" ? d.feed : !!p.feeds;
};
/** A docking port that keeps what is built on it from the rest of its ship's fuel until its switch is on, as a docked one does (CraftPart.valve). */
export const isValve = (p: { part: string; valve?: true }) =>
  !!p.valve && partDef(p.part).kind === "dock";
const isPort = (p: CraftPart) => partDef(p.part).kind === "dock";
/** This port and those built onto it face to face, one after the other: to fuel they are one (not across a docked joint, which has its own way: gives). */
export function portRun(p: CraftPart, all: readonly CraftPart[]) {
  const run = [p];
  for (const q of run)
    for (const x of all)
      if (
        isPort(x) &&
        !run.includes(x) &&
        ((x.parent === q.id && !x.docked) || (x.id === q.parent && !q.docked))
      )
        run.push(x);
  return run;
}
/** What hangs on a port of a run, other than the next port and a ship docked to it. */
const onPort = (p: CraftPart, all: readonly CraftPart[]) =>
  all.filter((q) => q.parent === p.id && !q.docked && !isPort(q));
const solid = (d: PartDef) => d.kind === "solid";
/** Solid motors, and nothing else that holds or burns propellant. */
const onlySolid = (ds: readonly PartDef[]) =>
  ds.some(solid) && !ds.some((d) => !solid(d) && (d.prop > 0 || !!d.engine));
/** Is there fuel to go from one of these stage pieces (its parts) into the other? A solid motor carries its own: a piece with one gives nothing, and one with nothing else takes nothing. */
export const canPass = (from: readonly PartDef[], to: readonly PartDef[]) =>
  !from.some(solid) && !onlySolid(to);
const defs = (ps: readonly CraftPart[]) => ps.map((p) => partDef(p.part));
/** All that is built onto these, they too. */
const beyond = (ps: readonly CraftPart[], all: readonly CraftPart[]) => {
  const out = [...ps];
  for (const p of out)
    out.push(...all.filter((q) => q.parent === p.id && !q.docked));
  return out;
};
/** The stage pieces this part keeps apart from what they hang from, or lets fuel out of. */
const kept = (p: CraftPart, all: readonly CraftPart[]) => {
  const run =
    isPort(p) && !p.docked ? portRun(p, all).filter((q) => !q.docked) : [p];
  return segments({ parts: all }).all.filter(
    (s) => s.cut && run.includes(s.cut),
  );
};
/** Is there no fuel that this part could let through, whatever its switch says: a solid motor on it? */
export function noneToPass(p: CraftPart, all: readonly CraftPart[]) {
  const pieces = kept(p, all);
  if (pieces.length)
    return !pieces.some((s) =>
      canPass(defs(s.parts), defs(s.parent?.parts ?? [])),
    );
  // (a port from before the switch: what is on it is in the same piece)
  return (
    isPort(p) &&
    onlySolid(
      defs(
        beyond(
          portRun(p, all).flatMap((q) => onPort(q, all)),
          all,
        ),
      ),
    )
  );
}
/** Does fuel go through this part as it is built (all: its ship)? What the menus show, and what compile() makes of it (gives). */
export function feedsAt(p: CraftPart, all: readonly CraftPart[]) {
  const d = partDef(p.part);
  if (!joins(d) && !isPort(p) && !letsThrough(d)) return open(p);
  const pieces = kept(p, all);
  return pieces.length
    ? pieces.some((s) =>
        gives(s, s.head ? all.find((q) => q.id === s.head!.parent) : null, all),
      )
    : switched(p, all) && !noneToPass(p, all);
}
/** How its switch stands. Ports face to face give one answer: shut if one of them has CraftPart.valve, until the switch of either is on. A run of ports from before that lets it through to whatever is on it. */
function switched(p: CraftPart, all: readonly CraftPart[]) {
  if (!isPort(p)) return open(p);
  const run = portRun(p, all);
  if (run.some(isValve))
    return run.some(open) && !run.some((q) => partDef(q.part).feed === false);
  return run.some((q) => open(q) || onPort(q, all).length > 0);
}
/** Uses its switch, in a design. */
export function setFeedsAt(
  p: CraftPart,
  on: boolean,
  all: readonly CraftPart[],
) {
  if (isPort(p)) p.valve = true;
  if (on) p.feeds = true;
  else for (const q of isPort(p) ? portRun(p, all) : [p]) delete q.feeds;
}
/** The port whose switch part p stands behind, with a stage piece of its own from there: p itself, or the port it is on where that is the first part of its ship. */
export function portBefore(
  p: CraftPart,
  up: CraftPart | undefined, // (what it hangs on)
  all: readonly CraftPart[],
) {
  const u = isPort(p) ? p : up;
  if (!u || !isPort(u)) return undefined;
  const run = portRun(u, all);
  if (!run.some(isValve)) return undefined;
  const top = run.find((q) => q.parent < 0 || q.docked);
  // (then one end's part is in the piece the ports are in: the first, counted from there whichever port asks)
  const first = top && portRun(top, all).find((q) => onPort(q, all).length > 0);
  if (p === u) return first !== p && onPort(p, all).length > 0 ? p : undefined;
  return u === top && onPort(u, all)[1] === p ? u : undefined;
}
/**
 * Propellant that goes through a decoupler: from the piece below it (CraftPart.feeds on the decoupler, CSegment.feeds once compiled).
 * A side decoupler's goes one way, inward: what hangs on it gives to the piece it hangs from (asparagus, a fuel line). A stack
 * decoupler's goes both ways (CSegment.both): the pieces on each side may draw each other's. An engine draws from every pool it can
 * follow such routes to that is still on, those that leave soonest first (the same from each of equals), its own stage after
 * its boosters and a later stage it reaches after its own. Only whole stages share, and a solid motor neither gives nor takes.
 */
export const gives = (
  s: {
    cut: CraftPart | null;
    parts: CraftPart[];
    parent: { parts: CraftPart[] } | null;
  },
  on: CraftPart | null | undefined, // (what the piece hangs from: a docking port's own switch counts as the other's)
  all: readonly CraftPart[],
) =>
  !!s.cut &&
  (s.cut.docked ? open(s.cut) || (!!on && open(on)) : switched(s.cut, all)) &&
  !isGrip(s.cut.docked) && // no fuel through a grabber
  (joins(partDef(s.cut.part)) || letsThrough(partDef(s.cut.part))) &&
  canPass(defs(s.parts), defs(s.parent?.parts ?? []));
/** Do two pieces with such a route draw each other's? Not through a side decoupler, nor out of a piece with a solid motor. */
export const bothWays = (side: boolean, up: readonly PartDef[]) =>
  !side && !up.some(solid);
/** Is this stage piece still on after k events? */
const pieceOn = (c: Pick<Layout, "segments">, seg: number, k: number) => {
  const d = c.segments[seg].detach;
  return d < 0 || d >= k;
};
const on = (c: Layout, pool: number, k: number) =>
  pieceOn(c, c.pools[pool].seg, k);
const leaves = (c: Layout, pool: number) => {
  const d = c.segments[c.pools[pool].seg].detach;
  return d < 0 ? Infinity : d;
};
/**
 * The stage pieces an engine in this one is fed from after k events, by how many joints away: its own, the givers into it, and
 * across two-way routes. The one way to follow fuel: what flows (reach), what fills the tanks (match.ts) and what is the wrong
 * fuel (wrongFuel) all ask it.
 */
function feeders(c: Pick<Layout, "segments">, seg: number, k: number) {
  const seen = new Map([[seg, 0]]);
  if (c.segments.some((s) => s.feeds !== undefined))
    for (const [from, far] of seen) {
      const at = c.segments[from];
      c.segments.forEach((s, i) => {
        if (seen.has(i) || !pieceOn(c, i, k)) return;
        if (s.feeds === from || (at.both && at.feeds === i))
          seen.set(i, far + 1);
      });
    }
  return seen;
}
/** The event after which an engine first lights (one in no stage: from the start). */
export const lightsAt = (e: Pick<CEngine, "stage">) => Math.max(0, e.stage + 1);
/** The stage pieces that can feed an engine when it first lights, by how many joints away. */
export const fedBy = (
  c: Pick<Layout, "segments">,
  e: Pick<CEngine, "seg" | "stage">,
) => feeders(c, e.seg, lightsAt(e));
/** The pool, and every pool of its kind still on after k events that its fuel can be drawn from. */
const reached = new WeakMap<object, Map<string, readonly number[]>>();
/** Forget what was worked out of these pools' routes (when they change: feedSwitch.ts). */
export const forget = (c: Layout) => void reached.delete(c.pools);
function reach(c: Layout, pool: number, k: number): readonly number[] {
  let m = reached.get(c.pools);
  if (!m) reached.set(c.pools, (m = new Map()));
  const key = `${k}:${pool}`;
  const hit = m.get(key);
  if (hit) return hit;
  const { seg, fuel, ship, part } = c.pools[pool];
  const all =
    ship || part !== undefined
      ? [pool]
      : [...feeders(c, seg, k).keys()].flatMap((s) =>
          c.pools.flatMap((q, i) =>
            q.seg === s && q.fuel === fuel && !q.ship ? [i] : [],
          ),
        );
  m.set(key, all);
  return all;
}
/** What an engine in this pool draws from, in turn: pools that leave together are drained together, the soonest first. */
function order(c: Layout, pool: number, k: number): number[][] {
  const r = reach(c, pool, k);
  return [...new Set(r.map((i) => leaves(c, i)))]
    .sort((x, y) => x - y)
    .map((l) => r.filter((i) => leaves(c, i) === l));
}
/** Every pool that these engines burn from, sooner or later. */
export const tapped = (
  c: Layout,
  es: readonly Pick<CEngine, "pool">[],
  k: number,
) => [...new Set(es.flatMap((e) => reach(c, e.pool, k)))];
/** The pools an engine takes from now, the same from each. */
export function drawsFrom(
  c: Compiled,
  e: Pick<CEngine, "part" | "pool" | "ship">,
  k: number,
  prop: readonly number[],
): number[] {
  if (e.ship) return []; // (it burns the ship's: the flight takes that off)
  if (partDef(c.parts[e.part].def).kind === "solid") return [e.pool]; // it burns what is in itself
  for (const g of order(c, e.pool, k)) {
    const from = g.filter((i) => prop[i] > 0);
    if (from.length) return from;
  }
  return [e.pool];
}
/** Is there anything for it to burn, its own or what it is fed? */
export const fueled = (
  c: Compiled,
  e: Pick<CEngine, "part" | "pool" | "starved" | "ship">,
  k: number,
  prop: readonly number[],
) =>
  !e.starved &&
  (!!e.ship || // (the flight and phases() know how much of the ship's there is)
    prop[e.pool] > 0 ||
    drawsFrom(c, e, k, prop).some((i) => prop[i] > 0));
/** kg in a pool below which there are only fumes: nothing to feed an engine with. */
const FUMES = 1;
/**
 * The pools that feed this engine what it doesn't burn, after k events: what its route gets to has propellant in it, and none of
 * those tanks is for a kind it takes. None: all is well, or there is nothing to feed it. In flight one that has never
 * burned its own blows up when lit (sim/engines.ts misfire); the builder marks it red (misroutes). Ships of the old rule have no
 * kinds, and a solid motor, one of the whole ship's propellant or on electricity has no tank to be wrong.
 */
export function wrongFuel(
  c: Compiled,
  e: Pick<CEngine, "part" | "seg" | "stage" | "ship" | "mode">,
  k: number,
  prop: readonly number[],
): number[] {
  const d = partDef(c.parts[e.part].def);
  if (!c.told || !d.engine || solid(d) || e.ship) return [];
  const fuel = engineFuel(d.engine, d.engine.modes?.[e.mode ?? 0]?.id);
  if (!fuel) return [];
  const now = [...feeders(c, e.seg, k).keys()].flatMap((s) =>
    c.pools.flatMap((q, i) =>
      q.seg === s && q.cap > 0 && PROPELLANTS[q.fuel]?.flow === "stage"
        ? [i]
        : [],
    ),
  );
  if (now.some((i) => takes(c.pools[i].fuel, fuel))) return [];
  return now.filter((i) => prop[i] > FUMES && !allLocked(c, i));
}
/** The engines of a design that are fed the wrong fuel when they first light, its tanks full. pools: those that do it and that no other engine of the ship burns from. */
export const misroutes = (c: Compiled) => {
  const full = c.pools.map((q) => q.cap);
  const burnt = new Set(
    c.engines.flatMap((e) =>
      e.ship || e.starved || c.pools[e.pool].fuel === "solid"
        ? []
        : tapped(c, [e], lightsAt(e)),
    ),
  );
  return c.engines.flatMap((e) => {
    const fed = wrongFuel(c, e, lightsAt(e), full);
    const pools = fed.filter((i) => !burnt.has(i));
    return fed.length ? [{ part: e.part, stage: e.stage, pools }] : [];
  });
};
/** The engines of a saved flight that have burned what they take, by part. A save from before that was kept: all of a staging that has been fired. */
export const burnedOf = (
  c: Pick<Compiled, "engines">,
  s: { burned?: number[]; stageIdx: number },
): number[] =>
  s.burned ??
  c.engines.flatMap((e) =>
    e.stage >= 0 && e.stage < s.stageIdx ? [e.part] : [],
  );
/** The thrust limits of a saved flight, by part. A solid motor's that the design has and the save (from before solids had any) hasn't: as designed, or full if it has burned. */
export const limitsOf = (
  c: Pick<Compiled, "engines">,
  s: { engLimit: [number, number][]; burned?: number[]; stageIdx: number },
): [number, number][] => {
  const said = new Set(s.engLimit.map(([i]) => i));
  const burned = burnedOf(c, s);
  return [
    ...s.engLimit,
    ...c.engines.flatMap((e): [number, number][] =>
      e.throttleable || e.limit === undefined || said.has(e.part)
        ? []
        : [[e.part, burned.includes(e.part) ? 1 : e.limit]],
    ),
  ];
};
/** No power for its electric engines when it flies on, as the sim has it (engines.ts fed): from before there were batteries, without one, or with one that is critical or flat. */
const noPower = ({ power }: FlightSave) => {
  const cap = power ? power.cap + (power.grid?.cap ?? 0) : 0;
  return !(cap > 0) || batteryLevel(power!.charge / cap, 0, power!.dead) >= 2;
};
/** How a saved ship is, for `able` (craft.ts). */
export const savedAs = (c: Compiled, s: FlightSave): AsFlown => ({
  ...s,
  off: [
    ...s.engOff,
    ...(s.broken ?? []),
    ...(s.engStarts ?? []).flatMap(([part, n, lit]) =>
      !lit && n >= (c.engines.find((e) => e.part === part)?.starts ?? Infinity)
        ? [part]
        : [],
    ),
  ],
  limits: limitsOf(c, s),
  modes: s.engMode,
  flat: noPower(s),
});
/** For each event k, what each lit engine draws from in turn (pools drained together in a group, those with only locked tanks left out), whatever is in them (for the builder).
 * @public */
export const drawPlan = (c: Compiled) =>
  Array.from({ length: c.nStages + 1 }, (_, k) =>
    c.engines
      .filter(
        (e) =>
          e.stage >= 0 &&
          e.stage < k &&
          !e.air &&
          !e.ship &&
          !e.starved &&
          on(c, e.pool, k),
      )
      .map((e) => ({
        k,
        engine: e.part,
        order:
          partDef(c.parts[e.part].def).kind === "solid"
            ? [[e.pool]]
            : order(c, e.pool, k)
                .map((g) => g.filter((i) => !allLocked(c, i)))
                .filter((g) => g.length),
      })),
  ).flat();
