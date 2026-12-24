import { cleanItems, type Item } from "../vessel/items";
import { BODIES } from "../sim/bodies";
import { len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { surfaceHeight } from "../terrain/height";

/**
 * Things that lie on the ground by themselves: put down, picked up, kept in the world's save. One that is picked up is only
 * marked (`gone`, the time), so that going back in time brings it back; the marks are dropped when there are too many.
 */
export interface Lying {
  id: string;
  /** The part it is, and how many lie here (a thing that keeps its own state lies alone). */
  thing: string;
  n: number;
  kept?: Item["kept"];
  body: number;
  /** Where, fixed to the planet. */
  at: Vec3;
  /** It lies on the bare ground (not on a deck or roof): it is put on the ground as it is now when that has changed. */
  bare?: true;
  /** When it was put down, and when it was picked up. */
  t: number;
  gone?: number;
  /** The ship whose person put it down, and picked it up: its own save says whether it still has it (reconcileLying). */
  by?: string;
  goneBy?: string;
}
/** At most this many lie in a world, and this many picked-up marks are kept. */
export const MOST_LYING = 80;
const MOST_GONE = 40;

let list: Lying[] = [];
let keep: (l: Lying[]) => void = () => {};
/** The world's things, from now on; changed: one was put down or picked up. */
export function useLying(l: Lying[], changed: (l: Lying[]) => void) {
  list = l;
  keep = changed;
}
const live = (l: readonly Lying[]) => l.filter((x) => x.gone === undefined);
/** What lies by this place, within reach (m). */
export const lyingNear = (body: number, at: Vec3, reach: number): Lying[] =>
  live(list).filter((x) => x.body === body && len(sub(x.at, at)) <= reach);
/** Does anything lie on this body? (Asked every frame: makes nothing.) */
export const anyLying = (body: number) =>
  list.some((x) => x.gone === undefined && x.body === body);
export const lyingOn = (body: number) =>
  live(list).filter((x) => x.body === body);

/** Is there room for one more? (Asked before somebody lets go of a thing: what they put down is never refused after.) */
export const roomOnGround = () => live(list).length < MOST_LYING;
/** Puts one down at this place on the planet (found by the flight, on what is really there). */
export function putDown(
  e: {
    body: number;
    at: Vec3;
    bare?: boolean;
    thing: string;
    n: number;
    kept?: Item["kept"];
  },
  t: number,
  by?: string,
) {
  const gone = list.filter((x) => x.gone !== undefined);
  const old = gone.length >= MOST_GONE ? gone[0] : null;
  list = [
    ...list.filter((x) => x !== old),
    {
      id: `${Math.round(t * 1000).toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      thing: e.thing,
      n: e.n,
      ...(e.kept && { kept: e.kept }),
      body: e.body,
      at: e.at,
      ...(e.bare && { bare: true as const }),
      t,
      ...(by && { by }),
    },
  ];
  keep(list);
}
/** What lies on the bare ground lies on it as it is now: that can have changed (a base was built or taken away). */
export function settleLying() {
  for (const x of list) {
    if (!x.bare) continue;
    const R = BODIES[x.body].radius;
    const d = norm(x.at);
    x.at = scale(d, R + surfaceHeight(x.body, d, R));
  }
}
/** Gone in an explosion at this place (fixed to the planet): what lay within `reach` m. Returned, to be told of. */
export function destroyNear(
  body: number,
  at: Vec3,
  reach: number,
  t: number,
): Lying[] {
  const hit = lyingNear(body, at, reach);
  for (const x of hit) x.gone = t;
  if (hit.length) keep(list);
  return hit;
}
/** One is taken up. */
export function pickUp(id: string, t: number, by?: string) {
  const x = list.find((y) => y.id === id && y.gone === undefined);
  if (!x) return;
  x.gone = t;
  if (by) x.goneBy = by;
  keep(list);
}
/** Gone back to time t: what was put down later never was, and what was picked up later lies again. */
export function takeBackLying(t: number) {
  const was = list.length;
  let more = false;
  list = list.filter((x) => x.t <= t);
  for (const x of list)
    if (x.gone !== undefined && x.gone > t) {
      delete x.gone;
      delete x.goneBy;
      more = true;
    }
  if (more || list.length !== was) keep(list);
}

/**
 * Loaded: ground and ships may have been saved at different moments (the world within a second, a flown ship every few
 * seconds). Each thing is where its ship's own save says: put down after that ship was saved, it is still in the ship's hands
 * and is no longer here; picked up after, it lies here still. times: when each ship was saved.
 */
export function reconcileLying(times: ReadonlyMap<string, number>) {
  const was = JSON.stringify(list);
  const at = (id?: string) => (id === undefined ? undefined : times.get(id));
  list = list.filter((x) => !((at(x.by) ?? Infinity) < x.t));
  for (const x of list)
    if (x.gone !== undefined && (at(x.goneBy) ?? Infinity) < x.gone) {
      delete x.gone;
      delete x.goneBy;
    }
  if (JSON.stringify(list) !== was) keep(list);
}

/** What a file says, as far as it is sound. */
export function soundLying(raw: unknown): Lying[] {
  if (!Array.isArray(raw)) return [];
  const out: Lying[] = [];
  for (const r of raw.slice(0, MOST_LYING + MOST_GONE)) {
    const one = cleanItems([
      { id: r?.thing, n: r?.n, ...(r?.kept && { kept: r.kept }) },
    ]);
    const ok =
      one &&
      typeof r.id === "string" &&
      r.id.length < 40 &&
      Number.isInteger(r.body) &&
      !!BODIES[r.body] &&
      Array.isArray(r.at) &&
      r.at.length === 3 &&
      r.at.every(Number.isFinite) &&
      (r.bare === undefined || r.bare === true) &&
      Number.isFinite(r.t) &&
      (r.gone === undefined || Number.isFinite(r.gone));
    if (!ok) continue;
    out.push({
      id: r.id,
      thing: one[0].id,
      n: one[0].n,
      ...(one[0].kept && { kept: one[0].kept }),
      body: r.body,
      at: [r.at[0], r.at[1], r.at[2]],
      ...(r.bare && { bare: true as const }),
      t: r.t,
      ...(r.gone !== undefined && { gone: r.gone }),
      ...(typeof r.by === "string" && r.by.length < 60 && { by: r.by }),
      ...(typeof r.goneBy === "string" &&
        r.goneBy.length < 60 && { goneBy: r.goneBy }),
    });
  }
  return out;
}
