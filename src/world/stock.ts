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
type Span = [from: number, to: number, kg: number];
export interface Stock {
  free: number;
  in: [t: number, kg: number][];
  /** At a base on the home planet: its depot is always full. */
  full?: true;
  /** What the base does with time (colony.ts). made: the world time its books are written up to. fuel: propellant in its depots, and people: who lives there, each as material is kept: [when, how much more]. */
  made?: number;
  /** What its buildings made, material and propellant, each as stretches of time [from, to, kg]: so going back into one takes back its share, and a year of work is a few lines. */
  dug?: Span[];
  brewed?: Span[];
  fuel?: [t: number, kg: number][];
  people?: [t: number, n: number][];
  /** The ships that stand there now, as they were when last dealt with (app/othersView.ts): W they can spare the buildings, how many are aboard to lend a hand, their free seats as homes, and the kg an hour of those that work for the base. */
  ships?: {
    w: number;
    crew: number;
    homes?: number;
    material?: number;
    propellant?: number;
  };
  /** W that beams bring it, as last dealt out (app/beams.ts); less than 0: W it sends by one. */
  beam?: number;
  /** Buildings a blast has damaged (app/padRepair.ts), by id: [when, 1 to 3 as a pad's level, kg of material to repair it]. Until then one does nothing. */
  hurt?: Record<string, BuildingHurt>;
}
export type BuildingHurt = [t: number, level: number, kg: number];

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
  solar: 4,
  mine: 6,
  plant: 8,
  habitat: 5,
  reactor: 12,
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
  const { half, weighs: t } = buildingOf(k);
  if (t) return t;
  const [x, z] = half;
  return Math.max(0.5, Math.round((x * z) / 40) / 2);
}
const standing = (built: Built[] | undefined) =>
  (built ?? []).reduce((m, b) => m + weighs(b.kind), 0);
/** kg of repairs still owed for damaged buildings that were taken down: that gives back no more than repairing and then removing would. */
const owed = (s: Stock | undefined, built: Built[] | undefined) =>
  Object.entries(s?.hurt ?? {}).reduce(
    (m, [id, [, , kg]]) => m + (built?.some((b) => b.id === id) ? 0 : kg),
    0,
  );
/** kg that is there to build with. */
export const left = (s: Stock | undefined, built: Built[] | undefined) =>
  Math.max(
    0,
    (s?.free ?? 0) +
      (s?.in ?? []).reduce((m, [, kg]) => m + kg, 0) +
      worked(s?.dug) -
      standing(built) -
      owed(s, built),
  );
export const newStock = (): Stock => ({ free: 0, in: [] });
/** Where building takes nothing: what stands there was never paid for, and the depot stays full. What it digs is all its own. */
export function freely(s: Stock, built: Built[] | undefined) {
  s.free = standing(built);
  s.full = true;
}
/** Nothing was brought or made, and nobody lives there. */
export const bare = (s: Stock | undefined) =>
  !s ||
  (Math.abs(s.free + sum(s.in)) < SLACK &&
    worked(s.dug) < SLACK &&
    fuelOf(s) < SLACK &&
    !peopleOf(s) &&
    !Object.keys(s.hurt ?? {}).length);
/** kg that what stands there takes beyond what was ever brought. */
export const short = (s: Stock | undefined, built: Built[]) =>
  Math.max(
    0,
    standing(built) +
      owed(s, built) -
      (s?.free ?? 0) -
      (s?.in ?? []).reduce((m, [, kg]) => m + kg, 0) -
      worked(s?.dug),
  );
/** kg more at time t (less than 0: taken away). Only the last few are kept apart: nobody goes back further than that. */
export function bring(s: Stock, t: number, kg: number) {
  add(s.in, t, kg);
}
function add(l: [number, number][], t: number, n: number) {
  // (what comes and goes at one moment, as in the builder with its clock stopped, is one line, or none)
  const same = l.at(-1)?.[0] === t ? l.pop()![1] : 0;
  if (same + n) l.push([t, same + n]);
  while (l.length > 60) {
    const [a, b] = l.splice(0, 2);
    l.unshift([b[0], a[1] + b[1]]);
  }
}
const sum = (l: [number, number][] | undefined) =>
  (l ?? []).reduce((m, [, n]) => m + n, 0);
const worked = (l: Span[] | undefined) =>
  (l ?? []).reduce((m, [, , kg]) => m + kg, 0);
/** A day of world time, s: as long as a stretch of work grows before another begins. */
const STRETCH = 86_400;
/** kg made from world time `from` to `to`: on to the stretch that ended there at the same rate, or a new one, so that going back into it takes exactly its share. The oldest are joined. */
export function make(
  s: Stock,
  what: "dug" | "brewed",
  from: number,
  to: number,
  kg: number,
) {
  const l = (s[what] ??= []);
  const last = l.at(-1);
  const same =
    !!last &&
    Math.abs(last[2] * (to - from) - kg * (last[1] - last[0])) < to - from;
  if (last && same && last[1] === from && to - last[0] <= STRETCH) {
    last[1] = to;
    last[2] += kg;
  } else l.push([from, to, kg]);
  while (l.length > 60) {
    const [a, b] = l.splice(0, 2);
    l.unshift([a[0], b[1], a[2] + b[2]]);
  }
}
/** kg of propellant in its depots, and how many live there. */
export const fuelOf = (s: Stock | undefined) =>
  s?.full ? Infinity : Math.max(0, sum(s?.fuel) + worked(s?.brewed));
export const peopleOf = (s: Stock | undefined) =>
  Math.max(0, Math.round(sum(s?.people)));
/** So much more at time t (less than 0: taken), never below nothing. */
export const pump = (s: Stock, t: number, kg: number) =>
  add((s.fuel ??= []), t, Math.max(kg, -fuelOf(s)));
export const move = (s: Stock, t: number, n: number) =>
  add((s.people ??= []), t, Math.max(n, -peopleOf(s)));
/** Gone back to time t: what came after it never did. */
export const takeBack = (s: Stock, t: number) => {
  s.in = s.in.filter(([at]) => at <= t);
  for (const k of ["fuel", "people"] as const)
    if (s[k]) s[k] = s[k].filter(([at]) => at <= t);
  // Of a stretch of work it goes back into, the share up to then stays.
  for (const k of ["dug", "brewed"] as const)
    if (s[k])
      s[k] = s[k]
        .filter(([from]) => from < t)
        .map(([from, to, kg]): Span =>
          to <= t ? [from, to, kg] : [from, t, (kg * (t - from)) / (to - from)],
        );
  for (const [id, [at]] of Object.entries(s.hurt ?? {}))
    if (at > t) delete s.hurt![id];
  if (s.made !== undefined) s.made = Math.min(s.made, t);
};
/** kg that sums of parts may be off by. */
export const SLACK = 0.5;
/** What still stands when there is less than it took: the last put up go first. The same list if all of it does. */
export function afford(s: Stock | undefined, built: Built[]): Built[] {
  const brought =
    (s?.free ?? 0) +
    (s?.in ?? []).reduce((m, [, kg]) => m + kg, 0) +
    worked(s?.dug);
  let n = built.length;
  while (n > 0 && standing(built.slice(0, n)) > brought + SLACK) n--;
  return n < built.length ? built.slice(0, n) : built;
}
function soundShips(x: Stock["ships"]) {
  const ok = (n: unknown): n is number =>
    typeof n === "number" && n >= 0 && n < 1e9;
  if (!x || !ok(x.w) || !ok(x.crew)) return {};
  const ships: NonNullable<Stock["ships"]> = { w: x.w, crew: x.crew };
  for (const k of ["homes", "material", "propellant"] as const)
    if (ok(x[k])) ships[k] = x[k];
  return { ships };
}
function soundHurt(x: Stock["hurt"]) {
  const l = Object.entries(x && typeof x === "object" ? x : {}).filter(
    ([, d]) => Array.isArray(d) && d.length === 3 && d.every(Number.isFinite),
  );
  return l.length ? { hurt: Object.fromEntries(l) } : {};
}
/** From a file. A base from before there was material keeps what it has. */
export function soundStock(x: unknown, built: Built[] | undefined): Stock {
  const s = x as Stock | undefined;
  const kg = (n: unknown): n is number =>
    typeof n === "number" && Math.abs(n) < 1e9;
  if (!s || !kg(s.free) || s.free < 0 || !Array.isArray(s.in))
    return { free: standing(built), in: [] };
  const list = (l: unknown): [number, number][] =>
    (Array.isArray(l) ? l : [])
      .filter((e) => Array.isArray(e) && Number.isFinite(e[0]) && kg(e[1]))
      .slice(-60)
      .map(([t, n]) => [t, n]);
  const spans = (k: "dug" | "brewed") => {
    const l = (Array.isArray(s[k]) ? s[k] : [])
      .filter(
        (e) =>
          Array.isArray(e) &&
          Number.isFinite(e[0]) &&
          Number.isFinite(e[1]) &&
          e[1] >= e[0] &&
          kg(e[2]) &&
          e[2] >= 0,
      )
      .slice(-60)
      .map(([a, b, n]): Span => [a, b, n]);
    return l.length ? { [k]: l } : {};
  };
  return {
    free: s.free,
    in: list(s.in),
    ...(Number.isFinite(s.made) && { made: s.made }),
    ...spans("dug"),
    ...spans("brewed"),
    ...(Array.isArray(s.fuel) && { fuel: list(s.fuel) }),
    ...(Array.isArray(s.people) && { people: list(s.people) }),
    ...soundShips(s.ships),
    ...soundHurt(s.hurt),
  };
}
