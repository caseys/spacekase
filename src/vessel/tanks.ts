import { partDef } from "./catalog";
import type { CPart, Compiled, CraftPart } from "./craft";
import { balanced } from "./tankBalance";

/** The most a tank's priority may be, either way (saved files and designs from others are held to it). */
export const PRI_MAX = 9;

/**
 * What a part says of how its tank is drawn on (CraftPart.pri, .lock): only for a part that holds propellant, and only what is
 * plain and in range; the rest is dropped. Nothing for a priority of 0 or a tank not locked.
 */
export function fuelUse(
  p: { pri?: unknown; lock?: unknown },
  d: { prop: number },
): Pick<CraftPart, "pri" | "lock"> {
  if (d.prop <= 0) return {};
  const pri =
    typeof p.pri === "number" &&
    Number.isInteger(p.pri) &&
    Math.abs(p.pri) <= PRI_MAX
      ? p.pri
      : 0;
  return {
    ...(pri ? { pri } : {}),
    ...(p.lock === true ? { lock: true as const } : {}),
  };
}

const cap = (p: Pick<CPart, "def">) => partDef(p.def).prop;
const pris = (p: Pick<CPart, "pri">) => p.pri ?? 0;
const byPool = new WeakMap<readonly CPart[], number[][]>();
/** The parts that hold propellant of each pool (by part number). */
function partsOf(c: Pick<Compiled, "parts" | "pools">): number[][] {
  let m = byPool.get(c.parts);
  if (!m) {
    m = c.pools.map(() => []);
    c.parts.forEach((p, i) => {
      if (cap(p) > 0) (m![p.pool] ??= []).push(i);
    });
    byPool.set(c.parts, m);
  }
  return m;
}
/** The tanks of a pool, by part number. */
export const tanksOf = (c: Pick<Compiled, "parts" | "pools">, pool: number) =>
  partsOf(c)[pool] ?? [];

const none = () => false;
/** kg the tanks of a pool have room for. gone: a tank torn off holds nothing. */
export const roomOf = (
  c: Pick<Compiled, "parts" | "pools">,
  pool: number,
  gone: (part: number) => boolean = none,
) => tanksOf(c, pool).reduce((m, i) => m + (gone(i) ? 0 : cap(c.parts[i])), 0);

/** Take `kg` out of (kg < 0) or put it into (kg > 0) these levels: more by room, less by level. Returns what did not fit. */
function pour(
  lv: number[],
  room: readonly number[],
  idx: readonly number[],
  kg: number,
): number {
  const w = idx.map((i) => (kg > 0 ? room[i] - lv[i] : lv[i]));
  const sum = w.reduce((m, x) => m + Math.max(0, x), 0);
  const done = Math.min(Math.abs(kg), sum);
  if (sum > 0)
    idx.forEach((i, j) => (lv[i] += Math.sign(kg) * ((done * w[j]) / sum)));
  return kg - Math.sign(kg) * done;
}
/**
 * Where each pool's propellant is, tank by tank (by part number, kg), so that the tanks of a pool add up to it. `tank` is what
 * was there: where a pool is off by some, the difference goes in (more by room) or comes out (less by level), locked tanks
 * last. With no `tank`, or one of the wrong length, each pool is spread by size. gone: tanks torn off, which have no room.
 * @public
 */
export function settle(
  c: Pick<Compiled, "parts" | "pools">,
  prop: readonly number[],
  tank?: readonly number[],
  gone: (part: number) => boolean = none,
): number[] {
  const out = c.parts.map(() => 0);
  const ok = tank?.length === c.parts.length;
  const room = c.parts.map((p, i) => (gone(i) ? 0 : cap(p)));
  partsOf(c).forEach((ps, j) => {
    const want = prop[j] ?? 0;
    const size = ps.reduce((m, i) => m + room[i], 0);
    if (!ok)
      return ps.forEach(
        (i) => (out[i] = size > 0 ? (want * room[i]) / size : 0),
      );
    ps.forEach((i) => (out[i] = room[i] > 0 ? Math.max(0, tank[i]) : 0));
    const diff = want - ps.reduce((m, i) => m + out[i], 0);
    if (Math.abs(diff) < 1e-9) return;
    const open = ps.filter((i) => !c.parts[i].lock);
    const shut = ps.filter((i) => c.parts[i].lock);
    const left = pour(out, room, open, diff);
    if (left) pour(out, room, shut, left);
  });
  return out;
}
/**
 * The propellant of each pool that is not in a locked tank (a tank locked, with no `tank` to say, holds its share by size).
 * @public
 */
export function freeOf(
  c: Pick<Compiled, "parts" | "pools">,
  prop: readonly number[],
  tank?: readonly number[],
): number[] {
  return partsOf(c).map((ps, j) => {
    const size = ps.reduce((m, i) => m + cap(c.parts[i]), 0);
    const held = ps.reduce(
      (m, i) =>
        m +
        (c.parts[i].lock
          ? (tank?.[i] ?? ((prop[j] ?? 0) * cap(c.parts[i])) / size)
          : 0),
      0,
    );
    return Math.max(0, (prop[j] ?? 0) - held);
  });
}
/** Is every tank of this pool locked (and there is one)? */
export const allLocked = (
  c: Pick<Compiled, "parts" | "pools">,
  pool: number,
) => {
  const ps = tanksOf(c, pool);
  return ps.length > 0 && ps.every((i) => c.parts[i].lock);
};
/**
 * The tanks an engine draws from now, of the pools it draws from (feed.ts drawsFrom): not locked, not empty, of those the highest priority.
 * @public
 */
export function drawTanks(
  c: Pick<Compiled, "parts" | "pools">,
  pools: readonly number[],
  tank: readonly number[],
): number[] {
  const from = pools
    .flatMap((j) => tanksOf(c, j))
    .filter((i) => !c.parts[i].lock && tank[i] > 0);
  const top = Math.max(...from.map((i) => pris(c.parts[i])));
  return from.filter((i) => pris(c.parts[i]) === top);
}
/** What an engine draws from now, worked out once and kept until something changes it (see TankState). */
export interface DrawPlan {
  from: number[];
  picks: number[];
  fac: number[];
  sums: number[];
  w: number[];
}
/**
 * The tanks drawTanks() picks for an engine drawing on these pools, with what leans each (tankScores, by part number; without it, or with every score nothing, no lean).
 * @public
 */
export function drawPlan(
  c: Pick<Compiled, "parts" | "pools">,
  from: number[],
  tank: readonly number[],
  score?: readonly number[],
): DrawPlan {
  const picks = drawTanks(c, from, tank);
  const ones = picks.map(() => 1);
  return {
    from,
    picks,
    fac: score
      ? balanced(
          ones,
          picks.map((i) => score[i] ?? 0),
        )
      : ones,
    sums: c.pools.map(() => 0),
    w: ones.slice(),
  };
}
/**
 * What share of an engine's draw each picked tank gives now (adds up to one, or all zero with nothing in them): the same from each pool, by level inside it, leaned by the plan's factors.
 * Works in the plan's own arrays, allocating nothing.
 * @public
 */
export function planShares(
  c: Pick<Compiled, "parts">,
  plan: DrawPlan,
  tank: readonly number[],
): number[] {
  const { picks, fac, sums, w } = plan;
  for (const i of picks) sums[c.parts[i].pool] = 0;
  for (const i of picks) sums[c.parts[i].pool] += tank[i];
  let total = 0;
  for (let n = 0; n < picks.length; n++) {
    const i = picks[n];
    const s = sums[c.parts[i].pool];
    w[n] = s > 0 ? (tank[i] / s) * fac[n] : 0;
    total += w[n];
  }
  for (let n = 0; n < picks.length; n++) w[n] = total > 0 ? w[n] / total : 0;
  return w;
}
