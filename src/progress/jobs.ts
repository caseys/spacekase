import type { DeedId, StepId } from "./steps";
import { ASKERS, ASKS } from "./askers";
import { bottledTo, lowHeight, TELLUS } from "../sim/bodies";

/**
 * Something somebody would pay for. What is asked follows from whose it is and how many they have had, so the server
 * comes to the same without keeping any. Each is another place or height than the last. There is always one that can be
 * done with what everybody is given, so nobody is ever left without a way to earn.
 *
 * Here: how much, how many, how far, and for how much. WHERE is not here: it is worked out from the job's id, the home
 * site and the terrain, in the game only (world/errands.ts). Whether it was done is for progress/watch.ts, from a Report.
 */
export type CoreKind =
  | "height"
  | "orbit"
  | "air"
  | "soil"
  | "sea"
  | "dust"
  | "far"
  | "hop"
  | "ferry"
  | "tour"
  | "flyby"
  | "haul"
  | "supply"
  | "weather"
  | "fuel"
  | "ore";
/** A mod's kind is "<plugin>.<name>". */
export type JobKind = CoreKind | (string & {});
export interface Job {
  id: string;
  kind: JobKind;
  /** km up: to be reached, or the orbit's middle height (height, orbit, fuel, air: the lowest). For soil, sea, ferry and haul: about how far from home, km (the place is where the ground allows). */
  km: number;
  /** An orbit's tilt, degrees, within 5. */
  tilt?: number;
  /** air: the highest, km. */
  to?: number;
  /** How many people, and how many kg of goods, fuel or ore. */
  people?: number;
  kg?: number;
  /** Which world (far, flyby: 1 is Selene). */
  body?: number;
  money: number;
  say: string;
}
/** An orbit asked for: this near its middle height, m, and its tilt, degrees. */
export const WITHIN = { high: 10_000, tilt: 5 };
/** How near a place a ship has to come down, and how near a base of one's own, m. */
export const REACH = {
  place: 1000,
  base: 3000,
  /** Of the edge of a town; and how far off a ship has to come from to be a visit. */ town: 2500,
  away: 15_000,
};
/** km: where the air of Tellus ends, and the low orbit over it. */
const AIR = TELLUS.atmosphere!.top / 1000;
const LOW = lowHeight(TELLUS) / 1000;
/** Pay is in whole fifties. */
const pay = (x: number) => 50 * Math.round(x / 50);

/** What a ship has done and carries, as plain facts: all that a kind has to judge by. watch.ts makes it. */
export interface Report {
  body: number;
  /** On the ground (or recovered), and whole enough: somebody or a probe is in charge of it. */
  landed: boolean;
  led: boolean;
  /** On Tellus. At one of one's own bases, or recovered: the sample is "home". */
  home: boolean;
  base: boolean;
  /** m: the furthest from Tellus this trip. */
  top: number;
  /** Has been round something, been to another world, been to Selene, this trip. */
  orbit: boolean;
  away: boolean;
  moon: boolean;
  /** Launched from the ground of Tellus on this trip. */
  launched: boolean;
  /** m from where it took off to where it is. A weather box is aboard and switched on. */
  flew: number;
  weather: boolean;
  /** In orbit round Tellus: the lowest and highest, m over the ground. */
  ring: { lo: number; hi: number } | null;
  /** Of this job: those aboard, kg of goods put aboard at the pad and still there, kg of propellant, kg of ore. */
  people: number;
  goods: number;
  fuel: number;
  ore: number;
  samples: readonly Sample[];
  /** m from this job's place to the ship, or to unit direction `at` on world `body` if given. Infinity: no place, or another world. */
  from(at?: readonly number[], body?: number): number;
}
/** Something taken: where from and when. kind: air, dust, soil, sea. h: m above the sea. dir: planet-fixed, unit. */
export interface Sample {
  kind: "air" | "dust" | "soil" | "sea";
  body: number;
  dir: [number, number, number];
  h: number;
  t: number;
  /** The named place it was taken in (regions.ts), for ground and sea; older samples have none. */
  region?: string;
}
export const SAMPLES = 12;

export interface KindDef {
  /** Steps and deeds that have to be there before it is offered. */
  needs: { steps?: readonly StepId[]; deeds?: readonly DeedId[] };
  /** The amounts, from two numbers 0 to 1 that follow from the id alone. Pure. */
  define(a: number, b: number): Omit<Job, "id" | "kind">;
  /** Is it done? Only for what mods add: ours are judged in watch.ts (it needs the orbit and the ground). Called when it lands or is in orbit. */
  done?(j: Job, r: Report): boolean;
  /** What counts, and what has to be aboard, for the "i": plain lines. */
  about?(j: Job): string[];
}
const people = (b: number, most: number) => 1 + Math.floor(b * most);
const km = (a: number, lo: number, step: number, n: number) =>
  lo + step * Math.round(a * n);

// ---- The words ------------------------------------------------------------------------------------
// The short line a job is shown by. Who asks, what they say and the true sentence at the end are in askers.ts (askerOf, factOf).
const riders = (j: Job) => `${j.people} passenger${j.people === 1 ? "" : "s"}`;
const SAY: Record<CoreKind, (j: Job) => string> = {
  height: (j) => `Carry instruments ${j.km} km up`,
  orbit: (j) => `Put a satellite ${j.km} km up, tilted ${j.tilt}°`,
  air: (j) => `A bottle of air from between ${j.km} and ${j.to} km up`,
  soil: () => "A scoop of ground from a place on the map",
  sea: () => "Sea water from a place on the map",
  dust: () => "A bottle of what drifts in orbit",
  far: (j) =>
    `A scoop of ground from ${j.body === 1 ? "Selene" : "another world"}`,
  hop: (j) => `${riders(j)} to the edge of space and back`,
  ferry: (j) => `${riders(j)} to a place on the map`,
  tour: (j) => `${riders(j)} once round Tellus, and home`,
  flyby: (j) => `${riders(j)} past Selene, and home`,
  haul: (j) => `${j.kg} kg of goods to a place on the map`,
  weather: () => "The weather, read beside a city",
  supply: (j) => `${j.kg} kg of goods to a base of yours`,
  fuel: (j) => `${j.kg} kg of propellant, in orbit ${j.km} km up`,
  ore: (j) => `${j.kg} kg of ore, from another world`,
};

// ---- The kinds ------------------------------------------------------------------------------------
/**
 * Every kind: ours below, a mod's added with addJobKind. The order is the order they are offered in.
 * Pay is set from what the cheapest ship that can do it costs (billOf of our stock ships, test/fly/price.ts) less what comes back
 * of it, and something over, so that a dearer ship pays for itself and flying the cheapest over and over is not the best living.
 * The least a kind pays is more than that ship costs at worst (nothing or little of it home, or recovered far off). When a ship
 * gets dearer, its kinds have to follow. As of 2026-12-27:
 *   height, air, soil, sea: Cricket 825, 435 of it comes back: 455 to 520 net, pay 900 to 2,150 (a plane that lands back costs next to nothing)
 *   orbit, dust: Sparrow 2,315, which stays up or brings 445 home, pay 2,600 to 4,100
 *   ferry, haul: Heron 3,055 (planes come back whole), pay by distance and load, 1,100 to 5,000
 *   hop: Puffin 14,680, the capsule and the cabin come back, 10,710: 5,600 to 7,200 net, pay 7,900 to 10,900
 *   tour: Pelican 19,850, the same comes back: 10,700 to 12,400 net, pay 14,500 to 19,500 (test/fly/guests.ts)
 *   flyby: Decade 60,330, the capsule and the cabin come back, 29,080: 35,600 to 40,000 net, pay 42,000 to 50,000
 *   supply: Mule 24,010 for up to 3 t, and it stays there, pay 27,000 to 54,500
 *   far, ore: down to Selene and home (Pathfinder L 34,760, 30,600 to 31,400 net), pay 34,900 to 39,900, with ore 36,250 to 57,250
 *   fuel: Wren 7,715 has over half a tonne left up there, Farseer 9,480 has 3.6 t, Drover 24,960 more than 6 t, pay 9,200 to 32,950
 * Old lists keep what they were paid: only new entries are checked. */
const KINDS = new Map<string, KindDef>([
  [
    "height",
    {
      needs: {},
      define: (a) => {
        const k = AIR + 5 + 5 * Math.round(a * 15);
        return { km: k, money: pay(600 + 3 * k), say: "" };
      },
    },
  ],
  [
    "orbit",
    {
      needs: {},
      define: (a, b) => {
        const k = LOW + 10 * Math.round(a * 25);
        const tilt = 5 * Math.round(b * 18);
        return { km: k, tilt, money: pay(2250 + 3 * k + 8 * tilt), say: "" };
      },
    },
  ],
  // With what everybody is given: a bottle on a probe, or a glider up on the winch. The bottle goes up a little and comes down whole.
  // Its highest is where there is still enough for the bottle (30 km), its lowest 6 km under that at the most.
  [
    "air",
    {
      needs: {},
      define: (a, b) => {
        const most = bottledTo(TELLUS) / 1000;
        const lo = km(a, 2, 2, Math.floor((most - 8) / 2));
        const hi = Math.min(most, lo + 15 + 5 * Math.round(b * 3));
        return { km: lo, to: hi, money: pay(750 + 8 * hi), say: "" };
      },
    },
  ],
  [
    "soil",
    {
      needs: {},
      define: (a) => {
        const k = km(a, 4, 4, 9);
        return { km: k, money: pay(950 + 25 * k), say: "" };
      },
    },
  ],
  [
    "sea",
    {
      needs: {},
      define: (a) => {
        const k = km(a, 6, 6, 9);
        return { km: k, money: pay(950 + 20 * k), say: "" };
      },
    },
  ],
  [
    "dust",
    {
      needs: { steps: ["heat"] },
      define: (a) => ({ km: 0, money: pay(2650 + 600 * a), say: "" }),
    },
  ],
  [
    "far",
    {
      needs: { deeds: ["touch"] },
      define: (a) => ({
        km: 0,
        body: 1,
        money: pay(34_900 + 5000 * a),
        say: "",
      }),
    },
  ],
  [
    "hop",
    {
      needs: { steps: ["capsule", "cabins"] },
      define: (a) => {
        const n = people(a, 3);
        return { km: 0, people: n, money: pay(6400 + 1500 * n), say: "" };
      },
    },
  ],
  [
    "ferry",
    {
      needs: { steps: ["props"] },
      define: (a, b) => {
        const k = km(a, 20, 10, 13);
        const n = people(b, 4);
        return {
          km: k,
          people: n,
          money: pay(600 + 12 * k + 300 * n),
          say: "",
        };
      },
    },
  ],
  [
    "tour",
    {
      needs: { steps: ["cabins", "hydrogen"], deeds: ["circle"] },
      define: (a) => {
        const n = people(a, 3);
        return { km: 0, people: n, money: pay(12_000 + 2500 * n), say: "" };
      },
    },
  ],
  [
    "flyby",
    {
      needs: { steps: ["cabins", "hydrogen", "w37"], deeds: ["circle"] },
      define: (a) => {
        const n = people(a, 3);
        return {
          km: 0,
          people: n,
          body: 1,
          money: pay(38_000 + 4000 * n),
          say: "",
        };
      },
    },
  ],
  [
    "haul",
    {
      needs: { steps: ["props"] },
      define: (a, b) => {
        const k = km(a, 20, 10, 13);
        const kg = 200 * (2 + Math.round(b * 8));
        return { km: k, kg, money: pay(500 + 15 * k + 1.2 * kg), say: "" };
      },
    },
  ],
  // One of the three cities nearest to home (world/errands.ts): about 90, 200 and 245 km from the first site.
  [
    "weather",
    {
      needs: { steps: ["props", "antenna"] },
      define: (a) => {
        const k = 100 + 60 * Math.min(2, Math.floor(a * 3));
        return { km: k, money: pay(1000 + 14 * k), say: "" };
      },
    },
  ],
  [
    "supply",
    {
      needs: { deeds: ["founded"] },
      define: (a) => {
        const kg = 500 * (2 + Math.round(a * 10));
        return { km: 0, kg, money: pay(21_500 + 5.5 * kg), say: "" };
      },
    },
  ],
  [
    "fuel",
    {
      needs: { steps: ["docking"] },
      define: (a, b) => {
        const k = LOW + 20 + 50 * Math.round(a * 5);
        const kg = 500 * (1 + Math.round(b * 5));
        return { km: k, kg, money: pay(4000 + 9 * kg + 5 * k), say: "" };
      },
    },
  ],
  [
    "ore",
    {
      needs: { steps: ["mining"] },
      define: (a) => {
        const kg = 500 * (1 + Math.round(a * 7));
        return { km: 0, kg, money: pay(33_250 + 6 * kg), say: "" };
      },
    },
  ],
]);
/** The kinds that are always offered. The others are offered four at a time. */
export const ALWAYS: readonly string[] = ["height", "orbit"];
/** Every kind there is, ours first (the only ones a server knows), then mods'. */
export const jobKinds = (): string[] => [...KINDS.keys()];
export const kindOf = (kind: string): KindDef | undefined => KINDS.get(kind);
/**
 * A mod adds a kind: id is "<plugin>.<name>". Refused (the reason is returned) where progress is earned online, as the
 * server only knows ours and would turn every such job away. null: it is in. To be wired to the plugin API: p.jobKind(name, def)
 * would call this with the plugin's id in front of the name and `online` = whether the world's list is kept by a server.
 */
export function addJobKind(
  id: string,
  def: KindDef,
  online: boolean,
): string | null {
  if (online) return "Jobs from mods can't be earned in an online world";
  if (!/^[a-z][a-z0-9-]{0,19}\.[a-z][a-z0-9-]{0,19}$/.test(id))
    return "A job kind is called <plugin>.<name>";
  if (KINDS.has(id)) return "There is such a kind already";
  if (
    KINDS.size > 60 ||
    !def ||
    typeof def.define !== "function" ||
    typeof def.needs !== "object"
  ) {
    return "That isn't a job kind";
  }
  KINDS.set(id, def);
  return null;
}
/** Is every step and deed it wants there? */
export const meets = (
  kind: string,
  steps: ReadonlySet<string>,
  done: ReadonlySet<string>,
) => {
  const n = KINDS.get(kind)?.needs;
  return (
    !!n &&
    (n.steps ?? []).every((s) => steps.has(s)) &&
    (n.deeds ?? []).every((d) => done.has(d))
  );
};
/** 0 to 1, always the same for the same text. */
export function chance(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
export function jobFor(agency: string, kind: JobKind, n: number): Job {
  const a = chance(`${agency}/${kind}/${n}`);
  const b = chance(`${n}/${kind}/${agency}`);
  const id = `${kind}:${n}`;
  const def = KINDS.get(kind)!;
  const j: Job = { id, kind, ...def.define(a, b) };
  if (!j.say)
    j.say = Object.hasOwn(SAY, kind) ? SAY[kind as CoreKind](j) : kind;
  return j;
}
export function readJob(agency: string, id: string): Job | null {
  const m = /^([a-z][a-z0-9.-]*):(0|[1-9]\d{0,5})$/.exec(id);
  return m && KINDS.has(m[1]) ? jobFor(agency, m[1], +m[2]) : null;
}
/** The one true sentence said when it is paid. */
export const factOf = (j: Job) =>
  Object.hasOwn(ASKS, j.kind) ? ASKS[j.kind].fact : "";
/** Who asks and what they say, one of three ways, by the job's id: "Pell, Weather forecaster: ...". */
export function askerOf(j: Job): string {
  const list = Object.hasOwn(ASKS, j.kind) ? ASKS[j.kind].asks : [];
  if (!list.length) return "";
  const a = list[Math.floor(chance(`${j.id}/ask`) * list.length)];
  const who = ASKERS[a.who];
  return `${who.name}, ${who.job}: ${a.text}`;
}
const LAB =
  "A lab that has worked on the sample counts as home. One landing is worth one job.";
/** What counts and what has to be aboard, for the "i": plain lines. A mod's kind gives its own (KindDef.about). */
export function aboutJob(j: Job): string[] {
  const crew = "With a probe core or crew aboard.";
  const km = (m: number) => `${m / 1000} km`;
  const who = `${j.people ?? 1} of the passengers of this job, from the pad`;
  switch (j.kind) {
    case "height":
      return [crew];
    case "orbit":
      return [
        `Within ${km(WITHIN.high)} of that height, halfway between its lowest and highest, and ${WITHIN.tilt}° of that tilt. ${crew}`,
      ];
    case "air":
      return [
        `Open a sample bottle between ${j.km} and ${j.to} km above the sea, and come down whole. ${crew}`,
        "The bottle is given to everybody.",
      ];
    case "soil":
      return [
        `Scoop the ground within ${km(REACH.place)} of the place, and bring the ship back to one of your own bases (or recover it). ${crew}`,
        "The scoop is given to everybody. Somebody on foot beside the ship can take the sample too.",
      ];
    case "sea":
      return [
        `Scoop sea water within ${km(REACH.place)} of the place, and bring the ship back to one of your own bases (or recover it). ${crew}`,
        "The scoop is given to everybody.",
      ];
    case "dust":
      return [
        "Open a sample bottle in orbit round Tellus and come home. " + crew,
        LAB,
      ];
    case "far":
      return [
        `Scoop the ground of ${j.body === 1 ? "Selene" : "another world"}, and bring the ship home. ${crew}`,
        LAB,
      ];
    case "hop":
      return [
        `Go above the air, over ${AIR} km, and come down whole with ${who} aboard. Board them from the menu of a cabin.`,
      ];
    case "ferry":
      return [
        `Land within ${km(REACH.place)} of the place with ${who} aboard. Board them from the menu of a cabin. ${crew}`,
      ];
    case "tour":
      return [
        `Go once round Tellus and land on it again with ${who} aboard. ${crew}`,
      ];
    case "flyby":
      return [
        `Fly past Selene and land on Tellus again with ${who} aboard. ${crew}`,
      ];
    case "haul":
      return [
        `Land within ${km(REACH.place)} of the place with ${j.kg} kg of goods aboard. Load them from the menu of a crate on your pad; it holds building material until that is thrown out. Goods that came from another agency don't count.`,
        crew,
      ];
    case "weather":
      return [
        `Fly there and land within ${km(REACH.town)} of the mark, at the edge of the city, with a weather box aboard, switched on. ${crew}`,
        "The weather box is in Science and comes with Antennas.",
      ];
    case "supply":
      return [
        `Land within ${km(REACH.base)} of the base with ${j.kg} kg of goods aboard. Load them from the menu of a crate on your pad. Goods that came from another agency don't count.`,
        crew,
      ];
    case "fuel":
      return [
        `In orbit round Tellus within ${km(WITHIN.high)} of that height, with ${j.kg} kg of propellant left in the tanks, in a ship that was launched from the ground on this trip.`,
        crew,
      ];
    case "ore":
      return [
        `Come home from another world with ${j.kg} kg of ore aboard. ${crew}`,
      ];
  }
  return kindOf(j.kind)?.about?.(j) ?? [];
}
