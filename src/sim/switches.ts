/**
 * What a player can set of a ship as it flies. The sim is the only one that changes any of it: an order comes in (set), it is
 * done or refused, and how things stand then goes to the page with the snapshot (report). The page keeps no copy of its own.
 * Part of a flight (flight.ts), which owns it and hands itself in as the ship.
 */
import {
  attachedAt,
  cutSeg,
  type AsFlown,
  type Compiled,
} from "../vessel/craft";
import { heads, setFeeds } from "../vessel/feedSwitch";
import { restageInto } from "../vessel/staging";
import { setFuelUse } from "../vessel/tankSwitch";
import type { Flight } from "./flight";
import type { Snapshot, Switched, Switches, ToSim } from "./protocol";

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  "engines" | "tanks" | "def" | "stageIdx" | "stageDirect" | "lost" | "say"
>;
/** The orders that set something. */
export type SwitchOrder = Extract<
  ToSim,
  {
    type:
      | "engine"
      | "engineMode"
      | "feeds"
      | "fuelUse"
      | "restage"
      | "stageAs"
      | "lights";
  }
>;
const lostOf = new WeakMap<Switches, ReadonlySet<number>>();
/** The parts that have come off otherwise than by staging. */
export function lostIn(as: Switches): ReadonlySet<number> {
  let is = lostOf.get(as);
  if (!is)
    lostOf.set(
      as,
      (is = new Set(Object.keys(as).flatMap((i) => (as[+i].lost ? [+i] : [])))),
    );
  return is;
}
type Runs = Pick<
  Snapshot,
  "switches" | "broken" | "engStarts" | "engLevel" | "power"
>;
/** Why engine i of c doesn't run, whatever power there is; "" if it does. */
const stopped = (c: Compiled, s: Runs, i: number) => {
  const { part } = c.engines[i];
  if (s.switches[part]?.off) return "Engine off";
  if (s.broken.includes(part)) return "Engine broken";
  return s.engStarts?.[i] === 0 && !s.engLevel?.[i] ? "No starts left" : "";
};
/** No power for electric engines, as the sim has it (engines.ts fed): no battery, or it is critical or flat. */
const noPower = ({ power }: Runs) =>
  !power || power.dead || (power.level ?? 0) >= 2;
/** The most starts any engine that burns at stage k has left (those switched off or broken aside): Infinity for endless, or where none is left to ask. */
export function startsLeft(c: Compiled, s: Runs, k: number): number {
  const left = c.engines.flatMap((e, i) => {
    if (e.stage < 0 || e.stage >= k || !attachedAt(c, e.seg, k)) return [];
    const why = s.switches[e.part]?.lost ? "Engine gone" : stopped(c, s, i);
    if (why === "No starts left") return [0];
    if (why) return [];
    const n = s.engStarts?.[i] ?? -1;
    return [n < 0 ? Infinity : n];
  });
  return left.length ? Math.max(...left) : Infinity;
}
/** Why it can't burn all that is in its tanks: what stops its engines, if that is one thing. */
export function notRunning(c: Compiled, s: Runs & Pick<Snapshot, "stageIdx">) {
  const whys = new Set(
    c.engines.flatMap((e, i) =>
      e.stage < 0 ||
      !attachedAt(c, e.seg, s.stageIdx) ||
      s.switches[e.part]?.lost
        ? []
        : stopped(c, s, i) || (e.watts && noPower(s) ? "No power" : []),
    ),
  );
  return whys.size === 1 ? [...whys][0] : "Engines can't burn it all";
}
/** How the ship flown is, for `able` and `inTanks` (vessel/craft.ts). c: with its engines in the modes they run in. */
export const flownAs = (
  c: Compiled,
  s: Runs &
    Pick<Snapshot, "stageIdx" | "prop" | "stores" | "mono" | "inv" | "worn">,
): AsFlown => ({
  stageIdx: s.stageIdx,
  prop: s.prop,
  stores: s.stores?.kg,
  rcsProp: s.mono,
  lost: [...lostIn(s.switches)],
  inv: s.inv,
  worn: s.worn,
  off: c.engines.flatMap(({ part }, i) => (stopped(c, s, i) ? [part] : [])),
  limits: c.engines.map(({ part }) => [part, s.switches[part]?.limit ?? 1]),
  flat: noPower(s),
});
/** Does fuel go on from the piece this part heads? */
const lets = (c: Compiled, i: number) =>
  c.segments[cutSeg(c, i)].feeds !== undefined;
/** Brings the fuel routes and tanks of a compiled ship to what they are set to. The parts that were set otherwise. */
export const fuelAs = (c: Compiled, as: Switches): number[] =>
  c.parts.flatMap((_, i) => {
    const { feeds, pri = 0, lock = false } = as[i] ?? {};
    const routed =
      feeds !== undefined && feeds !== lets(c, i) && setFeeds(c, i, feeds);
    return setFuelUse(c, i, { pri, lock }) || routed ? [i] : [];
  });
/** Is some part of it to go at another stage than this says? */
export const otherStages = (
  c: Compiled,
  at: (part: number) => number | undefined,
) => c.parts.some((p, i) => p.stage !== at(i));

const TOO_LATE = "That stage has been fired already";

export class ShipSwitches {
  constructor(private readonly ship: Ship) {}
  /** Cabin, beacons and floodlights. */
  lights = true;

  set(m: SwitchOrder) {
    const { def, engines, tanks } = this.ship;
    this.made = null;
    switch (m.type) {
      case "engine":
        return engines.setEngine(m.part, m.on, m.limit, m.least);
      case "engineMode":
        return engines.setMode(m.part, m.mode);
      case "feeds":
        if (setFeeds(def, m.part, m.on)) engines.remake();
        return;
      case "fuelUse":
        if (setFuelUse(def, m.part, m)) tanks.touch();
        return;
      case "lights":
        this.lights = m.on;
        return;
      case "restage":
        this.restage(m.craft);
        return;
      case "stageAs":
        this.stageAs(m.craft, m.at);
    }
  }
  /** New staging for the events not fired yet. One that was thought out before the last was fired, and has it elsewhere, comes too late. */
  private restage(c: Compiled) {
    const { def, stageIdx, engines } = this.ship;
    const fired = ({ stage = Infinity }: { stage?: number }) =>
      stage < stageIdx ? stage : -1;
    if (def.parts.some((p, i) => fired(p) !== fired(c.parts[i]))) {
      this.ship.say(TOO_LATE);
      return false;
    }
    restageInto(def, c);
    engines.remake();
    return true;
  }
  /** The stages as c has them and the next one fired, number `at`: if it can't be, they stay as they were. */
  private stageAs(c: Compiled, at: number) {
    const { def, engines, stageIdx } = this.ship;
    if (stageIdx !== at) return this.ship.say(TOO_LATE);
    const each = <T extends object>(list: T[]) => list.map((x) => ({ ...x }));
    const was = {
      ...def,
      parts: each(def.parts),
      segments: each(def.segments),
      engines: each(def.engines),
      chutes: each(def.chutes),
    };
    const { hotAt } = engines;
    if (!this.restage(c)) return;
    this.ship.stageDirect();
    // (a hot one is on its way: its engines first)
    if (this.ship.stageIdx !== at || engines.hotAt !== hotAt) return;
    restageInto(def, was);
    engines.remake();
  }
  /** Another page runs this ship, and says how it is set there: so it is here, whatever may be ordered. */
  follow(as: Switches, craft: Compiled) {
    const { def, engines, tanks } = this.ship;
    this.made = null;
    if (fuelAs(def, as).length) tanks.touch();
    if (otherStages(def, (i) => craft.parts[i]?.stage)) restageInto(def, craft);
    engines.remake();
    const parts = engines.engs.map((e) => e.part);
    engines.engOff = new Set(parts.filter((i) => as[i]?.off));
    engines.engLimit = new Map(parts.map((i) => [i, as[i]?.limit ?? 1]));
    engines.engLeast = new Map(parts.map((i) => [i, as[i]?.least ?? 0]));
    for (const i of parts)
      if (as[i]?.mode !== undefined) engines.setMode(i, as[i].mode);
    engines.auto = new Map(parts.map((i) => [i, !!as[i]?.auto]));
  }

  /** The last report, and what it was made from (null: something else of it was set since). */
  private made: { of: unknown[]; is: Switches } | null = null;
  /** How it is all set now: the same object for as long as nothing changes. */
  report(): Switches {
    const { lost, engines } = this.ship;
    const { engOff, engLimit, engLeast, engMode, auto } = engines;
    const of = [engOff, engLimit, engLeast, engMode, auto, lost, lost.rev];
    if (!this.made || of.some((x, i) => x !== this.made!.of[i]))
      this.made = { of, is: this.look() };
    return this.made.is;
  }
  private look(): Switches {
    const { def, engines, lost } = this.ship;
    const out: Switches = {};
    const at = (part: number): Switched => (out[part] ??= {});
    def.parts.forEach((p, i) => {
      if (p.stage !== undefined) at(i).stage = p.stage;
      if (p.pri) at(i).pri = p.pri;
      if (p.lock) at(i).lock = true;
      if (heads(def, i)) at(i).feeds = lets(def, i);
    });
    for (const e of engines.engs) {
      const { part } = e;
      if (engines.engOff.has(part)) at(part).off = true;
      const limit = engines.engLimit.get(part) ?? 1;
      if (limit < 1) at(part).limit = limit;
      const least = engines.engLeast.get(part);
      if (least) at(part).least = least;
      if (e.modes) at(part).mode = e.mode ?? 0;
      if (e.modes && engines.changes(e)) at(part).auto = true;
    }
    for (const i of lost) at(i).lost = true;
    return out;
  }
}
