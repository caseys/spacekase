/**
 * What can be learned, what is worth doing once, and how far a base goes. Amounts are set by flying.
 * Changing one changes nothing for what has already been done: that is kept as it was paid.
 */
export interface Step {
  name: string;
  branch:
    | "Rockets"
    | "Engines"
    | "Planes"
    | "People"
    | "Robots"
    | "Knowing"
    | (string & {});
  /** Science, full price. */ cost: number;
  needs: readonly string[];
  /** The building it takes, and how far that has to be upgraded: at any one base. */ work?: readonly [
    Work,
    number,
  ];
  /** Having done this halves it. */ half?: string;
  /** Not to be had yet. */ later?: true;
  /** A deed: not a word of this step before it is done. */ after?: string;
  /** A line for the "i". */ about?: string;
}
const step = (
  name: string,
  branch: Step["branch"],
  cost: number,
  needs: readonly string[] = [],
  half?: string,
): Step => ({ name, branch, cost, needs, ...(half ? { half } : {}) });
const later = (
  name: string,
  branch: Step["branch"],
  needs: readonly string[] = [],
): Step => ({
  name,
  branch,
  cost: 0,
  needs,
  later: true,
});
const at = (s: Step, work: Work, to: number): Step => ({
  ...s,
  work: [work, to],
});
const TREE = {
  w06: step("0.6 m rockets", "Rockets", 0),
  solid: step("Solid motors", "Engines", 0),
  glider: step("Gliders", "Planes", 0), // given
  props: step("Propellers", "Planes", 10, [], "glide"),
  jets: at(
    step("Jets and swept wings", "Planes", 20, ["props"], "hop"),
    "hangar",
    1,
  ),
  kerosene: at(
    {
      ...step("Kerosene engines", "Engines", 10, [], "space"),
      about: "What goes to orbit. A tent can't handle them.",
    },
    "assembly",
    1,
  ),
  w12: step("1.2 m rockets", "Rockets", 10, ["kerosene"], "orbit"),
  w18: step("1.8 m rockets", "Rockets", 24, ["w12"], "back"),
  heat: step("Heat shields", "People", 12, ["kerosene"], "back"),
  capsule: step("Crew capsule", "People", 20, ["w18", "heat"], "return"),
  solar: step("Solar cells", "Robots", 8, ["kerosene"], "orbit"),
  antenna: step("Antennas", "Robots", 8, [], "height"),
  thrusters: step("Thrusters", "Robots", 10, ["kerosene"], "orbit"),
  counter: step("Radiation counter", "Knowing", 8, [], "space"),
  // Selene, and what is done there. 2.4 m wants a pad that only a base has.
  storable: step("Storable fuel", "Engines", 10, ["w12"], "selene"),
  hydrogen: step("Hydrogen engines", "Engines", 16, ["storable"], "touch"),
  w24: step("2.4 m rockets", "Rockets", 20, ["capsule"], "step"),
  docking: step("Docking", "People", 12, ["thrusters", "w12"], "circle"),
  cabins: step("Cabins and labs", "People", 16, ["docking"], "dock"),
  rovers: at(step("Rovers", "Robots", 10, ["w12"], "touch"), "garage", 1),
  mining: at(step("Mining", "Robots", 16, ["rovers"], "founded"), "garage", 2),
  survey: step(
    "Surveys from orbit",
    "Knowing",
    20,
    ["counter", "w24"],
    "listen",
  ),
  w37: step("3.7 m rockets", "Rockets", 30, ["w24", "cabins"], "five"),
  w48: later("4.8 m rockets", "Rockets", ["w37"]),
  w60: later("6 m rockets", "Rockets", ["w48"]),
} satisfies Record<string, Step>;
/** Steps and deeds that are added (addRules) put their names in these, so that a name nobody has is still an error. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface MoreSteps {}
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface MoreDeeds {}
export type StepId = keyof typeof TREE | keyof MoreSteps;
export const STEPS = { ...TREE } as Partial<Record<StepId, Step>> as Record<
  StepId,
  Step
>;
export const GIVEN: StepId[] = ["w06", "solid", "glider"];
/** Not a word of it yet: what opens it hasn't been done. */
export const secret = (id: StepId, done: ReadonlySet<string>) =>
  !!STEPS[id].after && !done.has(STEPS[id].after);

/** Worth something the first time. takes: the steps it can't be done without, beyond those everybody is given. */
export interface DeedIs {
  name: string;
  /** As a thing still to do, in the list of goals (none: its name). */
  todo?: string;
  money: number;
  science: number;
  takes?: readonly string[];
  /** Not a word of it before this is done: one that waits for itself is never told of. */ after?: string;
  /** What counts, for the "i", and what is said when it is done (none: its name), for what is added. */ counts?: string;
  told?: string;
  /** Part of the story: found again if it is told again, and not paid for twice. */ retold?: true;
}
const DONE = {
  launch: {
    name: "First launch",
    todo: "Launch your first ship",
    money: 1000,
    science: 2,
  },
  glide: {
    name: "A glider down on its wheels",
    todo: "Land a glider on its wheels",
    money: 1500,
    science: 6,
  },
  height: {
    name: "Above 10 km",
    todo: "Climb above 10 km",
    money: 1500,
    science: 4,
  },
  hop: {
    name: "Landed a plane 50 km from where it took off",
    todo: "Land a plane 50 km from where it took off",
    money: 6000,
    science: 18,
  },
  space: {
    name: "Into space",
    todo: "Get into space",
    money: 2500,
    science: 10,
  },
  back: {
    name: "Back from space in one piece",
    todo: "Get back from space in one piece",
    money: 3000,
    science: 10,
  },
  orbit: {
    name: "Into orbit",
    todo: "Get into orbit",
    money: 5000,
    science: 24,
    takes: ["kerosene"],
  },
  return: {
    name: "Home from orbit",
    todo: "Get home from orbit",
    money: 8000,
    science: 16,
    takes: ["kerosene", "heat"],
  },
  belts: {
    name: "A radiation belt measured",
    todo: "Measure a radiation belt",
    money: 6000,
    science: 16,
    takes: ["kerosene", "counter"],
  },
  person: {
    name: "Somebody in space",
    todo: "Put somebody in space",
    money: 15_000,
    science: 12,
    takes: ["capsule"],
  },
  circle: {
    name: "Somebody home from orbit",
    todo: "Bring somebody home from orbit",
    money: 30_000,
    science: 20,
    takes: ["capsule"],
  },
  selene: {
    name: "Past Selene",
    todo: "Fly past Selene",
    money: 15_000,
    science: 14,
    takes: ["w12"],
  },
  selenic: {
    name: "Into orbit round Selene",
    todo: "Get into orbit round Selene",
    money: 25_000,
    science: 20,
    takes: ["w12"],
  },
  touch: {
    name: "Down on Selene",
    todo: "Land on Selene",
    money: 25_000,
    science: 34,
    takes: ["w12"],
  },
  step: {
    name: "Somebody on Selene",
    todo: "Put somebody on Selene",
    money: 40_000,
    science: 24,
    takes: ["capsule"],
  },
  there: {
    name: "Somebody home from Selene",
    todo: "Bring somebody home from Selene",
    money: 50_000,
    science: 24,
    takes: ["capsule"],
  },
  dock: {
    name: "Two ships docked",
    todo: "Dock two ships",
    money: 15_000,
    science: 24,
    takes: ["docking"],
  },
  drive: {
    name: "A drive of 1 km on Selene",
    todo: "Drive 1 km on Selene",
    money: 15_000,
    science: 14,
    takes: ["w12", "rovers"],
  },
  listen: {
    name: "Listened to the ground of another world",
    todo: "Listen to the ground of another world",
    money: 15_000,
    science: 16,
    takes: ["w12", "rovers"],
  },
  study: {
    name: "A sample from another world worked on in a lab",
    todo: "Work on a sample from another world in a lab",
    money: 25_000,
    science: 20,
    takes: ["w24", "cabins"],
  },
  climate: {
    name: "The air of another world measured",
    todo: "Measure the air of another world",
    money: 30_000,
    science: 24,
    takes: ["w24", "antenna"],
  },
  five: {
    name: "Five people in one orbit",
    todo: "Get five people into one orbit",
    money: 60_000,
    science: 30,
    takes: ["capsule", "cabins", "w24"],
  },
  ten: {
    name: "Ten people in one orbit",
    todo: "Get ten people into one orbit",
    money: 150_000,
    science: 50,
    takes: ["capsule", "cabins", "w24"],
  },
  founded: {
    name: "A base on another world",
    todo: "Found a base on another world",
    money: 40_000,
    science: 24,
    takes: ["capsule"],
  },
} satisfies Record<string, DeedIs>;
export type DeedId = keyof typeof DONE | keyof MoreDeeds;
export const FIRSTS = { ...DONE } as Partial<Record<DeedId, DeedIs>> as Record<
  DeedId,
  DeedIs
>;
/** More to learn and to do than the game has by itself. Wherever the list of deeds is read or checked, the same has to be added first. */
export function addRules(
  steps: Record<keyof MoreSteps, Step>,
  deeds: Record<keyof MoreDeeds, DeedIs>,
) {
  Object.assign(STEPS, steps);
  Object.assign(FIRSTS, deeds);
}

/**
 * The buildings of a base that are upgraded, each by itself. What a level is for the assembly building is in BASES: it says how
 * wide and heavy a ship may be, the pad grows with it, and the base has its name from it.
 */
export type Work = "assembly" | "hangar" | "garage";
export type Works = Record<Work, number>;
export const NO_WORKS: Works = { assembly: 0, hangar: 0, garage: 0 };
/** The others: from nothing, what each upgrade is and costs. */
export const SHOPS: Record<
  Exclude<Work, "assembly">,
  { name: string; money: number; gives: string }[]
> = {
  hangar: [
    {
      name: "Hangar",
      money: 15_000,
      gives: "Jets and swept wings can be learned.",
    },
  ],
  garage: [
    { name: "Lean-to garage", money: 8_000, gives: "Rovers can be learned." },
    {
      name: "Garage",
      money: 20_000,
      gives: "Mining can be learned.",
    },
  ],
};
/** What every building had at each level of a base, when a base was raised as a whole (until 2026-12-20). */
export const WHOLE: readonly Works[] = [
  NO_WORKS,
  { assembly: 1, hangar: 0, garage: 0 },
  { assembly: 2, hangar: 1, garage: 2 },
];

/** How far the assembly building goes: the widest stack and the heaviest ship it can launch. A site, on any world, begins at the first. */
export const BASES = [
  {
    id: "camp",
    name: "Camp",
    wide: 1.25,
    mass: 5_000,
    money: 0,
    gives: "Gliders, planes and small solid rockets, up and down again.",
  },
  {
    id: "field",
    name: "Field station",
    wide: 1.85,
    mass: 60_000,
    money: 12_000,
    gives:
      "Kerosene engines can be learned: into orbit, satellites first and then people.",
  },
  {
    id: "base",
    name: "Base",
    wide: 3.8,
    mass: 600_000,
    money: 107_000,
    gives:
      "Room for the wide and heavy ships that go beyond: landers, cargo, stations.",
  },
  {
    id: "port",
    name: "Spaceport",
    wide: Infinity,
    mass: Infinity,
    money: 1_200_000,
    later: true,
    gives: "Anything.",
  },
] as const;
/** What there is to begin with, and how dear a ship a sponsor pays for when there isn't enough: by the level of the assembly building. */
export const START = { money: 5000, science: 0 };
/** Credits an agency may pay to others, and get from them, and how many times each, in a day by the server's clock: the server can't tell whether what is handed on was flown for. */
export const TRADE = { most: 50_000, times: 20 };
export const SPONSOR = [2500, 16_000, 16_000, 16_000];
