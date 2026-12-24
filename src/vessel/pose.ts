import {
  carries,
  jointIn,
  linksIn,
  type Joint,
  type JointState,
  type Link,
} from "../modules/joints";
import type { ModuleStates } from "../modules/types";
import type { Hull } from "../sim/hull";
import {
  add,
  conj,
  qAxisAngle,
  qRotate,
  qmul,
  scale,
  sub,
  type Vec3,
} from "../sim/vec";
import { partDef } from "./catalog";
import {
  orient,
  unorient,
  type Compiled,
  type CPart,
  type CPort,
} from "./craft";
import { anglesOf, partQ, type Move } from "./dock";

/**
 * Where the parts of a ship are when its joints are bent. A compiled ship starts as it was built; posing it changes the places
 * in it (parts, engines, ports) and keeps those it was built with beside them, so whoever reads a part's place reads the one it
 * has now. Everything past a joint, seen from the ship's first part, moves with it. A ship without joints is never touched.
 */
export interface Rest {
  parts: Pick<CPart, "pos" | "rot" | "pitch" | "roll">[];
  engines: { pos: Vec3; dir: Vec3 }[];
  ports: { at: Vec3; axis: Vec3 }[];
  /** The joints, by part, and where each of a part's is now, degrees or m. */ bent: Bends;
}
type Bends = Record<number, number[]>;
type Mods = Record<number, ModuleStates> | Map<number, ModuleStates>;

export const jointOf = (p: Pick<CPart, "def">) =>
  jointIn(partDef(p.def).modules);
/** All the joints in a part. */
export const linksOf = (p: Pick<CPart, "def">) =>
  linksIn(partDef(p.def).modules);
/** The parts of a ship with joints. */
export const jointsOf = (c: { parts: Pick<CPart, "def">[] }) =>
  c.parts.flatMap((p, i) => (linksOf(p).length ? [i] : []));
/** The state of the joint in one of a part's modules. */
export const jointIs = (states: ModuleStates | undefined) =>
  (states?.hinge ?? states?.turntable ?? states?.piston ?? states?.swivel) as
    JointState | undefined;
/** Where each of the joints in part i is. */
export const bendsOf = (
  mods: Mods | undefined,
  i: number,
  p: Pick<CPart, "def">,
): number[] => {
  const s = mods instanceof Map ? mods.get(i) : mods?.[i];
  return linksOf(p).map((l) => {
    const at = l.by ? s?.behave?.[l.by] : jointIs(s)?.at;
    return typeof at === "number" && Number.isFinite(at) ? at : 0;
  });
};
/** Are the joints of a ship where it was last posed? */
export const asPosed = (
  c: Pick<Compiled, "parts" | "rest">,
  mods: Mods | undefined,
  joints = jointsOf(c),
) =>
  joints.every((i) =>
    bendsOf(mods, i, c.parts[i]).every(
      (x, k) => x === (c.rest?.bent[i]?.[k] ?? 0),
    ),
  );

/** What is asked of a part here: where it is, and what it hangs on. */
type Hung = Pick<
  CPart,
  "def" | "on" | "via" | "pos" | "rot" | "pitch" | "roll"
>;
/** For one of several ships of a design: each bends its own way, so with joints it needs a copy. */
export const ownPose = (c: Compiled): Compiled =>
  jointsOf(c).length ? structuredClone(c) : c;
const NONE: Move = { q: [0, 0, 0, 1], p: [0, 0, 0] };
const after = (a: Move, b: Move): Move =>
  a === NONE
    ? b
    : b === NONE
      ? a
      : { q: qmul(a.q, b.q), p: add(qRotate(a.q, b.p), a.p) };
export const movedTo = (m: Move, x: Vec3): Vec3 => add(qRotate(m.q, x), m.p);

/**
 * Which way a part that swings as a whole is told to: a positive angle turns it the same way about the ship's own X whichever
 * way it is placed, so a pair of engines, one each side, tips the same way with the same number. -1: the other way round.
 */
export const sense = (axis: Vec3, j: Joint) =>
  j.whole && axis[0] > 0 ? -1 : 1;
/** What a joint does to all that stands on its top, in the ship's axes as built. */
function turnOf(p: Rest["parts"][number], j: Joint, by: number): Move {
  if (!by) return NONE;
  const axis = orient(p, j.axis);
  if (sense(axis, j) < 0) by = -by;
  if (j.slides) return { q: NONE.q, p: scale(axis, by) };
  const q = qAxisAngle(axis, (by * Math.PI) / 180);
  const at = add(p.pos, orient(p, j.through ?? [0, j.pivot, 0]));
  return { q, p: sub(at, qRotate(q, at)) };
}
/**
 * Part p hangs on the moving half of joint j (part jp): by a point that carries, or fixed to its side nearer its moving end than
 * its foot (the upper half, as built).
 */
function rides(
  j: Joint,
  jp: Rest["parts"][number] & Pick<CPart, "def">,
  p: Rest["parts"][number] & Pick<CPart, "def" | "via">,
): boolean {
  const node = p.via?.[0];
  if (carries(j, node)) return true;
  if (node !== "surface" || j.moves || j.whole) return false;
  const d = partDef(p.def);
  const at = add(p.pos, orient(p, [-d.srfR, d.srfY ?? d.h / 2, 0]));
  const y = unorient(jp, sub(at, jp.pos))[1];
  return y > partDef(jp.def).h / 2;
}
const lastOf = (all: Link[], is: (l: Link) => boolean) => {
  let k = all.length - 1;
  while (k >= 0 && !is(all[k])) k--;
  return k;
};
/** The joint of part jp that part p, which hangs on it, goes with: the last of the chain (-1: none). */
function linkUnder(
  jp: Rest["parts"][number] & Pick<CPart, "def">,
  p: Rest["parts"][number] & Pick<CPart, "def" | "via">,
): number {
  const all = linksOf(jp);
  if (!all.length) return -1;
  if (!all[0].by) return !all[0].whole && rides(all[0], jp, p) ? 0 : -1;
  const node = p.via?.[0];
  if (node !== "surface") return lastOf(all, (l) => carries(l, node));
  const d = partDef(p.def);
  const foot = add(p.pos, orient(p, [-d.srfR, d.srfY ?? d.h / 2, 0]));
  const at = unorient(jp, sub(foot, jp.pos));
  return lastOf(
    all,
    ({ box: b }) =>
      !!b && at.every((x, k) => x > b[0][k] - 0.05 && x < b[1][k] + 0.05),
  );
}
/** How the joints of a part have moved what is on the k-th of them. */
function chain(
  p: Rest["parts"][number],
  all: Link[],
  k: number,
  by: number[] | undefined,
): Move {
  return k < 0
    ? NONE
    : after(chain(p, all, all[k].under, by), turnOf(p, all[k], by?.[k] ?? 0));
}
const back = (m: Move): Move => {
  if (m === NONE) return m;
  const q = conj(m.q);
  return { q, p: scale(qRotate(q, m.p), -1) };
};
/** How each part has moved from where it was built. */
export function movesOf(
  c: { parts: Hung[]; rest?: Rest },
  bent: Bends,
): Move[] {
  const out: Move[] = [];
  const at = (i: number): Move => {
    if (out[i]) return out[i];
    out[i] = NONE; // (a ring of parts would never end)
    const p = c.parts[i];
    if (p.on === undefined || p.on < 0) return NONE;
    let m = at(p.on);
    const rest = (k: number) => c.rest?.parts[k] ?? c.parts[k];
    const on = c.parts[p.on];
    const k = linkUnder(
      { ...rest(p.on), def: on.def },
      { ...rest(i), def: p.def, via: p.via },
    );
    if (k >= 0) m = after(m, chain(rest(p.on), linksOf(on), k, bent[p.on]));
    // It hangs by its moving half itself (the ship was docked by its far end): all the rest of it turns the other way.
    const own = linksOf(p);
    const by = lastOf(own, (l) => l.whole || carries(l, p.via?.[1]));
    if (by >= 0) m = after(m, back(chain(rest(i), own, by, bent[i])));
    return (out[i] = m);
  };
  c.parts.forEach((_, i) => at(i));
  return out;
}
/** The same, of a ship whose modules stand like this (posed or not). */
export const movesNow = (c: Compiled, mods: Mods | undefined): Move[] =>
  movesOf(
    c,
    Object.fromEntries(
      jointsOf(c).map((i) => [i, bendsOf(mods, i, c.parts[i])]),
    ),
  );
/** How a point of part i has moved, by its name: with the joint in the part that carries it. moves: those of the ship's parts. */
export function pointMove(
  c: Compiled,
  mods: Mods | undefined,
  i: number,
  node: string,
  moves = movesNow(c, mods),
): Move {
  const all = linksOf(c.parts[i]);
  const k = lastOf(all, (l) => !l.whole && carries(l, node));
  if (k < 0) return moves[i];
  const p = c.rest?.parts[i] ?? c.parts[i];
  return after(moves[i], chain(p, all, k, bendsOf(mods, i, c.parts[i])));
}
/** A port, as it was built. */
export const builtPort = (c: Compiled, p: CPort): Pick<CPort, "at" | "axis"> =>
  c.rest?.ports[
    c.ports.findIndex((x) => x.part === p.part && x.end === p.end)
  ] ?? p;
const restOf = (c: Compiled): Rest => ({
  parts: c.parts.map(({ pos, rot, pitch, roll }) => ({
    pos,
    rot,
    pitch,
    roll,
  })),
  engines: c.engines.map(({ pos, dir }) => ({ pos, dir })),
  ports: c.ports.map(({ at, axis }) => ({ at, axis })),
  bent: {},
});
/** Bend a ship as its modules say. True: something has moved. */
export function poseShip(c: Compiled, mods: Mods | undefined): boolean {
  const joints = jointsOf(c);
  if (!joints.length) return false;
  if (asPosed(c, mods, joints)) return false;
  const rest = (c.rest ??= restOf(c));
  rest.bent = Object.fromEntries(
    joints.map((i) => [i, bendsOf(mods, i, c.parts[i])]),
  );
  const moves = movesOf(c, rest.bent);
  c.parts = c.parts.map((p, i) => {
    const r = rest.parts[i];
    const m = moves[i];
    return m === NONE
      ? { ...p, ...r }
      : { ...p, pos: movedTo(m, r.pos), ...anglesOf(qmul(m.q, partQ(r))) };
  });
  c.engines.forEach((e, i) => {
    const m = moves[e.part];
    e.pos = movedTo(m, rest.engines[i].pos);
    e.dir = qRotate(m.q, rest.engines[i].dir);
  });
  c.ports.forEach((x, i) => {
    const m = pointMove(c, mods, x.part, x.end, moves);
    x.at = movedTo(m, rest.ports[i].at);
    x.axis = qRotate(m.q, rest.ports[i].axis);
  });
  return true;
}
/** Pieces of a ship as built, where they are now. */
export function poseHulls(c: Compiled, hulls: Hull[]): Hull[] {
  if (!c.rest) return hulls;
  const { bent, parts } = c.rest;
  const moves = movesOf(c, bent);
  return hulls.map((h) => {
    const i = h.part;
    let m = i >= 0 ? moves[i] : NONE;
    if (h.link !== undefined)
      m = after(m, chain(parts[i], linksOf(c.parts[i]), h.link, bent[i]));
    return m === NONE ? h : { ...h, pts: h.pts.map((p) => movedTo(m, p)) };
  });
}
/** Parts that move when joint i bends. */
export function beyond(
  c: Pick<Compiled, "parts" | "rest">,
  i: number,
): Set<number> {
  const out = new Set<number>();
  // (By where they hang, not by where they are.)
  const j = jointOf(c.parts[i]);
  const up = (!!j && (carries(j, c.parts[i].via?.[1]) || j.whole)) || false;
  const past = (k: number): boolean => {
    if (out.has(k)) return true;
    const p = c.parts[k];
    const on = p.on ?? -1;
    if (up && k === i) return true;
    if (on < 0) return false;
    if (on === i)
      return (
        up ||
        (!!j &&
          rides(
            j,
            { ...(c.rest?.parts[i] ?? c.parts[i]), def: c.parts[i].def },
            { ...(c.rest?.parts[k] ?? p), def: p.def, via: p.via },
          ))
      );
    return past(on);
  };
  c.parts.forEach((_, k) => {
    if (past(k)) out.add(k);
  });
  return out;
}
