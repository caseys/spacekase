import { difficulty } from "./difficulty";
import { canBreak } from "../vessel/breaking";
import {
  gLimit,
  partDef,
  tempLimit,
  wingLimits,
  type PartDef,
} from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import type { Surface } from "./aero";
import type { SimEvent } from "./protocol";
import { comesOff, divides, hanging, joint } from "./knock";
import { damageOf } from "./damage";
import { inRangeOf, treeOf } from "../vessel/tree";
import { len, sub, type Vec3 } from "./vec";

const GENTLY = "Turn gently while the air is thick";
/** What goes: the parts that come off, what the page is told, and the words for it (given the parts' names). */
export interface Give {
  torn: number[];
  event: SimEvent;
  text: (names: string[]) => string;
}

/**
 * What gives way first when the air is too much for a ship: the wing or fin that stands out farthest, then, with none
 * left, the joint nearest the middle of the ship, where the side load bends it most. Nothing (null): there is nothing
 * left to give, or the break would be where somebody hangs on or the ship is held to another.
 */
export function whatGivesWay(
  def: Compiled,
  fins: readonly Surface[],
  com: Vec3,
  why: string,
  fitted: (i: number) => boolean,
  docked: boolean,
  seats: readonly number[],
): Give | null {
  let part = -1;
  let most = 0;
  for (const f of fins) {
    const score = f.body || !fitted(f.i) ? 0 : len(sub(f.pos, com)) * f.area;
    // (not one that would take somebody's seat with it)
    if (score > most && !seats.some((x) => inRangeOf(treeOf(def), f.i, x))) {
      most = score;
      part = f.i;
    }
  }
  if (part >= 0)
    return {
      torn: [...hanging(def, part)],
      event: { type: "tornOff", parts: [...hanging(def, part)] },
      text: (names) => `${names.join(", ")} torn off, ${why}. ${GENTLY}`,
    };
  // Where it can break: the joints where nobody hangs on (nor, docked, anywhere). A capsule's neck gives sooner than the
  // stack, being a narrow join under a heavy end; else the joint nearest the middle, where the side load bends most.
  let cut = -1;
  let near = Infinity;
  if (!docked)
    def.parts.forEach((p, k) => {
      if (!fitted(k) || joint(def, k, fitted) !== k) return;
      if (divides(def, k, seats)) return;
      const neck = partDef(p.def).kind === "pod";
      const d = Math.abs(p.pos[1] - com[1]) * (neck ? 0.5 : 1);
      if (d < near) {
        near = d;
        cut = k;
      }
    });
  return cut < 0
    ? null
    : {
        torn: [],
        event: { type: "split", part: cut },
        text: () => `Broke apart, ${why}. ${GENTLY}`,
      };
}

/**
 * How part i gives way under g: off with all that hangs on it if it sits on the side or at an end, else the ship in two
 * at the joint by it. Null: it can't (nothing to break at, or it would throw the crew out or between them).
 */
export function gGives(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
  docked: boolean,
  seats: readonly number[],
  why = "too many g",
): Give | null {
  const p = def.parts[i];
  if (
    (p.on ?? -1) >= 0 &&
    (Math.hypot(p.pos[0], p.pos[2]) > 0.1 || comesOff(def, i, fitted))
  ) {
    const off = [...hanging(def, i)].filter(fitted); // (not what was staged off)
    if (!seats.some((x) => off.includes(x)))
      return {
        torn: off,
        event: { type: "tornOff", parts: off },
        text: (names) => `${names.join(", ")} torn off: ${why}`,
      };
  }
  const k = docked ? -1 : joint(def, i, fitted);
  return k < 0 || divides(def, k, seats)
    ? null
    : {
        torn: [],
        event: { type: "split", part: k },
        text: () => `Broke apart: ${why}`,
      };
}

/** "40° off the airflow at 30.2 kPa": q Pa of dynamic pressure, c the cosine of the angle. */
export const offAirflow = (q: number, c: number) =>
  `${((Math.acos(Math.min(1, Math.abs(c))) * 180) / Math.PI).toFixed(0)}° off the airflow at ${(q / 1000).toFixed(1)} kPa`;

/** How much of its limit the skin of the end can reach before a part that sticks out there is at its own: they heat faster. */
const EXPOSED = [0, 0.98, 0.86, 0.78, 0.7];
/** How a part that sticks out stands the heat, by what it is: 1 a parachute, 2 a wing, 3 a solar panel, 4 a small thing; 0 else. */
export const exposure = (d: PartDef, wing: boolean) =>
  d.kind === "chute"
    ? 1
    : wing
      ? 2
      : d.power?.source === "sun"
        ? 3
        : canBreak(d)
          ? 4
          : 0;

/** What a part takes on its side, K: less the more it sticks out. hull: it is a length of the ship itself. */
export function partLimit(d: PartDef, wing: boolean, hull: boolean) {
  const hot = hull ? 0 : exposure(d, wing);
  return tempLimit(d, "top") * (hot > 1 ? EXPOSED[hot] : 1);
}

/** A part mounted off the axis, where the wind on that side of the ship meets it. */
export interface AtSide {
  i: number;
  /** the quarter of the ship it is on (skin.ts) */ quarter: number;
  /** its outer edge, m from the axis, and its height up the ship */ outer: number;
  y: number;
  wing: boolean;
  /** It is a length of the hull itself, on the axis: it doesn't burn off, it burns through. */
  hull: boolean;
}
/**
 * Which of the parts at the side the wind can meet: not those behind the end that leads, which stands `radius` out at height
 * `lead`, at an angle to the airflow whose tangent is `lean`.
 */
export const inWindAt = (
  sides: readonly AtSide[],
  lead: number,
  radius: number,
  lean: number,
) => sides.filter((p) => p.outer + Math.abs(p.y - lead) * lean > radius + 0.05);
/**
 * The part to burn off the sides, whose quarters' skins are at `temps` K: of those past what they stand, the one furthest
 * past (-1: none). Each by its own limit, and the flimsier the sooner. through: the same for the hull itself, which takes the
 * hottest side's heat. strain: the worst share of a limit among them all.
 */
export function whatBurnsAtSide(
  def: Compiled,
  exposed: readonly AtSide[],
  temps: readonly number[],
  fitted: (i: number) => boolean,
) {
  const worst = { off: -1, through: -1 };
  const most = { off: 0, through: 0 };
  for (const p of exposed) {
    if (!fitted(p.i)) continue;
    const d = partDef(def.parts[p.i].def);
    const limit = partLimit(d, p.wing, p.hull);
    const temp = p.hull ? Math.max(...temps) : temps[p.quarter];
    const past = damageOf({ kind: "heat", temp, limit }).level === 3;
    const as = p.hull ? "through" : "off";
    if (past && temp / limit > most[as]) worst[as] = p.i;
    most[as] = Math.max(most[as], temp / limit);
  }
  const strain = Math.max(most.off, most.through);
  return { part: worst.off, through: worst.through, strain };
}
/**
 * The part to burn off an end whose skin is at temp K, its own limit being face K. Each part has a limit of its own (its
 * `maxTemp`, else by kind), reached sooner the more it sticks out, so they go in the order they fail: antennas, lights and
 * the like, then power, then wings and fins, and the parachute last, when the end itself is failing. The one nearest that
 * end of its kind goes first. Capsules and shields never. -1: nothing is hot enough, or nothing is left.
 */
export function whatBurns(
  def: Compiled,
  fins: readonly Surface[],
  end: "top" | "bottom",
  temp: number,
  face: number,
  fitted: (i: number) => boolean,
): number {
  // (below the lowest that any part here could take, nothing can be going: no walk through them all)
  const least = Math.min(face, leastHeat(def, end));
  if (damageOf({ kind: "heat", temp, limit: least }).level < 3) return -1;
  const sign = end === "top" ? 1 : -1;
  const wing = new Set(fins.map((f) => f.i));
  const mid =
    def.parts.reduce((a, p) => a + p.pos[1], 0) / Math.max(1, def.parts.length);
  let best = -1;
  let rank = -Infinity;
  def.parts.forEach((p, k) => {
    const d = partDef(p.def);
    if (!fitted(k) || d.kind === "shield" || d.kind === "pod") return;
    if (sign * (p.pos[1] - mid) < 0) return; // (the other end is not in the flow)
    const hot = exposure(d, wing.has(k));
    if (!hot) return;
    const own = hot === 1 ? face : tempLimit(d, end) * EXPOSED[hot];
    if (damageOf({ kind: "heat", temp, limit: own }).level < 3) return;
    const r = hot * 1000 + sign * p.pos[1];
    if (r > rank) {
      rank = r;
      best = k;
    }
  });
  return best;
}

const heats = new WeakMap<Compiled, { top?: number; bottom?: number }>();
/** The lowest a part's own limit at that end can come to, sticking out as far as a part can (whatBurns). */
function leastHeat(def: Compiled, end: "top" | "bottom") {
  let kept = heats.get(def);
  if (!kept) heats.set(def, (kept = {}));
  return (kept[end] ??=
    Math.min(...def.parts.map((p) => tempLimit(partDef(p.def), end))) *
    Math.min(...EXPOSED.slice(2)));
}

/** How much more than the hull the air at its side bears on a part, by its exposure: a chute pack, a solar panel, a small thing. */
const CATCHES = [0, 1.2, 0, 1.7, 1.35];
/**
 * What the air at the side does to the small things mounted on the windward side, as shares of what they stand (1): the
 * hull's own side load (`stress`), more for the flimsier, and less for one built for more g than its kind. What carries, a
 * booster or a tank or a leg, goes only when the hull does. folded: a panel or a dish latched against the hull bears no more
 * than the hull there; it is the open one that is flimsy.
 */
export function sideLoads(
  def: Compiled,
  exposed: readonly AtSide[],
  stress: number,
  windward: (quarter: number) => boolean,
  folded: (i: number) => boolean,
) {
  return exposed.flatMap((p) => {
    const d = partDef(def.parts[p.i].def);
    const catches = p.wing || p.hull ? 0 : CATCHES[exposure(d, false)];
    if (!catches || !windward(p.quarter)) return [];
    const tough = gLimit(d) / gLimit({ ...d, maxG: undefined });
    return [{ i: p.i, load: (stress * (folded(p.i) ? 1 : catches)) / tough }];
  });
}
/**
 * (A wing of more than 2 m² is built to carry the ship and has half as much again.) How far out the wind's push is on it, over the
 * root of its area, at which a wing or fin goes while the hull is at its limit: a usual fin (0.48) goes at three quarters of it.
 */
const FIN_REF = 0.36;
/**
 * Each wing and fin has a limit of its own: the air's side load, as the hull feels it, times how far out from its root the
 * wind's push is on it, over the root of its area: long and slim breaks sooner. Not where on the ship it sits: the root of a
 * fin bears the wind on that fin, on a long or a wide hull as on a short or a slim one.
 * Each is given a second over its limit before it goes, and the next one a second after that.
 */
export class FinLoads {
  private over = new Map<number, number>();
  private last = -Infinity;
  /** The share of its own limit on the last one to go. */
  load = 0;
  /** The part to tear off now, or -1. stress: the hull's (1 is its limit); t: sim time; more: what else the air bears on. */
  step(
    h: number,
    t: number,
    stress: number,
    fins: readonly Surface[],
    fitted: (i: number) => boolean,
    more: readonly { i: number; load: number }[] = [],
  ): number {
    let go = -1;
    const wings = fins
      .filter((f) => !f.body)
      .map((f) => ({
        i: f.i,
        load:
          (stress * f.reach) /
          Math.sqrt(Math.max(0.05, f.area)) /
          (FIN_REF * (f.area > 2 ? 1.5 : 1)),
      }));
    for (const { i, load } of [...wings, ...more]) {
      if (!fitted(i)) continue;
      const wrecked = damageOf({ kind: "air", load }).level === 3;
      const s = wrecked ? (this.over.get(i) ?? 0) + h : 0;
      this.over.set(i, s);
      if (s > 1 && (go < 0 || wrecked)) {
        go = i;
        this.load = load;
      }
    }
    if (go < 0 || t - this.last < 1) return -1;
    this.last = t;
    this.over.delete(go);
    return go;
  }
  clear() {
    this.over.clear();
  }
}
/** Share of its limits at which a wing begins to show it on the stress figure, which is full at the limit. */
const WING_NEAR = 0.6;
/** What a wing is at its limit of: the speed, or the lift. */
export interface WingStrain {
  i: number;
  /** 1 is its limit. */ load: number;
  fast: boolean;
  /** Pa, the limit that is */ limit: number;
}
/**
 * Each wing against what it takes (catalog.ts wingLimits): the push of the air it flies through, whichever way it points, past
 * which it flutters, and the lift it carries. One past its limit for a whole second goes, however far past (a gust is over sooner),
 * and the next a second after.
 */
export class WingLoads {
  /** The worst of them now. */
  worst: WingStrain | null = null;
  private over = new Map<number, number>();
  private last = -Infinity;
  /** For the stress figure: 0 until near a limit, 1 at it. */
  get strain() {
    return Math.max(0, ((this.worst?.load ?? 0) - WING_NEAR) / (1 - WING_NEAR));
  }
  /** The one to go now, if any. q: the air's push, Pa; lift: what one carries, Pa; there: it is on the ship, and in the wind. */
  step(
    h: number,
    t: number,
    q: number,
    def: Compiled,
    fins: readonly Surface[],
    lift: (f: Surface) => number,
    there: (i: number) => boolean,
  ): WingStrain | null {
    this.worst = null;
    let go: WingStrain | null = null;
    for (const f of fins) {
      const takes =
        f.body || f.end ? null : wingLimits(partDef(def.parts[f.i].def));
      if (!takes || takes.air + takes.lift === Infinity || !there(f.i))
        continue;
      const air = q / takes.air;
      const up = takes.lift < Infinity ? lift(f) / takes.lift : 0;
      const fast = air >= up;
      const load = Math.max(air, up);
      const it = { i: f.i, load, fast, limit: fast ? takes.air : takes.lift };
      if (load > (this.worst?.load ?? 0)) this.worst = it;
      const s = load > 1 ? (this.over.get(f.i) ?? 0) + h : 0;
      this.over.set(f.i, s);
      if (s > 1 && load > (go?.load ?? 0)) go = it;
    }
    if (!go || (t - this.last < 1 && t >= this.last)) return null;
    this.last = t;
    this.over.delete(go.i);
    return go;
  }
  clear() {
    this.worst = null;
    this.over.clear();
  }
}
const weakest = new WeakMap<Compiled, { g: number; limit: number }>();
/** The least g any part of it takes, in this world. */
function leastG(def: Compiled) {
  const { g } = difficulty();
  let kept = weakest.get(def);
  if (kept?.g !== g) {
    const limit = Math.min(...def.parts.map((p) => gLimit(partDef(p.def))));
    weakest.set(def, (kept = { g, limit }));
  }
  return kept.limit;
}

/** Share of its g limit at which a part is warned of and rattles. */
const G_NEAR = 0.8;
/**
 * The g on the ship against what each part takes (catalog.ts gLimit). One held over its limit for a second goes (a third
 * of that at half as much again), and the next a second after. Only parts that can give way count.
 */
export class GLoads {
  /** The worst share of a limit now, from G_NEAR up (below it: 0), and whose. */
  strain = 0;
  worst = -1;
  private over = new Map<number, number>();
  private last = -Infinity;
  /** The parts due to go now, the weakest first. t: sim time. */
  step(
    h: number,
    t: number,
    g: number,
    def: Compiled,
    can: (i: number) => boolean,
  ): number[] {
    this.strain = 0;
    this.worst = -1;
    // (too little to tell on the weakest part there is: none of them need be asked)
    if (g < G_NEAR * leastG(def)) {
      if (this.over.size) this.over = new Map();
      return [];
    }
    const held = new Map<number, number>();
    const due: number[] = [];
    def.parts.forEach((p, i) => {
      const limit = gLimit(partDef(p.def));
      if (g < G_NEAR * limit || !can(i)) return;
      if (g / limit > this.strain) {
        this.strain = g / limit;
        this.worst = i;
      }
      const { level } = damageOf({ kind: "g", g, limit });
      if (level < 2) return;
      const s = (this.over.get(i) ?? 0) + (level === 3 ? 3 * h : h);
      held.set(i, s);
      if (s > 1) due.push(i);
    });
    this.over = held;
    if (!due.length || (t - this.last < 1 && t >= this.last)) return [];
    this.last = t;
    const weak = (i: number) => gLimit(partDef(def.parts[i].def));
    return due.sort((a, b) => weak(a) - weak(b));
  }
}
