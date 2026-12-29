import { LAUNCH_SITE } from "../config";
import { BODIES } from "../sim/bodies";
import {
  buildingOf,
  deckOf,
  isMod,
  isRunway,
  layOut,
  lotsOf,
  plot,
  roofsOf,
  type Built,
} from "./base";
import { inShack, inYard, shackSpot } from "./shack";
import {
  APRON,
  BERTHS,
  CUT,
  EASE,
  LANE,
  LEVEL,
  PAD_RAISE,
  SHORT,
  START_IN,
  TAXI,
  bankAt,
  berthOf,
  byRunway,
  inMiddle,
  isPad,
  padFor,
  runwayOf,
  runwayUp,
  toPlot,
  wayUp,
  type Deck,
  type PadKind,
  type Strip,
} from "./ground";
export * from "./ground";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "../sim/vec";

/**
 * Launch sites. The ground is levelled under each, so every thread that asks for heights (the sim, the predictor,
 * the tile builders…) has to be told the same list: setSites(). Nothing here reads the world or the page.
 */
export interface Site {
  id: string;
  name: string;
  body: number;
  /** planet-fixed, unit */ dir: Vec3;
  /** the deck, m above the body's radius */ height: number;
  /** what stands round the pad (none: absent) */ built?: Built[];
}
/** The pad's own axes in the planet's frame: up, north (along the flame trench), and z, which is west. */
export interface Placed extends Site {
  up: Vec3;
  north: Vec3;
  z: Vec3;
  /** Its pad, which goes by what stands there; the ground round it and the deck a ship stands on, m above the body's radius. (height is the deck of the big pad, whatever is there.) */
  pad: PadKind;
  ground: number;
  deck: number;
  // Where its ground is level besides round the pad, all at the pad's height:
  /** its runways, the longest first: planes start on that one */ strips: Strip[];
  /** pads and runways from mods, to start from */ decks: Deck[];
  /** Heavy pads beside its own: each a place like a site, with its own middle and axes (own: the building's id). */ pads: Placed[];
  own?: string;
  /** the plots of what stands beside them, and the taxiways between: tarmac all over */ yard: Strip[];
  /** the plots of what stands further out than the pad's own level ground, and the roads there */ lots: Strip[];
  /** how far from the pad any of it changes the ground, m */ reach: number;
}
/** The site every world starts with. Its island is part of the planet (terrain/height.ts). */
export const HOME: Site = {
  id: "home",
  name: "Home island",
  body: 0,
  dir: LAUNCH_SITE,
  height: 40,
};
/** x, z in a building's own axes, along the pad's. */
const fromBuilding = (
  b: Built,
  x: number,
  z: number,
): [y: number, z: number] => {
  const a = (b.turn * Math.PI) / 2;
  const [c, n] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
  return [b.n + x * c + z * n, -(b.e - x * n + z * c)];
};
function deckAt(b: Built): Deck[] {
  if (!isMod(b.kind)) return [];
  const { launch, name } = buildingOf(b.kind);
  if (!launch) return [];
  const [y, z] = fromBuilding(b, launch.at[0], launch.at[2]);
  return [
    {
      id: b.id,
      name,
      y,
      z,
      boxes: deckOf(b.kind).map(([x0, x1, , top, z0, z1]) => {
        const [p, q] = [fromBuilding(b, x0, z0), fromBuilding(b, x1, z1)];
        return {
          y: (p[0] + q[0]) / 2,
          z: (p[1] + q[1]) / 2,
          hy: Math.abs(p[0] - q[0]) / 2,
          hz: Math.abs(p[1] - q[1]) / 2,
          top,
        };
      }),
    },
  ];
}
/** The place that heavy pad b of site s is. */
function padPlace(s: Omit<Placed, "pads">, b: Built): Placed {
  const L = BODIES[s.body].radius + s.ground;
  const [c, n] = [(b.turn + 1) % 4, b.turn].map((q) =>
    Math.round(Math.sin((q * Math.PI) / 2)),
  );
  const up = norm(
    add(scale(s.up, L), add(scale(s.north, b.n), scale(s.z, -b.e))),
  );
  const ahead = add(scale(s.north, c), scale(s.z, n));
  const north = norm(sub(ahead, scale(up, dot(ahead, up))));
  const pad = padFor([{ kind: b.kind }]);
  return {
    ...s,
    dir: up,
    up,
    north,
    z: cross(up, north),
    pad,
    deck: s.ground + pad.raise,
    strips: [],
    decks: [],
    yard: [],
    lots: [],
    pads: [],
    own: b.id,
  };
}
/** A site's own pad, and the heavy ones beside it. */
export const padsOf = (s: Placed) => [s, ...s.pads];
/** Which pad it is, for what is kept about it: its site is made anew with every change there. */
export const padKey = (s: Placed) => `${s.body} ${s.id} ${s.own ?? ""}`;
/** The one of those nearest to a planet-fixed point. */
export const padBy = (s: Placed, pf: Vec3) =>
  s.pads.reduce((best, p) => (dot(p.up, pf) > dot(best.up, pf) ? p : best), s);
export function placed(s: Site): Placed {
  const up = norm(s.dir);
  const ref: Vec3 = Math.abs(up[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0];
  const north = norm(sub(ref, scale(up, dot(ref, up))));
  const built = s.built ?? [];
  const strips = built
    .flatMap((b): Strip[] => {
      const r = runwayOf(b.kind);
      return r
        ? [
            {
              id: b.id,
              y: b.n,
              z: -b.e,
              hy: r.plot[b.turn % 2],
              hz: r.plot[1 - (b.turn % 2)],
              side: r.plot[1] - r.tar[1],
              way: r,
            },
          ]
        : [];
    })
    .sort((p, q) => Math.max(q.hy, q.hz) - Math.max(p.hy, p.hz));
  const yard = built.flatMap((b): Strip[] => {
    const at = strips.length ? berthOf(built, b) : null;
    if (!at) return [];
    const [x, z] = BERTHS[b.kind]!;
    const near = LANE.plot + TAXI.gap;
    const [n, e] = byRunway(at.runway, at.x, (at.side * (LANE.tar + near)) / 2);
    const turned = b.turn % 2;
    const deep = (near - LANE.tar) / 2 + 0.5; // (a little into both, so there is no seam)
    return [
      { y: b.n, z: -b.e, hy: turned ? z : x, hz: turned ? x : z },
      {
        y: n,
        z: -e,
        hy: turned ? deep : TAXI.half,
        hz: turned ? TAXI.half : deep,
      },
    ];
  });
  const lots = lotsOf(built);
  const far = (list: Strip[], bank: number) =>
    list.map(
      (q) => Math.hypot(Math.abs(q.y) + q.hy, Math.abs(q.z) + q.hz) + bank,
    );
  const pad = padFor(built);
  const ground = s.height - PAD_RAISE;
  const all = {
    ...s,
    dir: up,
    pad,
    ground,
    deck: ground + pad.raise,
    up,
    north,
    z: cross(up, north),
    strips,
    decks: built.flatMap(deckAt),
    yard,
    lots,
    reach: Math.max(
      APRON,
      ...far(strips, CUT),
      ...far(yard, CUT),
      ...far(lots, SHORT),
    ),
  };
  return {
    ...all,
    pads: built
      .filter((b) => isPad(b) && !inMiddle(b))
      .map((b) => padPlace(all, b)),
  };
}
/** Where that is, after "on the pad": nothing at home. */
export const named = (s: Site) => (s.id === HOME.id ? "" : ` at ${s.name}`);
/** Where a ship at a site can start from: its pad, a runway, or a pad or runway from a mod (the building's id). */
export type Spot = string;
export const PAD: Spot = "pad";
/** After a runway's id: its east end. Only one that lies west–east has it as a place of its own. */
const EAST = " east";
const lengthwise = (q: Strip) => q.hz > q.hy; // z is west
/** Those of a site, the longest runway before the others. towed: for a ship that goes up by the winch, which pulls from the west end only. */
export const spotsOf = (s: Placed, towed = false): Spot[] => [
  PAD,
  ...s.pads.flatMap((q) => q.own ?? []),
  ...s.strips.flatMap((q) =>
    !q.id ? [] : lengthwise(q) && !towed ? [q.id, q.id + EAST] : [q.id],
  ),
  ...s.decks.map((q) => q.id),
];
export const startsAt = (
  s: Placed,
  p: Spot | undefined,
): Strip | Deck | undefined =>
  p === undefined
    ? undefined
    : (s.strips.find((q) => q.id === p) ??
      s.decks.find((q) => q.id === p) ??
      eastEnd(s, p));
function eastEnd(s: Placed, p: Spot): Strip | undefined {
  const q = s.strips.find((q) => lengthwise(q) && q.id + EAST === p);
  return q && { ...q, back: true };
}
/** Where a ship at spot p of a site stands: a heavy pad is a place of its own, with that as its pad. */
export function standAt(
  id: string | undefined,
  spot?: Spot,
): [at: Placed, spot?: Spot] {
  const s = siteById(id);
  const own = s.pads.find((q) => q.own === spot);
  return own ? [own, PAD] : [s, spot];
}
/** In words. */
export const placeName = (q: Strip | Deck | undefined) =>
  !q ? "beside the pad" : "boxes" in q ? "on the launch pad" : "on the runway";
/** Where a ship starts there, m along the pad's axes, and which way it faces. */
export function startOf(
  s: Placed,
  q: Strip | Deck,
): [y: number, z: number, ahead: Vec3] {
  if ("boxes" in q) return [q.y, q.z, s.north];
  if (q.back) return [q.y, q.z - q.hz + START_IN, s.z];
  return q.hy > q.hz
    ? [q.y - q.hy + START_IN, q.z, s.north]
    : [q.y, q.z + q.hz - START_IN, scale(s.z, -1)]; // z is west
}
/** The same as directions, from the planet's middle and level ahead. No runway: beside the pad, at y, z. */
export function startAt(
  s: Placed,
  q: Strip | Deck | undefined,
  R: number,
  beside: [y: number, z: number],
): { d: Vec3; ahead: Vec3 } {
  const [y, z, way] = q ? startOf(s, q) : ([...beside, s.north] as const);
  const d = norm(add(scale(s.up, R), add(scale(s.north, y), scale(s.z, z))));
  return { d, ahead: norm(sub(way, scale(d, dot(way, d)))) };
}
/** How far north and west of a site's middle spot p is, m. */
export function spotAt(s: Placed, p: Spot): [y: number, z: number] {
  const own = s.built?.find((b) => b.id === p && isPad(b));
  if (own) return [own.n, -own.e];
  const strip = startsAt(s, p);
  if (!strip) return [0, 0];
  const [y, z] = startOf(s, strip);
  return [y, z];
}
/** How far from where a ship at spot p stands somebody at q (planet's frame) is along the ground, m. */
export function offSpot(s: Placed, p: Spot, q: Vec3, R: number) {
  const [y, z] = spotAt(s, p);
  const d = sub(fromPad(s, [R + s.deck, y, z]), q);
  return len(sub(d, scale(s.up, dot(d, s.up))));
}
const NONE: Placed[] = [];
let all: Placed[] = [placed(HOME)];
let on = new Map<number, Placed[]>([[HOME.body, all]]);
export function setSites(list: Site[]) {
  all = list.map(placed);
  on = new Map();
  cells.clear();
  for (const s of all) on.set(s.body, [...(on.get(s.body) ?? []), s]);
}
const fromMiddle = (s: Placed, d: Vec3, R: number) =>
  Math.hypot(d[0] - s.up[0], d[1] - s.up[1], d[2] - s.up[2]) * R;
/** How far from the planet's centre site s's level ground is: what is so many metres north on it is that much of this, not of the planet's own radius. */
export const levelAt = (s: Site, R: number) => R + s.height - PAD_RAISE;
/** Where direction d is on that ground: up, and m north and to z. */
const onLevel = (s: Placed, d: Vec3, R: number): Vec3 => {
  const p = toPad(s, d);
  const L = levelAt(s, R);
  return [p[0], p[1] * L, p[2] * L];
};
/** From 0 to 1, even at both ends. */
export const ease = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
/** Metres from unit direction d to the level ground of site s: round the pad, under a runway, a building or a road (0 or less: on it). */
export function toLevel(s: Placed, d: Vec3, R: number): number {
  const m = fromMiddle(s, d, R);
  let best = m - LEVEL;
  if (m > s.reach || !(s.strips.length || s.lots.length)) return best;
  const p = onLevel(s, d, R);
  if (p[0] > 0) {
    for (const list of [s.strips, s.yard, s.lots])
      for (const q of list) best = Math.min(best, toPlot(q, p[1], p[2]));
  }
  return best;
}
/**
 * How far over site s's level the ground is at unit direction d, where nature's is h over it: cut and filled round all its level plots.
 * A runway's banks go a long way if they have to; round the pad and everything else the ground is nature's again a little way out.
 */
export function graded(s: Placed, d: Vec3, R: number, h: number): number {
  const m = fromMiddle(s, d, R);
  if (m >= s.reach) return h;
  let deep = m - LEVEL;
  let lot = Infinity;
  if (s.strips.length || s.lots.length) {
    const p = onLevel(s, d, R);
    if (p[0] > 0) {
      const y = p[1];
      const z = p[2];
      for (const q of s.strips) deep = Math.min(deep, toPlot(q, y, z));
      for (const q of s.yard) deep = Math.min(deep, toPlot(q, y, z));
      for (const q of s.lots) lot = Math.min(lot, toPlot(q, y, z));
    }
  }
  const bank = s.strips.length
    ? deep < CUT
      ? bankAt(h, deep)
      : h
    : h * ease(deep / EASE);
  const by = lot < SHORT ? h * ease(lot / SHORT) : h;
  return Math.abs(by) < Math.abs(bank) ? by : bank;
}
/** How far from the pad a site changes the ground, m. */
export const reachOf = (s: Placed) => s.reach;
/** Is unit direction d on a runway's plot or that of something beside it, or within `more` m of it, or of it made this much longer at its ends? */
export function onStrip(
  body: number,
  d: Vec3,
  R: number,
  more = 0,
  ends = 0,
): boolean {
  for (const s of sitesBy(body, d)) {
    if (!s.strips.length) continue;
    const p = onLevel(s, d, R);
    if (p[0] > 0 && s.yard.some((q) => toPlot(q, p[1], p[2]) <= more))
      return true;
    if (
      p[0] > 0 &&
      s.strips.some(
        (q) =>
          toPlot(
            ends
              ? {
                  ...q,
                  hy: q.hy + (q.hy > q.hz ? ends : 0),
                  hz: q.hz + (q.hz > q.hy ? ends : 0),
                }
              : q,
            p[1],
            p[2],
          ) <= more,
      )
    ) {
      return true;
    }
  }
  return false;
}
/** Where something is against the nearest runway, taken the way it is going along it. */
export interface StripView {
  /** m short of the near end (0 or less: past it). */ short: number;
  /** m from the middle, forward. */ along: number;
  /** m from the centre line, to the right. */ right: number;
  /** Half its length and half its width, m. */ half: number;
  wide: number;
  /** rad between the way it goes and the way the runway lies. */ off: number;
  /** m/s it goes toward the right. */ veer: number;
  /** How high it lies, m over the world's round. */ ground: number;
}
/** d: unit, planet-fixed; going: its speed over the ground, planet-fixed. */
export function fromStrip(
  body: number,
  d: Vec3,
  R: number,
  going: Vec3,
): StripView | null {
  let best: StripView | null = null;
  let near = Infinity;
  for (const s of sitesOn(body)) {
    const p = onLevel(s, d, R);
    if (p[0] <= 0) continue;
    for (const q of s.strips) {
      const long = q.hy > q.hz;
      const way = long ? s.north : s.z;
      const across = long ? s.z : s.north;
      const a = long ? p[1] - q.y : p[2] - q.z;
      const c = long ? p[2] - q.z : p[1] - q.y;
      const half = (long ? q.hy : q.hz) - 12;
      const gap = Math.max(0, Math.abs(a) - half) + Math.abs(c);
      if (gap >= near) continue;
      near = gap;
      const on = dot(going, way);
      const dir = on < 0 ? -1 : 1;
      const fast = len(sub(going, scale(s.up, dot(going, s.up))));
      const side = dot(across, scale(cross(way, s.up), dir));
      best = {
        short: -half - a * dir,
        along: a * dir,
        right: c * side,
        veer: dot(going, across) * side,
        half,
        wide: (long ? q.hz : q.hy) - (q.side ?? 0),
        ground: s.ground,
        off: fast > 1 ? Math.acos(Math.min(1, Math.abs(on) / fast)) : 0,
      };
    }
  }
  return best;
}
/** The way in to the nearest runway, as a pilot is told it. */
export interface WayIn {
  /** m to its near end; 0 or less: over it, or beside it (turn: null). */ away: number;
  /** deg to turn, right counted up, for the line it lies on and then along it; null: not yet, it is too near to turn in and line up. */
  turn: number | null;
  /** m to come down (less than 0: it is under the path) for a 3° path to where the wheels should touch; null: not lined up yet. */
  down: number | null;
}
const wrapDeg = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
/** v: from fromStrip; high: m over the runway (the ground on the way may be a hill), speed: m/s over the ground. */
export function wayIn(v: StripView, high: number, speed: number): WayIn {
  const away = Math.abs(v.along) - v.half;
  const leaves = away > 0 && v.along > 0;
  // It lands from the end that it is off, whichever way it flies now.
  const right = leaves ? -v.right : v.right;
  const deg = 180 / Math.PI;
  const heads = Math.sign(v.veer) * v.off * deg + (leaves ? 180 : 0);
  const turn = wrapDeg(
    -Math.atan(right / Math.max(200, Math.min(1200, 7 * speed))) * deg - heads,
  );
  if (away <= 0) {
    const over = v.off < 0.5 && Math.abs(v.right) < v.wide + 60;
    return { away, turn: over ? turn : null, down: null };
  }
  // (room to turn, to line up and to come down)
  const near = away < Math.max(1500, 60 * speed);
  if (near && (Math.abs(turn) > 100 || Math.abs(right) > 0.4 * away + 60))
    return { away, turn: null, down: null };
  const path = (away + (v.half > 400 ? 300 : 60)) * Math.tan(3 / deg);
  const over = high - path;
  const lined = Math.abs(turn) < 30 && Math.abs(right) < 0.2 * away + 60;
  return {
    away,
    turn,
    down: lined ? (Math.abs(over) < Math.max(5, 0.15 * path) ? 0 : over) : null,
  };
}
/** How high a mod's pad or runway stands over the ground at y, z along the pad's axes, m (0: there is none). */
const deckUp = (s: Placed, y: number, z: number) =>
  s.decks.reduce(
    (m, k) =>
      k.boxes.reduce(
        (h, q) => (q.top > h && toPlot(q, y, z) === 0 ? q.top : h),
        m,
      ),
    0,
  );
/** How high a runway's tarmac and its verge stand over the ground at unit direction d, m (0: there is none). paved: the tarmac alone. */
export function tarmacUp(
  body: number,
  d: Vec3,
  R: number,
  paved = false,
): number {
  for (const s of sitesBy(body, d)) {
    if (!s.strips.length && !s.decks.length) continue;
    const p = onLevel(s, d, R);
    if (p[0] <= 0) continue;
    const deck = deckUp(s, p[1], p[2]);
    if (deck) return deck;
    let up = 0;
    for (const q of s.strips) {
      const y = p[1] - q.y;
      const z = p[2] - q.z;
      const [along, across] = q.hy > q.hz ? [y, z] : [z, y];
      up = Math.max(up, runwayUp(q.way!, along, across, paved));
    }
    if (up < LANE.thick && s.yard.some((q) => toPlot(q, p[1], p[2]) === 0))
      return LANE.thick;
    if (up) return up;
  }
  return 0;
}
/** How high the pad of site s and the ways up to it stand at unit direction d, m above the body's radius (-Infinity: not there). */
export function padUp(s: Placed, d: Vec3, R: number): number {
  const p = toPad(s, d);
  const { half, trench, stand, slab, heavy } = s.pad;
  const y = Math.abs(p[1] * R);
  const z = Math.abs(p[2] * R);
  const mid = Math.hypot(y, z) < stand;
  if (!heavy && y < half && z < half && (mid || slab || z > trench))
    return slab && !mid ? s.ground + slab : s.deck;
  const up = wayUp(s.pad, p[1] * R, p[2] * R);
  return up > 0 ? s.ground + up : -Infinity;
}
/** The same for every pad near there. */
export function padsUp(body: number, d: Vec3, R: number): number {
  let up = -Infinity;
  for (const s of sitesBy(body, d))
    for (const p of [s, ...s.pads])
      if (fromMiddle(p, d, R) < 75) up = Math.max(up, padUp(p, d, R));
  return up;
}
export const sites = () => all;
export const sitesOn = (body: number) => on.get(body) ?? NONE;
export const siteById = (id: string | undefined) =>
  all.find((s) => s.id === id) ?? all[0];

/** With many sites, by place: cubes of this many m, each with the sites that change the ground in it. */
const CUBE = 2000;
const FEW = 6;
const cells = new Map<number, Map<number, Placed[]>>();
const cellOf = (x: number, y: number, z: number) =>
  ((Math.floor(x) + 65536) * 131072 + Math.floor(y) + 65536) * 131072 +
  Math.floor(z) +
  65536;
/** The sites that can matter to the ground at unit direction d: every one that changes it there, and perhaps some further off. */
export function sitesBy(body: number, d: Vec3): Placed[] {
  const list = sitesOn(body);
  if (list.length <= FEW) return list;
  const k = BODIES[body].radius / CUBE;
  let grid = cells.get(body);
  if (!grid) {
    cells.set(body, (grid = new Map()));
    const span = (x: number, e: number) => {
      const a = Math.floor(x * k - e);
      return Array.from(
        { length: Math.floor(x * k + e) - a + 1 },
        (_, i) => a + i,
      );
    };
    for (const s of list) {
      const e = (reachOf(s) * 1.05) / CUBE;
      for (const x of span(s.up[0], e)) {
        for (const y of span(s.up[1], e)) {
          for (const z of span(s.up[2], e)) {
            const c = cellOf(x, y, z);
            const had = grid.get(c);
            if (had) had.push(s);
            else grid.set(c, [s]);
          }
        }
      }
    }
  }
  return grid.get(cellOf(d[0] * k, d[1] * k, d[2] * k)) ?? NONE;
}
/** Metres from unit direction d to the nearest site, if that is within APRON (otherwise more than that, or Infinity). */
export function siteDistance(body: number, d: Vec3, R: number) {
  let best = Infinity;
  for (const s of sitesBy(body, d)) {
    best = Math.min(
      best,
      Math.hypot(d[0] - s.up[0], d[1] - s.up[1], d[2] - s.up[2]) * R,
    );
  }
  return best;
}
/** Is there a building or a road at unit direction d? Nothing grows there. firm: not counting the grass of a runway's plot. */
export function isBuiltOn(
  body: number,
  d: Vec3,
  R: number,
  firm = false,
): boolean {
  return sitesBy(body, d).some((s) => {
    if (!s.built?.length) return false;
    const p = onLevel(s, d, R);
    return (
      p[0] > 0 &&
      layOut(s.built).covers(Math.round(p[1] / 4), Math.round(-p[2] / 4), firm)
    );
  });
}
/** Is it where a runway's radio shack stands, or just round it? Nothing grows through its floor. */
export function underShack(body: number, d: Vec3, R: number): boolean {
  return sitesBy(body, d).some((s) => {
    const p = onLevel(s, d, R);
    return (
      p[0] > 0 &&
      !!s.built?.some((b) => {
        if (!isRunway(b)) return false;
        const a = (b.turn * Math.PI) / 2;
        const [X, Z] = [p[1] - b.n, -p[2] - b.e];
        const m = shackSpot(b.kind, b.turn);
        return inYard(
          X * Math.cos(a) - Z * Math.sin(a) - m.x,
          X * Math.sin(a) + Z * Math.cos(a) - m.z,
        );
      })
    );
  });
}
/** The site whose level ground unit direction d is on. */
export const siteOn = (body: number, d: Vec3, R: number) =>
  sitesBy(body, d).find((s) => toLevel(s, d, R) <= 0);
/** Is it rough to roll over at unit direction d? Not on a pad, a road or a runway, of grass and gravel too. Everywhere else, beside a runway as in open country: nobody could see a difference. */
export const roughAt = (body: number, d: Vec3, R: number) =>
  !(
    tarmacUp(body, d, R, true) > 0 ||
    padsUp(body, d, R) > -Infinity ||
    isBuiltOn(body, d, R, true)
  );
/** The site within reach (m, at most APRON) of unit direction d. */
export const siteAt = (body: number, d: Vec3, R: number, reach: number) =>
  sitesBy(body, d).find(
    (s) =>
      Math.hypot(d[0] - s.up[0], d[1] - s.up[1], d[2] - s.up[2]) * R < reach,
  );

/** Is planet-fixed direction d within `far` metres of the plot of a building of this kind? */
export function beside(
  body: number,
  d: Vec3,
  R: number,
  kind: string,
  far: number,
): boolean {
  return sitesBy(body, d).some((s) =>
    (s.built ?? []).some((b) => {
      if (b.kind !== kind) return false;
      const p = onLevel(s, d, R);
      const [hn, he] = plot(b);
      return (
        p[0] > 0 &&
        Math.hypot(
          Math.max(0, Math.abs(p[1] - b.n) - hn),
          Math.max(0, Math.abs(-p[2] - b.e) - he),
        ) <= far
      );
    }),
  );
}
/** A planet-fixed point or direction along the pad's axes (up, north, z), and back. The origin stays the planet's centre. */
export const toPad = (s: Placed, p: Vec3): Vec3 => [
  dot(p, s.up),
  dot(p, s.north),
  dot(p, s.z),
];
export const fromPad = (s: Placed, p: Vec3): Vec3 =>
  add(add(scale(s.up, p[0]), scale(s.north, p[1])), scale(s.z, p[2]));

/** Whether a place is under a roof at this site: a building's, or a radio shack's. p: planet's frame. */
export function underRoof(s: Placed, p: Vec3): boolean {
  const [, X, z] = toPad(s, p);
  const up = len(p) - BODIES[s.body].radius - s.ground;
  return (
    inShack(s, p) ||
    !!s.built?.some((b) => {
      const a = (b.turn * Math.PI) / 2;
      const [dx, dz] = [X - b.n, -z - b.e];
      const x = dx * Math.cos(a) - dz * Math.sin(a);
      const y = dx * Math.sin(a) + dz * Math.cos(a);
      // Something is overhead: one who stands on it is above it.
      return roofsOf(b).some(
        ([x0, x1, low, , z0, z1]) =>
          x > x0 && x < x1 && y > z0 && y < z1 && up < low,
      );
    })
  );
}
