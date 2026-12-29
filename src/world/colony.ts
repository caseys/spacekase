import { buildingOf, powerOfBase, type Built } from "../terrain/base";
import { fuelOf, left, make, move, peopleOf, SLACK, type Stock } from "./stock";

/**
 * What a base does with time. Nothing here runs: a base keeps the world time its books
 * are written up to, and whoever changes anything there, or looks, has them written up first, at the rates that held since.
 * So a year away costs one sum, time warp gains nothing, and going back in time takes it back as it does deliveries.
 */

/** The place: how much of the ground under the pad is ore (0 to 1; 0 where nothing can be dug, or nothing is known), how bright the sun is there, 1 at home's distance, and the hours from sunset to sunrise. */
export interface Ground {
  rich: number;
  sun: number;
  night: number;
}
/** kg of material a base holds by itself; its depots add to it (`store`). A full one stops digging; what ships bring is kept all the same. */
const HOLDS = 20_000;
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
  /** Where its batteries don't last the night: hours of it, and how many of those they carry what the solar fields run. */
  dark?: { night: number; lasts: number };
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
  /** kg of material it holds before digging stops, and has to build with. */
  store: number;
  held: number;
  /** Those a blast has damaged, by id: they do nothing until repaired (stock.ts). */
  hurt?: Stock["hurt"];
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
  const sound = (built ?? []).filter((b) => !s?.hurt?.[b.id]);
  const hurt = (built ?? []).filter((b) => s?.hurt?.[b.id]);
  const all = sound.map((b) => buildingOf(b.kind));
  const total = (f: (b: (typeof all)[number]) => number | undefined) =>
    all.reduce((m, b) => m + (f(b) ?? 0), 0);
  // What a beam brings is as good as a reactor's; what one takes away, the buildings never see.
  const beam = s?.beam ?? 0;
  const raw = powerOfBase(sound);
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
  // The day is as long as the night, and the sun gives twice its average by day. What is over goes into the batteries,
  // and that is all the night has, beside what is made day and night.
  const steady = gross.steady + draws;
  const short = Math.max(0, need - steady);
  const noon = 2 * gross.sun * sun;
  const stored = g.night > 0 ? gross.store / g.night : Infinity;
  const night = Math.min(short, Math.max(0, noon - short), stored);
  const fed = Math.min(need, steady) + (Math.min(short, noon) + night) / 2;
  const power = need > 0 ? Math.min(1, fed / need) : 1;
  const lasts = short > 0 ? gross.store / short : Infinity;
  const dark =
    gross.sun > 0 && lasts < g.night ? { night: g.night, lasts } : undefined;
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
  const store = HOLDS + total((b) => b.store);
  const held = left(s, built as Built[] | undefined);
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
      material: held < store - SLACK ? rate("material") + theirs.material : 0,
      propellant: fuel < tank ? rate("propellant") + theirs.propellant : 0,
    },
    ships: theirs,
    homes,
    people,
    tank,
    fuel,
    store,
    held,
    dark,
    hurt: hurt.length
      ? Object.fromEntries(hurt.map((b) => [b.id, s!.hurt![b.id]]))
      : undefined,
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
  const dug = Math.min(b.store - b.held, b.makes.material * h);
  if (dug > 0) {
    // (full part of the way through: the stretch of work ends there, so that going back takes its true share)
    const full = from + (dug / b.makes.material) * 3600;
    make(s, "dug", from, Math.min(t, full), dug);
  }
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
