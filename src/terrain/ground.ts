/**
 * The measures of a launch site and what stands at it. Pure numbers, in metres along the pad's axes: nothing here knows
 * of sites or planets, so both the layout (base.ts) and the sites (sites.ts, which hands all of this on) can use it.
 */
import { hillUp } from "./hill";
import { RING, ringUp } from "./ring";

/** The pad deck stands this far above the ground around it; deck half-size and trench half-width, m. */
export const PAD_RAISE = 7;
export const PAD_HALF = 22;
export const TRENCH_HALF = 4.5;
/** Ramps up to the deck at its north and south ends: how far they run, and between which z. */
export const RAMP = { L: 34, z0: 7, z1: 19 };
/** Stairs up the west side, behind the tower, and the same up the east side, over the flame trench from it: half their width, two flights of so many steps and m, and the landing between. */
export const STAIRS = { half: 2.2, run: 6, rest: 2, steps: 20 };
/**
 * A launch pad, by the level of its base: 0 a camp's slab with a stand on it, 1 a field station's steel deck, 2 the big one, 3 and 4 the heavy ones that can take its place.
 * raise: how far its deck (what a ship stands on) is over the ground. half: half the deck. trench: half the opening in it.
 * slab: the deck is only a stand, and round it the pad is this high. stand: how far from its middle a ship has something to stand on.
 */
export interface PadKind {
  level: number;
  raise: number;
  half: number;
  trench: number;
  stand: number;
  slab?: number;
  ramp?: { L: number; z0: number; z1: number };
  stairs?: { half: number; run: number; rest: number; steps: number };
  /** A heavy one, with the heavy tower: a round hill of terraces with one chute for the fire (hill.ts), or a ring on legs (ring.ts). It has no trench, ramps or stairs of the other kind. */ heavy?:
    "hill" | "ring";
  /** Where roads end at a heavy one: at the transport's bay, and at the foot of its ramp. */ feet?: [
    n: number,
    e: number,
  ][];
  /** Where roads end, m north of its middle (and as far south), and east. */ foot: [
    n: number,
    e: number,
  ];
}
/** The ground round what a ship stands on, m from the deck: below it at a camp, whose deck is only a stand. */
export const floorOf = (pad: PadKind) => (pad.slab ?? pad.raise) - pad.raise;
export const PAD_KINDS: readonly PadKind[] = [
  {
    level: 0,
    raise: 1.5,
    half: 6,
    trench: 0,
    stand: 1.4,
    slab: 0.3,
    foot: [8, 0],
  },
  {
    level: 1,
    raise: 3,
    half: 12,
    trench: 2.7,
    stand: 3.2,
    ramp: { L: 16, z0: 5, z1: 11 },
    stairs: { half: 1.3, run: 2.6, rest: 1.2, steps: 8 },
    foot: [32, -8],
  },
  {
    level: 2,
    raise: PAD_RAISE,
    half: PAD_HALF,
    trench: TRENCH_HALF,
    stand: 3.2,
    ramp: RAMP,
    stairs: STAIRS,
    foot: [60, -12],
  },
  {
    level: 3,
    raise: 9,
    half: 19,
    trench: 0,
    stand: 3.2,
    heavy: "hill",
    foot: [64, -20],
    feet: [
      [-64, -20],
      [48, 36],
    ],
  },
  {
    level: 4,
    raise: RING.y,
    half: 32, // (its lamps stand out on the apron)
    trench: 0,
    stand: 3.2,
    heavy: "ring",
    foot: [64, -20],
    feet: [
      [-64, -20],
      [60, -20],
    ],
  },
];
/** A heavy pad: it stands at a base like any other building, beside the pad in the middle, and ships start from it too. */
export type PadBuilding = "heavypad" | "ringpad";
export const isPad = (b: { kind: string }) =>
  b.kind === "heavypad" || b.kind === "ringpad";
/** One from before they had a place of their own: it stands in the middle, instead of the concrete pad, until it is moved. */
export const inMiddle = (b: { kind: string; n?: number; e?: number }) =>
  isPad(b) && !b.n && !b.e;
/** How far from the pad's middle, to the west, there is level ground to drive on: what can only drive starts there. */
export const besidePad = (pad: PadKind) => (pad.heavy ? 66 : 50);
/** The one at a site where these stand: what a camp or a field station is made round says which (none: the big one). */
export const padFor = (
  built: readonly { kind: string; n?: number; e?: number }[] | undefined,
): PadKind =>
  PAD_KINDS[
    built?.some((b) => b.kind === "camp")
      ? 0
      : built?.some((b) => b.kind === "field")
        ? 1
        : ({ heavypad: 3, ringpad: 4 }[
            (built?.find(inMiddle)?.kind ?? "") as PadBuilding
          ] ?? 2)
  ];
/** How far up the stairs go, s m in from their foot. */
export const stairsUp = (s: number, { raise, stairs } = PAD_KINDS[2]) =>
  stairs
    ? (raise / 2) *
      (Math.max(0, Math.min(1, s / stairs.run)) +
        Math.max(0, Math.min(1, (s - stairs.run - stairs.rest) / stairs.run)))
    : 0;
/** How high the ramps and stairs stand over the ground at y, z along the pad's axes, m (0: not there). */
export function wayUp(pad: PadKind, y: number, z: number): number {
  if (pad.heavy)
    return (pad.heavy === "hill" ? hillUp : ringUp)(y, -z, pad.stand);
  const { ramp, stairs, raise, half } = pad;
  const a = Math.abs(y) - half;
  const b = Math.abs(z) - half;
  if (ramp && a >= 0 && a < ramp.L && z > ramp.z0 && z < ramp.z1)
    return raise * (1 - a / ramp.L);
  const long = stairs ? 2 * stairs.run + stairs.rest : 0;
  return stairs && b >= 0 && b < long && Math.abs(y) < stairs.half
    ? stairsUp(long - b, pad)
    : 0;
}
/** A runway: half its length between the thresholds; half its plot and half its tarmac with the shoulders, along and across (the plot in base.ts's CELLs); how far in from the threshold a pilot aims; how far along from its middle the last building beside it can be, and where the signs are that tell what is left. */
export interface Runway {
  half: number;
  plot: [number, number];
  tar: [number, number];
  aim: number;
  along: number;
  signs: number[];
  /** A plain strip for light planes, of mown grass or rolled gravel: few lights, and nothing has its doors to it. thick: how far it stands over the ground. */ plain?: {
    of: "grass" | "gravel";
    thick: number;
  };
  /** It is a mod's, and drawn as its model is. */ mod?: true;
}
/** What all of them are across: half the runway, its shoulders and its plot; thick: how far the tarmac stands over the ground. */
export const LANE = { wide: 22.5, tar: 30, plot: 40, thick: 0.16 };
const runway = (half: number, aim: number, signs: number[]): Runway => ({
  half,
  plot: [half + 20, LANE.plot],
  tar: [half + 18, LANE.tar],
  aim,
  along: 4 * Math.floor((half - aim - 34) / 4),
  signs,
});
const plain = (
  half: number,
  wide: number,
  plot: number,
  of: "grass" | "gravel",
  thick: number,
): Runway => ({
  half,
  plot: [half + 20, plot],
  tar: [half + 8, wide],
  aim: 60,
  along: 0,
  signs: [],
  plain: { of, thick },
});
/** The last m of the tarmac at each end slope down to this high, m: no kerb for whoever comes down short of it. */
export const SLOPES_DOWN = 10;
const LIP = 0.04;
/** How high its surface stands over the level ground, x m along it from its middle. */
export function surfaceUp(r: Runway, x: number): number {
  if (r.plain) return r.plain.thick;
  const left = Math.max(0, Math.min(1, (r.tar[0] - Math.abs(x)) / SLOPES_DOWN));
  return LIP + (LANE.thick - LIP) * left;
}
/** How high the verge along tarmac lies at most: just under the roads that come on. */
const SHELF = 0.1;
/** The same of the verge, `out` m from the edge of the surface, which stands `top` m high there. */
export function vergeUp(r: Runway, out: number, top: number): number {
  const down = (from: number, to: number) =>
    Math.max(0, Math.min(1, (to - out) / (to - from)));
  if (r.mod) return 0; // (its model has none)
  if (r.plain) return top * down(0, 1.6);
  const shelf = Math.min(SHELF, top);
  // (over the edge itself in the length of a small wheel's tread)
  return shelf * down(0.7, 1.3) + (top - shelf) * down(0, 0.3);
}
/** How high a runway or its verge stands over the level ground, x m along it and z m across from its middle, for wheels as it is drawn (render/runway.ts). paved: its surface alone counts. */
export function runwayUp(r: Runway, x: number, z: number, paved = false) {
  const past = Math.max(0, Math.abs(x) - r.tar[0]);
  const aside = Math.max(0, Math.abs(z) - r.tar[1]);
  const top = surfaceUp(r, x);
  if (!past && !aside) return top;
  return paved ? 0 : vergeUp(r, Math.hypot(past, aside), top);
}
export const RUNWAYS = {
  runway: { ...runway(1000, 335, [-500, 0, 500]), along: 600 },
  airstrip: runway(600, 250, [-200, 200]),
  gravel: plain(300, 14, 20, "gravel", 0.1),
  grass: plain(200, 11, 16, "grass", 0.06),
} satisfies Record<string, Runway>;
export type RunwayKind = keyof typeof RUNWAYS;
/** The measures of a runway (undefined: that kind of building isn't one). */
export const runwayOf = (kind: string): Runway | undefined =>
  Object.hasOwn(RUNWAYS, kind) ? RUNWAYS[kind as RunwayKind] : theirs.get(kind);
/** Those of mods. */
const theirs = new Map<string, Runway>();
/** long, wide: its paved surface, m. thick: how high that is over the ground. */
export function addRunway(
  kind: string,
  long: number,
  wide: number,
  thick: number,
) {
  const up = (m: number) => Math.ceil(m / CELL) * CELL;
  theirs.set(kind, {
    half: long / 2 - 18,
    plot: [up(long / 2 + 2), up(wide / 2 + 6)],
    tar: [long / 2, wide / 2],
    aim: 60,
    along: 0,
    signs: [],
    plain: { of: "gravel", thick },
    mod: true,
  });
}
/** How far the approach lights reach out past each threshold, m. */
export const APPROACH = 330;
/** What can stand beside a runway with its doors to it, and half its plot, across and front to back. */
export const BERTHS: Record<string, [number, number] | undefined> = {
  canvas: [16, 16],
  hangar: [24, 24],
  longhangar: [36, 32],
  leanto: [12, 12],
  garage: [18, 16],
  lab: [22, 20],
};
/** The taxiway from its doors to the runway: half its width, and how far the plots are apart, m. */
export const TAXI = { half: 11, gap: 8 };
interface Put {
  kind: string;
  n: number;
  e: number;
  turn: number;
}
/** North and east of a building's own x (to its left) and z (to its front), for each quarter turn. */
const AXES: [x: [number, number], z: [number, number]][] = [
  [
    [1, 0],
    [0, 1],
  ],
  [
    [0, -1],
    [1, 0],
  ],
  [
    [-1, 0],
    [0, -1],
  ],
  [
    [0, 1],
    [-1, 0],
  ],
];
/** Where n, e is from a runway's middle, along it and to its road side; and back. */
export function fromRunway(
  r: Put,
  n: number,
  e: number,
): [x: number, z: number] {
  const [x, z] = AXES[r.turn];
  return [
    (n - r.n) * x[0] + (e - r.e) * x[1],
    (n - r.n) * z[0] + (e - r.e) * z[1],
  ];
}
export function byRunway(r: Put, x: number, z: number): [n: number, e: number] {
  const [a, b] = AXES[r.turn];
  return [r.n + a[0] * x + b[0] * z, r.e + a[1] * x + b[1] * z];
}
/** How far from a runway's middle line the middle of one beside it is, m. */
export const berthAt = (kind: string) =>
  LANE.plot + TAXI.gap + (BERTHS[kind]?.[1] ?? 0);
/** What stands by a runway's edge and has to stay: along it, its side (1: the road's), and half the room it takes. */
const fixedBy = (r: Runway): [x: number, side: number, half: number][] => [
  [0, 1, 17],
  ...r.signs.map((x): [number, number, number] => [x, -1, 2]),
  [70, -1, 3],
];
/** Is there room for a taxiway at x along a runway, on this side? */
export const taxiRoom = (r: Runway, x: number, side: number) =>
  !r.plain &&
  Math.abs(x) <= r.along &&
  !fixedBy(r).some(
    ([at, s, half]) => s === side && Math.abs(x - at) < half + TAXI.half,
  );
/** What has to stay clear round a runway besides its plot, in its own axes: its glide path lights and mast, and the way in over its approach lights. */
export function keepClear(
  r: Runway,
): [x0: number, x1: number, z0: number, z1: number][] {
  if (r.plain) {
    return [-1, 1].map((s) => [
      s > 0 ? r.plot[0] : -r.plot[0] - 60,
      s > 0 ? r.plot[0] + 60 : -r.plot[0],
      -r.tar[1],
      r.tar[1],
    ]); // nothing tall at its ends
  }
  return [-1, 1].flatMap((s): [number, number, number, number][] => {
    const span = (a: number, b: number): [number, number] =>
      s > 0 ? [a, b] : [-b, -a];
    return [
      [...span(r.plot[0], r.half + APPROACH + 30), -22, 22],
      [...span(r.half - r.aim - 4, r.half - r.aim + 4), ...span(36, 69)],
      [...span(r.half - r.aim + 26, r.half - r.aim + 40), ...span(-68, -56)],
    ];
  });
}
/** The runway b stands beside with its doors to it, and where along it (null: none). */
export function berthOf<T extends Put>(
  list: readonly T[],
  b: Put,
): { runway: T; x: number; side: number } | null {
  if (!BERTHS[b.kind]) return null;
  for (const r of list) {
    const spec = runwayOf(r.kind);
    if (!spec) continue;
    const [x, z] = fromRunway(r, b.n, b.e);
    const side = Math.sign(z);
    if (
      Math.abs(z) === berthAt(b.kind) &&
      (r.turn + (side > 0 ? 2 : 0)) % 4 === b.turn &&
      taxiRoom(spec, x, side)
    ) {
      return { runway: r, x, side };
    }
  }
  return null;
}
/** Round a site the ground is level this far out, and as nature left it from here on, m. */
export const LEVEL = 160;
export const APRON = 500;
/** From level ground to nature's, m. */
export const EASE = APRON - LEVEL;
/** The grid buildings stand on, m. */
export const CELL = 4;
/** How far from the pad anything can stand, on ground levelled for it, m. Its road goes there over graded ground too. */
export const OUT = 400;
/** Round such a plot, and along its road, the ground is nature's from here on, m; and how far it may be from level to begin with. */
export const SHORT = 160;
export const DIG = 60;
/** Round a runway the bank of a deep cut or fill goes on climbing beyond that, and by CUT m out it has met nature's ground. */
export const CUT = 1200;
/** How far over the level ground a bank is, m metres out from it, where nature's is h over it: gentle for the first 80 m, and no steeper than 27° for what is more. */
export function bankAt(h: number, m: number): number {
  const a = Math.abs(h);
  const ease = (x: number) => {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  const all = ease((m - 880) / (CUT - 880));
  const more =
    0.15 * Math.max(0, Math.min(m, EASE)) + 0.5 * Math.max(0, m - EASE);
  return (
    Math.sign(h) *
    (Math.min(a, 80) * ease(m / EASE) +
      Math.min(Math.max(0, a - 80), all < 1 ? more / (1 - all) : Infinity))
  );
}

/** A level plot along the pad's axes, m: its middle (north, z) and half its size. */
export interface Strip {
  /** A runway's: the building it is. */ id?: string;
  y: number;
  z: number;
  hy: number;
  hz: number;
  /** On a runway: how far in from the sides of its plot its surface begins, and its measures. */ side?: number;
  way?: Runway;
  /** A runway taken from its far end: a plane starts there, going west. */ back?: true;
}
/** The deck of a pad that a mod brings (terrain/base.ts). */
export interface Deck {
  id: string;
  name: string;
  /** Where a ship starts, along the pad's axes, m. */ y: number;
  z: number;
  /** Its boxes along the pad's axes, and how high each is over the ground. */ boxes: (Strip & {
    top: number;
  })[];
}
/** How far from the end of a runway's plot a plane starts, m. */
export const START_IN = 60;
/**
 * What runways are covered with. grip: of a wheel's hold on dry tarmac (the wet takes its share of that, sim/weather.ts). roll: times what it takes to
 * roll there, which is 1% of the weight on tarmac here. A tire's hold: 0.85 on asphalt and 0.6 on gravel (Wong, Theory of Ground Vehicles);
 * 0.72 on asphalt and 0.35 on dry grass (engineeringtoolbox.com, friction coefficients). Rolling: 2% on rolled gravel (Bosch, Automotive Handbook), 5% on
 * short grass (Marchman, Aerodynamics and Aircraft Performance).
 */
export const SURFACES = {
  tarmac: { grip: 1, roll: 1 },
  gravel: { grip: 0.7, roll: 2 },
  grass: { grip: 0.5, roll: 5 },
};
export type Surface = keyof typeof SURFACES;
/** A runway's. (A mod's counts as paved, whatever its model shows.) */
export const surfaceOf = (r: Runway): Surface =>
  (!r.mod && r.plain?.of) || "tarmac";
/** What a wheel rolls on at a place along the pad's axes, by the runway whose plot that is; everything else, open ground too, is as tarmac. */
export function surfaceAt(strips: readonly Strip[], y: number, z: number) {
  const on = strips.find((q) => q.way && toPlot(q, y, z) === 0);
  return SURFACES[on?.way ? surfaceOf(on.way) : "tarmac"];
}
/** The usable length of a runway, m: from where a plane starts to its far threshold. */
export const roomOn = (r: Runway) => r.half + r.plot[0] - START_IN;
/** Metres from a place along the pad's axes to a plot (0: on it). */
export const toPlot = (q: Strip, y: number, z: number) =>
  Math.hypot(
    Math.max(0, Math.abs(y - q.y) - q.hy),
    Math.max(0, Math.abs(z - q.z) - q.hz),
  );
