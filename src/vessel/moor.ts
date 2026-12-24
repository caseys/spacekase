import type { Quat, Vec3 } from "../sim/vec";
import {
  add,
  conj,
  cross,
  dot,
  len,
  qAxisAngle,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
} from "../sim/vec";
import type { AttachNode, CPort } from "./craft";

/**
 * Docked to ships of other agencies. Nothing is joined: every ship keeps its own design, save and
 * owner. They go round on one orbit, each standing `off` from it, so they never drift apart, and whatever becomes of one
 * leaves the others where they are.
 */
export interface Moored {
  /** From the shared orbit to where this ship is, m, not turning with anything. */
  off: Vec3;
  to: Tie[];
}
/** To one ship: whose and which, and the port of this ship that holds it. */
export interface Tie {
  a: string;
  id: string;
  part: number;
  end: AttachNode;
  /** When. sure: their own record has said the same since, so once it no longer does, they have left. */
  since: number;
  sure?: true;
}
/** The tie that came or went between two lists of them, and which: none if as many are held. */
export function tieChange(was: Tie[], now: Tie[]) {
  const came = now.length > was.length;
  const [more, less] = came ? [now, was] : [was, now];
  if (more.length === less.length) return null;
  const tie = more.find((t) => !less.some((u) => u.a === t.a && u.id === t.id));
  return tie && { came, tie };
}
/** At most this many at once. */
export const MOST_TIES = 8;
/** m/s a ship gets from the springs as it undocks. */
export const PUSH_OFF = 0.3;

/** A ship as it stands: its attitude, and the height in its own axes of the point its position is at (baseOf). */
export interface Standing {
  q: Quat;
  base: number;
}
const from = (s: Standing, p: CPort) =>
  qRotate(s.q, [p.at[0], p.at[1] - s.base, p.at[2]]);
/** Its port `mine` put on port `theirs` of a ship that stays as it is: the attitude it gets, squared up from the one it has, and where it then is from there. */
export function berthed(
  host: Standing,
  theirs: CPort,
  ship: Standing,
  mine: CPort,
): { q: Quat; at: Vec3 } {
  let q = qNorm(qmul(conj(host.q), ship.q));
  const is = qRotate(q, mine.axis);
  const want = scale(theirs.axis, -1);
  const ax = cross(is, want);
  const s = len(ax);
  if (s > 1e-9)
    q = qNorm(
      qmul(qAxisAngle(scale(ax, 1 / s), Math.atan2(s, dot(is, want))), q),
    );
  q = qNorm(qmul(host.q, q));
  return { q, at: sub(from(host, theirs), from({ q, base: ship.base }, mine)) };
}
/** The point of the shared orbit of a ship at r. */
export const orbitPoint = (r: Vec3, dock: Moored | undefined): Vec3 =>
  dock ? sub(r, dock.off) : r;
export const fromOrbit = (r: Vec3, dock: { off: Vec3 } | undefined): Vec3 =>
  dock ? add(r, dock.off) : r;
/** Without that one (undefined: it holds nobody any more). */
export function untied(
  d: Moored,
  t: Pick<Tie, "a" | "id">,
): Moored | undefined {
  const to = d.to.filter((x) => x.a !== t.a || x.id !== t.id);
  return to.length ? { ...d, to } : undefined;
}
