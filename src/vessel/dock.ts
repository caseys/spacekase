import { builtPort, movesNow, pointMove } from "./pose";
import { byMagnet } from "../modules/deploy";
import type { FlightSave } from "../sim/protocol";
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
  qNorm,
  qRotate,
  qmul,
  rotY,
  scale,
  sub,
} from "../sim/vec";
import { monoIn } from "../config";
import { kgOf, lumpsOf } from "../sim/massItems";
import { powerOf } from "./power";
import { RESOURCES } from "./resources";
import { labsTo } from "../science/leftLabs";
import { NONE_YET, unsettled } from "./cargo";
import { settle } from "./tanks";
import { facing, fliesAlone, isProbe, partDef, type PartNode } from "./catalog";
import { burnedOf } from "./feed";
import { PALM, palmOf } from "./pointSize";
import { atBody, qAtWorld } from "../sim/axis";
import { gap, shapeOf, type Hull } from "../sim/hull";
import { stillOn } from "../sim/knock";
import { BODIES, surfaceVelocity } from "../sim/bodies";
import { groundUnder } from "../terrain/height";
import {
  attachedAt,
  byOf,
  compile,
  GRAB,
  GRIP,
  isGrip,
  orient,
  shroudKg,
  usualBy,
  type CPort,
  type Compiled,
  type Craft,
  type CraftPart,
  type ShipMark,
} from "./craft";
import { keysOf } from "./pools";

/**
 * Docking. Two ships joined are one ship with one design: the parts still on both, the other's hanging on the port
 * they met at. The part at the joint is marked (`docked`), and heads a segment, so each ship's tanks stay its own.
 * Craft.ships remembers whose parts are whose and how each stood by itself, to give them back when they part.
 */
export interface Side {
  name: string;
  craft: Craft;
  c: Compiled;
  s: FlightSave;
}

const tidy = (x: number) => Math.round(x * 1e9) / 1e9 || 0;
interface Posed {
  pos: Vec3;
  rot: number;
  pitch?: number;
  roll?: number;
}
export const partQ = (p: {
  rot: number;
  pitch?: number;
  roll?: number;
}): Quat =>
  qmul(
    qmul(qAxisAngle([0, 1, 0], p.rot), qAxisAngle([1, 0, 0], p.pitch ?? 0)),
    qAxisAngle([0, 0, 1], p.roll ?? 0),
  );
/** The angles (YXZ, as parts keep them) of an attitude. */
export function anglesOf(q: Quat): {
  rot: number;
  pitch: number;
  roll: number;
} {
  const X = qRotate(q, [1, 0, 0]);
  const Y = qRotate(q, [0, 1, 0]);
  const Z = qRotate(q, [0, 0, 1]);
  const s = Math.max(-1, Math.min(1, -Z[1]));
  return Math.abs(s) < 0.9999999
    ? {
        rot: Math.atan2(Z[0], Z[2]),
        pitch: Math.asin(s),
        roll: Math.atan2(X[1], Y[1]),
      }
    : { rot: Math.atan2(-X[2], X[0]), pitch: Math.asin(s), roll: 0 };
}
export interface Move {
  q: Quat;
  p: Vec3;
}
export function moved<T extends Posed>(p: T, m: Move): T {
  const a = anglesOf(qmul(m.q, partQ(p)));
  const out = {
    ...p,
    pos: add(qRotate(m.q, p.pos), m.p).map(tidy) as Vec3,
    rot: tidy(a.rot),
  };
  for (const k of ["pitch", "roll"] as const) {
    if (tidy(a[k])) out[k] = tidy(a[k]);
    else delete out[k];
  }
  return out;
}

export const qBetween = (a: Vec3, b: Vec3): Quat => {
  const d = dot(a, b);
  if (d > 1 - 1e-12) return [0, 0, 0, 1];
  if (d < -1 + 1e-12)
    return qAxisAngle(
      norm(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1])),
      Math.PI,
    );
  const c = cross(a, b);
  return qNorm([c[0], c[1], c[2], 1 + d]);
};
/**
 * Where a part stands when its point `y` is put on point `x` of `parent`, looking back at it. Straight up or down on an upright
 * parent it is as it always was; in line with the parent it takes its attitude; else it is turned the shortest way, and rolled
 * about the arm to the attitude nearest to the parent's upright one (a wheel or a light on an arm stays the right way up).
 */
export function hung(
  parent: Posed,
  x: PartNode,
  y: PartNode,
): { pos: Vec3; rot: number; pitch?: number; roll?: number } {
  const tilt = !!(parent.pitch || parent.roll);
  if (!tilt && facing(x) && facing(y) === -facing(x)) {
    return {
      pos: sub(add(parent.pos, rotY(x.at, parent.rot)), rotY(y.at, parent.rot)),
      rot: parent.rot,
    };
  }
  const Qp = partQ(parent);
  const at = add(parent.pos, qRotate(Qp, x.at));
  const inLine = dot(y.dir, x.dir) < -1 + 1e-9;
  let Q = Qp; // in line: stacked along the same axis, so the same attitude
  if (!inLine) {
    const t = scale(qRotate(Qp, x.dir), -1);
    const Qb = qBetween(y.dir, t);
    const ref = qAxisAngle([0, 1, 0], anglesOf(Qp).rot);
    const d4 = (a: Quat, b: Quat) =>
      a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    // dot(ref, R(θ)·Qb) = C cos(θ/2) + S sin(θ/2): the most when θ/2 = atan2(S, C)
    const C = d4(ref, Qb);
    const S = d4(ref, qmul([t[0], t[1], t[2], 0], Qb));
    Q = qNorm(
      qmul(
        qAxisAngle(t, Math.hypot(C, S) < 1e-12 ? 0 : 2 * Math.atan2(S, C)),
        Qb,
      ),
    );
  }
  const a = inLine
    ? { rot: parent.rot, pitch: parent.pitch ?? 0, roll: parent.roll ?? 0 }
    : anglesOf(Q);
  const out: { pos: Vec3; rot: number; pitch?: number; roll?: number } = {
    pos: sub(at, qRotate(Q, y.at)).map(tidy) as Vec3,
    rot: tidy(a.rot),
  };
  for (const k of ["pitch", "roll"] as const)
    if (tidy(a[k])) out[k] = tidy(a[k]);
  return out;
}

/** A shielded port whose nose cover isn't all the way open yet. */
export const covered = (c: Compiled, s: Pick<FlightSave, "mods">, i: number) =>
  partDef(c.parts[i].def).shape === "dockshield" &&
  (s.mods?.[i]?.deploy?.at ?? 0) < 1;
/** The docking faces nothing is fixed to, in craft space: where, and which way they look out. */
export function freePorts(
  c: Compiled,
  s: { stageIdx: number; lost?: number[]; mods?: FlightSave["mods"] },
): CPort[] {
  const on = (i: number) =>
    attachedAt(c, c.parts[i].seg, s.stageIdx) && !s.lost?.includes(i);
  return c.ports.filter(
    (p) => on(p.part) && !p.by.some(on) && !covered(c, s, p.part),
  );
}
/** Craft-space height of the point a ship's own position is at: the bottom, with the legs as they are. */
export function baseOf(
  c: Compiled,
  s: Pick<FlightSave, "stageIdx" | "mods">,
): number {
  const leg = c.parts.findIndex(
    (p) => partDef(p.def).modules?.deploy?.group === "gear",
  );
  return (leg >= 0 && s.mods?.[leg]?.deploy?.open ? c.bottom : c.bottomStowed)[
    s.stageIdx
  ];
}

// ---- Trees ------------------------------------------------------------------------------------------
/** The same parts, hanging on part `id` instead: each link turns round, so what a child hung by is what its old parent hangs on now. */
function reroot(parts: CraftPart[], id: number) {
  const by = new Map(parts.map((p) => [p.id, p]));
  const path: CraftPart[] = [];
  for (let p = by.get(id); p; p = by.get(p.parent)) path.push(p);
  const was = path.map((p) => ({
    node: p.node,
    by: byOf(p),
    docked: p.docked,
    grab: p.grab,
  }));
  for (let i = path.length - 1; i > 0; i--) {
    const p = path[i];
    const { node, by, docked, grab } = was[i - 1];
    p.parent = path[i - 1].id;
    p.node = by;
    delete p.by;
    delete p.grab;
    if (grab) p.grab = grab;
    if (docked) p.docked = node;
    else {
      delete p.docked;
      if (node !== usualBy(p.node)) p.by = node;
    }
  }
  path[0].parent = -1;
  path[0].node = "top";
  delete path[0].docked;
  delete path[0].grab;
  delete path[0].by;
}
export const under = (parts: CraftPart[], id: number) => {
  const out = new Set([id]);
  for (let n = -1; n !== out.size;) {
    n = out.size;
    for (const p of parts) if (out.has(p.parent)) out.add(p.id);
  }
  return out;
};
/** Stages of parts that may come from several ships: what has fired is stage 0, the rest follow ship by ship. Returns how many have fired. */
export function restaged(groups: { parts: CraftPart[]; k: number }[]): number {
  const fired = groups.some((g) =>
    g.parts.some((p) => p.stage >= 0 && p.stage < g.k),
  )
    ? 1
    : 0;
  let n = fired;
  for (const { parts, k } of groups) {
    const left = [
      ...new Set(parts.filter((p) => p.stage >= k).map((p) => p.stage)),
    ].sort((a, b) => a - b);
    for (const p of parts)
      if (p.stage >= 0) p.stage = p.stage < k ? 0 : n + left.indexOf(p.stage);
    n += left.length;
  }
  return fired;
}

// ---- What is aboard -------------------------------------------------------------------------------------
export const rcsCap = (c: Compiled, on: (i: number) => boolean) =>
  c.parts.reduce((m, p, i) => m + (on(i) ? monoIn(partDef(p.def)) : 0), 0);
export const powerCap = (c: Compiled, on: (i: number) => boolean) =>
  c.parts.reduce(
    (m, p, i) => m + (on(i) ? (powerOf(partDef(p.def))?.store ?? 0) : 0),
    0,
  );
export const roomFor = (
  c: Compiled,
  on: (i: number) => boolean,
  store: string,
) =>
  c.parts.reduce(
    (m, p, i) => m + (on(i) ? (partDef(p.def).holds?.[store] ?? 0) : 0),
    0,
  );
export const massOf = ({ c, s }: Pick<Side, "c" | "s">) =>
  kgOf(lumpsOf(c, s, s.stageIdx, s.lost));

/** What of `from` goes along: its part indices there by those in the new design, and how much of what is shared. */
interface Carry {
  from: Side;
  to: Map<number, number>;
  share: {
    /** kg of its pool that part i takes with it. */ prop: (
      i: number,
    ) => number;
    /** What is in that part's own tank goes too (absent: always). */
    tank?: (i: number) => boolean;
    charge: number;
    mono: number;
    /** Of these kg (undefined: it isn't even named). */
    stores: (id: string, kg: number) => number | undefined;
  };
}
/**
 * What becomes of each field of a saved flight when ships join or part. lead: as in the save it goes on from. anew: it starts
 * again. part: kept by part number (a list, pairs or a record), so it goes with its part and gets that one's new number. chute:
 * the same, by parachute. share: as the caller shares it out. own: worked out in `contents`.
 * A field without a line here is a type error; and where nobody checked, it starts anew: old part numbers never come along.
 */
type Goes = "lead" | "anew" | "part" | "chute" | "share" | "own";
const GOES = {
  ver: "lead",
  t: "lead",
  body: "lead",
  r: "lead",
  v: "lead",
  q: "lead",
  w: "anew",
  mode: "lead",
  pf: "lead",
  qpf: "lead",
  gh: "lead",
  stageIdx: "own",
  staging: "lead", // (by part number, but it says how many parts the ship had: read on another it is let go)
  prop: "share",
  tank: "own",
  fuels: "own",
  stores: "share",
  rcsProp: "share",
  power: "share",
  chuteT: "chute",
  wound: "chute",
  thrown: "chute",
  rcsOn: "own",
  tTop: "lead",
  tBot: "lead",
  thrustDv: "lead",
  felt: "lead",
  crew: "own",
  mods: "part",
  inv: "part",
  dock: "lead",
  parcels: "own",
  plugins: "own",
  press: "part",
  worn: "part",
  strength: "own",
  lost: "part",
  unlit: "lead",
  engOff: "part",
  engLimit: "part",
  engLeast: "part",
  engMode: "part",
  engAuto: "part",
  engStarts: "part",
  burned: "own",
  pad: "anew",
  left: "own",
  throttle: "anew",
  sas: "anew",
  flats: "part",
  float: "lead",
  bob: "lead",
  wet: "lead",
  eaten: "part",
  leaks: "own",
  haze: "lead",
  shield: "lead",
  fumes: "lead",
  broken: "part",
  runs: "anew", // (a button on its way stops)
  orbited: "lead",
  behind: "lead",
} satisfies Record<keyof Required<FlightSave>, Goes>;
/** What is there from the start, before anything is brought along. */
const start = () => ({
  w: [0, 0, 0],
  throttle: 0,
  sas: "stability",
  pad: null,
  rcsProp: 0,
  stores: {},
  mods: {},
  inv: {},
  press: {},
  worn: {},
  plugins: {},
  crew: { aboard: [], out: [] },
  lost: [],
  engOff: [],
  engLimit: [],
  burned: [],
  flats: [],
  broken: [],
});
type Kept = Record<string, any>;
/** What is kept by part number, by the new numbers: of a list of parts, one of [part, ...] or a record only what goes along. */
function renumbered<T extends object>(x: T, to: Map<number, number>): T {
  const out: unknown = !Array.isArray(x)
    ? Object.fromEntries(
        [...to].flatMap(([i, n]) =>
          (x as Kept)[i] ? [[n, (x as Kept)[i]]] : [],
        ),
      )
    : typeof x[0] === "number"
      ? [...to].flatMap(([i, n]) => (x.includes(i) ? [n] : []))
      : x.flatMap(([i, ...rest]) => (to.has(i) ? [[to.get(i)!, ...rest]] : []));
  return structuredClone(out as T);
}
/**
 * Its leaks go with the tanks and the cabin they are in. A ship keeps one leaking cabin: of two, the worse. The air is thin in all
 * that was joined, and of two the thinner stays, leaking or not: it fills up by itself.
 */
function leaksInto(s: FlightSave, { c, s: f }: Side, to: Map<number, number>) {
  const l = f.leaks;
  if (!l) return;
  const had = s.leaks ?? {};
  const fuel = [...(had.fuel ?? []), ...renumbered(l.fuel ?? [], to)];
  const sealed = [...(had.sealed ?? []), ...renumbered(l.sealed ?? [], to)];
  // (a save from before the part was kept: the first cabin there is)
  const hit =
    l.cabinAt ??
    c.parts.findIndex(
      (p, i) =>
        partDef(p.def).kind === "pod" &&
        attachedAt(c, p.seg, f.stageIdx) &&
        !f.lost.includes(i),
    );
  const worse = !!l.cabin && to.has(hit) && l.cabin >= (had.cabin ?? 0);
  const { cabin, cabinAt } = worse
    ? { cabin: l.cabin, cabinAt: to.get(hit) }
    : had;
  const air = (l.air?.[0] ?? 1) < (had.air?.[0] ?? 1) ? l.air : had.air;
  if (fuel.length || sealed.length || cabin || air)
    s.leaks = {
      ...(fuel.length && { fuel }),
      ...(cabin && { cabin, cabinAt }),
      ...(air && { air }),
      ...(sealed.length && { sealed }),
    };
}
/**
 * The save of a ship made of parts of others, by GOES. The last of `all` has the last word. stays: what else is the lead's here.
 * power: its battery with this much charge, where that isn't what each brings of its own.
 */
export function contents(
  c: Compiled,
  k: number,
  all: Carry[],
  lead: FlightSave,
  stays: readonly (keyof FlightSave)[] = [],
  power?: (charge: number, s: FlightSave) => FlightSave["power"],
): FlightSave {
  const goes: Record<string, Goes> = { ...GOES };
  for (const f of stays) goes[f] = "lead";
  const by = (how: Goes) => Object.keys(goes).filter((f) => goes[f] === how);
  const own = (f: keyof FlightSave) => goes[f] === "own";
  const tank = c.parts.map(() => 0);
  const save: Kept = {
    ...start(),
    stageIdx: k,
    prop: c.pools.map(() => 0),
    tank,
    ...(c.told && { fuels: keysOf(c) }),
    chuteT: c.chutes.map(() => NaN),
  };
  for (const f of by("lead")) {
    const x = (lead as Kept)[f];
    if (x === undefined) delete save[f];
    else save[f] = structuredClone(x);
  }
  const s = save as FlightSave;
  if (lead.left || all.some((x) => x.from.s.left)) s.left = true;
  if (own("rcsOn")) s.rcsOn = all.some((x) => x.from.s.rcsOn);
  if (own("strength"))
    s.strength = Math.min(...all.map((x) => x.from.s.strength));
  if (own("parcels") && all.some((x) => x.from.s.parcels))
    s.parcels = {
      ...NONE_YET,
      n: Math.max(...all.map((x) => x.from.s.parcels?.n ?? 0)),
    };
  let charge = 0;
  let cap = 0;
  let powered = false;
  for (const { from, to, share } of all) {
    const f = from.s;
    const lv =
      f.tank ?? settle(from.c, f.prop, undefined, (i) => f.lost.includes(i));
    for (const [i, n] of to) {
      if (!(partDef(from.c.parts[i].def).prop > 0)) continue;
      s.prop[c.parts[n].pool] += share.prop(i);
      if (share.tank?.(i) ?? true) tank[n] = lv[i] ?? 0;
    }
    const was: Kept = { ...f, mods: labsTo(from.c, f, s.t) };
    for (const x of by("part")) {
      const got = was[x] && renumbered(was[x], to);
      if (Array.isArray(got)) {
        if (got.length) save[x] = [...(save[x] ?? []), ...got];
      } else if (got) save[x] = { ...save[x], ...got };
    }
    for (const i of burnedOf(from.c, f))
      if (to.has(i)) s.burned!.push(to.get(i)!);
    from.c.chutes.forEach((ch, i) => {
      const n = c.chutes.findIndex((x) => x.part === to.get(ch.part));
      if (n < 0) return;
      for (const x of by("chute"))
        if (was[x]) (save[x] ??= c.chutes.map(() => 0))[n] = was[x][i];
    });
    leaksInto(s, from, to);
    if (own("crew"))
      for (const p of f.crew?.aboard ?? [])
        if (to.has(p.part))
          s.crew!.aboard.unshift({ ...p, part: to.get(p.part)! });
    if (own("plugins"))
      Object.assign(s.plugins!, structuredClone(f.plugins ?? {}));
    for (const [id, kg] of Object.entries(f.stores ?? {})) {
      const n = share.stores(id, kg);
      if (n !== undefined) s.stores![id] = (s.stores![id] ?? 0) + n;
    }
    s.rcsProp += f.rcsProp * share.mono;
    if (f.power) {
      powered = true;
      charge += f.power.charge * share.charge;
      cap += f.power.cap * share.charge;
    }
  }
  // Legs move as one, as the first of them stands.
  const legs = c.parts.flatMap((p, i) =>
    partDef(p.def).modules?.deploy?.group === "gear" && s.mods![i]?.deploy
      ? [i]
      : [],
  );
  for (const i of legs.slice(1))
    s.mods![i].deploy = { ...s.mods![legs[0]].deploy };
  const battery = power
    ? power(charge, s)
    : powered && {
        ...structuredClone(lead.power!),
        load: structuredClone(
          lead.power?.load ?? { use: 0, steady: 0, sun: 0, cells: [] },
        ),
        charge,
        cap,
        dead: charge <= 0,
      };
  if (battery) s.power = battery;
  if (!c.parts.some((p) => partDef(p.def).holds)) delete s.stores;
  if (!Object.keys(s.inv ?? {}).length) delete s.inv;
  return s;
}
/** Where craft space starts, in the world. */
export const originOf = ({ c, s }: Pick<Side, "c" | "s">): Vec3 =>
  sub(s.r, qRotate(s.q, [0, baseOf(c, s), 0]));
/** A pool goes whole, with the first of its tanks that is asked for. */
const poolOf = ({ c, s }: Side) => {
  const done = new Set<number>();
  return (i: number) => {
    const { pool } = c.parts[i];
    if (done.has(pool)) return 0;
    done.add(pool);
    return s.prop[pool] ?? 0;
  };
};
const everything = (x: Side): Carry["share"] => ({
  prop: poolOf(x),
  charge: 1,
  mono: 1,
  stores: (_, kg) => kg,
});

// ---- Docking ------------------------------------------------------------------------------------------------
/** Why this ship can't dock or part as it is now (null: it can). */
export function unready({ name, c, s }: Side): string | null {
  if (s.crew?.out.length)
    return `${s.crew.out[0].name} has to come inside first`;
  if (c.fairings.some((f) => attachedAt(c, f.seg, s.stageIdx)))
    return `${name} still has its fairing on`;
  if (s.dock)
    return `${name} is docked with another agency's ship: undock that first`;
  if (unsettled(s.parcels)) {
    return `${name} has handed something over that isn't saved online yet: try again in a moment`;
  }
  return null;
}
// ---- Grabbers -----------------------------------------------------------------------------------------------
/** A grabber's palm as a port, as the ship was built: what it takes hold with. */
export function gripPort(c: Compiled, i: number): CPort {
  const p = { ...c.parts[i], ...c.rest?.parts[i] };
  const palm = palmOf(partDef(p.def));
  return {
    part: i,
    end: GRIP,
    at: add(p.pos, orient(p, palm.at)),
    axis: orient(p, palm.dir),
    size: partDef(p.def).rTop,
    by: [],
  };
}
/** The joint this grabber holds by (undefined: its palm is free). */
export const holding = (c: Compiled, i: number) =>
  c.joints.find((j) => j.claw === i);
/** m the palm is from what it takes hold of; how fast (m/s) and how far off face on (rad) it still does. */
export const CLUTCH = { gap: 0.05, speed: 1, tilt: (35 * Math.PI) / 180 };
/** The same of an electromagnet, which draws it the last bit in. */
export const MAGNETIC = { gap: 0.3, speed: 1.5, tilt: Math.PI / 3 };
/** Does the grabber in part i hold by its magnet? */
export const magnetic = (
  c: Pick<Compiled, "parts">,
  mods: FlightSave["mods"],
  i: number,
) =>
  byMagnet(
    partDef(c.parts[i].def).modules?.deploy as Parameters<typeof byMagnet>[0],
    mods?.[i]?.deploy,
  );
/** The turn that brings +Y to this way. */
function fromUp(to: Vec3): Quat {
  const ax = cross([0, 1, 0], to);
  const sn = len(ax);
  return sn > 1e-9
    ? qAxisAngle(scale(ax, 1 / sn), Math.atan2(sn, to[1]))
    : to[1] < 0
      ? [1, 0, 0, 0]
      : [0, 0, 0, 1];
}
/** A ring of points R across at height y, in a part's own axes. */
const ring = (R: number, y: number): Vec3[] =>
  Array.from({ length: 12 }, (_, k) => [
    R * Math.cos((k * Math.PI) / 6),
    y,
    R * Math.sin((k * Math.PI) / 6),
  ]);
/** What of a ship tells where it is and how it moves: all a grabber asks of one. */
type At = Pick<FlightSave, "r" | "v" | "q" | "mods" | "stageIdx">;
export interface Touched {
  /** m from the claw, palm or ring, to the nearest of the other ship. */ near: number;
  /** The other's part the palm is nearest, and the way out of it there (world). */ part: number;
  normal: Vec3;
  /** m from the palm to it. */ gap: number;
  speed: number;
  /** What an open claw does about it: take hold, say why not, or nothing. */
  verdict: "grab" | "fast" | "slant" | null;
}
/** How a's open grabber stands to ship b, whose solid pieces are `hulls` (b's craft space, as they are bent). null: far off. */
export function touched(
  a: { c: Compiled; s: At },
  claw: number,
  b: { c: Compiled; s: At & { lost: number[] } },
  hulls: Hull[],
): Touched | null {
  const i = claw;
  const p = { ...a.c.parts[i], ...a.c.rest?.parts[i] };
  const d = partDef(p.def);
  const R = d.rTop;
  const { r, dir } = palmOf(d);
  const fingers = d.shape === "claw";
  const lies = fromUp(dir);
  const clutch = magnetic(a.c, a.s.mods, i) ? MAGNETIC : CLUTCH;
  const m = pointMove(a.c, a.s.mods, i, GRIP);
  const grip = gripPort(a.c, i);
  const base = baseOf(a.c, a.s);
  const bb = baseOf(b.c, b.s);
  // Everything from a's own position, world axes.
  const here = (x: Vec3) =>
    qRotate(
      a.s.q,
      sub(add(qRotate(m.q, add(grip.at, orient(p, qRotate(lies, x)))), m.p), [
        0,
        base,
        0,
      ]),
    );
  const palm = shapeOf(i, [...ring(r, 0), ...ring(r, -0.26 * r)].map(here));
  const body = fingers
    ? shapeOf(
        i,
        [...ring(R, -PALM * R), ...ring(R, (0.3 - PALM) * R)].map(here),
      )
    : palm;
  const axis = qRotate(a.s.q, qRotate(m.q, grip.axis));
  const rel = sub(b.s.r, a.s.r);
  const on = stillOn(b.c, b.s.stageIdx, new Set(b.s.lost));
  let best: ReturnType<typeof gap> | null = null;
  let knock: ReturnType<typeof gap> | null = null;
  let part = -1;
  for (const h of hulls) {
    if (h.part < 0 || !on(h.part)) continue;
    const hull = shapeOf(
      h.part,
      h.pts.map((x) => add(rel, qRotate(b.s.q, sub(x, [0, bb, 0])))),
    );
    if (len(sub(hull.c, palm.c)) > hull.r + 2 * R + 3) continue;
    const g = gap(palm, hull);
    if (!best || g.d < best.d) {
      best = g;
      part = h.part;
    }
    const w = gap(body, hull);
    if (!knock || w.d < knock.d) knock = w;
  }
  if (!best || !knock) return null;
  const v = sub(a.s.v, b.s.v);
  const speed = len(v);
  const near = Math.min(best.d, knock.d);
  const slant = (n: Vec3) =>
    Math.acos(Math.max(-1, Math.min(1, -dot(n, axis))));
  const verdict =
    near < Math.max(0.2, 0.15 * speed) &&
    speed > clutch.speed &&
    dot(v, best.n) < 0
      ? "fast"
      : best.d <= clutch.gap && slant(best.n) <= clutch.tilt
        ? "grab"
        : // the palm on it at a slant, or the ring round it there first
          near <= CLUTCH.gap && (best.d <= CLUTCH.gap || best.d > near + 0.02)
          ? "slant"
          : null;
  return { near, part, normal: best.n, gap: best.d, speed, verdict };
}
/** m: the most that squaring a held ship up may move any of it. */
const NUDGE = 0.03;
/**
 * The place on part `part` of b where a's grabber has its palm now, as the port b is held by. normal: out of the surface
 * touched there, world. hold: how far closed the fingers stand on it (the claw's pose, 1 open .. 0 shut).
 */
export function grabbedPort(
  a: Side,
  claw: number,
  b: Side,
  part: number,
  normal: Vec3,
  hold: number,
  /** m it was still off: it is drawn in by that. */
  off = 0,
): CPort & { hold: number } {
  const ma = pointMove(a.c, a.s.mods, claw, GRIP);
  const mb = movesNow(b.c, b.s.mods)[part];
  const grip = gripPort(a.c, claw);
  const Qa = qmul(a.s.q, ma.q);
  const Qb = qmul(b.s.q, mb.q);
  const axis = qRotate(Qa, grip.axis);
  const W = sub(
    add(originOf(a), qRotate(a.s.q, add(qRotate(ma.q, grip.at), ma.p))),
    scale(normal, off),
  );
  const at = qRotate(
    conj(mb.q),
    sub(qRotate(conj(b.s.q), sub(W, originOf(b))), mb.p),
  );
  const far = Math.max(
    ...b.c.parts.map((p) => len(sub(p.pos, at)) + partDef(p.def).h),
  );
  const slant = Math.acos(Math.max(-1, Math.min(1, -dot(normal, axis))));
  return {
    part,
    end: GRAB,
    at,
    // Its attitude is kept as it was at the touch, but for squaring up what hardly moves it.
    axis: qRotate(conj(Qb), slant * far <= NUDGE ? normal : scale(axis, -1)),
    size: grip.size,
    by: [],
    hold,
  };
}
/** A ship on the ground is kept by its place on it: from where it is now. */
export function grounded(s: FlightSave) {
  if (s.mode !== "landed") return s;
  const B = BODIES[s.body];
  s.pf = atBody(B, s.t, s.r);
  s.qpf = qNorm(qmul(conj(qAtWorld(B, s.t)), s.q));
  s.gh = groundUnder(s.body, s.pf);
  s.v = surfaceVelocity(B, s.r);
  return s;
}

// ---- Kept shells ----------------------------------------------------------------------------------------
/** Its fairing shells, or its interstage shrouds, each with the number of the part that makes it, and its kg. */
export function shellsOf(c: Compiled, fairing: boolean) {
  const size = (s: { r: number; y0: number; y1: number; seg: number }) => ({
    seg: s.seg,
    r: s.r,
    h: s.y1 - s.y0,
  });
  if (!fairing)
    return c.shrouds
      .filter((s) => !s.skirt)
      .map((s) => ({
        part: s.dec,
        kg: shroudKg(s),
        ...size(s),
      }));
  return c.fairings.map((f) => ({
    // A shell doesn't name its base: the one of its kind that it stands on.
    part: c.parts.findIndex(
      (p) =>
        p.def === f.def &&
        p.pos[0] === f.x &&
        p.pos[2] === f.z &&
        p.pos[1] + partDef(p.def).h === f.y0,
    ),
    kg: c.segments[f.seg].dry,
    ...size(f),
  }));
}
/**
 * After parts are joined or swapped: a kept shell (CraftPart.cover) is only for a maker whose neighbours are missing,
 * so it goes where the parts now round its maker make a shell of their own, one they did not make before. Deleted in
 * `made`. was: the craft a part of `made` comes from, with the parts it had there, and its id in it.
 */
export function uncover(made: Craft, was: (id: number) => [Craft, number]) {
  // Fairings first: whether a shroud is inside one decides its width.
  for (const fairing of [true, false]) {
    const ours = (p: CraftPart) => !!partDef(p.part).fairing === fairing;
    if (!made.parts.some((p) => p.cover && ours(p))) continue;
    // As the parts alone make them.
    const bare = (craft: Craft) => {
      const parts = structuredClone(craft.parts);
      for (const p of parts) if (ours(p)) delete p.cover;
      const c = compile({ ...craft, parts });
      return new Map(shellsOf(c, fairing).map((s) => [parts[s.part].id, s]));
    };
    const after = bare(made);
    const before = new Map<Craft, ReturnType<typeof bare>>();
    const same = (a: { r: number; h: number }, b: { r: number; h: number }) =>
      Math.abs(a.r - b.r) < 1e-9 && Math.abs(a.h - b.h) < 1e-9;
    for (const p of made.parts) {
      const now = after.get(p.id);
      if (!p.cover || !ours(p) || !now) continue;
      const [craft, id] = was(p.id);
      if (!before.has(craft)) before.set(craft, bare(craft));
      const then = before.get(craft)!.get(id);
      if (same(now, p.cover) || !then || !same(now, then)) delete p.cover;
    }
  }
}

// ---- Joining ------------------------------------------------------------------------------------------------
/** b's port meets a's: one ship, flown as a was. Both as they are at the same moment, at the same body. */
export function join(a: Side, pa: CPort, b: Side, pb: CPort): Side {
  const living = (x: Side, from: number) => {
    const ids = new Map<number, number>();
    const at = new Map<number, number>(); // old id -> new; old index -> new id
    x.craft.parts.forEach((p, i) => {
      if (attachedAt(x.c, x.c.parts[i].seg, x.s.stageIdx)) {
        ids.set(p.id, from + ids.size);
        at.set(i, ids.get(p.id)!);
      }
    });
    const parts = x.craft.parts
      .filter((p) => ids.has(p.id))
      .map((p): CraftPart => ({
        ...structuredClone(p),
        id: ids.get(p.id)!,
        parent: ids.get(p.parent) ?? -1,
      }));
    return { ids, at, parts };
  };
  const A = living(a, 1);
  const B = living(b, 1 + A.parts.length);
  const ships: Record<number, ShipMark> = {};
  let next = 1;
  const group = Math.max(0, ...A.parts.map((p) => p.sym));
  const claim = (x: Side, { ids, parts }: typeof A) => {
    const had = x.craft.ships;
    if (!had) {
      const r = parts.find((p) => p.parent === -1)!;
      ships[next] = {
        name: x.name,
        root: r.id,
        pos: [...r.pos] as Vec3,
        rot: r.rot,
        pitch: r.pitch ?? 0,
        roll: r.roll ?? 0,
        ...(x.craft.told ? { told: true as const } : {}),
      };
      for (const p of parts) p.ship = next;
      next++;
      return;
    }
    const n = new Map(Object.keys(had).map((k) => [Number(k), next++]));
    for (const [k, to] of n) {
      ships[to] = {
        ...structuredClone(had[k]),
        root: ids.get(had[k].root) ?? -1,
        ...(had[k].off
          ? {
              off: had[k].off.flatMap((id) =>
                ids.has(id) ? [ids.get(id)!] : [],
              ),
            }
          : {}),
      };
    }
    for (const p of parts) p.ship = n.get(p.ship!)!;
  };
  claim(a, A);
  claim(b, B);
  for (const p of B.parts) if (p.sym) p.sym += group;
  const idB = B.at.get(pb.part)!;
  const head = B.parts.find((p) => p.id === idB)!;
  reroot(B.parts, idB);
  if (pb.end === GRAB) {
    const back = conj(partQ(head));
    head.grab = {
      at: qRotate(back, sub(pb.at, head.pos)).map(tidy) as Vec3,
      dir: qRotate(back, pb.axis).map(tidy) as Vec3,
    };
  }
  Object.assign(head, {
    parent: A.at.get(pa.part)!,
    node: pa.end,
    docked: pb.end,
  });
  // As they came together, squared up: face on face. (Designs are as built: how the joints on the way are bent is taken out.)
  const ra = builtPort(a.c, pa);
  const rb = builtPort(b.c, pb);
  const ma0 = pointMove(a.c, a.s.mods, pa.part, pa.end).q;
  const mb0 = pointMove(b.c, b.s.mods, pb.part, pb.end).q;
  let q = qNorm(qmul(conj(qmul(a.s.q, ma0)), qmul(b.s.q, mb0)));
  const is = qRotate(q, rb.axis);
  const want = scale(ra.axis, -1);
  const ax = cross(is, want);
  const sn = len(ax);
  if (sn > 1e-9)
    q = qNorm(
      qmul(qAxisAngle(scale(ax, 1 / sn), Math.atan2(sn, dot(is, want))), q),
    );
  const m: Move = { q, p: sub(ra.at, qRotate(q, rb.at)) };
  const partsB = B.parts.map((p) => moved(p, m));
  const k = restaged([
    { parts: A.parts, k: a.s.stageIdx },
    { parts: partsB, k: b.s.stageIdx },
  ]);
  const ma = massOf(a);
  const mb = massOf(b);
  const name = mb > ma ? b.name : a.name;
  const labels = { ...b.craft.labels, ...a.craft.labels }; // the ship flown has the last word on names
  const craft: Craft = {
    name,
    parts: [...A.parts, ...partsB],
    ships,
    ...(Object.keys(labels).length ? { labels } : {}),
  };
  // Each part as it was: in its own ship, among those still on it.
  const from = new Map(
    (
      [
        [a, A],
        [b, B],
      ] as const
    ).flatMap(([x, { ids }]) => {
      const had = {
        ...x.craft,
        parts: x.craft.parts.filter((p) => ids.has(p.id)),
      };
      return [...ids].map(([was, id]): [number, [Craft, number]] => [
        id,
        [had, was],
      ]);
    }),
  );
  uncover(craft, (id) => from.get(id)!);
  const c = compile(craft);
  const index = new Map(craft.parts.map((p, i) => [p.id, i]));
  const to = (x: Map<number, number>) =>
    new Map([...x].map(([i, id]) => [i, index.get(id)!]));
  const tb = to(B.at);
  const s = contents(
    c,
    k,
    [
      { from: b, to: tb, share: everything(b) },
      { from: a, to: to(A.at), share: everything(a) },
    ],
    a.s,
  );
  // Two sets of engines on one throttle would fight each other: the other ship's are off until they are asked for.
  ships[head.ship!].off ??= []; // a record, if empty: the ship had no say in which engines are off
  for (const e of b.c.engines) {
    const n = tb.get(e.part);
    if (n !== undefined && e.throttleable && !s.engOff.includes(n)) {
      s.engOff.push(n);
      (ships[craft.parts[n].ship!].off ??= []).push(craft.parts[n].id);
    }
  } // kept, to switch them on again at undocking
  s.v = scale(add(scale(a.s.v, ma), scale(b.s.v, mb)), 1 / (ma + mb));
  s.r = add(originOf(a), qRotate(a.s.q, [0, baseOf(c, s), 0]));
  if (pa.end === GRIP) {
    const i = index.get(A.at.get(pa.part)!)!;
    s.mods![i] = {
      ...s.mods![i],
      deploy: {
        ...s.mods![i]?.deploy,
        open: magnetic(c, s.mods, i), // (a magnet stays on)
        at: 1,
        to: (pb as CPort & { hold?: number }).hold ?? 0.55,
      },
    };
  }
  return { name, craft, c, s: grounded(s) };
}

/** kg of the resources of a store go with: both, by the room each has; or all that fits with one. */
export type Keep = "both" | "rest" | "other";
const PUSH = 0.3; // m/s between them, from the springs in the ports
/**
 * The face a joint is made at, looking back at the rest: the docked part's port, else (a mod's update took it away) the one it
 * is docked to, turned round, else the way from that part to this one.
 */
function jointPort(
  c: Compiled,
  at: number,
  up: number,
  head: CraftPart,
): CPort {
  if (head.docked === GRIP) return gripPort(c, at);
  if (head.docked === GRAB && head.grab) {
    const p = { ...c.parts[at], ...c.rest?.parts[at] };
    return {
      part: at,
      end: GRAB,
      at: add(p.pos, orient(p, head.grab.at)),
      axis: orient(p, head.grab.dir),
      size: 0,
      by: [],
    };
  }
  const own = c.ports.find((p) => p.part === at && p.end === head.docked);
  if (own) return own;
  const theirs = c.ports.find((p) => p.part === up && p.end === head.node);
  const axis = theirs
    ? scale(builtPort(c, theirs).axis, -1)
    : norm(sub(c.parts[at].pos, c.parts[up]?.pos ?? [0, 0, 0]));
  return {
    part: at,
    end: head.docked ?? "",
    at: c.parts[at].pos,
    axis,
    size: 0,
    by: [],
  };
}
/** A ship from a file has no record of the ships it is made of: the two sides of this joint are taken as two. */
function marked(x: Side, head: CraftPart): Side {
  if (x.craft.ships) return x;
  const gone = under(x.craft.parts, head.id);
  const mark = (p: CraftPart): ShipMark => ({
    name: x.name,
    root: p.id,
    pos: p.pos,
    rot: p.rot,
    pitch: p.pitch ?? 0,
    roll: p.roll ?? 0,
    off: [],
  });
  return {
    ...x,
    craft: {
      ...x.craft,
      parts: x.craft.parts.map((p) => ({ ...p, ship: gone.has(p.id) ? 2 : 1 })),
      ships: {
        1: mark(x.craft.parts.find((p) => p.parent < 0)!),
        2: mark(head),
      },
    },
  };
}
/** The ship comes apart at the joint headed by part `at`: what hangs on it is `other`. */
export function part(
  whole: Side,
  at: number,
  keep: Keep = "both",
): { rest: Side; other: Side } {
  const x = marked(whole, whole.craft.parts[at]);
  const head = x.craft.parts[at];
  const gone = under(x.craft.parts, head.id);
  const up = x.craft.parts.findIndex((p) => p.id === head.parent);
  const port = jointPort(x.c, at, up, head);
  const living = (i: number) => attachedAt(x.c, x.c.parts[i].seg, x.s.stageIdx);
  const inOther = (i: number) => gone.has(x.craft.parts[i].id);
  const moves = movesNow(x.c, x.s.mods);
  const build = (other: boolean): Side => {
    const mine = (i: number) => living(i) && inOther(i) === other;
    const parts = x.craft.parts.flatMap((p, i) =>
      mine(i) ? [structuredClone(p)] : [],
    );
    const ships = x.craft.ships!;
    let m: Move = { q: [0, 0, 0, 1], p: [0, 0, 0] };
    let first: Move = m; // how the joints had moved the part the other one stands on from now on
    if (other) {
      const mark = ships[head.ship!];
      const root = parts.find((p) => p.id === mark.root);
      const cut = parts.find((p) => p.id === head.id)!;
      delete cut.docked;
      delete cut.grab;
      reroot(parts, root?.id ?? head.id);
      first = moves[x.craft.parts.findIndex((p) => p.id === (root ?? head).id)];
      if (root) {
        const q = qNorm(qmul(partQ(mark), conj(partQ(root))));
        m = { q, p: sub(mark.pos, qRotate(q, root.pos)) };
      }
    }
    const out = parts.map((p) => moved(p, m));
    const k = restaged([{ parts: out, k: x.s.stageIdx }]);
    const weight = new Map<number, number>();
    for (const p of out)
      weight.set(p.ship!, (weight.get(p.ship!) ?? 0) + partDef(p.part).mass);
    const back = new Set(
      other
        ? out
            .filter(
              (p) =>
                p.ship === head.ship && ships[head.ship!].off?.includes(p.id),
            )
            .map((p) => p.id)
        : [],
    ); // engines only docking switched off
    const name = ships[[...weight].sort((a, b) => b[1] - a[1])[0][0]].name;
    const many = weight.size > 1;
    if (!many) for (const p of out) delete p.ship;
    const craft: Craft = {
      name,
      parts: out,
      ...(!many && ships[[...weight.keys()][0]]?.told
        ? { told: true as const }
        : {}),
      ...(many
        ? {
            ships: Object.fromEntries(
              [...weight.keys()].map((n) => [
                n,
                n === head.ship
                  ? { ...structuredClone(ships[n]), off: undefined }
                  : structuredClone(ships[n]),
              ]),
            ),
          }
        : {}),
      ...(x.craft.labels ? { labels: { ...x.craft.labels } } : {}),
    };
    const c = compile(craft);
    const index = new Map(craft.parts.map((p, i) => [p.id, i]));
    const to = new Map(
      x.craft.parts.flatMap((p, i): [number, number][] =>
        index.has(p.id) ? [[i, index.get(p.id)!]] : [],
      ),
    );
    const of = (f: (on: (i: number) => boolean) => number) => {
      const all = f((i) => living(i) && !x.s.lost.includes(i));
      return all > 0 ? f((i) => mine(i) && !x.s.lost.includes(i)) / all : 0;
    };
    const stores = (id: string) => {
      const store = RESOURCES.get(id)?.store ?? "";
      const kg = x.s.stores?.[id] ?? 0;
      const share = of((on) => roomFor(x.c, on, store));
      if (keep === "both" || kg <= 0) return share;
      // Everything of this store together has to fit; what doesn't stays with the one that isn't favoured.
      const held = Object.entries(x.s.stores!).reduce(
        (t, [r, n]) => t + (RESOURCES.get(r)?.store === store ? n : 0),
        0,
      );
      const favoured = roomFor(
        x.c,
        (i) =>
          living(i) &&
          !x.s.lost.includes(i) &&
          inOther(i) === (keep === "other"),
        store,
      );
      const most = Math.min(1, favoured / held);
      return (keep === "other") === other ? most : 1 - most;
    };
    const s = contents(
      c,
      k,
      [
        {
          from: x,
          to,
          share: {
            prop: poolOf(x),
            charge: of((on) => powerCap(x.c, on)),
            mono: of((on) => rcsCap(x.c, on)),
            stores: (id, kg) => kg * stores(id),
          },
        },
      ],
      x.s,
    );
    if (back.size)
      s.engOff = s.engOff.filter((i) => !back.has(craft.parts[i].id));
    s.q = qNorm(qmul(qmul(x.s.q, first.q), conj(m.q)));
    s.r = add(
      sub(add(originOf(x), qRotate(x.s.q, first.p)), qRotate(s.q, m.p)),
      qRotate(s.q, [0, baseOf(c, s), 0]),
    );
    // A grabber that lets go opens again, from the way its fingers stood.
    const claw = isGrip(head.docked)
      ? craft.parts.findIndex(
          (p) => p.id === (head.docked === GRIP ? head.id : head.parent),
        )
      : -1;
    const was = s.mods?.[claw]?.deploy as { to?: number } | undefined;
    if (was)
      s.mods![claw] = {
        ...s.mods![claw],
        deploy: {
          ...was,
          open: !magnetic(c, s.mods, claw), // (a magnet lets go by being switched off)
          at: was.to || 1,
          to: 0,
        },
      };
    return { name, craft, c, s };
  };
  const rest = build(false);
  const other = build(true);
  const mr = massOf(rest);
  const mo = massOf(other);
  const out = norm(
    qRotate(
      qmul(x.s.q, pointMove(x.c, x.s.mods, at, port.end, moves).q),
      builtPort(x.c, port).axis,
    ),
  ); // the joint's face looks back at the rest
  rest.s.v = add(x.s.v, scale(out, (PUSH * mo) / (mr + mo)));
  other.s.v = sub(x.s.v, scale(out, (PUSH * mr) / (mr + mo)));
  grounded(rest.s); // (on the ground they stay where they are)
  grounded(other.s);
  // Switched off when it docked, so as not to fight the other's (a ship docked before this was kept has no record of which).
  if (!x.craft.ships![head.ship!].off) {
    other.s.engOff = other.s.engOff.filter(
      (i) =>
        other.craft.parts[i].ship !== undefined &&
        other.craft.parts[i].ship !== head.ship,
    );
  }
  return { rest, other };
}
/** A ship made of several was renamed: the one it was named after is too. */
export function renameMark(c: Craft, was: string, name: string) {
  for (const m of Object.values(c.ships ?? {}))
    if (m.name === was) m.name = name;
}
/** Someone or something to fly it: somebody aboard, a seat (empty or not) or a probe core that works. Without, it is debris. */
export const flyable = ({ c, s }: Pick<Side, "c" | "s">) =>
  !!s.crew?.aboard.length ||
  c.parts.some((p, i) => {
    const d = partDef(p.def);
    return (
      !s.lost.includes(i) &&
      (!!d.crew?.seats || (isProbe(d) && !s.broken?.includes(i)))
    );
  });
/** Somebody aboard, or something that flies it with nobody: a working probe core or a cabin that needs no one. */
export const manned = ({ c, s }: Pick<Side, "c" | "s">) =>
  !!s.crew?.aboard.length ||
  c.parts.some(
    (p, i) =>
      fliesAlone(partDef(p.def)) &&
      !s.lost.includes(i) &&
      !s.broken?.includes(i),
  );
