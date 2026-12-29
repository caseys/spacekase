import type { GroundMap, GroundWork } from "./groundMap";
import type { MapOverlay } from "./mapOverlay";
import type { Levels } from "../sim/faults";
import type { Elements } from "../sim/kepler";
import type { Quat, Vec3 } from "../sim/vec";
import { norm, qRotate } from "../sim/vec";
import { fmtDist, fmtTime, type Readout } from "../ui/hud";
import type { Power } from "../ui/nextStep";
import type { Setting } from "../ui/quickSettings";
import type { Deck, Gear } from "./consoles";
import { DOCK_VIEW } from "./dockCamera";
import { glitch, lookKey, STEADY } from "./glitch";
import { environPage, type AroundNow } from "./environPage";
import { alarmsPage } from "./alarmsPage";
import type { AlarmBoard } from "../sim/alarm";
import { gaugesPage, type AirNow } from "./gauges";
import { orbitPage, type MateNow } from "./orbitPage";
import { shipPage, type VesselNow } from "./shipPage";
import { mapPage, scanPage, type GroundNow, type MapNow } from "./cockpitMap";
import {
  planPage,
  targetsPage,
  type Aimable,
  type PlanDo,
  type PlanShown,
} from "./planPage";

/**
 * What the cockpit's screens show. A page is painted on a canvas of
 * W × H units, 3.2 to the millimetre, so that it can be read at arm's length in a headset: no letters
 * under 26 (8 mm), lists about 32, the main figures 44 and up. The strip at the foot names the keys.
 */
export type Switch =
  "lights" | "sas" | "pro" | "retro" | "rcs" | "gear" | "brake" | "stage";
/** What the panel asks of the game. 'more', 'camera': kept within the screen. 'mod': the mod has done it. 'page', 'cover': only the panel itself changed. */
export type Act =
  | Switch
  | "page"
  | "cover"
  | "slower"
  | "faster"
  | "speed"
  | "warpAp"
  | "warpPe"
  | "aim"
  | "auto"
  | "warpBurn"
  | /** the PLAN page, with the MAP beside it */ "plan"
  | "targets"
  | "more"
  | "camera"
  | "point"
  | "next"
  | "dock"
  | "mod"
  | "seat"
  | "eva"
  | "settings"
  | "voice"
  | "volume"
  | "squelch"
  | "warp1"
  | "recover"
  | "leave"
  | "panels"
  | "chutes"
  | "antennas"
  | "sink"
  | "stopSpin"
  | "glow"
  | `sas:${string}`
  | /** plan that burn, or drop it again */ `preset:${"circ-ap" | "circ-pe"}`
  | `button:${number}`
  | `engine:${number}`;
export interface OrbitNow {
  body: string;
  radius: number;
  /** top of the air, m */ air: number;
  el: Elements;
  toAp: number;
  toPe: number;
  /** rad */ tilt: number;
}
export interface BurnNow {
  name: string;
  state: "ready" | "burning" | "missed" | "unreachable";
  /** Until the engine is to be lit, s (below 0: since). dv: still to burn, m/s. length: s of burning. */
  starts: number;
  dv: number;
  length: number;
  /** Which way to burn (world). */
  way: Vec3 | null;
  enough: boolean;
  auto: boolean;
  aimed: boolean;
}
/**
 * The target. Directions and places as the pilot sees them looking along the docking port (or the nose): right, up, ahead.
 * closing: m/s, below 0 going away. closest: when the paths come nearest, and how near.
 */
export interface TargetNow {
  name: string;
  dist: number;
  closing: number | null;
  closest: { in: number; dist: number } | null;
  way: Vec3 | null;
  aimed: boolean;
  /** By a free docking port of theirs: where it is, how wide, the way to the line out of it, and which way to face. */
  port: {
    at: Vec3;
    size: number;
    line: Vec3;
    face: Vec3;
    drift: number;
    held: boolean;
    auto: boolean;
  } | null;
}
/**
 * Coming down. Sideways things as the camera that looks straight down has them: right, up in its picture.
 */
export interface LandNow {
  body: string;
  down: boolean;
  water: boolean;
  /** Feet above the ground, m; falling and drifting over it, m/s; leaning from upright, degrees. */
  height: number;
  fall: number;
  drift: [number, number];
  tilt: number;
  /** Of the ground, degrees: under the ship, or where it comes down if that is still far off (there). */
  slope: number;
  there: boolean;
  /** What this ship stands: touching down, m/s, and a slope or a lean, degrees. */
  safe: number;
  most: number;
  /** What becomes of it: null when it isn't coming down. in: s until it is down. brake: s until braking has to begin. */
  end: {
    kind: "landing" | "tight" | "impact";
    why: string;
    in: number;
    brake: number | null;
  } | null;
  /** How far to the side the camera is that looks down, toward the top of its picture, m. */
  mount: number;
  /** It is stopping its drift by itself; and coming down gently by itself. */
  still: boolean;
  sinks: boolean;
}
/** The cameras a page can be drawn over. */
export type View = "out" | "dock" | "down" | "hull";
export interface StagesNow {
  /** A plane or a glider: what it has in place of them. */
  power: Power | null;
  dv: number;
  twr: number;
  list: {
    n: number;
    what: string;
    dv: number;
    fuel: number | null;
    lit: boolean;
  }[];
}
export interface Readings {
  /** The alarm lights (app/masterAlarm.ts), for the ALARMS page. */
  alarms: AlarmBoard;
  q: Quat;
  r: Vec3;
  vel: Vec3;
  orbit: boolean;
  speed: number;
  alt: number;
  climb: number;
  radar: number | null;
  /** engines: it has some left, so running out of fuel matters. dead: the battery is flat. low: nearly. */
  engines: boolean;
  dead: boolean;
  low: boolean;
  /** Time warp asked for, and what it gets. */
  warp: number;
  warpNow: number;
  throttle: number;
  /** How far out the flaps are put, 0..1; null: it has none. */
  flaps: number | null;
  /** Frames from one look at the flying numbers to the next, and what the boards show of them, cheap to ask for. */
  every: number;
  flown: () => Pick<Deck, "num" | "text">;
  /** What the engines give now, of what they could here, 0..1. */ push: number;
  fuel: number;
  /** Land was just refused for want of it: its light flashes. */
  landShort: boolean;
  g: number;
  heat: number;
  stress: number;
  /** Systems that are failing, and how badly: their meters glitch (glitch.ts). */
  faults: Levels;
  /** Lamps to flicker: their part has just gone (app/faultsNow.ts). */
  blink: string[];
  /** Switch positions; null: the ship has none. */
  on: Record<Switch, boolean | null>;
  /** Worked out only for a page that shows them. Null: there is none. */
  path(): OrbitNow | null;
  /** Null: it has no wings. */
  air(): AirNow | null;
  around(): AroundNow;
  /** The target, for the orbit's picture. */
  mate(): MateNow | null;
  burn(): BurnNow | null;
  target(): TargetNow | null;
  /** Which way (world, 1 long) the nose goes for the next burn and on the way to orbit, where the target is, and which way to push to meet it (later: not yet). */
  aims(): {
    burn: Vec3 | null;
    climb: Vec3 | null;
    target: Vec3 | null;
    push: Vec3 | null;
    later: boolean;
  };
  land(): LandNow;
  /** What is round the ship, so many steps further out than its own orbit; or round another world. */
  map(zoom: number, about?: number): MapNow;
  /** The burns planned, and those that can be. */
  plan(): PlanShown;
  planDo: PlanDo;
  /** All there is to aim at, and aiming at one of them (null: at nothing). */
  aimables(): Aimable[];
  aimAt(id: string | null): void;
  /** What it is over. */
  ground(): GroundNow;
  /** Has a piece of ground worked out, away from the page, and what a mod lays over it. */
  chart: GroundWork["chart"];
  lay: GroundWork["lay"];
  /** What a mod lays over a world: the ore map. */
  over(body: number): MapOverlay | null;
  /** Mark a place on the ground. */
  markGround(body: number, at: Vec3): void;
  /**
   * The outside camera worth looking through now, whether there is a port to look along and a hull camera was fitted,
   * whose picture is breaking up just now, and which have none left.
   */
  outside(): {
    best: View;
    dock: boolean;
    hull: boolean;
    noise: View | null;
    gone: View[];
  };
  stages(): StagesNow;
  /** What the stage button does now, and whether it has anything to do. by: which kind of button this craft has. */
  next: { by: "stages" | "engine" | "winch"; word: string; ready: boolean };
  stores(): Readout[];
  /** For the INVENTORY page. thing: what is picked. */
  inventory(thing?: string): InvNow;
  /** Every part, and what its menu has, for the SHIP page. */
  vessel(): VesselNow;
  /** Rows from mods. */
  mods(): Readout[];
  settings(): Setting[];
  /** A headset is on. */
  headset: boolean;
  /** Pages of their own. */
  pages(): ModPage[];
  /** For the boards round the main panel, if the cabin has any. */
  deck(): Deck;
  /** What the boards are to have on them. */
  gear(): Gear;
}

export const W = 400;
export const H = 480;
export const KEYS = 4;
export const FOOT = 438;
export const AMBER = "#ffc56b";
export const GREEN = "#8ff0b0";
export const RED = "#ff6b55";
export const DIM = "#8794a6";
export const BLUE = "#7cc7ff";
export const BACK = "#0a1017";
type G = CanvasRenderingContext2D;
export interface Key {
  label: string;
  act: Act;
  on?: boolean;
  /** For 'mod', and the page's own: what it does. */ run?(): void;
}
/** A small part of a page that is flown by: it can be painted apart from the rest, and more often. x, y, w, h: in page units, from the top left. */
export interface Quick {
  x: number;
  y: number;
  w: number;
  h: number;
  key: string;
  paint(g: G): void;
}
/** The whole of a page on one canvas. */
export function paintSheet(g: G, s: Sheet) {
  s.paint(g);
  s.quick?.forEach((q) => q.paint(g));
}
/** One painting of a page: what it depends on, so that it is painted again only when that changes. */
export interface Sheet {
  /** What key and paint leave out. */ quick?: Quick[];
  key: string;
  keys?: Key[];
  paint(g: G): void;
  /** Drawn over this camera's picture. */ clear?: View;
  /** A press on the glass, if it is on something. */ press?: (
    x: number,
    y: number,
  ) => boolean;
}
export type PageId =
  | "GAUGES"
  | "FLIGHT"
  | "ENVIRON"
  | "ALARMS"
  | "MAP"
  | "PLAN"
  | "TARGETS"
  | "VIEW"
  | "SCAN"
  | "SHIP"
  | "ORBIT"
  | "BURN"
  | "TARGET"
  | "LAND"
  | "STAGES"
  | "STORES"
  | "INVENTORY"
  | "MODS"
  | "SETTINGS"
  | `mod:${string}`;
/** A line of the INVENTORY page. */
export interface InvRow {
  text: string;
  value?: string;
  /** A locker's name, or somebody's, over what they have. */ head?: boolean;
  /** It can be picked up: what it is picked by. */ pick?: string;
  /** A place for what is picked: move it there. */ go?(): void;
}
/** What is aboard, by locker and by who has it; or, with a thing picked (title: its name), where it can go. */
export interface InvNow {
  title: string | null;
  rows: InvRow[];
}
/** A page from a mod (src/plugins/cockpitPages.ts): it draws, or has rows. Safe to call: a mod that throws is switched off, and its pages go. */
export interface ModPage {
  id: PageId;
  title: string;
  version?: string | number;
  rows?: Readout[];
  keys: Key[];
  draw?(g: G, w: number, h: number): void;
}
/** How a screen stands: how often MORE was pressed, whether it shows the camera, and the setting picked. */
export interface Turn {
  more: number;
  camera: boolean;
  picked?: string;
  /** MAP's and SCAN's */ zoom?: number;
  /** MAP's: the world it is about; none: the ship's */ about?: number;
  /** PLAN's: which size of step, and whether another burn is being picked */ step?: number;
  adding?: boolean;
  /** ORBIT's: from further out; none: as the target needs */ wide?: boolean;
  scan?: number;
  /** Its map, and the ore on it instead of what is steep */ ground?: GroundMap;
  ore?: boolean;
  /** INVENTORY's: the thing picked, to be put somewhere */ thing?: string;
  /** SHIP's: the part picked (its place in the ship), whether its menu is open, and the control marked there */ pick?: number;
  inMenu?: boolean;
  row?: number;
  /** VIEW's own choice; none: it goes by what the ship does */ view?: View;
}

const mono = (g: G, px: number, weight = 600) => {
  g.font = `${weight} ${px}px ui-monospace, Menlo, monospace`;
};
/** A figure in red says so without its color too, as on the flat screen (hud.css). */
const marked = (text: string, color: string) =>
  color === RED && /^[-+−]?\d/.test(text) ? `${text} !!` : text;
export const say = (
  g: G,
  text: string,
  x: number,
  y: number,
  px: number,
  color: string,
  align: CanvasTextAlign = "left",
  weight = 600,
) => {
  mono(g, px, weight);
  g.textAlign = align;
  g.fillStyle = color;
  g.fillText(
    align === "center" ? text : marked(text, color),
    x,
    y,
    align === "left" ? W - 12 - x : align === "right" ? x - 12 : W - 24,
  );
};
const pace = (v: number) =>
  Math.abs(v) < 99.5 ? v.toFixed(1) : Math.round(v).toString();
/** How long a burn lasts: 12 s, 4m 05s, 2h 10m; longer as a clock. */
const lasting = (s: number) => {
  s = Math.round(s);
  return s < 60
    ? `${s} s`
    : s < 3600
      ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
      : s < 86_400
        ? `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`
        : fmtTime(s);
};
export const blank = (key: string, lines: string[], keys?: Key[]): Sheet => ({
  key,
  keys,
  paint: (g) =>
    lines.forEach((l, i) =>
      say(g, l, W / 2, 190 + i * 44, i ? 28 : 34, i ? DIM : AMBER, "center"),
    ),
});

/** Coming down fast and close to the ground. */
const sinking = (s: Readings) =>
  s.radar !== null && s.radar < 400 && s.climb < -10;
export type Lamp = "FUEL" | "HEAT" | "LOAD" | "SINK" | "BATT";
/** The warning lamps that are lit. */
export const warnings = (s: Readings): Record<Lamp, boolean> => ({
  FUEL: s.landShort || (s.engines && s.fuel < 0.1),
  HEAT: s.heat > 0.75,
  LOAD: s.stress > 0.7,
  SINK: sinking(s),
  BATT: s.low || s.dead,
});

function flight(s: Readings): Sheet {
  const speed = pace(s.speed);
  const low = s.radar !== null && s.radar < 1000;
  const alt = fmtDist(low ? s.radar! : s.alt);
  const climb = `${s.climb >= 0.05 ? "+" : ""}${pace(Math.abs(s.climb) < 0.05 ? 0 : s.climb)}`;
  const sink = sinking(s);
  const number = (y: number, text: string, color: string): Quick => ({
    x: 16,
    y: y + 12,
    w: 380,
    h: 76,
    key: text + color,
    paint: (g) => say(g, text, 22, y + 70, 68, color, "left", 700),
  });
  return {
    key: [s.orbit, low].join(),
    keys: [{ label: "SPEED", act: "speed" }],
    paint: (g) => {
      say(g, s.orbit ? "ORBIT m/s" : "SPEED m/s", 24, 48, 34, DIM);
      say(g, low ? "ABOVE GROUND" : "ALTITUDE", 24, 196, 34, DIM);
      say(g, "CLIMB m/s", 24, 344, 34, DIM);
    },
    quick: [
      number(48, speed, GREEN),
      number(196, alt, GREEN),
      number(344, climb, sink ? RED : AMBER),
    ],
  };
}

/** A round sight at the lower right: a dot in it is brought to the middle. */
const DIAL = { x: 296, y: 342, r: 80 };
function dial(g: G) {
  const { x, y, r } = DIAL;
  g.strokeStyle = "#33414f";
  g.lineWidth = 2.5;
  for (const k of [r, r / 3]) {
    g.beginPath();
    g.arc(x, y, k, 0, 7);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(x - r, y);
  g.lineTo(x + r, y);
  g.moveTo(x, y - r);
  g.lineTo(x, y + r);
  g.stroke();
}
const spot = (g: G, x: number, y: number, color: string, ring = false) => {
  g.beginPath();
  g.arc(DIAL.x + x * DIAL.r, DIAL.y - y * DIAL.r, ring ? 13 : 9, 0, 7);
  if (ring) {
    g.strokeStyle = color;
    g.lineWidth = 5;
    g.stroke();
  } else {
    g.fillStyle = color;
    g.fill();
  }
};
/** Sideways by (x, y), `size` of it: drawn so that the last little bit still shows, `full` at the rim. */
const inDial = (
  x: number,
  y: number,
  size: number,
  full: number,
): [number, number] => {
  const d = Math.hypot(x, y);
  const k = d > 1e-9 ? Math.min(1, Math.sqrt(size / full)) / d : 0;
  return [x * k, y * k];
};
const degrees = (v: Vec3) =>
  (Math.acos(Math.max(-1, Math.min(1, v[2]))) * 180) / Math.PI;

/** Over a camera's picture, black sky and bright snow alike: lines with a dark edge, and words on a dark strip. */
const edged = (g: G, color: string, w: number) => {
  g.strokeStyle = "rgba(4,8,12,0.7)";
  g.lineWidth = w + 4;
  g.stroke();
  g.strokeStyle = color;
  g.lineWidth = w;
  g.stroke();
};
/** Words on a dark strip. */
export const tagged = (
  g: G,
  text: string,
  x: number,
  y: number,
  color: string,
  align: "left" | "right",
  px = 26,
) => {
  mono(g, px, 700);
  const w = g.measureText(text).width + 12;
  g.fillStyle = "rgba(4,8,12,0.82)";
  g.fillRect(align === "left" ? x - 6 : x - w + 6, y - px * 0.95, w, px * 1.28);
  say(g, text, x, y, px, color, align, 700);
};
const label = (
  g: G,
  text: string,
  x: number,
  y: number,
  color: string,
  align: "left" | "right",
) => {
  mono(g, 30, 700);
  const w = g.measureText(marked(text, color)).width + 16;
  g.fillStyle = "rgba(4,8,12,0.96)";
  g.fillRect(align === "left" ? x - 8 : x - w + 8, y - 29, w, 39);
  say(g, text, x, y, 30, color, align, 700);
};

function targetPage(s: Readings, turn: Turn): Sheet {
  const t = s.target();
  const p = t?.port ?? null;
  const cam: Key = { label: turn.camera ? "DATA" : "CAMERA", act: "camera" };
  const keys: Key[] = p
    ? [
        { label: "AIM", act: "point" },
        { label: "DOCK", act: "dock", on: p.auto },
        cam,
      ]
    : [
        ...(t ? [{ label: "AIM", act: "point" as const, on: t.aimed }] : []),
        { label: "LIST", act: "targets" },
        cam,
      ];
  const off = p && Math.hypot(...p.line);
  const tilt = p && degrees(p.face);
  const dist = t && (t.dist < 100 ? `${t.dist.toFixed(1)} m` : fmtDist(t.dist));
  const rate =
    t && t.closing !== null
      ? `${Math.abs(t.closing) < 0.005 ? "0.00" : Math.abs(t.closing) < 10 ? t.closing.toFixed(2) : Math.round(t.closing)}`
      : "—";
  const onLine = off !== null && off < 0.3;
  const straight = tilt !== null && tilt < 5;
  const fast = !!p && (t!.closing ?? 0) > 1 && t!.dist < 30;
  if (turn.camera) {
    return {
      clear: "dock",
      keys,
      key: [
        "cam",
        dist,
        rate,
        off?.toFixed(1),
        tilt?.toFixed(0),
        p?.held,
        p?.at.map((x) => x.toFixed(2)).join(" "),
      ].join(),
      paint: (g) => {
        const cx = W / 2;
        const cy = FOOT / 2;
        const f = cy / Math.tan((DOCK_VIEW.fov * Math.PI) / 360);
        const line = (color: string, w: number) => edged(g, color, w);
        const tag = (
          text: string,
          x: number,
          y: number,
          color: string,
          align: "left" | "right",
        ) => label(g, text, x, y, color, align);
        g.beginPath();
        g.moveTo(cx - 60, cy);
        g.lineTo(cx - 14, cy);
        g.moveTo(cx + 14, cy);
        g.lineTo(cx + 60, cy);
        g.moveTo(cx, cy - 60);
        g.lineTo(cx, cy - 14);
        g.moveTo(cx, cy + 14);
        g.lineTo(cx, cy + 60);
        line("#79c795", 2);
        if (p && p.at[2] > 0.05) {
          // corners round their port
          const x = cx + (p.at[0] / p.at[2]) * f;
          const y = cy - (p.at[1] / p.at[2]) * f;
          const r = Math.max(
            12,
            Math.min(170, ((p.size / 2) * f) / p.at[2] + 6),
          );
          const c = r * 0.45;
          g.beginPath();
          for (const [i, j] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ]) {
            g.moveTo(x + i * r, y + j * (r - c));
            g.lineTo(x + i * r, y + j * r);
            g.lineTo(x + i * (r - c), y + j * r);
          }
          // Whole once lined up, broken until then.
          if (!(onLine && straight)) g.setLineDash([9, 7]);
          line(onLine && straight ? GREEN : AMBER, 4);
          g.setLineDash([]);
        }
        if (!t) return tag("NO TARGET", 20, 42, AMBER, "left");
        tag(dist!, 20, 418, GREEN, "left");
        tag(`${rate} m/s`, 380, 418, fast ? RED : GREEN, "right");
        if (p) {
          tag(
            `LINE ${off!.toFixed(1)} m`,
            20,
            42,
            onLine ? GREEN : AMBER,
            "left",
          );
          tag(
            `${tilt!.toFixed(0)}°`,
            380,
            42,
            straight ? GREEN : AMBER,
            "right",
          );
        }
      },
    };
  }
  if (!t) return blank("none", ["NO TARGET"], keys);
  const way = t.way;
  const at = p
    ? inDial(p.line[0], p.line[1], off!, 10)
    : way
      ? inDial(way[0], way[1], degrees(way), 90)
      : null;
  const face = p ? inDial(p.face[0], p.face[1], tilt!, 90) : null;
  const near =
    t.closest && t.closest.in > 0
      ? `${fmtDist(t.closest.dist)} in ${fmtTime(t.closest.in)}`
      : "—";
  const away = way ? `${degrees(way).toFixed(0)}°` : "—";
  return {
    key: [
      t.name,
      dist,
      rate,
      near,
      away,
      off?.toFixed(1),
      tilt?.toFixed(0),
      p?.drift.toFixed(2),
      p?.held,
      at?.map((x) => x.toFixed(2)),
      face?.map((x) => x.toFixed(2)),
    ].join(),
    keys,
    paint: (g) => {
      say(g, t.name, 24, 40, 30, DIM);
      say(g, p ? "PORT" : "DISTANCE", 24, 82, 28, DIM);
      say(g, dist!, 22, 134, 52, GREEN, "left", 700);
      say(g, "CLOSING m/s", 24, 180, 28, DIM);
      say(g, rate, 22, 232, 52, fast ? RED : GREEN, "left", 700);
      dial(g);
      if (at)
        spot(
          g,
          at[0],
          at[1],
          (p ? onLine : degrees(way!) < 3) ? GREEN : p ? BLUE : AMBER,
          !!p,
        );
      if (!p) {
        say(g, "OFF BY", 24, 290, 28, DIM);
        say(g, away, 24, 326, 34, GREEN);
        say(g, "NEAREST", 24, 372, 28, DIM);
        g.save();
        g.beginPath();
        g.rect(0, 380, 208, 60);
        g.clip();
        say(
          g,
          t.closest && t.closest.in > 0 ? fmtDist(t.closest.dist) : "—",
          24,
          402,
          28,
          GREEN,
        );
        g.restore();
        if (t.closest && t.closest.in > 0)
          say(g, `in ${fmtTime(t.closest.in)}`, 24, 430, 26, DIM);
        return;
      }
      spot(g, face![0], face![1], straight ? GREEN : AMBER);
      say(g, "OFF LINE", 24, 274, 26, onLine ? GREEN : BLUE);
      say(g, `${off!.toFixed(1)} m`, 24, 308, 32, onLine ? GREEN : BLUE);
      say(g, "TILT", 24, 346, 26, straight ? GREEN : AMBER);
      say(g, `${tilt!.toFixed(0)}°`, 24, 380, 32, straight ? GREEN : AMBER);
      say(
        g,
        p.held ? "MAGNETS" : `drift ${p.drift.toFixed(2)}`,
        24,
        422,
        26,
        p.held ? GREEN : DIM,
      );
    },
  };
}

const WORD = {
  landing: ["LANDING", GREEN],
  tight: ["TIGHT", AMBER],
  impact: ["IMPACT", RED],
} as const;
function landPage(s: Readings, turn: Turn): Sheet {
  const l = s.land();
  const e = l.end;
  const keys: Key[] = [
    { label: "STILL", act: "sas:detranslate", on: l.still },
    { label: "SINK", act: "sink", on: l.sinks },
    { label: turn.camera ? "DATA" : "CAMERA", act: "camera" },
  ];
  const side = Math.hypot(...l.drift);
  const height =
    l.height < 99.5 ? `${l.height.toFixed(1)} m` : fmtDist(l.height);
  const fall = pace(Math.abs(l.fall) < 0.05 ? 0 : l.fall);
  const drift = pace(side);
  const slope = `${l.slope.toFixed(0)}°`;
  const tilt = `${l.tilt.toFixed(0)}°`;
  const [word, tone] = l.down
    ? [l.water ? "AFLOAT" : "DOWN", GREEN]
    : e
      ? WORD[e.kind]
      : ["NOT COMING DOWN", DIM];
  const when = e && !l.down ? fmtTime(Math.max(0, e.in)) : "";
  const brake =
    !e || l.down || e.brake === null
      ? "—"
      : e.brake > 0
        ? fmtTime(e.brake)
        : "NOW";
  const now = brake === "NOW";
  // Too fast for so near: less than four seconds away at this rate, and more than it can touch down at.
  const hard = !l.down && l.fall > l.safe && l.height < l.fall * 4;
  const slides = side > 2 && l.height < 100;
  const steep = l.slope > l.most;
  const leans = l.tilt > l.most && l.height < 100;
  const at = inDial(l.drift[0], l.drift[1], side, 50);
  if (turn.camera) {
    return {
      clear: "down",
      keys,
      key: [
        "cam",
        height,
        fall,
        drift,
        brake,
        slope,
        hard,
        steep,
        l.drift.map((x) => x.toFixed(1)),
        word,
      ].join(),
      paint: (g) => {
        const f = FOOT / 2 / Math.tan((DOCK_VIEW.fov * Math.PI) / 360);
        const cx = W / 2;
        const cy =
          FOOT / 2 +
          Math.min(
            130,
            (l.mount * f) / (l.height + (l.height < 3 ? 1.6 : 0.2)),
          );
        // The cross is straight below the ship, so low down it moves off the middle. The ring is where it goes as it moves now; an arrow when that is out of the picture.
        g.beginPath();
        for (const [x, y] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          g.moveTo(cx + x * 14, cy + y * 14);
          g.lineTo(cx + x * 44, cy + y * 44);
        }
        edged(g, "#79c795", 2);
        if (!l.down && side > 0.1) {
          const k = l.fall > 0.2 ? f / l.fall : Infinity;
          const d = side * k;
          const ux = l.drift[0] / side;
          const uy = -l.drift[1] / side;
          const color = slides ? RED : side < 0.5 ? GREEN : AMBER;
          g.beginPath();
          if (d < 150) g.arc(cx + ux * d, cy + uy * d, 16, 0, 7);
          else {
            const x = cx + ux * 150;
            const y = cy + uy * 150;
            g.moveTo(cx + ux * 60, cy + uy * 60);
            g.lineTo(x, y);
            g.lineTo(x - ux * 20 - uy * 12, y - uy * 20 + ux * 12);
            g.moveTo(x, y);
            g.lineTo(x - ux * 20 + uy * 12, y - uy * 20 - ux * 12);
          }
          edged(g, color, 4);
        }
        label(g, height, 20, 418, GREEN, "left");
        label(g, `${fall} m/s`, 380, 418, hard ? RED : GREEN, "right");
        label(
          g,
          now ? "BRAKE" : brake === "—" ? `SLOPE ${slope}` : `BRAKE ${brake}`,
          20,
          42,
          now ? RED : brake === "—" && steep ? RED : GREEN,
          "left",
        );
        label(
          g,
          `↔ ${drift}`,
          380,
          42,
          slides ? RED : side < 0.5 ? GREEN : AMBER,
          "right",
        );
      },
    };
  }
  return {
    quick: [
      {
        x: 16,
        y: 132,
        w: 228,
        h: 52,
        key: height,
        paint: (g) => say(g, height, 22, 172, 46, GREEN, "left", 700),
      },
      {
        x: 16,
        y: 224,
        w: 196,
        h: 52,
        key: fall + hard,
        paint: (g) =>
          say(g, fall, 22, 264, 46, hard ? RED : GREEN, "left", 700),
      },
    ],
    key: [
      word,
      when,
      e?.why,
      drift,
      brake,
      slope,
      tilt,
      l.there,
      slides,
      steep,
      leans,
      at.map((x) => x.toFixed(2)),
    ].join(),
    keys,
    paint: (g) => {
      say(g, word, 24, 42, 34, tone, "left", 700);
      say(g, when, 376, 42, 28, DIM, "right");
      say(
        g,
        l.down
          ? l.body
          : e
            ? e.why
              ? cut(e.why, 22)
              : "All it needs is aboard"
            : l.body,
        24,
        78,
        26,
        DIM,
      );
      say(g, "HEIGHT", 24, 124, 28, DIM);
      say(g, "FALL m/s", 24, 216, 28, DIM);
      say(g, "BRAKE", 252, 124, 28, DIM);
      say(g, brake, 252, 160, 32, now ? RED : GREEN);
      say(
        g,
        l.there ? "SLOPE THERE" : "SLOPE",
        l.there ? 200 : 252,
        206,
        26,
        DIM,
      );
      say(g, slope, 252, 242, 32, steep ? RED : GREEN);
      dial(g);
      spot(g, at[0], at[1], slides ? RED : side < 0.5 ? GREEN : AMBER);
      say(g, "DRIFT m/s", 24, 306, 26, DIM);
      say(g, drift, 24, 342, 32, slides ? RED : side < 0.5 ? GREEN : AMBER);
      say(g, "LEANS", 24, 384, 26, DIM);
      say(g, tilt, 24, 420, 32, leans ? RED : GREEN);
    },
  };
}

const snow = (g: G) => {
  for (let y = 0; y < H; y += 8)
    for (let x = 0; x < W; x += 8) {
      const v = Math.floor(Math.random() * 190);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, y, 8, 8);
    }
};
/** A camera's page as its camera is: breaking up as that goes, and then no picture. */
function picture(s: Readings, sheet: Sheet): Sheet {
  const view = sheet.clear;
  if (!view) return sheet;
  const { noise, gone } = s.outside();
  if (view === noise)
    return {
      keys: sheet.keys,
      key: `snow ${Math.floor(performance.now() / 120)}`,
      paint: snow,
    };
  return gone.includes(view)
    ? blank("gone", ["NO PICTURE"], sheet.keys)
    : sheet;
}

/** Out of the ship: at the ship itself, the ground, or along the docking port. Which, goes by what it is doing, until one is picked. */
function viewPage(s: Readings, turn: Turn): Sheet {
  const { best, dock, hull } = s.outside();
  const now = turn.view ?? best;
  const cam = { ...turn, camera: true };
  const pick = (view: View, name: string): Key => ({
    label: name,
    act: "mod",
    on: turn.view === view,
    run: () => {
      turn.view = turn.view === view ? undefined : view;
    },
  });
  const keys = [
    pick("out", "SHIP"),
    pick("down", "DOWN"),
    ...(dock || now === "dock" ? [pick("dock", "DOCK")] : []),
    ...(hull ? [pick("hull", "HULL")] : []),
  ];
  if (now === "down") return { ...landPage(s, cam), keys };
  if (now === "dock") return picture(s, { ...targetPage(s, cam), keys });
  if (now === "hull")
    return picture(s, { clear: "hull", keys, key: "hull", paint: () => {} });
  const speed = `${pace(s.speed)} m/s`;
  const alt = fmtDist(s.radar !== null && s.radar < 1000 ? s.radar : s.alt);
  return {
    clear: "out",
    keys,
    key: ["out", speed, alt].join(),
    paint: (g) => {
      label(g, alt, 20, 418, GREEN, "left");
      label(g, speed, 380, 418, GREEN, "right");
    },
  };
}

/** Of a list too long for the screen, the part to show, and the key for the rest. */
export function part<T>(
  list: T[],
  n: number,
  turn: Turn,
): { shown: T[]; keys: Key[] } {
  const pages = Math.max(1, Math.ceil(list.length / n));
  const at = turn.more % pages;
  return {
    shown: list.slice(at * n, at * n + n),
    keys: pages > 1 ? [{ label: "MORE", act: "more" }] : [],
  };
}
export const cut = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

/** A plane's engine, or a glider's cable: the same rows as the stores. */
const powerRows = (p: Power): Readout[] => [
  { label: p.what.toUpperCase(), value: p.state },
  ...(p.fuel === null
    ? []
    : [
        {
          label: "FUEL",
          value: `${Math.round(p.fuel * 100)}%`,
          level: p.fuel,
          low: p.fuel < 0.15,
        },
        { label: "TIME LEFT", value: p.time },
      ]),
  ...(p.pull === null
    ? []
    : [{ label: "PULL", value: `${p.pull.toFixed(1)} g` }]),
];

function stagesPage(s: Readings, turn: Turn): Sheet {
  const { dv, twr, list, power } = s.stages();
  if (power) return rowsSheet(powerRows(power), "", turn);
  const { shown, keys } = part(list, 5, turn);
  const head = `Δv ${Math.round(dv).toLocaleString("en")}`;
  const push = `TWR ${twr.toFixed(1)}`;
  return {
    key: [
      head,
      push,
      ...shown.map((x) => [
        x.n,
        x.what,
        Math.round(x.dv),
        x.fuel?.toFixed(2),
        x.lit,
      ]),
    ].join("|"),
    keys,
    paint: (g) => {
      say(g, head, 24, 46, 36, GREEN, "left", 700);
      say(g, push, 376, 46, 28, DIM, "right");
      if (!shown.length)
        say(g, "No stages left", W / 2, 220, 32, DIM, "center");
      shown.forEach((x, i) => {
        const y = 98 + i * 72;
        const d = x.dv > 0.5 ? `${Math.round(x.dv)}` : "";
        say(g, `${x.n}`, 24, y, 32, x.lit ? AMBER : DIM, "left", 700);
        say(g, cut(x.what, d ? 12 : 17), 62, y, 30, x.lit ? AMBER : "#c3ccd8");
        say(g, d, 376, y, 30, GREEN, "right");
        if (x.fuel !== null) {
          g.fillStyle = "#1d2733";
          g.fillRect(62, y + 14, 314, 14);
          g.fillStyle = x.fuel < 0.15 ? RED : GREEN;
          g.fillRect(62, y + 14, 314 * Math.max(0, Math.min(1, x.fuel)), 14);
        }
      });
    },
  };
}

/** Rows of a name, a figure, a bar and a few words: the ship's stores, and what mods have to say. */
function rowsSheet(
  rows: Readout[],
  none: string,
  turn: Turn,
  faults: Levels = {},
): Sheet {
  const { shown, keys } = part(rows, 4, turn);
  if (!rows.length) return blank("none", [none]);
  // A failing system's row jolts, dims and drops out (glitch.ts); a steady one costs nothing.
  const t = performance.now() / 1000;
  const looks = shown.map((r, i) =>
    r.system && faults[r.system]
      ? glitch(r.system, faults[r.system], t, i)
      : STEADY,
  );
  return {
    key: shown
      .map((r, i) =>
        [
          r.label,
          r.value,
          r.level?.toFixed(2),
          r.note,
          r.low,
          lookKey(looks[i]),
        ].join(),
      )
      .join("|"),
    keys,
    paint: (g) =>
      shown.forEach((r, i) => {
        const y = 44 + i * 106;
        const l = looks[i];
        const color = r.low ? RED : GREEN;
        g.save();
        g.translate(l.dx * 10, l.dy * 5);
        g.globalAlpha = 1 - l.dim;
        say(g, cut(r.label, 12), 24, y, 32, r.low ? RED : DIM);
        say(g, l.out ? "--" : cut(r.value, 9), 376, y, 34, color, "right", 700);
        if (r.level != null) {
          g.fillStyle = "#1d2733";
          g.fillRect(24, y + 13, 352, 18);
          g.fillStyle = color;
          const level = l.out ? 0 : r.level + l.dx * 0.2;
          g.fillRect(24, y + 13, 352 * Math.max(0, Math.min(1, level)), 18);
        }
        if (r.note)
          say(g, cut(r.note, 22), 24, y + (r.level == null ? 34 : 58), 26, DIM);
        g.restore();
      }),
  };
}
/** Lines of the INVENTORY page: each high enough for a finger. */
const INV = { top: 62, high: 74, n: 5 };
function inventoryPage(s: Readings, turn: Turn): Sheet {
  const { title, rows } = s.inventory(turn.thing);
  // (what was picked may be gone by now)
  if (title === null) turn.thing = undefined;
  const { shown, keys } = part(rows, INV.n, turn);
  const drop = () => {
    turn.thing = undefined;
    turn.more = 0;
  };
  if (title === null && !rows.length) return blank("none", ["NOTHING ABOARD"]);
  return {
    key: JSON.stringify([
      title,
      shown.map((r) => [r.text, r.value, r.head, !!(r.pick ?? r.go)]),
    ]),
    keys:
      title === null
        ? keys
        : [...keys, { label: "BACK", act: "mod", run: drop }],
    press: (_x, y) => {
      const r = shown[Math.floor((y - INV.top) / INV.high)];
      if (r?.go) {
        r.go();
        drop();
      } else if (r?.pick) {
        turn.thing = r.pick;
        turn.more = 0;
      } else return false;
      return true;
    },
    paint: (g) => {
      say(
        g,
        cut(title ?? "Inventory", 18),
        W / 2,
        44,
        32,
        AMBER,
        "center",
        700,
      );
      if (!shown.length)
        say(g, "Nothing in reach", W / 2, 220, 30, DIM, "center");
      shown.forEach((r, i) => {
        const y = INV.top + i * INV.high;
        if (!r.head) {
          g.fillStyle = "#1d2733";
          g.fillRect(16, y + 4, W - 32, INV.high - 8);
        }
        const x = r.head ? 20 : 30;
        const ink = r.head ? DIM : "#c3ccd8";
        say(g, cut(r.text, r.value ? 16 : 20), x, y + 47, 30, ink);
        if (r.value) say(g, r.value, W - 30, y + 47, 28, GREEN, "right");
      });
    },
  };
}
const rowsPage =
  (of: (s: Readings) => Readout[], none: string) => (s: Readings, turn: Turn) =>
    rowsSheet(of(s), none, turn, s.faults);

function burn(s: Readings): Sheet {
  const b = s.burn();
  if (!b)
    return blank("none", ["NO BURN PLANNED"], [{ label: "PLAN", act: "plan" }]);
  if (b.state === "missed" || b.state === "unreachable") {
    return blank(
      b.state,
      [
        b.state === "missed" ? "BURN MISSED" : "CAN'T BE FLOWN",
        "Plan it again",
      ],
      [{ label: "PLAN", act: "plan" }],
    );
  }
  const late = b.starts <= 0;
  const lit = b.state === "burning";
  const dv = `${b.dv < 99.5 ? b.dv.toFixed(1) : Math.round(b.dv).toLocaleString("en")}`;
  const clock = late ? (lit ? "BURNING" : "NOW") : fmtTime(b.starts);
  const long = lasting(b.length);
  // The way to burn, as the pilot sees it: ahead is the nose (+Y), right is −X, up is −Z.
  const d = b.way && norm(qRotate([-s.q[0], -s.q[1], -s.q[2], s.q[3]], b.way));
  const off = d
    ? (Math.acos(Math.max(-1, Math.min(1, d[1]))) * 180) / Math.PI
    : null;
  const side = d ? Math.hypot(d[0], d[2]) : 0;
  const out = off === null ? 0 : Math.min(1, Math.sqrt(off / 90));
  const x = side > 1e-6 ? (-d![0] / side) * out : 0;
  const y = side > 1e-6 ? (-d![2] / side) * out : 0;
  return {
    key: [
      b.name,
      clock,
      dv,
      long,
      b.enough,
      off?.toFixed(0),
      x.toFixed(2),
      y.toFixed(2),
    ].join(),
    keys: [
      { label: "AIM", act: "aim", on: b.aimed },
      { label: "AUTO", act: "auto", on: b.auto },
      ...(b.starts > 15 ? [{ label: "WARP", act: "warpBurn" as const }] : []),
    ],
    paint: (g) => {
      say(g, b.name, 24, 40, 30, DIM);
      say(g, late ? "LIGHT IT" : "STARTS IN", 24, 84, 28, DIM);
      say(g, clock, 22, 140, 56, late ? AMBER : GREEN, "left", 700);
      say(
        g,
        b.enough ? "TO GO m/s" : "TOO FAR m/s",
        24,
        190,
        28,
        b.enough ? DIM : RED,
      );
      say(g, dv, 22, 246, 56, b.enough ? GREEN : RED, "left", 700);
      say(g, "BURN", 24, 300, 28, DIM);
      say(g, long, 24, 336, 34, GREEN);
      say(g, "OFF BY", 24, 382, 28, DIM);
      say(
        g,
        off === null ? "—" : `${off.toFixed(0)}°`,
        24,
        418,
        34,
        off !== null && off < 3 ? GREEN : AMBER,
      );
      // Where to point: bring the dot to the middle. Close to it counts for more, so the last degrees show.
      dial(g);
      if (off !== null) spot(g, x, y, off < 3 ? GREEN : AMBER);
    },
  };
}

/** One picked, with keys for the next one, down and up. A group begins a new screenful. */
const LINE = { n: 7, y: 54, dy: 54 };
function settingsPage(s: Readings, turn: Turn): Sheet {
  const all = s.settings();
  if (!all.length) return blank("none", ["NOTHING TO SET"]);
  const groups = [...new Set(all.map((x) => x.group))];
  const screens = groups.flatMap((name) => {
    const of = all.filter((x) => x.group === name);
    return Array.from({ length: Math.ceil(of.length / LINE.n) }, (_, i) =>
      of.slice(i * LINE.n, (i + 1) * LINE.n),
    );
  });
  const order = screens.flat();
  // Comfort, the first, is where it opens in a headset; without one, on Sound.
  const now =
    order.find((x) => x.id === turn.picked) ??
    (s.headset ? undefined : order.find((x) => x.group === "Sound")) ??
    order[0];
  const at = screens.findIndex((l) => l.includes(now));
  const shown = screens[at];
  const step = (way: 1 | -1) => () => now.step(way);
  const values = shown.map((x) => x.value());
  const many = screens.length > 1 ? `${at + 1}/${screens.length}` : "";
  return {
    key: [
      now.group,
      many,
      now.id,
      ...shown.map(
        (x, i) => `${x.id} ${x.name} ${values[i]} ${x.level?.().toFixed(2)}`,
      ),
    ].join("|"),
    keys: [
      {
        label: "NEXT",
        act: "mod",
        run: () => {
          turn.picked = order[(order.indexOf(now) + 1) % order.length].id;
        },
      },
      { label: "−", act: "mod", run: step(-1) },
      { label: "+", act: "mod", run: step(1) },
    ],
    // A press picks a row; on the one picked, it turns what has no bar.
    press: (_, y) => {
      const x = shown[Math.floor((y - LINE.y) / LINE.dy)];
      if (!x || y < LINE.y) return false;
      if (x === now && !x.level) x.step(1);
      turn.picked = x.id;
      return true;
    },
    paint: (g) => {
      say(g, now.group.toUpperCase(), 24, 38, 30, BLUE, "left", 700);
      say(g, many, 376, 38, 28, DIM, "right");
      shown.forEach((x, i) => {
        const y = LINE.y + i * LINE.dy;
        const on = x === now;
        const level = x.level?.();
        const color = on ? GREEN : "#c3ccd8";
        if (on) {
          g.fillStyle = "#1b3a2c";
          g.fillRect(10, y + 1, W - 20, LINE.dy - 4);
          g.fillStyle = GREEN;
          g.fillRect(10, y + 1, 6, LINE.dy - 4);
        }
        say(
          g,
          cut(x.name, 12),
          26,
          y + (level === undefined ? 36 : 29),
          30,
          color,
        );
        say(
          g,
          cut(values[i], 9),
          376,
          y + (level === undefined ? 36 : 29),
          30,
          color,
          "right",
          700,
        );
        if (level !== undefined) {
          g.fillStyle = on ? "#0d1f17" : "#1d2733";
          g.fillRect(26, y + 37, 350, 8);
          g.fillStyle = color;
          g.fillRect(26, y + 37, 350 * Math.max(0, Math.min(1, level)), 8);
        }
      });
    },
  };
}

export const PAGES: { id: PageId; draw(s: Readings, turn: Turn): Sheet }[] = [
  { id: "GAUGES", draw: gaugesPage },
  { id: "FLIGHT", draw: flight },
  { id: "ENVIRON", draw: environPage },
  { id: "ALARMS", draw: alarmsPage },
  { id: "MAP", draw: mapPage },
  { id: "PLAN", draw: planPage },
  { id: "TARGETS", draw: targetsPage },
  { id: "VIEW", draw: viewPage },
  { id: "SCAN", draw: scanPage },
  { id: "ORBIT", draw: orbitPage },
  { id: "BURN", draw: burn },
  { id: "TARGET", draw: targetPage },
  { id: "LAND", draw: landPage },
  { id: "SHIP", draw: shipPage },
  { id: "STAGES", draw: stagesPage },
  { id: "STORES", draw: rowsPage((s) => s.stores(), "NOTHING ABOARD") },
  { id: "INVENTORY", draw: inventoryPage },
  { id: "MODS", draw: rowsPage((s) => s.mods(), "NOTHING FROM MODS") },
  { id: "SETTINGS", draw: settingsPage },
];

function modSheet(p: ModPage, turn: Turn): Sheet {
  if (p.draw) {
    return {
      key: `${p.version ?? Math.floor(performance.now() / 250)}`,
      keys: p.keys,
      paint: (g) => p.draw!(g, W, FOOT),
    };
  }
  const sheet = rowsSheet(p.rows ?? [], "NOTHING TO SHOW", turn);
  return {
    ...sheet,
    keys: [...(sheet.keys ?? []), ...p.keys].slice(0, KEYS - 1),
  };
}
/** What a screen open at this page shows. */
export function sheetOf(id: PageId, s: Readings, turn: Turn): Sheet {
  const own = PAGES.find((p) => p.id === id);
  if (own) return own.draw(s, turn);
  const p = s.pages().find((m) => m.id === id);
  return p
    ? modSheet(p, turn)
    : blank("gone", ["NOT AVAILABLE", "PAGES has the others"]); // it may come back
}

/** The list of pages: tiles to press, two to a row. More than fit: MORE turns to the rest. */
const TILE = { w: 176, h: 92, x: 16, y: 14, dx: 192, dy: 104 };
export function pageList(
  now: PageId,
  s: Readings,
  turn: Turn,
): Sheet & { ids: PageId[] } {
  const { shown, keys } = part(
    [
      ...PAGES.filter(({ id }) => id !== "GAUGES" || s.air()).map(({ id }) => ({
        id,
        title: id,
      })),
      ...s.pages(),
    ],
    8,
    turn,
  );
  return {
    ids: shown.map((p) => p.id),
    keys,
    key: ["list", now, ...shown.map((p) => p.title)].join("|"),
    paint: (g) =>
      shown.forEach(({ id, title }, i) => {
        const x = TILE.x + (i % 2) * TILE.dx;
        const y = TILE.y + Math.floor(i / 2) * TILE.dy;
        const name = cut(title, 10);
        g.fillStyle = id === now ? "#24513a" : "#1d2733";
        g.fillRect(x, y, TILE.w, TILE.h);
        say(
          g,
          name,
          x + TILE.w / 2,
          y + 58,
          name.length > 7 ? 26 : 36,
          id === now ? GREEN : "#c3ccd8",
          "center",
          700,
        );
      }),
  };
}
/** Which tile is at a point of the list. */
export const tileAt = (x: number, y: number): number | null => {
  const c = Math.floor((x - TILE.x) / TILE.dx);
  const r = Math.floor((y - TILE.y) / TILE.dy);
  return c < 0 ||
    c > 1 ||
    r < 0 ||
    x - TILE.x - c * TILE.dx > TILE.w ||
    y - TILE.y - r * TILE.dy > TILE.h
    ? null
    : r * 2 + c;
};

/** The keys' names, along the foot. */
export function foot(g: G, keys: Key[], listing: boolean) {
  g.fillStyle = "#141c26";
  g.fillRect(0, FOOT, W, H - FOOT);
  [{ label: "PAGES", on: listing }, ...keys]
    .slice(0, KEYS)
    .forEach(({ label, on }, i) => {
      const w = W / KEYS;
      const x = i * w;
      if (on) {
        g.fillStyle = GREEN;
        g.fillRect(x + 3, FOOT + 4, w - 6, H - FOOT - 8);
      }
      mono(g, 26, 700);
      g.textAlign = "center";
      g.fillStyle = on ? BACK : "#c3ccd8";
      g.fillText(label, x + w / 2, H - 12, w - 8);
    });
}
