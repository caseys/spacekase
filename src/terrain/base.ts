import { discRects, hillRects } from "./hill";
import { RING, ringRects } from "./ring";
import {
  BERTHS,
  CELL,
  LANE,
  LEVEL,
  OUT,
  RUNWAYS,
  addRunway,
  TAXI,
  berthAt,
  berthOf,
  byRunway,
  fromRunway,
  keepClear,
  besidePad,
  inMiddle,
  isPad,
  padFor,
  runwayOf,
  taxiRoom,
  type PadKind,
  type RunwayKind,
  type Strip,
} from "./ground";

/**
 * What stands round a launch pad: buildings, and the roads that join them to the foot of one of the pad's ramps.
 * Places are metres north and east of the pad's middle, on a grid of CELL; a building turns in quarter turns,
 * so everything lies along the pad. The roads aren't kept: they follow from the buildings, in order.
 * Pure: the tile builders (no plants under a road) and the sim (walls) work from it too.
 */
export interface Built {
  id: string;
  kind: BuildingKind;
  n: number;
  e: number;
  /** Quarter turns: its front faces east, north, west, south. */ turn: number;
  /** Its doors stand open (absent: shut). */ open?: true;
  /** Half its plot, of a mod's: so its place is kept while the mod is off. */ room?: [
    number,
    number,
  ];
}
/** A box in a building's own axes: x to its left, z to its front, from the ground up to y. */
export type Solid = [
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
];
interface Building {
  name: string;
  about: string;
  /** How far what it goes by has to be upgraded (progress/steps.ts) where bases are earned. */ level: number;
  /** It takes the place of the pad, at the middle, and what stands in its way moves over. */ pad?: true;
  /** Of which upgrades it is one size (absent: it goes by the assembly building's, but isn't one). */ work?:
    "assembly" | "hangar" | "garage";
  /** What a base of that level is made round: it comes and goes with the level, and can only be moved. */ core?: true;
  /** Half its plot, across and front to back (in whole CELLs: the road starts at its front edge). */ half: [
    number,
    number,
  ];
  solids: Solid[];
  /** What its doors block, shut and open (absent: it has none that move). */ doors?: {
    shut: Solid[];
    open: Solid[];
  };
  /** What can be stood on, at its top: one box for each height. */ roofs: Solid[];
  /** The mod it is from, its model there, and where that stands on the plot. */ mod?: string;
  model?: string;
  at?: [number, number, number];
  /** Power for all that shares the base's (world/grid.ts): W from cells that look straight up, with the sun overhead, W it makes day and night, and Wh its batteries hold. */ power?: {
    sun: number;
    steady: number;
    store: number;
  };
  /** What it makes while it stands (world/colony.ts): kg an hour on rich ground, with power and hands enough. */ works?: {
    makes: "material" | "propellant";
    rate: number;
  };
  /** W it takes of the base's power, before ships share the rest. */ use?: number;
  /** People who can live in it. */ homes?: number;
  /** kg of propellant it keeps for the base, away from home. */ tank?: number;
  /** kg more of material the base can hold with it (world/colony.ts). */ store?: number;
  /** t of material it takes, for a mod's that doesn't go by its plot (world/stock.ts). */ weighs?: number;
  /** A pad, to start from: where on it, and how high that is. */ launch?: Launch;
  /** A runway: its paved surface, along x or z. */ runway?: Paved;
  /** Where it has lamps, lit at night. */ lamps?: Point[];
}
type Point = [x: number, y: number, z: number];
export interface Launch {
  at: Point;
}
export interface Paved {
  long: number;
  wide: number;
  thick: number;
  /** Its model lies along z, and is turned to lie along x. */ across?: true;
}
/** A building as a mod has it in a file. */
export type ModBuilding = Required<
  Pick<
    Building,
    "name" | "about" | "half" | "solids" | "roofs" | "model" | "at"
  >
> &
  Pick<
    Building,
    | "launch"
    | "runway"
    | "lamps"
    | "power"
    | "weighs"
    | "works"
    | "use"
    | "homes"
    | "tank"
    | "store"
  > & {
    sources?: string[];
  };
/** Boxes that step down on both sides of an arch across x, each as high as the arch at its middle. */
const arched = (
  half: number,
  step: number,
  z0: number,
  z1: number,
  y: (x: number) => number,
): Solid[] =>
  Array.from({ length: Math.round((2 * half) / step) }, (_, i) => {
    const x = -half + i * step;
    const top = y(x + step / 2);
    return [x, x + step, top - 0.5, top, z0, z1];
  });
export { CELL };
/** The rows of a solar field, by the middle of each (z). */
export const SOLAR_ROWS = [-12, -7.2, -2.4, 2.4, 7.2];
/** The radiators of a reactor, by the middle of each (x). */
export const REACTOR_FINS = [-13.4, -11, -8.6, 8.6, 11, 13.4];
export const BUILDINGS = {
  camp: {
    name: "Camp",
    level: 0,
    core: true,
    about:
      "A tent, a van with a whip antenna, and big plans. Splashdowns are rehearsed in the pool.",
    half: [16, 12],
    solids: [
      [-11, -10.8, 0, 2.2, -8, -2.6],
      [-3.2, -3, 0, 2.2, -8, -2.6],
      [-11, -3, 0, 2.2, -8.1, -7.9],
      [3, 8, 0, 2.1, -7.1, -4.9],
      [12.7, 14.3, 0, 2.5, -9.8, -8.2],
      [-9.2, -6.8, 0, 0.8, 0.1, 0.9],
      [-5.6, -2.4, 0, 2.5, 10.2, 10.5],
    ],
    roofs: [[3.1, 7.9, 1.9, 2.14, -7, -5]],
  },
  field: {
    name: "Field station",
    level: 1,
    core: true,
    about:
      "A shed with a desk in it, a radio mast, fuel in a proper tank. The van has stopped running and stays.",
    half: [20, 16],
    solids: [
      [-13, -12.8, 0, 3.4, -11, -3],
      [-1.2, -1, 0, 3.4, -11, -3],
      [-13, -1, 0, 3.4, -11.1, -10.9],
      [-13, -9.5, 0, 3.4, -3.1, -2.9],
      [-4.5, -1, 0, 3.4, -3.1, -2.9],
      [13.4, 14.6, 0, 21, -10.6, -9.4],
      [3.2, 8.8, 0, 2.6, -13.1, -10.9],
      [4, 9, 0, 2.1, -1.1, 1.1],
      [17.2, 18.8, 0, 2.5, -2.8, -1.2],
      [10.6, 15.4, 0, 1.4, 6.2, 7.8],
      [-17.5, -11.5, 0, 2, 4, 8],
      [-6.1, -2.9, 0, 2.7, 14.2, 14.5],
    ],
    roofs: [
      [-13.4, -10.2, 3.5, 4, -11.4, -2.4],
      [-10.2, -3.8, 4.3, 5, -11.4, -2.4],
      [-3.8, -0.6, 3.5, 4, -11.4, -2.4],
      [4.1, 8.9, 1.9, 2.14, -1, 1],
    ],
  },
  grass: {
    name: "Grass strip",
    level: 0,
    about:
      "400 m, mown on Sundays. For gliders and light planes. It levels the ground for itself.",
    half: RUNWAYS.grass.plot,
    solids: [],
    roofs: [],
  },
  gravel: {
    name: "Gravel strip",
    level: 1,
    about:
      "600 m of rolled gravel, with lamps along it. For light planes. It levels the ground for itself.",
    half: RUNWAYS.gravel.plot,
    solids: [],
    roofs: [],
  },
  comms: {
    name: "Communications center",
    level: 2,
    about: "Dishes, a radio mast and the people who listen. Lit at night.",
    half: [20, 16],
    solids: [
      [-6, 12, 0, 8, -9, 3],
      [-0.2, 6.2, 0, 3.6, 3, 4.7],
      [9.2, 15.8, 0, 10.5, -2.3, 4.3],
      [-14.6, -11.4, 0, 8, -6.6, -3.4],
      [-14.8, -13.2, 0, 4, 8.2, 9.8],
      [15.4, 17.6, 0, 30, -13.1, -10.9],
    ],
    roofs: [
      [-6.2, 12.2, 7.5, 8.1, -9.2, 3.2],
      [-0.2, 6.2, 3.2, 3.7, 3, 6.6],
      [9, 16, 10.2, 10.7, -2.5, 4.5],
    ],
  },
  rigtent: {
    name: "Assembly tent",
    level: 0,
    work: "assembly",
    about:
      "A big top with no sides. One small rocket fits on the trestles, nearly.",
    half: [12, 12],
    solids: [
      [-0.8, 0.8, 0, 2.4, -5, 8],
      [-4.9, -3.9, 0, 1, -4.5, 3.5],
      [3.4, 5, 0, 1.9, -5.7, -2.3],
    ],
    roofs: [],
  },
  shed: {
    name: "Assembly shed",
    level: 1,
    work: "assembly",
    about:
      "Sheet iron round one upright rocket, with two floors to work from and an office with a stove. Its doors slide open. Nothing needs it, and at home it is free.",
    half: [14, 12],
    solids: [
      [-9.2, -8.9, 0, 15.5, -9, 3],
      [3.9, 4.2, 0, 15.5, -9, 3],
      [-9, 4, 0, 15.5, -9.2, -8.9],
      [-9, -5.6, 0, 15.5, 2.9, 3.2],
      [0.6, 4, 0, 15.5, 2.9, 3.2],
      [-5.6, 0.6, 13, 15.5, 2.9, 3.2],
      [-4, -1, 0, 12, -4.9, -1.9],
      [4, 11, 0, 4.2, -8.5, -1],
      [9, 11, 0, 1.8, 5, 9],
    ],
    roofs: [
      [-9.5, -5.8, 15.5, 16.4, -9.6, 3.6],
      [-5.8, 0.8, 15.5, 18, -9.6, 3.6],
      [0.8, 4.5, 15.5, 16.4, -9.6, 3.6],
      [4, 11.2, 3.2, 4.2, -8.9, -0.6],
    ],
    doors: {
      shut: [[-5.6, 0.6, 0, 13, 3.2, 3.5]],
      open: [
        [-8.7, -5.6, 0, 13, 3.2, 3.5],
        [0.6, 3.7, 0, 13, 3.2, 3.5],
      ],
    },
  },
  hall: {
    name: "Assembly hall",
    level: 2,
    work: "assembly",
    about:
      "Thirty metres under a round roof, with one tall door and workshops along its side.",
    half: [20, 20],
    solids: [
      [-15.3, 7.3, 0, 30, -16.2, 7.6],
      [7, 18.2, 0, 8.2, -15, 3.1],
      [4.3, 6.5, 0, 3, 10, 20],
    ],
    roofs: [
      [-15.3, -11, 30, 32.5, -16.4, 7.5],
      [-11, 3, 30, 34.6, -16.4, 7.5],
      [3, 7.3, 30, 32.5, -16.4, 7.5],
      [7.1, 18.1, 8, 9.4, -15, 3],
    ],
  },
  assembly: {
    name: "Vehicle assembly building",
    level: 3,
    work: "assembly",
    about:
      "Fifty metres tall, with two doors a rocket can stand in and workshops at its side.",
    half: [28, 28],
    solids: [
      [-24.2, 10.2, 0, 50, -22.3, 12.8],
      [10, 24.1, 0, 19, -20, 8.1],
      [12, 16, 0, 3, 8, 9.3],
      [0.2, 2.8, 0, 3.8, 15.2, 26.7],
      [20.6, 25.5, 0, 1.8, 12, 16],
    ],
    roofs: [
      [-24.4, 10.4, 50, 51.2, -22.5, 13],
      [10.4, 24.3, 19, 19.7, -20.2, 8.3],
    ],
  },
  canvas: {
    name: "Canvas hangar",
    level: 0,
    work: "hangar",
    about:
      "Canvas over hoops, held down with sandbags. The glider in it fits with a hand's breadth to spare.",
    half: BERTHS.canvas!,
    solids: [
      [-8.8, -8.2, 0, 2.6, -10, 6],
      [8.2, 8.8, 0, 2.6, -10, 6],
      [-8.6, 8.6, 0, 5, -10.2, -9.9],
      [-0.4, 0.4, 0, 1.7, -5.5, 3.2],
      [5.4, 7, 0, 1.2, -8.8, -7.2],
    ],
    roofs: arched(8, 2, -10, 6, (x) => 6 * (1 - (x / 8.6) ** 2) ** 0.4),
  },
  hangar: {
    name: "Hangar",
    level: 1,
    work: "hangar",
    about:
      "A big arched shed with a trainer jet in it. Its doors slide open. Put it beside a runway and it gets a taxiway.",
    half: BERTHS.hangar!,
    solids: [
      [-18.8, -17.9, 0, 12, -18, 12],
      [17.9, 18.8, 0, 12, -18, 12],
      [-18, 18, 0, 15, -18.2, -17.6],
      [-18, -15, 0, 10, 11.6, 12.1],
      [15, 18, 0, 10, 11.6, 12.1],
      [-20.5, -20.1, 0, 9, 13.1, 13.5],
      [20.1, 20.5, 0, 9, 13.1, 13.5],
      [14.9, 16.4, 0, 1.4, -15.7, -4.3],
      [-16, -14, 0, 2.4, -15, -7.6],
      [-0.9, 0.9, 0, 4, -10, 4],
    ],
    roofs: arched(
      18,
      1,
      -18,
      12,
      (x) => 4 + 11.45 * Math.sqrt(1 - (x / 18.45) ** 2),
    ),
    doors: {
      shut: [[-15, 15, 0, 9.2, 12.1, 13.3]],
      open: [
        [-20, -15, 0, 9.2, 12.1, 13.3],
        [15, 20, 0, 9.2, 12.1, 13.3],
      ],
    },
  },
  longhangar: {
    name: "Large hangar",
    level: 2,
    work: "hangar",
    about:
      "Sixty metres without a pillar, for planes with rockets in them. Its doors slide open. Put it beside a runway and it gets a taxiway.",
    half: BERTHS.longhangar!,
    solids: [
      [-31, -29.7, 0, 14.5, -22, 14],
      [29.7, 31, 0, 14.5, -22, 14],
      [-30, 30, 0, 16, -22.3, -21.8],
      [-30, -21, 0, 14.5, 13.7, 14.2],
      [21, 30, 0, 14.5, 13.7, 14.2],
      [-21, 21, 12.2, 16, 13.7, 14.2],
      [-27, -3, 0, 6.6, -21.8, -17.5],
      [-1.7, 1.7, 1.2, 5, -11, 8],
      [23, 25.2, 0, 1.8, -19.6, -8.4],
      [24.4, 26.8, 0, 2.3, 19, 23],
    ],
    roofs: arched(30, 4, -22.6, 15.6, (x) => 15 + 5 * (1 - (x / 30) ** 2)),
    doors: {
      shut: [[-21, 21, 0, 12, 14.2, 15.6]],
      open: [
        [-29, -21, 0, 12, 14.2, 15.6],
        [21, 29, 0, 12, 14.2, 15.6],
      ],
    },
  },
  leanto: {
    name: "Lean-to garage",
    level: 1,
    work: "garage",
    about:
      "A tin roof against a wall of planks, with one rover and everything that is wrong with it.",
    half: BERTHS.leanto!,
    solids: [
      [-7, 7, 0, 2.9, -6.1, -5.9],
      [-7.1, -6.9, 0, 3.4, -6, -1],
      [-6.1, -1.5, 0, 1, -5.8, -4.8],
      [1.9, 4.5, 0, 1.9, -3.8, 0.6],
      [7.6, 8.8, 0, 1.9, -3.4, -1.8],
      [-2.8, -2.4, 0, 4.6, 5.8, 6.2],
      ...[-7, 0, 7].map((x): Solid => [x - 0.1, x + 0.1, 0, 4.3, 2.5, 2.7]),
    ],
    roofs: [
      [-7.3, 7.6, 2.9, 3.6, -6.4, -1.8],
      [-7.3, 7.6, 3.6, 4.5, -1.8, 3.2],
    ],
  },
  garage: {
    name: "Garage",
    level: 2,
    work: "garage",
    about:
      "Three bays for rovers, with a workshop and an office. Its doors roll up. Put it beside a runway and it gets a taxiway.",
    half: BERTHS.garage!,
    solids: [
      [-15, 15, 0, 5.6, -10, -9.6],
      [-15, -14.6, 0, 5.6, -10, 3],
      [7.8, 15, 0, 5.6, -10, 3],
      [-15, -14, 0, 5.6, 2.6, 3],
      [-8, -6.5, 0, 5.6, 2.6, 3],
      [-0.5, 1, 0, 5.6, 2.6, 3],
      [7, 8, 0, 5.6, 2.6, 3],
      [-12.8, -9.2, 0, 3, -9.7, -8.6],
      [-4.85, -2.15, 0, 2, -5.8, -1.4],
      [2.65, 5.35, 0, 2, -6.7, -2.3],
      [11.15, 13.85, 0, 2, 6.4, 10.8],
      [-14.2, -13, 0, 1.5, -6, -2.2],
    ],
    roofs: [[-15.4, 15.4, 5.6, 6.1, -10.4, 3.4]],
    doors: {
      shut: [
        [-14, -8, 0, 4.5, 2.5, 2.7],
        [-6.5, -0.5, 0, 4.5, 2.5, 2.7],
        [1, 7, 0, 4.5, 2.5, 2.7],
      ],
      open: [],
    },
  },
  lab: {
    name: "Garage and lab",
    level: 3,
    work: "garage",
    about:
      "Two bays, and beside them a round clean room for samples and instruments. Its doors roll up.",
    half: BERTHS.lab!,
    solids: [
      [-19.5, -4.5, 0, 6, -13, -12.6],
      [-19.5, -19.1, 0, 6, -13, 3],
      [-4.9, -4.5, 0, 6, -13, 3],
      [-19.5, -18.5, 0, 6, 2.6, 3],
      [-12.5, -11.5, 0, 6, 2.6, 3],
      [-5.5, -4.5, 0, 6, 2.6, 3],
      [-16.8, -14.2, 0, 2, -6.2, -1.8],
      [-9.7, -7.3, 0, 2.6, -7, -3],
      [-4.6, 1.4, 0, 3.6, -6.9, -3.1],
      [1, 19, 0, 6.2, -8.7, -1.3],
      [3.6, 16.4, 0, 6.2, -11.4, 1.4],
      [6.3, 13.7, 0, 6.2, -14, 4],
      [7.2, 10.8, 0, 3.2, 7.8, 15],
    ],
    roofs: [
      [-20.2, -4, 6, 6.6, -13.4, 3.6],
      [3.6, 16.4, 6.2, 8.4, -11.4, 1.4],
      [6, 14, 6.2, 9.7, -9, -1],
    ],
    doors: {
      shut: [
        [-18.5, -12.5, 0, 4.9, 2.5, 2.7],
        [-11.5, -5.5, 0, 4.9, 2.5, 2.7],
      ],
      open: [],
    },
  },
  mission: {
    name: "Mission control",
    level: 2,
    about:
      "The room where flights are run, on top of its offices, and a countdown clock on the lawn.",
    half: [22, 20],
    solids: [
      [-15, 15, 0, 4.3, -13.5, 3.8],
      [8.5, 17.5, 0, 3.9, 14.8, 16],
    ],
    roofs: [
      [-18.6, 18.6, 4.35, 8.95, -16.1, 7.1],
      [-9.2, 9.2, 8.9, 13.4, -8.8, -1.2],
      [-3.8, 3.8, 8.9, 13.4, -14.2, 4.2],
      [-7, 7, 8.9, 13.8, -12, 2],
      [-5.5, 5.5, 13.4, 14.1, -8.5, -1.5],
    ],
  },
  lounge: {
    name: "Tranquility Lounge",
    level: 3,
    about:
      "Where the crew hangs out: a saucer-roofed bar, a fire pit, and a pool shaped like a lunar sea.",
    half: [18, 20],
    solids: [
      [-1, 9, 0, 3.8, -11.9, 1.9],
      [-3, 11, 0, 3.8, -10, 0],
      [-13.9, -8.9, 0, 1.5, -14.2, -13],
      [10.6, 12.6, 0, 1.2, 9, 11],
    ],
    roofs: [
      [-4.6, 12.6, 4.6, 5.4, -8.5, -1.5],
      [0.5, 7.5, 4.6, 5.6, -13.6, 3.6],
      [-2.4, 10.4, 5, 6.2, -9, -1],
      [0, 8, 5, 6.2, -11.4, 1.4],
      [-0.4, 8.4, 6, 6.95, -8.4, -1.6],
      [2, 6, 6.9, 8.9, -7, -3],
    ],
  },
  depot: {
    name: "Fuel depot",
    level: 2,
    about:
      "Tanks, a pump and a place to park in front. It fills and charges whatever stands still beside it: use the menu of any of its parts. It holds 40 t of material for the base too.",
    tank: 40_000,
    store: 40_000,
    half: [18, 20],
    solids: [
      [-14.8, -7.2, 0, 10, -14.4, -9.6],
      [-13.4, -8.6, 0, 10, -15.8, -8.2],
      [-4.8, 2.8, 0, 10, -14.4, -9.6],
      [-3.4, 1.4, 0, 10, -15.8, -8.2],
      [7, 15, 0, 10.6, -14.4, -9.6],
      [8.6, 13.4, 0, 10.6, -16, -8],
      [-17.2, 17.2, 0, 0.9, -19.2, -18.8],
      [-17.2, 17.2, 0, 0.9, -5.2, -4.8],
      [-17.2, -16.8, 0, 0.9, -19.2, -4.8],
      [16.8, 17.2, 0, 0.9, -19.2, -4.8],
      [-4.2, 4.2, 0, 2.4, -3.6, -2],
    ],
    roofs: [],
  },
  solar: {
    name: "Solar field",
    level: 1,
    about:
      "50 kW with the sun overhead, and batteries of 200 kWh for the night. It shares its power with every ship that stands within 3 km of the pad.",
    half: [20, 16],
    power: { sun: 50_000, steady: 0, store: 200_000 },
    solids: [
      ...SOLAR_ROWS.map((z): Solid => [-18, 10, 0, 1.8, z - 1.5, z + 1.5]),
      [12.4, 17.6, 0, 2.85, -8, 4],
    ],
    roofs: [[12.5, 17.5, 2.6, 2.85, -7.9, 3.9]],
  },
  reactor: {
    name: "Reactor",
    level: 3,
    about:
      "150 kW day and night, however far the sun is. It shares its power with every ship that stands within 3 km of the pad.",
    half: [16, 16],
    power: { sun: 0, steady: 150_000, store: 50_000 },
    solids: [
      [-5.4, 5.4, 0, 2.4, -10.4, 0.4],
      [-3.8, 3.8, 0, 5, -8.8, -1.2],
      ...REACTOR_FINS.map((x): Solid => [x - 0.2, x + 0.2, 0, 6, -12, 2]),
      [-4.5, 4.5, 0, 3.4, 5, 9.6],
    ],
    roofs: [[-4.5, 4.5, 3.1, 3.4, 5, 9.6]],
  },
  mine: {
    name: "Mine",
    level: 1,
    about:
      "Digs ore and melts it into building material: 100 kg an hour on rich ground, less on poor. It takes 30 kW of the base's power, and works best with two people living there. A base holds 20 t before it stops digging, and a fuel depot 40 t more.",
    half: [16, 16],
    works: { makes: "material", rate: 100 },
    use: 30_000,
    solids: [[-8, 8, 0, 6, -10, 4]],
    roofs: [],
  },
  plant: {
    name: "Fuel plant",
    level: 2,
    about:
      "Makes propellant of ore for the base's fuel depot: 200 kg an hour on rich ground. It takes 40 kW of the base's power, and needs a depot to fill.",
    half: [16, 16],
    works: { makes: "propellant", rate: 200 },
    use: 40_000,
    solids: [[-9, 9, 0, 8, -10, 4]],
    roofs: [],
  },
  habitat: {
    name: "Habitat",
    level: 1,
    about:
      "Homes for six. People who live at a base keep its buildings working, and build there without an engineer flown in. It takes 5 kW.",
    half: [12, 12],
    homes: 6,
    use: 5_000,
    solids: [[-7, 7, 0, 3.4, -7, 5]],
    roofs: [],
  },
  tower: {
    name: "Water tower",
    level: 1,
    about:
      "Floods the flame trench at launch, and fills again. Drills, fuel makers and generators parked within 60 m run 50% faster on its cooling, and need no radiators.",
    half: [10, 12],
    solids: [
      [-1.1, 1.1, 0, 18, -4.1, -1.9],
      ...[0, 1, 2, 3, 4, 5].map((i): Solid => {
        const a = ((i + 0.5) * Math.PI) / 3;
        const x = Math.cos(a) * 5.4;
        const z = -3 + Math.sin(a) * 5.4;
        return [x - 0.4, x + 0.4, 0, 18, z - 0.4, z + 0.4];
      }),
      [-7.6, -3.4, 0, 2.7, 5.2, 8.2],
      [4, 7.4, 0, 2.6, 5.4, 8],
    ],
    roofs: [
      [-6.4, 6.4, 17, 27.5, -5.8, -0.2],
      [-2.8, 2.8, 17, 27.5, -9.4, 3.4],
      [-4.9, 4.9, 17, 27.5, -7.9, 1.9],
    ],
  },
  airstrip: {
    name: "Short runway",
    level: 2,
    about:
      "1.2 km of tarmac for lighter planes, marked and lit. It levels the ground for itself. Its road starts halfway along.",
    half: RUNWAYS.airstrip.plot,
    solids: [],
    roofs: [],
  },
  ringpad: {
    name: "Ring pad",
    level: 3,
    pad: true,
    half: [60, 60],
    about:
      "The ship stands on a ring on six legs, and the fire goes out under it to all sides. A tower with a crane, stairs, and a ramp to drive up.",
    solids: [],
    roofs: [],
  },
  heavypad: {
    name: "Terrace pad",
    level: 3,
    pad: true,
    half: [60, 60],
    about:
      "A hill of concrete with stairs, a ramp to drive up, one great chute for the fire, a bay for a transport, and a tower with a crane.",
    solids: [],
    roofs: [],
  },
  runway: {
    name: "Long runway",
    level: 3,
    about:
      "2 km of tarmac for any plane, marked and lit. It levels the ground for itself. Its road starts halfway along.",
    half: RUNWAYS.runway.plot,
    solids: [],
    roofs: [],
  },
} satisfies Record<string, Building>;
export type OwnKind = keyof typeof BUILDINGS;
/** <mod>.<name> */
export type ModKind = `${string}.${string}`;
export type BuildingKind = OwnKind | ModKind;
export const isMod = (k: string): k is ModKind => k.includes(".");
/** Is it one of ours, with its lights, signs and radio shack? */
export const isRunway = (b: { kind: string }): b is { kind: RunwayKind } =>
  Object.hasOwn(RUNWAYS, b.kind);
/** Is it a runway, ours or a mod's? */
export const isStrip = (b: { kind: string }) => !!runwayOf(b.kind);
const added = new Map<string, Building>();
/** Stands for one whose mod is off or gone: it keeps its place. */
const AWAY: Building = {
  name: "Building from a mod",
  about: "Its mod is off or gone. The building comes back with it.",
  level: 0,
  half: [CELL, CELL],
  solids: [],
  roofs: [],
};
export const isKind = (k: string): k is BuildingKind =>
  Object.hasOwn(BUILDINGS, k) || added.has(k);
export const buildingOf = (k: BuildingKind): Building =>
  isMod(k) ? (added.get(k) ?? AWAY) : BUILDINGS[k];

/** W and Wh that what is built at a base adds to its power. */
export const powerOfBase = (built: readonly Built[] | undefined) =>
  (built ?? []).reduce(
    (m, b) => {
      const p = buildingOf(b.kind).power;
      return p
        ? {
            sun: m.sun + p.sun,
            steady: m.steady + p.steady,
            store: m.store + p.store,
          }
        : m;
    },
    { sun: 0, steady: 0, store: 0 },
  );

export const KINDS = Object.keys(BUILDINGS) as BuildingKind[];
/** The sizes of what is upgraded, smallest first: each is its level in that list. */
export const sizesOf = (k: BuildingKind): BuildingKind[] => {
  const { work } = buildingOf(k);
  return work
    ? KINDS.filter((o) => buildingOf(o).work === work).sort(
        (a, b) => buildingOf(a).level - buildingOf(b).level,
      )
    : [k];
};
/** What can be put up at will where everything is free. */
export const FREE = KINDS.filter((k) => !buildingOf(k).core);
export function addBuilding(k: ModKind, b: ModBuilding & { mod: string }) {
  if (!added.has(k)) {
    KINDS.push(k);
    FREE.push(k);
  }
  if (b.runway) addRunway(k, b.runway.long, b.runway.wide, b.runway.thick);
  added.set(k, { ...b, level: 0 });
}
/** The longest runway of a mod's: as long as our own, m. */
export const LONGEST = 2 * RUNWAYS.runway.half;
const isRoom = (x: unknown): x is [number, number] =>
  Array.isArray(x) &&
  x.length === 2 &&
  x.every((m) => Number.isInteger(m / CELL) && m > 0 && m <= LONGEST / 2 + 40);
/** A mod's file; throws what is wrong with it. */
export function readBuilding(x: unknown): ModBuilding {
  const b = x as ModBuilding;
  const numbers = (l: unknown, n: number) =>
    Array.isArray(l) && l.length === n && l.every(Number.isFinite);
  const boxes = (l: unknown) =>
    Array.isArray(l) && l.length <= 100 && l.every((s) => numbers(s, 6));
  if (typeof b?.name !== "string" || typeof b.about !== "string")
    throw new Error("it has no name or no about");
  if (!isRoom(b.half)) throw new Error("half isn't half a plot");
  if (!boxes(b.solids) || !boxes(b.roofs))
    throw new Error("solids and roofs aren't lists of boxes");
  if (typeof b.model !== "string" || !numbers(b.at, 3))
    throw new Error("it has no model, or no place for it");
  if (b.launch && !numbers(b.launch.at, 3))
    throw new Error("launch has no place");
  if (
    b.runway &&
    !(
      numbers([b.runway.long, b.runway.wide, b.runway.thick], 3) &&
      b.runway.long <= LONGEST &&
      b.runway.wide > 0
    )
  )
    throw new Error("its runway is too long, or has no size");
  if (b.lamps && !b.lamps.every((l) => numbers(l, 3)))
    throw new Error("lamps aren't places");
  if (
    b.power &&
    !(
      numbers([b.power.sun, b.power.steady, b.power.store], 3) &&
      [b.power.sun, b.power.steady, b.power.store].every(
        (x) => x >= 0 && x <= 1e9,
      )
    )
  )
    throw new Error("power must be sun, steady and store, none below 0");
  if (b.weighs !== undefined && !(b.weighs > 0 && b.weighs <= 1e5))
    throw new Error("weighs must be tonnes, more than 0");
  if (
    b.works &&
    !(
      ["material", "propellant"].includes(b.works.makes) &&
      b.works.rate > 0 &&
      b.works.rate <= 1e5
    )
  )
    throw new Error("works must make material or propellant, at a rate");
  for (const k of ["use", "homes", "tank", "store"] as const)
    if (b[k] !== undefined && !(b[k] >= 0 && b[k] <= 1e9))
      throw new Error(`${k} must be a number, not below 0`);
  return b;
}
/** The deck of a pad from a mod: the boxes a ship on it stands on. What towers over it isn't deck. */
export function deckOf(kind: BuildingKind): Solid[] {
  const { launch, solids } = buildingOf(kind);
  return launch
    ? solids.filter((s) => s[3] <= launch.at[1] + 0.3 && s[2] < 1)
    : [];
}
/** What nobody can walk through, with its doors as they are. */
export const wallsOf = (b: Pick<Built, "kind" | "open">): Solid[] => {
  const { solids, doors } = buildingOf(b.kind);
  return doors ? [...solids, ...(b.open ? doors.open : doors.shut)] : solids;
};

export const roofsOf = (b: Pick<Built, "kind">): Solid[] =>
  buildingOf(b.kind).roofs;

export const ROAD = 7;
/** The most buildings at one site. */
export const MOST = 16;
/** Where the roads end, whichever is nearer: the foot of a ramp, or the edge of a camp's slab. */
export const feetOf = ({ foot: [n, e], feet }: PadKind) =>
  (feet ?? [[-n, e] as const, [n, e] as const]).map(([n, e]) => ({ n, e }));
/** Where the road of a building starts, and the way it goes off from there. back: how far behind that its gate is. */
export function gateOf(b: Built): {
  at: Spot;
  out: Spot;
  back: number;
} {
  if (!isPad(b)) {
    const out = front(b.turn);
    const m = halfOf(b)[1] + CELL;
    return { at: [b.n + out[0] * m, b.e + out[1] * m], out, back: CELL };
  }
  // A heavy pad's: from the foot of its ramp, straight out to its edge.
  const foot = feetOf(padFor([{ kind: b.kind }])).pop()!;
  const [c, s] = front(b.turn).reverse();
  const x = Math.sign(foot.n) * (halfOf(b)[0] + CELL);
  return {
    at: [b.n + x * c + foot.e * s, b.e - x * s + foot.e * c],
    out: [Math.sign(x) * c, -Math.sign(x) * s],
    back: Math.abs(x) - Math.abs(foot.n) + CELL,
  };
}
/** The pad's own level ground goes this far; what stands further out has some made for it. */
const REACH = LEVEL - 6;
const N = Math.floor(OUT / CELL);
const W = 2 * N + 1;

/** Half its plot, across and front to back. */
export const halfOf = (b: Pick<Built, "kind" | "room">) =>
  b.room ?? buildingOf(b.kind).half;
/** Half its plot, north-south and east-west, as it is turned. */
export const plot = (
  b: Pick<Built, "kind" | "turn" | "room">,
): [number, number] => {
  const [x, z] = halfOf(b);
  return b.turn % 2 ? [z, x] : [x, z];
};
/** Which way its front faces: north, east. */
export const front = (turn: number): [number, number] =>
  (
    [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ] as [number, number][]
  )[turn % 4];

type Rect = [n0: number, n1: number, e0: number, e1: number];
const rect = (b: Built, more = 0): Rect => {
  const [n, e] = plot(b);
  return [b.n - n - more, b.n + n + more, b.e - e - more, b.e + e + more];
};
/** How far from the pad it reaches, m: a runway, which brings its own ground, only to where its road starts. So too one whose mod is off, which may be a runway. */
function reach(b: Built) {
  if (isStrip(b) || !isKind(b.kind)) {
    const [dn, de] = front(b.turn);
    const m = halfOf(b)[1] + CELL;
    return Math.hypot(b.n + dn * m, b.e + de * m);
  }
  const r = rect(b);
  return Math.hypot(Math.max(-r[0], r[1]), Math.max(-r[2], r[3]));
}
/** Is it past where anything can stand? What is beside a runway stands on the runway's ground. */
const tooFar = (b: Built, list: Built[] = []) =>
  reach(b) > OUT && !berthOf(list, b);
/** What a runway keeps clear round it. */
function clearOf(b: Built): Rect[] {
  const r = runwayOf(b.kind);
  return r
    ? keepClear(r).map(([x0, x1, z0, z1]) => {
        const p = byRunway(b, x0, z0);
        const q = byRunway(b, x1, z1);
        return [
          Math.min(p[0], q[0]),
          Math.max(p[0], q[0]),
          Math.min(p[1], q[1]),
          Math.max(p[1], q[1]),
        ];
      })
    : [];
}
const meet = (a: Rect, b: Rect) =>
  a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3];
/** What the pad takes: its deck and a little more, where its trench blows out, the ramps, the stairs. */
function padRects({ half, trench, ramp, stairs, heavy }: PadKind): {
  deck: Rect[];
  blast: Rect[];
  ramps: Rect[];
  steps: Rect[];
} {
  if (heavy)
    return heavy === "hill"
      ? hillRects()
      : ringRects(discRects(RING.apron.r, RING.apron.z));
  return {
    deck: [[-half - 4, half + 4, -half - 4, half + 4]],
    blast: trench ? [[-half - 30, half + 30, -trench, trench]] : [],
    ramps: ramp
      ? [
          [-half - ramp.L, -half, -ramp.z1 - 1, 1 - ramp.z0],
          [half, half + ramp.L, -ramp.z1 - 1, 1 - ramp.z0],
        ]
      : [],
    steps: stairs
      ? [-1, 1].map((s): Rect => {
          const n = stairs.half + 2.8;
          const out = half + 2 * stairs.run + stairs.rest + 5;
          return s < 0 ? [-n, n, -out, -half] : [-n, n, half, out];
        })
      : [],
  };
}
/** Where what can only drive starts (BESIDE in sim/flight.ts), with room to turn. */
const rovers = (pad: PadKind): Rect => [
  -5,
  5,
  -besidePad(pad) - 6,
  6 - besidePad(pad),
];
const grown = (r: Rect, m: number): Rect => [
  r[0] - m,
  r[1] + m,
  r[2] - m,
  r[3] + m,
];

export type Spot = [n: number, e: number];
/** The ground a taxiway takes. */
export function taxiRect(at: { runway: Built; x: number; side: number }): Rect {
  const [a, b] = [
    byRunway(at.runway, at.x - TAXI.half, at.side * LANE.tar),
    byRunway(at.runway, at.x + TAXI.half, at.side * (LANE.plot + TAXI.gap)),
  ];
  return [
    Math.min(a[0], b[0]),
    Math.max(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[1], b[1]),
  ];
}
export interface Layout {
  /** Each building's way to the ramp, corner by corner of the grid (empty: it has a runway instead; null: there is none). */ roads: (
    Spot[] | null
  )[];
  /** Is there a building or a road on this spot of the grid? firm: not counting the plots of runways, which are grass round the strip. */ covers(
    i: number,
    j: number,
    firm?: boolean,
  ): boolean;
}
const at = (i: number, j: number) => (i + N) * W + j + N;

const laid = new Map<string, Layout>();
/** The roads of a site, each joining the ones before it where it can. (Kept: every tile that is made asks again.) */
export function layOut(list: Built[], pad = padFor(list)): Layout {
  const key =
    `${pad.level} ` +
    list
      .map((b) => `${b.kind} ${b.n} ${b.e} ${b.turn} ${b.room?.join("x")}`)
      .join();
  let l = laid.get(key);
  if (!l) {
    if (laid.size > 40) laid.clear();
    laid.set(key, (l = lay(list, pad)));
  }
  return l;
}
function lay(list: Built[], pad: PadKind): Layout {
  const shut = new Uint8Array(W * W);
  const road = new Uint8Array(W * W);
  const covered = new Set<number>();
  const firm = new Set<number>(); // (of those: what is no runway's plot)
  const fill = (r: Rect, f: (k: number) => void) => {
    for (
      let i = Math.max(-N, Math.ceil(r[0] / CELL));
      i <= Math.min(N, Math.floor(r[1] / CELL));
      i++
    ) {
      for (
        let j = Math.max(-N, Math.ceil(r[2] / CELL));
        j <= Math.min(N, Math.floor(r[3] / CELL));
        j++
      )
        f(at(i, j));
    }
  };
  const clear = ROAD / 2 - 0.4;
  const { deck, blast, ramps, steps } = padRects(pad);
  const feet = feetOf(pad);
  for (const r of [
    ...(pad.slab ? deck.map((r) => grown(r, -clear - 5)) : deck),
    ...blast,
    ...ramps,
    ...steps,
  ]) {
    fill(grown(r, clear), (k) => {
      shut[k] = 1;
    });
  }
  for (const b of list) {
    if (inMiddle(b)) continue;
    fill(rect(b, clear), (k) => {
      shut[k] = 1;
    });
    fill(rect(b, CELL), (k) => {
      covered.add(k);
      if (!isStrip(b)) firm.add(k);
    });
    for (const r of clearOf(b)) {
      fill(grown(r, clear), (k) => {
        shut[k] = 1;
      });
    }
  }
  const berths = list.map((b) => berthOf(list, b));
  for (const at of berths) {
    if (at) {
      fill(grown(taxiRect(at), clear), (k) => {
        shut[k] = 1;
        covered.add(k);
        firm.add(k);
      });
    }
  }
  for (let i = -N; i <= N; i++)
    for (let j = -N; j <= N; j++)
      if (Math.hypot(i, j) * CELL > OUT) shut[at(i, j)] = 1;
  const roads = list.map((b, i) => {
    if (berths[i] || inMiddle(b)) return [];
    const [n, e] = gateOf(b).at;
    const way = shortest(
      Math.round(n / CELL),
      Math.round(e / CELL),
      shut,
      road,
      reach(b) > REACH,
      feet,
    );
    if (!way) return null;
    for (const [n, e] of way) {
      road[at(n / CELL, e / CELL)] = 1;
      fill([n - CELL, n + CELL, e - CELL, e + CELL], (k) => {
        covered.add(k);
        firm.add(k);
      });
    }
    return way;
  });
  return {
    roads,
    covers: (i, j, only) =>
      Math.abs(i) <= N &&
      Math.abs(j) <= N &&
      (only ? firm : covered).has(at(i, j)),
  };
}

const STEPS = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];
/** The cheapest way over the grid to the foot of a ramp: corners cost extra, and going along a road that is there costs little. far: it may leave the pad's own level ground. */
function shortest(
  i0: number,
  j0: number,
  shut: Uint8Array,
  road: Uint8Array,
  far: boolean,
  feet: { n: number; e: number }[],
): Spot[] | null {
  if (Math.abs(i0) > N || Math.abs(j0) > N || shut[at(i0, j0)]) return null;
  const left = (i: number, j: number) =>
    far
      ? 0.35 *
        Math.min(
          ...feet.map(
            (f) => Math.abs(i - f.n / CELL) + Math.abs(j - f.e / CELL),
          ),
        )
      : 0; // no way on is cheaper than this
  const ends = feet.map((f) => at(f.n / CELL, f.e / CELL));
  const cost = new Float32Array(W * W * 4).fill(Infinity);
  const from = new Int32Array(W * W * 4).fill(-1);
  const heap: [number, number, number][] = [];
  const push = (c: number, s: number, g = c) => {
    let k = heap.push([c, s, g]) - 1;
    for (; k > 0 && heap[(k - 1) >> 1][0] > c; k = (k - 1) >> 1)
      heap[k] = heap[(k - 1) >> 1];
    heap[k] = [c, s, g];
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= last[0]) break;
        heap[k] = heap[c];
        k = c;
      }
      heap[k] = last;
    }
    return top;
  };
  for (let d = 0; d < 4; d++) {
    const s = at(i0, j0) * 4 + d;
    cost[s] = 0;
    push(0, s);
  }
  while (heap.length) {
    const [, s, c] = pop();
    const d = s % 4;
    const k = (s - d) / 4;
    if (c > cost[s] + 1e-3) continue; // (cost is kept in single precision)
    if (ends.includes(k)) {
      const out: Spot[] = [];
      for (let q = s; q >= 0; q = from[q]) {
        const p = Math.floor(q / 4);
        out.push([(Math.floor(p / W) - N) * CELL, ((p % W) - N) * CELL]);
      }
      return out.reverse();
    }
    const i = Math.floor(k / W) - N;
    const j = (k % W) - N;
    for (let to = 0; to < 4; to++) {
      const a = i + STEPS[to][0];
      const b = j + STEPS[to][1];
      if (
        Math.abs(a) > N ||
        Math.abs(b) > N ||
        shut[at(a, b)] ||
        (!far && Math.hypot(a, b) * CELL > REACH)
      )
        continue;
      const t = at(a, b) * 4 + to;
      const w = c + (road[at(a, b)] ? 0.35 : 1) + (to === d ? 0 : 3);
      if (w < cost[t] - 1e-4) {
        cost[t] = w;
        from[t] = s;
        push(w + left(a, b), t, w);
      }
    }
  }
  return null;
}

/** Why b can't stand where it is among the others (null: it can). */
export function cantStand(
  others: Built[],
  b: Built,
  pad = padFor([...others, b]),
): string | null {
  const { deck, blast, ramps, steps } = padRects(pad);
  const r = rect(b);
  if (inMiddle(b)) return cantBecome(others, pad);
  if (isPad(b) && others.some(isPad)) return "There is a heavy pad already";
  if (others.filter((o) => !inMiddle(o)).length >= MOST)
    return `No more than ${MOST} buildings at one site`;
  if (tooFar(b, others)) {
    return !isStrip(b)
      ? "Too far from the pad"
      : tooFar({ ...b, turn: (b.turn + 2) % 4 })
        ? "Too far out: its middle has to be near the pad"
        : "Its road starts on the far side: turn it round";
  }
  const [foot] = pad.heavy ? feetOf(pad).slice(1) : [];
  if (
    (foot && meet(r, [foot.n - 6, foot.n + 6, foot.e - 6, foot.e + 6])) ||
    ramps.some((q) => meet(r, grown(q, 10))) ||
    steps.some((q) => meet(r, grown(q, 4)))
  ) {
    return "The way up to the pad has to stay clear";
  }
  if (meet(r, rovers(pad))) return "Rovers start here";
  if (blast.some((q) => meet(r, grown(q, 16))))
    return "Too close to the flame trench";
  if (deck.some((q) => meet(r, grown(q, 14)))) return "Too close to the pad";
  const near = others.find((o) => !inMiddle(o) && meet(r, rect(o, 6)));
  if (near)
    return `Too close to the ${buildingOf(near.kind).name.toLowerCase()}`;
  if (
    others.some((o) => clearOf(o).some((q) => meet(r, q))) ||
    clearOf(b).some((q) => others.some((o) => meet(rect(o), q)))
  ) {
    return "The way in to the runway, and its lights, have to stay clear";
  }
  return layOut([...others, b], pad).roads.some((w) => !w)
    ? "No room for a road from its front: turn it or move it"
    : null;
}

/** The plot of one from a mod, for it to keep. */
export function roomOf(b: Pick<Built, "kind" | "room">): {
  room?: Built["room"];
} {
  if (!isMod(b.kind)) return {};
  return {
    room: isKind(b.kind) || !isRoom(b.room) ? buildingOf(b.kind).half : b.room,
  };
}
/** Why the pad can't be this one with these round it (null: it can). */
function cantBecome(others: Built[], pad: PadKind): string | null {
  if (others.some(isPad)) return "There is a heavy pad already";
  if (others.some((o) => buildingOf(o.kind).core))
    return "Needs a concrete pad first";
  return others.some((o) =>
    cantStand(
      others.filter((q) => q !== o),
      o,
      pad,
    ),
  )
    ? "No room for all that stands here: move something further out"
    : null;
}
/**
 * The same buildings with room for the pad they stand round: whatever is in its way moves over to the nearest place that
 * will do, a runway along with what stands beside it. bad: why the ground won't take one there. null: something finds no place.
 */
export function madeRoom(
  list: Built[],
  bad: (b: Built, list: Built[]) => string | null,
): Built[] | null {
  const pad = padFor(list);
  let out = list;
  const runs = list.filter((b) => isStrip(b));
  for (const { id } of [...runs, ...list.filter((b) => !isStrip(b))]) {
    const b = out.find((o) => o.id === id)!;
    if (inMiddle(b)) continue;
    // Only the fixed things and what has its place already are in its way: the others move next.
    const settled = (all: Built[]) =>
      all.filter((o) => o.id !== id && (inMiddle(o) || !cantStand([], o, pad)));
    if (!cantStand(settled(out), b, pad)) continue;
    const to = placesBy(b, OUT / CELL).find((c) => {
      const all = isStrip(b) ? withRunway(out, c) : swapped(out, c);
      return !cantStand(settled(all), c, pad) && !bad(c, all);
    });
    if (!to) return null;
    out = isStrip(b) ? withRunway(out, to) : swapped(out, to);
  }
  return out;
}
const swapped = (list: Built[], b: Built) =>
  list.map((o) => (o.id === b.id ? b : o));

/** What a file, an older world or somebody else says is built, with what makes no sense left out. roads: also what no road could reach, which takes a while to find out. mods: those of mods too, there or not: only one's own worlds have them. */
export function soundBuilt(x: unknown, roads = true, mods = roads): Built[] {
  const out: Built[] = [];
  const given = Array.isArray(x) ? (x as Built[]) : [];
  const order = given.map((b) => b?.id);
  const runs = (b: Built) => !!b && isStrip(b);
  const pad = padFor(given.filter(Boolean));
  // Runways first: others may stand beside them.
  for (const b of [...given.filter(runs), ...given.filter((b) => !runs(b))]) {
    if (
      !b ||
      typeof b.id !== "string" ||
      typeof b.kind !== "string" ||
      !(isMod(b.kind) ? mods : isKind(b.kind)) ||
      ![b.n, b.e].every((v) => Number.isInteger(v / CELL)) ||
      ![0, 1, 2, 3].includes(b.turn)
    ) {
      continue;
    }
    const c: Built = {
      id: b.id,
      kind: b.kind,
      n: b.n,
      e: b.e,
      turn: inMiddle(b) ? 0 : b.turn,
      ...(b.open === true && (buildingOf(b.kind).doors || isRunway(b)) // a runway's: its radio shack's
        ? { open: true as const }
        : {}),
      ...roomOf(b),
    };
    if (out.some((o) => o.id === c.id) || out.length >= MOST) continue;
    // What stood where a ramp or stairs have come since moves over to the nearest place that will do.
    if (roads && cantStand(out, c, pad)) {
      const to = nearby(out, c, pad);
      if (to) out.push(to);
      continue;
    }
    if (roads || !tooFar(c, out)) out.push(c);
  }
  return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** b moved to stand beside a runway it is close to, its doors that way (null: none is). */
export function besideRunway(list: Built[], b: Built): Built | null {
  if (!BERTHS[b.kind]) return null;
  for (const runway of list) {
    const spec = runwayOf(runway.kind);
    if (!spec) continue;
    const [x, z] = fromRunway(runway, b.n, b.e);
    const side = Math.sign(z) || 1;
    const away = berthAt(b.kind);
    if (Math.abs(Math.abs(z) - away) > 28 || Math.abs(x) > spec.along + 40)
      continue;
    // Along to where there is room: the nearest place that will do, or where it is if none is near.
    for (let d = 0; d <= 40; d += CELL) {
      for (const s of [1, -1]) {
        const to = Math.round(x / CELL) * CELL + s * d;
        if (!taxiRoom(spec, to, side)) continue;
        const [n, e] = byRunway(runway, to, side * away);
        return { ...b, n, e, turn: (runway.turn + (side > 0 ? 2 : 0)) % 4 };
      }
    }
  }
  return null;
}
/** The list with runway `to` where it is now, and all that stood beside it still beside it. */
export function withRunway(list: Built[], to: Built): Built[] {
  const was = list.find((b) => b.id === to.id);
  return list.map((b) => {
    if (b.id === to.id) return to;
    const at = was && berthOf([was], b);
    if (!at) return b;
    const [n, e] = byRunway(to, at.x, at.side * berthAt(b.kind));
    return { ...b, n, e, turn: (to.turn + (at.side > 0 ? 2 : 0)) % 4 };
  });
}
/** Why a list of buildings can't stand as it is (null: it can). */
export function cantAll(list: Built[]): string | null {
  const out: Built[] = [];
  const pad = padFor(list);
  for (const b of [
    ...list.filter((b) => isStrip(b)),
    ...list.filter((b) => !isStrip(b)),
  ]) {
    const why = cantStand(out, b, pad);
    if (why) return why;
    out.push(b);
  }
  return null;
}

/** The nearest place to b where it can stand (null: none within a few cells). */
function nearby(others: Built[], b: Built, pad: PadKind): Built | null {
  return placesBy(b, 8).find((c) => !cantStand(others, c, pad)) ?? null;
}
/** b moved by up to so many cells each way, the nearest first. */
function placesBy(b: Built, most: number): Built[] {
  const by: [number, number][] = [];
  for (let i = -most; i <= most; i++)
    for (let j = -most; j <= most; j++) by.push([i * CELL, j * CELL]);
  return by
    .sort((p, q) => Math.hypot(...p) - Math.hypot(...q))
    .map(([n, e]) => ({ ...b, n: b.n + n, e: b.e + e }));
}

/** The ground to be levelled for what stands further out than the pad's own level ground: each plot with a little round it, and the roads there. */
export function lotsOf(list: Built[]): Strip[] {
  const out = new Map<string, Strip>();
  const far = list.map((b) => reach(b) > REACH && !berthOf(list, b));
  if (!far.some(Boolean)) return [];
  const add = ([n0, n1, e0, e1]: Rect) => {
    out.set(`${n0} ${n1} ${e0} ${e1}`, {
      y: (n0 + n1) / 2,
      z: -(e0 + e1) / 2,
      hy: (n1 - n0) / 2,
      hz: (e1 - e0) / 2,
    });
  };
  const { roads } = layOut(list);
  list.forEach((b, i) => {
    if (!far[i]) return;
    if (!isStrip(b)) add(rect(b, CELL));
    const way = roads[i];
    for (let k = 0, from = 0; way && k < way.length; k++) {
      const [p, q, n] = [way[from], way[k], way[k + 1]];
      if (n && (n[0] === p[0] || n[1] === p[1])) continue; // it goes straight on
      if (Math.max(Math.hypot(...p), Math.hypot(...q)) > REACH - ROAD) {
        add([
          Math.min(p[0], q[0]) - ROAD,
          Math.max(p[0], q[0]) + ROAD,
          Math.min(p[1], q[1]) - ROAD,
          Math.max(p[1], q[1]) + ROAD,
        ]);
      }
      from = k;
    }
  });
  return [...out.values()];
}
