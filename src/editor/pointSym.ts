import { add, conj, qmul, qRotate, rotY, sub, type Vec3 } from "../sim/vec";
import {
  nodeOf,
  nodesOf,
  partDef,
  type PartDef,
  type PartNode,
} from "../vessel/catalog";
import { byOf, isNamed, type CraftPart } from "../vessel/craft";
import { moved, partQ, qBetween, type Move } from "../vessel/dock";

/** Symmetry on a part's named points: rings, "all alike", mirror pairs; and what a version that turns a point does. */
interface Posed {
  pos: Vec3;
  rot: number;
  pitch?: number;
  roll?: number;
}
interface Turn {
  node: string;
  a: number;
}
const near = (a: Vec3, b: Vec3, e: number) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < e;
const ang = (v: Vec3) => Math.atan2(v[0], v[2]);
const TAU = 2 * Math.PI;

/** The points of a part that are point `node` turned about the part's axis, each with its turn; the point itself first, at 0. Alone for a point on the axis. */
export function turnsOf(d: PartDef, node: string): Turn[] {
  const x = nodeOf(d, node)!;
  const out = [{ node, a: 0 }];
  if (Math.hypot(x.at[0], x.at[2]) < 0.01) return out;
  for (const [m, y] of nodesOf(d)) {
    const a = (((ang(y.at) - ang(x.at)) % TAU) + TAU) % TAU;
    if (
      m !== node &&
      Math.abs(y.size - x.size) < 0.01 &&
      near(rotY(x.at, a), y.at, 0.01) &&
      near(rotY(x.dir, a), y.dir, 0.02)
    )
      out.push({ node: m, a });
  }
  return out.sort((p, q) => p.a - q.a);
}

/** n points evenly round the axis, `node` first, taken or not. null: the part has no such ring. */
export function ringOf(d: PartDef, node: string, n: number): Turn[] | null {
  const turns = turnsOf(d, node);
  const out = [turns[0]];
  for (let k = 1; k < n; k++) {
    const a = (TAU * k) / n;
    const hit = turns.find(
      (r) => r.a && Math.abs(Math.sin((r.a - a) / 2)) < 1e-3,
    );
    if (!hit) return null;
    out.push({ node: hit.node, a });
  }
  return out;
}

/** The points of t that take copies with `node` for symmetry n: the free ones of a ring of n round its axis, or (0) all alike. null: none. */
export function ringFree(
  t: CraftPart,
  node: string,
  n: number,
  free: (node: string) => boolean,
) {
  if (n === 1) return null;
  const d = partDef(t.part);
  const all = n ? ringOf(d, node, n) : turnsOf(d, node);
  return all?.filter((r, i) => !i || free(r.node)) ?? null;
}

const reflect = (v: Vec3, m: true | "x"): Vec3 =>
  m === "x" ? [-v[0], v[1], v[2]] : [v[0], v[1], -v[2]];

/** The point of t that is `node` in the mirror through t's middle (lined up with the ship: z → −z, or "x": x → −x), as the builder mirrors everything round the part it hangs on: same size, at its place, looking its way. null: none, or `node` is on the mirror itself. */
export function mirrorOf(t: CraftPart, node: string, m: true | "x") {
  const d = partDef(t.part);
  const Q = partQ(t);
  const x = nodeOf(d, node)!;
  const w = (y: PartNode) => add(t.pos, qRotate(Q, y.at));
  const at = add(t.pos, reflect(qRotate(Q, x.at), m)); // in the plane through t's middle, as copies round t are
  const dir = reflect(qRotate(Q, x.dir), m);
  if (near(at, w(x), 0.01)) return null;
  return (
    nodesOf(d).find(
      ([k, y]) =>
        k !== node &&
        Math.abs(y.size - x.size) < 0.01 &&
        near(w(y), at, 0.01) &&
        near(qRotate(Q, y.dir), dir, 0.02),
    )?.[0] ?? null
  );
}

/** A pose in the craft's mirror. What stands there is the parts reflected in their own z as well (a Pose's flip). */
export function mirrored<T extends Posed>(p: T, m: true | "x"): T {
  const out = {
    ...p,
    pos: reflect(p.pos, m),
    rot: m === "x" ? Math.PI - p.rot : -p.rot,
  };
  if (p.pitch) out.pitch = -p.pitch;
  return out;
}

/** A pose moved so that the held part's own point `by` is at `at` (craft space): a reflected copy hung by a point off its middle. */
export const hungAt = <T extends Posed>(p: T, at: Vec3, by: PartNode): T => ({
  ...p,
  pos: sub(at, qRotate(partQ(p), by.at)),
});

/** p becomes part b from a: what hangs on its point `node` turns with it if b has it looking another way, about where it now is (p at its new place). */
export function pointTurn(
  p: Posed,
  a: PartDef,
  b: PartDef,
  node: string,
): Move | null {
  const x = nodeOf(a, node);
  const y = nodeOf(b, node);
  const t = x && y && qBetween(x.dir, y.dir);
  if (!t || t[3] > 1 - 1e-9) return null;
  const Q = partQ(p);
  const q = qmul(qmul(Q, t), conj(Q));
  const c = add(p.pos, qRotate(Q, y.at));
  return { q, p: sub(c, qRotate(q, c)) };
}

/** A part that hangs on a point its parent doesn't have, or by one of its own it doesn't have (a new version, a mod's update): it stays where it was. */
export function offPoint(parts: CraftPart[]): string {
  const p = parts.find((p) => {
    if (p.parent < 0 || p.docked) return false; // a port docks by either face
    const on = parts.find((q) => q.id === p.parent);
    const by = byOf(p);
    return (
      (!!on && p.node !== "surface" && !nodeOf(partDef(on.part), p.node)) ||
      (by !== "surface" && !nodeOf(partDef(p.part), by))
    );
  });
  return p ? `${partDef(p.part).name} is not on a point: move it on` : "";
}

/** Move q by m, if any (an angle that comes to 0 left out). */
export function turnBy(q: Posed, m: Move | null) {
  if (!m) return;
  const r = moved(q, m);
  q.pos = r.pos;
  q.rot = r.rot;
  for (const k of ["pitch", "roll"] as const) {
    if (r[k]) q[k] = r[k];
    else delete q[k];
  }
}

/** The symmetry a group of n on a part's points was made with: a pair in a mirror, a ring of n, else (some were taken) every point like it. */
export function symOnPoints(
  p: CraftPart,
  on: PartDef,
  n: number,
): [number, boolean | "x"] {
  if (p.mirror) return [2, p.mirror];
  return [!isNamed(p.node) || ringOf(on, p.node, n) ? n : 0, false];
}

/** The mirror copy of `one` (on point `node` of t), on t's point in the mirror if that is free; null if there is none. */
export function mirrorCopy<T extends Posed>(
  t: CraftPart,
  node: string,
  m: true | "x",
  one: T,
  o: { by: PartNode; free: (node: string) => boolean },
) {
  const k = mirrorOf(t, node, m);
  const y = k && o.free(k) && nodeOf(partDef(t.part), k);
  if (!k || !y) return null;
  const at = add(t.pos, qRotate(partQ(t), y.at));
  return {
    ...hungAt(mirrored(one, m), at, o.by),
    node: k,
    flip: true as const,
  };
}
