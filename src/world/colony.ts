import { buildingOf, powerOfBase, type Built } from "../terrain/base";
import { fuelOf, make, move, peopleOf, type Stock } from "./stock";

/**
 * What a base does with time. Nothing here runs: a base keeps the world time its books
 * are written up to, and whoever changes anything there, or looks, has them written up first, at the rates that held since.
 * So a year away costs one sum, time warp gains nothing, and going back in time takes it back as it does deliveries.
 */

/** The place: how much of the ground under the pad is ore (0 to 1; 0 where nothing can be dug, or nothing is known), and how bright the sun is there, 1 at home's distance. */
export interface Ground {
  rich: number;
  sun: number;
}
/** Ground this rich, or richer, is dug at full speed. */
const RICH = 0.3;
/** The sun over a whole day, of what it gives overhead: so nothing flickers, and a base needs no clock of its own. */
export const SUN_AVG = 0.3;
/** People each working building wants. With nobody there the machines do this much by themselves. */
const HANDS = 2;
const ALONE = 0.25;

export interface Balance {
  /** W its buildings want, and W there is for them, the sun as its average. */
  need: number;
  have: number;
  /** 0 to 1: how well they are fed with power, with hands, and by the ground. */
  power: number;
  hands: number;
  ore: number;
  /** kg an hour, as things stand. */
  makes: { material: number; propellant: number };
  homes: number;
  people: number;
  /** kg its depots keep, and have. */
  tank: number;
  fuel: number;
  /** What is left of its power for ships that stand there (world/grid.ts). */
  left: { sun: number; steady: number; store: number };
  /** W its buildings take of what those ships can spare, and how many aboard them lend a hand. */
  draws: number;
  aboard: number;
  /** Of homes and makes, what is in those ships. */
  ships: { homes: number; material: number; propellant: number };
}

export function balance(
  built: readonly Built[] | undefined,
  s: Stock | undefined,
  g: Ground,
): Balance {
  const all = (built ?? []).map((b) => buildingOf(b.kind));
  const total = (f: (b: (typeof all)[number]) => number | undefined) =>
    all.reduce((m, b) => m + (f(b) ?? 0), 0);
  // What a beam brings is as good as a reactor's; what one takes away, the buildings never see.
  const beam = s?.beam ?? 0;
  const raw = powerOfBase(built);
  const gross = {
    ...raw,
    steady: Math.max(0, raw.steady + beam),
    sun: Math.max(
      0,
      raw.sun +
        Math.min(0, raw.steady + beam) / (SUN_AVG * Math.max(1e-6, g.sun)),
    ),
  };
  const need = total((b) => b.use);
  const sun = SUN_AVG * Math.max(0, g.sun);
  const own = gross.steady + gross.sun * sun;
  const draws = Math.min(s?.ships?.w ?? 0, Math.max(0, need - own));
  const have = own + draws;
  const power = need > 0 ? Math.min(1, have / need) : 1;
  const people = peopleOf(s);
  const aboard = s?.ships?.crew ?? 0;
  const theirs = {
    homes: s?.ships?.homes ?? 0,
    material: s?.ships?.material ?? 0,
    propellant: s?.ships?.propellant ?? 0,
  };
  const homes = total((b) => b.homes) + theirs.homes;
  const wanted = HANDS * all.filter((b) => b.works).length;
  const hands =
    wanted > 0
      ? // With more people than homes (a ship left, a habitat went) nobody is lost, but only those with a home work.
        ALONE +
        (1 - ALONE) * Math.min(1, (Math.min(people, homes) + aboard) / wanted)
      : 1;
  const ore = Math.min(1, Math.max(0, g.rich) / RICH);
  const tank = total((b) => b.tank);
  const fuel = Math.min(tank, fuelOf(s));
  const rate = (what: "material" | "propellant") =>
    total((b) => (b.works?.makes === what ? b.works.rate : 0)) *
    power *
    hands *
    ore;
  if (fuel >= tank) theirs.propellant = 0; // a full depot takes nothing from ships either
  // The buildings take theirs first: of what is made day and night, then of the sun.
  const more = Math.max(0, need - gross.steady);
  return {
    need,
    have,
    power,
    hands,
    ore,
    makes: {
      material: rate("material") + theirs.material,
      propellant: fuel < tank ? rate("propellant") + theirs.propellant : 0,
    },
    ships: theirs,
    homes,
    people,
    tank,
    fuel,
    left: {
      steady: Math.max(0, gross.steady - need),
      sun: Math.max(0, gross.sun - (sun > 0 ? more / sun : gross.sun)),
      store: gross.store,
    },
    draws,
    aboard,
  };
}

/** The books up to world time t, as things stood since they were last written. Call it before anything at the base changes (a building, people, what the depot has), and before reading what it has. */
export function writeUp(
  s: Stock,
  built: readonly Built[] | undefined,
  t: number,
  g: Ground,
) {
  const from = s.made ?? t;
  s.made = Math.max(from, t);
  const h = (t - from) / 3600;
  if (!(h > 0)) return;
  const b = balance(built, s, g);
  if (b.makes.material > 0) make(s, "dug", from, t, b.makes.material * h);
  if (b.makes.propellant > 0)
    make(
      s,
      "brewed",
      from,
      t,
      Math.min(b.tank - b.fuel, b.makes.propellant * h),
    );
}

/** So many people come to live there at world time t, as far as there are homes free (fewer than 0: so many leave). Returns how many did. */
export function settle(
  s: Stock,
  built: readonly Built[] | undefined,
  t: number,
  g: Ground,
  n: number,
): number {
  writeUp(s, built, t, g); // they worked, or were missed, up to now
  const b = balance(built, s, g);
  const did = Math.round(
    n > 0
      ? Math.min(n, Math.max(0, b.homes - b.people))
      : -Math.min(-n, b.people),
  );
  if (did) move(s, t, did);
  return did;
}
