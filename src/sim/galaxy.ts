import type { Added } from "./added";
import { add, cross, dot, norm, scale, type Vec3 } from "./vec";

/**
 * Where star systems from mods stand: in a loose ring, ours one of them, round the middle of the Milky Way as our sky shows
 * it, evenly all the way round. Nothing of it moves. A system gets the first free place when its mod is added, and it is
 * written into its file ("at"): no star ever moves because of another mod, or because this list was changed. In AU, from
 * Helios. The order is such that a few are spread round the ring too, the first of them near us.
 */
const PLACES: readonly Vec3[] = [
  [1099, 1113, -864],
  [-4019, -1062, 1561],
  [-2520, 5990, -1601],
  [-8325, 1345, 1722],
  [-6683, 5550, -68],
  [540, 4534, -2005],
  [-1312, -528, 667],
  [-7234, -321, 2248],
  [-4058, 6345, -1139],
  [-8573, 3093, 1360],
  [-693, 6163, -1979],
  [-5509, -576, 1596],
  [-5363, 6053, -861],
  [1149, 3117, -1439],
  [-2779, -1144, 1046],
  [-7955, 4714, 373],
];
/** The middle of the ring and which way its plane faces, in the axes that files have their places in. */
const FILED_MIDDLE: Vec3 = [-3684, 2584, 51];
const FILED_UP: Vec3 = norm([0.2534, 0.3432, 0.9044]);
/** AU: the middle of the ring, where the black hole is, and which way its plane faces (unit), as they lie in this world (leanGalaxy). */
export let MIDDLE = FILED_MIDDLE;
export let RING_UP = FILED_UP;
/**
 * Turns the whole galaxy about Helios, so that its plane is so far (rad) from the one our planets go round in. Gives what
 * turns a place out of a file the same way.
 */
export function leanGalaxy(by: number): (at: Vec3) => Vec3 {
  const up: Vec3 = [0, 1, 0];
  const axis = norm(cross(FILED_UP, up));
  const a = Math.acos(dot(FILED_UP, up)) - by;
  const turn = (v: Vec3): Vec3 =>
    add(
      add(scale(v, Math.cos(a)), scale(cross(axis, v), Math.sin(a))),
      scale(axis, dot(axis, v) * (1 - Math.cos(a))),
    );
  MIDDLE = turn(FILED_MIDDLE);
  RING_UP = turn(FILED_UP);
  return turn;
}
/** AU: how far out Helios's light and pull count for anything. Beyond is the dark between the stars. */
export const EDGE = 50;
/** AU: the most a star from a mod reaches, and the most a system's stars stand from its middle. */
export const MOST_REACH = 300;
export const MOST_SPREAD = 250;
/** AU: a place is free with no star this near. */
const FREE = 600;

type Star = Record<string, unknown>;
const starIn = (x: unknown): Star | null =>
  !!x &&
  typeof x === "object" &&
  (x as Star).star === true &&
  (x as Star).around === undefined
    ? (x as Star)
    : null;
const vec = (x: unknown): Vec3 | null =>
  Array.isArray(x) && x.length === 3 && x.every(Number.isFinite)
    ? (x as unknown as Vec3)
    : null;
const far = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * A mod's files with a place for each star that goes round nothing and has none yet: all its stars in one, each `off` its
 * middle. Files are copied, never written into. was: the same mod before, whose stars stay where they were.
 */
export function placeStars(
  own: readonly Added[],
  others: readonly Added[],
  was: readonly Added[] = [],
): Added[] {
  const placeOf = (list: readonly Added[]): Vec3[] =>
    list.flatMap((x) => {
      const at = vec(starIn(x.file)?.at);
      return at ? [at] : [];
    });
  const old = new Map(
    was.flatMap((x) => {
      const at = vec(starIn(x.file)?.at);
      return at ? [[x.id, at] as const] : [];
    }),
  );
  // Where the mod's middle is already, if any of its stars stood somewhere before.
  let mid: Vec3 | undefined;
  for (const x of own) {
    const s = starIn(x.file);
    const at = old.get(x.id);
    if (!s || !at) continue;
    const off = vec(s.off) ?? [0, 0, 0];
    mid ??= [at[0] - off[0], at[1] - off[1], at[2] - off[2]];
  }
  const taken = [...placeOf(others), ...placeOf(own)];
  mid ??= PLACES.find((p) => taken.every((q) => far(p, q) > FREE));
  return own.map((x) => {
    const s = starIn(x.file);
    if (!s || s.at !== undefined) return x;
    const off = vec(s.off) ?? [0, 0, 0];
    const at =
      old.get(x.id) ??
      (mid && [mid[0] + off[0], mid[1] + off[1], mid[2] + off[2]]);
    const { off: _off, ...rest } = s;
    return { ...x, file: at ? { ...rest, at } : rest };
  });
}
