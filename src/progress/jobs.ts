import type { DeedId, StepId } from "./steps";
import { ASKERS, ASKS } from "./askers";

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
  /** Which world (far, tour: 1 is Selene). */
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
  tour: (j) =>
    `${riders(j)} once round ${j.body === 1 ? "Selene" : "Tellus"}, and home`,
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
 * of it, and something over, so that a dearer ship pays for itself and flying the cheapest over and over is not the best living:
 *   height, air, soil, sea: Cricket 650, a third comes back: about 400 net, pay 900 to 1,800 (a plane that lands back costs next to nothing)
 *   orbit, dust: Sparrow 1,010, half back: about 600 net, pay 1,500 to 3,000
 *   ferry, haul: Heron 2,735 (planes come back whole), pay by distance and load, 1,100 to 5,000
 *   hop: Puffin 14,350, the capsule and the cabin come back: 5,200 to 6,800 net, pay 7,500 to 10,500
 *   tour: Pelican 21,480, the same comes back: 12,300 to 13,900 net, pay 16,000 to 21,000, past Selene 20,000 to 28,000 (test/fly/guests.ts)
 *   far, supply, ore: a ship to Selene and back (Mule 13,460, Drover 15,150), about 9,000 net, pay 10,000 to 42,000
 *   fuel: a 12.9 t orbit probe, 4,710, about 4,000 net, pay 6,700 to 15,000
 * Old lists keep what they were paid: only new entries are checked. */
const KINDS = new Map<string, KindDef>([
  [
    "height",
    {
      needs: {},
      define: (a) => {
        const k = 75 + 5 * Math.round(a * 15);
        return { km: k, money: pay(600 + 3 * k), say: "" };
      },
    },
  ],
  [
    "orbit",
    {
      needs: {},
      define: (a, b) => {
        const k = 90 + 10 * Math.round(a * 25);
        const tilt = 5 * Math.round(b * 18);
        return { km: k, tilt, money: pay(1200 + 3 * k + 8 * tilt), say: "" };
      },
    },
  ],
  // With what everybody is given: a bottle on a probe, or a glider up on the winch. The bottle goes up a little and comes down whole.
  // Above 37 km there is too little for the bottle (modules/sample.ts).
  [
    "air",
    {
      needs: {},
      define: (a, b) => {
        const lo = km(a, 2, 2, 14);
        const hi = Math.min(35, lo + 15 + 5 * Math.round(b * 3));
        return { km: lo, to: hi, money: pay(600 + 8 * hi), say: "" };
      },
    },
  ],
  [
    "soil",
    {
      needs: {},
      define: (a) => {
        const k = km(a, 4, 4, 9);
        return { km: k, money: pay(800 + 25 * k), say: "" };
      },
    },
  ],
  [
    "sea",
    {
      needs: {},
      define: (a) => {
        const k = km(a, 6, 6, 9);
        return { km: k, money: pay(800 + 20 * k), say: "" };
      },
    },
  ],
  [
    "dust",
    {
      needs: { steps: ["heat"] },
      define: (a) => ({ km: 0, money: pay(1700 + 400 * a), say: "" }),
    },
  ],
  [
    "far",
    {
      needs: { deeds: ["touch"] },
      define: (a) => ({
        km: 0,
        body: 1,
        money: pay(10_000 + 3000 * a),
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
        return { km: 0, people: n, money: pay(6000 + 1500 * n), say: "" };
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
      needs: { steps: ["cabins"], deeds: ["circle"] },
      define: (a, b) => {
        const n = people(a, 3);
        const moon = b > 0.75;
        return {
          km: 0,
          people: n,
          body: moon ? 1 : 0,
          money: pay(moon ? 16_000 + 4000 * n : 13_500 + 2500 * n),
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
        return { km: 0, kg, money: pay(12_000 + 5 * kg), say: "" };
      },
    },
  ],
  [
    "fuel",
    {
      needs: { steps: ["docking"] },
      define: (a, b) => {
        const k = 150 + 50 * Math.round(a * 5);
        const kg = 500 * (1 + Math.round(b * 5));
        return { km: k, kg, money: pay(4500 + 3 * kg + 5 * k), say: "" };
      },
    },
  ],
  [
    "ore",
    {
      needs: { steps: ["mining"] },
      define: (a) => {
        const kg = 500 * (1 + Math.round(a * 7));
        return { km: 0, kg, money: pay(12_000 + 6 * kg), say: "" };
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
        `Go above the air, over 70 km, and come down whole with ${who} aboard. Board them from the menu of a cabin.`,
      ];
    case "ferry":
      return [
        `Land within ${km(REACH.place)} of the place with ${who} aboard. Board them from the menu of a cabin. ${crew}`,
      ];
    case "tour":
      return [
        `Go once round ${j.body === 1 ? "Selene" : "Tellus"} and land on Tellus again with ${who} aboard. ${crew}`,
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
