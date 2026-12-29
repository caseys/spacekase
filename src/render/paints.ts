import { shineAs } from "./shine";
import * as THREE from "three/webgpu";
import { strongly } from "./vivid";
import { pluginImage } from "../plugins/files";
import {
  hostedData,
  inWorld,
  notLoaded,
  pluginFiles,
} from "../plugins/manifests";
import { baseId, isObj } from "../vessel/versions";
import { LIGHT } from "../quality";
import {
  PARTS,
  categoryOf,
  partDef,
  usual,
  type PartDef,
} from "../vessel/catalog";
import type { CPart, Compiled } from "../vessel/craft";
import { safeText } from "../vessel/partFile";
import { unshared } from "./merge";

/**
 * Paints: /plugins/<id>/paints/<name>.json, data and images only. A paint gives some of a part's surfaces
 * (its materials, by name) a new color, finish or image.
 *
 * Without a "for" it is a theme: it fits every part that has a surface it knows, those made after it included, and the
 * builder can paint the whole ship with it. "parts" makes exceptions for some kinds of part.
 *
 * On the game's own shapes an image wraps round the part: its left and right edges meet at the back, its middle is the
 * front (a capsule's hatch side), its top is the part's top. With a "size" it keeps that height in meters instead, and
 * repeats. A part with its own model uses that model's texture coordinates. Where a theme's image has nothing to wrap
 * round (a fin, an engine, a model), its main color is used.
 */
interface Surface {
  color?: string;
  image?: string;
  roughness?: number;
  metalness?: number;
  repeat?: [number, number];
}
type Surfaces = Record<string, Surface>;
interface Image {
  map: THREE.Texture;
  main: string;
  aspect: number;
}
interface Paint {
  id: string;
  name: string;
  for: string[] | null;
  size: number | null;
  surfaces: Surfaces;
  parts: Record<string, Surfaces>;
  images: Map<Surface, Image>;
}

/** What a theme that doesn't name a surface paints it as. */
const LIKE: Record<string, string> = {
  hull: "skin",
  stripes: "band",
  canopy: "band",
};
/** Kinds an image can be wrapped round. */
const ROUND = new Set([
  "tank",
  "solid",
  "nose",
  "adapter",
  "fairing",
  "pod",
  "decoupler",
]);
const round = (d: PartDef) =>
  !d.model && (ROUND.has(d.kind) || (d.kind === "part" && d.top && d.bottom));

/** The game's own: picked and worn as paints are, but they build the tanks of one fuel in another shape. */
const STYLES = [
  {
    id: "core.two-tanks",
    name: "Two tanks",
    shape: "twotanks",
    fuel: "kerolox",
  },
  {
    id: "core.classic-rocket",
    name: "Classic rocket",
    shape: "classicrocket",
    fuel: "kerolox",
  },
  {
    id: "core.shuttle-tank",
    name: "Shuttle tank",
    shape: "shuttletank",
    fuel: "hydrolox",
  },
  {
    id: "core.open-struts",
    name: "Open struts",
    shape: "openstruts",
    fuel: "hydrolox",
  },
] as const;
const canStyle = (s: (typeof STYLES)[number], d: PartDef) =>
  d.kind === "tank" &&
  d.fuel === s.fuel &&
  !d.shape &&
  !d.model &&
  d.rTop === d.rBot;

// ---- Patterns: the agency's colors laid on a part -------------------------------------------
/** The agency's colors by what they are for, never by what they are: the main one, the dark one beside it, the body. */
export type PaintRole = "main" | "second" | "body";
/** A patch of one of them on a round part's wall. Lengths in m, heights from the part's foot. */
export interface Zone {
  role: PaintRole;
  y0: number;
  y1: number;
  /** Where its middle is, in quarter turns round from the front; and how far round it goes: a share of the whole way, or m. With neither, all the way round. */
  at?: number;
  round?: number;
  wide?: number;
  /** m: one end higher than the other; the middle higher than the ends (a V); the top drawn up to a point from that far below it. */
  slant?: number;
  chevron?: number;
  point?: number;
  /** Its ends cut at 45 degrees: 1 rising to the right, -1 falling. */
  cut?: 1 | -1;
  /** Turns round the part between its foot and its top: its sides slant. */
  twist?: number;
}
/** The wall a pattern is laid on: from y0 to y1, smooth from there up (below it a tank has its ribbed skirt). */
export interface Wall {
  R: number;
  y0: number;
  y1: number;
  smooth: number;
}
export interface Pattern {
  id: string;
  name: string;
  /** The whole part in the color. */ skin?: "main";
  /** A joke: its slanted patches cut across the wall's facets, and the wall shows through them in speckles. */ speckled?: true;
  /** A plane's variant: the mode's bold shape, which its wings, tail and hulls show. */ flash?: string;
  /** What the part is made of under it, on a spaceplane or a lander: see UNDER. */
  under?: Under;
  /** Its zones on each kind of part that can wear it. */
  zones: Partial<Record<PartDef["kind"], (w: Wall) => Zone[]>>;
}

/** Heat tiles along a spaceplane's belly, gold foil all over a lander's tank. */
export type Under = "tiles" | "foil";
/** Every round kind wears the same zones: the builder of each gives the wall it has. */
const onRound = (lay: (w: Wall) => Zone[]): Pattern["zones"] => ({
  tank: lay,
  solid: lay,
  nose: lay,
  adapter: lay,
  part: lay,
  pod: lay,
  mono: lay,
  engine: lay,
});

/** Quarter turns that are so many m round a wall. */
const q = (m: number, R: number) => m / ((R * Math.PI) / 2);
/** Fine marks are sized in m for a part 2.4 m wide, and grow with the root of a wider one's width: fine on any size, lost on none. */
const fine = (R: number) => Math.sqrt(Math.max(1, R / 1.2));
/** The side a ship on the pad shows first, away from a tank's cables, in quarter turns: where marks go. */
const FRONT = 2;
/** For a slanted side at 45 degrees. */
const lean = (tall: number, R: number) => tall / (2 * Math.PI * R);

/** The bold shapes, which read from far off: their zones, and the wall they leave to marks (the side it is on in quarter turns). */
const BOLD: Record<
  string,
  {
    name: string;
    skin?: "main";
    lay: (w: Wall) => { zones: Zone[]; y0: number; y1: number; at: number };
  }
> = {
  // Vs round the part, pointing up: a wide one in the color, a thin dark one over it, a thin one in the color over that.
  chevron: {
    name: "Chevrons",
    lay(w) {
      const H = w.y1 - w.y0;
      const u = Math.min(w.R, H / 3.4);
      const rise = 0.8 * u;
      const y = w.y0 + H * 0.93 - rise;
      const v = (role: PaintRole, a: number, b: number) =>
        [0, 2].map((at): Zone => ({
          role,
          y0: y - a * u,
          y1: y - b * u,
          at,
          round: 0.5,
          chevron: rise,
        }));
      return {
        zones: [
          ...v("main", 1.66, 0.76),
          ...v("second", 0.58, 0.38),
          ...v("main", 0.2, 0),
        ],
        y0: w.smooth,
        y1: y - 1.9 * u,
        at: FRONT,
      };
    },
  },
  // A wide band most of the way round, its ends cut at 45 degrees, a piece of it after the gap, thin dark lines beside it.
  band: {
    name: "Cut band",
    lay(w) {
      const H = w.y1 - w.y0;
      const u = Math.min(w.R, H / 3.4);
      const y = w.y0 + H * 0.7;
      const piece = (
        role: PaintRole,
        a: number,
        b: number,
        at: number,
        round: number,
      ): Zone => ({
        role,
        y0: y + a * u,
        y1: y + b * u,
        at,
        round,
        twist: lean((b - a) * u, w.R),
      });
      return {
        zones: [
          piece("main", -0.5, 0.5, 0.9, 0.6),
          piece("main", -0.5, 0.5, 2.62, 0.07),
          piece("second", -0.82, -0.66, 2.6, 0.5),
          piece("second", 0.66, 0.78, 1.4, 0.3),
        ],
        y0: w.smooth,
        y1: y - 1.1 * u,
        at: FRONT,
      };
    },
  },
  // The color running up two sides and ending in a point, a thin dark line along each edge.
  spear: {
    name: "Spear",
    lay(w) {
      const H = w.y1 - w.y0;
      const wide = 1.05 * w.R;
      const off = q(wide / 2 + 0.16 * w.R, w.R);
      return {
        zones: [0, 2].flatMap((at): Zone[] => [
          {
            role: "main",
            y0: w.y0,
            y1: w.y0 + H * 0.95,
            at,
            wide,
            point: Math.min(1.3 * wide, H * 0.3),
          },
          ...[-off, off].map((o): Zone => ({
            role: "second",
            y0: w.y0,
            y1: w.y0 + H * 0.52,
            at: at + o,
            wide: 0.08 * w.R,
          })),
        ]),
        y0: w.smooth,
        y1: w.y0 + H * 0.9,
        at: FRONT + 1,
      };
    },
  },
  // Roll blocks: dark quarters at the foot, chequered in two rows where there is room, and one band in the color at the top.
  roll: {
    name: "Roll blocks",
    lay(w) {
      const H = w.y1 - w.y0;
      const rows = H > 3.2 * w.R ? 2 : 1;
      const tall = Math.min(1.1 * w.R, H * 0.2);
      const band = Math.min(0.45 * w.R, H * 0.1);
      return {
        zones: [
          ...Array.from({ length: rows * 2 }, (_, i): Zone => {
            const row = i >> 1;
            return {
              role: "second",
              y0: w.y0 + row * tall,
              y1: w.y0 + (row + 1) * tall,
              at: 0.5 + 2 * (i & 1) + row,
              round: 0.25,
            };
          }),
          { role: "main", y0: w.y1 - 1.6 * band, y1: w.y1 - 0.6 * band },
        ],
        y0: Math.max(w.smooth, w.y0 + rows * tall + 0.3),
        y1: w.y1 - 2.4 * band,
        at: FRONT,
      };
    },
  },
  // The whole of it in the color: a dark ring at each end, and one ring of the body.
  solid: {
    name: "In the color",
    skin: "main",
    lay(w) {
      const H = w.y1 - w.y0;
      const t = Math.min(0.3 * w.R, H * 0.06);
      const ring = w.y0 + H * 0.64;
      return {
        zones: [
          { role: "second", y0: w.y0, y1: w.y0 + t },
          { role: "second", y0: w.y1 - t, y1: w.y1 },
          { role: "body", y0: ring, y1: ring + t },
        ],
        y0: Math.max(w.smooth, w.y0 + 2 * t),
        y1: ring - t,
        at: FRONT,
      };
    },
  },
};
/** The fine marks, which reward coming close: neo-future, most of each on one side (at), on the wall from y0 to y1. over: on a part that is in the color already. */
const MARKS: Record<
  string,
  {
    name: string;
    lay: (
      f: { R: number; y0: number; y1: number; at: number },
      over: boolean,
    ) => Zone[];
  }
> = {
  // Two bars that end in 45 degree cuts, the second stepped sideways from the first; a broken dark line beside them.
  bars: {
    name: "Bars",
    lay(f, over) {
      const s = fine(f.R);
      const L = Math.min(f.y1 - f.y0, 5 * s);
      const bar = (
        role: PaintRole,
        a: number,
        b: number,
        x: number,
        wide: number,
        at = f.at,
      ): Zone => ({
        role,
        y0: f.y1 - L * (1 - a),
        y1: f.y1 - L * (1 - b),
        at: at + q(x * s, f.R),
        wide: wide * s,
        cut: 1,
      });
      const color = over ? "body" : "main";
      return [
        bar(color, 0.04, 0.6, -0.42, 0.3),
        bar(color, 0.5, 0.96, -0.02, 0.3),
        bar("second", 0.04, 0.26, 0.34, 0.06),
        bar("second", 0.3, 0.44, 0.34, 0.06),
        bar("second", 0.6, 0.96, 0.34, 0.06),
        bar("second", 0.2, 0.9, 0, 0.06, f.at + 2), // (the far side quiet: one thin line)
      ];
    },
  },
  // A row of slanted ticks, two small blocks off to one side, a half line round the top.
  ticks: {
    name: "Ticks",
    lay(f, over) {
      const s = fine(f.R);
      const F = f.y1 - f.y0;
      const x = (m: number) => f.at + q(m * s, f.R);
      const color = over ? "body" : "main";
      const foot = f.y0 + F * 0.12;
      const top = f.y1 - F * 0.16;
      const n = Math.max(3, Math.min(6, Math.floor((F * 0.4) / (0.11 * s))));
      const block = (
        role: PaintRole,
        a: number,
        b: number,
        at: number,
      ): Zone => ({
        role,
        y0: top - a * s,
        y1: top - b * s,
        at,
        wide: 0.24 * s,
      });
      return [
        ...Array.from({ length: n }, (_, i): Zone => ({
          role: "second",
          y0: foot + i * 0.11 * s,
          y1: foot + (i * 0.11 + 0.045) * s,
          at: x(0.22),
          wide: 0.42 * s,
          cut: 1,
        })),
        block(color, 0.24, 0, x(-0.42)),
        block(color, 0.56, 0.32, x(-0.42)),
        block("second", 0.67, 0.62, x(-0.42)),
        block(color, 0.24, 0, f.at + 2),
        {
          role: "second",
          y0: f.y1 - 0.045 * s,
          y1: f.y1,
          at: f.at,
          round: 0.4,
        },
      ];
    },
  },
  // A thin dark line up the part with breaks in it, a short bar in the color beside it, a small block on the other side.
  dash: {
    name: "Dashes",
    lay(f, over) {
      const s = fine(f.R);
      const F = f.y1 - f.y0;
      const x = (m: number) => f.at + q(m * s, f.R);
      const color = over ? "body" : "main";
      const up = (a: number) => f.y0 + F * a;
      return [
        ...[
          [0.05, 0.2],
          [0.24, 0.3],
          [0.34, 0.62],
          [0.66, 0.7],
          [0.74, 0.95],
        ].map(([a, b]): Zone => ({
          role: "second",
          y0: up(a),
          y1: up(b),
          at: f.at,
          wide: 0.06 * s,
        })),
        {
          role: color,
          y0: up(0.55),
          y1: Math.min(up(0.55) + 1.1 * s, f.y1),
          at: x(-0.3),
          wide: 0.22 * s,
          cut: -1,
        },
        {
          role: color,
          y0: up(0.16),
          y1: up(0.16) + 0.22 * s,
          at: x(0.3),
          wide: 0.22 * s,
        },
        {
          role: "second",
          y0: up(0.16) - 0.1 * s,
          y1: up(0.16) - 0.05 * s,
          at: x(0.3),
          wide: 0.22 * s,
        },
        {
          role: "second",
          y0: up(0.2),
          y1: up(0.9),
          at: f.at + 2,
          wide: 0.06 * s,
        },
      ];
    },
  },
};
/** Only what has room: nothing squeezed onto a short part, nothing past its ends. */
const fitting = (w: Wall, zones: Zone[]) =>
  zones.filter(
    (z) => z.y1 - z.y0 > 0.02 && z.y0 > w.y0 - 1e-6 && z.y1 < w.y1 + 1e-6,
  );
const marksOn = (m: string, over: boolean) => (w: Wall) => {
  const H = w.y1 - w.y0;
  const f = { R: w.R, y0: w.smooth + 0.1, y1: w.y1 - 0.1 * H, at: FRONT };
  return f.y1 - f.y0 < 0.6 ? [] : fitting(w, MARKS[m].lay(f, over));
};
const boldOn = (b: string, m?: string) => (w: Wall) => {
  const { zones, ...f } = BOLD[b].lay(w);
  return fitting(w, [
    ...zones,
    ...(m && f.y1 - f.y0 >= 0.6
      ? MARKS[m].lay({ R: w.R, ...f }, !!BOLD[b].skin)
      : []),
  ]);
};
/**
 * Every pattern there is. A pattern is one bold shape, one set of marks, or a pair of them: `core.<shape>`,
 * `core.<marks>`, `core.<shape>-<marks>`. Zones are filled in for tanks; other kinds wear the ones that name them.
 */
const PATTERNS: Pattern[] = [
  ...Object.entries(BOLD).flatMap(([b, bold]): Pattern[] => [
    {
      id: `core.${b}`,
      name: bold.name,
      skin: bold.skin,
      zones: onRound(boldOn(b)),
    },
    ...Object.entries(MARKS).map(([m, marks]): Pattern => ({
      id: `core.${b}-${m}`,
      name: `${bold.name}, ${marks.name.toLowerCase()}`,
      skin: bold.skin,
      zones: onRound(boldOn(b, m)),
    })),
  ]),
  ...Object.entries(MARKS).map(([m, marks]): Pattern => ({
    id: `core.${m}`,
    name: marks.name,
    zones: onRound(marksOn(m, false)),
  })),
  // What noses wear: all of it in the color, nothing on it.
  {
    id: "core.color",
    name: "The color",
    skin: "main",
    zones: { ...onRound(() => []), fin: () => [] },
  },
  // Nothing added, and the small orange bits of a ring left off: what stands beside a painted part.
  {
    id: "core.plain",
    name: "Plain",
    zones: { decoupler: () => [], adapter: () => [], shield: () => [] },
  },
  // What the mode gives all that is not a round wall: an angled flash on fins, wings and tails, rings on fairings and shrouds.
  {
    id: "core.flash",
    name: "Flash",
    zones: {
      fin: () => [],
      pod: () => [],
      fairing: () => [],
      decoupler: () => [],
    },
  },
  // A joke, for whoever wants it; no ship of the game's wears it. Two slanted bands, each half a turn, so that stacked tanks carry them on.
  {
    id: "core.barber-pole",
    name: "Barber pole",
    speckled: true,
    zones: {
      tank: (w) =>
        [0, 2].flatMap((at): Zone[] => [
          {
            role: "main",
            y0: w.y0,
            y1: w.y1,
            at: at + 0.4,
            round: 0.2,
            twist: 0.5,
          },
          {
            role: "second",
            y0: w.y0,
            y1: w.y1,
            at: at + 0.96,
            round: 0.03,
            twist: 0.5,
          },
        ]),
    },
  },
];
/** Each as a plane wears it in a mode (Cut band's as they are), and each with tiles or foil under it too, `core.bars.chevron.tiles`: a mode's, and not listed to pick from. */
const patternBy = new Map(
  PATTERNS.flatMap((p) => [
    p,
    ...["chevron", "spear", "roll", "solid"].map((flash): Pattern => ({
      ...p,
      id: `${p.id}.${flash}`,
      flash,
    })),
  ])
    .flatMap((p) => [
      p,
      ...(["tiles", "foil"] as const).map((under): Pattern => ({
        ...p,
        id: `${p.id}.${under}`,
        under,
      })),
    ])
    .map((p) => [p.id, p]),
);
/** Shapes of their own that are built to be painted: tanks, station and plane hulls, cockpits, a rover's parts. */
const PAINTABLE = new Set([
  "lighttank",
  "depot",
  "node",
  "habitat",
  "lab",
  "airlock",
  "cabin",
  "hold",
  "cockpit",
  "canopy",
  "flightdeck",
  "frame",
  "bed",
  "duorover",
  "duolong",
  "duolander",
  "shuttlenose",
  "shuttlebay",
  "shuttleadapter",
  "shuttlemount",
  "shuttleramp",
  "shuttletail",
  "shuttlestep",
  "wedgenose",
  "wedgecabin",
  "wedgebody",
  "wedgebay",
  "wedgeadapter",
  "wedgetwin",
  "wedgetail",
  "uptail",
  "inlet",
  "scoop",
  "propeller",
  "jet",
]);
/** A part of the game's own shape, of a kind the pattern has zones for; a tank only if it is straight. */
const canPattern = (p: Pattern, d: PartDef) =>
  !d.model &&
  !!p.zones[d.kind] &&
  // (a spaceplane's wings are shaped, and painted as fins are; a capsule takes the flash and nothing else)
  (d.kind === "fin" ||
    (d.shape
      ? PAINTABLE.has(d.shape)
      : d.kind === "pod"
        ? p.id === "core.flash"
        : !["part", "mono", "engine"].includes(d.kind))) &&
  (d.kind !== "tank" || d.rTop === d.rBot);
const patterned = new WeakMap<PartDef, Pattern>();
/** The pattern a part is built with (inStyle gave it). */
export const patternOf = (d: PartDef) => patterned.get(d);

const styled = new WeakMap<PartDef, Map<string, PartDef>>();
/** The part as its paint has it built: another shape if that is a style, itself with its pattern if that is one, else as it is. */
export function inStyle(d: PartDef, id: string | undefined): PartDef {
  const s = STYLES.find((s) => s.id === id);
  const p = id ? patternBy.get(id) : undefined;
  if (!(s && canStyle(s, d)) && !(p && canPattern(p, d))) return d;
  let of = styled.get(d);
  if (!of) styled.set(d, (of = new Map()));
  let as = of.get(id!);
  if (!as) {
    of.set(id!, (as = s ? { ...d, shape: s.shape } : { ...d })); // (kept: shapes are baked once for each)
    if (p) patterned.set(as, p);
  }
  return as;
}

// ---- Modes: a whole ship's paint ------------------------------------------------------------
/**
 * A mode gives each part of a ship its pattern, by its kind and where it sits, never by its name: the bold shape on
 * the top tank of the first stage, the marks on the other tanks, the color on noses, the flash on fins. A ship keeps its mode in
 * its `theme`; with none it wears the first one here. A part's own paint wins over the mode.
 */
const MODES: { id: string; name: string; bold?: string; marks?: string }[] = [
  { id: "core.ship.chevron", name: "Chevrons", bold: "chevron", marks: "bars" },
  { id: "core.ship.band", name: "Cut band", bold: "band", marks: "ticks" },
  { id: "core.ship.spear", name: "Spear", bold: "spear", marks: "dash" },
  { id: "core.ship.roll", name: "Roll blocks", bold: "roll", marks: "bars" },
  {
    id: "core.ship.solid",
    name: "Stage in the color",
    bold: "solid",
    marks: "ticks",
  },
  // As every ship was: nothing but each part's own thin bands.
  { id: "core.ship.rings", name: "Thin rings" },
];
const modeBy = new Map(MODES.map((m) => [m.id, m]));
/** What each part of a ship wears: its own paint, else what the ship's mode gives it, if that fits it. */
export function wornBy(c: Compiled): (p: CPart) => string | undefined {
  // (a theme that is no mode is a paint its parts carry themselves; a mode written on a part is no paint of its own)
  const mode = c.theme ? modeBy.get(c.theme) : MODES[0];
  const own = (p: CPart) =>
    p.paint && !modeBy.has(p.paint) ? p.paint : undefined;
  if (!mode?.bold) return own;
  const leaves = (p: CPart) => {
    const at = c.segments[p.seg]?.detach ?? -1;
    return at < 0 ? Infinity : at;
  };
  // The stage bodies; those on the ship's axis decide which stage is the first, if there are any.
  const bodies = c.parts.filter((p) =>
    ["tank", "solid"].includes(partDef(p.def).kind),
  );
  const onAxis = bodies.filter((p) => Math.hypot(p.pos[0], p.pos[2]) < 0.05);
  const pool = onAxis.length ? onAxis : bodies;
  const first = Math.min(...pool.map(leaves));
  // The top one of each column of the first stage has the bold shape: a stage is painted, not each tank of it.
  const tops = new Map<string, CPart>();
  for (const p of pool) {
    if (leaves(p) !== first) continue;
    const k = `${Math.round(p.pos[0] * 10)},${Math.round(p.pos[2] * 10)}`;
    const top = tops.get(k);
    if (!top || p.pos[1] > top.pos[1]) tops.set(k, p);
  }
  const bold = new Set(tops.values());
  // A plane with no tank at all: its longest piece of hull carries the bold shape.
  const winged = c.parts.some((p) => categoryOf(partDef(p.def)) === "Wings");
  let spine: CPart | undefined;
  if (winged && !bodies.length)
    for (const p of c.parts) {
      const d = partDef(p.def);
      if (d.kind !== "part" || !d.top || !d.bottom) continue;
      if (!paintFits(`core.${mode.marks}`, d)) continue;
      if (!spine || d.h > partDef(spine.def).h) spine = p;
    }
  // The marks go on the other bodies; where none of them can wear any, the bold one has the pair.
  const marked = bodies.some(
    (p) =>
      !bold.has(p) &&
      !own(p) &&
      paintFits(`core.${mode.marks}`, partDef(p.def)),
  );
  // A winged ship is a plane, whose hulls carry its livery; with a rocket besides, its belly is tiled.
  const rocket = c.parts.some((p) => {
    const e = partDef(p.def).engine;
    return !!e && (!e.air || !!e.modes?.some((m) => m.air === false));
  });
  // A lander's tanks: narrow ones that go where legs go, or that hold a tank with legs out to the side.
  const legged = new Set(
    c.parts.filter((p) => partDef(p.def).kind === "leg").map((p) => p.seg),
  );
  const fixedTo = (i: number) => c.parts.filter((p) => p.on === i);
  const lands = (p: CPart) =>
    legged.has(p.seg) ||
    fixedTo(c.parts.indexOf(p)).some(
      (r) =>
        partDef(r.def).kind === "radial" &&
        fixedTo(c.parts.indexOf(r)).some((q) => legged.has(q.seg)),
    );
  const pair = `core.${mode.bold}-${mode.marks}`;
  const marks = `core.${mode.marks}`;
  /** What has thin orange bits of its own: a decoupler, and a plate with engines up inside it. */
  const fitting = (d: PartDef) =>
    d.kind === "decoupler" ||
    d.kind === "shield" ||
    (d.kind === "adapter" &&
      Object.values(d.nodes ?? {}).some((n) => n.dir[1] < 0 && n.at[1] > 0));
  const shapeGets = (p: CPart, d: PartDef) => {
    // (an intake and a propeller's cowling are a plane's nose)
    if (
      d.kind === "nose" ||
      ["inlet", "scoop", "propeller"].includes(d.shape ?? "")
    )
      return "core.color";
    if (p === spine) return pair;
    if (d.kind === "tank" || d.kind === "solid") {
      if (!bold.has(p)) return marks;
      return marked ? `core.${mode.bold}` : pair;
    }
    if (d.kind === "adapter" || d.shape === "jet") return marks;
    if (d.shape === "frame" || d.shape === "bed") return pair;
    if (["duorover", "duolong", "duolander"].includes(d.shape ?? ""))
      return pair;
    return ["part", "mono", "pod"].includes(d.kind) ? marks : undefined; // (a hull or a cockpit)
  };
  // A plane shows the mode on its wings and tail, and on the hulls that stay with it.
  const flash = winged && mode.bold !== "band" ? `.${mode.bold}` : "";
  const given = (p: CPart): string | undefined => {
    const d = partDef(p.def);
    if (fitting(d)) {
      // Beside a painted part, above or below, it drops its own orange.
      const i = c.parts.indexOf(p);
      const beside = [...(p.on === undefined ? [] : [c.parts[p.on]])]
        .concat(fixedTo(i))
        .some((q) => !fitting(partDef(q.def)) && patternBy.has(wears(q) ?? ""));
      return beside ? "core.plain" : undefined;
    }
    // (nothing under the flash: no tiles, no foil)
    if (d.kind === "fin") return `core.flash${flash}`;
    if (d.kind === "pod" && !d.shape) return "core.flash";
    let id = shapeGets(p, d);
    if (!id || !paintFits(id, d)) return id;
    if (id !== "core.color" && leaves(p) === Infinity) id += flash;
    if (d.kind === "tank" && Math.max(d.rTop, d.rBot) <= 1.3 && lands(p))
      return `${id}.foil`;
    return winged && rocket ? `${id}.tiles` : id;
  };
  // Fairings and shrouds are no parts of their own here: the mode's paint is written on the compiled ship's.
  for (const shell of [...c.fairings, ...c.shrouds.filter((s) => !s.skirt)])
    if (
      (!shell.paint || modeBy.has(shell.paint)) &&
      paintFits("core.flash", partDef(shell.def))
    )
      shell.paint = "core.flash";
  const wears = (p: CPart) => {
    const mine = own(p);
    if (mine) return mine;
    const id = given(p);
    return id && paintFits(id, partDef(p.def)) ? id : undefined;
  };
  return wears;
}

const PAINTS = new Map<string, Paint>();
const isPart = (w: unknown) => PARTS.some((d) => d.id === w || d.kind === w);
/** Read the paints and load their images, so a painted part never shows bare first. */
export async function loadPaints() {
  const loader = new THREE.TextureLoader();
  await Promise.all(
    pluginFiles<any>({
      ...import.meta.glob<any>("/plugins/*/paints/*.json", {
        eager: true,
        import: "default",
      }),
      ...hostedData("paints"),
    }).map(async (f) => {
      const raw = f.value ?? {};
      const bad: string[] = [];
      const images = new Map<Surface, Image>();
      if (typeof raw.name !== "string") bad.push('"name" must be text');
      if (raw.for !== undefined) {
        if (!Array.isArray(raw.for) || !raw.for.length) {
          bad.push(
            '"for" must be a list of part kinds or ids (leave it out to fit every part)',
          );
        } else
          for (const w of raw.for)
            if (!isPart(w)) bad.push(`"for": there is no part or kind "${w}"`);
      }
      if (
        raw.size !== undefined &&
        !(typeof raw.size === "number" && raw.size >= 0.2 && raw.size <= 100)
      ) {
        bad.push('"size" must be meters, from 0.2 to 100');
      }
      const parts = isObj(raw.parts)
        ? (raw.parts as Record<string, Surfaces>)
        : {};
      if (raw.parts !== undefined && !isObj(raw.parts))
        bad.push('"parts" must give surfaces by part kind or id');
      for (const [w, s] of Object.entries(parts)) {
        if (!isPart(w)) bad.push(`"parts": there is no part or kind "${w}"`);
        if (!isObj(s)) bad.push(`parts.${w} must name surfaces`);
      }
      const all = [raw.surfaces ?? {}, ...Object.values(parts)].flatMap((s) =>
        Object.entries<Surface>(s ?? {}),
      );
      if (!all.length) bad.push('"surfaces" must name at least one surface');
      await Promise.all(
        all.map(async ([name, s]) => {
          if (!isObj(s)) {
            bad.push(`${name} must be { "color", "image" ... }`);
            return;
          }
          const unknown = Object.keys(s).filter(
            (k) =>
              !["color", "image", "roughness", "metalness", "repeat"].includes(
                k,
              ),
          );
          if (unknown.length)
            bad.push(`${name}: unknown ${unknown.join(", ")}`);
          if (!s.color && !s.image)
            bad.push(`${name} needs a "color" or an "image"`);
          if (s.color && !/^#[0-9a-f]{6}$/i.test(s.color))
            bad.push(`${name}.color must be like #ff8800`);
          for (const k of ["roughness", "metalness"] as const) {
            if (
              s[k] !== undefined &&
              !(typeof s[k] === "number" && s[k] >= 0 && s[k] <= 1)
            ) {
              bad.push(`${name}.${k} must be from 0 to 1`);
            }
          }
          if (
            s.repeat &&
            !(
              Array.isArray(s.repeat) &&
              s.repeat.length === 2 &&
              s.repeat.every((n) => Number.isInteger(n) && n > 0)
            )
          ) {
            bad.push(`${name}.repeat must be two whole numbers: around, up`);
          }
          if (!s.image || bad.length) return;
          const from = pluginImage(f.plugin, s.image);
          if (!from) {
            bad.push(`${name}.image: there is no "${s.image}" beside it`);
            return;
          }
          try {
            const url = await from;
            const t = await loader.loadAsync(url);
            t.colorSpace = THREE.SRGBColorSpace;
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.anisotropy = 8;
            if (s.repeat) t.repeat.set(...s.repeat);
            const im = t.image;
            if (LIGHT) t.image = atMost(im, 1024);
            images.set(s, {
              map: t,
              main: mainColor(im),
              aspect: im.width / im.height,
            });
          } catch {
            bad.push(`${name}.image: "${s.image}" could not be read`);
          }
        }),
      );
      if (bad.length) notLoaded(f.path, bad.join("; "));
      else {
        PAINTS.set(f.id, {
          id: f.id,
          name: safeText(raw.name),
          for: raw.for ?? null,
          size: raw.size ?? null,
          surfaces: raw.surfaces ?? {},
          parts,
          images,
        });
      }
    }),
  );
}
/** An image whose longer side is over `most`, drawn that small in the same shape; any other as it is. */
function atMost(im: HTMLImageElement, most: number) {
  const k = most / Math.max(im.width, im.height);
  if (k >= 1) return im;
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(im.width * k));
  c.height = Math.max(1, Math.round(im.height * k));
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(im, 0, 0, c.width, c.height);
  // (a canvas, not an ImageBitmap: WebGL would not flip that one, and the paint would be upside down)
  return c as unknown as HTMLImageElement;
}
/** The color there is most of in an image. */
function mainColor(im: HTMLImageElement) {
  const n = 48;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(im, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data;
  const bins = new Map<number, number[]>();
  for (let i = 0; i < px.length; i += 4) {
    const k = (px[i] >> 5) * 64 + (px[i + 1] >> 5) * 8 + (px[i + 2] >> 5);
    const b = bins.get(k) ?? [0, 0, 0, 0];
    b[0]++;
    for (let j = 0; j < 3; j++) b[j + 1] += px[i + j];
    bins.set(k, b);
  }
  const most = [...bins.values()].reduce((a, b) => (b[0] > a[0] ? b : a));
  return `#${most
    .slice(1)
    .map((v) =>
      Math.round(v / most[0])
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** A part's surfaces by name; partmesh.ts, which builds them, says. */
let surfacesOf: (d: PartDef) => Iterable<string> = () => [];
const known = new Map<string, string[]>();
export const tellSurfaces = (f: typeof surfacesOf) => {
  surfacesOf = f;
};
/** These parts' models have come: they have other surfaces now. */
export const forgetSurfaces = (parts: Set<string>) => {
  for (const id of [...known.keys()])
    if (parts.has(baseId(id))) known.delete(id);
};
const surfaceNames = (d: PartDef) => {
  let s = known.get(d.id);
  if (!s) known.set(d.id, (s = [...surfacesOf(d)]));
  return s;
};

/** How a paint does one surface of a part: for that very part if it says, then its kind, then any. */
function surfaceFor(p: Paint, d: PartDef, name: string): Surface | null {
  for (const n of p.for || !LIKE[name] ? [name] : [name, LIKE[name]]) {
    const s = p.parts[usual(d)]?.[n] ?? p.parts[d.kind]?.[n] ?? p.surfaces[n];
    if (s) return s;
  }
  return null;
}
const fits = (p: Paint, d: PartDef) =>
  p.for
    ? p.for.includes(usual(d)) || p.for.includes(d.kind)
    : surfaceNames(d).some((n) => surfaceFor(p, d, n));
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);
/** Not those of a mod that stays out of this world, except one worn already. */
const offered = (p: Paint, worn?: string) =>
  p.id === worn || inWorld(p.id.split(".")[0]);
interface Listed {
  id: string;
  name: string;
}
/** The paints, styles and patterns every one of these parts can wear. */
export const paintsFor = (parts: PartDef[], worn?: string): Listed[] =>
  [
    ...STYLES.filter((s) => parts.every((d) => canStyle(s, d))),
    ...PATTERNS.filter((p) => parts.every((d) => canPattern(p, d))),
    ...[...PAINTS.values()].filter(
      (p) => offered(p, worn) && parts.every((d) => fits(p, d)),
    ),
  ].sort(byName);
/** Those for a whole ship: the modes, the one a ship wears with none first; then the joke, which is written on the tanks as a style is; then the styles, which go on the tanks that can have them, and the paints that fit every part. */
export const themes = (worn?: string): Listed[] => [
  ...MODES,
  patternBy.get("core.barber-pole")!,
  ...[
    ...STYLES,
    ...[...PAINTS.values()].filter((p) => !p.for && offered(p, worn)),
  ].sort(byName),
];
/** Can this part wear it? (A mode is the ship's, and no part's.) */
export const paintFits = (id: string, d: PartDef) => {
  const s = STYLES.find((s) => s.id === id);
  if (s) return canStyle(s, d);
  const pat = patternBy.get(id);
  if (pat) return canPattern(pat, d);
  const p = PAINTS.get(id);
  return !!p && fits(p, d);
};

function dye(
  m: THREE.MeshStandardMaterial,
  p: Paint,
  s: Surface,
  wrap: boolean,
) {
  const im = p.images.get(s);
  if (m.map) m.normalMap = null; // (its seams are the drawing's)
  m.map = im && wrap ? im.map : null;
  m.color.set(s.color ?? "#ffffff");
  if (im && !wrap) m.color.multiply(new THREE.Color(im.main));
  if (s.roughness !== undefined) m.roughness = s.roughness;
  if (s.metalness !== undefined) m.metalness = s.metalness;
  return strongly(m);
}
/** Painted copies of materials, kept: the same paint on many parts is one material. */
const painted = new Map<THREE.Material, Map<Surface, THREE.Material[]>>();
function paintedCopy(
  p: Paint,
  s: Surface,
  base: THREE.MeshStandardMaterial,
  wrap: boolean,
) {
  let of = painted.get(base);
  if (!of) painted.set(base, (of = new Map()));
  let two = of.get(s);
  if (!two) of.set(s, (two = []));
  return (two[+wrap] ??= dye(shineAs(base.clone(), base), p, s, wrap));
}

/**
 * Paint a freshly built part (not yet placed). A paint that's gone, or doesn't fit, leaves it as it is.
 * shell: a fairing or shroud, as high and wide as that.
 */
export function applyPaint(
  g: THREE.Object3D,
  d: PartDef,
  id: string | undefined,
  shell?: { h: number; r: number },
) {
  const p = id ? PAINTS.get(id) : undefined;
  if (!p || (!shell && !fits(p, d)) || (shell && p.for && !fits(p, d))) return;
  // A paint for certain parts knows what its image goes on; a theme's only goes where it can be wrapped.
  const can = !!p.for || !!shell || round(d);
  const h = shell?.h ?? d.h;
  const r = shell?.r ?? Math.max(d.rTop, d.rBot);
  g.updateMatrixWorld(true);
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const all = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const how = all.map((m) => surfaceFor(p, d, m.name));
    if (!how.some(Boolean)) return;
    const next = all.map((m, i) =>
      how[i] ? paintedCopy(p, how[i], m as THREE.MeshStandardMaterial, can) : m,
    );
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
    const im =
      can && !d.model
        ? how.map((s) => s && p.images.get(s)).find(Boolean)
        : null;
    if (im) {
      mesh.geometry = wrapped(
        mesh.geometry,
        mesh.matrixWorld,
        p.size
          ? Math.max(1, Math.round((2 * Math.PI * r) / (p.size * im.aspect)))
          : 1,
        1 / (p.size ?? h),
      );
    }
  });
}

/** A copy of a shape with texture coordinates wrapped round the part's axis (whole times), and up its height (per meter). */
function wrapped(
  from: THREE.BufferGeometry,
  at: THREE.Matrix4,
  times: number,
  up: number,
) {
  const g = from.index ? unshared(from) : from.clone();
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    const u: number[] = [];
    const onAxis: number[] = [];
    for (let j = 0; j < 3; j++) {
      v.fromBufferAttribute(pos, i + j).applyMatrix4(at);
      if (Math.hypot(v.x, v.z) < 1e-4) onAxis.push(j);
      u[j] = 0.5 + Math.atan2(-v.x, -v.z) / (2 * Math.PI);
      uv[(i + j) * 2 + 1] = v.y * up;
    }
    const off = [0, 1, 2].filter((j) => !onAxis.includes(j));
    // A triangle across the back, where the edges meet: carry on past the right edge, not back over the whole image.
    if (
      off.length &&
      Math.max(...off.map((j) => u[j])) - Math.min(...off.map((j) => u[j])) >
        0.5
    ) {
      for (const j of off) if (u[j] < 0.5) u[j] += 1;
    }
    for (const j of onAxis)
      u[j] = off.length ? off.reduce((a, k) => a + u[k], 0) / off.length : 0.5;
    for (let j = 0; j < 3; j++) uv[(i + j) * 2] = 0.5 + (u[j] - 0.5) * times; // the middle of the image stays in front
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}
