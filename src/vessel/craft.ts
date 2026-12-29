import { facesOf } from "./pointSize";
import { joinsOf } from "./joins";
import type { Rest } from "./pose";
import type { PartAct } from "../sim/buttonRuns";
export type { PartAct };
import { airShare } from "./engineAir";
import { byKind, type Held } from "./propellants";
import { along, type Curve, inAir } from "./curve";
import { RESOURCES } from "./resources";
import { drawn, extraAt, makePools, marksOf, toldBy } from "./pools";
import { dropShip, type Now } from "./shipFuel";
import { withLocks } from "./lockedFuel";
import { G0, monoIn } from "../config";
import { add, rotY, sub, type Vec3 } from "../sim/vec";
import { earned, level, type Level } from "../sim/bodies";
import {
  BLUNT_WAVE,
  hullDrag,
  outlineOf,
  shown,
  turnedBy,
  widens,
  type Side,
} from "../sim/aero";
import { bayed, leads, piecesOf } from "./shell";
import type { ModuleStates } from "../modules/types";
import { heldIn, type Item } from "./inventory";
import { dryKg, platingKg } from "./plating";
import { baseId } from "./versions";
import { MOST } from "./partFile";
import { blankStand, isStandId, standing } from "./standIn";
import {
  bareTemp,
  ablatorOf,
  crashOf,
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
import { bothWays, drawsFrom, fueled, gives, portBefore, tapped } from "./feed";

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
  least?: number; // engine: what it never goes under while it is lit, 0..1 of full (at most limit); 0 if unset
  mode?: string; // engine: which of its modes it launches in (the id); the first if unset
  held?: true; // tank: what it holds was picked by hand, and matching tanks to engines leaves it (match.ts)
  plate?: 1 | 2; // command module: radiation plating, light or heavy (vessel/plating.ts); none if unset
  feeds?: boolean; // side decoupler: what hangs on it gives its propellant to what it hangs from (feed.ts)
  valve?: true; // docking port: what is built on it shares no fuel with the rest of the ship until `feeds` (feed.ts). Without it (a ship from before) fuel goes through
  pri?: number; // tank: drawn before those of a lower priority (tanks.ts); 0 if unset
  lock?: true; // tank: gives nothing, and is weight (tanks.ts)
  shroud?: boolean; // stack decoupler under an upper-stage engine: false drops its interstage shroud
  hot?: boolean; // decoupler: hot staging, the engines of its staging light before it lets go (its part's hotStage if unset)
  ship?: number; // in ships that docked: which one it is part of (Craft.ships)
  docked?: AttachNode; // a docking port joined to its parent's: the end of it they meet at
  /** Held by a grabber (GRIP, GRAB): where on the held one of the two, in its own axes, and the way out of it there. */
  grab?: { at: Vec3; dir: Vec3 };
  act?: PartAct[]; // what it does when its action buttons are pressed (src/modules/buttons.ts)
  once?: string; // the part it was, where one that isn't in the game was replaced (vessel/replace.ts)
  /** Fairing base or decoupler: its shell as it was, used instead of working it out from the parts around it. The builder drops it. */
  cover?: KeptShell;
}
/** A shell that stays as it was: radius, and height from the top of the part that makes it, m. */
export interface KeptShell {
  r: number;
  h: number;
}
/** A shell as a save, a file or another player says it: nothing unless the part makes one and both numbers are in range. */
export function keptShell(x: unknown, part: string): Pick<CraftPart, "cover"> {
  if (!hasPart(part)) return {};
  const d = partDef(part);
  if (!d.fairing && d.kind !== "decoupler") return {};
  const { r, h } = (x ?? {}) as Partial<Record<keyof KeptShell, unknown>>;
  const ok = (n: unknown, most: number): n is number =>
    typeof n === "number" && n > 0 && n <= most;
  // Twice the widest and the tallest a part may be (partFile.ts): 120 by 400 m.
  return ok(r, 2 * MOST.rTop) && ok(h, 2 * MOST.h) ? { cover: { r, h } } : {};
}
/**
 * A design carries no kept shell, only a ship in flight that was cut does: whatever is saved, opened or launched as a design goes
 * through this (in place).
 */
export function asDesign<C extends { parts: CraftPart[] }>(c: C): C {
  for (const p of c.parts) delete p.cover;
  return c;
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
  least?: number;
  mode?: string;
  color?: string;
  paint?: string;
  mod?: ModuleStates;
  inv?: Item[];
  feeds?: boolean;
  valve?: true;
  act?: PartAct[];
  once?: string;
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
/**
 * The end of a decoupler that lets go where that is not the one it hangs by (PartDef.release; own: byOf): a point's name,
 * "others" (every end but that one) or "both". Undefined: it lets go of what it is fixed to and leaves with what hangs on it, as every one does that says nothing.
 */
export const farEnd = (d: Pick<PartDef, "release">, own: AttachNode) =>
  d.release !== undefined && d.release !== own ? d.release : undefined;
/** The stage piece a decoupler lets go: its own, or what hangs on the end that it lets go of. */
export const cutSeg = (
  c: { parts: readonly Pick<CPart, "seg" | "cuts">[] },
  i: number,
) => c.parts[i].cuts ?? c.parts[i].seg;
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
const children = (c: { parts: readonly CraftPart[] }) => {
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
// One whose part names another end (PartDef.release) stays, and what is on that end
// leaves; "both": it leaves by itself, and so does what hangs on it.
interface Seg {
  head: CraftPart | null;
  /** The decoupler or port that lets it go: its head, or the part its head hangs on. */
  cut: CraftPart | null;
  /** Its head only keeps fuel from passing (PartDef.feed, or a docking port: CraftPart.valve): it never leaves by itself. */
  never?: true;
  parts: CraftPart[];
  kids: Seg[];
  parent: Seg | null;
  radial: boolean;
}

export function segments(c: { parts: readonly CraftPart[] }): {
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
    const up = by.get(p.parent);
    const d = partDef(p.part);
    const far = p !== root && isDecoupler(d) && !p.docked && farEnd(d, byOf(p));
    // What hangs on the end of a decoupler that lets go there: a piece of its own, off the one the decoupler is on.
    const let_ =
      up && isDecoupler(partDef(up.part)) && !up.docked && up !== root
        ? farEnd(partDef(up.part), byOf(up))
        : undefined;
    if (
      !p.docked &&
      let_ &&
      (let_ === "both" || let_ === "others" || let_ === p.node)
    ) {
      const on = let_ === "both" ? (seg.parent ?? seg) : seg;
      const s: Seg = {
        head: p,
        cut: up!,
        parts: [],
        kids: [],
        parent: on,
        radial: partDef(up!.part).kind === "radial" || sideways(p, up),
      };
      on.kids.push(s);
      all.push(s);
      seg = s;
    } else if (
      p !== root &&
      ((isDecoupler(d) && (!far || far === "both")) || p.docked)
    ) {
      // One on a sideways point drops like a side booster.
      const s: Seg = {
        head: p,
        cut: p,
        parts: [],
        kids: [],
        parent: seg,
        radial: d.kind === "radial" || (isDecoupler(d) && sideways(p, up)),
      };
      seg.kids.push(s);
      all.push(s);
      seg = s;
    } else if (
      p !== root &&
      ((!isDecoupler(d) && d.kind !== "dock" && d.feed !== undefined) ||
        portBefore(p, up, c.parts))
    ) {
      // No fuel through it: it and what hangs on it keep their own.
      const s: Seg = {
        head: p,
        cut: portBefore(p, up, c.parts) ?? p,
        never: true,
        parts: [],
        kids: [],
        parent: seg,
        radial: false,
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
    cut: null,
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
  // (a piece that only keeps its fuel to itself, Seg.never, stages as part of what it hangs on)
  const whole = (s: Seg): Seg[] => [
    s,
    ...s.kids.filter((k) => k.never).flatMap(whole),
  ];
  const kidsOf = (s: Seg) =>
    whole(s).flatMap((x) => x.kids.filter((k) => !k.never));
  const engines = (s: Seg) =>
    whole(s).flatMap((x) =>
      x.parts.filter((p) => {
        const e = partDef(p.part).engine;
        return e && !e.onDrop; // (one that fires as its piece is dropped is in no stage)
      }),
    );
  const deepEngines = (s: Seg): CraftPart[] => [
    ...engines(s),
    ...kidsOf(s).flatMap(deepEngines),
  ];
  const build = (s: Seg): Ev[] => {
    let ev: Ev[] = [];
    for (const k of kidsOf(s).filter((k) => !k.radial)) {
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
    const radial = kidsOf(s).filter((k) => k.radial);
    ev.push({
      ign: [...engines(s), ...radial.flatMap(deepEngines)],
      drop: [
        ...new Set(
          kidsOf(s)
            .filter((k) => !k.radial)
            .map((k) => k.cut!),
        ),
      ],
    });
    if (radial.length)
      ev.push({ ign: [], drop: [...new Set(radial.map((k) => k.cut!))] });
    return ev;
  };
  const evs = build(root).filter((e) => e.ign.length || e.drop.length);
  // Fairings jettison in their own event right after the stage carrying them lights up.
  const { of } = segments(c);
  for (const f of c.parts.filter((p) => partDef(p.part).fairing)) {
    const base = (s: Seg): Seg => (s.never && s.parent ? base(s.parent) : s);
    const seg = base(of.get(f.id)!);
    const e = evs.findIndex((ev) =>
      ev.ign.some((p) => base(of.get(p.id)!) === seg),
    );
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
  /** A decoupler that stays and lets go of what hangs on one end (PartDef.release): that piece. */
  cuts?: number;
  /** The pool its propellant goes into. */ pool: number;
  color?: string;
  paint?: string;
  mod?: ModuleStates;
  /** What is packed in its locker, and what that weighs, kg (already in its segment's dry mass). */ inv?: Item[];
  kg?: number;
  sym?: number;
  /** Drawn before lower ones (CraftPart.pri). */ pri?: number;
  /** Gives nothing (CraftPart.lock). */ lock?: true;
  /** The event it goes at (CraftPart.stage), if it has one. */ stage?: number;
  /** Radiation plating (CraftPart.plate): its mass is in its segment's dry mass. */ plate?:
    1 | 2;
}
/** Those of these fields that it has. */
const some = <T extends object, K extends keyof T>(x: T, keys: K[]) =>
  Object.fromEntries(keys.filter((k) => x[k]).map((k) => [k, x[k]])) as Partial<
    Pick<T, K>
  >;
/** The Isp of an engine: what its own file says, on every level. */
export const ispNow = (
  e: Pick<EngineSpec, "ispVac" | "ispSL" | "isp">,
): Pick<EngineSpec, "ispVac" | "ispSL" | "isp"> => ({
  ispVac: e.ispVac,
  ispSL: e.ispSL,
  ...(e.isp && { isp: e.isp }),
});
/** By the world's level: how much of an engine's lowest throttle counts. */
const LEAST: Record<Level, number> = { easy: 0, standard: 0.5, hard: 1 };
/**
 * The least of its thrust that a solid motor can be built for, where its part doesn't say. A real grain is cast for its push:
 * a slower mixture or a thicker web gives about half as much from the same case for twice as long, and little below that.
 */
const SOLID_LEAST = 0.5;
/** The lowest throttle (of a solid motor: the lowest it can be set to before launch) and the starts of an engine in this world; neither where it has no such limit. Starts are limited only in free building on Hard. */
export function limitsNow(
  e: Pick<EngineSpec, "throttleable" | "throttleMin" | "starts">,
): Pick<EngineSpec, "throttleMin" | "starts"> {
  const least = e.throttleable
    ? (e.throttleMin ?? 0) * LEAST[level]
    : e.throttleMin || SOLID_LEAST;
  const counted = level === "hard" && !earned && e.throttleable;
  const starts = counted ? (e.starts ?? 0) : 0;
  return {
    ...(least ? { throttleMin: least } : {}),
    ...(starts ? { starts } : {}),
  };
}
/** What an engine runs at when asked for this share of its thrust: its lowest, if that is more. At 0 it is off, but for a solid motor, which can't be. */
export const heldTo = (
  e: Pick<CEngine, "throttleable" | "throttleMin">,
  share: number,
) => (share > 0 || !e.throttleable ? Math.max(share, e.throttleMin ?? 0) : 0);
/** The thrust limit a part of a design flies with, 0 to 1: a solid motor's is never under the least it can be made for. */
export const flownLimit = (p: Pick<CraftPart, "part" | "limit">) => {
  const e = partDef(p.part).engine;
  return e && !e.throttleable && p.limit !== undefined
    ? Math.max(p.limit, limitsNow(e).throttleMin!)
    : p.limit;
};
/** The share of full thrust an engine is at when `asked` of it, 0 to 1: its two limits are where nothing and all of it land. Nothing asked: off. */
export const shareOf = (
  e: Pick<CEngine, "throttleable" | "throttleMin">,
  asked: number,
  least: number,
  limit: number,
) => heldTo(e, asked > 0 ? least + asked * (limit - least) : 0);
/** Sets it, as it will fly. */
export function setLimit(p: CraftPart, limit: number) {
  p.limit = limit;
  p.limit = flownLimit(p);
  if (p.limit! >= 1) delete p.limit;
  if (p.least !== undefined) setLeast(p, p.least);
}
/** The lower end of an engine's limit, never past the upper one. A solid motor has none. */
export function setLeast(p: CraftPart, least: number) {
  const to = Math.min(least, p.limit ?? 1);
  if (to > 0 && partDef(p.part).engine?.throttleable !== false) p.least = to;
  else delete p.least;
}
/** The numbers of an engine's flight: what the sim and the builder's Δv work from. */
const numbersOf = (e: Omit<EngineSpec, "modes">) => ({
  thrustVac: e.thrustVac,
  ...ispNow(e),
  throttleable: e.throttleable,
  ...limitsNow(e),
  gimbal: ((e.gimbal ?? (e.throttleable ? 5 : 0)) * Math.PI) / 180,
  ...(e.gimbalSpeed ? { swing: (e.gimbalSpeed * Math.PI) / 180 } : {}),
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
  /** N·s its decoupler shoves it off with, where that part says (PartDef.push) */ shove?: number;
} // detach: event index, -1 never
/**
 * Propellant of one kind in one stage piece: what a flight keeps one number for (Flight.prop[]). The first pool of each
 * stage piece sits at that piece's own index, further ones come after; ships so far have just that one each.
 */
export interface CPool {
  seg: number;
  /** What it holds (propellants.ts). */ fuel: string;
  /** kg, full */ cap: number;
  /** The solid motor whose own grain it is, by part: nothing else burns from it. */ part?: number;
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
  /** What it never goes under while lit (CraftPart.least). */ least?: number;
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
  /** rad/s it swings at, where its part says (the flight's own where not). */ swing?: number;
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
  | "swing"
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
    swing: _g,
    ...rest
  } = e;
  return { ...rest, ...own, mode: k };
}
/** What is in a ship as it flies, and how far it has staged. */
export interface Filled extends Now {
  stageIdx: number;
  /** kg, by pool. */ prop: number[];
  /** kg of each resource aboard. */ stores?:
    Record<string, number> | undefined;
}
/** The same, with how its engines stand, by part. Read from a snapshot by flownAs (sim/switches.ts), from a save by savedAs (feed.ts). */
export interface AsFlown extends Filled {
  /** Those that don't run: switched off, broken, or out with no start left. */
  off: readonly number[];
  limits: readonly (readonly [number, number])[];
  /** Left out: `c` has them in the mode they run in. */
  modes?: readonly (readonly [number, number])[] | undefined;
  /** No power for electric ones. */ flat: boolean;
}
/** The ship with the engines it can really use: those that work, in the mode and at the limit they are set to. */
export function asItIs(
  c: Compiled,
  s: Pick<AsFlown, "off" | "limits" | "modes" | "flat" | "lost">,
): Compiled {
  const limits = new Map(s.limits);
  const modes = new Map(s.modes);
  return {
    ...c,
    engines: c.engines.flatMap((x) => {
      const k = modes.get(x.part);
      const e = k === undefined ? x : inMode(x, k);
      const limit = heldTo(e, limits.get(e.part) ?? 1);
      return s.off.includes(e.part) ||
        s.lost?.includes(e.part) ||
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
  half?: number;
  fullAt?: number;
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
  /** The way in to a crew hatch behind it. */ door?: FairingDoor;
}
/**
 * Two leaves in a fairing's side, right before a hatch. Open while the crew arm is there. turn: the way they face, about +Y
 * from +Z on toward +X (rad); off: how far their middle is to the side of the shell's (on toward the greater angle);
 * half: half as wide as they are; y0 to y1 in craft space.
 */
export interface FairingDoor {
  turn: number;
  off: number;
  half: number;
  y0: number;
  y1: number;
}
/** From which angle to which such a door is, in a shell of radius r. */
export const doorSpan = (d: FairingDoor, r: number): [number, number] => [
  d.turn + Math.asin((d.off - d.half) / r),
  d.turn + Math.asin((d.off + d.half) / r),
];
/** How far below the middle of a hatch the floor of the way to it is, m. */
export const SILL = 0.42;
/** A hatch to get in by from outside: its middle, and the way it faces (level), in craft space. */
export interface Hatchway {
  part: number;
  at: Vec3;
  out: Vec3;
}
type Stands = Pick<CPart, "def" | "pos" | "rot" | "pitch" | "roll">;
/** The one the crew get in by at the pad: the highest with nothing in front of it, else the highest (null: none in a side). */
export function mainHatch(parts: readonly Stands[]): Hatchway | null {
  const all = parts
    .flatMap((p, part): Hatchway[] => {
      const crew = partDef(p.def).crew;
      if (!crew || crew.sit) return [];
      const way = orient(p, [0, 0, -1]);
      const l = Math.hypot(way[0], way[2]);
      if (l < 0.6) return [];
      const at = add(p.pos, orient(p, crew.hatch));
      return [{ part, at, out: [way[0] / l, 0, way[2] / l] }];
    })
    .sort((a, b) => b.at[1] - a.at[1]);
  const free = ({ part, at, out }: Hatchway) =>
    !parts.some((q, i) => {
      const d = partDef(q.def);
      const r = Math.max(d.rTop, d.rBot);
      const [x, z] = [q.pos[0] - at[0], q.pos[2] - at[2]];
      return (
        i !== part &&
        q.pos[1] < at[1] + 1.2 &&
        q.pos[1] + d.h > at[1] - SILL &&
        x * out[0] + z * out[2] > r &&
        Math.abs(x * out[2] - z * out[0]) < r + 0.3
      );
    });
  return all.find(free) ?? all[0] ?? null;
}
/** How far a ship is turned about its axis (rad) as it is stood on a pad, for that hatch to face the crew's walkway. */
export function padTurn(parts: readonly Stands[]): number {
  const h = mainHatch(parts);
  if (!h) return 0;
  const turn = Math.PI - Math.atan2(h.out[0], h.out[2]);
  const t = Math.atan2(Math.sin(turn), Math.cos(turn));
  return Math.abs(t) < 1e-6 ? 0 : t;
}
/** For the hatch the crew get in by, if it is in there. */
function doorOf(
  { at, out }: Hatchway,
  f: Pick<CFairing, "x" | "z" | "r" | "y0" | "y1">,
): FairingDoor | undefined {
  const [x, z] = [at[0] - f.x, at[2] - f.z];
  const off = x * out[2] - z * out[0];
  const y0 = at[1] - SILL - 0.06;
  const y1 = Math.min(y0 + 1.95, f.y1 - 0.1);
  const half = Math.min(0.62, f.r * 0.6, f.r * 0.95 - Math.abs(off));
  if (y0 < f.y0 || Math.hypot(x, z) > f.r || y1 - y0 < 1.2 || half < 0.4)
    return;
  return { turn: Math.atan2(out[0], out[2]), off, half, y0, y1 };
}
/**
 * An interstage shroud: an open cylinder of radius r from y0 to y1 around an upper-stage engine,
 * standing on the decoupler below it and leaving with the lower stage (segment seg).
 */
export interface CShroud {
  def: string;
  paint?: string;
  seg: number;
  dec: number; // the part that makes it: the decoupler, or for a skirt the engine
  skirt?: true; // an engine's skirt out to the tank above it: of no weight of its own, never dropped or kept apart
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
}
const SHROUD_AREAL = 10; // kg per m² of composite skin
/** kg of an interstage shroud. */
export const shroudKg = (s: { r: number; y0: number; y1: number }) =>
  2 * Math.PI * s.r * (s.y1 - s.y0) * SHROUD_AREAL;
/** The part at one end of the stack: its temperature limit (K) and leading-face radius for heating (m). */
export interface CHeat {
  name: string;
  limit: number;
  rn: number;
  id: number;
  shield?: boolean;
  /** An underside with ablator: kg/m² when new, and the limit of what is behind once it is gone (sim/skin.ts). */
  ablator?: number;
  bare?: number;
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
  /** What hard g has done to them (src/sim/gLoad.ts), 0..1 each: their sight greys out; they are ill of it. Absent: nothing. */
  grey?: number;
  queasy?: number;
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
  /** Its paint mode (Craft.theme). */ theme?: string;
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
  tough: boolean[]; // only capsules, chutes and legs left: it comes down as its capsule does
  /** m/s of a blow such a stage takes all over: what its capsule does (0: it is no such stage). */ home: number[];
  heatTop: CHeat[];
  heatBot: CHeat[]; // the faces that meet the airflow nose-first / tail-first
  // Indexed by event:
  labels: string[];
  detaches: boolean[];
  /** A decoupler of that event stages hot: its engines light first (sim/flight.ts fireStage). */
  hot: boolean[];
}

/** A distress beacon: what marks the crew thrown clear of a destroyed ship (src/world/castaways.ts). Not a ship to run into. */
export const BEACON = "light.strobe";
/** The life raft, blown up (parts/raft.open): the beacon rides on it. */
export const RAFT = "raft.open";
/** What this is the first part of is no ship: people thrown clear of one, waiting. */
export const isAdrift = (first?: string) => first === BEACON || first === RAFT;

/** A person on their own, as a ship of one part (src/world/persons.ts). */
export const SUIT = "own.suit";
export const isPerson = (first?: string) => first === SUIT;

/** One entry of the lists of a compiled ship that go by k. */
export interface StageShape {
  bottom: number;
  bottomStowed: number;
  top: number;
  area: number;
  cd: number;
  wave: number[] | undefined;
  back: number;
  side: Side;
  legs: boolean;
  tough: boolean;
  home: number;
  heatTop: CHeat;
  heatBot: CHeat;
}
const aslant = (def: string, n: AttachNode) => {
  const x = nodeOf(partDef(def), n);
  return !!x && !facing(x);
};
/** The shape of a ship once k stage events have fired, and what the air makes of it. lost: parts that have come off it besides. */
export function stageShape(
  c: Pick<Compiled, "parts" | "segments" | "fairings" | "joints">,
  k: number,
  lost?: ReadonlySet<number>,
): StageShape {
  const { parts, joints } = c;
  // A ship with parts on named points (engine plates, hubs) is counted by its columns, not by its axis; every other ship the way it always was.
  const onPoint = parts.map((p) => !!p.via?.some(isNamed));
  const plated = onPoint.includes(true);
  // With something on a sideways point parts lie any way round too: they are counted the tilted way, and only then.
  const lean = parts.some(
    (p) =>
      p.via && (aslant(parts[p.on!].def, p.via[0]) || aslant(p.def, p.via[1])),
  );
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
  const here = new Set(
    parts.filter((p, i) => attachedAt(c, p.seg, k) && !lost?.has(i)),
  );
  const on = (p: CPart) => here.has(p);
  const fairings = c.fairings.filter((f) => attachedAt(c, f.seg, k));
  let lo = Infinity;
  let hi = -Infinity;
  let rAxis = 0;
  let blunt = true;
  let hasLegs = false;
  let capsuleOnly = true;
  let toughPod = false;
  let podTakes = 0;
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
  const stowed = bayed(parts)(on);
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
      cabin(d) || (d.kind === "adapter" && Math.max(d.rTop, d.rBot) <= homely);
    const body =
      !small && !like && !["pod", "chute", "shield"].includes(d.kind);
    if (body) blunt = false;
    if (d.kind === "leg" || folds(d)) hasLegs = true;
    if (d.tough) {
      toughPod = true;
      podTakes = Math.max(podTakes, crashOf(d));
    }
    if (body && d.kind !== "leg") capsuleOnly = false;
  }
  if (homely && hi - lo > 8 * homely) blunt = capsuleOnly = false;
  for (const f of fairings) {
    hi = Math.max(hi, f.y1 + f.nose);
    rAxis = Math.max(rAxis, f.r);
    blunt = false;
    capsuleOnly = false;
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
    const layer = f === "bottom" &&
      ablatorOf(d) > 0 && {
        ablator: ablatorOf(d),
        bare: tempLimit(d, f, true),
      };
    if (f === "top" || d.kind !== "shield")
      return { name: d.short, limit: tempLimit(d, f), rn, id: i, ...layer };
    // A shield narrower than what rides behind it leaves the rest of the hull in the flow.
    const cover = d.rTop / Math.max(rAxis, d.rTop);
    const full = tempLimit(d, f);
    return {
      name: d.short,
      limit:
        cover >= 0.95
          ? full
          : bareTemp() + (full - bareTemp()) * 0.5 * cover * cover,
      rn,
      id: i,
      shield: true,
      ...layer,
    };
  };
  let ht = face(tp, "top");
  for (const [fi, f] of c.fairings.entries()) {
    if (attachedAt(c, f.seg, k) && f.y1 + f.nose >= hi - 0.01) {
      ht = { name: "Fairing", limit: 1500, rn: 0.4 * f.r, id: -2 - fi };
    }
  }
  if (!isFinite(lo)) {
    lo = 0;
    hi = 0;
    loStowed = 0;
  }
  // A column inside the width of the axis is not in the wind of its own.
  const wide = [...columns.values()].reduce(
    (s, q) => s + (q.d + q.r > rAxis + 1e-6 ? q.r * q.r : 0),
    0,
  );
  const area =
    Math.PI *
      (rAxis * rAxis +
        [...offAxis.values()].reduce((s, r) => s + r * r, 0) +
        wide) +
    across;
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
      ...fairings.map((f) => ({
        y0: f.y0,
        y1: f.y1 + f.nose / 2,
        u: u ? f.z : f.x,
        r: f.r,
      })),
    ]),
  );
  const { pieces, bits } = piecesOf(parts.filter(on), fairings);
  const met = shown(pieces, bits);
  const nose = hullDrag(pieces, area, met);
  const home = capsuleOnly && toughPod;
  return {
    bottom: lo,
    bottomStowed: loStowed,
    top: hi,
    area,
    cd: blunt ? 0.9 : nose.cd,
    wave: blunt ? BLUNT_WAVE : nose.wave,
    back: blunt ? 1 : hullDrag(pieces, area, met, true).cd / nose.cd,
    side: {
      x: seen[1], // seen along X, what is across is Z
      z: seen[0],
      nose: widens(pieces, false),
      tail: widens(pieces, true),
      bits: blunt ? undefined : turnedBy(met), // (a capsule's own drag has them in it)
      ...leads(bp >= 0 ? parts[bp] : null, home, (hi - lo) / (2 * rAxis)),
    },
    legs: hasLegs,
    tough: home,
    home: home ? podTakes : 0,
    heatTop: ht,
    heatBot: face(bp, "bottom"),
  };
}

export function compile(c: Craft): Compiled {
  const { all, of } = segments(c);
  const by = new Map(c.parts.map((p) => [p.id, p]));
  const segIdx = new Map(all.map((s, i) => [s, i]));
  // (a piece that only keeps its fuel to itself goes when what it hangs on does)
  const leaves = (s: Seg): number =>
    s.never ? (s.parent ? leaves(s.parent) : -1) : s.cut ? s.cut.stage : -1;
  const held = heldIn(c.parts);
  const segs: CSegment[] = all.map((s) => {
    let dry = 0;
    let prop = 0;
    let heavy = s.parts[0];
    let hm = -1;
    for (const p of s.parts) {
      const d = partDef(p.part);
      dry += dryKg(p) + monoIn(d) + (held.get(p.id)?.kg ?? 0);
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
      detach: leaves(s),
      ...(s.cut && partDef(s.cut.part).push !== undefined
        ? { shove: partDef(s.cut.part).push }
        : {}),
      ...(gives(s, on, c.parts)
        ? {
            feeds: segIdx.get(s.parent!)!,
            ...(bothWays(
              s.radial,
              s.parent!.parts.map((p) => partDef(p.part)),
            )
              ? { both: true }
              : {}),
          }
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
  // (a decoupler that stays: the first piece it lets go)
  const cuts = new Map<CraftPart, number>();
  all.forEach((s, i) => {
    if (
      s.cut &&
      s.cut !== s.head &&
      of.get(s.cut.id) === s.parent &&
      !cuts.has(s.cut)
    )
      cuts.set(s.cut, i);
  });
  const parts: CPart[] = c.parts.map((p) => ({
    def: p.part,
    ...(cuts.has(p) ? { cuts: cuts.get(p)! } : {}),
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
    ...(p.stage >= 0 && { stage: p.stage }),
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
        stage: spec.onDrop ? -1 : p.stage,
        ...e,
        ...(p.limit !== undefined ? { limit: heldTo(e, p.limit) } : {}),
        ...(p.least && e.throttleable ? { least: p.least } : {}),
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
    let r: number;
    let y1: number;
    if (f.cover) {
      r = f.cover.r;
      y1 = y0 + f.cover.h;
    } else {
      // A leg counts by its hull mount; folded for launch it reaches ~2.6 m up and ~0.15 m out from there.
      const baseY = (p: CraftPart) => {
        const pd = partDef(p.part);
        return pd.kind === "leg" ? p.pos[1] + (pd.srfY ?? 0) : p.pos[1];
      };
      // Off the axis on a plate, it stands in its own column: what is beside it is not under it.
      const own =
        Math.hypot(f.pos[0], f.pos[2]) > 0.01 &&
        parts.some((p) => p.via?.some(isNamed));
      const inside = c.parts.filter(
        (p) =>
          !sub.has(p.id) &&
          baseY(p) >= y0 - 0.05 &&
          (!own || Math.hypot(p.pos[0] - f.pos[0], p.pos[2] - f.pos[2]) < 0.05),
      );
      if (!inside.length) continue;
      r = d.rTop;
      y1 = y0;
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
    }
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
    const way = mainHatch(parts);
    const door = way && doorOf(way, { x: f.pos[0], z: f.pos[2], r, y0, y1 });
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
      ...(door ? { door } : {}),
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
    const y0 = dp.pos[1] + dd.h;
    let r: number;
    let y1: number;
    if (dp.cover) {
      r = dp.cover.r;
      y1 = y0 + dp.cover.h;
    } else {
      if (!eng || !low) return;
      const ed = partDef(eng.part);
      y1 = eng.pos[1] + ed.h;
      // In the open it is as wide as the stage below, to carry on its outline. Inside a fairing the shell does
      // that, so it keeps to the width of the stage it wraps.
      const covered = fairings.some(
        (f) =>
          dp.pos[1] >= f.y0 - 0.05 &&
          y1 <= f.y1 &&
          Math.hypot(dp.pos[0] - f.x, dp.pos[2] - f.z) < f.r,
      );
      r =
        Math.max(dd.rTop, ed.rTop, covered ? 0 : partDef(low.part).rTop) + 0.02;
    }
    const seg = parts[low ? c.parts.indexOf(low) : di].seg;
    segs[seg].dry += shroudKg({ r, y0, y1 });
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
  // Engine skirts: an engine narrower than the tank it hangs under gets a skin of the tank's width from its top
  // down to its nozzles, so the stack keeps its outline. It is the engine's own: its weight is in the engine's.
  c.parts.forEach((ep, ei) => {
    const ed = partDef(ep.part);
    if (!ed.engine || ep.node === "surface" || arm.has(ep.id)) return;
    const y1 = ep.pos[1] + ed.h;
    const above = [
      ...(kidsOf.get(ep.id) ?? []),
      ...(byId.has(ep.parent) ? [byId.get(ep.parent)!] : []),
    ].find(
      (q) =>
        q.node !== "surface" &&
        partDef(q.part).kind === "tank" &&
        onAxisOf(q, ep) &&
        Math.abs(q.pos[1] - y1) < 0.05 &&
        linked(q, ep),
    );
    if (!above) return;
    const r = partDef(above.part).rBot;
    const y0 =
      y1 - (ed.h - Math.max(0, ...ed.engine.nozzles.map((n) => n.len)));
    if (r < ed.rTop + 0.05 || y1 - y0 < 0.05) return;
    const inside = (s: {
      x: number;
      z: number;
      r: number;
      y0: number;
      y1: number;
    }) =>
      y1 > s.y0 &&
      y0 < s.y1 &&
      Math.hypot(ep.pos[0] - s.x, ep.pos[2] - s.z) < s.r;
    if (shrouds.some(inside) || fairings.some(inside)) return;
    shrouds.push({
      def: ep.part,
      seg: parts[ei].seg,
      dec: ei,
      skirt: true,
      x: ep.pos[0],
      z: ep.pos[2],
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
  const shapes = Array.from({ length: nStages + 1 }, (_, k) =>
    stageShape({ parts, segments: segs, fairings, joints }, k),
  );
  const each = <K extends keyof StageShape>(what: K) =>
    shapes.map((s) => s[what]);

  const labels: string[] = [];
  const detaches: boolean[] = [];
  const hot: boolean[] = [];
  for (let e = 0; e < nStages; e++) {
    hot.push(
      c.parts.some(
        (p) =>
          p.stage === e &&
          isDecoupler(partDef(p.part)) &&
          (p.hot ?? !!partDef(p.part).hotStage),
      ),
    );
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
    ...(c.theme ? { theme: c.theme } : {}),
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
    bottom: each("bottom"),
    bottomStowed: each("bottomStowed"),
    top: each("top"),
    area: each("area"),
    cd: each("cd"),
    wave: each("wave"),
    back: each("back"),
    side: each("side"),
    legs: each("legs"),
    tough: each("tough"),
    home: each("home"),
    heatTop: each("heatTop"),
    heatBot: each("heatBot"),
    labels,
    detaches,
    hot,
  };
}

// ---- Stage performance --------------------------------------------------------------
export const attachedAt = (
  c: Pick<Compiled, "segments">,
  seg: number,
  k: number,
) => {
  const d = c.segments[seg].detach;
  return d < 0 || d >= k;
};
export const engineMdot = (e: CEngine) => e.thrustVac / (e.ispVac * G0);

/** An engine's Isp in that air, s: its curve, where it has one. */
export const ispIn = (
  e: Pick<CEngine, "isp" | "ispVac" | "ispSL">,
  air: number,
) => (e.isp ? along(e.isp, air) : inAir(e.ispVac, e.ispSL, air));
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
  burnt: number; // kg it burns
  propFrac: number; // remaining / capacity of the burning segments
  fed: boolean; // something burns propellant in it, if only a jet
  /** What is in the burning tanks at the start, kind by kind, kg. */ tanks: Held[];
  /** With a place given: what each engine adds (by part), m/s and N at the start. */ each?: Map<
    number,
    { dv: number; F: number }
  >;
}
/** A stretch of a phase's burn in which the same engines run: the mass goes from m0 to m1 kg in dt s. */
export interface Burn {
  k: number;
  dt: number;
  m0: number;
  m1: number;
  engines: readonly CEngine[];
  /** kg/s out of each pool. */
  drawn: ReadonlyMap<number, number>;
  /** Their push, N, in air that presses this many times as hard as home's at the sea. */
  thrust: (pressure: number) => number;
}
/** Where the figures are for: gravity, m/s², and the air, both against home's at the sea: how dense it is (propellers) and how hard it presses (a rocket's Isp). burns: how dense ordinary air with as much oxygen is (jets; 0: nothing burns in it; bodies.ts, burnsLike). */
export interface Place {
  g: number;
  air: number;
  pressure: number;
  burns: number;
}

/**
 * Δv and TWR of each phase from k0 on, at full throttle. A phase burns until the
 * burning segments that drop first are empty (or everything, last).
 * Mutates nothing; prop is per segment. now: what else is in it as it flies (left out: as built). at: dvSL and twrSL are for there, and twr for its gravity, not for home at sea level.
 */
export function phases(
  c: Compiled,
  k0: number,
  prop0: number[],
  aboard = carriedOf(c),
  at?: Place,
  now?: Now,
  onBurn?: (b: Burn) => void,
): Phase[] {
  const v = withLocks(c, k0, prop0, aboard, now);
  return stagePhases(v.c, k0, v.prop, v.aboard, at, onBurn);
}
function stagePhases(
  c: Compiled,
  k0: number,
  prop0: number[],
  aboard: Record<string, number>,
  at?: Place,
  onBurn?: (b: Burn) => void,
): Phase[] {
  const g = at?.g ?? G0;
  // As the flight has it (engineThrust and breath).
  const ispHere = (e: CEngine) => (at ? ispIn(e, at.pressure) : e.ispSL);
  const breath = (a: EngineAir) =>
    !at
      ? 1
      : (a.oxygen ? at.burns : at.air) <= 0
        ? 0
        : airShare(a, 0, a.oxygen ? at.burns : at.air);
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
    // The next event that lets go of any of them, be it after one that only opens a parachute or drops a fairing.
    const goes = (s: number) => c.segments[c.pools[s].seg].detach;
    const held = litPools.filter((s) => c.pools[s].cap > 0 && goes(s) >= k);
    const next = Math.min(...held.map(goes));
    const dropping = held.filter((s) => goes(s) === next);
    // Dry from the start, and an event of another kind before they go: as it flies now, the rest burns on. Those that run dry
    // on the way are taken to be let go there and then, as a pilot does.
    const goOn = k === k0 && next > k && dropping.every((s) => prop[s] <= 0);
    const watch = dropping.length && !goOn ? dropping : litPools;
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
      burnt: 0,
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
      const flow: number[] = []; // kg/s, engine by engine of act
      for (const e of act) {
        const left = prop[e.pool] / (c.pools[e.pool].cap || 1);
        const lim = (e.limit ?? 1) * burnShare(e, left);
        const m = engineMdot(e) * lim;
        flow.push(m);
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
      ph.burnt += m0 - m1;
      onBurn?.({
        k,
        dt,
        m0,
        m1,
        engines: act,
        drawn: md,
        thrust: (pressure) =>
          act.reduce((F, e, i) => F + flow[i] * ispIn(e, pressure) * G0, inAir),
      });
    }
    out.push(ph);
  }
  return out;
}
/** What it can do as built: full, from the first stage on. at: there, not at home by the sea; onBurn: told of every stretch of it. */
export const built = (
  c: Compiled,
  at?: Place,
  onBurn?: (b: Burn) => void,
): Phase[] => {
  const full = c.pools.map((s) => s.cap);
  return phases(c, 0, full, undefined, at, undefined, onBurn);
};
/** The m/s in its tanks, by all the engines it has, however they are set. For what a trip costs, whether it is enough, and "No fuel". */
export const inTanks = (
  c: Compiled,
  s: Filled,
  onBurn?: (b: Burn) => void,
): Phase[] =>
  phases(c, s.stageIdx, s.prop, s.stores ?? {}, undefined, s, onBurn);
/** What it can burn now, by its engines as they stand. For how long a burn takes, and what can brake it. */
export const able = (c: Compiled, s: AsFlown): Phase[] =>
  inTanks(asItIs(c, s), s);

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
/** A capsule in it with no heat shield of its own width under it, or under the cabins and adapters it stands on: it won't come home from orbit. */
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
    // (a capsule is the way home: a station's cabins stay up)
    return d.kind === "pod" && !!d.crew && !d.crew.sit && !kept(p, d.rBot);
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
