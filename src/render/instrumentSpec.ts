/**
 * The instruments of a cabin that came with a part: what of its model moves, lights up, says something or can be pressed, and
 * by which numbers (formula.ts). It is kept in the cabin's own .glb, as `live` in its scene's extras, and works for any model:
 * a piece is found by the node `prop <number>` it is under and its own name.
 */
export type On = [prop: number, piece: string];
export type Color = [number, number, number];
export type Three = [number, number, number];

/** A number between two others, and what it does to a piece. */
export interface Show {
  on: On;
  /** What it goes by, and its two ends: formulas. */
  by: string;
  from: string;
  to: string;
  /** It is one or the other: the second while it is within these, of the way from one end to the other. */
  step?: [number, number];
  /** While it is on: so many times a second on and off. */ flash?: number;
  /** How fast it may go from one to the other: of the whole way, a second. */ rate?: number;
  /** What it glows like, 0..1 as on a screen. */ glow?: [Color, Color];
  /** Metres in the model's axes, degrees round them, and times its size: beside how the model has it. */
  move?: [Three, Three];
  turn?: [Three, Three];
  size?: [Three, Three];
  /** Its picture moves across it. */ slide?: [
    [number, number],
    [number, number],
  ];
  /** One of `clips`. */ clip?: string;
}
/** The model's own movement, from its start to its end: how each piece stands on the way, evenly. */
export interface Clip {
  piece: string;
  at?: number[];
  turn?: number[];
  size?: number[];
  glow?: number[];
}
export interface Label {
  on: On;
  /** With {0}, {1:0.0} for the values (textFormat.ts), [b], [i] and [#rrggbbaa] in it. */
  text: string;
  values?: string[];
  /** The height of a line, m in the piece's axes. */ size: number;
  spacing?: number;
  /** Where it stands from its place: 0 left or top, 0.5 middle, 1 right or bottom. */
  anchor: [number, number];
  align: "left" | "center" | "right";
  offset?: [number, number];
  /** Above zero, zero and below: the color by the sign of `by`. */
  colors?: [Color, Color, Color];
  by?: string;
  flash?: number;
}
/** Something to press. */
export interface Press {
  on: On[];
  /** What the game does (cockpitPages.ts, Act); none: it is only a switch. */ act?: string;
  /** The switch stays as it was put, under this name: `kept.<name>`. */ keep?: string;
  /** It springs back. */ springs?: boolean;
  /** Whether it is on; else it goes by keep. */ is?: string;
  /** Which can be pressed only while this is true. */ when?: string;
  first?: boolean;
  /** Only one of these is on at a time. */ group?: string;
  clip?: string;
  /** Times the clip's speed; and it stands the other way round. */ speed?: number;
  back?: boolean;
  /** Not on or off but a number: by how much, between what, and whether it goes round. */
  step?: {
    by: number;
    min: number;
    max: number;
    round: boolean;
    first: number;
  };
}
export interface Page {
  name: string;
  /** The button that calls it up, on the same prop; pages that share one take turns. */ button?: string;
  text: string[];
  /** For each line. */ values: (string[] | undefined)[];
  /** One of `pictures`, behind the text. */ back?: string;
  first?: boolean;
  /** One of our own pages is painted under the text. */ ours?: string;
  /** One of the ship's cameras shows under the text: along the docking port, or the ship from outside. */
  camera?: "dock" | "out";
}
export interface Glass {
  on: On;
  /** Letters across and lines, and the picture's size, px. */
  cols: number;
  rows: number;
  w: number;
  h: number;
  /** Of `pictures`: the letters, 16 × 32 px each, in the order of `order`. */
  fonts: string[];
  order: string;
  lw: number;
  lh: number;
  pages: Page[];
}
export interface Live {
  /** Numbers worked out from others, by name. */ defs: Record<string, string>;
  shows: Show[];
  clips: Record<string, { seconds: number; pieces: Clip[] }>;
  labels: Label[];
  presses: Press[];
  screens: Glass[];
  pictures: Record<string, string>;
}
