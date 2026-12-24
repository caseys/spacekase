import {
  buildingOf,
  isMod,
  type Built,
  type BuildingKind,
  type OwnKind,
} from "../terrain/base";

/**
 * Material: what a base away from home is built of. Ships carry it there in crates. A base keeps
 * what was brought and when; what stands there takes its weight out of that. So moving, removing and undoing need no books
 * of their own, and going back in time takes back what came later.
 */
export const MATERIAL = "material";
/** free: kg that was never brought: what stood there before buildings took any. in: [when, kg]; less than 0: a ship took it along. */
export interface Stock {
  free: number;
  in: [t: number, kg: number][];
}

const T: Record<OwnKind, number> = {
  camp: 1,
  field: 3,
  grass: 0.5,
  gravel: 2,
  comms: 4,
  rigtent: 1,
  shed: 4,
  hall: 9,
  assembly: 15,
  canvas: 1,
  hangar: 5,
  longhangar: 9,
  leanto: 1,
  garage: 3,
  lab: 6,
  mission: 6,
  lounge: 5,
  depot: 4,
  tower: 3,
  airstrip: 6,
  runway: 12,
  heavypad: 40,
  ringpad: 40,
};
/** kg that a base elsewhere has when it is put on the map and not founded by going there: enough for one of each building (heavy pads take more: that has to be brought). */
export const STARTER =
  (Object.values(T).reduce((m, t) => m + t, 0) - T.heavypad - T.ringpad) * 1000;
/** kg of material it takes. */
export const weighs = (k: BuildingKind) => (isMod(k) ? modT(k) : T[k]) * 1000;
/** A mod's goes by its plot, as ours do about. */
function modT(k: BuildingKind) {
  const [x, z] = buildingOf(k).half;
  return Math.max(0.5, Math.round((x * z) / 40) / 2);
}
const standing = (built: Built[] | undefined) =>
  (built ?? []).reduce((m, b) => m + weighs(b.kind), 0);
/** kg that is there to build with. */
export const left = (s: Stock | undefined, built: Built[] | undefined) =>
  Math.max(
    0,
    (s?.free ?? 0) +
      (s?.in ?? []).reduce((m, [, kg]) => m + kg, 0) -
      standing(built),
  );
export const newStock = (): Stock => ({ free: 0, in: [] });
/** kg more at time t (less than 0: taken away). Only the last few are kept apart: nobody goes back further than that. */
export function bring(s: Stock, t: number, kg: number) {
  s.in.push([t, kg]);
  while (s.in.length > 60) {
    const [a, b] = s.in.splice(0, 2);
    s.in.unshift([b[0], a[1] + b[1]]);
  }
}
/** Gone back to time t: what came after it never did. */
export const takeBack = (s: Stock, t: number) => {
  s.in = s.in.filter(([at]) => at <= t);
};
/** What still stands when there is less than it took: the last put up go first. The same list if all of it does. */
export function afford(s: Stock | undefined, built: Built[]): Built[] {
  const brought =
    (s?.free ?? 0) + (s?.in ?? []).reduce((m, [, kg]) => m + kg, 0);
  let n = built.length;
  while (n > 0 && standing(built.slice(0, n)) > brought) n--;
  return n < built.length ? built.slice(0, n) : built;
}
/** From a file. A base from before there was material keeps what it has. */
export function soundStock(x: unknown, built: Built[] | undefined): Stock {
  const s = x as Stock | undefined;
  const kg = (n: unknown): n is number =>
    typeof n === "number" && Math.abs(n) < 1e9;
  if (!s || !kg(s.free) || s.free < 0 || !Array.isArray(s.in))
    return { free: standing(built), in: [] };
  return {
    free: s.free,
    in: s.in
      .filter((e) => Array.isArray(e) && Number.isFinite(e[0]) && kg(e[1]))
      .slice(-60)
      .map(([t, n]) => [t, n]),
  };
}
