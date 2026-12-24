import { facesOf } from "./pointSize";
import { joinsOf } from "./joins";
import type { Rest } from "./pose";
import type { PartAct } from "../sim/buttonRuns";
export type { PartAct };
import { airShare } from "./engineAir";
import { byKind, type Held } from "./propellants";
import { along, type Curve } from "./curve";
import { RESOURCES } from "./resources";
import { drawn, extraAt, makePools, marksOf, toldBy } from "./pools";
import { dropShip } from "./shipFuel";
import { withLocks } from "./lockedFuel";
import { G0 } from "../config";
import { add, rotY, sub, type Vec3 } from "../sim/vec";
import { earned, level, type Level } from "../sim/bodies";
import { hullDrag, outlineOf, widens, type Side } from "../sim/aero";
import { bayed, leads, piecesOf } from "./shell";
import type { ModuleStates } from "../modules/types";
import { heldIn, type Item } from "./inventory";
import { platingKg } from "./plating";
import { baseId } from "./versions";
import { blankStand, isStandId, standing } from "./standIn";
import {
  BARE_TEMP,
  engineIn,
  flatSide,
  hasPart,
  onFoot,
  portSink,
  switches,
  facing,
  folds,
  nodeOf,
  PART,
  PartDef,
  partDef,
  stacks,
  tempLimit,
  type EngineAir,
  type EngineSpec,
  type Exhaust,
  type Nozzle,
} from "./catalog";
import { drawsFrom, fueled, gives, tapped } from "./feed";

// ---- Craft: what the editor builds and saves -----------------------------------
// A tree of parts. Positions are in craft space (Y up along the vehicle axis,
// root at the origin). `node` says where a part hangs on its parent.

/** 'top', 'bottom' or 'surface', or the name of a point a part has of its own (PartDef.nodes). */
export type AttachNode = string;
export interface CraftPart {
  id: number;
  part: string; // catalog id
  parent: number; // -1 for the root
  node: AttachNode; // which of the parent's attach points it uses
  by?: AttachNode; // which of its own it hangs by, when that is not the usual (byOf)
  pos: Vec3; // its origin (bottom node), craft space
  rot: number; // rotation about Y, radians (three.js rotation.y sense)
  pitch?: number; // then tilt about its own X, radians (Euler order YXZ: rot, pitch, roll); default 0
  roll?: number; // and about its own Z
  stage: number; // firing event for engines and decouplers, -1 otherwise
  sym: number; // symmetry group id, 0 = none
  mirror?: boolean | "x"; // its symmetry group is a mirror pair (across z, belly and back; 'x': left and right), not copies turned about the axis
  paint?: string; // paint id (src/render/paints.ts); its standard look if unset
  mod?: ModuleStates; // what its modules keep (open or closed, ...), as it will launch
  inv?: Item[]; // what is packed in its locker (src/vessel/inventory.ts)
  color?: string; // beacon light colour (#rrggbb); the part's own if unset
  limit?: number; // engine thrust limit it launches with, 0..1; full if unset
  mode?: string; // engine: which of its modes it launches in (the id); the first if unset
  held?: true; // tank: what it holds was picked by hand, and matching tanks to engines leaves it (match.ts)
  plate?: 1 | 2; // command module: radiation plating, light or heavy (vessel/plating.ts); none if unset
  feeds?: boolean; // side decoupler: what hangs on it gives its propellant to what it hangs from (feed.ts)
  pri?: number; // tank: drawn before those of a lower priority (tanks.ts); 0 if unset
  lock?: true; // tank: gives nothing, and is weight (tanks.ts)
  shroud?: boolean; // stack decoupler under an upper-stage engine: false drops its interstage shroud
  ship?: number; // in ships that docked: which one it is part of (Craft.ships)
  docked?: AttachNode; // a docking port joined to its parent's: the end of it they meet at
  /** Held by a grabber (GRIP, GRAB): where on the held one of the two, in its own axes, and the way out of it there. */
  grab?: { at: Vec3; dir: Vec3 };
  act?: PartAct[]; // what it does when its action buttons are pressed (src/modules/buttons.ts)
}
/** One of the ships joined in a craft (src/vessel/dock.ts): its first part, and how that stood when it flew by itself. */
export interface ShipMark {
  name: string;
  /** Its fuels are told apart (Craft.told): this ship's parts have pools by kind, whatever the ship it is docked to. */ told?: true;
  root: number;
  pos: Vec3;
  rot: number;
  pitch: number;
  roll: number;
  /** Part ids of its engines that docking switched off (not the player): they come back on when it undocks. */ off?: number[];
}
/** A part (and what hangs on it) set down clear of the rocket in the builder: kept with the design, never flown. rel and parent are within the group; pos is measured from the hangar floor. */
export interface LoosePart {
  part: string;
  rel: Vec3;
  rot: number;
  pitch: number;
  roll: number;
  parent: number;
  node: AttachNode;
  by?: AttachNode;
  limit?: number;
  mode?: string;
  color?: string;
  paint?: string;
  mod?: ModuleStates;
  inv?: Item[];
  feeds?: boolean;
  act?: PartAct[];
}
/** crew: who sits in each capsule (by part id), seat by seat; a capsule left out is filled from the roster (src/crew). */
export interface Craft {
  name: string;
  parts: CraftPart[];
  crew?: Record<number, (string | null)[]>;
  loose?: { parts: LoosePart[]; pos: Vec3 }[];
  /** The theme the whole ship is painted with: parts put on later get it too. */ theme?: string;
  ships?: Record<number, ShipMark>;
  /** The names of the action buttons the player gave (by number); the others show their number. */ labels?: Record<
    number,
    string
  >;
  /** Its fuels are told apart: each tank holds one kind and each engine burns one (propellants.ts, pools.ts). Absent: every tank holds the same propellant and every engine burns it. */
  told?: true;
  data?: Record<string, Record<string, any>>; // what mods keep on it, by mod (ctx.kept.on): the game never reads it
  /** Not a ship: something taken off one (src/vessel/weld.ts). The first part of each copy, by id. */ bundle?: number[];
}

/** The end a part hangs by when its file doesn't say: its bottom on a top, its top under a bottom, a side on a side. */
export const usualBy = (node: AttachNode): AttachNode =>
  node === "surface" ? "surface" : node === "bottom" ? "top" : "bottom";
/** Which of its own points a part hangs by: the port it docked by, else the one it names, else the usual. */
export const byOf = (
  p: Pick<CraftPart, "node" | "by" | "docked">,
): AttachNode => p.docked ?? p.by ?? usualBy(p.node);
/**
 * The two ends of a grabber's joint: the claw's palm, and the place it has hold of on the other, which no part has a
 * point for. One of the two is `node` and the other `docked`, whichever way round the tree has them.
 */
export const GRIP = "grip";
export const GRAB = "grab";
export const isGrip = (n: AttachNode | undefined) => n === GRIP || n === GRAB;
/** A point of a part's own, not one of the three every part has. */
export const isNamed = (n: AttachNode) =>
  n !== "top" && n !== "bottom" && n !== "surface" && !isGrip(n);

const isDecoupler = (d: PartDef) =>
  d.kind === "decoupler" || d.kind === "radial";
/** p hangs on a point of `on` that doesn't look straight up or down. */
const sideways = (p: CraftPart, on: CraftPart | undefined) => {
  const x = on && nodeOf(partDef(on.part), p.node);
  return !!x && !facing(x);
};
/** The parts on a branch that leaves a sideways point (and any part that hangs on one by its own sideways end). */
const arms = (c: Craft): Set<number> => {
  const by = new Map(c.parts.map((p) => [p.id, p]));
  const out = new Set<number>();
  const seen = new Map<number, boolean>();
  const on = (p: CraftPart): boolean => {
    if (!seen.has(p.id)) {
      seen.set(p.id, false);
      const up = by.get(p.parent);
      const y = nodeOf(partDef(p.part), byOf(p));
      seen.set(
        p.id,
        p.parent >= 0 &&
          (sideways(p, up) || (!!y && !facing(y)) || (!!up && on(up))),
      );
    }
    return seen.get(p.id)!;
  };
  for (const p of c.parts) if (on(p)) out.add(p.id);
  return out;
};
const children = (c: Craft) => {
  const m = new Map<number, CraftPart[]>();
  for (const p of c.parts) {
    if (!m.has(p.parent)) m.set(p.parent, []);
    m.get(p.parent)!.push(p);
  }
  return m;
};

// ---- Segments: parts that stay together until a decoupler fires -----------------
// A decoupler belongs to the segment below it (farther from the root) and takes
// that whole subtree with it. Where two ships are docked, one's segment ends too.
interface Seg {
  head: CraftPart | null;
  parts: CraftPart[];
  kids: Seg[];
  parent: Seg | null;
  radial: boolean;
}

function segments(c: Craft): {
  root: Seg | null;
  all: Seg[];
  of: Map<number, Seg>;
} {
  const kids = children(c);
  const all: Seg[] = [];
  const of = new Map<number, Seg>();
  const root = c.parts.find((p) => p.parent === -1);
  if (!root) return { root: null, all, of };
  const by = new Map(c.parts.map((p) => [p.id, p]));
  const visit = (p: CraftPart, seg: Seg) => {
    if (p !== root && (isDecoupler(partDef(p.part)) || p.docked)) {
      // One on a sideways point drops like a side booster.
      const s: Seg = {
        head: p,
        parts: [],
        kids: [],
        parent: seg,
        radial:
          partDef(p.part).kind === "radial" ||
          (isDecoupler(partDef(p.part)) && sideways(p, by.get(p.parent))),
      };
      seg.kids.push(s);
      all.push(s);
      seg = s;
    }
    seg.parts.push(p);
    of.set(p.id, seg);
    for (const k of kids.get(p.id) ?? []) visit(k, seg);
  };
  const r: Seg = {
    head: null,
    parts: [],
    kids: [],
    parent: null,
    radial: false,
  };
  all.push(r);
  visit(root, r);
  return { root: r, all, of };
}

/**
 * Default staging. Lower stacks fire first; a stage's engines light when the
 * stage below separates; strap-ons light with the stage they hang on and drop
 * one event later.
 */
export function autoStage(c: Craft) {
  const { root } = segments(c);
  for (const p of c.parts) p.stage = -1;
  if (!root) return;
  interface Ev {
    ign: CraftPart[];
    drop: CraftPart[];
  }
  const engines = (s: Seg) => s.parts.filter((p) => partDef(p.part).engine);
  const deepEngines = (s: Seg): CraftPart[] => [
    ...engines(s),
    ...s.kids.flatMap(deepEngines),
  ];
  const build = (s: Seg): Ev[] => {
    let ev: Ev[] = [];
    for (const k of s.kids.filter((k) => !k.radial)) {
      const b = build(k);
      const n = Math.max(ev.length, b.length);
      const pad = (a: Ev[]) => [
        ...Array.from({ length: n - a.length }, () => ({ ign: [], drop: [] })),
        ...a,
      ];
      const A = pad(ev);
      const B = pad(b);
      ev = A.map((e, i) => ({
        ign: [...e.ign, ...B[i].ign],
        drop: [...e.drop, ...B[i].drop],
      }));
    }
    const radial = s.kids.filter((k) => k.radial);
    ev.push({
      ign: [...engines(s), ...radial.flatMap(deepEngines)],
      drop: s.kids.filter((k) => !k.radial).map((k) => k.head!),
    });
    if (radial.length) ev.push({ ign: [], drop: radial.map((k) => k.head!) });
    return ev;
  };
  const evs = build(root).filter((e) => e.ign.length || e.drop.length);
  // Fairings jettison in their own event right after the stage carrying them lights up.
  const { of } = segments(c);
  for (const f of c.parts.filter((p) => partDef(p.part).fairing)) {
    const seg = of.get(f.id)!;
    const e = evs.findIndex((ev) => ev.ign.some((p) => of.get(p.id) === seg));
    evs.splice(e + 1, 0, { ign: [], drop: [f] });
  }
  evs.forEach((e, i) => {
    for (const p of [...e.ign, ...e.drop]) p.stage = i;
  });
  // Parachutes deploy last, after everything else has gone.
  const chutes = c.parts.filter((p) => partDef(p.part).chute);
  const strong = (p: CraftPart) => partDef(p.part).chute!.maxQ > 10_000;
  const first = chutes.some(strong) && !chutes.every(strong) ? 1 : 0; // drogues before what they slow it for
  for (const p of chutes) p.stage = evs.length + (strong(p) ? 0 : first);
}

/** Remove gaps in stage numbering (after manual edits). */
export function compactStages(c: Craft) {
  const used = [
    ...new Set(c.parts.filter((p) => p.stage >= 0).map((p) => p.stage)),
  ].sort((a, b) => a - b);
  for (const p of c.parts) if (p.stage >= 0) p.stage = used.indexOf(p.stage);
}

// ---- Compiled: the flat form the simulation and renderer use ---------------------
export interface CPart {
  ship?: string;
  def: string;
  /** the part it is fixed to, by index */ on?: number;
  /** which point of that part it is at, and which of its own (byOf) */ via?: [
    AttachNode,
    AttachNode,
  ];
  docked?: true;
  pos: Vec3;
  rot: number;
  pitch: number;
  roll: number;
  seg: number;
  /** The pool its propellant goes into. */ pool: number;
  color?: string;
  paint?: string;
  mod?: ModuleStates;
  /** What is packed in its locker, and what that weighs, kg (already in its segment's dry mass). */ inv?: Item[];
  kg?: number;
  sym?: number;
  /** Drawn before lower ones (CraftPart.pri). */ pri?: number;
  /** Gives nothing (CraftPart.lock). */ lock?: true;
  /** Radiation plating (CraftPart.plate): its mass is in its segment's dry mass. */ plate?:
    1 | 2;
}
/** Those of these fields that it has. */
const some = <T extends object, K extends keyof T>(x: T, keys: K[]) =>
  Object.fromEntries(keys.filter((k) => x[k]).map((k) => [k, x[k]])) as Partial<
    Pick<T, K>
  >;
/** Times the real Isp of a rocket engine, by the world's level: the same push for less propellant. Hard has the real ones; online is Standard. */
const ISP: Record<Level, number> = { easy: 1.15, standard: 1.05, hard: 1 };
/** The Isp of an engine in this world. Jets and propellers have their own on every level. */
export function ispNow(
  e: Pick<EngineSpec, "ispVac" | "ispSL" | "isp" | "air">,
) {
  const k = e.air ? 1 : ISP[level];
  return {
    ispVac: e.ispVac * k,
    ispSL: e.ispSL * k,
    ...(e.isp
      ? {
          isp: e.isp.map(([x, ...ys]) => [x, ...ys.map((y) => y * k)]) as Curve,
        }
      : {}),
  };
}
/** By the world's level: how much of an engine's lowest throttle counts. */
const LEAST: Record<Level, number> = { easy: 0, standard: 0.5, hard: 1 };
/** The lowest throttle and the starts of an engine in this world; neither where it has no such limit. Starts are limited only in free building on Hard. */
export function limitsNow(
  e: Pick<EngineSpec, "throttleable" | "throttleMin" | "starts">,
): Pick<EngineSpec, "throttleMin" | "starts"> {
  const least = e.throttleable ? (e.throttleMin ?? 0) * LEAST[level] : 0;
  const counted = level === "hard" && !earned && e.throttleable;
  const starts = counted ? (e.starts ?? 0) : 0;
  return {
    ...(least ? { throttleMin: least } : {}),
    ...(starts ? { starts } : {}),
  };
}
/** What an engine runs at when asked for this share of its thrust: its lowest, if that is more. At 0 it is off. */
export const heldTo = (e: Pick<CEngine, "throttleMin">, share: number) =>
  share > 0 ? Math.max(share, e.throttleMin ?? 0) : 0;
/** The numbers of an engine's flight: what the sim and the builder's Δv work from. */
const numbersOf = (e: Omit<EngineSpec, "modes">) => ({
  thrustVac: e.thrustVac,
  ...ispNow(e),
  throttleable: e.throttleable,
  ...limitsNow(e),
  gimbal: ((e.gimbal ?? (e.throttleable ? 5 : 0)) * Math.PI) / 180,
  ...some(e, ["burn", "watts", "makes", "air", "spool", "nuclear"]),
});
/** A direction in a part's own axes, turned into craft axes (Euler YXZ, as in the builder). */
export function orient(
  p: { rot: number; pitch: number; roll: number },
  v: Vec3,
): Vec3 {
  const cr = Math.cos(p.roll);
  const sr = Math.sin(p.roll);
  const cp = Math.cos(p.pitch);
  const sp = Math.sin(p.pitch);
  const a: Vec3 = [v[0] * cr - v[1] * sr, v[0] * sr + v[1] * cr, v[2]];
  return rotY([a[0], a[1] * cp - a[2] * sp, a[1] * sp + a[2] * cp], p.rot);
}
/** Where a parachute's lines start, from the part's origin, in craft axes: the top of it; a side pack's lid, by its pull loop. */
export function chuteAt(p: {
  def: string;
  rot: number;
  pitch: number;
  roll: number;
}): Vec3 {
  const d = partDef(p.def);
  return orient(
    p,
    d.shape === "sidepack" ? [d.srfR + 0.02, d.h * 0.7, 0] : [0, d.h, 0],
  );
}
/** A direction in craft axes, turned into a part's own: the other way from `orient`. */
export function unorient(
  p: Pick<CPart, "rot" | "pitch" | "roll">,
  v: Vec3,
): Vec3 {
  const b = rotY(v, -p.rot);
  const cp = Math.cos(-p.pitch);
  const sp = Math.sin(-p.pitch);
  const cr = Math.cos(-p.roll);
  const sr = Math.sin(-p.roll);
  const a: Vec3 = [b[0], b[1] * cp - b[2] * sp, b[1] * sp + b[2] * cp];
  return [a[0] * cr - a[1] * sr, a[0] * sr + a[1] * cr, a[2]];
}
export interface CSegment {
  name: string;
  dry: number;
  prop: number;
  detach: number;
  /** The segment its propellant goes to (feed.ts). */ feeds?: number;
  /** A stack decoupler's: the pieces on both sides may draw each other's. Compiled only. */ both?: true;
  /** only for a piece that leaves a sideways point: which way it is pushed off, craft space */ push?: Vec3;
} // detach: event index, -1 never
/**
 * Propellant of one kind in one stage piece: what a flight keeps one number for (Flight.prop[]). The first pool of each
 * stage piece sits at that piece's own index, further ones come after; ships so far have just that one each.
 */
export interface CPool {
  seg: number;
  /** What it holds (propellants.ts). */ fuel: string;
  /** kg, full */ cap: number;
  /** The pool its propellant goes to (feed.ts). */ feeds?: number;
  /** Fuel goes through both ways, not only into feeds (feed.ts). Compiled only. */ both?: true;
  /** A propellant of the whole ship, counted as a pool by phases() (shipFuel.ts). */ ship?: true;
}
export interface CEngine {
  part: number;
  seg: number;
  /** The pool it burns from first. */ pool: number;
  /** It burns a mixture that has its fuel in it: this share of what leaves the pool is its fuel, the rest is thrown away. */
  share?: number;
  /** There is nothing of its kind in its stage or fed to it: it doesn't light. */
  starved?: true;
  /** It burns a propellant of the whole ship (monopropellant, xenon...), not of its stage: that one's id (propellants.ts). */
  ship?: string;
  stage: number;
  thrustVac: number;
  ispVac: number;
  ispSL: number;
  throttleable: boolean;
  /** The least it runs at (limitsNow), 0 to 1. */ throttleMin?: number;
  /** How many times it can be lit; left out: any number. */ starts?: number;
  limit?: number;
  isp?: Curve;
  burn?: Curve;
  /** s from nothing to full thrust; a jet's is in air. */ spool?: number;
  /** A reactor (EngineSpec.nuclear). */ nuclear?: {
    cool: number;
    shine: number;
  };
  pos: Vec3; // the engine's origin, craft space
  dir: Vec3; // unit thrust direction, craft space (its own up, tilted with the part)
  gimbal: number; // max deflection, rad (0 = fixed)
  /** W at full thrust, in proportion to the throttle: with a flat battery it gives no thrust. */
  watts?: number;
  /** W its generator gives, the same way. */
  makes?: number;
  air?: EngineAir;
  /** Only with more than one mode: each as it would be, and which one these numbers are of (inMode). */
  modes?: CEngineMode[];
  mode?: number;
  /** It changes by itself between breathing air and not (sim/engines.ts). */ auto?: true;
}
/** What a mode changes in an engine, set out whole: the numbers, the plume (nozzles, exhaust) and the name. */
export type CEngineMode = Pick<
  CEngine,
  | "thrustVac"
  | "ispVac"
  | "ispSL"
  | "throttleable"
  | "throttleMin"
  | "starts"
  | "gimbal"
  | "isp"
  | "burn"
  | "spool"
  | "nuclear"
  | "watts"
  | "air"
> & {
  id: string;
  name: string;
  nozzles: Nozzle[];
  exhaust: Exhaust;
} & Partial<Pick<CEngine, "pool" | "share" | "starved" | "ship">>; // (the last three as it burns in this mode: pools.ts)
/** The engine in mode number k of its own (itself if it has none such). */
export function inMode(e: CEngine, k: number): CEngine {
  const m = e.modes?.[k];
  if (!m || k === e.mode) return e;
  const { id: _i, name: _n, nozzles: _z, exhaust: _x, ...own } = m;
  const {
    isp: _p,
    burn: _b,
    watts: _w,
    air: _a,
    spool: _s,
    nuclear: _u,
    throttleMin: _t,
    starts: _l,
    ...rest
  } = e;
  return { ...rest, ...own, mode: k };
}
/** The ship with the engines it can really use: those that work, in the mode and at the limit they are set to. gone: parts torn off or broken; flat: no power for electric ones. */
export function asItIs(
  c: Compiled,
  s: {
    off: (i: number) => boolean;
    limit: (i: number) => number | undefined;
    gone: (i: number) => boolean;
    mode: (i: number) => number | undefined;
    flat: boolean;
  },
): Compiled {
  return {
    ...c,
    engines: c.engines.flatMap((x) => {
      const k = s.mode(x.part);
      const e = k === undefined ? x : inMode(x, k);
      const limit = e.throttleable
        ? heldTo(e, s.limit(e.part) ?? 1)
        : undefined;
      return s.off(e.part) ||
        s.gone(e.part) ||
        (e.watts && s.flat) ||
        limit === 0
        ? []
        : [{ ...e, limit }];
    }),
  };
}
export interface CChute {
  part: number;
  seg: number;
  stage: number;
  cdA: number;
  maxQ: number;
  radius: number;
}
/** A fairing shell: cylinder radius r from y0 to y1, then an ogive nose; its own segment, dropped at `stage`. */
export interface CFairing {
  /** The part it stands on, and its paint. */ def: string;
  paint?: string;
  seg: number;
  x: number;
  z: number;
  r: number;
  rb: number;
  y0: number;
  y1: number;
  nose: number;
}
/**
 * An interstage shroud: an open cylinder of radius r from y0 to y1 around an upper-stage engine,
 * standing on the decoupler below it and leaving with the lower stage (segment seg).
 */
export interface CShroud {
  def: string;
  paint?: string;
  seg: number;
  dec: number;
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
}
const SHROUD_AREAL = 10; // kg per m² of composite skin
/** The part at one end of the stack: its temperature limit (K) and leading-face radius for heating (m). */
export interface CHeat {
  name: string;
  limit: number;
  rn: number;
  id: number;
  shield?: boolean;
}
/** A face another docking port can meet (craft space), and the parts that would be in the way there while they are still on. */
export interface CPort {
  part: number;
  end: AttachNode;
  at: Vec3;
  axis: Vec3;
  size: number;
  by: number[];
}
/** Two ships docked: the port that heads what hangs on the other, its segment, and that ship's name. */
export interface CJoint {
  part: number;
  parent: number;
  seg: number;
  name: string;
  /** A grabber's joint: the claw (part or parent). */ claw?: number;
}
export const SIDE_PORT = 0.4; // m a side docking port stands out of the hull
/** Someone aboard: who, and which seat of which part (index into parts). */
/** dv: m/s left in their jetpack from a spacewalk (absent: full). */
export interface CCrew {
  id: string;
  name: string;
  role: string;
  part: number;
  seat: number;
  dv?: number;
  /** How good they are at it, 1 to 5 (src/crew/skill.ts). */
  level?: number;
  /** In an open seat their suit is all they have: s of oxygen left, and what has become of their parachute. */
  o2?: number;
  used?: boolean;
  torn?: boolean;
  /** In a sealed survival pod: the world time, s, at which its air is gone. */
  air?: number;
}
export interface Compiled {
  name: string;
  /** With joints that have moved: as it was built (pose.ts). */ rest?: Rest;
  /** The crew as it launches; filled in by the flight (crewOf), as it needs the roster. Absent: an uncrewed craft. */
  crew?: CCrew[];
  chutes: CChute[];
  fairings: CFairing[];
  shrouds: CShroud[];
  parts: CPart[];
  segments: CSegment[];
  pools: CPool[];
  /** Its fuels are told apart (Craft.told). */ told?: true;
  engines: CEngine[];
  ports: CPort[];
  joints: CJoint[];
  /** Parts joined to a second parent (joins.ts), by number: each pair once. */ ties?: [
    number,
    number,
  ][];
  nStages: number;
  // Indexed by k = number of stage events fired (0..nStages):
  bottom: number[];
  top: number[];
  area: number[];
  cd: number[];
  /** Faster, times that (aero.ts, waveDrag). None: as a capsule. */ wave: (
    number[] | undefined
  )[];
  /** Tail first, times that. */ back: number[];
  legs: boolean[];
  side: Side[]; // its outline from the side, without its wings and fins
  bottomStowed: number[]; // with landing legs folded up
  tough: boolean[]; // only capsules, chutes and legs left: 9 m/s touchdown
  heatTop: CHeat[];
  heatBot: CHeat[]; // the faces that meet the airflow nose-first / tail-first
  // Indexed by event:
  labels: string[];
  detaches: boolean[];
}

/** A distress beacon: what marks the crew thrown clear of a destroyed ship (src/world/castaways.ts). Not a ship to run into. */
export const BEACON = "light.strobe";
/** The life raft, blown up (parts/raft.open): the beacon rides on it. */
export const RAFT = "raft.open";
/** What this is the first part of is no ship: people thrown clear of one, waiting. */
export const isAdrift = (first?: string) => first === BEACON || first === RAFT;

export function compile(c: Craft): Compiled {
  const { all, of } = segments(c);
  const by = new Map(c.parts.map((p) => [p.id, p]));
  // A ship with parts on named points (engine plates, hubs) is counted by its columns, not by its axis; every other ship the way it always was.
  const plated = c.parts.some(
    (p) => p.parent >= 0 && (isNamed(p.node) || isNamed(byOf(p))),
  );
  const onPoint = c.parts.map(
    (p) => p.parent >= 0 && (isNamed(p.node) || isNamed(byOf(p))),
  );
  const segIdx = new Map(all.map((s, i) => [s, i]));
  const held = heldIn(c.parts);
  const segs: CSegment[] = all.map((s) => {
    let dry = 0;
    let prop = 0;
    let heavy = s.parts[0];
    let hm = -1;
    for (const p of s.parts) {
      const d = partDef(p.part);
      dry += d.mass + (d.mono ?? 0) + (held.get(p.id)?.kg ?? 0) + platingKg(p);
      prop += d.prop; // monopropellant: aboard from the start; the flight takes off what RCS burns
      if (d.mass + d.prop > hm && !isDecoupler(d)) {
        hm = d.mass + d.prop;
        heavy = p;
      }
    }
    const on = s.head && by.get(s.head.parent);
    const x = on && nodeOf(partDef(on.part), s.head!.node);
    return {
      name: heavy ? partDef(heavy.part).short : "Debris",
      dry,
      prop,
      detach: s.head ? s.head.stage : -1,
      ...(gives(s, on)
        ? { feeds: segIdx.get(s.parent!)!, ...(s.radial ? {} : { both: true }) }
        : {}),
      ...(on && x && !facing(x)
        ? {
            push: orient(
              { rot: on.rot, pitch: on.pitch ?? 0, roll: on.roll ?? 0 },
              x.dir,
            ),
          }
        : {}),
    };
  });
  // A segment leaves no later than its parent does.
  all.forEach((s, i) => {
    const pi = s.parent ? segIdx.get(s.parent)! : -1;
    if (pi < 0) return;
    const a = segs[i].detach;
    const b = segs[pi].detach;
    if (b >= 0 && (a < 0 || b < a)) segs[i].detach = b;
  });
  const index = new Map(c.parts.map((p, i) => [p.id, i]));
  const marks = marksOf(c); // (by ship, once docked: each keeps its own way of counting fuel)
  const parts: CPart[] = c.parts.map((p) => ({
    def: p.part,
    ...(index.has(p.parent)
      ? {
          on: index.get(p.parent)!,
          via: [p.node, byOf(p)] as [AttachNode, AttachNode],
          ...(p.docked ? { docked: true as const } : {}),
        }
      : {}),
    pos: [...p.pos] as Vec3,
    rot: p.rot,
    pitch: p.pitch ?? 0,
    roll: p.roll ?? 0,
    seg: segIdx.get(of.get(p.id)!)!,
    pool: segIdx.get(of.get(p.id)!)!,
    ...(p.color ? { color: p.color } : {}),
    ...(p.paint ? { paint: p.paint } : {}),
    ...(p.mod ? { mod: p.mod } : {}),
    ...held.get(p.id),
    ...some(p, ["pri", "lock"]),
    ...(platingKg(p) ? { plate: p.plate } : {}),
    ...(p.sym ? { sym: p.sym } : {}),
    ...(p.ship && c.ships?.[p.ship] ? { ship: c.ships[p.ship].name } : {}),
  }));
  const engines: CEngine[] = [];
  c.parts.forEach((p, i) => {
    const spec = partDef(p.part).engine;
    if (spec) {
      // Thrust axis: the part's up vector after roll, pitch, then yaw (Euler YXZ), as in the builder.
      const r = p.roll ?? 0;
      const pt = p.pitch ?? 0;
      const dir = rotY(
        [-Math.sin(r), Math.cos(r) * Math.cos(pt), Math.cos(r) * Math.sin(pt)],
        p.rot,
      );
      const modes =
        spec.modes && spec.modes.length > 1
          ? spec.modes.map((m): CEngineMode => {
              const x = engineIn(spec, m.id);
              return {
                id: m.id,
                name: m.name,
                ...numbersOf(x),
                nozzles: x.nozzles,
                exhaust: x.exhaust ?? (x.throttleable ? "kerolox" : "solid"),
              };
            })
          : undefined;
      const mode = modes
        ? Math.max(
            0,
            modes.findIndex((m) => m.id === p.mode),
          )
        : 0;
      const e = numbersOf(engineIn(spec, modes?.[mode].id));
      engines.push({
        part: i,
        seg: parts[i].seg,
        pool: parts[i].pool,
        stage: p.stage,
        ...e,
        ...(e.throttleable && p.limit !== undefined
          ? { limit: heldTo(e, p.limit) }
          : {}),
        pos: [...p.pos] as Vec3,
        dir,
        ...(modes ? { modes, mode } : {}),
        ...(p.mode === undefined && switches(spec)
          ? { auto: true as const }
          : {}),
      });
    }
  });
  const chutes: CChute[] = [];
  c.parts.forEach((p, i) => {
    const ch = partDef(p.part).chute;
    if (ch) chutes.push({ part: i, seg: parts[i].seg, stage: p.stage, ...ch });
  });
  // Fairing shells: wrap every part above the base ring (outside its own subtree).
  const fairings: CFairing[] = [];
  const kidsOf = children(c);
  const arm = arms(c); // no fairings or shrouds out on an arm
  for (const f of c.parts.filter(
    (p) => partDef(p.part).fairing && !arm.has(p.id),
  )) {
    const d = partDef(f.part);
    const sub = new Set<number>();
    const walk = (id: number) => {
      sub.add(id);
      for (const k of kidsOf.get(id) ?? []) walk(k.id);
    };
    walk(f.id);
    const y0 = f.pos[1] + d.h;
    // A leg counts by its hull mount; folded for launch it reaches ~2.6 m up and ~0.15 m out from there.
    const baseY = (p: CraftPart) => {
      const pd = partDef(p.part);
      return pd.kind === "leg" ? p.pos[1] + (pd.srfY ?? 0) : p.pos[1];
    };
    // Off the axis on a plate, it stands in its own column: what is beside it is not under it.
    const own = plated && Math.hypot(f.pos[0], f.pos[2]) > 0.01;
    const inside = c.parts.filter(
      (p) =>
        !sub.has(p.id) &&
        baseY(p) >= y0 - 0.05 &&
        (!own || Math.hypot(p.pos[0] - f.pos[0], p.pos[2] - f.pos[2]) < 0.05),
    );
    if (!inside.length) continue;
    let r = d.rTop;
    let y1 = y0;
    for (const p of inside) {
      const pd = partDef(p.part);
      const leg = pd.kind === "leg";
      const ext = leg ? 0.15 : Math.max(pd.rTop, pd.rBot);
      // On an arm it reaches as far as its far end, and half its width up.
      const far = arm.has(p.id)
        ? orient({ rot: p.rot, pitch: p.pitch ?? 0, roll: p.roll ?? 0 }, [
            0,
            pd.h,
            0,
          ])
        : null;
      r = Math.max(
        r,
        Math.hypot(p.pos[0] - f.pos[0], p.pos[2] - f.pos[2]) + ext + 0.1,
        far
          ? Math.hypot(
              p.pos[0] + far[0] - f.pos[0],
              p.pos[2] + far[2] - f.pos[2],
            ) +
              ext +
              0.1
          : 0,
      );
      y1 = Math.max(
        y1,
        leg
          ? baseY(p) + 2.6
          : far
            ? p.pos[1] + Math.max(0, far[1]) + ext
            : p.pos[1] + pd.h,
      );
    }
    y1 += 0.3;
    const nose = r * 1.5;
    const area =
      2 * Math.PI * r * (y1 - y0) + Math.PI * r * Math.hypot(r, nose);
    const fseg = segIdx.get(of.get(f.id)!)!;
    const parentDetach = segs[fseg].detach;
    const detach =
      parentDetach >= 0 && parentDetach < f.stage ? parentDetach : f.stage;
    segs.push({
      name: "Fairing",
      dry: area * d.fairing!.areal,
      prop: 0,
      detach,
    });
    fairings.push({
      def: f.part,
      ...(f.paint ? { paint: f.paint } : {}),
      seg: segs.length - 1,
      x: f.pos[0],
      z: f.pos[2],
      r,
      rb: d.rTop,
      y0,
      y1,
      nose,
    });
  }
  // Interstage shrouds: a stack decoupler with an engine sitting on it and a stage below it gets a
  // skin from its top to the engine's top, so the upper engine is not bare in the airflow.
  const shrouds: CShroud[] = [];
  const byId = by;
  const linked = (a: CraftPart, b: CraftPart) =>
    a.parent === b.id || b.parent === a.id;
  const onAxisOf = (a: CraftPart, b: CraftPart) =>
    Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]) < 0.05;
  c.parts.forEach((dp, di) => {
    const dd = partDef(dp.part);
    if (dd.kind !== "decoupler" || dp.shroud === false || arm.has(dp.id))
      return;
    const near = [
      ...(kidsOf.get(dp.id) ?? []),
      ...(byId.has(dp.parent) ? [byId.get(dp.parent)!] : []),
    ].filter((q) => q.node !== "surface" || q.id === dp.parent);
    const eng = near.find(
      (q) =>
        partDef(q.part).engine &&
        onAxisOf(q, dp) &&
        Math.abs(q.pos[1] - (dp.pos[1] + dd.h)) < 0.05 &&
        linked(q, dp),
    );
    const low = near.find(
      (q) =>
        onAxisOf(q, dp) &&
        Math.abs(q.pos[1] + partDef(q.part).h - dp.pos[1]) < 0.05 &&
        linked(q, dp),
    );
    if (!eng || !low) return;
    const ed = partDef(eng.part);
    const y0 = dp.pos[1] + dd.h;
    const y1 = eng.pos[1] + ed.h;
    // In the open it is as wide as the stage below, to carry on its outline. Inside a fairing the shell does
    // that, so it keeps to the width of the stage it wraps.
    const covered = fairings.some(
      (f) =>
        dp.pos[1] >= f.y0 - 0.05 &&
        y1 <= f.y1 &&
        Math.hypot(dp.pos[0] - f.x, dp.pos[2] - f.z) < f.r,
    );
    const r =
      Math.max(dd.rTop, ed.rTop, covered ? 0 : partDef(low.part).rTop) + 0.02;
    const seg = parts[c.parts.indexOf(low)].seg;
    segs[seg].dry += 2 * Math.PI * r * (y1 - y0) * SHROUD_AREAL;
    shrouds.push({
      def: dp.part,
      ...(dp.paint ? { paint: dp.paint } : {}),
      seg,
      dec: di,
      x: dp.pos[0],
      z: dp.pos[2],
      r,
      y0,
      y1,
    });
  });
  const nStages = c.parts.reduce((m, p) => Math.max(m, p.stage + 1), 0);
  const at = new Map(c.parts.map((p, i) => [p.id, i]));
  const ports: CPort[] = [];
  const joints: CJoint[] = [];
  const joins = joinsOf(c);
  /** Who meets a part at a point of its own that is joined. */
  const met = new Map<string, number>();
  for (const j of joins) {
    met.set(`${j.a}:${j.an}`, at.get(j.b)!);
    met.set(`${j.b}:${j.bn}`, at.get(j.a)!);
  }
  c.parts.forEach((p, i) => {
    if (p.docked && at.has(p.parent)) {
      joints.push({
        part: i,
        parent: at.get(p.parent)!,
        seg: parts[i].seg,
        name: parts[i].ship ?? "",
        ...(isGrip(p.docked)
          ? { claw: p.docked === GRIP ? i : at.get(p.parent)! }
          : {}),
      });
    }
    const d = partDef(p.part);
    const q = parts[i];
    const held: AttachNode | null =
      p.parent < 0
        ? null
        : (p.docked ??
          (byOf(p) === "surface" && !d.ports ? "bottom" : byOf(p))); // a side port faces away from what it is fixed to
    const side = {
      at: [SIDE_PORT, d.h / 2, 0] as Vec3,
      dir: [1, 0, 0] as Vec3,
    };
    for (const f of facesOf(
      d,
      (n) => nodeOf(d, n),
      (v) => orient(q, v),
      side,
    ))
      ports.push({
        part: i,
        ...f,
        at: f.at.map((x, k) => x + p.pos[k]) as Vec3,
        by: [
          ...(kidsOf.get(p.id) ?? [])
            .filter((k) => k.node === f.end)
            .map((k) => at.get(k.id)!),
          ...(held === f.end ? [at.get(p.parent)!] : []),
          ...(met.has(`${p.id}:${f.end}`)
            ? [met.get(`${p.id}:${f.end}`)!]
            : []),
        ],
      });
  });
  // With something on a sideways point parts lie any way round too: they are counted the tilted way, and only then.
  const lean = arm.size > 0;
  // Docked ships can lie any way round: then a part reaches from the lower of its ends to the higher.
  const reach = (p: CPart, d: PartDef): [number, number] => {
    if (d.tire) {
      const y = p.pos[1] + orient(p, d.tire.hub)[1];
      return [
        y - d.tire.radius,
        Math.max(y + d.tire.radius, p.pos[1] + orient(p, [0, d.h, 0])[1]),
      ];
    }
    if (d.kind === "leg" && d.foot)
      return [p.pos[1] + orient(p, d.foot.at)[1], p.pos[1] + d.h];
    if (d.fin && d.fin.shape !== "grid" && !joints.length && !lean) {
      return [
        p.pos[1] + Math.min(0, d.h - d.fin.sweep - d.fin.tip),
        p.pos[1] + d.h,
      ]; // a swept tip hangs below the root
    }
    if (!joints.length && !lean) return [p.pos[1], p.pos[1] + d.h];
    const up = orient(p, [0, 1, 0])[1];
    const y = up * d.h;
    const r = Math.max(d.rTop, d.rBot) * Math.sqrt(Math.max(0, 1 - up * up));
    return [p.pos[1] + Math.min(0, y) - r, p.pos[1] + Math.max(0, y) + r];
  };

  const bottom: number[] = [];
  const top: number[] = [];
  const area: number[] = [];
  const cd: number[] = [];
  const wave: Compiled["wave"] = [];
  const back: number[] = [];
  const side: Side[] = [];
  const legs: boolean[] = [];
  const tough: boolean[] = [];
  const bottomStowed: number[] = [];
  const heatTop: CHeat[] = [];
  const heatBot: CHeat[] = [];
  const inBay = bayed(parts);
  for (let k = 0; k <= nStages; k++) {
    const on = (p: CPart) => {
      const d = segs[p.seg].detach;
      return d < 0 || d >= k;
    };
    let lo = Infinity;
    let hi = -Infinity;
    let rAxis = 0;
    let blunt = true;
    let hasLegs = false;
    let capsuleOnly = true;
    let toughPod = false;
    let loStowed = Infinity;
    const offAxis = new Map<number, number>();
    const columns = new Map<string, { d: number; r: number }>();
    // A cabin made to come home is as blunt as a capsule, and so is an adapter no wider than it, as long as they aren't stacked into something long.
    const cabin = (d: PartDef) => !!d.tough && !!d.crew;
    const homely = parts.reduce((m, p) => {
      const d = partDef(p.def);
      return on(p) && cabin(d) && d.kind !== "pod" ? Math.max(m, d.rBot) : m;
    }, 0);
    let across = 0; // what lies across the flow: parts off the vertical show their side
    const stowed = inBay(on);
    for (const p of parts.filter(on)) {
      const d = partDef(p.def);
      const [y0, y1] = reach(p, d);
      lo = Math.min(lo, y0);
      hi = Math.max(hi, y1);
      loStowed = Math.min(
        loStowed,
        d.tire?.up && folds(d)
          ? p.pos[1] + (d.srfY ?? 0) - d.tire.hub[0] - d.srfR - d.tire.radius // belly gear swings back toward the tail
          : (d.kind === "leg" || (d.tire && folds(d))) &&
              orient(p, [0, 1, 0])[1] > 0.5
            ? p.pos[1] + (d.srfY ?? 0) - 0.3
            : y0,
      );
      if (stowed.has(p)) continue; // in a bay it adds nothing to the width
      const r = Math.max(d.rTop, d.rBot);
      const cosA = lean ? Math.abs(orient(p, [0, 1, 0])[1]) : 1;
      if (cosA < 0.99) {
        across +=
          Math.PI * r * r * cosA + 2 * r * d.h * Math.sqrt(1 - cosA * cosA); // a tank on an arm: its end and its length
      } else if (Math.hypot(p.pos[0], p.pos[2]) < 0.01)
        rAxis = Math.max(rAxis, r);
      else if (plated && stacks(d)) {
        const key = `${Math.round(p.pos[0] / 0.05)},${Math.round(p.pos[2] / 0.05)}`;
        columns.set(key, {
          d: Math.hypot(p.pos[0], p.pos[2]),
          r: Math.max(columns.get(key)?.r ?? 0, r),
        });
      } else offAxis.set(p.seg, Math.max(offAxis.get(p.seg) ?? 0, r));
      const small =
        d.kind === "dock" ||
        d.kind === "rcs" ||
        d.kind === "light" ||
        (d.kind === "part" && !stacks(d)) ||
        p.def === "mono.side"; // fittings: a capsule wearing them is still a capsule
      const like =
        cabin(d) ||
        (d.kind === "adapter" && Math.max(d.rTop, d.rBot) <= homely);
      const body =
        !small && !like && !["pod", "chute", "shield"].includes(d.kind);
      if (body) blunt = false;
      if (d.kind === "leg" || folds(d)) hasLegs = true;
      if (d.tough) toughPod = true;
      if (body && d.kind !== "leg") capsuleOnly = false;
    }
    if (homely && hi - lo > 8 * homely) blunt = capsuleOnly = false;
    for (const f of fairings) {
      if (segs[f.seg].detach < 0 || segs[f.seg].detach >= k) {
        hi = Math.max(hi, f.y1 + f.nose);
        rAxis = Math.max(rAxis, f.r);
        blunt = false;
        capsuleOnly = false;
      }
    }
    // Leading faces: the highest and lowest parts on the axis, and on a plate those on its points (legs fold flat and don't lead).
    let tp = -1;
    let bp = -1;
    parts.forEach((p, i) => {
      if (
        !on(p) ||
        (Math.hypot(p.pos[0], p.pos[2]) > 0.01 && !onPoint[i]) ||
        partDef(p.def).kind === "leg"
      )
        return;
      const hi = (q: CPart) =>
        lean ? reach(q, partDef(q.def))[1] : q.pos[1] + partDef(q.def).h;
      const lo = (q: CPart) => (lean ? reach(q, partDef(q.def))[0] : q.pos[1]);
      if (tp < 0 || hi(p) > hi(parts[tp])) tp = i;
      if (bp < 0 || lo(p) < lo(parts[bp])) bp = i;
    });
    const face = (i: number, f: "top" | "bottom"): CHeat => {
      if (i < 0) return { name: "Hull", limit: 1250, rn: 1, id: -1 };
      const d = partDef(parts[i].def);
      const rn = Math.max(0.25, f === "top" ? d.rTop : d.rBot);
      if (f === "top" || d.kind !== "shield")
        return { name: d.short, limit: tempLimit(d, f), rn, id: i };
      // A shield narrower than what rides behind it leaves the rest of the hull in the flow.
      const cover = d.rTop / Math.max(rAxis, d.rTop);
      const full = tempLimit(d, f);
      return {
        name: d.short,
        limit:
          cover >= 0.95
            ? full
            : BARE_TEMP + (full - BARE_TEMP) * 0.5 * cover * cover,
        rn,
        id: i,
        shield: true,
      };
    };
    let ht = face(tp, "top");
    for (const [fi, f] of fairings.entries()) {
      if (
        (segs[f.seg].detach < 0 || segs[f.seg].detach >= k) &&
        f.y1 + f.nose >= hi - 0.01
      ) {
        ht = { name: "Fairing", limit: 1500, rn: 0.4 * f.r, id: -2 - fi };
      }
    }
    heatTop.push(ht);
    heatBot.push(face(bp, "bottom"));
    if (!isFinite(lo)) {
      lo = 0;
      hi = 0;
      loStowed = 0;
    }
    bottomStowed.push(loStowed);
    bottom.push(lo);
    top.push(hi);
    // A column inside the width of the axis is not in the wind of its own.
    const wide = [...columns.values()].reduce(
      (s, q) => s + (q.d + q.r > rAxis + 1e-6 ? q.r * q.r : 0),
      0,
    );
    area.push(
      Math.PI *
        (rAxis * rAxis +
          [...offAxis.values()].reduce((s, r) => s + r * r, 0) +
          wide) +
        across,
    );
    const seen = [0, 2].map((u) =>
      outlineOf([
        ...parts
          .filter((p) => on(p) && !partDef(p.def).fin)
          .map((p) => {
            // a leaning one is as wide as it reaches
            const d = partDef(p.def);
            const [y0, y1] = reach(p, d);
            const up =
              lean || joints.length ? orient(p, [0, d.h / 2, 0]) : [0, 0, 0];
            return {
              y0,
              y1,
              u: p.pos[u] + up[u],
              r: Math.max(d.rTop, d.rBot) + Math.abs(up[u]),
            };
          }),
        ...fairings
          .filter((f) => segs[f.seg].detach < 0 || segs[f.seg].detach >= k)
          .map((f) => ({
            y0: f.y0,
            y1: f.y1 + f.nose / 2,
            u: u ? f.z : f.x,
            r: f.r,
          })),
      ]),
    );
    const pieces = piecesOf(
      parts.filter(on),
      fairings.filter((f) => segs[f.seg].detach < 0 || segs[f.seg].detach >= k),
    );
    const nose = hullDrag(pieces, area[k]);
    cd.push(blunt ? 0.9 : nose.cd);
    wave.push(blunt ? undefined : nose.wave);
    back.push(blunt ? 1 : hullDrag(pieces, area[k], true).cd / nose.cd);
    const home = capsuleOnly && toughPod;
    side.push({
      x: seen[1], // seen along X, what is across is Z
      z: seen[0],
      nose: widens(pieces, false),
      tail: widens(pieces, true),
      ...leads(bp >= 0 ? parts[bp] : null, home, (hi - lo) / (2 * rAxis)),
    });
    legs.push(hasLegs);
    tough.push(home);
  }

  const labels: string[] = [];
  const detaches: boolean[] = [];
  for (let e = 0; e < nStages; e++) {
    const ign = new Map<string, number>();
    for (const p of c.parts) {
      if (p.stage === e && partDef(p.part).engine) {
        ign.set(
          partDef(p.part).short,
          (ign.get(partDef(p.part).short) ?? 0) + 1,
        );
      }
    }
    const det = c.parts.some(
      (p) => p.stage === e && isDecoupler(partDef(p.part)),
    );
    const chute = c.parts.some((p) => p.stage === e && partDef(p.part).chute);
    const fair = c.parts.some((p) => p.stage === e && partDef(p.part).fairing);
    detaches.push(det || fair);
    const bits = [
      ...(fair ? ["Fairing jettison"] : []),
      ...(det ? ["Separation"] : []),
      ...[...ign].map(([n, k]) => `${n}${k > 1 ? ` ×${k}` : ""} ignition`),
      ...(chute ? ["Parachute"] : []),
    ];
    labels.push(bits.join(" · ") || "Empty");
  }
  return {
    name: c.name,
    parts,
    segments: segs,
    pools: makePools(marks, segs, parts, engines),
    ...toldBy(marks),
    engines,
    ports,
    joints,
    ...(joins.length
      ? {
          ties: joins.map((j): [number, number] => [
            at.get(j.a)!,
            at.get(j.b)!,
          ]),
        }
      : {}),
    chutes,
    fairings,
    shrouds,
    nStages,
    bottom,
    bottomStowed,
    top,
    area,
    cd,
    wave,
    back,
    side,
    legs,
    tough,
    heatTop,
    heatBot,
    labels,
    detaches,
  };
}

// ---- Stage performance --------------------------------------------------------------
export const attachedAt = (c: Compiled, seg: number, k: number) => {
  const d = c.segments[seg].detach;
  return d < 0 || d >= k;
};
export const engineMdot = (e: CEngine) => e.thrustVac / (e.ispVac * G0);
/** It burns the propellant of its stage: all but what runs on electricity alone. */
export const burns = (e: Pick<CEngine, "air">) => e.air?.fuel !== false;
/** How hard an engine burns, as a share of full, with so much of its propellant left, 0..1. Never quite nothing, or it would never be empty. */
export const burnShare = (e: CEngine, left: number) =>
  e.burn ? Math.max(0.01, along(e.burn, left)) : 1;

/** kg of each resource it is launched with (PartDef.carries). */
export function carriedOf(c: Compiled): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of c.parts) {
    for (const [id, kg] of Object.entries(partDef(p.def).carries ?? {}))
      out[id] = (out[id] ?? 0) + kg;
  }
  return out;
}
/** kg of what is aboard in each segment still on after k events: shared out by room. null: nothing is. */
function stockOf(
  c: Compiled,
  k: number,
  aboard: Record<string, number>,
): number[] | null {
  const held: Record<string, number> = {};
  for (const [id, kg] of Object.entries(aboard)) {
    if (kg > 0) {
      const s = RESOURCES.get(id)?.store ?? "";
      held[s] = (held[s] ?? 0) + kg;
    }
  }
  if (!Object.keys(held).length) return null;
  const out = c.segments.map(() => 0);
  const on = c.parts.filter((p) => attachedAt(c, p.seg, k));
  for (const [s, kg] of Object.entries(held)) {
    const room = on.reduce((m, p) => m + (partDef(p.def).holds?.[s] ?? 0), 0);
    if (room > 0)
      for (const p of on)
        out[p.seg] += (kg * (partDef(p.def).holds?.[s] ?? 0)) / room;
  }
  return out;
}

export interface Phase {
  k: number; // events fired during this phase
  dv: number; // vacuum Δv, m/s
  dvSL: number; // sea-level Δv
  twr: number; // vacuum TWR at phase start (1 g)
  twrSL: number;
  burn: number; // s at full throttle
  F: number; // vacuum thrust at start, N
  mdot: number; // kg/s at start
  m0: number; // kg at start
  propFrac: number; // remaining / capacity of the burning segments
  fed: boolean; // something burns propellant in it, if only a jet
  /** What is in the burning tanks at the start, kind by kind, kg. */ tanks: Held[];
  /** With a place given: what each engine adds (by part), m/s and N at the start. */ each?: Map<
    number,
    { dv: number; F: number }
  >;
}
/** Where the figures are for: gravity, m/s², and the air, as density against the home planet's at sea level and pressure against this world's own. */
export interface Place {
  g: number;
  air: number;
  pressure: number;
  oxygen: boolean;
}

/**
 * Δv and TWR of each phase from k0 on, at full throttle. A phase burns until the
 * burning segments that drop at the next event are empty (or everything, last).
 * Mutates nothing; prop is per segment. at: dvSL and twrSL are for there, and twr for its gravity, not for home at sea level.
 */
export function phases(
  c: Compiled,
  k0: number,
  prop0: number[],
  aboard = carriedOf(c),
  at?: Place,
  mono?: number,
): Phase[] {
  const v = withLocks(c, k0, prop0, aboard, mono);
  return stagePhases(v.c, k0, v.prop, v.aboard, at);
}
/** (mono: kg of monopropellant now, for engines that burn it; full if left out.) */
function stagePhases(
  c: Compiled,
  k0: number,
  prop0: number[],
  aboard: Record<string, number>,
  at?: Place,
): Phase[] {
  const g = at?.g ?? G0;
  // As the flight has it (engineThrust and breath).
  const ispHere = (e: CEngine) =>
    !at
      ? e.ispSL
      : e.isp
        ? along(e.isp, at.air)
        : e.ispVac + (e.ispSL - e.ispVac) * at.pressure;
  const breath = (a: EngineAir) =>
    !at
      ? 1
      : at.air <= 0 || (a.oxygen && !at.oxygen)
        ? 0
        : airShare(a, 0, at.air);
  const stock = stockOf(c, k0, aboard);
  const prop = [...prop0];
  const out: Phase[] = [];
  for (let k = k0; k <= c.nStages; k++) {
    dropShip(c, prop, k, k0); // tanks let go take their share
    const att = c.segments.map((_, s) => attachedAt(c, s, k));
    const all = c.engines.filter(
      (e) => e.stage >= 0 && e.stage < k && att[e.seg],
    );
    const lit = all.filter((e) => !e.air);
    const each = at && new Map<number, { dv: number; F: number }>();
    const pull = (e: CEngine) =>
      e.air && (!burns(e) || fueled(c, e, k, prop))
        ? e.thrustVac * (e.limit ?? 1) * breath(e.air)
        : 0;
    const inAir = all.reduce((F, e) => F + pull(e), 0); // a jet or propeller pushes at the start, but has no Δv to speak of
    if (each) for (const e of all) each.set(e.part, { dv: 0, F: pull(e) });
    const mass = () =>
      c.segments.reduce(
        (m, s, i) => m + (att[i] ? s.dry + prop[i] + (stock?.[i] ?? 0) : 0),
        0,
      ) + extraAt(c, prop, k);
    const litPools = tapped(c, lit, k);
    const dropping = litPools.filter(
      (s) =>
        k < c.nStages &&
        c.pools[s].cap > 0 &&
        c.segments[c.pools[s].seg].detach === k,
    );
    const watch = dropping.length ? dropping : litPools;
    const fedPools = [
      ...new Set([...all.filter(burns).map((e) => e.pool), ...litPools]),
    ];
    const tanks = byKind(fedPools, c.pools, prop);
    const cap = tanks.reduce((a, x) => a + x.cap, 0);
    const ph: Phase = {
      k,
      dv: 0,
      dvSL: 0,
      twr: 0,
      twrSL: 0,
      burn: 0,
      F: 0,
      mdot: 0,
      m0: mass(),
      propFrac: cap ? tanks.reduce((a, x) => a + x.kg, 0) / cap : 0,
      fed: tanks.some((x) => x.kg > 0),
      tanks,
      ...(each ? { each } : {}),
    };
    ph.twrSL = inAir / (ph.m0 * g);
    const uneven = new Set(lit.filter((e) => e.burn).map((e) => e.pool));
    for (let it = 0; it < 64 + 60 * uneven.size; it++) {
      const act = lit.filter((e) => fueled(c, e, k, prop));
      if (!act.length || watch.every((s) => prop[s] <= 0)) break;
      const md = new Map<number, number>();
      let Fv = 0;
      let Fs = 0;
      let mdot = 0;
      const push: [{ dv: number; F: number }, number][] = [];
      for (const e of act) {
        const left = prop[e.pool] / (c.pools[e.pool].cap || 1);
        const lim = (e.limit ?? 1) * burnShare(e, left);
        const m = engineMdot(e) * lim;
        const used = drawn(e, m);
        const from = drawsFrom(c, e, k, prop);
        for (const s of from) md.set(s, (md.get(s) ?? 0) + used / from.length);
        mdot += used;
        Fv += e.thrustVac * lim;
        const F = m * ispHere(e) * G0;
        Fs += F;
        const own = each?.get(e.part);
        if (own) {
          push.push([own, F]);
          if (it === 0) own.F = F;
        }
      }
      const m0 = mass();
      if (it === 0) {
        ph.F = Fv;
        ph.mdot = mdot;
        ph.twr = Fv / (m0 * g);
        ph.twrSL = (Fs + inAir) / (m0 * g);
      }
      let dt = Infinity;
      md.forEach((m, s) => (dt = Math.min(dt, prop[s] / m)));
      // What burns by a curve is gone through in fiftieths.
      for (const s of uneven) {
        if (md.has(s))
          dt = Math.min(
            dt,
            Math.max(1e-3, (0.02 * c.pools[s].cap) / md.get(s)!),
          );
      }
      md.forEach((m, s) => (prop[s] = Math.max(0, prop[s] - m * dt)));
      const m1 = m0 - mdot * dt;
      ph.dv += (Fv / mdot) * Math.log(m0 / m1);
      ph.dvSL += (Fs / mdot) * Math.log(m0 / m1);
      for (const [own, F] of push) own.dv += (F / mdot) * Math.log(m0 / m1);
      ph.burn += dt;
    }
    out.push(ph);
  }
  return out;
}

// ---- Building helpers (also used by the editor) ----------------------------------------
export const nextId = (c: Craft) =>
  c.parts.reduce((m, p) => Math.max(m, p.id), 0) + 1;

/** Append part `def` below (or above) part `to`, on its stack node. */
export function stackOn(
  c: Craft,
  to: CraftPart | null,
  def: string,
  node: "top" | "bottom" = "bottom",
): CraftPart {
  const d = partDef(def);
  const pos: Vec3 = to
    ? [
        to.pos[0],
        node === "bottom" ? to.pos[1] - d.h : to.pos[1] + partDef(to.part).h,
        to.pos[2],
      ]
    : [0, 0, 0];
  const p: CraftPart = {
    id: nextId(c),
    part: def,
    parent: to ? to.id : -1,
    node: to ? node : "top",
    pos,
    rot: to ? to.rot : 0,
    stage: -1,
    sym: to ? to.sym : 0,
  };
  c.parts.push(p);
  return p;
}

/** How far a round hull's side leans in toward its top, radians: none on a flat-sided part or a side one, whose faces stand straight. */
export const leanOf = (d: PartDef) =>
  d.box || d.kind === "radial" || !(d.h > 0)
    ? 0
    : Math.atan2(d.rBot - d.rTop, d.h);
/** How round the hull is where a part on its side sits on it: its radius there, Infinity on a flat face or nothing round. */
export function seatRadius(
  p: { def: string; pos: Vec3; rot: number; pitch?: number; roll?: number },
  on: { def: string; pos: Vec3; rot: number; pitch?: number; roll?: number },
): number {
  const d = partDef(p.def);
  const od = partDef(on.def);
  if (od.box || od.kind === "radial" || !od.srfTarget || !(od.h > 0))
    return Infinity;
  const turn = (q: typeof p) => ({
    rot: q.rot,
    pitch: q.pitch ?? 0,
    roll: q.roll ?? 0,
  });
  const at = add(p.pos, orient(turn(p), [-d.srfR, d.srfY ?? d.h / 2, 0]));
  const l = unorient(turn(on), sub(at, on.pos));
  return (
    od.rBot + ((od.rTop - od.rBot) * Math.max(0, Math.min(od.h, l[1]))) / od.h
  );
}
/**
 * It leans with a sloping hull it is fixed to: not a wheel (it stands on the ground), an engine or a side decoupler (what pushes
 * keeps in line with the stack), a fin, wing or air brake (they meet the air as they are set), or a stand-in (what it stands for
 * is unknown: it may hold a booster).
 */
export const upOnSlope = (d: PartDef) =>
  !d.tire &&
  !d.engine &&
  !d.fin &&
  !d.airbrake &&
  d.kind !== "radial" &&
  !d.stand;
/**
 * Pose of part `def` surface-attached at craft-space point p with outward horizontal normal n. On `on`, a hull that narrows or
 * widens, it leans with the hull's side (roll about its own Z), its back flat on it at p (if upOnSlope). A docking port stands on
 * its foot instead, looking out square to the hull, its base sunk into it (portSink; r: the hull's radius there).
 */
export function surfacePose(
  def: string,
  p: Vec3,
  n: Vec3,
  on?: PartDef,
  r = 0,
): { pos: Vec3; rot: number; roll?: number } {
  const d = partDef(def);
  const a = on && upOnSlope(d) ? leanOf(on) : 0;
  if (onFoot(d)) {
    const sink = portSink(d, on?.box || on?.kind === "radial" ? 0 : r);
    const back = sink * Math.cos(a);
    return {
      pos: [p[0] - n[0] * back, p[1] - sink * Math.sin(a), p[2] - n[2] * back],
      rot: Math.atan2(-n[2], n[0]),
      roll: a - Math.PI / 2, // its up (+Y) turned to its out (+X), which rot points along n
    };
  }
  const y = d.srfY ?? d.h / 2;
  // (srfR, -srfY, 0) of its own, the way from its attach point to its origin, turned by the lean
  const out = d.srfR * Math.cos(a) + y * Math.sin(a);
  const pos: Vec3 = [
    p[0] + n[0] * out,
    p[1] + d.srfR * Math.sin(a) - y * Math.cos(a),
    p[2] + n[2] * out,
  ];
  const rot = Math.atan2(-n[2], n[0]);
  return Math.abs(a) > 1e-4 ? { pos, rot, roll: a } : { pos, rot };
}

/** The point on a side of a flat-sided part (PartDef.box) that something put at p fixes to: halfway up, on the face p is nearest, and n out of it. */
export function boxFace(
  t: { pos: Vec3; rot: number },
  d: PartDef,
  p: Vec3,
  snap = (v: number) => v,
): { p: Vec3; n: Vec3 } {
  const [hx, hz] = d.box!;
  const l = rotY([p[0] - t.pos[0], 0, p[2] - t.pos[2]], -t.rot);
  const onX = Math.abs(l[0]) / hx >= Math.abs(l[2]) / hz;
  const along = (v: number, most: number) =>
    Math.max(-most, Math.min(most, snap(v)));
  const out = (onX ? Math.sign(l[0]) : Math.sign(l[2])) || 1;
  const [lo, hi] = flatSide(d); // a side only where it is flat
  const at = rotY(
    onX
      ? [out * hx, 0, Math.max(lo, Math.min(hi, snap(l[2])))]
      : [along(l[0], hx), 0, out * hz],
    t.rot,
  );
  return {
    p: [t.pos[0] + at[0], t.pos[1] + d.h / 2, t.pos[2] + at[2]],
    n: rotY(onX ? [out, 0, 0] : [0, 0, out], t.rot),
  };
}
/** A part put at pos and rot on a flat-sided one, and its copies: reflected left and right, and with more than two, front and back too. Those that would be in one place are left out. */
export function boxCopies(
  t: { pos: Vec3; rot: number },
  pos: Vec3,
  rot: number,
  n: number,
): {
  pos: Vec3;
  rot: number;
  /** a reflection of the first, not a turn */ flip?: true;
}[] {
  const [x, y, z] = rotY(
    [pos[0] - t.pos[0], pos[1] - t.pos[1], pos[2] - t.pos[2]],
    -t.rot,
  );
  const a = rot - t.rot;
  const all: [number, number, number, boolean?][] = [
    [x, z, a],
    [-x, z, Math.PI - a, true],
    [x, -z, -a, true],
    [-x, -z, a + Math.PI],
  ];
  return all
    .slice(0, n > 2 ? 4 : Math.max(1, n))
    .filter(
      (c, i) =>
        !all
          .slice(0, i)
          .some((o) => Math.hypot(o[0] - c[0], o[1] - c[1]) < 0.01),
    )
    .map((c) => {
      const at = rotY([c[0], y, c[1]], t.rot);
      return {
        pos: [t.pos[0] + at[0], t.pos[1] + at[1], t.pos[2] + at[2]] as Vec3,
        rot: c[2] + t.rot,
        ...(c[3] ? { flip: true as const } : {}),
      };
    });
}

/** n copies of a part round `to`, its middle `y` above the bottom of it; turn: where the first one goes, radians. */
export function ring(
  c: Craft,
  to: CraftPart,
  part: string,
  n: number,
  y: number,
  sym: number,
  turn = 0,
): CraftPart[] {
  const d = partDef(to.part);
  const r = d.rBot + (d.rTop - d.rBot) * Math.max(0, Math.min(1, y / d.h)); // its girth there
  return Array.from({ length: n }, (_, i) => {
    const u = rotY([1, 0, 0], turn + (2 * Math.PI * i) / n);
    const at = surfacePose(
      part,
      [to.pos[0] + u[0] * r, to.pos[1] + y, to.pos[2] + u[2] * r],
      u,
      d,
    );
    const p: CraftPart = {
      id: nextId(c),
      part,
      parent: to.id,
      node: "surface",
      pos: at.pos,
      rot: at.rot,
      ...(at.roll ? { roll: at.roll } : {}),
      stage: -1,
      sym,
    };
    c.parts.push(p);
    return p;
  });
}
/** A cabin in it with no heat shield of its own width under it, or under the cabins and adapters it stands on: it won't come home from orbit. */
export const unshielded = (c: Craft): boolean => {
  const kept = (p: CraftPart, wide: number): boolean =>
    c.parts.some((q) => {
      const s = partDef(q.part);
      if (
        Math.hypot(q.pos[0] - p.pos[0], q.pos[2] - p.pos[2]) > 0.05 ||
        Math.abs(q.pos[1] + s.h - p.pos[1]) > 0.05
      ) {
        return false;
      }
      return s.kind === "shield"
        ? s.rTop >= 0.95 * wide
        : (!!s.crew || s.kind === "adapter") && kept(q, Math.max(wide, s.rBot));
    });
  return c.parts.some((p) => {
    const d = partDef(p.part);
    return !!d.crew && !d.crew.sit && !kept(p, d.rBot);
  });
};
/** Why a craft can't be launched as it is (null: it can). */
export const cantFly = (c: Craft): string | null =>
  !c.parts.length
    ? "Build something first"
    : !compile(c).engines.some((e) => e.stage >= 0) &&
        !c.parts.some((p) => partDef(p.part).tire?.motor) &&
        !(
          c.parts.some((p) => partDef(p.part).tire) &&
          c.parts.some((p) => (partDef(p.part).fin?.area ?? 0) >= 1)
        ) /* a glider: the winch pulls it up */
      ? "No staged engine: add an engine"
      : null;
export const cloneCraft = (c: Craft): Craft => JSON.parse(JSON.stringify(c));
const here = (id: string) =>
  PART.has(baseId(id)) || (isStandId(id) && hasPart(id)); // a version that has gone is the usual one
/** While a stand-in is in a part's place, its own name is on it too (fitted). Never saved, so no field of CraftPart. */
type Stood = (CraftPart | LoosePart) & { was?: string };
export const wasOf = (p: CraftPart | LoosePart) => (p as Stood).was;
const everyPart = (c: Craft): Stood[] => [
  ...c.parts,
  ...(c.loose ?? []).flatMap((l) => l.parts),
];
/** Ids of the parts a saved craft uses that this game doesn't have (removed, renamed, or from a plugin that's off). */
export const missingParts = (c: Craft): string[] =>
  [...new Set(everyPart(c).map((p) => p.part))].filter((id) => !here(id));
/** The craft under its own names again: as it is saved. */
export function honest(c: Craft): Craft {
  const out = cloneCraft(c);
  for (const p of everyPart(out)) {
    if (p.was && isStandId(p.part)) p.part = p.was;
    delete p.was;
  }
  return out;
}
/** The craft as it can be flown here: a stand-in for each part that is missing. A copy. */
export function fitted(c: Craft): Craft {
  const out = honest(c);
  for (const p of everyPart(out)) {
    if (here(p.part)) continue;
    p.was = p.part;
    p.part = standing.get(p.was) ?? blankStand(baseId(p.was));
  }
  return out;
}
