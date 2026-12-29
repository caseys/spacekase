import { alike } from "../sim/vec";
import { beckons, pointed, type Pointed } from "../ui/voiceHints";
import { palmOf, type Hold } from "./vrHold";
import * as THREE from "three/webgpu";
import { outTint } from "./outTint";
import {
  attribute,
  float,
  mix,
  smoothstep,
  texture,
  uniform,
  uv,
  vec3,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { counted, roundBox } from "./merge";
import type { Act, StagesNow } from "./cockpitPages";
import {
  blocks,
  paintFace,
  paintKey,
  paintKnob,
  paintPlate,
  paintWarned,
  type Face,
  type Plate,
  type Sym,
} from "./boardPaint";
import { freeObjects } from "./free";
import { RADIO_H, radioPlate } from "./radioBoard";
import { stages, supplies } from "./supplyShows";

/**
 * The boards of displays, keys and switches round the pilot. A cockpit is data: boards with
 * a place, and things on them that name what they read and what they do, so another cabin, or one converted from another
 * game's files, needs no code here. Everything flat is painted once on one sheet; what moves is instanced; what lights
 * up has its colour in the vertices. So the whole lot is about eight draws, however many switches there are.
 */
/** x, y: from the board's middle, to the pilot's right and up, m. read: a name in Deck.num or Deck.lit. */
export type Item =
  | {
      kind: "dial";
      x: number;
      y: number;
      r: number;
      title: string;
      read: string;
      marks: [number, string][];
      red?: [number, number];
    }
  | {
      kind: "key";
      x: number;
      y: number;
      w: number;
      h: number;
      label: string;
      /** a name in Deck.text that says the label instead */ text?: string;
      act?: Act;
      read?: string;
      color?: string;
      /** its colour while it is off */ tint?: string;
      /** how it is laid out, with a symbol; without, it is a word by a bar of its colour */ face?: Face;
      /** how large it is painted (Board.k) */ k?: number;
    }
  | {
      kind: "toggle";
      x: number;
      y: number;
      label: string;
      act: Act;
      read: string;
      guard?: boolean;
    }
  | {
      kind: "knob";
      x: number;
      y: number;
      label: string;
      act: Act;
      read: string;
      /** words at its two ends; without, the screens' light (dim, bright) */ ends?: [
        string,
        string,
      ];
    }
  | /** A display: what each one shows is in SHOWS. */ {
      kind: "screen";
      x: number;
      y: number;
      w: number;
      h: number;
      show: Show;
    }
  | {
      kind: "frame";
      x: number;
      y: number;
      w: number;
      h: number;
      title?: string;
      hazard?: boolean;
      tint?: string;
      /** a plate of its own for the group, with a symbol */ on?: Plate;
    };
type KeyItem = Extract<Item, { kind: "key" }>;
type Show = "flight" | "air" | "supplies" | "stages" | "mission";
/** at: its middle from the pilot's eye: right, up, ahead, m. It is turned to face the eye. Without: it is the face of the main panel. */
export interface Board {
  id: string;
  w: number;
  h: number;
  at?: [number, number, number];
  /** placed from another's eye, this far to the cabin's +X */ from?: number;
  hood?: boolean;
  rails?: boolean;
  /** on the wall itself: no arms to hold it */ flush?: boolean;
  /** its upper corners rounded, with no screws in them */ rounded?: boolean;
  /** it stands on the main panel, on two hinges */ hinged?: boolean;
  /** On a ball joint behind its middle: it is taken hold of and turned (screens and frames only). */ swings?: Swing;
  /** how large it is painted: its writing and lines are this many times as big */ k?: number;
  items: Item[];
}
/**
 * How far a board may be turned from how it was built, degrees. yaw: about the pilot's up, positive turns its face to their
 * left. pitch: positive turns it up. Within both nothing goes into the wall, the panel or another board.
 */
export interface Swing {
  yaw: [number, number];
  pitch: [number, number];
}
/** The boards that swing, in the order their angles are told to others. */
export const SWINGERS = ["supplies", "stages"] as const;
/** Each swinging board's [yaw, pitch]. */
export type Swung = Map<string, [number, number]>;
/** m from a swinging board's face back to its joint. */
const NECK = 0.07;
/** Degrees: nearer than this to how it was built, it goes back there. */
const DETENT = 4;
/** A board on its joint: how it was built, and the angles it stands at now. */
interface Mount {
  o: THREE.Object3D;
  q: THREE.Quaternion;
  joint: THREE.Vector3;
  w: number;
  h: number;
  lim: Swing;
  at: string;
}
const RAD = Math.PI / 180;
const turnedBy = (q: THREE.Quaternion, yaw: number, pitch: number) =>
  new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(0, 0, 1), yaw * RAD)
    .multiply(q)
    .multiply(
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        pitch * RAD,
      ),
    );
const within = (v: number, [a, b]: [number, number]) =>
  Math.max(a, Math.min(b, v));

/** What they show, worked out ten times a second. num: 0..1 along its bar or round its dial. lit: null when the ship has no such thing. text: a number and its unit, or a key's words. */
export interface Deck {
  /** The stage in use first. */ stages?: StagesNow;
  /** What the whole ship carries in its tanks. */ tanks?: {
    name: string;
    amount: string;
    level: number;
    oxidizer: boolean;
  }[];
  num: Record<string, number>;
  lit: Record<string, boolean | null>;
  text: Record<string, string>;
  clock: [string, string][];
}
export type DeckPress =
  { on: "deck"; i: number; board: string } | { on: "board"; board: string };

export const GREEN = "#8ff0b0";
export const AMBER = "#ffc56b";
export const RED = "#ff6b55";
export const INK = "#e2e7ec";
export const DIM = "#8d97a3";
export const BLUE = "#7cc7ff";
export const TEAL = "#5fd9cc";
export const SAND = "#f2b880";
export const VIOLET = "#b3a4ff";
const PALE = "#c3ccd6";
const PLATE = "#262b32";
const SWEEP = (135 * Math.PI) / 180;
export const font = (g: CanvasRenderingContext2D, mm: number, weight = 700) => {
  g.font = `${weight} ${mm}px ui-sans-serif, system-ui, sans-serif`;
};

/** What the ship has that a control needs: nothing is put on a board that does nothing. engines, buttons: their numbers. */
export interface Gear {
  /** the key out to the view from outside: not in a headset, where B does that */ view: boolean;
  /** what going outside is, if somebody here can */ eva: string;
  /** something for the throttle to move */ throttle: boolean;
  engines: number[];
  buttons: number[];
  panels: boolean;
  /** panels that don't fold, too */ sun: boolean;
  antennas: boolean;
  rcs: boolean;
  legs: boolean;
  chutes: boolean;
  seats: number;
  wings: boolean;
  /** it has no engine to climb with */ glider: boolean;
}
/** Before the ship is known. */
export const BARE: Gear = {
  view: true,
  eva: "",
  throttle: true,
  engines: [],
  buttons: [],
  panels: false,
  sun: false,
  antennas: false,
  rcs: false,
  legs: false,
  chutes: false,
  seats: 1,
  wings: false,
  glider: false,
};

/** What Mission Control calls a key that is named something else here (ui/voiceHints.ts). */
const SAID: Record<string, string> = {
  faster: "warpUp",
  plan: "map",
  auto: "plan:auto",
  "preset:circ-ap": "plan:circ-ap",
};

// ---- The layouts --------------------------------------------------------------------------------
/** Things on a board of w × h mm, placed by their upper left corner from the board's, in mm. */
/** The helpers for one board's layout (radioBoard.ts has one part of one). */
export type Drafted = ReturnType<typeof drafted>;
const drafted = (w: number, h: number) => {
  const at = (x: number, y: number, kw: number, kh: number) => ({
    x: (x + kw / 2 - w / 2) / 1000,
    y: (h / 2 - y - kh / 2) / 1000,
    w: kw / 1000,
    h: kh / 1000,
  });
  return {
    at,
    plate: (
      y: number,
      ph: number,
      title: string,
      tint: string,
      on: Plate,
      edge = 10,
    ): Item => ({
      kind: "frame",
      ...at(edge, y, w - 2 * edge, ph),
      title,
      tint,
      on,
    }),
    /** read: what lights it, where something does. */
    key: (
      x: number,
      y: number,
      kw: number,
      kh: number,
      label: string,
      act: Act | undefined,
      tint: string,
      face: Face | undefined,
      read?: string,
    ): Item => ({
      kind: "key",
      ...at(x, y, kw, kh),
      label,
      act,
      tint,
      color: tint,
      face,
      read,
    }),
  };
};
/** The status lights in a row and the warning lights under it: w the width of them all, h of one, y of the upper row. */
const lights = (
  w: number,
  h: number,
  y: number,
  has: Gear,
  plane = false,
): Item[] => {
  const rows: ([string, string, string] | false)[][] = [
    [
      ["ENGINE", "engine", GREEN],
      ["CONTACT", "contact", GREEN],
      has.legs && ["GEAR", "legs", GREEN],
      has.chutes && ["CHUTE", "chute", GREEN],
      has.sun && ["SUN", "sun", GREEN],
      plane ? ["BRAKE", "brake", GREEN] : ["AUTO", "auto", GREEN],
      ["BELT", "belt", GREEN],
    ],
    [
      ["FUEL", "FUEL", AMBER],
      ["HEAT", "HEAT", RED],
      ["LOAD", "LOAD", RED],
      plane ? ["STALL", "stall", RED] : ["SINK", "SINK", RED],
      ["BATT", "BATT", AMBER],
      ["BROKEN", "broken", RED],
    ],
  ];
  return rows.flatMap((row, j) => {
    const on = row.filter((x) => !!x);
    const cw = w / on.length;
    return on.map(([label, read, color], i): Item => ({
      kind: "key",
      x: (i - (on.length - 1) / 2) * cw,
      y: y - j * (h + 0.004),
      w: cw - 0.004,
      h,
      label,
      read,
      color,
    }));
  });
};
/** Two needles kept from older ships, either side of the main display: a swing is seen without reading it. */
/** A glider's variometer: how fast it gains height, by the metre a second. */
const VARIO = {
  title: "VARIO m/s",
  read: "vario",
  marks: [-6, -4, -2, 0, 2, 4, 6].map((v): [number, string] => [
    0.5 + v / 12,
    `${v > 0 ? "+" : ""}${v}`,
  ]),
};
const needles = (r: number, dx: number, y: number, glider = false): Item[] => [
  {
    kind: "dial",
    x: -dx,
    y,
    r,
    title: "CLIMB m/s",
    read: "climb",
    marks: [
      [0, "-1k"],
      [1 / 6, "-100"],
      [1 / 3, "-10"],
      [0.5, "0"],
      [2 / 3, "10"],
      [5 / 6, "100"],
      [1, "1k"],
    ],
    ...(glider ? VARIO : {}),
  },
  {
    kind: "dial",
    x: dx,
    y,
    r,
    title: "G",
    read: "g",
    marks: [
      [0, "0"],
      [0.2, "2"],
      [0.4, "4"],
      [0.6, "6"],
      [0.8, "8"],
      [1, "10"],
    ],
    red: [0.6, 1],
  },
];
/** What else the ship has to work, its action buttons, and the glow and settings of it all: as tall as it needs. k: how large. top: its upper edge, up from the eye. */
const systemsBoard = (
  has: Gear,
  k: number,
  [x, top, ahead]: [number, number, number],
): Board => {
  const W = 200;
  const on = (
    [
      has.panels && ["PANELS", "panels", "panels"],
      has.antennas && ["ANTENNAS", "antennas", "antennas"],
      has.chutes && ["PARACHUTE", "chutes", "parachute"],
    ] as ([string, Act, Sym] | false)[]
  ).filter((s) => !!s);
  const tall = (n: number) => (n ? Math.ceil(n / 2) * 39 + 27 : 0);
  const a = tall(on.length);
  const b = tall(has.buttons.length);
  const H = a + b + 100;
  const { at, plate, key } = drafted(W, H);
  /** Two to a row, the last one as wide as both if it is alone there. */
  const spot = (i: number, n: number, y: number) =>
    [
      15.5 + (i % 2) * 87,
      y + 16 + Math.floor(i / 2) * 39,
      i === n - 1 && !(i % 2) ? 169 : 82,
      34,
    ] as const;
  const y = a + b + 11;
  return grown(
    {
      id: "systems",
      w: W / 1000,
      h: H / 1000,
      items: [
        ...(a
          ? [
              plate(11, a - 8, "SHIP SYSTEMS", TEAL, { sym: "panels" }, 7),
              ...on.map(([label, act, sym], i) =>
                key(
                  ...spot(i, on.length, 11),
                  label,
                  act,
                  TEAL,
                  { lay: "side", sym },
                  act,
                ),
              ),
            ]
          : []),
        ...(b
          ? [
              plate(a + 11, b - 8, "ACTIONS", AMBER, { sym: "actions" }, 7),
              ...has.buttons.map((n, i): Item => ({
                ...(key(
                  ...spot(i, has.buttons.length, a + 11),
                  `${n}`,
                  `button:${n}`,
                  AMBER,
                  { lay: "badge", badge: n },
                  `button:${n}`,
                ) as KeyItem),
                text: `button:${n}`,
              })),
            ]
          : []),
        plate(y, 78, "SETUP", PALE, { sym: "settings" }, 7),
        {
          kind: "knob",
          ...at(43.5, y + 42, 0, 0),
          label: "SCREEN LIGHT",
          act: "glow",
          read: "glow",
        },
        key(
          83.5,
          y + 26,
          101,
          34,
          "SETTINGS",
          "settings",
          PALE,
          { lay: "side", sym: "settings" },
          "settings",
        ),
      ],
    },
    k,
    [x, top - (H * k) / 2000, ahead],
  );
};
/** A key of a row: its word, what it does, its colour and symbol, and what lights it where that is called something else. */
type Told = [string, Act, string, Sym, string?];
/** Which way the nose points: opposites across HOLD, as they are in flight. Then what steadies the ship, what it does by itself, and the way to go. */
const steering = (has: Gear): Board => {
  const H = 368;
  const { plate, key } = drafted(240, H);
  const col = (i: number) => 18.5 + i * 69.5;
  const sas = (i: number, y: number, label: string, mode: string, sym: Sym) =>
    key(
      col(i),
      y,
      64,
      38,
      label,
      `sas:${mode}`,
      GREEN,
      { lay: "stack", sym },
      `sas:${mode}`,
    );
  /** As many as there are, side by side across the board. */
  const row = (y: number, keys: Told[]) => {
    const w = (203 - 5.5 * (keys.length - 1)) / keys.length;
    return keys.map(([label, act, tint, sym, read = act], i) =>
      key(
        18.5 + i * (w + 5.5),
        y,
        w,
        38,
        label,
        act,
        tint,
        { lay: "stack", sym },
        read,
      ),
    );
  };
  return {
    id: "steering",
    w: 0.24,
    h: H / 1000,
    at: [-0.5, -0.54, 0.27],
    rails: true,
    items: [
      plate(11, 149, "NOSE POINTS", GREEN, {
        sym: "nose",
        spokes: [0, 89.5 - H / 2],
      }),
      sas(0, 27, "OUT", "radialout", "out"),
      sas(1, 27, "NORMAL", "normal", "normal"),
      sas(2, 27, "TARGET", "body", "target"),
      sas(0, 70.5, "RETRO", "retrograde", "retro"),
      sas(1, 70.5, "HOLD", "stability", "hold"),
      sas(2, 70.5, "PROGRADE", "prograde", "prograde"),
      sas(0, 114, "BURN", "maneuver", "burn"),
      sas(1, 114, "ANTI", "antinormal", "antinormal"),
      sas(2, 114, "IN", "radialin", "in"),
      plate(165, 64, "STEADY", GREEN, { sym: "steady" }),
      ...row(182, [
        ["LEVEL", "sas:altitude", GREEN, "level"],
        ["DETRANSLATE", "sas:detranslate", GREEN, "detranslate"],
        ["STOP SPIN", "stopSpin", SAND, "stopspin", ""],
        ...(has.wings
          ? [["FLY LEVEL", "sas:plane", GREEN, "flylevel"] as Told]
          : [["CLIMB", "sas:climb", GREEN, "out"] as Told]),
      ]),
      plate(232, 64, "AUTOPILOT", AMBER, { sym: "autoburn" }),
      ...row(249, [
        ["CIRC AP", "preset:circ-ap", AMBER, "circap"],
        ["CIRC PE", "preset:circ-pe", AMBER, "circpe"],
        ["AUTO BURN", "auto", AMBER, "autoburn", "autoBurn"],
        ["AUTO LAND", "sink", AMBER, "land"],
      ]),
      plate(299, 64, "NAVIGATE", BLUE, { sym: "nav" }),
      ...row(316, [
        ["PLAN", "plan", BLUE, "map"],
        ["TARGETS", "targets", BLUE, "target"],
        ["NEXT TARGET", "next", BLUE, "next"],
      ]),
    ],
  };
};
/** The time and how fast it goes; the radio, with room for more to hear on it; and the ways out of this seat. */
const mission = (has: Gear): Board => {
  const H = 240 + RADIO_H;
  const drafting = drafted(240, H);
  const { at, plate, key } = drafting;
  const col = (i: number) => 18.5 + i * 69.5;
  const ways = (
    [
      has.view && ["SHIP VIEW", "leave", "shipview"],
      has.eva && [has.eva, "eva", "outside"],
      has.seats > 1 && ["NEXT SEAT", "seat", "seat"],
    ] as ([string, Act, Sym] | false)[]
  ).filter((w) => !!w);
  const wide = (203 - 5.5 * (ways.length - 1)) / ways.length;
  return {
    id: "mission",
    w: 0.24,
    h: H / 1000,
    at: [0.5, -0.54, 0.27],
    rails: true,
    items: [
      plate(11, 146, "TIME", VIOLET, { sym: "clock" }),
      { kind: "screen", ...at(18.5, 29, 203, 42), show: "mission" },
      key(col(0), 78, 64, 34, "SLOWER", "slower", VIOLET, {
        lay: "side",
        sym: "slower",
      }),
      key(col(1), 78, 64, 34, "1×", "warp1", VIOLET, { lay: "big" }, "warp1"),
      key(col(2), 78, 64, 34, "FASTER", "faster", VIOLET, {
        lay: "side",
        sym: "faster",
      }),
      key(
        col(0),
        117,
        64,
        32,
        "TO BURN",
        "warpBurn",
        VIOLET,
        { lay: "side", sym: "warpto" },
        "warpBurn",
      ),
      key(
        col(1),
        117,
        64,
        32,
        "TO AP",
        "warpAp",
        VIOLET,
        { lay: "side", sym: "warpto" },
        "warpAp",
      ),
      key(
        col(2),
        117,
        64,
        32,
        "TO PE",
        "warpPe",
        VIOLET,
        { lay: "side", sym: "warpto" },
        "warpPe",
      ),
      ...radioPlate(drafting, H),
      plate(173 + RADIO_H, 58, "CABIN", PALE, { sym: "cabin" }),
      ...ways.map(([label, act, sym], i) =>
        key(
          18.5 + i * (wide + 5.5),
          189 + RADIO_H,
          wide,
          34,
          label,
          act,
          outTint(label, PALE),
          {
            lay: ways.length > 2 ? "stack" : "side",
            sym,
          },
        ),
      ),
    ],
  };
};

/** Guarded switches for the engines there are, so many to a row; no board without any. */
const engines = (
  has: Gear,
  w: number,
  at: [number, number, number],
  across: number,
  dx: number,
  dy: number,
): Board[] => {
  const rows = Math.ceil(has.engines.length / across);
  const h = rows * dy + 0.038;
  return rows
    ? [
        {
          id: "engines",
          w,
          h,
          at,
          items: [
            {
              kind: "frame",
              x: 0,
              y: 0,
              w: w - 0.014,
              h: h - 0.014,
              title: "ENGINES",
              hazard: true,
            },
            ...has.engines.map((n, i): Item => {
              const row = Math.floor(i / across);
              const wide = Math.min(across, has.engines.length - row * across);
              return {
                kind: "toggle",
                x: ((i % across) - (wide - 1) / 2) * dx,
                y: h / 2 - 0.024 - dy / 2 - row * dy + 0.01,
                label: `ENGINE ${n}`,
                act: `engine:${n}`,
                read: `engine:${n}`,
                guard: true,
              };
            }),
          ],
        },
      ]
    : [];
};

/** The main panel's own face, behind its screens and switches. */
const FACE: Board = { id: "main", w: 0.46, h: 0.34, items: [] };
/** m off the top of the main panel where the strip stands on it (half the bare band over its screens). */
export const TOP_CUT = 0.012;
const CUT_FACE: Board = { ...FACE, h: FACE.h - TOP_CUT };
const threeSeat = (has: Gear): Board[] => [
  FACE,
  {
    id: "upper",
    w: 0.56,
    h: 0.24,
    at: [0, -0.17, 0.6],
    hood: true,
    items: [
      ...lights(0.534, 0.022, 0.093, has),
      ...needles(0.047, 0.22, -0.032),
      { kind: "screen", x: 0, y: -0.032, w: 0.32, h: 0.15, show: "flight" },
    ],
  },
  {
    id: "supplies",
    w: 0.24,
    h: 0.24,
    at: [-0.41, -0.195, 0.41],
    hood: true,
    swings: { yaw: [0, 75], pitch: [0, 8] },
    items: [
      { kind: "screen", x: 0, y: 0, w: 0.222, h: 0.222, show: "supplies" },
    ],
  },
  {
    id: "stages",
    w: 0.24,
    h: 0.24,
    at: [0.41, -0.195, 0.41],
    hood: true,
    swings: { yaw: [-75, 0], pitch: [0, 8] },
    items: [{ kind: "screen", x: 0, y: 0, w: 0.222, h: 0.222, show: "stages" }],
  },
  steering(has),
  mission(has),
  systemsBoard(has, 1, [-0.53, 0.17, 0.25]),
  ...engines(has, 0.18, [0.53, 0.11, 0.26], 2, 0.08, 0.088),
  STATION("seat1", -0.64),
  STATION("seat2", 0.64),
];
/** In front of each of the others, a little to their outer side: two screens of their own (cockpitPanel.ts). from: how far from the pilot they sit. */
const STATION = (id: string, from: number): Board => ({
  id,
  w: 0.31,
  h: 0.222,
  at: [-Math.sign(from) * 0.12, -0.28, 0.28], // (clear of the screens that swing to them)
  from,
  items: [],
});
/** The same board k times the size, somewhere else. Switches and knobs stay as big as fingers need them. */
const grown = (b: Board, k: number, at: [number, number, number]): Board => ({
  ...b,
  hood: false,
  w: b.w * k,
  h: b.h * k,
  at,
  k,
  items: b.items.map((it) => ({
    ...it,
    x: it.x * k,
    y: it.y * k,
    ...("w" in it ? { w: it.w * k, h: it.h * k } : {}),
    ...("r" in it ? { r: it.r * k } : {}),
    ...(it.kind === "key" ? { k } : {}),
  })),
});
const fit = (
  boards: Board[],
  id: string,
  k: number,
  at: [number, number, number],
) =>
  grown(
    boards.find((x) => x.id === id)!,
    k,
    at,
  );
/** All the same things in a cabin half as wide: the main display in a strip under the window, the rest close at the sides. */
const oneSeat = (has: Gear): Board[] => {
  const all = threeSeat(has);
  return [
    CUT_FACE,
    strip(has),
    fit(all, "supplies", 0.68, [-0.305, -0.205, 0.38]),
    fit(all, "stages", 0.68, [0.305, -0.205, 0.38]),
    fit(all, "steering", 0.72, [-0.38, -0.265, 0.17]),
    fit(all, "mission", 0.8, [0.41, -0.265, 0.18]),
    systemsBoard(has, 0.9, [-0.28, -0.47, 0.195]),
    ...engines(has, 0.18, [0.375, -0.53, 0.15], 3, 0.053, 0.062),
  ];
};
/** joined: down on the main panel. Else clear of what that has along its top (cockpitPanel.ts, alone). */
const strip = (has: Gear, plane = false, joined = true): Board => ({
  id: "upper",
  w: 0.5,
  h: 0.12,
  at: joined ? [0, -0.223, 0.49] : [0, -0.214, 0.5],
  rounded: true,
  hinged: joined,
  items: [
    ...lights(0.486, 0.0145, 0.047, has, plane),
    ...needles(0.0315, 0.21, -0.02, has.glider),
    {
      kind: "screen",
      x: 0,
      y: -0.02,
      w: 0.35,
      h: 0.067,
      show: plane ? "air" : "flight",
    },
  ],
});
/** In a fuselage: the display under the cowling, the rest down inside its walls, and what a plane needs in place of what only a rocket does. */
const PLANE_KEYS: Record<string, Partial<KeyItem>> = {
  BURN: {
    label: "FLY LEVEL",
    act: "sas:plane",
    read: "sas:plane",
    face: { lay: "stack", sym: "flylevel" },
  },
  DETRANSLATE: {
    label: "BRAKE",
    act: "brake",
    read: "brake",
    color: AMBER,
    tint: AMBER,
    face: { lay: "stack", sym: "brake" },
  },
};
const PLANE_AT: Record<string, [number, number, number]> = {
  supplies: [-0.42, -0.485, 0.3],
  stages: [0.365, -0.445, 0.34],
  steering: [-0.38, -0.56, 0.1],
  mission: [0.38, -0.56, 0.1],
  systems: [-0.38, -0.56, -0.135],
  engines: [0.38, -0.56, -0.135],
};
const plane = (has: Gear): Board[] => [
  CUT_FACE,
  strip(has, true),
  ...oneSeat({ ...has, wings: false }) // (FLY LEVEL has BURN's place here)
    .filter((b) => PLANE_AT[b.id])
    .map((b): Board => ({
      ...b,
      at: PLANE_AT[b.id],
      rails: false,
      items: b.items.map((it) =>
        it.kind === "key" && PLANE_KEYS[it.label]
          ? { ...it, ...PLANE_KEYS[it.label] }
          : it,
      ),
    })),
];
/** On an open seat there is no wall to hold more: the panel and the display over it. */
const seat = (has: Gear): Board[] => [FACE, strip(has, false, false)];
/** Overhead, at the edge of the hatch. */
export const hatchSign = (label: string, up: number, ahead: number): Board => ({
  id: "hatch",
  w: 0.15,
  h: 0.046,
  at: [0, up, ahead],
  flush: true,
  items: [
    {
      kind: "key",
      x: 0,
      y: 0,
      w: 0.136,
      h: 0.032,
      label,
      act: "eva",
      tint: outTint(label, PALE),
      face: { lay: "side", sym: "outside" },
    },
  ],
});
/** The boards of each kind of cabin, for what the ship has. */
export const BOARDS = { wide: threeSeat, one: oneSeat, plane, seat };

// ---- Shapes --------------------------------------------------------------------------------------
/** The radius of a rounded board's upper corners, at the outside of its rim, m. */
const CORNER = 0.016;
/** A w × h rectangle about the middle, its upper corners rounded. */
const outline = (w: number, h: number, r: number) => {
  const [x, y] = [w / 2, h / 2];
  return new THREE.Shape()
    .moveTo(-x, -y)
    .lineTo(x, -y)
    .lineTo(x, y - r)
    .absarc(x - r, y - r, r, 0, Math.PI / 2, false)
    .lineTo(r - x, y)
    .absarc(r - x, y - r, r, Math.PI / 2, Math.PI, false)
    .lineTo(-x, -y);
};
/** That shape d thick about z = 0, its edges just broken. */
const slab = (shape: THREE.Shape, d: number) => {
  const bevel = 0.0015;
  return new THREE.ExtrudeGeometry(shape, {
    depth: d - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: 6,
  }).translate(0, 0, bevel - d / 2);
};

// ---- Painting ------------------------------------------------------------------------------------
/** The same marks each time. */
const dice = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** A board's face in mm, (0, 0) its middle, y down. Bright things glow: keep the plate itself dark. */
function paintBoard(g: CanvasRenderingContext2D, b: Board, seed: number) {
  const k = b.k ?? 1;
  g.scale(k, k);
  const mm = 1000 / k;
  const W = b.w * mm;
  const H = b.h * mm;
  const r = dice(seed);
  g.fillStyle = PLATE;
  g.fillRect(-W / 2, -H / 2, W, H);
  // Dark and smooth, a little uneven, rubbed here and there at the edges.
  for (let i = 0; i < 14; i++) {
    const x = (r() - 0.5) * W;
    const y = (r() - 0.5) * H;
    const R = 25 + r() * 60;
    const f = g.createRadialGradient(x, y, 0, x, y, R);
    f.addColorStop(0, r() > 0.5 ? "rgba(255,255,255,0.02)" : "rgba(0,0,0,0.1)");
    f.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = f;
    g.fillRect(x - R, y - R, 2 * R, 2 * R);
  }
  g.lineCap = "round";
  for (let i = 0; i < 18; i++) {
    const side = Math.floor(r() * 4);
    const t = r() - 0.5;
    const l = 1 + r() * 5;
    const d = r() * 0.8;
    g.fillStyle = `rgba(150,160,170,${0.1 + r() * 0.15})`;
    if (side < 2) g.fillRect(t * W, side ? H / 2 - d : -H / 2, l, d);
    else g.fillRect(side === 2 ? -W / 2 : W / 2 - d, t * H, d, l);
  }
  // The seam where the plate meets its frame.
  g.strokeStyle = "rgba(0,0,0,0.6)";
  g.lineWidth = 0.9;
  g.strokeRect(-W / 2 + 3, -H / 2 + 3, W - 6, H - 6);
  g.strokeStyle = "rgba(255,255,255,0.08)";
  g.lineWidth = 0.5;
  g.strokeRect(-W / 2 + 3.7, -H / 2 + 3.7, W - 6, H - 6);
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (const it of b.items) {
    const x = it.x * mm;
    const y = -it.y * mm;
    if (it.kind === "frame") {
      const w = it.w * mm;
      const h = it.h * mm;
      if (it.hazard) {
        // stripes round what shouldn't be touched by mistake
        g.save();
        g.beginPath();
        g.rect(x - w / 2, y - h / 2, w, h);
        g.rect(x - w / 2 + 5, y - h / 2 + 5, w - 10, h - 10);
        g.clip("evenodd");
        g.fillStyle = "#17191c";
        g.fillRect(x - w / 2, y - h / 2, w, h);
        g.fillStyle = "#9c7220";
        for (let s = -h; s < w + h; s += 12) {
          g.beginPath();
          g.moveTo(x - w / 2 + s, y + h / 2);
          g.lineTo(x - w / 2 + s + 6, y + h / 2);
          g.lineTo(x - w / 2 + s + 6 + h, y - h / 2);
          g.lineTo(x - w / 2 + s + h, y - h / 2);
          g.fill();
        }
        g.restore();
        if (it.title) paintWarned(g, x, y - h / 2, it.title);
      } else if (it.on) {
        paintPlate(
          g,
          x - w / 2,
          y - h / 2,
          w,
          h,
          it.title ?? "",
          it.tint ?? BLUE,
          it.on,
        );
      } else {
        // a lit bar with its name, and a thin line round the rest
        const c = it.tint ?? BLUE;
        const top = y - h / 2;
        g.strokeStyle = c;
        g.globalAlpha = 0.45;
        g.lineWidth = 0.8;
        g.beginPath();
        g.roundRect(x - w / 2, top, w, h, 5);
        g.stroke();
        g.globalAlpha = 1;
        if (it.title) {
          font(g, 6);
          const tw = g.measureText(it.title).width + 12;
          g.fillStyle = PLATE;
          g.fillRect(x - w / 2 + 6, top - 4.5, tw + 14, 9);
          g.fillStyle = c;
          g.beginPath();
          g.roundRect(x - w / 2 + 8, top - 4, tw, 8, 4);
          g.roundRect(x - w / 2 + 10 + tw, top - 4, 8, 8, 4);
          g.fill();
          g.fillStyle = "#0b0e12";
          g.fillText(it.title, x - w / 2 + 8 + tw / 2, top + 0.3);
        }
      }
    } else if (it.kind === "dial") {
      const R = it.r * mm;
      const at = (f: number, d: number) => {
        const a = (2 * f - 1) * SWEEP;
        return [x + Math.sin(a) * d, y - Math.cos(a) * d] as const;
      };
      g.fillStyle = "#0b0e12";
      g.beginPath();
      g.arc(x, y, R, 0, 7);
      g.fill();
      if (it.red) {
        g.strokeStyle = "#c8452f";
        g.lineWidth = 2.4;
        g.beginPath();
        g.arc(
          x,
          y,
          R - 3,
          (2 * it.red[0] - 1) * SWEEP - Math.PI / 2,
          (2 * it.red[1] - 1) * SWEEP - Math.PI / 2,
        );
        g.stroke();
      }
      for (let i = 0; i + 1 < it.marks.length; i++) {
        for (let k = 1; k < 5; k++) {
          const f =
            it.marks[i][0] + ((it.marks[i + 1][0] - it.marks[i][0]) * k) / 5;
          g.strokeStyle = DIM;
          g.lineWidth = 0.45;
          g.beginPath();
          g.moveTo(...at(f, R - 4));
          g.lineTo(...at(f, R - 1.5));
          g.stroke();
        }
      }
      for (const [f, text] of it.marks) {
        g.strokeStyle = INK;
        g.lineWidth = 1.1;
        g.beginPath();
        g.moveTo(...at(f, R - 6));
        g.lineTo(...at(f, R - 1.2));
        g.stroke();
        g.fillStyle = INK;
        font(g, R * 0.16);
        g.fillText(text, ...at(f, R - 12));
      }
      font(g, it.title.length > 7 ? R * 0.135 : R * 0.17);
      g.fillStyle = DIM;
      g.fillText(it.title, x, y + R * 0.72);
    } else if (it.kind === "knob") paintKnob(g, x, y, it.label, it.ends);
    else if (it.kind === "toggle") {
      font(g, 6);
      g.fillStyle = INK;
      g.fillText(it.label, x, y + 26, 70);
      font(g, 4.6);
      g.fillStyle = DIM;
      const off = it.guard ? 21 : 14;
      g.fillText("ON", x - off, y - 10);
      g.fillText("OFF", x - off, y + 11);
    }
  }
}
// ---- The displays --------------------------------------------------------------------------------
export const mono = (g: CanvasRenderingContext2D, mm: number, weight = 700) => {
  g.font = `${weight} ${mm}px ui-monospace, Menlo, monospace`;
};
/** "12,345 m/s": the number big and its unit small, as large as there is room for. x: its left edge, y: its middle. */
export function figure(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  mm: number,
  room: number,
  color: string,
) {
  const [n, ...units] = text.split(" ");
  const unit = units.join(" ");
  for (
    mono(g, mm);
    mm > 4 &&
    g.measureText(n).width + unit.length * mm * 0.24 + mm * 0.15 > room;
  ) {
    mono(g, (mm -= 0.5));
  }
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillStyle = color;
  g.fillText(n, x, y);
  const w = g.measureText(n).width;
  mono(g, mm * 0.38, 600);
  g.fillStyle = DIM;
  g.fillText(unit, x + w + mm * 0.12, y + mm * 0.17);
}
/** A name in a lit capsule. */
export function tag(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  mm: number,
  color: string,
) {
  font(g, mm);
  const w = g.measureText(text).width + mm * 1.3;
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(x, y - mm * 0.75, w, mm * 1.5, mm * 0.75);
  g.fill();
  g.fillStyle = "#05080b";
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText(text, x + mm * 0.65, y + mm * 0.06);
  return w;
}
export const num = (d: Deck, k: string) =>
  Math.max(0, Math.min(1, d.num[k] ?? 0));
export const said = (d: Deck, k: string) => d.text[k] ?? "--";
/** Each display, on a sheet w × h mm. past: the power made and used lately, 0..1, 0.5 even. */
type Shown = (
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  d: Deck,
  past: number[],
) => void;
const celled =
  (g: CanvasRenderingContext2D, d: Deck) =>
  (
    k: string,
    name: string,
    color: string,
    x: number,
    y: number,
    cw: number,
    ch: number,
    from = 0,
  ) => {
    const mm = Math.min(8, ch * 0.16);
    const falls = k === "climb" && num(d, k) < 0.5;
    const bad = k === "stall" && num(d, k) > 0.7;
    const c = bad ? RED : falls ? SAND : color;
    tag(g, name, x, y + mm * 0.9, mm, c);
    figure(
      g,
      said(d, k),
      x,
      y + ch * 0.55,
      ch * 0.48,
      cw - 8,
      bad ? RED : "#eef4f8",
    );
    blocks(
      g,
      x,
      y + ch * 0.82,
      cw - 8,
      ch * 0.1,
      28,
      num(d, k),
      k === "stall" ? (f) => (f > 0.7 ? RED : f > 0.5 ? AMBER : c) : () => c,
      from,
    );
  };
/** A row of small ones along the foot of a display. */
function foot(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  strip: number,
  row: [string, string][],
) {
  g.fillStyle = "#121a23";
  g.fillRect(0, h - strip, w, strip);
  const mm = strip * 0.42;
  row.forEach(([name, value], i) => {
    const x = 8 + (i * w) / row.length;
    const y = h - strip / 2;
    const t = tag(g, name, x, y, mm, SAND);
    figure(g, value, x + t + 4, y, mm * 1.6, w / row.length - t - 14, INK);
  });
}
const SHOWS: Record<Show, Shown> = {
  air(g, w, h, d) {
    const cell = celled(g, d);
    const strip = Math.max(13, h * 0.16);
    const top = h - strip - 6;
    cell("airspeed", "AIR SPEED", TEAL, 7, 4, w / 3 - 2, top);
    cell("stall", "STALL", GREEN, w / 3 + 4, 4, w / 3 - 2, top);
    cell("altitude", "ALTITUDE", BLUE, (2 * w) / 3 + 1, 4, w / 3 - 1, top);
    foot(g, w, h, strip, [
      ["MACH", said(d, "mach")],
      ["CLIMB", said(d, "climb")],
      ["GROUND", said(d, "height")],
    ]);
  },
  flight(g, w, h, d) {
    const cell = celled(g, d);
    const tall = h > w * 0.35;
    const strip = Math.max(13, h * 0.14);
    const top = h - strip - 4;
    /** The orbit's high and low points, and how long until it is there. */
    const apsis = (
      k: "ap" | "pe",
      name: string,
      color: string,
      x: number,
      y: number,
      cw: number,
      mm: number,
    ) => {
      const t = tag(g, name, x, y, mm * 0.62, color);
      const wide = cw - t - 14;
      figure(g, said(d, k), x + t + 5, y, mm, wide * 0.58, "#eef4f8");
      figure(
        g,
        said(d, `${k}In`),
        x + t + 8 + wide * 0.6,
        y,
        mm * 0.8,
        wide * 0.4,
        SAND,
      );
    };
    if (tall) {
      cell("speed", "SPEED", TEAL, 8, 5, w / 2 - 4, top * 0.46);
      cell("height", "ALTITUDE", BLUE, w / 2 + 4, 5, w / 2 - 4, top * 0.46);
      apsis("ap", "AP", GREEN, 8, top * 0.565, w / 2 - 2, 14);
      apsis("pe", "PE", GREEN, w / 2 + 4, top * 0.565, w / 2 - 2, 14);
      cell("climb", "CLIMB", GREEN, 8, top * 0.67, w / 2 - 4, top * 0.34, 0.5);
      cell(
        "twr",
        "THRUST TO WEIGHT",
        VIOLET,
        w / 2 + 4,
        top * 0.67,
        w / 2 - 4,
        top * 0.34,
      );
    } else {
      cell("speed", "SPEED", TEAL, 7, 3, w * 0.3 - 2, top);
      cell("height", "ALTITUDE", BLUE, w * 0.3 + 4, 3, w * 0.3 - 2, top);
      apsis("ap", "AP", GREEN, w * 0.6 + 4, top * 0.3, w * 0.4 - 4, 12);
      apsis("pe", "PE", GREEN, w * 0.6 + 4, top * 0.74, w * 0.4 - 4, 12);
    }
    foot(
      g,
      w,
      h,
      strip,
      (tall
        ? d.clock
        : ([
            ...d.clock,
            ["CLIMB", said(d, "climb")],
            ["TWR", said(d, "twr")],
          ] as [string, string][])
      ).map(([a, b]) => [a, b === "none" ? "--" : b]),
    );
  },
  supplies,
  stages,
  mission(g, w, h, d) {
    font(g, 10);
    g.textAlign = "left";
    g.textBaseline = "middle";
    g.fillStyle = INK;
    g.fillText(said(d, "ship"), 8, 12, w * 0.56);
    g.fillStyle = DIM;
    font(g, 8.5);
    g.textAlign = "right";
    g.fillText(said(d, "state"), w - 8, 12.5, w * 0.36);
    mono(g, 19);
    g.textAlign = "left";
    g.fillStyle = "#eef4f8";
    g.fillText(`T+${d.clock[0]?.[1] ?? ""}`, 8, h - 18, w * 0.62);
    g.textAlign = "right";
    g.fillStyle = said(d, "late") === "yes" ? AMBER : GREEN;
    g.fillText(said(d, "warp"), w - 8, h - 18, w * 0.3);
  },
};
export const PAST = 60;
/** What each of them reads: it is painted again only when some of that has changed. */
const READS: Record<Show, { says: string[]; bars: string[] }> = {
  air: {
    says: ["airspeed", "stall", "altitude", "mach", "climb", "height"],
    bars: ["airspeed", "stall", "altitude"],
  },
  flight: {
    says: "speed height climb twr ap pe apIn peIn".split(" "),
    bars: ["speed", "height", "climb", "twr"],
  },
  supplies: {
    says: ["cabin", "rcs", "battery", "made", "link"],
    bars: ["cabin", "rcs", "battery", "power", "link"],
  },
  stages: { says: [], bars: [] },
  mission: { says: ["ship", "state", "late", "warp"], bars: [] },
};
function readBy(show: Show, d: Deck, past: number[]): string {
  const { says, bars } = READS[show];
  return JSON.stringify(
    [
      show,
      says.map((k) => said(d, k)),
      bars.map((k) => num(d, k)),
      show === "flight" ? d.clock : show === "mission" ? d.clock[0] : 0,
      show === "stages" ? d.stages : 0,
      show === "supplies" ? [d.tanks, past] : 0,
    ],
    // (finer than any bar shows)
    (_, v: unknown) => (typeof v === "number" ? Math.round(v * 200) / 200 : v),
  );
}

// ---- Building them -------------------------------------------------------------------------------
interface Spot {
  item: Item;
  board: string;
  m: THREE.Matrix4;
}
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const PUSH = 0.14;

interface Painted {
  g: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
}
/** What boards hand on to those that replace them in flight, so that nothing is compiled again, and nothing set or shown is lost. */
class Kit {
  /** What the screens and lit writing throw on the cabin. */
  readonly shine = new THREE.PointLight(0xa9dcc4, 0, 1.6, 1.6);
  /** How brightly the writing glows, 0..1, and how bright it is set. */
  readonly glow = uniform(1);
  level = 2;
  readonly past: number[] = [];
  constructor(/** how the swinging boards were left */ readonly swung: Swung) {}
  /** Where needles and levers stood, by what they read. */
  readonly stood = new Map<string, number>();
  /** The sheet everything flat is painted on: it only grows. */
  sheet!: HTMLCanvasElement;
  tex!: THREE.CanvasTexture;
  private ink: ReturnType<typeof texture> | null = null;
  readonly plate = new THREE.MeshStandardNodeMaterial({
    roughness: 0.62,
    metalness: 0.15,
  });
  readonly keys = new THREE.MeshBasicNodeMaterial();
  readonly hand = new THREE.MeshBasicNodeMaterial();
  readonly screens = new Map<
    string,
    Painted & { mat: THREE.MeshBasicNodeMaterial }
  >();
  room(w: number, h: number) {
    if (this.ink && this.sheet.width >= w && this.sheet.height >= h) return;
    const was = this.tex as THREE.CanvasTexture | undefined;
    const c = (this.sheet = document.createElement("canvas"));
    c.width = w;
    c.height = Math.ceil(h * (was ? 1.1 : 1));
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    was?.dispose();
    if (this.ink) {
      this.ink.value = this.tex;
      return;
    }
    const ink = (this.ink = texture(this.tex, uv()));
    const { glow } = this;
    this.plate.colorNode = ink;
    this.plate.emissiveNode = ink.rgb
      .mul(smoothstep(0.14, 0.4, ink.r.max(ink.g).max(ink.b)))
      .mul(glow)
      .mul(0.75); // only the writing is bright enough
    // Keys: dark with pale words, or lit all over with dark ones.
    const word = smoothstep(0.03, 0.18, ink.r.max(ink.g).max(ink.b));
    const lit = attribute<"vec4">("glow", "vec4");
    this.keys.colorNode = mix(
      vec3(0.016, 0.02, 0.026)
        .add(ink.rgb.mul(glow.mul(0.8).add(0.2)))
        .mul(float(1).sub(lit.x)),
      lit.xyz.mul(float(1).sub(word.mul(0.95))),
      lit.w,
    ); // (off, lit.x is how far it is dimmed)
    this.hand.colorNode = vec3(1, 0.42, 0.07).mul(glow.mul(0.6).add(0.4));
  }
  /** A display's canvas and what shows it, w × h dots. */
  screen(show: string, w: number, h: number) {
    let s = this.screens.get(show);
    if (s?.g.canvas.width === w && s.g.canvas.height === h) return s;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = texture(tex, uv()).mul(
      this.glow.mul(0.6).add(0.4).min(1.1),
    );
    s?.tex.dispose();
    s?.mat.dispose();
    this.screens.set(show, (s = { g: c.getContext("2d")!, tex, mat }));
    return s;
  }
}

export class Consoles {
  readonly kit: Kit;
  readonly group = new THREE.Group();
  /** What a ray can press. */
  readonly hits: THREE.Mesh[] = [];
  private readonly spots: Spot[] = [];
  private readonly frames = new Map<
    string,
    { o: THREE.Object3D; w: number; h: number }
  >();
  private get sheet() {
    return this.kit.sheet;
  }
  private get tex() {
    return this.kit.tex;
  }
  private get glow() {
    return this.kit.glow;
  }
  private readonly lights: THREE.BufferAttribute;
  private readonly needles: THREE.InstancedMesh;
  private readonly levers: THREE.InstancedMesh;
  private readonly knobs: THREE.InstancedMesh;
  /** Where each thing stands now (a needle 0..1, a lever 0 or 1), easing. */
  private readonly now: number[];
  private readonly want: number[];
  private readonly pushed: number[];
  private readonly rects = new Map<number, Rect>();
  private readonly shown = new Map<number, string>();
  private readonly screens: {
    it: Extract<Item, { kind: "screen" }>;
    g: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    key: string;
    /** Drawn since the flying numbers were last painted: it is in view. */
    seen: boolean;
  }[] = [];
  private readonly mounts = new Map<string, Mount>();
  /** How often a board has been turned: whoever leans in to it looks again. */
  turned = 0;
  private turn = 0;
  private pastT = 0;
  private t = 0;

  /** eye: the pilot's, in the cabin. panel: the main panel's block. sharp: dots to the metre on the sheet. hull: how far the wall is from the axis at a height. */
  constructor(
    boards: Board[],
    eye: readonly [number, number, number],
    panel: THREE.Object3D,
    trim: THREE.Material,
    metal: THREE.Material,
    sharp: number,
    hull: (y: number) => number,
    /** from the boards these replace; else a new one, turned as these say */
    from: Kit | Swung = new Map(),
  ) {
    this.kit = from instanceof Kit ? from : new Kit(from);
    const { kit } = this;
    const { shine } = kit;
    panel.updateMatrix();
    shine.position.set(0, 0.02, -0.2).applyMatrix4(panel.matrix);
    this.group.add(shine);
    type Heap = Map<THREE.Material, THREE.BufferGeometry[]>;
    const solid: Heap = new Map();
    /** Where the pieces of the board being built go: its own, if it swings. */
    let heap = solid;
    const merge = (from: Heap, to: THREE.Object3D) => {
      for (const [m, list] of from) {
        const s = new THREE.Mesh(mergeGeometries(list), m);
        s.castShadow = s.receiveShadow = true;
        to.add(s);
        for (const x of list) x.dispose();
      }
    };
    const faces: THREE.BufferGeometry[] = [];
    const keys: THREE.BufferGeometry[] = [];
    const unseen = new THREE.MeshBasicMaterial({ visible: false });
    const put = (
      g: THREE.BufferGeometry,
      m: THREE.Matrix4,
      mat: THREE.Material,
    ) => {
      const placed = counted(g).applyMatrix4(m);
      if (!heap.has(mat)) heap.set(mat, []);
      heap.get(mat)!.push(placed);
    };
    const move = (m: THREE.Matrix4, x: number, y: number, z: number) =>
      m.clone().multiply(new THREE.Matrix4().makeTranslation(-x, y, z)); // (the pilot's right is −X on a board, and toward the pilot −Z)

    // The sheet: boards and keys side by side in rows, each with a margin so that nothing bleeds.
    const pad = 4;
    const rects: Rect[] = [];
    const sizes: [number, number][] = boards.map((b) => [b.w, b.h]);
    for (const b of boards)
      for (const it of b.items) if (it.kind === "key") sizes.push([it.w, it.h]);
    const wide =
      boards.length > 1 ? Math.ceil(1.6 * sharp) : Math.ceil(0.5 * sharp);
    const order = sizes
      .map((_, i) => i)
      .sort((a, b) => sizes[b][1] - sizes[a][1]);
    let X = 0;
    let Y = 0;
    let row = 0;
    for (const i of order) {
      const w = Math.round(sizes[i][0] * sharp);
      const h = Math.round(sizes[i][1] * sharp);
      if (X + w + 2 * pad > wide) {
        X = 0;
        Y += row;
        row = 0;
      }
      rects[i] = { x: X + pad, y: Y + pad, w, h };
      X += w + 2 * pad;
      row = Math.max(row, h + 2 * pad);
    }
    kit.room(wide, Y + row);
    const g = this.sheet.getContext("2d")!;
    g.fillStyle = "#000";
    g.fillRect(0, 0, this.sheet.width, this.sheet.height);
    /** A w × h plane facing −Z, showing its part of the sheet. */
    const face = (w: number, h: number, q: Rect) => {
      const p = new THREE.PlaneGeometry(w, h).rotateY(Math.PI).toNonIndexed();
      const u = p.getAttribute("uv");
      for (let i = 0; i < u.count; i++) {
        u.setXY(
          i,
          (q.x + u.getX(i) * q.w) / this.sheet.width,
          1 - (q.y + (1 - u.getY(i)) * q.h) / this.sheet.height,
        );
      }
      return p;
    };

    let keyN = boards.length;
    boards.forEach((b, n) => {
      const o = new THREE.Object3D();
      if (b.at) {
        // Facing the eye: its −Z toward it, its +Y as near the pilot's up (−Z in the cabin) as can be.
        const back = new THREE.Vector3(-b.at[0], b.at[2], -b.at[1]);
        const z = back.clone().normalize();
        const x = new THREE.Vector3(0, 0, -1).cross(z).normalize();
        o.position.set(...eye).add(back);
        o.position.x += b.from ?? 0;
        o.quaternion.setFromRotationMatrix(
          new THREE.Matrix4().makeBasis(
            x,
            new THREE.Vector3().crossVectors(z, x),
            z,
          ),
        );
      } else {
        // (a face cut short is cut at its top)
        o.position
          .set(0, (b.h - FACE.h) / 2, -0.01765)
          .applyMatrix4(panel.matrix);
        o.quaternion.copy(panel.quaternion);
      }
      o.updateMatrix();
      this.group.add(o);
      // A swinging board is built round its own origin and hangs under it; the rest where they stand, to be merged.
      const own = b.swings && b.at ? o : null;
      const M = own ? new THREE.Matrix4() : o.matrix;
      const under = own ?? this.group;
      heap = own ? new Map() : solid;
      const q = rects[n];
      g.save();
      g.translate(q.x + q.w / 2, q.y + q.h / 2);
      g.beginPath();
      g.rect(-q.w / 2 - 2, -q.h / 2 - 2, q.w + 4, q.h + 4);
      g.clip();
      g.scale(sharp / 1000, sharp / 1000);
      paintBoard(g, b, 7 + n * 91);
      g.restore();
      if (own) {
        const flat = new THREE.Mesh(face(b.w, b.h, q), kit.plate);
        flat.receiveShadow = true;
        own.add(flat);
      } else faces.push(face(b.w, b.h, q).applyMatrix4(M));
      if (b.at) {
        this.frames.set(b.id, { o, w: b.w, h: b.h });
        put(
          b.rounded
            ? slab(outline(b.w + 0.016, b.h + 0.016, CORNER - 0.001), 0.034)
            : roundBox(b.w + 0.016, b.h + 0.016, 0.034, 2, 0.006),
          move(M, 0, 0, 0.0185),
          trim,
        );
        // A raised rim, screws, a hood against the sun, and rails to hold on to.
        if (b.rounded) {
          const rim = outline(b.w + 0.018, b.h + 0.018, CORNER);
          rim.holes.push(outline(b.w - 0.001, b.h - 0.001, CORNER - 0.009));
          put(slab(rim, 0.014), move(M, 0, 0, 0), trim);
        }
        if (b.hinged) {
          for (const k of [-1, 1]) {
            put(
              new THREE.CylinderGeometry(0.005, 0.005, 0.04, 10).rotateZ(
                Math.PI / 2,
              ),
              move(M, k * b.w * 0.3, -(b.h / 2 + 0.009), -0.004),
              metal,
            );
          }
        }
        for (const k of [-1, 1]) {
          if (!b.rounded) {
            put(
              roundBox(0.009, b.h + 0.018, 0.014, 1, 0.003),
              move(M, k * (b.w / 2 + 0.004), 0, 0),
              trim,
            );
            put(
              roundBox(b.w + 0.018, 0.009, 0.014, 1, 0.003),
              move(M, 0, k * (b.h / 2 + 0.004), 0),
              trim,
            );
          }
          for (const j of b.rounded ? [-1] : [-1, 1]) {
            put(
              new THREE.CylinderGeometry(0.0035, 0.0035, 0.002, 12).rotateX(
                Math.PI / 2,
              ),
              move(M, k * (b.w / 2 - 0.0075), j * (b.h / 2 - 0.0075), -0.001),
              metal,
            );
          }
        }
        if (b.hood) {
          put(
            roundBox(b.w + 0.04, 0.012, 0.085, 2, 0.005),
            move(M, 0, b.h / 2 + 0.013, -0.026),
            trim,
          );
        }
        // Held to the wall behind it by two arms, with its cables hanging between. A swinging one by one stout arm,
        // which ends at a ball; the neck from the ball to the board turns with it.
        if (own) {
          put(
            new THREE.CylinderGeometry(0.011, 0.011, NECK - 0.035, 10).rotateX(
              Math.PI / 2,
            ),
            move(M, 0, 0, (NECK + 0.035) / 2),
            metal,
          );
        }
        const out = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(o.quaternion);
        const side = new THREE.Vector3(1, 0, 0).applyQuaternion(o.quaternion);
        const none = new THREE.Matrix4();
        const toWall = (p: THREE.Vector3, d: THREE.Vector3) => {
          const e = p.clone().addScaledVector(d, 0.02);
          for (
            let i = 0;
            i < 80 && Math.hypot(e.x, e.z) < hull(e.y) - 0.015 && e.y < 2.6;
            i++
          ) {
            e.addScaledVector(d, 0.025);
          }
          return e;
        };
        const mine = heap;
        heap = solid;
        if (own) {
          const joint = o.position.clone().addScaledVector(out, NECK);
          this.mounts.set(b.id, {
            o,
            q: o.quaternion.clone(),
            joint,
            w: b.w,
            h: b.h,
            lim: b.swings!,
            at: "0,0",
          });
          const to = toWall(joint, out);
          put(
            new THREE.TubeGeometry(
              new THREE.LineCurve3(joint, to),
              1,
              0.018,
              10,
            ),
            none,
            metal,
          );
          put(
            new THREE.SphereGeometry(0.023, 16, 12),
            new THREE.Matrix4().setPosition(joint),
            metal,
          );
          for (const j of [-1, 1]) {
            const c2 = to.clone().addScaledVector(up, -0.05);
            const c0 = joint.clone().addScaledVector(up, -0.02);
            put(
              new THREE.TubeGeometry(
                new THREE.CatmullRomCurve3([
                  c0.clone().addScaledVector(side, j * 0.012),
                  c0
                    .clone()
                    .lerp(c2, 0.5)
                    .addScaledVector(up, -0.035)
                    .addScaledVector(side, j * 0.016),
                  c2,
                ]),
                12,
                0.0042,
                6,
              ),
              none,
              trim,
            );
          }
        }
        for (const k of b.flush || own ? [] : [-1, 1]) {
          const from = o.position
            .clone()
            .addScaledVector(side, k * b.w * 0.3)
            .addScaledVector(out, 0.03);
          const to = toWall(from, out.clone().addScaledVector(side, k * 0.15));
          put(
            new THREE.TubeGeometry(new THREE.LineCurve3(from, to), 1, 0.011, 8),
            none,
            metal,
          );
          const c0 = from.clone().addScaledVector(up, -0.03);
          const c2 = to.clone().addScaledVector(up, -0.05);
          const c1 = c0.clone().lerp(c2, 0.5).addScaledVector(up, -0.03);
          for (const j of [0, 1]) {
            put(
              new THREE.TubeGeometry(
                new THREE.CatmullRomCurve3([
                  c0.clone().addScaledVector(side, j * 0.018),
                  c1.clone().addScaledVector(up, -j * 0.015),
                  c2,
                ]),
                12,
                0.0042,
                6,
              ),
              none,
              trim,
            );
          }
        }
        heap = mine;
        if (b.rails) {
          const x = (b.w / 2 + 0.018) * Math.sign(b.at[0]);
          put(
            new THREE.CylinderGeometry(0.0065, 0.0065, b.h * 0.72, 12),
            move(M, x, 0, -0.03),
            metal,
          );
          for (const j of [-1, 1]) {
            put(
              new THREE.CylinderGeometry(0.005, 0.005, 0.036, 8).rotateX(
                Math.PI / 2,
              ),
              move(M, x, j * b.h * 0.34, -0.013),
              metal,
            );
          }
        }
        const bare = new THREE.Mesh(
          new THREE.PlaneGeometry(b.w, b.h).rotateY(Math.PI),
          unseen,
        );
        bare.applyMatrix4(M);
        bare.userData.press = (): DeckPress => ({ on: "board", board: b.id });
        under.add(bare);
        this.hits.push(bare);
      }
      for (const it of b.items) {
        if (it.kind === "frame") continue;
        const m = move(M, it.x, it.y, 0);
        const i = this.spots.push({ item: it, board: b.id, m }) - 1;
        if (it.kind === "key") {
          const at = rects[keyN++];
          this.rects.set(i, at);
          this.ink(i, it.label);
          const p = face(it.w, it.h, at).applyMatrix4(move(m, 0, 0, -0.0062));
          const n4 = p.getAttribute("position").count;
          p.setAttribute(
            "glow",
            new THREE.Float32BufferAttribute(new Float32Array(n4 * 4), 4),
          );
          keys.push(p);
          put(
            roundBox(it.w + 0.003, it.h + 0.003, 0.007, 1, 0.0015),
            move(m, 0, 0, -0.0025),
            trim,
          );
        } else if (it.kind === "dial") {
          put(
            new THREE.TorusGeometry(it.r + 0.001, 0.0028, 8, 40),
            move(m, 0, 0, -0.001),
            metal,
          );
          put(
            new THREE.CylinderGeometry(0.0045, 0.0045, 0.004, 16).rotateX(
              Math.PI / 2,
            ),
            move(m, 0, 0, -0.004),
            metal,
          );
        } else if (it.kind === "toggle") {
          put(
            new THREE.CylinderGeometry(0.0085, 0.0095, 0.005, 6).rotateX(
              Math.PI / 2,
            ),
            move(m, 0, 0, -0.002),
            metal,
          );
          if (it.guard) {
            for (const k of [-1, 1]) {
              put(
                new THREE.TorusGeometry(0.02, 0.0018, 6, 16, Math.PI)
                  .rotateZ(-Math.PI / 2)
                  .rotateY(Math.PI / 2),
                move(m, k * 0.0135, 0, 0),
                metal,
              );
            }
          }
          // Its little lamp, unlettered: a key with nothing on it.
          const lamp = new THREE.CircleGeometry(0.0028, 12)
            .rotateY(Math.PI)
            .toNonIndexed()
            .applyMatrix4(move(m, it.guard ? 0.0205 : 0.015, 0, -0.0012));
          const c = lamp.getAttribute("position").count;
          const u = lamp.getAttribute("uv");
          for (let k = 0; k < c; k++)
            u.setXY(k, 0.5 / this.sheet.width, 1 - 0.5 / this.sheet.height);
          lamp.setAttribute(
            "glow",
            new THREE.Float32BufferAttribute(new Float32Array(c * 4), 4),
          );
          keys.push(lamp);
        } else if (it.kind === "screen") {
          const k = Math.max(1600, Math.min(2400, sharp));
          const {
            g: on,
            tex,
            mat,
          } = kit.screen(it.show, Math.round(it.w * k), Math.round(it.h * k));
          const s = new THREE.Mesh(
            new THREE.PlaneGeometry(it.w, it.h).rotateY(Math.PI),
            mat,
          );
          s.applyMatrix4(move(m, 0, 0, -0.0035));
          under.add(s);
          put(roundBox(it.w + 0.01, it.h + 0.01, 0.006, 1, 0.002), m, trim);
          const shown = { it, g: on, tex, key: "", seen: true };
          s.onBeforeRender = () => {
            shown.seen = true;
          };
          this.screens.push(shown);
        }
        if ("act" in it && it.act) {
          const [w, h] = it.kind === "key" ? [it.w, it.h] : [0.05, 0.06];
          const hit = new THREE.Mesh(
            new THREE.BoxGeometry(w + 0.004, h + 0.004, 0.02),
            unseen,
          );
          hit.applyMatrix4(move(m, 0, 0, -0.01));
          hit.userData.press = (): DeckPress => ({
            on: "deck",
            i,
            board: b.id,
          });
          under.add(hit);
          this.hits.push(hit);
        }
      }
      if (own) merge(heap, own);
    });
    this.hang();
    this.now = this.spots.map(
      ({ item }) =>
        ("read" in item &&
          item.kind !== "key" &&
          item.read &&
          kit.stood.get(item.read)) ||
        0,
    );
    this.want = this.spots.map(() => 0);
    this.pushed = this.spots.map(() => 0);

    merge(solid, this.group);
    const faceMesh = new THREE.Mesh(mergeGeometries(faces), kit.plate);
    faceMesh.receiveShadow = true;
    this.group.add(faceMesh);
    const lamps = keys.length ? mergeGeometries(keys) : null;
    if (lamps) {
      const m = new THREE.Mesh(lamps, kit.keys);
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.lights = (lamps?.getAttribute("glow") ??
      new THREE.Float32BufferAttribute([], 4)) as THREE.BufferAttribute;
    this.lights.setUsage(THREE.DynamicDrawUsage);

    const many = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      kind: Item["kind"],
    ) => {
      const n = this.spots.filter((s) => s.item.kind === kind).length;
      // (room for 64 at a time: the shaders are written for the room, so a switch staged away builds none anew)
      const room = 64 * Math.ceil(Math.max(1, n) / 64);
      const m = new THREE.InstancedMesh(geo, mat, room);
      m.count = n;
      m.visible = n > 0;
      m.castShadow = kind !== "dial";
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    // (a needle 1 long, and as wide as its dial wants: scaled with it)
    this.needles = many(
      mergeGeometries([
        new THREE.BoxGeometry(0.05, 1, 0.02).translate(0, 0.42, 0),
        new THREE.BoxGeometry(0.1, 0.2, 0.02).translate(0, -0.12, 0),
      ]),
      kit.hand,
      "dial",
    );
    this.levers = many(
      mergeGeometries([
        new THREE.CylinderGeometry(0.0036, 0.0024, 0.021, 10).translate(
          0,
          0.0105,
          0,
        ),
        new THREE.SphereGeometry(0.0038, 10, 8).translate(0, 0.021, 0),
      ]),
      metal,
      "toggle",
    );
    this.knobs = many(
      mergeGeometries([
        new THREE.CylinderGeometry(0.014, 0.0155, 0.014, 20)
          .rotateX(Math.PI / 2)
          .translate(0, 0, -0.007)
          .toNonIndexed(),
        new THREE.BoxGeometry(0.003, 0.014, 0.004)
          .translate(0, 0.006, -0.015)
          .toNonIndexed(),
      ]),
      metal,
      "knob",
    );
    this.tex.needsUpdate = true;
    this.pose();
  }

  /** Write on a key. */
  private ink(i: number, text: string) {
    if (this.shown.get(i) === text) return false;
    this.shown.set(i, text);
    const q = this.rects.get(i)!;
    const it = this.spots[i].item as Extract<Item, { kind: "key" }>;
    const g = this.sheet.getContext("2d")!;
    const big = it.k ?? 1;
    const k = (q.w / (it.w * 1000)) * big;
    const w = (it.w * 1000 + 2) / big;
    const h = (it.h * 1000 + 2) / big;
    g.save();
    g.translate(q.x + q.w / 2, q.y + q.h / 2);
    g.scale(k, k);
    if (it.face) {
      // (an action button says its number and then the player's own name for it, if it has one)
      const name =
        it.face.badge === undefined ? text : text.replace(/^\d+ ?/, "");
      const face: Face = name ? it.face : { lay: "big" };
      paintFace(g, w, h, name || text, it.tint ?? INK, face);
    } else paintKey(g, w, h, text, it.tint);
    g.restore();
    return true;
  }

  /** Taken down for others, which get the kit. trim, metal: the cabin's. */
  handOver(trim: THREE.Material, metal: THREE.Material): Kit {
    const { kit } = this;
    const kept = new Set<THREE.Material>([
      trim,
      metal,
      kit.plate,
      kit.keys,
      kit.hand,
      ...[...kit.screens.values()].map((x) => x.mat),
    ]);
    this.spots.forEach(({ item: it }, i) => {
      if (it.kind === "dial" || it.kind === "toggle" || it.kind === "knob")
        kit.stood.set(it.read, this.now[i]);
    });
    kit.shine.removeFromParent();
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const x of [m.material].flat()) if (!kept.has(x)) x.dispose();
    });
    freeObjects(this.group); // (later: the new ones must be drawn first, or their shaders go with these)
    return kit;
  }
  /** Off the graphics chip while nobody is inside: what is painted stays painted, and the next draw sends it there again. */
  release() {
    this.tex.dispose();
    for (const c of this.kit.screens.values()) c.tex.dispose();
  }
  /** For good. */
  dispose() {
    this.release();
    for (const m of [this.needles, this.levers, this.knobs]) m.dispose();
  }

  /** Stand the swinging boards as they were left. */
  private hang() {
    for (const [id, m] of this.mounts) {
      const [y, p] = this.kit.swung.get(id) ?? [0, 0];
      const yaw = within(y, m.lim.yaw);
      const pitch = within(p, m.lim.pitch);
      if (m.at === `${yaw},${pitch}`) continue;
      m.at = `${yaw},${pitch}`;
      m.o.quaternion.copy(turnedBy(m.q, yaw, pitch));
      m.o.position
        .set(0, 0, -NECK)
        .applyQuaternion(m.o.quaternion)
        .add(m.joint);
      m.o.updateMatrix();
      m.o.updateMatrixWorld(true);
      this.turned++;
    }
  }
  /**
   * Take hold of a swinging board by the point p on it (world). to: where that point should be now; the board turns about
   * its joint to bring it there as nearly as it can.
   */
  private holding(id: string, p: THREE.Vector3) {
    const m = this.mounts.get(id)!;
    const held = m.o.worldToLocal(p.clone());
    const arm = held
      .clone()
      .sub(new THREE.Vector3(0, 0, NECK))
      .normalize();
    let [yaw, pitch] = m.at.split(",").map(Number);
    return {
      at: () => m.o.localToWorld(held.clone()),
      to: (target: THREE.Vector3) => {
        const want = this.group
          .worldToLocal(target.clone())
          .sub(m.joint)
          .normalize();
        const off = (y: number, x: number) =>
          arm
            .clone()
            .applyQuaternion(turnedBy(m.q, y, x))
            .sub(want);
        // (least squares, a little damped: a grip that says nothing about an angle leaves it)
        for (let i = 0; i < 8; i++) {
          const e = off(yaw, pitch);
          const a = off(yaw + 0.1, pitch)
            .sub(e)
            .divideScalar(0.1 * RAD);
          const b = off(yaw, pitch + 0.1)
            .sub(e)
            .divideScalar(0.1 * RAD);
          const aa = a.dot(a) + 0.002;
          const bb = b.dot(b) + 0.002;
          const ab = a.dot(b);
          const det = aa * bb - ab * ab;
          const [ea, eb] = [a.dot(e), b.dot(e)];
          yaw = within(yaw - (bb * ea - ab * eb) / det / RAD, m.lim.yaw);
          pitch = within(pitch - (aa * eb - ab * ea) / det / RAD, m.lim.pitch);
        }
        const rest = Math.hypot(yaw, pitch) < DETENT;
        const tenth = (v: number) => (rest ? 0 : Math.round(v * 10) / 10);
        this.kit.swung.set(id, [tenth(yaw), tenth(pitch)]);
        this.hang();
      },
    };
  }
  /** The swinging board a ray meets first, to be dragged: what to call with the ray as it moves. */
  take(ray: THREE.Raycaster) {
    let first: { far: number; id: string; p: THREE.Vector3 } | null = null;
    for (const [id, m] of this.mounts) {
      const hit = ray.intersectObject(m.o, true)[0];
      if (hit && (!first || hit.distance < first.far))
        first = { far: hit.distance, id, p: hit.point.clone() };
    }
    if (!first) return null;
    const grip = this.holding(first.id, first.p);
    const joint = () =>
      this.group.localToWorld(this.mounts.get(first.id)!.joint.clone());
    // (round the joint, as far out as where it was taken: the point stays under the pointer)
    const ball = new THREE.Sphere(joint(), first.p.distanceTo(joint()));
    return {
      far: first.far,
      id: first.id,
      move: ({ ray }: THREE.Raycaster) => {
        ball.center.copy(joint());
        const at =
          ray.intersectSphere(ball, new THREE.Vector3()) ??
          ray.closestPointToPoint(ball.center, new THREE.Vector3());
        grip.to(at);
      },
    };
  }
  /** For a hand (world): the swinging board nearest its palm, how far its rim, hood or back is, and how to take it. */
  reach(hand: THREE.Matrix4): [number, () => Hold] | null {
    const palm = palmOf(hand);
    let near: [number, () => Hold] | null = null;
    for (const [id, m] of this.mounts) {
      const p = m.o.worldToLocal(palm.clone());
      const [w, h] = [m.w / 2, m.h / 2];
      // (before the screen is a finger's business, not a grip's)
      if (p.z < 0 && Math.abs(p.x) < w - 0.03 && Math.abs(p.y) < h - 0.03)
        continue;
      const hood = p.y > h - 0.01;
      const on = m.o.localToWorld(
        new THREE.Vector3(
          within(p.x, [-w, w]),
          within(p.y, [-h, h + 0.019]),
          within(p.z, [hood ? -0.068 : 0, 0.035]),
        ),
      );
      const far = on.distanceTo(palm);
      if (near && near[0] <= far) continue;
      near = [
        far,
        () => {
          const grip = this.holding(id, on);
          // (in the cabin's own axes, which go round with the ship)
          const off = this.group
            .worldToLocal(on.clone())
            .sub(this.group.worldToLocal(palm.clone()));
          return {
            at: grip.at,
            move: (h) =>
              grip.to(
                this.group.localToWorld(
                  this.group.worldToLocal(palmOf(h)).add(off),
                ),
              ),
            drop() {},
          };
        },
      ];
    }
    return near;
  }
  /** Where a board is. */
  place(id: string) {
    return this.frames.get(id)?.o;
  }
  /** A board to lean in to: its middle, which way is up, and its size. */
  view(id: string) {
    const f = this.frames.get(id);
    return (
      f && {
        at: f.o.getWorldPosition(new THREE.Vector3()),
        up: new THREE.Vector3(0, 1, 0).applyQuaternion(
          f.o.getWorldQuaternion(new THREE.Quaternion()),
        ),
        w: f.w + 0.03,
        h: f.h + 0.03,
      }
    );
  }
  /** Each board, how far across and up it is, and how it stands in these axes. */
  boardsIn(axes: THREE.Object3D) {
    const back = axes.matrixWorld.clone().invert();
    return this.ids().map((id) => ({
      ...this.view(id)!,
      at: back.clone().multiply(this.place(id)!.matrixWorld),
    }));
  }
  ids() {
    return [...this.frames.keys()];
  }

  press(i: number): Act | null {
    const it = this.spots[i].item;
    this.pushed[i] = PUSH;
    if (it.kind === "knob" && it.act === "glow") {
      this.kit.level = (this.kit.level + 1) % 4;
      return "glow";
    }
    return "act" in it ? (it.act ?? null) : null;
  }

  /** dead: no electricity, so nothing is lit and the needles lie down. */
  update(dt: number, deck: () => Deck, dead: boolean) {
    this.kit.shine.intensity = dead ? 0 : 0.05;
    this.hang(); // (somebody else may have turned one)
    if (!this.spots.length) {
      this.glow.value = dead ? 0 : 1;
      return;
    }
    const on = dead ? 0 : [0.12, 0.4, 0.8, 1.2][this.kit.level];
    this.glow.value += (on - this.glow.value) * (1 - Math.exp(-dt * 9));
    this.t -= dt;
    const flash = this.pushed.some((p) => p > 0);
    for (let i = 0; i < this.pushed.length; i++)
      this.pushed[i] = Math.max(0, this.pushed[i] - dt);
    if (this.t <= 0 || flash) {
      this.t = 0.1;
      this.read(deck(), dead);
    }
    let moved = false;
    const k = 1 - Math.exp(-dt * 12);
    for (let i = 0; i < this.now.length; i++) {
      const d = this.want[i] - this.now[i];
      if (Math.abs(d) > 5e-4) {
        this.now[i] += d * k;
        moved = true;
      }
    }
    if (moved) this.pose();
  }

  /** The deck as last read. */
  private last: Deck | null = null;
  private flown: unknown = null;
  /** The numbers flown by, more often than the boards are read: the needles that show them, and the display with them if it is in view. */
  flies(now: () => Pick<Deck, "num" | "text">) {
    const d = this.last;
    if (!d) return;
    const f = now();
    // (as fine as the bars under the numbers are)
    const key = [f.text, Object.values(f.num).map((v) => Math.round(v * 56))];
    if (alike(key, this.flown)) return;
    this.flown = key;
    Object.assign(d.num, f.num);
    Object.assign(d.text, f.text);
    this.spots.forEach(({ item: it }, i) => {
      if (it.kind === "dial" && it.read in f.num)
        this.want[i] = num(d, it.read);
    });
    for (const s of this.screens) {
      if (!s.seen || (s.it.show !== "flight" && s.it.show !== "air")) continue;
      s.seen = false;
      this.show(s, d, false);
    }
  }

  private read(d: Deck, dead: boolean) {
    this.last = dead ? null : d;
    let at = 0;
    let wrote = false;
    let changed = false;
    const c = new THREE.Color();
    const light = (n: number, color: string, a: number, dim = 0) => {
      if (a) c.set(color);
      else c.setRGB(dim, dim, dim);
      const k = !a ? 1 : 0.55 + 0.45 * Math.min(1, this.glow.value);
      for (let j = 0; j < n; j++, at++) {
        if (
          this.lights.getX(at) !== Math.fround(c.r * k) ||
          this.lights.getY(at) !== Math.fround(c.g * k) ||
          this.lights.getW(at) !== a
        ) {
          this.lights.setXYZW(at, c.r * k, c.g * k, c.b * k, a);
          changed = true;
        }
      }
    };
    this.spots.forEach(({ item: it }, i) => {
      const read = "read" in it && it.read ? it.read : "";
      const state = dead ? null : (d.lit[read] ?? null);
      if (it.kind === "key") {
        if (it.text) wrote = this.ink(i, d.text[it.text] ?? it.label) || wrote;
        // Mission Control is talking about it: it blinks.
        const does = (it.act ?? "").replace(/^sas:/, "");
        const told = beckons(SAID[does] ?? does);
        const hot = this.pushed[i] > 0 || told;
        light(
          6,
          told ? AMBER : hot ? INK : (it.color ?? GREEN),
          (state || hot) && !dead ? 1 : 0,
          it.act && read && state === null ? 0.7 : 0,
        ); // (dim: the ship has none)
      } else if (it.kind === "toggle") {
        this.want[i] = d.lit[read] == null ? 0.5 : d.lit[read] ? 1 : 0; // (halfway: the ship has none)
        light(36, state ? GREEN : AMBER, state === null ? 0 : 1);
      } else if (it.kind === "dial")
        this.want[i] = dead ? 0 : Math.max(0, Math.min(1, d.num[read] ?? 0));
      else if (it.kind === "knob")
        this.want[i] = d.num[read] ?? this.kit.level / 3; // (the screens' light: the boards' own)
    });
    if (changed) this.lights.needsUpdate = true;
    if (wrote) this.tex.needsUpdate = true;
    if (d.num.power !== undefined && (this.pastT += 1) >= 5) {
      this.pastT = 0;
      this.kit.past.push(num(d, "power"));
      if (this.kit.past.length > PAST) this.kit.past.shift();
    }
    // One display a turn, so each is painted about three times a second and never two in a frame.
    const n = this.screens.length;
    if (n) this.show(this.screens[this.turn++ % n], d, dead);
  }

  private show(s: Consoles["screens"][number], d: Deck, dead: boolean) {
    // Mission Control is talking about it: a frame round it. (It is painted too seldom to blink.)
    const told = !dead && pointed.has(`screen:${s.it.show}` as Pointed);
    const show =
      s.it.show === "air" && said(d, "mach") === "--" ? "flight" : s.it.show;
    const key = dead ? "" : `${readBy(show, d, this.kit.past)}${told}`;
    if (key === s.key) return;
    s.key = key;
    const { g, it } = s;
    const k = g.canvas.width / (it.w * 1000);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#05080b";
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    // (painted at the size it has in the widest cabin, whatever its own)
    const W = it.show === "flight" || it.show === "air" ? it.w * 1000 : 222;
    const z = (k * it.w * 1000) / W;
    g.scale(z, z);
    if (!dead) {
      SHOWS[show](g, W, (it.h * 1000 * W) / (it.w * 1000), d, this.kit.past);
    }
    if (told) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      const wide = 5 * k;
      g.strokeStyle = AMBER;
      g.lineWidth = wide;
      const { width, height } = g.canvas;
      g.strokeRect(wide / 2, wide / 2, width - wide, height - wide);
    }
    s.tex.needsUpdate = true;
  }

  private pose() {
    let dial = 0;
    let lever = 0;
    let knob = 0;
    const turn = new THREE.Matrix4();
    const grow = new THREE.Matrix4();
    this.spots.forEach(({ item: it, m }, i) => {
      if (it.kind === "dial") {
        this.needles.setMatrixAt(
          dial++,
          m
            .clone()
            .multiply(turn.makeTranslation(0, 0, -0.0035))
            .multiply(
              new THREE.Matrix4().makeRotationZ((2 * this.now[i] - 1) * SWEEP),
            )
            .multiply(grow.makeScale(it.r * 0.8, it.r * 0.8, it.r * 0.8)),
        );
      } else if (it.kind === "toggle") {
        this.levers.setMatrixAt(
          lever++,
          m
            .clone()
            .multiply(turn.makeTranslation(0, 0, -0.003))
            .multiply(
              new THREE.Matrix4().makeRotationX(
                -Math.PI / 2 + (this.now[i] - 0.5) * 1.1,
              ),
            ),
        );
      } else if (it.kind === "knob") {
        this.knobs.setMatrixAt(
          knob++,
          m
            .clone()
            .multiply(turn.makeRotationZ((2 * this.now[i] - 1) * SWEEP * 0.8)),
        );
      }
    });
    for (const x of [this.needles, this.levers, this.knobs])
      x.instanceMatrix.needsUpdate = true;
  }
}
