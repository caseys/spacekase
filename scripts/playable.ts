/**
 * How a world plays, by sums: what its size, pull and air make of a climb, of coming down and of staying there, each against a band that a quick game,
 * flown by hand, has to be in; and what to change where it isn't. Not part of the game: `npm run worlds`
 * prints it for every world, or for one in a mod's file, before anybody flies there (worlds.mjs). `climbOf` takes any ship and any world.
 */
import { BLUNT_WAVE, dragOf } from "../src/sim/aero";
import {
  BODIES,
  BREATHES,
  TELLUS,
  airWarmth,
  aired,
  burnsIn,
  childrenOf,
  density,
  atmospheres,
  lowHeight,
  lowSpeed,
  oxygenPresses,
  pressure,
  soundSpeed,
  stoppedAt,
  thinTo,
  toOrbit,
  turnsAt,
  warmthShare,
  type Atmosphere,
  type Body,
  type Gas,
  type Mix,
} from "../src/sim/bodies";
import {
  BURN,
  climbing,
  coastsTo,
  topOf,
  usualStages,
  FIRST,
  stageOf,
  type Climbed,
  type Stage,
} from "../src/sim/climb";
import { DIP_AIR } from "../src/sim/goHome";
import {
  CHAR_C,
  SAFE_SPEED_TOUGH,
  T_AMBIENT,
  ablated,
  airHeat,
  skinAfter,
} from "../src/sim/limits";
import { partLimit } from "../src/sim/tearing";
import { temperatureAt } from "../src/sim/temperature";
import { THIN, THIN_WARP } from "../src/sim/warp";
import { PARTS, partDef } from "../src/vessel/catalog";
import { inAir } from "../src/vessel/curve";
import { G0, monoIn } from "../src/config";

/** How fast one coasts over the air on the way up, times real time: more, and the top is missed. */
const OVER = 100;
const pull = (b: Body) => b.mu / (b.radius * b.radius);
/** m/s the ground goes round at, per m from the middle (a world turned backward: against the way up). */
const turning = (b: Body) => (2 * Math.PI) / b.rotationPeriod;

// ---- Up -----------------------------------------------------------------------------------------------------------

/** The climb (climb.ts, `climbing`), and what it is like for ship and player. */
export interface Climb extends Climbed {
  /** m/s that the pull, the air and the pressure on the nozzles took. */
  lost: { pull: number; drag: number; press: number };
  /** s of all that a player sits through, coasting as fast as one would: ×10 in thin air, ×100 over it. */
  sits: number;
  /** m: of the path's top at the cut, what the air took; and what it would have taken of a probe of 1.1 t/m². */
  sinks: number;
  sinksLight: number;
  /** Pa, and K of a nose of `nose` m. */
  q: number;
  hot: number;
}
/** Any ship's way up from any world, by the mark. off: degrees the nose is further over than it belongs; nose: m, of its tip. */
export function climbOf(
  b: Body,
  stages: readonly Stage[],
  { off = 0, nose = 0.25, dt = 0.1 } = {},
): Climb {
  const air = b.atmosphere;
  const lost = { pull: 0, drag: 0, press: 0 };
  let [sits, sinks, sinksLight, q, seen] = [0, 0, 0, 0, 0];
  let skin = T_AMBIENT;
  let hot = skin;
  let cut = false;
  const x = climbing(b, stages, {
    off,
    dt,
    see: (m) => {
      const { v, rho, mach, stage: s } = m;
      seen = m.t + dt;
      if (!m.on && !cut) {
        cut = true;
        const top = topOf(b, b.radius + m.height, m.up, m.side);
        const ship = { mass: m.mass, cdA: s.cdA, wave: s.wave };
        sinks = top - coastsTo(b, m, ship);
        sinksLight = top - coastsTo(b, m, { ...ship, mass: 1_100 * s.cdA });
      }
      if (m.F) {
        const r = b.radius + m.height;
        lost.press += ((s.F - m.F) / m.mass) * dt;
        lost.pull +=
          ((b.mu / (r * r)) * m.up * dt) / (Math.hypot(m.up, m.side) || 1);
      }
      if (m.on) lost.drag += m.held * v * dt;
      const press = 0.5 * rho * v * v;
      q = Math.max(q, press);
      sits += dt / (m.on || press > THIN ? 1 : rho > 0 ? THIN_WARP : OVER);
      if (!air || !rho) return;
      const thick = Math.min(1, Math.sqrt(rho / 1.2));
      const K = airWarmth(b, air).ground * warmthShare(b, m.height);
      const around = T_AMBIENT + (K - T_AMBIENT) * thick;
      const heat = airHeat(v, rho, nose, air.heats);
      skin = skinAfter(skin, heat, stoppedAt(b, around, mach), dt, around);
      hot = Math.max(hot, skin);
    },
  });
  sits += (x.top - seen) / OVER + x.burn;
  return { ...x, lost, sits, sinks, sinksLight, q, hot };
}
/** The usual rocket, sized for that world by its own climb. */
export function usualClimb(b: Body, off = 0): Climb {
  const cost = toOrbit(b);
  const first = isFinite(cost) ? cost : 1.4 * lowSpeed(b);
  let x = climbOf(b, usualStages(b, first), { off });
  for (let k = 0; k < 3 && !x.why; k++)
    x = climbOf(b, usualStages(b, x.cost), { off });
  return x;
}

/** A lander of ours, one seat: kg with its tanks empty, m² nose first, and its engine. */
const LANDER = { dry: 3_700, cdA: 1.5, engine: { ...FIRST, twr: 1.8 } };
/** And m² with its tail first, drag and all. */
const TAIL = 4.5;
/** m/s for such a lander from a low orbit down and up again, with nothing to spare. Down, a parachute that is enough takes all of it; else the engine takes what the air leaves. */
export function upAndDown(b: Body, falls: number): number {
  const { dry, cdA, engine } = LANDER;
  let cost = toOrbit(b);
  if (!isFinite(cost)) return cost;
  let m0 = 0;
  let up = 0;
  // (more fuel is more weight, which the air slows less: a few rounds, half way each)
  for (let k = 0; k < 10; k++) {
    m0 = dry * Math.exp(cost / (engine.isp * G0));
    const x = climbing(b, [
      stageOf(b, [m0, 0.99 * m0, cdA], engine, atmospheres(b, 0)),
    ]);
    if (x.why) return Infinity;
    up = x.cost;
    cost = (cost + up) / 2;
  }
  if (falls <= SAFE_SPEED_TOUGH) return up;
  const bare =
    pressure(b, 0) > NONE
      ? Math.sqrt((2 * m0 * pull(b)) / (density(b, 0) * TAIL))
      : Infinity;
  return up + Math.min(bare, up);
}

// ---- Down ---------------------------------------------------------------------------------------------------------

/** Our one-seat capsule with its parachute and shield, shield first: kg, m² (slow), m; and its shield's kg/m². */
const POD = partDef("pod.capsule");
const CHUTE = partDef("chute.main");
const SHIELD = partDef("shield.S");
const CAPSULE = {
  mass: POD.mass + monoIn(POD) + CHUTE.mass + SHIELD.mass,
  cdA: 2.29,
  nose: POD.rBot,
  shield: SHIELD.ablator!,
};
export interface Entry {
  /** Most it is pulled, g; K of the shield's face; kg/m² of it gone. */
  g: number;
  hot: number;
  used: number;
  /** m: the top of the path it leaves the air on again (Infinity: for good); null: it comes down. */
  leaves: number | null;
}
/** Into the air with the low point meant to be `low` m up, from a path whose top is `from` m up or, if given, from far off at `past` m/s. */
export function entryOf(
  b: Body,
  low: number,
  { from = 0, past }: { from?: number; past?: number },
  dt = 0.1,
): Entry {
  const top = b.atmosphere!.top;
  const rp = b.radius + low;
  const rt = b.radius + top;
  const E =
    past === undefined ? -b.mu / (rp + b.radius + from) : (past * past) / 2;
  let r = rt;
  let side = (rp * Math.sqrt(2 * (E + b.mu / rp))) / rt;
  let up = -Math.sqrt(Math.max(0, 2 * (E + b.mu / rt) - side * side));
  const w = turning(b);
  const out: Entry = { g: 0, hot: T_AMBIENT, used: 0, leaves: null };
  const { mass, cdA, nose } = CAPSULE;
  let skin = T_AMBIENT;
  for (let t = 0; t < 40_000; t += dt) {
    const h = r - b.radius;
    const over = side - w * r;
    const v = Math.hypot(up, over);
    const rho = density(b, h);
    const sound = soundSpeed(b, h);
    const mach = v / sound;
    const held = dragOf(b, h, v, cdA, BLUNT_WAVE, { rho, sound }) / mass;
    out.g = Math.max(out.g, (held * v) / G0);
    const q = airHeat(v, rho, nose, b.atmosphere!.heats);
    const stopped = stoppedAt(b, T_AMBIENT, mach);
    skin = skinAfter(skin, q, stopped, dt, T_AMBIENT, CHAR_C);
    out.hot = Math.max(out.hot, skin);
    out.used += ablated(skin, q, dt);
    up += (-held * up - b.mu / (r * r) + (side * side) / r) * dt;
    side += (-held * over - (up * side) / r) * dt;
    r += up * dt;
    if (r > rt && up > 0) return { ...out, leaves: topOf(b, r, up, side) };
    if (h < 1_000 || v < 100) return out;
  }
  return out;
}
/** m/s past its reach with which a ship comes to it by the cheapest way: a planet from home, a moon from low round its planet, home from its furthest moon. */
export function comesAt(b: Body): number {
  const swing = (mu: number, from: number, to: number) =>
    Math.abs(
      Math.sqrt(mu / to) - Math.sqrt((2 * mu * from) / (to * (from + to))),
    );
  const p = b.parent === null ? null : BODIES[b.parent];
  if (!p || !b.orbit) return 0;
  if (!p.star) return swing(p.mu, p.radius + lowHeight(p), b.orbit.a);
  return b === TELLUS ? 0 : swing(p.mu, TELLUS.orbit!.a, b.orbit.a);
}
/** The least and most, m, the low point may be for the air to take a ship in: no harder than `g`, and slow enough to stay, on a path not half way out of the world's reach. */
export function corridor(b: Body, past: number, g: number): [number, number] {
  const top = b.atmosphere!.top;
  const stays = (h: number) => {
    const x = entryOf(b, h, { past });
    return x.leaves === null || x.leaves < b.soi / 2;
  };
  const find = (ok: (h: number) => boolean, lo: number, hi: number) => {
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const most = stays(0) ? find(stays, 0, top) : 0;
  const soft = (h: number) => entryOf(b, h, { past }).g <= g;
  const least = soft(0) ? 0 : find((h) => !soft(h), 0, top);
  return [Math.max(least, b.terrain.maxHeight), most];
}

/** g at which people black out (Hard, difficulty.ts), and Pa under which air is only to be looked at. */
const FAINT_G = 12;
const NONE = 10;

// ---- There --------------------------------------------------------------------------------------------------------

/** What a light aeroplane carries on each m² of wing, kg, and how much lift its wing has before it stalls. */
const WING = 60;
const LIFT = 1.3;
/** The gas that would turn liquid or solid first in that air, at the ground on its coldest night of the year or higher up, and how near it comes, K (less than 0: it does). */
export function nearFrost(
  b: Body,
): { gas: string; spare: number; height: number } | null {
  const a = b.atmosphere;
  if (!a?.gas) return null;
  let cold = Infinity;
  const planet =
    b.parent !== null && !BODIES[b.parent].star ? BODIES[b.parent] : b;
  for (let i = 0; i < 48; i++)
    for (const y of [-1, 0, 1])
      cold = Math.min(
        cold,
        temperatureAt({
          body: b.id,
          place: [y ? 0 : 1, y, 0],
          altitude: 0,
          time:
            (i / 48) * (planet.orbit?.period ?? 0) + (i / 6) * b.rotationPeriod,
        }),
      );
  const at = (h: number, K: number) => {
    const { gas, K: turns } = turnsAt(a.gas!, pressure(b, h) / 1000);
    return { gas, spare: K - turns, height: h };
  };
  let worst = at(0, cold);
  for (let h = 0; h < 0.98 * a.top; h += a.top / 100) {
    const x = at(h, airWarmth(b, a).ground * warmthShare(b, h));
    if (x.spare < worst.spare) worst = x;
  }
  return worst;
}

// ---- The bands ----------------------------------------------------------------------------------------------------

/** What is measured of each world, in the order it is printed. */
export type Measure = keyof typeof BANDS;
interface Band {
  is: string;
  least?: number;
  most?: number;
  /** Why there. */
  why: string;
  /** Where it lies is a matter of taste: nothing breaks past it. */
  taste?: true;
  /** Which of its choices moves it, and which way, where it is too much; and where it is too little. */
  over?: string;
  under?: string;
}
const HEAVIER = "a heavier gas, or a colder ground";
const LIGHTER = "a lighter gas, or a warmer ground";
/** Home is the measure of them: a flight there is a few minutes, and done by hand. */
/** K: the least that anything at a ship's side takes. */
const LEAST_HOT = Math.min(...PARTS.map((d) => partLimit(d, false, false)));
export const BANDS = {
  top: {
    is: "air to, km",
    why: "shown; home: about 100",
  },
  share: {
    is: "low orbit, of the radius",
    most: 0.35,
    taste: true,
    why: "further out a low orbit goes slowly round a small ball far below, and nothing is seen of the ground",
    over: HEAVIER,
  },
  reach: {
    is: "low orbit, of the way out of its reach or to its nearest moon's",
    most: 0.5,
    why: "past about half of its reach what it goes round pulls an orbit out of shape, and into it a moon does",
    over: `${HEAVIER}; or further from what it goes round`,
  },
  clear: {
    is: "low orbit over the highest ground, km",
    least: 3,
    why: "a low orbit is flown by hand, and dips",
    under: "lower mountains (terrain.maxHeight)",
  },
  speed: { is: "orbit, m/s", why: "shown" },
  period: {
    is: "once round, min",
    most: 125,
    why: "a day of home is 360 min: at most a third of it goes by for each try at a landing place",
    over: HEAVIER,
  },
  up: {
    is: "up, m/s",
    most: 4_800,
    why: "two stages of kerosene lift a seat that far with something to spare; a lander has less (updown)",
    over: "less air at the ground, a heavier gas, or less pull",
  },
  minutes: {
    is: "to orbit, min",
    most: 12,
    why: "lift-off to a round orbit without time warp, where one starts from: a quick round. Elsewhere it is only shown",
    over: "a heavier gas, for a lower orbit",
  },
  sits: {
    is: "of them sat through, min",
    most: 10,
    why: "with the warp the game allows: nobody waits longer",
    over: "a heavier gas, or less air at the ground",
  },
  burn: {
    is: "last burn, s",
    most: 60,
    taste: true,
    why: `the mark is level where it leaves ${BURN} s (climb.ts, levelBy), if that can be; past a minute the middle of it is hard to judge by hand`,
    over: "nothing in its air: the nose can't be level sooner. A stronger upper stage, or a smaller world",
  },
  air: {
    is: "lost on the way, of the speed",
    most: 1.1,
    taste: true,
    why: "past that more goes into air and weight than into going sideways",
    over: "less air at the ground, or a heavier gas",
  },
  q: {
    is: "presses, kPa",
    most: 35,
    why: "a ship broadside breaks at 14.7 (Hard) to 44 (Easy), and by the mark one flies a third of that crooked at most",
    over: "less air at the ground",
  },
  nose: {
    is: "nose, K",
    most: 0.8 * LEAST_HOT,
    why: `what takes least on a hull takes ${Math.round(LEAST_HOT)}, and a fifth is kept for a climb that is flown flatter`,
    over: "a heavier gas, or one that heats less",
  },
  sinks: {
    is: "a light ship's coast loses, km",
    most: 30,
    why: "a low orbit is 20 km over the air: more than this and a cut on the number falls back in",
    over: HEAVIER,
  },
  g: {
    is: "home from low orbit, g",
    most: 8,
    why: "people black out at 12 (Hard)",
    over: LIGHTER,
  },
  shield: {
    is: "shield worn, kg/m²",
    most: 6,
    why: "half of the 12 a shield has",
    over: "a gas that heats less",
  },
  corridor: {
    is: "way in, km wide",
    least: 6,
    why: "a burn of 1 m/s off, half way from a moon, moves the low point by 2 to 5 km",
    under: LIGHTER,
  },
  falls: {
    is: "under a parachute, m/s",
    most: 60,
    why: `${SAFE_SPEED_TOUGH} is a landing; up to 60 an engine finishes it; past that the parachute is no use`,
    over: "more air at the ground, or less pull",
  },
  push: {
    is: "engines at the ground, of home's",
    least: 0.8,
    why: "under that no engine of ours that is made for the ground lifts its rocket",
    under: "less air at the ground, or a heavier gas",
  },
  breath: {
    is: "oxygen, kPa",
    least: BREATHES / 1000,
    why: "said of a world whose air is marked as fit to breathe: with less they need the suit's",
    under: "more oxygen in the mix, or more air at the ground",
  },
  warm: {
    is: "ground, K",
    most: 400,
    why: "hotter, and a suit is out in under ten minutes (sim/suitHeat.ts). Cold is not judged: a suit lasts five minutes in the worst, and ships don't mind",
    over: "less that it keeps itself warm by (warms)",
  },
  press: {
    is: "ground, kPa",
    most: 1_000,
    why: "no engine made for the ground pushes against more, and nobody works in it",
    over: "less air at the ground, or a heavier gas",
  },
  frost: {
    is: "gas stays gas by, K",
    least: 0,
    why: "colder than that it falls as snow, and the world has other air than it says",
    under: "a gas that boils colder, less of it, or a warmer ground",
  },
  updown: {
    is: "a lander down and up, m/s",
    most: 4_000,
    why: "one stage of 311 s, from a low orbit: past that less than a quarter of a lander is engine, tanks, seat and shield",
    over: "less air at the ground, or less pull",
  },
} satisfies Record<string, Band>;

/** Said of a world without air in place of what to do about its gas. */
const BARE = "nothing but its size and pull";
export interface World {
  name: string;
  is: Partial<Record<Measure, number>>;
  /** Said beside it: how it comes down, what flies there, which gas is near its frost. */
  notes: string[];
  /** The measures that are out of their band, and what to do about each. */
  fails: { of: Measure; do: string }[];
}
/** Every measure of a world, and what is wrong with it. */
export function judge(b: Body): World {
  const a = b.atmosphere;
  const low = lowHeight(b);
  const v = lowSpeed(b);
  const is: World["is"] = {
    speed: v,
    period: (2 * Math.PI * (b.radius + low)) / v / 60,
  };
  const notes: string[] = [];
  const near = childrenOf(b).map(
    (c) => c.orbit!.a * (1 - (c.orbit!.e ?? 0)) - c.soi,
  );
  is.reach = (b.radius + low) / Math.min(b.soi, ...near);
  const ground = b.terrain.recipe !== "gas" && !b.star;
  if (ground) {
    const x = usualClimb(b);
    if (x.why) notes.push(`a rocket ${x.why}`);
    is.clear = (low - b.terrain.maxHeight) / 1000;
    is.up = x.why ? Infinity : x.cost;
    if (!x.why) {
      is.sits = x.sits / 60;
      is.burn = x.burn;
      if (b === TELLUS) is.minutes = (x.top + x.burn / 2) / 60;
      else notes.push(`${Math.round(x.top / 60)} min to the top`);
    }
    if (a) {
      if (!x.why) is.air = (x.cost - v) / v;
      if (!x.why) is.q = x.q / 1000;
      if (!x.why) is.nose = x.hot;
      if (!x.why) is.sinks = x.sinksLight / 1000;
    }
    const falls =
      a && pressure(b, 0) > NONE
        ? Math.sqrt(
            (2 * CAPSULE.mass * pull(b)) / (density(b, 0) * CHUTE.chute!.cdA),
          )
        : Infinity;
    if (isFinite(falls)) is.falls = falls;
    if (b !== TELLUS) is.updown = upAndDown(b, falls);
  }
  if (a) {
    is.top = a.top / 1000;
    is.share = low / b.radius;
    const past = comesAt(b);
    const [least, most] = corridor(b, past, FAINT_G);
    const mid = entryOf(b, (least + most) / 2, { past });
    is.shield = mid.used;
    if (ground) {
      const down = entryOf(b, Math.min(0.25 * a.top, thinTo(b, DIP_AIR)), {
        from: low,
      });
      is.g = down.g;
      is.shield = Math.max(mid.used, down.used);
    }
    // (so little that a ship meets it as if there were none)
    const real = pressure(b, 0) > NONE;
    if (!real) notes.push("as good as no air to a ship");
    else if (most <= least) notes.push("its air is too thin to catch a ship");
    else is.corridor = (most - least) / 1000;
    if (real && most > least)
      notes.push(
        `low point ${Math.round(least / 1000)} to ${Math.round(most / 1000)} km, ${Math.round(past)} m/s from far off`,
      );
    if (ground) {
      is.press = pressure(b, 0) / 1000;
      is.warm = airWarmth(b, a).ground;
      if (a.oxygen) is.breath = oxygenPresses(b, 0) / 1000;
      const [first] = usualStages(b, toOrbit(TELLUS));
      is.push = inAir(first.F, first.FSL, atmospheres(b, 0)) / first.FSL;
      const flies = Math.sqrt((2 * WING * pull(b)) / (density(b, 0) * LIFT));
      notes.push(
        flies < 0.7 * soundSpeed(b)
          ? `wings carry from ${Math.round(flies)} m/s, ${burnsIn(b) ? "jets run" : "no jets"}`
          : "nothing flies",
      );
    }
    const f = nearFrost(b);
    if (f) {
      is.frost = f.spare;
      if (f.spare < 0)
        notes.push(`${f.gas} snows from ${Math.round(f.height / 1000)} km up`);
    }
  }
  const fails: World["fails"] = [];
  for (const [of, band] of Object.entries(BANDS) as [Measure, Band][]) {
    const x = is[of];
    if (x === undefined) continue;
    if (band.most !== undefined && !(x <= band.most))
      fails.push({ of, do: a ? (band.over ?? "") : BARE });
    if (band.least !== undefined && !(x >= band.least))
      fails.push({ of, do: band.under ?? "" });
  }
  return { name: b.name, is, notes, fails };
}

// ---- What to choose -----------------------------------------------------------------------------------------------

/** What of a world's air is chosen. */
export type Choice = Partial<
  Pick<Atmosphere, "seaLevelDensity" | "warms"> & { gas: Mix }
>;
/** Gives a world of the game that air instead, to be judged. Only for a program that ends with it (scripts/worlds.mjs): nobody flies here. */
export function tryAir(b: Body, c: Choice) {
  let p = b;
  while (p.parent !== null && !BODIES[p.parent].star) p = BODIES[p.parent];
  const gas = c.gas ?? b.atmosphere?.gas;
  if (!gas || !p.orbit) throw new Error(`${b.name} has no gas to go by`);
  const was = { seaLevelDensity: 1, ...b.atmosphere };
  b.atmosphere = aired(
    { ...was, ...c, gas },
    b.radius,
    pull(b),
    p.orbit.a,
    b.ocean,
  );
  b.railsFloor = b.surfaceRefAlt = b.atmosphere?.top ?? 0;
}
/** How much of a world's main gas to give up for another so that its air ends `top` m up (tens of km). Null: no share does it. */
export function mixFor(b: Body, top: number, other: Gas): Mix | null {
  const was = b.atmosphere!;
  const all = Object.entries(was.gas!) as [Gas, number][];
  const whole = all.reduce((n, x) => n + x[1], 0);
  const [main, most] = all.reduce((x, y) => (y[1] > x[1] ? y : x));
  const mix = (part: number): Mix => ({
    ...was.gas,
    [main]: most - part,
    [other]: (was.gas![other] ?? 0) + part,
  });
  const does: Mix[] = [];
  for (let k = 0; k <= 100; k++) {
    const m = mix((most * k) / 100);
    tryAir(b, { gas: m });
    if (b.atmosphere?.top === top) does.push(m);
  }
  b.atmosphere = was;
  b.railsFloor = b.surfaceRefAlt = was.top;
  // (its top is a round one: of all that give it, the middle)
  const best = does[does.length >> 1];
  if (!best) return null;
  return Object.fromEntries(
    (Object.entries(best) as [Gas, number][])
      .filter((x) => x[1] > 0)
      .map(([g, n]) => [g, Math.round((100 * n) / whole)]),
  );
}
