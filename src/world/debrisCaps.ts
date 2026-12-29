import { poseAt } from "../sim/idle";
import { len, sub, type Vec3 } from "../sim/vec";
import { MOST_DEBRIS } from "../vessel/limits";
import type { Vessel } from "./store";

/** Debris kept at most: all that isn't on the ground, and on the ground of each world. */
const MOST_ALOFT = 20;
const MOST_DOWN = 8;
/** m from the flown ship: within this it can be seen going. */
const NEAR = 2500;

/** A piece with nobody in it or out from it: it counts for the caps, and nothing is said of it. */
export const isDebris = (v: Vessel) =>
  !!v.debris && !v.state.crew?.aboard.length && !v.state.crew?.out.length;

/** Where the ship being flown is (null: none is). */
export type FlownAt = { body: number; r: Vec3 } | null;

export function nearFlown(v: Vessel, t: number, flownAt: FlownAt) {
  if (!flownAt) return false;
  const p = poseAt(v.state, null, t);
  return p.body === flownAt.body && len(sub(p.r, flownAt.r)) < NEAR;
}

/**
 * The debris that has to go: the oldest first, one out of sight of the flown ship before one near it. One in keep is in
 * use: it counts, and never goes.
 */
export function overCaps(
  vessels: readonly Vessel[],
  t: number,
  flownAt: FlownAt,
  keep: ReadonlySet<string | null> = new Set(),
): string[] {
  const groups = new Map<number, Vessel[]>(); // by the world it stands on; -1: not on the ground
  for (const v of vessels) {
    if (!isDebris(v)) continue;
    const k = v.state.mode === "landed" ? v.state.body : -1;
    const g = groups.get(k);
    if (g) g.push(v);
    else groups.set(k, [v]);
  }
  const out: string[] = [];
  for (const [k, g] of groups) {
    let over = g.length - (k < 0 ? MOST_ALOFT : MOST_DOWN);
    if (over <= 0) continue;
    g.sort((a, b) => a.rolledOut - b.rolledOut);
    const near: Vessel[] = [];
    for (const v of g) {
      if (!over) break;
      if (keep.has(v.id)) continue;
      if (nearFlown(v, t, flownAt)) near.push(v);
      else {
        out.push(v.id);
        over--;
      }
    }
    out.push(...near.slice(0, over).map((v) => v.id));
  }
  const rest = [...groups.values()].flat().filter((v) => !out.includes(v.id));
  const over = rest.length - MOST_DEBRIS;
  if (over > 0) {
    const free = rest.filter((v) => !keep.has(v.id));
    free.sort((a, b) => a.rolledOut - b.rolledOut);
    out.push(...free.slice(0, over).map((v) => v.id));
  }
  return out;
}
