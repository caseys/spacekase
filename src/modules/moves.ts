import type { PartModule } from "./types";

interface Settings {
  label: string;
  seconds: number;
  startOpen: boolean;
  group: string;
  /** Which module of the pack it came from this is ("ModuleAnimateGeneric#1": the second of that name), so imported action buttons find it. */
  from: string;
}
interface State {
  open: boolean;
  at: number;
  seconds: number;
} // at: 0 closed .. 1 open

/** How many of these a part may have: move1 plays the clip "move1", and so on. */
export const MOVES = 4;
/** And how many that turn round while on: loop1, loop2. */
export const LOOPS = 2;

/**
 * Another piece of a part that opens and closes by itself (a cover, a second door, a light shade), when `deploy` is taken by the
 * part's main one. Motion and pose are data (src/modules/steady.ts); the clip is the one called as the module is.
 */
const move = (clip: string): PartModule<Settings, State> => ({
  settings: {
    label: "Open",
    seconds: 2,
    startOpen: false,
    group: "",
    from: "",
  },
  check: (d) => (d.seconds > 0 ? undefined : "seconds must be more than 0"),
  state: (d) => ({
    open: d.startOpen,
    at: d.startOpen ? 1 : 0,
    seconds: d.seconds,
  }),
  launch: (d, s) => {
    s.seconds = d.seconds;
  },
  about: (d) => `${d.label}: opens and closes, in ${d.seconds} s`,
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.open,
      run: (_, s, __, on) => {
        s.open = on;
      },
    },
  },
  readouts: (_, s) =>
    s.at > 0 && s.at < 1
      ? [
          `${s.open ? "Opening" : "Closing"} ${Math.round((s.open ? s.at : 1 - s.at) * 100)}%`,
        ]
      : [],
  steady: {
    motions: [
      {
        move: "at",
        while: { open: true },
        seconds: { base: 0, by: "seconds", per: 1 },
      },
    ],
    poses: [{ clip, from: "at", lo: 0, hi: 1 }],
  },
});

export const MOVE_MODULES: Record<string, PartModule> = Object.fromEntries(
  Array.from({ length: MOVES }, (_, i) => [
    `move${i + 1}`,
    move(`move${i + 1}`),
  ]),
);

interface LoopState {
  on: boolean;
  turn: number;
  /** Turns a second. */
  speed: number;
}

/** A piece that turns round and round while it is on (a radar, a fan, a hab ring): the clip "loopN" is one turn, `seconds` long. */
const loop = (clip: string): PartModule<Settings, LoopState> => ({
  settings: {
    label: "Run",
    seconds: 4,
    startOpen: false,
    group: "",
    from: "",
  },
  check: (d) => (d.seconds > 0 ? undefined : "seconds must be more than 0"),
  state: (d) => ({ on: d.startOpen, turn: 0, speed: 1 / d.seconds }),
  launch: (d, s) => {
    s.speed = 1 / d.seconds;
  },
  about: (d) => `${d.label}: turns once in ${d.seconds} s`,
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.on,
      run: (_, s, __, on) => {
        s.on = on;
      },
    },
  },
  steady: {
    motions: [
      { spin: "turn", when: [{ on: true }], turns: 1, by: "speed", most: 0.1 },
    ],
    poses: [{ clip, from: "turn", lo: 0, hi: 1 }],
  },
});

Object.assign(
  MOVE_MODULES,
  Object.fromEntries(
    Array.from({ length: LOOPS }, (_, i) => [
      `loop${i + 1}`,
      loop(`loop${i + 1}`),
    ]),
  ),
);

/** The module of a part that opens its antenna: its "deploy", unless the part's file says another. */
export const gateOfAntenna = (modules: Record<string, any> | undefined) =>
  String(modules?.["comms.antenna"]?.gate || "deploy");
