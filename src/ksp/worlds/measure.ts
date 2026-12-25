import { WIDER } from "../../config.ts";
import { AU_M, OURS, type Body } from "../../sim/bodies.ts";
import type { Node } from "../cfg.ts";
import { airOf } from "./air.ts";
import { heightModOf, heightMapOf } from "./mods.ts";
import { standIn } from "./names.ts";
import { block, first, yes, type Planet } from "./planet.ts";
import { sizeOf } from "./size.ts";
import { aroundIn, isStar } from "./star.ts";
import { groundFor, standFor, templateOf } from "./templates.ts";

/**
 * Packs made to another measure than ours, as those of the real solar system are. Where a world is bigger than the game takes,
 * the whole pack is made to our measure, in each thing apart: its biggest is as our biggest and its smallest as our smallest,
 * with the rest in between, in their order. Where only something is too small, that is drawn up to our smallest.
 */
type Span = readonly [least: number, most: number];
const G = 9.80665;
const spanOf = (all: number[]): Span => [Math.min(...all), Math.max(...all)];
const isGasOurs = (b: Body) => b.terrain.recipe === "gas";
const worlds = OURS.filter((b) => !b.star);
const solid = worlds.filter((b) => !isGasOurs(b));
const airs = solid.flatMap((b) => b.atmosphere ?? []);
const byId = new Map(OURS.map((b) => [b.id, b]));
const roundStar = worlds.filter((b) => byId.get(b.parent!)?.star);
/** Our own worlds, in the units of a pack (m, s; a world file makes its worlds WIDER). */
const MINE = {
  radius: spanOf(solid.map((b) => b.radius / WIDER)),
  gas: spanOf(worlds.filter(isGasOurs).map((b) => b.radius / WIDER)),
  pull: spanOf(worlds.map((b) => b.mu / b.radius ** 2)),
  day: spanOf(worlds.map((b) => b.rotationPeriod)),
  relief: Math.max(...solid.map((b) => b.terrain.maxHeight)),
  density: spanOf(airs.map((a) => a.seaLevelDensity)),
  top: spanOf(airs.map((a) => a.top)),
  topGas: Math.max(
    ...worlds.filter(isGasOurs).map((b) => b.atmosphere?.top ?? 0),
  ),
  denseGas: Math.max(
    ...worlds.filter(isGasOurs).map((b) => b.atmosphere?.seaLevelDensity ?? 0),
  ),
  path: spanOf(roundStar.map((b) => b.orbit!.a)),
  /** Of moons, in radii of what they go round. */
  moon: spanOf(
    worlds
      .filter((b) => !roundStar.includes(b))
      .map((b) => b.orbit!.a / byId.get(b.parent!)!.radius),
  ),
};
/** What the game takes, in the same units (sim/worldFile.ts). */
const TAKES = {
  radius: [5e3, 2e6],
  gas: [5e3, 2e7],
  pull: [0.01, 100],
  day: [360, 3.6e8],
  path: [0.01 * AU_M, 200 * AU_M],
} satisfies Record<string, Span>;
/** A file's orbit of a moon is this much wider in the game, in radii of its planet (worldFile.ts: its month stays). */
const LOOSER = Math.cbrt(WIDER ** 2) / WIDER;

/** Where they go beyond what is taken, that half of our range is drawn in, so that the last of them is as our last; the others stay. */
function drawnIn(all: number[], ours: Span, takes: Span) {
  const middle = Math.sqrt(ours[0] * ours[1]);
  const [least, most] = spanOf(all);
  const draw = (x: number, end: number, to: number) =>
    middle * (x / middle) ** (Math.log(to / middle) / Math.log(end / middle));
  return (x: number) => {
    if (x < middle && least < takes[0]) return draw(x, least, ours[0]);
    if (x > middle && most > takes[1]) return draw(x, most, ours[1]);
    return x;
  };
}
/** The last as our last, or if only the first is beyond ours, that as our first: the others keep their order, no farther apart than they were, and closer only where there isn't the room. */
function between(all: number[], ours: Span) {
  const [least, most] = spanOf(all);
  const apart = Math.log(most / least) || 1;
  if (most > ours[1]) {
    const k = Math.min(1, Math.log(ours[1] / ours[0]) / apart);
    return (x: number) => ours[1] * (x / most) ** k;
  }
  if (least >= ours[0]) return (x: number) => x;
  const k = most > ours[0] ? Math.log(most / ours[0]) / apart : 1;
  return (x: number) => ours[0] * (x / least) ** k;
}

/** Sets a number in a block, in place of all the names it may have there. */
function put(n: Node | undefined, x: number, name: string, ...also: string[]) {
  if (!n) return;
  n.values = n.values.filter(([k]) => k !== name && !also.includes(k));
  n.values.push([name, String(x)]);
}
/** A curve's keys with their heights, and what stands at them, so many times as much. */
function stretch(n: Node | undefined, high: number, much = 1) {
  if (!n) return;
  n.values = n.values.map(([k, v]) => {
    const [h, x, ...rest] = v.trim().split(/[\s,]+/);
    return k === "key" && x !== undefined
      ? [k, [Number(h) * high, Number(x) * much, ...rest].join(" ")]
      : [k, v];
  });
}

interface Sized {
  p: Planet;
  gas: boolean;
  /** As the pack has it, and as it is to be: m, m/s², s, m. */
  was: number;
  radius: number;
  pull: number;
  day: number;
  path: number;
}
const muOf = (w: Sized) => w.pull * w.radius ** 2;
const orbitIn = (p: Planet) => block(p.node, "Orbit");
/** m in radius: no world of rock is this big, whatever its pack says it stands on. */
const ALL_GAS = 1e7;
/** Nothing to stand on. (Packs of the real planets give ground to Jupiter too.) */
function isGas(p: Planet, radius: number) {
  const table = groundFor(templateOf(p));
  const like = !table || table.like === "gas";
  if (!block(p.node, "PQS")) return like;
  return (
    !!block(p.node, "Atmosphere") &&
    (radius > ALL_GAS || (table?.like === "gas" && radius > TAKES.radius[1]))
  );
}
function measured(p: Planet): Sized | undefined {
  try {
    const z = sizeOf(p, standFor(templateOf(p)));
    const props = block(p.node, "Properties");
    const was = first(props, "radius") ?? z.radius;
    return {
      p,
      gas: (p.gas = isGas(p, was)),
      was,
      radius: was,
      pull: z.pull,
      day: Math.abs(first(props, "rotationPeriod") ?? 0),
      path: first(orbitIn(p), "semiMajorAxis") ?? 0,
    };
  } catch {
    return undefined; // it says too little to come over
  }
}

const leanOut = (w: Sized) => first(orbitIn(w.p), "eccentricity") ?? 0;
/** How far a path and its world's reach go to each side, as a share of its size. */
const sideOf = (e: number, mu: number, parent: number) =>
  e + (mu / parent) ** 0.4;
/** Round one of ours: within its reach, and clear of the paths of ours and of each other's where a small step does it. In their order. */
function clear(all: Sized[], parent: Body) {
  const wide = parent.star ? 1 : LOOSER * WIDER;
  const taken = worlds
    .filter((b) => b.parent === parent.id)
    .map((b): Span => {
      const s = sideOf(b.shape?.[0] ?? b.orbit!.e ?? 0, b.mu, parent.mu);
      return [b.orbit!.a * (1 - s), b.orbit!.a * (1 + s)];
    });
  let last = 0;
  for (const w of [...all].sort((a, b) => a.path - b.path)) {
    const s = sideOf(leanOut(w), muOf(w) * WIDER ** 2, parent.mu);
    const most = (0.8 * parent.soi) / (1 + s);
    const from = Math.min(most, w.path * wide);
    const free = (a: number) =>
      a > last &&
      a <= most &&
      taken.every(([lo, hi]) => a * (1 + s) < lo || a * (1 - s) > hi);
    let to = from;
    for (let k = 0; k <= 50; k++) {
      const a = [from * 1.01 ** k, from / 1.01 ** k].find(free);
      if (!a) continue;
      to = a;
      taken.push([a * (1 - s), a * (1 + s)]);
      break;
    }
    last = Math.max(last, to);
    w.path = to / wide;
  }
}

/**
 * Makes the pack's worlds (their blocks are changed) to our measure, if they need it. changed: the pack's own sizes for KSP's
 * worlds, by name in lower case, m. True: it was made to another.
 */
export function toOurMeasure(
  planets: readonly Planet[],
  changed: ReadonlyMap<string, number>,
): boolean {
  const all = planets.flatMap((p) => (isStar(p) ? [] : (measured(p) ?? [])));
  const stars = planets.filter(isStar);
  const named = new Map(all.map((w) => [w.p.name.toLowerCase(), w]));
  const parentOf = (w: Sized) => aroundIn(w.p).toLowerCase();
  const starOf = new Map(stars.map((p) => [p.name.toLowerCase(), p]));
  const helios = OURS.find((b) => b.star)!;
  const isRound = (w: Sized) =>
    starOf.has(parentOf(w)) || standIn(parentOf(w)) === helios.name;
  const planetsOf = all.filter((w) => w.path > 0 && isRound(w));
  const ground = all.filter((w) => !w.gas);
  const giants = all.filter((w) => w.gas);
  if (!all.length) return false;

  const other =
    ground.some((w) => w.was > TAKES.radius[1]) ||
    giants.some((w) => w.was > TAKES.gas[1]);

  // How big they are: the biggest as ours, those beside it in proportion, and the smallest not below ours.
  for (const [some, ours, takes] of [
    [ground, MINE.radius, TAKES.radius],
    [giants, MINE.gas, TAKES.gas],
  ] as const) {
    if (!some.length) continue;
    const most = Math.max(...some.map((w) => w.was));
    const k = other ? Math.min(1, ours[1] / most) : 1;
    const f = drawnIn(
      some.map((w) => w.was * k),
      some === giants ? [ours[0] / 5, ours[1]] : ours,
      other && some === ground ? ours : takes,
    );
    for (const w of some) w.radius = f(w.was * k);
  }
  const each = (key: "pull" | "day", ours: Span, takes: Span) => {
    const some = all.filter((w) => w[key] > 0);
    if (!some.length) return;
    const f = drawnIn(
      some.map((w) => w[key]),
      ours,
      other ? ours : takes,
    );
    for (const w of some) w[key] = f(w[key]);
  };
  each("pull", MINE.pull, TAKES.pull);
  each("day", MINE.day, TAKES.day);

  const far = planetsOf.some(
    (w) => w.path > TAKES.path[1] || w.path < TAKES.path[0],
  );
  const was = new Map(all.map((w) => [w, w.path]));
  if (other || far) {
    const f = between(
      planetsOf.map((w) => w.path),
      MINE.path,
    );
    for (const w of planetsOf) w.path = f(w.path);
    clear(
      planetsOf.filter((w) => !starOf.has(parentOf(w))),
      helios,
    );
    // A star that lost some of the room round it is as much smaller, and pulls so that its planets keep their speed.
    for (const [name, p] of starOf) {
      const near = planetsOf
        .filter((w) => parentOf(w) === name)
        .sort((a, b) => a.path - b.path)[0];
      const k = near ? Math.min(1, near.path / was.get(near)!) : 1;
      if (k === 1) continue;
      const z = sizeOf(p, standFor(templateOf(p)));
      const props = block(p.node, "Properties");
      put(props, z.radius * k, "radius");
      put(props, z.pull / k / G, "geeASL", "mass", "gravParameter");
    }
  }
  if (other) moonsOf(all, planetsOf, named, changed, helios);
  if (other) airOfAll(all);
  for (const w of all) write(w, was.get(w)!, other);
  return other;
}

/** Moons lie as many radii out as ours do, and all of a planet's as much nearer as it takes to stay in its reach. */
function moonsOf(
  all: Sized[],
  round: Sized[],
  named: ReadonlyMap<string, Sized>,
  changed: ReadonlyMap<string, number>,
  star: Body,
) {
  const byParent = new Map<string, Sized[]>();
  for (const w of all)
    if (w.path > 0 && !round.includes(w)) {
      const k = aroundIn(w.p).toLowerCase();
      byParent.set(k, [...(byParent.get(k) ?? []), w]);
    }
  const ours = (name: string) =>
    OURS.find((b) => b.name === standIn(name) && !b.star);
  const radiusWas = (name: string) =>
    named.get(name)?.was ??
    changed.get(name) ??
    (ours(name)?.radius ?? 0) / WIDER;
  const out = [...byParent].flatMap(([name, l]) =>
    radiusWas(name) ? l.map((w) => w.path / radiusWas(name)) : [],
  );
  if (!out.length) return;
  const f = between(out, MINE.moon);
  for (const [name, l] of byParent) {
    const mine = named.get(name);
    const now = mine?.radius ?? (ours(name)?.radius ?? 0) / WIDER;
    if (!now || !radiusWas(name)) continue;
    for (const w of l) w.path = (f(w.path / radiusWas(name)) * now) / LOOSER;
    const own = mine ? undefined : ours(name);
    if (own) clear(l, own);
    if (!mine || !round.includes(mine)) continue; // (the game sees to the others)
    const mu = muOf(mine);
    const reach = mine.path * ((mu * WIDER ** 2) / star.mu) ** 0.4;
    const need = Math.max(
      ...l.map((w) => w.path * (1 + sideOf(leanOut(w), muOf(w), mu))),
    );
    const k = (0.8 * reach) / (need * LOOSER * WIDER);
    if (k < 1) for (const w of l) w.path *= k;
  }
}

/** Air no higher than ours, and as dense. */
function airOfAll(all: Sized[]) {
  const some = all.flatMap((w) => {
    const node = block(w.p.node, "Atmosphere");
    const air = node && airOf(w.p.node, groundFor(templateOf(w.p)));
    return air ? [{ w, node, air }] : [];
  });
  for (const gas of [false, true]) {
    const l = some.filter((x) => x.w.gas === gas);
    if (!l.length) continue;
    const most = Math.max(...l.map((x) => x.air.top * 1000));
    const k = Math.min(1, (gas ? MINE.topGas : MINE.top[1]) / most);
    const top = gas
      ? (x: number) => x
      : drawnIn(
          l.map((x) => x.air.top * 1000 * k),
          MINE.top,
          MINE.top,
        );
    const thick = l.map((x) => x.air.density);
    const thin = Math.min(1, MINE.denseGas / Math.max(...thick));
    const dense = gas
      ? (x: number) => x * thin
      : drawnIn(thick, MINE.density, MINE.density);
    for (const { node, air } of l) {
      const high = top(air.top * 1000 * k) / (air.top * 1000);
      const much = dense(air.density) / air.density;
      const said = first(node, "altitude");
      if (said) put(node, said * high, "altitude", "maxAltitude");
      const p0 = first(node, "staticPressureASL");
      if (p0) put(node, p0 * much, "staticPressureASL");
      stretch(
        block(node, "pressureCurve"),
        high,
        yes(node, "pressureCurveIsNormalized") ? 1 : much,
      );
      stretch(block(node, "temperatureCurve"), high);
    }
  }
}

/** Back into the pack's own blocks, only what is another now. other: the whole pack is. */
function write(w: Sized, path: number, other: boolean) {
  const { p } = w;
  const props = block(p.node, "Properties");
  if (!props) return;
  const z = sizeOf(p, standFor(templateOf(p)));
  if (w.radius !== w.was || w.pull !== z.pull) {
    put(props, w.radius, "radius");
    put(props, w.pull / G, "geeASL", "mass", "gravParameter");
  }
  if (w.day > 0 && w.day !== Math.abs(first(props, "rotationPeriod") ?? 0))
    put(props, w.day, "rotationPeriod");
  if (w.path !== path) {
    put(orbitIn(p), w.path, "semiMajorAxis");
    props.values = props.values.filter(([k]) => k !== "sphereOfInfluence");
  }
  // Mountains as high as ours at most, and no higher than a world of its size can carry.
  const m = heightModOf(p);
  const h = other && heightMapOf(p, w.radius);
  if (!m || !h) return;
  const tall = Math.max(Math.abs(h.low), Math.abs(h.high));
  const k = Math.min(1, MINE.relief / tall, w.radius / 11 / tall);
  if (k < 1)
    for (const key of ["offset", "deformity"])
      put(m, (first(m, key) ?? 0) * k, key);
}
