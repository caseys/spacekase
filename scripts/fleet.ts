/**
 * How the ships that come with the game do what each is for, by sums: every one up to orbit by simulated hands and on with its job, every plane off
 * the runway and up. What a ship has to do and what counts as doing it stand here (JOBS, MARKS). Not part of the game: `npm run fleet` prints it
 * (fleet.mjs). After a change to a world's air, a part or a ship; see playable.ts for the worlds.
 */
import { BLUNT_WAVE, FLAP_STEPS, airLoads, dragOf } from "../src/sim/aero";
import {
  TELLUS,
  WORLDS,
  atmospheres,
  burnsLike,
  density,
  lowHeight,
  soundSpeed,
  steepTo,
  stoppedAt,
  surfaceVelocity,
  useLevel,
  type Body,
} from "../src/sim/bodies";
import {
  climbDone,
  climbStages,
  climbTilt,
  climbing,
  coastsTo,
  fastEnough,
  flatAbove,
  levelBy,
  riseOf,
  topOf,
  topOff,
  toTop,
  type Rise,
  type Stage,
} from "../src/sim/climb";
import { airLimit, difficulty } from "../src/sim/difficulty";
import {
  SAFE_SPEED_TOUGH,
  T_AMBIENT,
  airHeat,
  skinAfter,
} from "../src/sim/limits";
import { Flight } from "../src/sim/flight";
import { elements } from "../src/sim/kepler";
import { CHUTE_SPARE, judgeLanding, opensIn } from "../src/sim/landing";
import { asBuilt, lumpsOf } from "../src/sim/massItems";
import { massProps } from "../src/sim/massprops";
import { exposure, partLimit } from "../src/sim/tearing";
import { around } from "../src/sim/temperature";
import { burnTimes } from "../src/sim/queue";
import type { SasMode } from "../src/sim/sas";
import { tripCost } from "../src/sim/transfer";
import { add, dot, len, norm, scale, sub } from "../src/sim/vec";
import {
  roomOn,
  RUNWAYS,
  surfaceOf,
  type RunwayKind,
  type Surface,
} from "../src/terrain/ground";
import { setSites } from "../src/terrain/sites";
import { gLimit, partDef, tempLimit } from "../src/vessel/catalog";
import {
  able,
  attachedAt,
  built,
  compile,
  engineMdot,
  inMode,
  ispIn,
  type Burn,
  type CEngine,
  type Compiled,
  type Craft,
  type Phase,
} from "../src/vessel/craft";
import { AIR_OUT, airShare, intakeAir } from "../src/vessel/engineAir";
import { inAir as inNozzle } from "../src/vessel/curve";
import { savedAs } from "../src/vessel/feed";
import { landerOf } from "../src/vessel/lander";
import {
  approachSpeed,
  flapsOf,
  inAir,
  planeFacts,
  ROTATE,
  withFlaps,
} from "../src/vessel/plane";
import { PROPELLANTS } from "../src/vessel/propellants";
import { FIELD, STOCK, type StockShip } from "../src/vessel/stock";
import { newWorld } from "../src/world/store";
import { G0 } from "../src/config";
import { climbOf } from "./playable";

const DEG = Math.PI / 180;
const DAY = 86_400;
const HOME_AIR = TELLUS.atmosphere!.seaLevelDensity;
const TOP = TELLUS.atmosphere!.top;
const LOW = lowHeight(TELLUS);
const named = (n: string) => WORLDS.find((b) => b.name === n)!;
const pullOf = (b: Body) => b.mu / (b.radius * b.radius);

// ---- What each is for ---------------------------------------------------------------------------------------------

/** Carried on top of every burn past the low orbit: orbits are neither round nor in one plane. */
const MORE = 1.05;
/** m/s from a low orbit back into the air. */
const DOWN = 60;
interface Leg {
  /** m/s; and the days that go by after it, in which cold fuel boils away. */
  dv: number;
  days?: number;
  /** What it took along (TOWS) stays there. */
  drops?: true;
}
/** From a low orbit round home out to a world, with that on top: m/s to leave, into a low orbit there, into a loose one, and days on the way. */
function trip(name: string) {
  const { leave, enter, loose, tof } = tripCost(TELLUS, named(name));
  return {
    leave: MORE * leave,
    enter: MORE * enter,
    loose: MORE * loose,
    days: tof / DAY,
  };
}
interface Job {
  is: string;
  /** From the low orbit on, one after the other. */
  legs: () => Leg[];
  /**
   * On which worlds it comes down with its last `by` stages, `back` up again, and what then takes it home. first: those finish the way there too, where nothing
   * is in front of their engine.
   */
  lands?: {
    on: string[];
    by: number;
    first?: true;
    back?: true;
    then?: () => number;
  };
}
const up: Job = { is: "orbit and home", legs: () => [{ dv: DOWN }] };
const past = (name: string): Job => ({
  is: `past ${name} and home`,
  legs: () => [{ dv: trip(name).leave }],
});
const onto = (name: string): Leg[] => {
  const { leave, enter, days } = trip(name);
  return [{ dv: leave, days }, { dv: enter }];
};
/** m/s a long, weak burn loses, in two goes a round apart. */
const LOSS = 150;
/** By name. */
export const JOBS: Record<string, Job> = {
  "Pathfinder I": up,
  Pelican: up,
  Robin: up,
  Sparrow: up,
  "Pathfinder II": past("Selene"),
  Decade: past("Selene"),
  Tern: {
    is: "to a station and home",
    legs: () => [{ dv: 250 }, { dv: DOWN }],
  },
  Wren: { is: "meets another in orbit", legs: () => [{ dv: 250 }] },
  "Pathfinder H": {
    is: "round Selene and home",
    legs: () => [...onto("Selene"), { dv: trip("Selene").enter }],
  },
  "Pathfinder L": {
    is: "onto Selene or Cinder and home",
    legs: () => onto("Selene"),
    lands: {
      on: ["Selene", "Cinder"],
      by: 1,
      first: true,
      back: true,
      then: () => trip("Selene").enter,
    },
  },
  Mule: {
    is: "onto Selene",
    legs: () => onto("Selene"),
    lands: { on: ["Selene"], by: 1, first: true },
  },
  Magpie: {
    is: "onto Selene",
    legs: () => onto("Selene"),
    lands: { on: ["Selene"], by: 1, first: true },
  },
  Lark: { is: "round Selene", legs: () => onto("Selene") },
  Roost: { is: "round Selene", legs: () => onto("Selene") },
  Drover: {
    is: "5 t to an orbit round Selene, and back without it",
    legs: () => {
      const { leave, enter, days } = trip("Selene");
      return [{ dv: leave, days }, { dv: enter, drops: true }, { dv: enter }];
    },
  },
  Farseer: {
    is: "loose round Magnus",
    legs: () => [
      { dv: trip("Magnus").leave, days: trip("Magnus").days },
      { dv: trip("Magnus").loose },
    ],
  },
  Dipper: {
    is: "onto Ochre or Nimbus",
    legs: () => [...onto("Ochre"), { dv: DOWN }],
    lands: { on: ["Ochre", "Nimbus"], by: 1 },
  },
  Petrel: {
    is: "into Rime, Thalassa or Nebula",
    legs: () => [
      { dv: trip("Rime").leave + LOSS, days: trip("Rime").days },
      { dv: 100 },
    ],
    lands: { on: ["Rime", "Thalassa", "Nebula"], by: 1 },
  },
  Osprey: {
    is: "onto Ochre and home",
    legs: () => onto("Ochre"),
    lands: {
      on: ["Ochre"],
      by: 2,
      back: true,
      then: () => trip("Ochre").enter,
    },
  },
  Colossus: {
    is: "loose round Magnus and home",
    legs: () => {
      const { leave, loose, days } = trip("Magnus");
      return [
        { dv: leave + LOSS, days },
        { dv: loose, days: 284 / 4 },
        { dv: loose + 100 },
      ];
    },
  },
};
/** kg that Drover takes along on the way there, whichever stage pushes. */
const TOWS: Record<string, number> = { Drover: 5_000 };

// ---- What counts as doing it ---------------------------------------------------------------------------------------

interface Mark {
  is: string;
  least?: number;
  most?: number;
  why: string;
}
/** The one table of them. Judged on Hard: Standard and Easy take as much or more of everything. */
export const MARKS = {
  mark: {
    is: "to orbit on the mark, %",
    least: 95,
    why: "simulated hands: 0.5 to 2 s late, up to 3° off, in steps, the engine cut up to 2 s late",
  },
  words: {
    is: "to orbit by the words alone, %",
    least: 90,
    why: "the same hands without the mark: half over and level at the heights told, up to a quarter off, and on the horizon while the top is too far off (climb.ts, runsAhead), from a fifth lower or higher than told and by as much more or less to the top",
  },
  last: {
    is: "last burn, s: middle, on the mark or by the words, the longer",
    most: 50,
    why: "short enough that its middle is judged by hand",
  },
  last9: {
    is: "nine in ten",
    most: 60,
    why: "past a minute it isn't",
  },
  minutes: {
    is: "to a closed orbit, min",
    most: 9,
    why: "a quick round without time warp",
  },
  spare: {
    is: "left after its job, m/s",
    least: 100,
    why: "the middle climb; with less, one slip is the end of the trip",
  },
  spare9: {
    is: "and after a poor climb",
    least: 0,
    why: "nine in ten do the whole job",
  },
  pad: {
    is: "push at the pad",
    least: 1.3,
    most: 2.1,
    why: "less crawls off the pad and wastes fuel; more is an engine too big, and too fast where the air is thick",
  },
  next: {
    is: "of the weakest stage on the way up",
    why: "shown: whether that is enough, the first two say",
  },
  g: {
    is: "most g, of what crew and parts take",
    most: 0.9,
    why: "on Hard; 1 is people out cold, or a part torn off",
  },
  turns: {
    is: "turned over, %",
    most: 1,
    why: "the air turns it more than engines, fins and wheels hold (Hard: that side load breaks it)",
  },
  hot: {
    is: "hottest part, of what it takes",
    most: 0.9,
    why: "nine in ten climbs, on the mark; 1 burns it off",
  },
  ground: {
    is: "left on the ground there, m/s",
    least: 0,
    why: "8% over what its landing and its way up take, with its own drag",
  },
  chute: {
    is: "under its parachutes at home, m/s",
    most: SAFE_SPEED_TOUGH,
    why: "what a capsule takes",
  },
} satisfies Record<string, Mark>;
export const PLANE_MARKS = {
  run: {
    is: "run to take off, m, of what its card says",
    most: 1,
    why: "a longer one is a lie",
  },
  roof: {
    is: "ceiling, km",
    least: 5,
    why: "over any mountain of home, with something to spare",
  },
  fast: { is: "fastest, m/s", why: "shown" },
  window: {
    is: "nose up to orbit with 100 m/s left, degrees wide",
    least: 3,
    why: "flown by hand: a degree and a half either way",
  },
  spare: { is: "left in orbit, m/s", least: 100, why: "the best of them" },
} satisfies Record<string, Mark>;
/** m of runway their cards speak of, full (stock.ts); of one whose card gives none, no less than FIELD times its measured run. */
const RUNS: Record<string, number> = {
  Gull: 400,
  Swift: 400,
  Heron: 900,
  Kestrel: 500,
  Peregrine: 1000,
  Albatross: 800,
  Moth: 900,
  Swallow: 1700,
};

// ---- A ship -------------------------------------------------------------------------------------------------------

/** A stage in more detail than the climb of a world needs it. */
interface Part {
  k: number;
  m0: number;
  prop: number;
  isp: number;
  mdot: number;
  /** N, by how hard the air presses. */
  thrust: Burn["thrust"];
  /** Of what it burns, a day, on Hard. */
  boils: number;
  stage: Stage;
  /** Full and dry: where its middle is, how hard it is to turn, and what its engines and wheels turn it with, N m. */
  turn: { y: number; I: number; gimbal: number; wheel: number }[];
  /** g that the least of its parts takes. */
  g: number;
  /** K that the first at its nose and at its sides take, and that part. */
  takes: { top: number; side: number };
}
interface Ship {
  name: string;
  c: Compiled;
  list: Part[];
  air: ReturnType<typeof inAir>;
  shells: { k: number; kg: number }[];
}
export function shipOf(craft: Craft): Ship {
  const c = compile(craft);
  const burns: Burn[] = [];
  const all = built(c, undefined, (b) => burns.push(b));
  const air = inAir(c);
  const stages = climbStages(c, all);
  const load = asBuilt(c);
  const prop = [...load.prop];
  const list = stages.map((stage): Part => {
    const { k } = stage;
    const own = burns.filter((b) => b.k === k);
    const burnt = own.reduce((a, b) => a + b.m0 - b.m1, 0);
    const lit = own[0].engines;
    const turns = () => {
      const { com, I } = massProps(lumpsOf(c, { ...load, prop: [...prop] }, k));
      return {
        y: com[1],
        I: I[2],
        gimbal: lit.reduce(
          (a, e) =>
            a + e.thrustVac * Math.sin(e.gimbal) * Math.abs(e.pos[1] - com[1]),
          0,
        ),
        wheel: c.parts.reduce(
          (a, p) =>
            a +
            (attachedAt(c, p.seg, k) ? (partDef(p.def).wheel?.torque ?? 0) : 0),
          0,
        ),
      };
    };
    const full = turns();
    for (const b of own)
      for (const e of b.engines)
        prop[e.pool] = Math.max(0, prop[e.pool] - engineMdot(e) * b.dt);
    const on = c.parts.filter((p) => attachedAt(c, p.seg, k));
    return {
      k,
      m0: stage.m0,
      prop: burnt,
      isp: stage.F / stage.mdot / G0,
      mdot: stage.mdot,
      thrust: (pressure) =>
        (own[0].thrust(pressure) * stage.F) / own[0].thrust(0),
      boils: Math.max(
        ...lit.map((e) => PROPELLANTS[c.pools[e.pool].fuel ?? ""]?.boil ?? 0),
      ),
      stage,
      turn: [full, turns()],
      g: Math.min(...on.map((p) => gLimit(partDef(p.def)))),
      takes: heatOf(c, air, k),
    };
  });
  return {
    name: craft.name,
    c,
    list,
    air,
    shells: c.fairings.map((f) => ({
      k: c.segments[f.seg].detach,
      kg: c.segments[f.seg].dry,
    })),
  };
}
/** What the skin of its nose and of its sides may reach before the first part there goes, as skin.ts and tearing.ts have it. */
function heatOf(c: Compiled, air: Ship["air"], k: number): Part["takes"] {
  const wings = new Set(air.fins.map((f) => f.i));
  const mid = c.parts.reduce((a, p) => a + p.pos[1], 0) / c.parts.length;
  const out = { top: c.heatTop[k].limit, side: Infinity };
  c.parts.forEach((p, i) => {
    const d = partDef(p.def);
    const cover = air.housed.get(i);
    if (!attachedAt(c, p.seg, k) || d.kind === "shield" || d.kind === "pod")
      return;
    if (cover !== undefined && attachedAt(c, cover, k)) return;
    const off = Math.hypot(p.pos[0], p.pos[2]);
    const hull = off <= 0.1;
    const outer = off + Math.max(d.rTop, d.rBot) + (d.fin?.span ?? 0);
    const limit = partLimit(d, wings.has(i), hull);
    if (
      !(hull && (d.kind === "chute" || d.kind === "nose")) &&
      outer > c.heatTop[k].rn + 0.05
    )
      out.side = Math.min(out.side, limit);
    if (exposure(d, wings.has(i)) > 1 && p.pos[1] >= mid)
      out.top = Math.min(
        out.top,
        partLimit(d, wings.has(i), false),
        tempLimit(d, "top"),
      );
  });
  return out;
}

// ---- Up, by hand --------------------------------------------------------------------------------------------------

/** 0 to 1, the same row for the same seed: two ships, and two airs, meet the same hands. */
function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
interface Flown {
  why: string;
  minutes: number;
  last: number;
  /** What is left in each stage from the one it is in, m/s to be. */
  at: { i: number; m: number; prop: number } | null;
  g: number;
  hot: number;
  q: number;
}
/** rad/s a ship is turned at, at the most. */
const TURNS = 0.5;
/** The air's push on a flap up to which it turns all the way, of the side load a ship takes (sim/airflow.ts). */
const FLAPS = 0.5;
/** The two heights a pilot is told, m: half over, and level. */
interface Told {
  half: number;
  level: number;
}
/** Up from home by a hand. words: without the mark, by those alone. most: of its stages. */
export function flown(
  s: Ship,
  seed: number,
  words: Told | null,
  most: number,
): Flown {
  const rnd = dice(seed * 7919 + 13);
  const from = (a: number, b: number) => a + (b - a) * rnd();
  const b = TELLUS;
  const { c, list, air } = s;
  const hand = {
    start: from(500, 3_000),
    half: (words?.half ?? 0) * from(0.75, 1.25),
    level: (words?.level ?? 0) * from(0.75, 1.25),
    late: from(0.5, 2),
    cut: from(0, 2),
    step: words ? from(2, 7) : 3,
    flat: flatAbove(b) * (words ? from(0.8, 1.2) : 1),
    far: topOff(b) * (words ? from(0.83, 1.22) : 1),
    wind: (rnd() + rnd() + rnd() - 1.5) * 40,
  };
  const spin = (2 * Math.PI) / b.rotationPeriod;
  const stress = airLimit();
  const shells = s.shells.map((f) => ({ ...f, on: true }));
  let i = 0;
  let part = list[0];
  let { m0: m, prop } = part;
  let r = b.radius + 5;
  let going = 0; // rad round the world since the pad
  let rise = 0;
  let side = spin * r;
  let [tilt, turning, asked, err] = [0, 0, 0, 0];
  let shape = part.k;
  let takes = part.takes;
  let [on, wait, cut, over] = [true, 0, Infinity, 0];
  let [top, sides] = [T_AMBIENT, T_AMBIENT];
  const seen: [number, number][] = [];
  const out: Flown = {
    why: "",
    minutes: 0,
    last: 0,
    at: null,
    g: 0,
    hot: 0,
    q: 0,
  };
  const inWind = (j: number) => {
    const cover = air.housed.get(j);
    return (
      attachedAt(c, c.parts[j].seg, shape) &&
      !(cover !== undefined && attachedAt(c, cover, shape))
    );
  };
  let looked = -1;
  for (let t = 0; t < 3_000;) {
    const h = r - b.radius;
    const drift = side - spin * r;
    const now: Rise = { height: h, up: rise, side, drift };
    if (h < 0 || rise < -300) return { ...out, why: "falls back" };
    // Over the air with the engine off: the path leads to its top.
    if (!on && (rise <= 0 || h >= TOP)) {
      const high = topOf(b, r, rise, side);
      if (high < TOP) return { ...out, why: "tops out in the air" };
      const at = b.radius + high;
      const need = Math.sqrt(b.mu / at) - (r * side) / at;
      const a = 1 / (2 / r - (rise * rise + side * side) / b.mu);
      const e = at / a - 1;
      const E = Math.acos(Math.max(-1, Math.min(1, (1 - r / a) / e)));
      const more =
        rise > 0
          ? (Math.PI - (E - e * Math.sin(E))) * Math.sqrt(a ** 3 / b.mu)
          : 0;
      const end = spend(list, { i, m, prop }, need, most);
      out.last = end.s;
      out.minutes = (t + more + end.s / 2) / 60;
      if (end.short > 0) return { ...out, why: "runs dry" };
      out.at = end.at;
      return out;
    }
    const thin = h > TOP * 0.75;
    const dt = thin || !on ? 0.2 : 0.1;
    // What the hand asks, late and in steps.
    if (on && t - looked >= 0.5) {
      looked = t;
      let want = !words
        ? climbTilt(b, now)
        : h < hand.start
          ? 0
          : h < hand.half
            ? (45 * (h - hand.start)) / (hand.half - hand.start)
            : Math.min(
                90,
                45 + (45 * (h - hand.half)) / (hand.level - hand.half),
              );
      if (words && h > hand.flat && toTop(b, now) > hand.far) want = 90;
      seen.push([t, want]);
      while (seen.length > 1 && seen[1][0] <= t - hand.late) seen.shift();
      const w = seen[0][1];
      if (
        Math.abs(w - (asked - err)) >= hand.step ||
        (w >= 89.9 && asked - err < w)
      ) {
        err = w < 1 ? 0 : from(-3, 3);
        asked = w + err;
      }
    }
    const f = 1 - prop / part.prop;
    const [a, z] = part.turn;
    const y = a.y + (z.y - a.y) * f;
    const I = a.I + (z.I - a.I) * f;
    const sin = Math.sin(tilt * DEG);
    const cos = Math.cos(tilt * DEG);
    const rho = density(b, h);
    let [fr, fs, twist, damp, flaps] = [0, 0, 0, 0, 0];
    const w = hand.wind * Math.exp(-(((h - 10_000) / 8_000) ** 2));
    const past = drift - w;
    const v = Math.hypot(rise, past);
    const q = 0.5 * rho * v * v;
    if (q > 1) {
      const sound = soundSpeed(b, h);
      const mach = v / sound;
      const own = [past * cos - rise * sin, rise * cos + past * sin] as const;
      const straight = own[1] / v;
      const L = airLoads(
        [own[0], own[1], 0],
        [0, 0, 1e-3],
        [0, y, 0],
        rho,
        mach,
        c.side[shape],
        1,
        air.fins,
        inWind,
        [],
        undefined,
        stress * FLAPS,
      );
      const cdA = c.area[shape] * c.cd[shape] * Math.max(0, straight);
      const held = dragOf(b, h, v, cdA, c.wave[shape], { rho, sound });
      fr = -held * rise + L.F[1] * cos - L.F[0] * sin;
      fs = -held * past + L.F[1] * sin + L.F[0] * cos;
      // (turned toward +x is a lean further over: about -z)
      twist = -L.tau[2];
      damp = Math.abs(L.damp[2]) / 1e-3;
      flaps = L.flaps.reduce(
        (n, x) => n + Math.abs(x.tau[2]) * (x.give ?? 1),
        0,
      );
      const across = Math.sqrt(Math.max(0, 1 - straight * straight));
      if (q > 2_000 && (straight < Math.cos(40 * DEG) || q * across > stress)) {
        over += dt;
        if (over > 1) return { ...out, why: "turns over" };
      } else over = 0;
      out.q = Math.max(out.q, q);
      const { K } = around(
        b,
        [r * Math.cos(going), 0, -r * Math.sin(going)],
        t,
      );
      const stop = stoppedAt(b, K, mach);
      const heats = b.atmosphere!.heats;
      const nose = airHeat(v, rho, c.heatTop[shape].rn, heats);
      const wide = Math.max(0.25, Math.sqrt(c.area[shape] / Math.PI));
      top = skinAfter(
        top,
        nose * (0.15 + 0.85 * Math.abs(straight)),
        stop,
        dt,
        K,
      );
      sides = skinAfter(
        sides,
        0.05 * nose + 0.7 * airHeat(v, rho, wide, heats) * across,
        stop,
        dt,
        K,
      );
      out.hot = Math.max(out.hot, top / takes.top, sides / takes.side);
    }
    // Turning: toward what is asked, as fast as engines, wheels and fins can against the air.
    const goal = Math.max(-TURNS, Math.min(TURNS, 2 * (asked - tilt) * DEG));
    const can = (on && wait <= 0 ? a.gimbal : 0) + a.wheel + flaps;
    const blown = twist - damp * turning;
    const does = Math.max(
      -can,
      Math.min(can, I * (goal - turning) * 5 - blown),
    );
    turning = Math.max(-2, Math.min(2, turning + ((does + blown) / I) * dt));
    tilt += (turning * dt) / DEG;
    let F = 0;
    let burnt = 0;
    if (on && wait > 0) wait -= dt;
    else if (on) {
      F = part.thrust(atmospheres(b, h, rho));
      burnt = Math.min(prop, part.mdot * dt);
    }
    out.g = Math.max(
      out.g,
      Math.hypot(F * cos + fr, F * sin + fs) /
        m /
        G0 /
        Math.min(part.g, s.c.crew ? difficulty().crewG : part.g),
    );
    const was = side;
    side += ((F * sin + fs) / m - (rise * side) / r) * dt;
    r += rise * dt;
    going += (was / r) * dt;
    rise += ((F * cos + fr) / m - b.mu / (r * r) + (was * was) / r) * dt;
    m -= burnt;
    prop -= burnt;
    t += dt;
    if (!on) continue;
    // The fairing goes where the air has stopped heating.
    for (const x of shells)
      if (x.on && x.k <= shape && h > 0.95 * TOP) {
        x.on = false;
        m -= x.kg;
        shape = x.k + 1;
        takes = heatOf(c, air, shape);
      }
    if (prop <= 1e-6) {
      if (i + 1 >= most) {
        if (topOf(b, r, rise, side) < TOP) return { ...out, why: "runs dry" };
        on = false;
        continue;
      }
      part = list[++i];
      ({ m0: m, prop } = part);
      for (const x of shells) {
        if (!x.on && x.k >= part.k) m -= x.kg;
        if (x.k < part.k) x.on = false;
      }
      shape = Math.max(shape, part.k);
      takes = heatOf(c, air, shape);
      wait = 1 + from(0, 1.5);
      continue;
    }
    if (cut === Infinity) {
      const ship = {
        mass: m,
        cdA: c.area[shape] * c.cd[shape],
        wave: c.wave[shape],
      };
      if (
        fastEnough(b, side) &&
        topOf(b, r, rise, side) >= LOW &&
        climbDone(b, coastsTo(b, now, ship), side)
      )
        cut = t + hand.cut;
    } else if (t >= cut) on = false;
  }
  return { ...out, why: "takes for ever" };
}

// ---- And on ------------------------------------------------------------------------------------------------------

type At = NonNullable<Flown["at"]>;
/** `dv` m/s out of its stages from where it is, no further than `to` of them, `tow` kg (in `from.m` already) on top of each. s: how long that burns; short: m/s it hadn't. */
function spend(
  list: readonly Part[],
  from: At,
  dv: number,
  to: number,
  tow = 0,
) {
  const rest = list.slice(from.i, to).map((p, j) => {
    const { m, prop } = j ? { m: p.m0 + tow, prop: p.prop } : from;
    const dv = p.isp * G0 * Math.log(m / (m - prop));
    return { ...p.stage, dv, m0: m, prop, isp: p.isp };
  });
  const [s] = burnTimes(rest, [dv]);
  let at = from;
  let short = dv;
  for (const [j, x] of rest.entries()) {
    if (short <= 0) break;
    const kg =
      x.dv < short ? x.prop : x.m0 * (1 - Math.exp(-short / (x.isp * G0)));
    at = { i: from.i + j, m: x.m0 - kg, prop: x.prop - kg };
    short -= x.dv;
  }
  return { at, s, short: Math.max(0, short) };
}
/** m/s left in its stages up to `to`. */
const leftOf = (list: readonly Part[], at: At, to: number) =>
  list
    .slice(at.i, to)
    .reduce(
      (a, p, j) =>
        a +
        p.isp *
          G0 *
          (j
            ? Math.log(p.m0 / (p.m0 - p.prop))
            : Math.log(at.m / (at.m - at.prop))),
      0,
    );
/** Where it is after the way there, from the low orbit, in its stages up to `to`; short: m/s it hadn't. */
function gone(s: Ship, job: Job, from: At, to: number) {
  let tow = TOWS[s.name] ?? 0;
  let at = { ...from, m: from.m + tow };
  for (const { dv, days = 0, drops } of job.legs()) {
    const x = spend(s.list, at, dv, to, tow);
    if (x.short > 0) return { at: x.at, short: x.short };
    at = x.at;
    // (seven parts in ten of it in the sun, as it turns)
    const kg =
      at.prop *
      (1 - Math.exp(-s.list[at.i].boils * difficulty().boil * 0.7 * days));
    at = { ...at, m: at.m - kg - (drops ? tow : 0), prop: at.prop - kg };
    if (drops) tow = 0;
  }
  return { at, short: 0 };
}
/** What is left after its job, m/s; less than 0: it is short of that. */
function afterJob(s: Ship, job: Job, from: At): number {
  const { lands } = job;
  const to = s.list.length - (lands && !lands.first ? lands.by : 0);
  if (from.i >= to) return -Infinity;
  const { at, short } = gone(s, job, from, to);
  if (short > 0) return -short;
  return lands?.first
    ? Math.min(...lands.on.map((n) => onGround(s, job, n, at)))
    : leftOf(s.list, at, to);
}
/** m/s of engine from a low orbit down to the ground: braking tail first from the height where that takes least, then its parachutes if they hold, and the engine again for the last of it. */
function comesDown(
  b: Body,
  s: {
    m: number;
    cdA: number;
    /** m² of all its parachutes, and Pa they are opened in. */
    chutes: number;
    holds: number;
    F: number;
    FSL: number;
    isp: number;
  },
): number {
  const top = b.atmosphere?.top ?? lowHeight(b);
  const g = pullOf(b);
  const spin = (2 * Math.PI) / b.rotationPeriod;
  let best = Infinity;
  for (const dips of b.atmosphere ? [0, 0.1, 0.2, 0.35] : [0])
    for (let part = 0; part <= 1; part += 0.05) {
      const from = part ** 2 * top;
      const rp = b.radius + Math.max(b.terrain.maxHeight, dips * top);
      const ra = b.radius + lowHeight(b);
      const E = -b.mu / (rp + ra);
      let r = b.radius + 0.999 * top;
      let side = (rp * Math.sqrt(2 * (E + b.mu / rp))) / r;
      let rise = -Math.sqrt(Math.max(0, 2 * (E + b.mu / r) - side * side));
      let m = s.m;
      let dv = 0;
      let lit = false;
      let ends = Infinity;
      for (let t = 0; t < 6_000; t += 0.25) {
        const h = r - b.radius;
        const past = side - spin * r;
        const v = Math.hypot(rise, past);
        const rho = density(b, h);
        if (h <= 0) {
          // (down before it was slow: only as fast as an engine still stops it in a moment)
          ends = v < 30 ? dv + v : Infinity;
          break;
        }
        if (
          s.chutes &&
          0.5 * rho * v * v < s.holds &&
          opensIn(b, h, () => 0, m / (s.cdA + s.chutes))
        ) {
          const falls = Math.sqrt((2 * m * g) / (density(b, 0) * s.chutes));
          ends = dv + (falls > SAFE_SPEED_TOUGH ? 1.15 * falls : 0);
          break;
        }
        lit ||= h < from;
        if (lit && v < 10) {
          ends = dv + 1.2 * Math.sqrt(2 * g * h);
          break;
        }
        const F = lit ? inNozzle(s.F, s.FSL, atmospheres(b, h, rho)) : 0;
        const kg = (s.F / (s.isp * G0)) * 0.25;
        if (lit) {
          dv += (s.F / m) * 0.25;
          m -= kg;
          if (m < 0.1 * s.m) break;
        }
        const held = (dragOf(b, h, v, s.cdA, BLUNT_WAVE, { rho }) + F / v) / m;
        const was = side;
        side += (-held * past - (rise * side) / r) * 0.25;
        r += rise * 0.25;
        rise += (-held * rise - b.mu / (r * r) + (was * was) / r) * 0.25;
        if (h > top && rise > 0) break;
      }
      best = Math.min(best, ends);
    }
  return best;
}
/** On the ground there: m/s left of its landing stages after 8% more than it takes, them full or as they are at `came`. */
function onGround(s: Ship, job: Job, name: string, came?: At): number {
  const { by, back, then } = job.lands!;
  const b = named(name);
  const first = s.list.length - by;
  const part = s.list[first];
  const { c } = s;
  let at: At =
    came && came.i >= first ? came : { i: first, m: part.m0, prop: part.prop };
  const have = leftOf(s.list, at, s.list.length);
  const stages = (x: At): Stage[] =>
    s.list
      .slice(x.i)
      .map(({ stage }, j) =>
        j ? stage : { ...stage, m0: x.m, burn: x.prop / stage.mdot },
      );
  // (a shield it lets go of before the engine is lit is what meets the air)
  const k = c.heatBot[part.k - 1].shield ? part.k - 1 : part.k;
  const chutes = c.chutes.filter(
    (x) => attachedAt(c, x.seg, part.k) && x.stage <= part.k,
  );
  const down = comesDown(b, {
    m: at.m,
    cdA: c.area[k] * c.cd[k] * c.back[k],
    chutes: chutes.reduce((a, x) => a + x.cdA, 0),
    holds: CHUTE_SPARE * Math.min(...chutes.map((x) => x.maxQ)),
    F: part.stage.F,
    FSL: part.stage.FSL,
    isp: part.isp,
  });
  if (!isFinite(down)) return -Infinity;
  let need = 1.08 * down;
  if (back) {
    at = spend(s.list, at, down, s.list.length).at;
    const lifts = climbing(b, stages(at));
    if (lifts.why) return -Infinity;
    need += 1.08 * lifts.cost + (then?.() ?? 0);
  }
  return have - need;
}
/** The last of it under its parachutes, m/s; undefined: it has none. */
function landsAt(c: Compiled) {
  const k = c.nStages;
  const cdA = c.chutes
    .filter((x) => attachedAt(c, x.seg, k))
    .reduce((a, x) => a + x.cdA, 0);
  if (!cdA) return undefined;
  const { m } = massProps(
    lumpsOf(c, { ...asBuilt(c), prop: c.pools.map(() => 0) }, k),
  );
  return Math.sqrt((2 * m * pullOf(TELLUS)) / (HOME_AIR * cdA));
}

// ---- Planes ------------------------------------------------------------------------------------------------------

/** A plane as it is weighed and trimmed once: what lifts it, what holds it back and what pulls it. */
function planeOf(craft: Craft) {
  const c = compile(craft);
  const facts = planeFacts(c)!;
  const { fins } = inAir(c);
  const intake = c.parts.reduce((a, p) => {
    const i = partDef(p.def).intake;
    return !i ? a : typeof i === "object" ? a + i.area : Infinity;
  }, 0);
  const dry = massProps(
    lumpsOf(c, { ...asBuilt(c), prop: c.pools.map(() => 0) }),
  ).m;
  let belly = 1;
  const air = (v: number, lean: number, h: number) => {
    const rho = density(TELLUS, h);
    const sound = soundSpeed(TELLUS, h);
    const mach = v / sound;
    const [cs, sn] = [Math.cos(lean), Math.sin(lean)];
    const vb = [0, v * cs, v * sn * belly] as [number, number, number];
    const { F } = airLoads(
      vb,
      [0, 0, 0],
      facts.full,
      rho,
      mach,
      c.side[0],
      1,
      fins,
      () => true,
    );
    const held = dragOf(TELLUS, h, v, c.area[0] * c.cd[0], c.wave[0], {
      rho,
      sound,
    });
    return {
      lift: -(F[2] * cs - F[1] * sn * belly) * belly,
      drag: held * v * cs - (F[1] * vb[1] + F[2] * vb[2]) / v,
    };
  };
  if (air(100, 4 * DEG, 0).lift < 0) belly = -1;
  const push = (e: CEngine, v: number, h: number) => {
    const rho = density(TELLUS, h);
    if (!e.air)
      return engineMdot(e) * ispIn(e, atmospheres(TELLUS, h, rho)) * G0;
    const mach = v / soundSpeed(TELLUS, h);
    const has = e.air.oxygen ? burnsLike(TELLUS, rho) : rho;
    const share = airShare(e.air, mach, has / HOME_AIR);
    const need = (e.air.flow ?? 0) * share;
    const got = intake < Infinity ? intakeAir(intake, has, v, mach) : Infinity;
    return e.thrustVac * share * (need > 0 ? Math.min(1, got / need) : 1);
  };
  const full = dry + c.pools.reduce((a, p) => a + p.cap, 0);
  return { c, facts, dry, full, air, push };
}
export { FIELD, ROTATE };
/**
 * Which planes take off with a step of flaps (`flapsUp`, stock.ts): those whose run it makes shorter by at least this share, tanks full or
 * hold full, and those the long runway has no margin for without it (FIELD). The rest go with them in, as light planes do in earnest
 * where there is runway to spare: the drag costs climb. In too where the tail strikes the ground with the step, or it doesn't get off.
 */
export const WORTH = 0.25;
/** How far a run kept with a ship (`runs`, stock.ts) may be off from the one measured, as a share of that. */
export const STALE = 0.03;
/** m over the runway, and m/s down, that a landing is begun at (`stops`): each touches down at 1 to 3 m/s. Begun elsewhere from 2 to 3 m and 0 to 1 m/s the runs are within 6% of these, but from 2 m the Albatross with its hold full can burst a tyre. */
const OVER = 3;
const SINK = 1;
/** m/s: the cards' figures are round ones, to the nearest of these. */
const ROUND = 5;
/** Its tanks a tenth full, as it starts (tanks full, hold empty), and with its hold full too. */
type Load = "tanks low" | "as it starts" | "hold full";
export interface LiftRow {
  name: string;
  load: Load;
  /** m/s: the slowest it leaves the ground at and goes on climbing (Infinity: it never does), and m from standstill to there. */
  least: number;
  run: number;
  /** m/s kept with the ship to lift the nose at (`lifts`, stock.ts), beside the load that is for: a lone figure is for whichever needs the most. */
  lifts?: number;
  /** m/s its card has the nose lifted at with that load. */
  pull: number;
  /** m from standstill to wheels off with the nose lifted at that, the runway its card says that takes (beside the load that takes the most), and what there is of it ahead of where it starts. */
  takes: number;
  cardRun?: number;
  runway: number;
  /** m kept with the ship for that run (stock.ts), beside the load it is for (NaN: none is). */
  kept?: number;
}
/**
 * A real flight (sim/flight.ts) down the long runway at full throttle, the nose pulled up from `pull` m/s on. null: it doesn't leave the ground,
 * comes back down, breaks something or no longer climbs a while later.
 */
function takesOff(c: Compiled, load: Load, pull: number) {
  const f = new Flight(c);
  f.reset("pad", 0, undefined, undefined, load === "tanks low" ? 0.1 : 1);
  if (load === "hold full")
    f.stores = { ...f.stores, material: f.pumps.bins().material };
  const fly = (pitch: number) =>
    f.setInput({ ...f.pilot, pitch, throttle: 1, sas: "stability" });
  fly(0);
  f.fireStage();
  const dt = 1 / 60;
  let [x, pulled] = [0, false];
  let off: { v: number; x: number; t: number; tail: boolean } | null = null;
  let tail = false; // its hull slid along the ground
  while (f.t < 90) {
    const v = len(f.airflow.overAir());
    pulled ||= v >= pull;
    if (pulled) {
      // On its wheels as high as plane mode goes (planeMode.ts), then lower, to gather speed.
      const nose = Math.asin(dot(f.nose, norm(f.r)));
      const to = (off ? 0.6 : 0.85) * f.stallAt;
      fly(Math.max(-1, Math.min(1, 6 * (nose - to))));
    }
    f.tick(dt);
    x += v * dt;
    tail ||= !!f.contact.scrapes;
    if (f.mode === "destroyed" || f.lost.size || f.broken.size) return null;
    if (f.contact.touching) {
      if (off) return null;
    } else if (pulled) {
      off ??= { v, x, t: f.t, tail };
      if (f.t > off.t + 15)
        return dot(f.airflow.overAir(), norm(f.r)) > 0.5 ? off : null;
    }
  }
  return null;
}
/** Over the start of the runway with its engine off, as fast as the game has it come in with what is aboard. slow: the slowest it flies. */
function comesIn(c: Compiled, load: Load) {
  const f = new Flight(c);
  const fill = load === "tanks low" ? 0.1 : 1;
  f.reset("pad", 0, undefined, undefined, fill);
  const { r, body } = f;
  const up = norm(r);
  const ahead = norm(sub(f.nose, scale(up, dot(f.nose, up))));
  if (load === "hold full")
    f.stores = { ...f.stores, material: f.pumps.bins().material };
  f.airflow.setFlaps(0);
  const slow = f.slowestNow();
  const at = approachSpeed(slow);
  const way = add(scale(ahead, at), scale(up, -SINK));
  const v = add(surfaceVelocity(body, r), way);
  const over = add(r, scale(up, OVER));
  const { stores } = f;
  f.reset(
    { body: body.id, r: over, v, flies: true },
    0,
    undefined,
    undefined,
    fill,
  );
  f.stores = stores;
  return { f, slow, at };
}
/**
 * The last of a real landing: begun low over the start of the runway as fast as the game has it come in with what is aboard (approachSpeed:
 * 1.3 times its slowest), the engine off and in plane mode, which settles it onto its wheels; the brakes on from the first touch. m from
 * there to a standstill (Infinity: something broke, or it never stops), and m/s: the slowest it flies, what it came in and touched down at, and down. The way down to there isn't flown.
 * flaps: degrees they are out by; in again from the first touch, as a pilot does it: out, they carry half its weight and the brakes grip less.
 */
function stops(as: Compiled, load: Load, flaps: number = FLAP_STEPS[2]) {
  const c = flaps ? withFlaps(as, flaps) : as;
  const { f, slow, at } = comesIn(c, load);
  const dt = 1 / 60;
  let [run, touch, sink, falls] = [0, 0, 0, 0];
  while (f.t < 180) {
    f.setInput({ ...f.pilot, throttle: 0, sas: "plane", brake: !!touch });
    f.tick(dt);
    if (f.mode === "destroyed" || f.lost.size || f.broken.size) break;
    if (f.wheels.driving.flat.size) break;
    const v = len(f.airflow.overAir());
    if (f.contact.touching && !touch) {
      [touch, sink] = [v, falls];
      for (const i of flapsOf(c)) f.modules.moduleAct(i, "flap", "out", false);
    }
    falls = -dot(f.airflow.overAir(), norm(f.r));
    if (touch) run += v * dt;
    if (touch && v < 0.3) return { slow, at, touch, sink, run };
  }
  return { slow, at, touch, sink, run: Infinity };
}
export interface FlapRow {
  name: string;
  load: Load;
  /** Flaps in, and all the way out. */
  halts: [ReturnType<typeof stops>, ReturnType<typeof stops>];
  /** What putting them out does in level flight in plane mode, at half as fast again as its slowest and its throttle left alone: 5 s later, degrees its nose is higher and m it is; and the most g on the way. */
  nose: number;
  higher: number;
  most: number;
}
function flapRow(name: string, c: Compiled, load: Load): FlapRow {
  const halts: FlapRow["halts"] = [stops(c, load, 0), stops(c, load)];
  const f = new Flight(c);
  const fill = load === "tanks low" ? 0.1 : 1;
  const at = 1.5 * halts[0].slow;
  f.reset("pad", 0, undefined, undefined, fill);
  const { r, body } = f;
  const up = norm(r);
  const ahead = norm(sub(f.nose, scale(up, dot(f.nose, up))));
  const v = add(surfaceVelocity(body, r), scale(ahead, at));
  const over = add(r, scale(up, 400));
  f.reset(
    { body: body.id, r: over, v, flies: true },
    0,
    undefined,
    undefined,
    fill,
  );
  if (load === "hold full")
    f.stores = { ...f.stores, material: f.pumps.bins().material };
  f.fireStage();
  const dt = 1 / 60;
  let throttle = 0.4;
  const fly = (s: number, each: () => void) => {
    for (let t = 0; t < s; t += dt) {
      each();
      f.setInput({ ...f.pilot, throttle, sas: "plane" });
      f.tick(dt);
    }
  };
  let held = throttle;
  fly(90, () => {
    const short = 1 - len(f.airflow.overAir()) / at;
    held = Math.max(0, Math.min(1, held + 0.3 * short * dt));
    throttle = Math.max(0, Math.min(1, held + 4 * short));
  });
  throttle = held;
  const nose = () => Math.asin(dot(f.nose, norm(f.r))) / DEG;
  const was = [nose(), f.altitude];
  let most = 0;
  for (const i of flapsOf(c)) {
    f.modules.moduleAct(i, "flap", "angle", true, FLAP_STEPS[2]);
    f.modules.moduleAct(i, "flap", "out", true);
  }
  fly(5, () => (most = Math.max(most, -f.airflow.airF[2] / f.weight)));
  return {
    name,
    load,
    halts,
    nose: nose() - was[0],
    higher: f.altitude - was[1],
    most,
  };
}
/** The slowest it leaves the ground at, tried by pulling the nose up sooner and later: m/s, and m from standstill to there (Infinity: it never does). */
function leaves(c: Compiled, load: Load) {
  const { stall } = planeFacts(c)!;
  let best = { v: Infinity, x: Infinity };
  let at = stall;
  const tries = (pull: number) => {
    const off = takesOff(c, load, pull);
    if (off && off.v < best.v) [best, at] = [off, pull];
  };
  for (let k = 0.6; k < 1.65; k += 0.15) tries(k * stall);
  for (let by = 0.075 * stall; by > 0.5; by /= 2) {
    const mid = at;
    tries(mid - by);
    tries(mid + by);
  }
  return best;
}
/** It with its flaps as it takes off (`flapsUp`, stock.ts). They stay out for the climb: what is measured ends as the wheels leave the ground. */
const readyToGo = ({ craft, flapsUp = 0 }: StockShip) =>
  withFlaps(compile(craft), FLAP_STEPS[flapsUp]);
export interface StepRow {
  name: string;
  load: Load;
  /** Flaps in, and a step out: m/s it leaves the ground at, the nose lifted at ROTATE times the slowest it can, m from standstill to there, and whether its tail struck. */
  goes: { v: number; x: number; tail: boolean }[];
  /** The share of its run that the step saves. */
  saves: number;
  /** Steps it takes off with (stock.ts), and what WORTH picks for it. */
  set: number;
  picks: number;
}
/** What a step of flaps does for its takeoff. */
function stepRows({ craft, flapsUp = 0 }: StockShip, loads: Load[]): StepRow[] {
  setSites(newWorld("").sites);
  const c = compile(craft);
  const rows = loads.map((load) => {
    const goes = [c, withFlaps(c, FLAP_STEPS[1])].map((as) => {
      const off = takesOff(as, load, ROTATE * leaves(as, load).v);
      return off ?? { v: Infinity, x: Infinity, tail: false };
    });
    return { load, goes, saves: 1 - goes[1].x / goes[0].x };
  });
  const room = roomOn(RUNWAYS.runway);
  const can = rows.every(
    ({ goes: [, step] }) => step.x < Infinity && !step.tail,
  );
  const helps = rows.some(
    ({ goes: [clean], saves }) => saves >= WORTH || FIELD * clean.x > room,
  );
  const picks = flapsOf(c).length && can && helps ? 1 : 0;
  return rows.map((row) => ({ name: craft.name, ...row, set: flapsUp, picks }));
}
/** The slowest it leaves the ground at with each load, its flaps as it takes off, beside what its card says. */
function liftRows(ship: StockShip): LiftRow[] {
  const { craft, about, runs, lifts } = ship;
  setSites(newWorld("").sites); // (with the long runway)
  const c = readyToGo(ship);
  const holds = c.parts.some((p) => partDef(p.def).holds?.material);
  const loads: Load[] = ["tanks low", "as it starts"];
  if (holds) loads.push("hold full");
  const runway = roomOn(RUNWAYS.runway);
  const rows = loads.map((load): LiftRow => {
    const best = leaves(c, load);
    return {
      name: craft.name,
      load,
      least: best.v,
      run: best.x,
      pull: NaN,
      takes: Infinity,
      runway,
    };
  });
  const says = /the nose at about (\d+) m\/s(?: empty, (\d+) full)?/.exec(
    about,
  );
  if (lifts?.[1]) {
    rows[1].lifts = lifts[0];
    rows[2].lifts = lifts[1];
  } else if (lifts)
    rows.reduce((a, b) => (b.least > a.least ? b : a)).lifts = lifts[0];
  if (says)
    for (const row of rows) {
      row.pull = +(row.load === "hold full" ? (says[2] ?? says[1]) : says[1]);
      row.takes = takesOff(c, row.load, row.pull)?.x ?? Infinity;
    }
  rows[1].kept = runs?.tarmac[0] ?? NaN;
  const wants = /([\d.]+) (m|km|kilometres) of (?:runway|it)\b/.exec(about);
  if (wants)
    rows.reduce((a, b) => (b.takes > a.takes ? b : a)).cardRun =
      +wants[1] * (wants[2] === "m" ? 1 : 1000);
  return rows;
}
/** What should be kept, m/s: the round figure nearest to that, but none at which it can't fly yet. */
export const cardFor = (least: number) => {
  const near = Math.round((ROTATE * least) / ROUND) * ROUND;
  return near < least ? near + ROUND : near;
};
export interface PlaneRow {
  name: string;
  mode: string;
  is: Partial<Record<keyof typeof PLANE_MARKS, number>>;
  notes: string[];
}
/** lifts: m/s at which its nose is lifted, its tanks full. */
function planeRows(craft: Craft, lifts: number): PlaneRow[] {
  const p = planeOf(craft);
  const g = pullOf(TELLUS);
  const [engine] = p.c.engines;
  if (!engine) return [];
  const modes = engine.modes?.map((_, i) => inMode(engine, i)) ?? [engine];
  return modes
    .filter((e) => e.air)
    .map((e): PlaneRow => {
      let [roof, fast, fastAt] = [0, 0, 0];
      for (let h = 0; h <= 45_000; h += 500) {
        let any = false;
        const W = (p.full * TELLUS.mu) / (TELLUS.radius + h) ** 2;
        for (let v = 15; v < 1_900; v += v < 150 ? 2 : 10) {
          let [lo, hi] = [-2 * DEG, 13 * DEG];
          if (p.air(v, hi, h).lift < W) continue;
          for (let j = 0; j < 14; j++) {
            const mid = (lo + hi) / 2;
            if (p.air(v, mid, h).lift < W) lo = mid;
            else hi = mid;
          }
          if (p.push(e, v, h) < p.air(v, hi, h).drag) continue;
          any = true;
          if (v > fast) [fast, fastAt] = [v, h];
        }
        if (any) roof = h;
        else if (h > roof + 3_000) break;
      }
      let [v, x] = [0, 0];
      while (v < lifts && x < 9_000) {
        const a = p.air(Math.max(v, 1), 0, 0);
        const does =
          (p.push(e, v, 0) - a.drag - 0.02 * Math.max(0, p.full * g - a.lift)) /
          p.full;
        if (does <= 0) x = Infinity;
        v += does * 0.05;
        x += v * 0.05;
      }
      const row: PlaneRow = {
        name: craft.name,
        mode: engine.modes ? e.modes![e.mode!].name : "",
        is: { run: x / RUNS[craft.name], roof: roof / 1000, fast },
        notes: [
          `${Math.round(x)} m to ${Math.round(lifts)} m/s; fastest at ${Math.round(fastAt / 1000)} km`,
        ],
      };
      const rocket = modes.find((o) => !o.air);
      if (rocket) {
        const ways: [number, number][] = [];
        for (let nose = 3; nose <= 14; nose += 0.5) {
          const left = toOrbitBy(p, e, rocket, nose);
          if (left !== null && left - DOWN >= 100)
            ways.push([nose, left - DOWN]);
        }
        row.is.window = ways.length ? ways.at(-1)![0] - ways[0][0] : 0;
        row.is.spare = Math.max(-1, ...ways.map((w) => w[1]));
        row.notes.push(
          ways.length
            ? `to orbit with the nose ${ways.map(([n, l]) => `${n}°: ${Math.round(l)}`).join(", ")} m/s left`
            : "never gets to orbit",
        );
      }
      return row;
    });
}
/** A plane that turns rocket, its nose held so many degrees up until the jet can do no more, then 30 and level toward the top. m/s it has left round there; null: it doesn't get there. */
function toOrbitBy(
  p: ReturnType<typeof planeOf>,
  jet: CEngine,
  rocket: CEngine,
  nose: number,
): number | null {
  const b = TELLUS;
  const kg = (fuel: string) =>
    p.c.pools.filter((x) => x.fuel === fuel).reduce((a, x) => a + x.cap, 0);
  let [own, other] = [0.985 * kg("kerosene"), kg("kerolox")];
  const spin = (2 * Math.PI) / b.rotationPeriod;
  let r = b.radius + 5;
  let rise = 0;
  let side = 1.2 * p.facts.stall + spin * r;
  let [lit, cut] = [false, false];
  const dt = 0.1;
  for (let t = 0; t < 4_000; t += dt) {
    const h = r - b.radius;
    const past = side - spin * r;
    const v = Math.hypot(rise, past);
    const way = Math.atan2(rise, past);
    const m = p.dry + own + other;
    const pushes = p.push(jet, v, h);
    lit ||= t > 30 && (own <= 0 || pushes < AIR_OUT * jet.thrustVac);
    const want = !lit
      ? nose
      : 30 * Math.min(1, Math.max(0, 2 * (1 - h / (0.85 * TOP))));
    const lean = Math.max(-3, Math.min(12, want - way / DEG)) * DEG;
    const a = p.air(v, lean, h);
    let F = 0;
    if (!cut && !lit) {
      F = pushes;
      own = Math.max(0, own - (F / (jet.ispVac * G0)) * dt);
    } else if (!cut) {
      if (other <= 0) return null;
      F = p.push(rocket, v, h);
      other = Math.max(0, other - engineMdot(rocket) * dt);
    }
    const at = way + lean;
    const was = side;
    const [c, s] = [Math.cos(way), Math.sin(way)];
    side +=
      ((F * Math.cos(at) - a.lift * s - a.drag * c) / m - (rise * side) / r) *
      dt;
    r += rise * dt;
    rise +=
      ((F * Math.sin(at) + a.lift * c - a.drag * s) / m -
        b.mu / (r * r) +
        (was * was) / r) *
      dt;
    if (r < b.radius) [r, rise] = [b.radius, Math.max(0, rise)];
    // (by the height its card says: what air is left takes some of it again)
    if (lit && !cut) cut = topOf(b, r, rise, side) >= LOW + 10_000;
    if (cut && rise <= 0) {
      if (h < TOP) return null;
      const need = Math.sqrt(b.mu / r) - side;
      return rocket.ispVac * G0 * Math.log(m / (m - other)) - need;
    }
  }
  return null;
}

// ---- The report ---------------------------------------------------------------------------------------------------

export interface FleetRow {
  name: string;
  job: string;
  is: Partial<Record<keyof typeof MARKS, number>>;
  notes: string[];
}
const TOLD = (): Told => ({ half: steepTo(TELLUS), level: levelBy(TELLUS) });
/** That many flights of each kind. */
const HANDS = 60;
const nth = (list: number[], share: number) => {
  const l = [...list].sort((a, b) => a - b);
  return l[Math.min(l.length - 1, Math.floor(share * l.length))] ?? NaN;
};
function rocketRow(craft: Craft, hands = HANDS): FleetRow {
  const s = shipOf(craft);
  const job = JOBS[craft.name];
  const most = s.list.length - (job?.lands?.by ?? 0);
  const fly = (words: Told | null) =>
    Array.from({ length: hands }, (_, i) => flown(s, i, words, most));
  const [mark, words] = [fly(null), fly(TOLD())];
  const both = [...mark, ...words];
  const ok = (l: Flown[]) => l.filter((x) => !x.why);
  const there = (l: Flown[]) => (100 * ok(l).length) / hands;
  const lasts = (l: Flown[], share: number) =>
    nth(
      ok(l).map((x) => x.last),
      share,
    );
  const left = ok(mark).map((x) => afterJob(s, job, x.at!));
  const is: FleetRow["is"] = {
    mark: there(mark),
    words: there(words),
    last: Math.max(...[mark, words].map((l) => lasts(l, 0.5))),
    last9: Math.max(...[mark, words].map((l) => lasts(l, 0.9))),
    minutes: nth(
      ok(mark).map((x) => x.minutes),
      0.5,
    ),
    spare: nth(left, 0.5),
    spare9: nth(left, 0.1),
    pad: s.list[0].thrust(atmospheres(TELLUS, 0)) / s.list[0].m0 / G0,
    next: Math.min(
      ...s.list
        .slice(1, Math.max(2, Math.max(0, ...ok(mark).map((x) => x.at!.i)) + 1))
        .map((p) => p.stage.F / p.m0 / G0),
    ),
    g: Math.max(...both.map((x) => x.g)),
    turns:
      (100 * both.filter((x) => x.why === "turns over").length) / both.length,
    hot: nth(
      mark.map((x) => x.hot),
      0.9,
    ),
    chute: landsAt(s.c),
  };
  if (!isFinite(is.next!)) delete is.next;
  const notes: string[] = [];
  const x = climbOf(
    TELLUS,
    s.list.slice(0, most).map((p) => p.stage),
  );
  notes.push(
    `${(s.list[0].m0 / 1000).toFixed(1)} t; stages ${s.list.map((p) => `${Math.round(p.isp * G0 * Math.log(p.m0 / (p.m0 - p.prop)))} m/s at ${(p.stage.F / p.m0 / G0).toFixed(2)}`).join(", ")}`,
    x.why
      ? `exactly on the mark: ${x.why}`
      : `exactly on the mark: ${Math.round(x.cost)} m/s, last burn ${Math.round(x.burn)} s; by hand ${Math.round(
          nth(
            ok(mark).map((f) => f.last),
            0.5,
          ),
        )} (${Math.round(
          nth(
            ok(mark).map((f) => f.last),
            0.9,
          ),
        )}) s; ${Math.round(
          nth(
            both.map((f) => f.q),
            0.5,
          ) / 1000,
        )} kPa`,
  );
  if (job.lands && !job.lands.first) {
    const each = job.lands.on.map((n) => [n, onGround(s, job, n)] as const);
    is.ground = Math.min(...each.map((e) => e[1]));
    notes.push(each.map(([n, l]) => `${n}: ${Math.round(l)} left`).join(", "));
  }
  const why = new Map<string, number>();
  for (const f of both) if (f.why) why.set(f.why, (why.get(f.why) ?? 0) + 1);
  if (why.size) notes.push([...why].map(([w, n]) => `${n} × ${w}`).join(", "));
  return { name: craft.name, job: job.is, is, notes };
}
/** Straight up or leaning a little, without an orbit in it. */
export interface HopRow {
  name: string;
  /** km it gets to at each lean, degrees; ten seconds late with every stage for the last. */
  tops: [string, number][];
  chute?: number;
  pad: number;
}
function hopRow(craft: Craft): HopRow {
  const s = shipOf(craft);
  const b = TELLUS;
  const spin = (2 * Math.PI) / b.rotationPeriod;
  const go = (lean: number, gap: number) => {
    let [i, part, wait, top] = [0, s.list[0], 0, 0];
    let { m0: m, prop } = part;
    let r = b.radius + 5;
    let rise = 0;
    let side = spin * r;
    const dt = 0.05;
    for (let t = 0; t < 3_000; t += dt) {
      const h = r - b.radius;
      if (rise < 0 && h < top - 500) break;
      top = Math.max(top, h);
      const past = side - spin * r;
      const v = Math.hypot(rise, past);
      const rho = density(b, h);
      const { k } = part;
      const cdA = s.c.area[k] * s.c.cd[k];
      const held = dragOf(b, h, v, cdA, s.c.wave[k], { rho }) / m;
      let F = 0;
      if (wait > 0) wait -= dt;
      else if (prop > 0) {
        F = part.thrust(atmospheres(b, h, rho));
        const kg = Math.min(prop, part.mdot * dt);
        prop -= kg;
        m -= kg;
        if (prop <= 1e-9 && s.list[i + 1]) {
          part = s.list[++i];
          ({ m0: m, prop } = part);
          wait = 0.3 + gap;
        }
      }
      const at = h > 150 ? lean * DEG : 0;
      const was = side;
      side += ((F * Math.sin(at)) / m - held * past - (rise * side) / r) * dt;
      r += rise * dt;
      rise +=
        ((F * Math.cos(at)) / m -
          held * rise -
          b.mu / (r * r) +
          (was * was) / r) *
        dt;
      if (r < b.radius + 5) [r, rise] = [b.radius + 5, Math.max(0, rise)];
    }
    return top / 1000;
  };
  return {
    name: craft.name,
    tops: [
      ["straight", go(0, 0)],
      ["10°", go(10, 0)],
      ["20°", go(20, 0)],
      ...(s.list.length > 1
        ? ([["10° and slow to stage", go(10, 10)]] as [string, number][])
        : []),
    ],
    chute: landsAt(s.c),
    pad: s.list[0].thrust(atmospheres(b, 0)) / s.list[0].m0 / G0,
  };
}
// ---- Against the sim ----------------------------------------------------------------------------------------------

/** The allowed error: how far what is worked out ahead may be off from the same thing flown by the sim: `share` of it, or `least` if that is more. */
const ALLOWED = {
  /** m/s to orbit, by the mark (`climbing`). Mostly within 0.6%; Sparrow is 3% off: burnt down, the sim counts it as winged (`winged` in sim/flight.ts: under 1,000 kg for each m² of its fins), and the mark is gone. */
  orbit: { share: 0.02 },
  /** s a burn takes (`burnTimes`): an engine is a quarter of a second in coming up, which is much of a short burn. */
  burn: { share: 0.02, least: 0.3 },
  /** Most g on the way down (`judgeLanding`). */
  g: { share: 0.05 },
} satisfies Record<string, { share: number; least?: number }>;
/** The most a row may be off, in what it is told in. */
export const allowed = ({ what, sim }: SimRow) => {
  const { share, least = 0 }: { share: number; least?: number } = ALLOWED[what];
  return Math.max(share * Math.abs(sim), least);
};
/** Flown there: from 14 t to 564 t, with two to four stages, Petrel's third with a nuclear engine. */
const FLOWN = [
  "Pathfinder II",
  "Pathfinder H",
  "Mule",
  "Wren",
  "Petrel",
  "Osprey",
];
export interface SimRow {
  name: string;
  what: keyof typeof ALLOWED;
  forecast: number;
  sim: number;
}
/** A real flight (sim/flight.ts) from the pad to orbit on the hold for the climb, a long burn there, and down again; what was forecast of each beside it. */
function simRows(craft: Craft): SimRow[] {
  const c = compile(craft);
  const f = new Flight(c);
  const b = TELLUS;
  const row = (what: SimRow["what"], forecast: number, sim: number) => ({
    name: craft.name,
    what,
    forecast,
    sim,
  });
  const set = (throttle: number, sas: SasMode) => {
    f.warp = 1;
    f.setInput({ ...f.pilot, throttle, sas });
  };
  const full = built(c);
  const has = () => able(c, savedAs(c, f.save()));
  const sum = (l: Phase[]) => l.reduce((a, p) => a + p.dv, 0);
  /** The next stage, once this one has burnt all that it should (an engine further up may burn on). */
  const stages = () => {
    const l = has();
    const is = full.find((p) => p.k === f.stageIdx);
    const dry = l[0].dv < 1 || (is && f.mass < is.m0 - is.burnt + 1);
    if (dry && sum(l) > 1) f.fireStage();
  };
  const dt = 1 / 60;
  f.reset("pad", 0);
  set(1, "climb");
  f.fireStage();
  const lost = [row("orbit", NaN, NaN)];
  // Up, until the engine has done enough.
  for (let i = 1, on = true; on; i++) {
    f.tick(dt);
    if (f.mode === "destroyed" || f.t > 3_000) return lost;
    if (i % 6 || f.grounded) continue;
    stages();
    const { side } = riseOf(b, f.r, f.v);
    on = !climbDone(b, f.climb.told().coasts ?? 0, side);
  }
  // To the top, and round it there.
  for (let need = Infinity, on = false; ;) {
    set(+on, "prograde");
    if (!on) f.warp = 4;
    f.tick(dt);
    const el = elements(f.r, f.v, b.mu);
    if (f.mode === "destroyed" || f.t > 9_000) return lost;
    if (f.altitude < TOP && f.climb.told().coasts! < TOP) return lost;
    const was = need;
    need =
      Math.sqrt(b.mu / el.apoapsis) -
      Math.sqrt(b.mu * (2 / el.apoapsis - 1 / el.a));
    if (on && (need < 1 || need > was)) break;
    if (on && !f.thrusting) stages();
    on ||=
      f.altitude > TOP &&
      toTop(b, riseOf(b, f.r, f.v)) <= burnTimes(has(), [need / 2])[0];
  }
  set(0, "prograde");
  f.tick(dt);
  const out = [
    row(
      "orbit",
      climbing(b, climbStages(c, full)).cost,
      sum(full) - sum(has()),
    ),
  ];
  const there = f.save();
  // A burn of nine parts in ten of what is left, through its stages.
  const dv = 0.9 * sum(has());
  const [takes] = burnTimes(has(), [dv]);
  const from = f.t;
  set(1, "prograde");
  for (let i = 1, done = 0; done < dv && f.t < from + 2 * takes + 60; i++) {
    const was = f.thrustDv;
    f.tick(dt);
    done += len(sub(f.thrustDv, was));
    if (!(i % 6)) stages();
  }
  out.push(row("burn", takes, f.t - from));
  // Down, what its parachutes are on alone, shield first; without them, or they would be the most.
  const opens = Math.min(...c.chutes.map((x) => x.stage));
  if (!isFinite(opens)) return out;
  f.restore(there, "");
  for (let i = 0; i < 600 && f.stageIdx < opens; i++) {
    f.fireStage();
    f.tick(dt); // (a hot staging takes its time)
  }
  const v = scale(f.v, 1 - DOWN / len(f.v));
  f.restore({ ...f.save(), v, mode: "flight" }, "");
  const lander = landerOf(c, { ...f.snapshot() }, new Set())!;
  const bare = { ...lander.stages[0], chutes: [] };
  const path = { body: b.id, r0: f.r, v0: f.v, t0: f.t, t1: f.t + DAY };
  const says = judgeLanding({ ...lander, stages: [bare] }, path, f.t);
  set(0, "retrograde");
  let g = 0;
  while (f.altitude > 12_000 && f.mode !== "destroyed" && f.t < path.t0 + DAY) {
    const { r, v: was, t } = f;
    f.warp = 4;
    f.tick(dt);
    if (f.chutes.chuteArea()) return out; // (one that opens by itself, before the most of it)
    const falls = scale(r, -b.mu / len(r) ** 3);
    if (f.t > t)
      g = Math.max(
        g,
        len(sub(scale(sub(f.v, was), 1 / (f.t - t)), falls)) / G0,
      );
  }
  out.push(row("g", says?.margins.load.g ?? NaN, g));
  return out;
}
/** The forecasts held against the sim, for a few ships or those named. */
export function against(only = FLOWN) {
  useLevel("hard");
  return STOCK.filter(
    ({ craft: { name } }) => JOBS[name] && only.includes(name),
  ).flatMap(({ craft }) => simRows(craft));
}
/** Runways, the shortest first. */
const EVERY = Object.entries(RUNWAYS)
  .map(([kind, r]) => ({ kind, room: roomOn(r), of: surfaceOf(r) }))
  .sort((a, b) => a.room - b.room);
const WAYS = EVERY.filter((w) => w.of === "tarmac");
/** So many runways of a kind at home, each on from the end of the one before, to see how much one needs that runs past the first. */
function laid(kind: RunwayKind, many: number) {
  const [home] = newWorld("").sites;
  const [strip] = home.built!;
  const on = 2 * RUNWAYS[kind].half;
  setSites([
    {
      ...home,
      built: Array.from({ length: many }, (_, i) => ({
        ...strip,
        kind,
        id: `${i}`,
        n: strip.n + i * on,
      })),
    },
  ]);
}
export interface StopRow {
  name: string;
  load: Load;
  /** m/s it comes in and touches down at, and down, and m from there to a standstill. */
  at: number;
  touch: number;
  sink: number;
  run: number;
  /** m its card says it needs to stop. */
  card?: number;
  /** m kept with the ship for that run (stock.ts), beside the longer of light and as it starts (NaN: none is). */
  kept?: number;
  /** The shortest paved runway that takes its takeoff with that load, else the longest, and how much of it there is. */
  kind: string;
  room: number;
}
/** What each takes to stop with each load; lifts: how it takes off with them. */
function stopRows(
  { craft, about, runs }: StockShip,
  lifts: LiftRow[],
): StopRow[] {
  laid("runway", 2);
  const c = compile(craft);
  const rows = lifts.map(({ name, load, takes }): StopRow => {
    const way = WAYS.find((w) => FIELD * takes <= w.room) ?? WAYS.at(-1)!;
    const { kind, room } = way;
    return { name, load, ...stops(c, load), kind, room };
  });
  const [light, starts] = rows;
  (light.run > starts.run ? light : starts).kept = runs?.tarmac[1] ?? NaN;
  const wants = /([\d.]+) (m|km|kilometres) (?:of runway )?to stop\b/.exec(
    about,
  );
  if (wants)
    rows.reduce((a, b) => (b.run > a.run ? b : a)).card =
      +wants[1] * (wants[2] === "m" ? 1 : 1000);
  return rows;
}
const LEVELS = ["easy", "standard", "hard"] as const;
export interface GearRow {
  name: string;
  load: string;
  /** m/s it is let down at; null: as it lands by itself. */
  sink: number | null;
  /** m/s that the ship's own figure says it takes, on each level. */
  says: number[];
  /** On each level: the most a wheel or leg bore, times what it takes, and what came of it. */
  got: { bore: number; fate: string }[];
}
/** What has become of its wheels and legs. */
const fateOf = (f: Flight) =>
  f.mode === "destroyed"
    ? "lost"
    : f.lost.size
      ? "off"
      : f.broken.size
        ? "folds"
        : f.wheels.driving.flat.size
          ? "bent"
          : "holds";
/** Down at `sink` m/s the moment before it touches; its speed along the ground is left as it is. */
function letDown(f: Flight, sink: number) {
  const up = norm(f.r);
  const ground = surfaceVelocity(f.body, f.r);
  const over = sub(f.v, ground);
  const along = sub(over, scale(up, dot(over, up)));
  f.v = add(ground, add(along, scale(up, -sink)));
}
/** On every level: what a landing does to it. go: it, flown until it is over; says: before that. */
const onEach = (go: () => { f: Flight; says: number }) => {
  const all = LEVELS.map((level) => {
    useLevel(level);
    const { f, says } = go();
    return { says, got: { bore: f.wear.bore, fate: fateOf(f) } };
  });
  useLevel("hard");
  return { says: all.map((x) => x.says), got: all.map((x) => x.got) };
};
/** A plane set down on the runway, by itself and harder. */
function planeGear(craft: Craft, loads: Load[]): GearRow[] {
  laid("runway", 2);
  const as = compile(craft);
  const c = withFlaps(as, FLAP_STEPS[2]);
  const land = (load: Load, sink: number | null) => () => {
    const { f } = comesIn(c, load);
    const says = f.snapshot().plane?.land?.sink ?? NaN;
    let touch = 0;
    let set = false;
    for (
      const dt = 1 / 60;
      f.t < (touch || 20) + 10 && f.mode !== "destroyed";
    ) {
      f.setInput({ ...f.pilot, throttle: 0, sas: "plane", brake: !!touch });
      if (sink && !set && f.contact.clear < 0.15 + sink / 60) {
        set = true;
        letDown(f, sink);
      }
      f.tick(dt);
      if (f.contact.touching) touch ||= f.t;
    }
    return { f, says };
  };
  return loads.flatMap((load) =>
    [null, 3, 5].map((sink) => ({
      name: craft.name,
      load,
      sink,
      ...onEach(land(load, sink)),
    })),
  );
}
const onLegs = (c: Compiled, k: number) =>
  c.parts.some((p) => partDef(p.def).kind === "leg" && attachedAt(c, p.seg, k));
/** What lands on legs, let down on them upright, as heavy as the stage they are on can be and nearly dry. */
function legGear(craft: Craft): GearRow[] {
  const c = compile(craft);
  let k = c.nStages;
  while (k >= 0 && !onLegs(c, k)) k--;
  if (k < 0) return [];
  // (over the runway, which is flat: under a launch pad there is a trench)
  setSites(newWorld("").sites);
  const plane = STOCK.find((s) => RUNS[s.craft.name])!;
  const drop = (fill: number, sink: number) => () => {
    const there = new Flight(compile(plane.craft)); // (a level has its own worlds)
    there.reset("pad", 0);
    const f = new Flight(c);
    f.reset("pad", 0, undefined, undefined, fill);
    const q = f.q;
    const over = add(there.r, scale(norm(there.r), 60));
    const v = surfaceVelocity(f.body, there.r); // (not at rest over the ground: it is turned by the way it goes)
    f.reset(
      { body: f.body.id, r: over, v, flies: true },
      0,
      undefined,
      undefined,
      fill,
    );
    f.stageIdx = k;
    f.wheels.setGear(true);
    f.setInput({ ...f.pilot, throttle: 0, sas: "stability" });
    const says =
      landerOf(c, { ...f.snapshot() }, new Set())?.stages[0].safe ?? NaN;
    let touch = 0;
    for (
      const dt = 1 / 60;
      f.t < (touch || 30) + 6 && f.mode !== "destroyed";
    ) {
      if (!touch) {
        f.q = q;
        f.w = [0, 0, 0];
        letDown(f, f.contact.clear < 1.2 ? sink - (9.81 * dt) / 2 : 8);
      }
      f.tick(dt);
      if (f.contact.touching) touch ||= f.t;
    }
    return { f, says };
  };
  return [0.1, 1].flatMap((fill) =>
    [2, 3, 4, 6].map((sink) => ({
      name: craft.name,
      load: fill < 1 ? "light" : "full",
      sink,
      ...onEach(drop(fill, sink)),
    })),
  );
}
export interface GroundRow {
  name: string;
  of: Surface;
  /** m to take off and to stop, as `runs` has them (stock.ts), measured and kept. */
  runs: [number, number];
  kept?: [number, number];
  /** Which runways of that surface have the room, by kind. */
  fits: Record<string, boolean>;
}
/** Its runs on each surface; lifts, halts: those on tarmac. */
function groundRows(
  ship: StockShip,
  lifts: LiftRow[],
  halts: StopRow[],
): GroundRow[] {
  const { craft, runs } = ship;
  const c = compile(craft);
  const says = lifts[1];
  const paved: [number, number] = [
    says.takes,
    Math.max(halts[0].run, halts[1].run),
  ];
  const on = (kind: "gravel" | "grass"): [number, number] => {
    laid(kind, 10);
    return [
      takesOff(readyToGo(ship), "as it starts", says.pull)?.x ?? Infinity,
      Math.max(stops(c, "tanks low").run, stops(c, "as it starts").run),
    ];
  };
  const all = { tarmac: paved, gravel: on("gravel"), grass: on("grass") };
  return Object.entries(all).map(([k, is]) => {
    const of = k as Surface;
    const fits = EVERY.filter((w) => w.of === of).map((w) => [
      w.kind,
      FIELD * Math.max(...is) <= w.room,
    ]);
    return {
      name: craft.name,
      of,
      runs: is,
      kept: runs?.[of],
      fits: Object.fromEntries(fits),
    };
  });
}
/** All of them, or those named; what neither flies nor drives itself to work is left out. */
export function fleet(only?: string[]) {
  useLevel("hard");
  const out = {
    rockets: [] as FleetRow[],
    hops: [] as HopRow[],
    planes: [] as PlaneRow[],
    steps: [] as StepRow[],
    lifts: [] as LiftRow[],
    stops: [] as StopRow[],
    flaps: [] as FlapRow[],
    grounds: [] as GroundRow[],
    gear: [] as GearRow[],
  };
  for (const ship of STOCK) {
    const { craft, group } = ship;
    if (only && !only.includes(craft.name)) continue;
    out.gear.push(...legGear(craft));
    if (JOBS[craft.name]) out.rockets.push(rocketRow(craft));
    else if (RUNS[craft.name]) {
      const lifts = liftRows(ship);
      out.lifts.push(...lifts);
      const heavy = lifts.map((l) => l.load).filter((l) => l !== "tanks low");
      out.steps.push(...stepRows(ship, heavy));
      const halts = stopRows(ship, lifts);
      out.stops.push(...halts);
      laid("runway", 2);
      const c = compile(craft);
      for (const { load } of lifts)
        out.flaps.push(flapRow(craft.name, c, load));
      out.grounds.push(...groundRows(ship, lifts, halts));
      const loads = lifts.map((l) => l.load);
      out.gear.push(...planeGear(craft, loads));
      const { least } = lifts.find((l) => l.load === "as it starts")!;
      out.planes.push(...planeRows(craft, ROTATE * least));
    } else if (planeFacts(compile(craft))?.wheels)
      out.gear.push(...planeGear(craft, ["as it starts"])); // (the glider)
    else if (group === "Orbit") out.hops.push(hopRow(craft));
  }
  return out;
}
/** Which marks a row misses. */
export const misses = (
  is: Record<string, number | undefined>,
  marks: Record<string, Mark>,
) =>
  Object.entries(marks)
    .filter(([m, { least, most }]) => {
      const x = is[m];
      return (
        x !== undefined &&
        ((least !== undefined && !(x >= least)) ||
          (most !== undefined && !(x <= most)))
      );
    })
    .map(([m]) => m);
