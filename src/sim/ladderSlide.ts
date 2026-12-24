import { add, scale, type Vec3 } from "./vec";

export interface Ladder {
  part: number;
  base: Vec3;
  up: Vec3;
  out: Vec3;
  len: number;
  /** Of a ladder that slides out (a part with a deploy module): the whole of it, and how far out it is now. */
  slide?: { at: number; base: Vec3; len: number };
}

/** A ladder that slides out of the top of its part: only the rungs out so far (at, 0..1) can be climbed. */
export function slideOut(L: Ladder, at: number) {
  const k = (L.slide ??= { at: -1, base: L.base, len: L.len });
  if (k.at === at) return;
  k.at = at;
  L.len = k.len * at;
  L.base = add(k.base, scale(L.up, k.len - L.len));
}
/** A ladder of a part, as far out as it is now (one that slides out: a part with a deploy module). */
export function ladderOf(
  L: Ladder,
  d: { modules?: { deploy?: unknown } },
  at: () => number,
): Ladder {
  if (d.modules?.deploy) slideOut(L, at());
  return L;
}
/** Every ladder that slides out, to how far its part is open now. */
export function slideAll(ls: Ladder[], deployed: (part: number) => number) {
  for (const L of ls) if (L.slide) slideOut(L, deployed(L.part));
}
/** Can it be caught: its part is on the ship, and one that slides out is out far enough. */
export const catchable = (L: Ladder, s: { fitted(part: number): boolean }) =>
  s.fitted(L.part) && L.len >= 0.5;
