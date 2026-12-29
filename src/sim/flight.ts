import { Undercarriage } from "./undercarriage";
import { Command } from "./command";
import { Meeting } from "./meeting";
import { Airflow } from "./airflow";
import { Attitude } from "./attitude";
import { EngineHeat } from "./engineHeat";
import { LaunchPad } from "./launchPad";
import { Engines } from "./engines";
import { Chutes, TANGLED } from "./chutes";
import { Climb } from "./climb";
import { Wear } from "./wear";
import { Docked, GROUND_STEP } from "./docked";
import { Winch } from "./winch";
import { Standing } from "./standing";
import { Breathing } from "./breathing";
import { Rcs } from "./rcs";
import { ShipModules } from "./shipModules";
import { Pumps } from "./pumps";
import { Electric } from "./electric";
import { Alarms, type AlarmKind } from "./alarm";
import { Leaks } from "./leaks";
import { chuteNote } from "./padMistakes";
import { wentUp } from "./flung";
import { tick } from "./clock";
import { boilOff, shielded } from "./boiloff";
import { Haze } from "./haze";
import { SuitHeat } from "./suitHeat";
import { Unwell } from "./unwell";
import { jetsOf } from "./jets";
import { Bending } from "./bending";
import { ShipButtons } from "./buttonRuns";
import { ShipSwitches } from "./switches";
import { airLimit, lands, takes } from "./difficulty";
import { mend } from "./verlet";
import { orbiting } from "./orbiting";
import { burnAxes } from "./plan";
import { groundAt } from "./groundAt";
import {
  BURN_WARP_MAX,
  burnStep,
  burnWhy,
  fuelTime,
  burnRate,
  type BurnView,
} from "./burnWarp";
import { landingFigures, slowest, wingsOf } from "./planeMode";
import { covered, inAir } from "../vessel/plane";
import { feels } from "./gusts";
import { carryOn, mended, trackOf } from "./idle";
import { G0, PHYSICS_WARP_MAX, warpFor, WARP_LEVELS } from "../config";
import {
  Compiled,
  attachedAt,
  burns,
  carriedOf,
  engineMdot,
  isPerson,
  orient,
} from "../vessel/craft";
import { kgOfPerson } from "../vessel/kit";
import { airOn } from "./evaChute";
import { TankState } from "./tankState";
import { wontLight } from "../vessel/fuelCheck";
import { burnedOf, limitsOf } from "../vessel/feed";
import { rcsKinds, useStore } from "./shipStore";
import { drawn, restoredProp, savedKeys } from "../vessel/pools";
import { PartyCrew } from "./partyCrew";
import {
  BODIES,
  Body,
  SELENE,
  TELLUS,
  bodyPos,
  lowHeight,
  mayChangeSoi,
  nearestChild,
  nextSoi,
  reframe,
  soiGuard,
  surfaceVelocity,
  density,
} from "./bodies";
import { elements, propagate } from "./kepler";
import { MassProps, massProps, thrustLoads, type MassItem } from "./massprops";
import { MAX_HEIGHT, groundHeight, groundUnder } from "../terrain/height";
import { AtSea } from "./atSea";
import {
  siteById,
  siteOn,
  standAt,
  surfaceAt,
  toPad,
  type Spot,
} from "../terrain/sites";
import {
  Aimed,
  ControlInput,
  FlightMode,
  FlightSave,
  SimEvent,
  Snapshot,
  StartAt,
  Word,
  type InOrbit,
  type OnGround,
} from "./protocol";
import { fromOrbit, orbitPoint } from "../vessel/moor";
import { partDef } from "../vessel/catalog";
import { powerOf } from "../vessel/power";
import { crashOf, SAFE_SPEED, T_AMBIENT } from "./limits";
import { splashLimits, withPilot } from "./landingLimits";
import { carriers, dragOf, turned, type Brake, type Surface } from "./aero";
import {
  Contact,
  outline,
  type Met,
  type Rigid,
  levelLegs,
  LEVEL_FROM,
} from "./contact";
import { GetUp, type Faller } from "./getUp";
import { keep, kgNow, weigh, type Aboard, type Kept } from "./massItems";
import {
  launchAside,
  putAside,
  takeAside,
  type Aside,
} from "../vessel/standIn";
import { heldFrom, savedHeld } from "./lockers";
import { Crowd, radiusOf } from "./crowd";
import type { Hull } from "./hull";
import { stillOn } from "./knock";
import { letOut, showJets, valvesOpen } from "./valves";
import { LEAK_PUSH, charge, leakRate, pushes } from "./boom";
import { Driving } from "./driving";
import { HOLDS } from "./weather";
import { batteryLevel, beamed, shared } from "./power";
import {
  launchModules,
  moduleStates,
  hasWork,
  tickModules,
  watches,
} from "../modules";
import { jetShare, tiresOf } from "../modules/tuning";
import { scorch, stepNear } from "./nearHole";
import { Held, thinWarp, warpCap, type WarpCap, CHUTE_WARP } from "./warp";
import { eatParts, Gone } from "./soak";
import { wornKg } from "./skin";
import { Reentry } from "./reentry";
import { Env, ModuleStates } from "../modules/types";
import { canBreak, isGear } from "../vessel/breaking";
import {
  factor,
  lockedBy,
  numberOr,
  wantedControls,
  faulted,
  unmodded,
  warpMost,
} from "./values";
import { takeValues } from "./valueMsg";
import { leftAlone } from "./alone";
import { steer } from "./steering";
import {
  Quat,
  Vec3,
  add,
  cross,
  dot,
  len,
  norm,
  qFromBasis,
  qmul,
  qNorm,
  qRotate,
  scale,
  sub,
} from "./vec";
import { VERSION } from "../world/migrate";
import { atBody, atWorld, qAtBody, qAtWorld, spinVec, turnedFor } from "./axis";
const SUBSTEP = 0.02; // s, max integration step
const CARRY_STEP = 0.02; // and in one step no further than this part of the way to the nearest body round its own: none is stepped over
const CARRY_NEAR = 0.05; // 1/s: a warp field carries a ship no faster than this times its height over where orbits hold
const CHUTE_WARP_ABOVE = 300; // m over the ground
const CHUTE_WARP_BELOW = 40; // m/s: faster than this it isn't yet a quiet fall
const STEADY = 12; // 1/s: how hard SAS and the legs' dampers stop a ship from rocking, in the moment after a foot comes down
const STEADY_S = 1.5;
const CANOPY_FALLS = 3; // m/s: touching the ground and slower than this, an open canopy comes down
/** What can be broken: what breaks by itself, and by a blow an engine, a tank, a wheel or a leg too. */
const breaks = (id: string) => {
  const d = partDef(id);
  return canBreak(d) || isGear(d) || d.kind === "engine" || d.prop > 0;
};
const BOUNCES = 8;
const MOST_BOUNCE = 6; // m/s: a survival pod bounces off what it hits faster than this, and no faster than that

const SOI_CHUNK = 60; // s, rails step when an SOI change is possible
const FLOOR_CHUNK = 5; // s, rails step when the orbit dips below the rails floor

const NONE_HOLED: number[] = [];

/** What is done about a field in a save, a restore or a reset. own: in the method itself, once the others are there. none: nothing, and why stands beside it. with: along with that field. */
type How<F> = F | "own" | "none" | `with ${keyof FlightSave}`;
interface Field<T> {
  /** What is written. undefined: the save doesn't name it. */
  save: ((f: Flight) => T) | "none";
  /** Put back from a save, over a ship that has just been reset. */
  restore: How<(f: Flight, s: FlightSave) => void>;
  /** As a fresh ship has it. fill: how full its tanks are, 0 to 1. */
  reset: How<(f: Flight, fill: number) => void>;
}
type Plain = Pick<FlightSave, "rcsOn" | "tTop" | "tBot" | "strength">;
const put = <K extends keyof Plain>(on: Plain, k: K, x: Plain[K]) => {
  on[k] = x;
};
/** One the flight has as the save does, under the same name. */
const same = <K extends keyof Plain>(
  k: K,
  fresh: Plain[K],
): Field<Plain[K]> => ({
  save: (f: Plain) => f[k],
  restore: (f, s) => put(f, k, s[k]),
  reset: (f) => put(f, k, fresh),
});
const whole = <T extends object>(x: T) =>
  Object.keys(x).length ? { ...x } : undefined;
/** Those of parts the ship still has: a part file may have lost some since. */
const there = <T extends [number, ...unknown[]]>(
  f: Flight,
  x: T[] | undefined,
) => (x ?? []).filter(([i]) => i < f.def.parts.length);
const list = <T>(x: Iterable<T> & { size: number }) =>
  x.size ? [...x] : undefined;
/**
 * What a flight is made of: for each field of its save, how it is saved, put back and begun anew. save(), restore() and reset() go
 * through it from top to bottom, and a save is written in this order. A field without a line is a type error.
 */
const FIELDS = {
  // (lifted to this one by migrate.ts before it gets here)
  ver: { save: () => VERSION.flight, restore: "none", reset: "none" },
  t: { save: (f) => f.t, restore: "own", reset: "own" },
  body: {
    save: (f) => f.body.id,
    restore: (f, s) => {
      f.body = BODIES[s.body] ?? TELLUS;
    },
    reset: "own",
  },
  r: {
    save: (f) => [...f.r],
    restore: (f, s) => {
      f.r = [...s.r];
    },
    reset: "own",
  },
  v: {
    save: (f) => [...f.v],
    restore: (f, s) => {
      f.v = [...s.v];
    },
    reset: "own",
  },
  q: {
    save: (f) => [...f.q],
    restore: (f, s) => {
      f.q = [...s.q];
    },
    reset: "own",
  },
  // Saved by position in the craft. A part that has changed since then may have a tank or chute more or less: full, or packed.
  stageIdx: {
    save: (f) => f.stageIdx,
    restore: (f, s) => {
      f.stageIdx = Math.min(s.stageIdx, f.def.nStages);
    },
    reset: (f) => {
      f.stageIdx = 0;
    },
  },
  prop: {
    save: (f) => [...f.prop],
    restore: (f, s) => {
      f.prop = restoredProp(f.def.pools, s);
    },
    // (a solid motor is cast full)
    reset: (f, fill) => {
      f.prop = f.def.pools.map((s, i) =>
        f.def.engines.some((e) => e.pool === i && !e.throttleable)
          ? s.cap
          : s.cap * fill,
      );
    },
  },
  tank: {
    save: (f) => f.tanks.save(f.def, f.prop).tank,
    restore: (f, s) => f.tanks.restore(f.def, f.prop, s.tank),
    reset: (f) => f.tanks.reset(),
  },
  fuels: {
    save: (f) => savedKeys(f.def).fuels,
    restore: "with prop",
    reset: "none", // (the craft's own)
  },
  chuteT: {
    save: (f) => [...f.chutes.chuteT],
    restore: (f, s) => {
      f.chutes.chuteT = f.def.chutes.map((_, i) => s.chuteT[i] ?? NaN);
    },
    reset: (f) => {
      f.chutes.chuteT = f.def.chutes.map(() => NaN);
    },
  },
  wound: {
    save: (f) => f.chutes.saved().wound,
    restore: (f, s) => {
      f.chutes.wound = [...(s.wound ?? [])];
    },
    reset: (f) => {
      f.chutes.wound = [];
    },
  },
  thrown: {
    save: (f) => f.chutes.saved().thrown,
    restore: (f, s) => {
      f.chutes.thrown = [...(s.thrown ?? [])];
    },
    reset: (f) => {
      f.chutes.thrown = [];
    },
  },
  rcsOn: same("rcsOn", false),
  rcsProp: {
    save: (f) => f.rcsProp,
    restore: (f, s) => {
      f.rcsProp = s.rcsProp;
    },
    reset: "own",
  },
  tTop: same("tTop", T_AMBIENT),
  tBot: same("tBot", T_AMBIENT),
  worn: {
    save: (f) => whole(f.worn),
    restore: (f, s) => {
      f.worn = {};
      for (const [i, kg] of Object.entries(s.worn ?? {}))
        if (+i < f.def.parts.length && kg > 0) f.worn[+i] = kg;
    },
    reset: (f) => {
      f.worn = {};
    },
  },
  thrustDv: {
    save: (f) => [...f.thrustDv],
    restore: (f, s) => {
      f.thrustDv = [...s.thrustDv];
    },
    reset: (f) => {
      f.thrustDv = [0, 0, 0];
    },
  },
  felt: {
    save: (f) => f.airflow.feltJolt ?? undefined,
    restore: (f, s) => {
      f.airflow.feltJolt = s.felt ? [...s.felt] : null;
    },
    reset: (f) => f.airflow.reset(),
  },
  mods: {
    save: (f) => f.modules.plainMods(),
    restore: (f, s) => {
      for (const i of f.mods.keys())
        f.mods.set(i, moduleStates(partDef(f.def.parts[i].def), s.mods?.[i])!);
    },
    reset: "own",
  },
  crew: {
    save: (f) => f.crew.save(),
    restore: (f, s) => {
      if (s.crew) f.crew.restore(s.crew);
    },
    reset: (f) => {
      f.crew = new PartyCrew(f.command.crewShip());
    },
  },
  mode: {
    save: (f) => (f.meeting.drifts ? "rails" : (f.mode as FlightSave["mode"])),
    restore: (f, s) => {
      f.mode = s.mode;
      f.meeting.quiet = s.mode === "flight";
    },
    reset: "own",
  },
  pf: {
    save: (f) =>
      f.mode === "landed" ? (f.sea.saved().pf ?? [...f.pf]) : undefined,
    restore: (f, s) => {
      if (s.mode === "landed") f.pf = [...s.pf!];
    },
    reset: "own",
  },
  qpf: {
    save: (f) => (f.mode === "landed" ? [...f.qpf] : undefined),
    restore: (f, s) => {
      if (s.mode === "landed") f.qpf = [...s.qpf!];
    },
    reset: "own",
  },
  gh: {
    save: (f) =>
      f.mode === "landed" ? groundUnder(f.body.id, f.pf) : undefined,
    restore: "none", // (for whoever sets it down elsewhere: here the ground is looked up)
    reset: "none",
  },
  press: {
    save: (f) => (f.grounded ? whole(f.meeting.legsIn) : undefined),
    restore: (f, s) => {
      f.meeting.legsIn = { ...s.press };
    },
    reset: (f) => {
      f.meeting.legsIn = {};
    },
  },
  w: {
    save: (f) => [...f.w],
    restore: (f, s) => {
      f.w = [...s.w];
      f.attitude.wPrev = [...s.w];
    },
    reset: (f) => {
      f.w = [0, 0, 0];
      f.attitude.reset();
    },
  },
  strength: same("strength", 1),
  lost: {
    save: (f) => [...f.lost],
    restore: (f, s) => {
      const { length } = f.def.parts;
      f.lost = new Gone(
        s.lost.filter((i) => i < length),
        s.eaten?.filter(([i]) => i < length),
      );
    },
    reset: (f) => f.lost.clear(),
  },
  eaten: {
    save: (f) => f.lost.saved().eaten,
    restore: "with lost",
    reset: "with lost",
  },
  runs: {
    save: (f) =>
      f.buttons.runs.length ? structuredClone(f.buttons.runs) : undefined,
    restore: (f, s) => f.buttons.restore(s.runs, f.def.parts.length),
    reset: (f) => {
      f.buttons.runs = [];
    },
  },
  unlit: {
    save: (f) => (f.switches.lights ? undefined : true),
    restore: (f, s) => {
      f.switches.lights = !s.unlit;
    },
    reset: (f) => {
      f.switches.lights = true;
    },
  },
  engOff: {
    save: (f) => [...f.engines.engOff],
    restore: (f, s) => {
      f.engines.engOff = new Set(
        s.engOff.filter((i) => i < f.def.parts.length),
      );
    },
    reset: (f) => {
      f.engines.engOff = new Set();
    },
  },
  engLimit: {
    save: (f) => [...f.engines.engLimit],
    restore: (f, s) => {
      f.engines.engLimit = new Map(there(f, limitsOf(f.def, s)));
    },
    reset: (f) => {
      f.engines.engLimit = new Map(
        f.def.engines.flatMap((e) =>
          e.limit === undefined ? [] : [[e.part, e.limit] as [number, number]],
        ),
      );
    },
  },
  engLeast: {
    save: (f) => list(f.engines.engLeast),
    restore: (f, s) => {
      f.engines.engLeast = new Map(there(f, s.engLeast));
    },
    reset: (f) => {
      f.engines.engLeast = new Map(
        f.def.engines.flatMap((e) =>
          e.least === undefined ? [] : [[e.part, e.least] as [number, number]],
        ),
      );
    },
  },
  engMode: {
    save: (f) => list(f.engines.engMode),
    restore: (f, s) => {
      f.engines.engMode = new Map(there(f, s.engMode));
    },
    reset: (f) => {
      f.engines.engMode = new Map();
    },
  },
  engAuto: {
    save: (f) => list(f.engines.auto),
    restore: (f, s) => {
      f.engines.auto = new Map(there(f, s.engAuto));
    },
    reset: (f) => {
      f.engines.auto = new Map();
    },
  },
  engStarts: {
    save: (f) => (f.engines.used.size ? f.engines.saveStarts() : undefined),
    restore: (f, s) => f.engines.restoreStarts(s.engStarts, f.def.parts.length),
    reset: (f) => f.engines.used.clear(),
  },
  burned: {
    save: (f) => [...f.engines.burned],
    restore: (f, s) => {
      f.engines.burned = new Set(burnedOf(f.def, s));
    },
    reset: (f) => f.engines.burned.clear(),
  },
  left: {
    save: (f) => f.engines.saveStaging().left,
    restore: "with staging",
    reset: "with staging",
  },
  staging: {
    save: (f) => f.engines.saveStaging().staging,
    restore: (f, s) => f.engines.restoreStaging(s),
    reset: (f) => f.engines.reset(),
  },
  pad: {
    save: (f) => f.pad && { ...f.pad },
    restore: (f, s) => {
      f.pad = s.pad && { ...s.pad };
    },
    reset: "own",
  },
  throttle: {
    save: (f) => (f.wheels.rover || f.engines.isCut ? 0 : f.pilot.throttle),
    restore: (f, s) => {
      f.input.throttle = f.pilot.throttle = s.throttle;
    },
    reset: (f) => {
      f.input.throttle = f.pilot.throttle = 0;
    },
  },
  flats: {
    save: (f) => list(f.wheels.driving.flat),
    restore: (f, s) => {
      for (const i of s.flats ?? [])
        if (i < f.def.parts.length) f.wheels.driving.flat.add(i);
    },
    reset: (f) => {
      f.wheels.driving = new Driving(f.def.parts);
      f.wheels.driving.tuned = (i) => tiresOf(f.mods.get(i));
      f.wheels.driving.stuck = (i) => faulted(f.def.parts, i, "wheel");
    },
  },
  broken: {
    save: (f) => list(f.broken),
    restore: (f, s) => {
      const { parts } = f.def;
      f.broken = new Set(
        (s.broken ?? []).filter(
          (i) => i < parts.length && breaks(parts[i].def),
        ),
      );
    },
    reset: (f) => f.broken.clear(),
  },
  leaks: {
    save: (f) => f.leaks.save().leaks,
    restore: (f, s) => f.leaks.restore(s.leaks, f.def.parts.length),
    reset: (f) => f.leaks.restore(undefined, 0),
  },
  haze: {
    save: (f) => f.haze.save().haze,
    restore: (f, s) => f.haze.restore(s),
    reset: (f) => f.haze.restore(undefined),
  },
  fumes: {
    save: (f) => f.haze.save().fumes,
    restore: "with haze",
    reset: "with haze",
  },
  shield: {
    save: (f) => shielded(f) || undefined,
    restore: "none", // (for a ship nobody flies: this one is asked)
    reset: "none",
  },
  float: {
    save: (f) => f.sea.saved().float,
    restore: (f, s) => {
      if (s.mode === "landed") f.sea.load(s);
    },
    reset: (f) => f.sea.leave(),
  },
  wet: {
    save: (f) => f.sea.saved().wet,
    restore: "with float",
    reset: "with float",
  },
  bob: { save: "none", restore: "none", reset: "none" }, // (no longer read)
  sas: {
    save: (f) => f.pilot.sas,
    restore: (f, s) => {
      f.input.sas = f.pilot.sas = s.sas;
    },
    reset: (f) => {
      f.input.sas = f.pilot.sas = "stability";
    },
  },
  orbited: {
    save: (f) => f.saved,
    restore: (f, s) => {
      f.saved = s.orbited;
    },
    reset: (f) => {
      f.saved = false;
    },
  },
  behind: {
    save: (f) => f.power.behind || undefined,
    restore: (f, s) => {
      f.power.behind = s.behind ?? 0;
    },
    reset: (f) => {
      f.power.behind = 0;
    },
  },
  power: {
    save: ({ power: p }) =>
      p.unpowered
        ? undefined
        : {
            charge: p.charge,
            cap: unmodded(() => p.ownCap()),
            ...(p.grid && { grid: p.grid }),
            ...(p.beam && { beam: p.beam }),
            dead: p.dead,
            load: unmodded(() =>
              p.powerLoad(
                true,
                p.dead ? [] : p.workNow().list.map((x) => x.work),
              ),
            ),
          },
    restore: ({ power: p }, s) => {
      p.unpowered = !s.power && !s.pad?.held;
      p.grid = s.power?.grid;
      p.beam = s.power?.beam;
      p.charge = s.power?.charge ?? p.powerCap();
      p.dead = !!s.power?.dead;
      p.powerLevel = batteryLevel(1, 0, p.dead); // the next step works out the rest
    },
    reset: (f) => f.power.reset(), // (and the charge, once it is known what is aboard)
  },
  stores: {
    save: (f) => (f.pumps.binParts.length ? { ...f.stores } : undefined),
    restore: (f, s) => {
      f.stores = { ...s.stores };
    },
    reset: "own",
  },
  inv: {
    save: (f) => savedHeld(f.pumps.packed).inv,
    restore: (f, s) => {
      f.pumps.packed = heldFrom(s.inv, f.def);
    },
    reset: (f) => {
      f.pumps.packed = {};
    },
  },
  dock: {
    save: (f) => (f.docked.dock ? structuredClone(f.docked.dock) : undefined),
    restore: (f, s) => {
      f.docked.dock = s.dock ? structuredClone(s.dock) : null;
    },
    reset: (f) => {
      f.docked.dock = null;
    },
  },
  parcels: {
    save: (f) =>
      f.docked.parcels ? structuredClone(f.docked.parcels) : undefined,
    restore: (f, s) => {
      f.docked.parcels = structuredClone(s.parcels);
    },
    reset: (f) => {
      f.docked.parcels = undefined;
    },
  },
  plugins: { save: "none", restore: "none", reset: "none" }, // (the page has them, and puts them in)
} satisfies { [K in keyof Required<FlightSave>]: Field<FlightSave[K]> };
const LINES = Object.entries<Field<unknown>>(FIELDS);

/**
 * The flight model for one vessel, using patched conics: only the body whose
 * sphere of influence (SOI) we're in pulls on us. Pure simulation: no DOM.
 * `r`/`v` are relative to `body`, inertial doubles; `r` is the bottom of the stack.
 *
 * What it carries has files of its own, each a piece made here with the fields it alone keeps: electric, pumps, shipModules,
 * rcs, breathing, winch, standing, docked, wear, chutes, engines, launchPad, airflow, attitude, meeting, command,
 * undercarriage.
 * Here are the state they share, the modes, the step, the forces and the save.
 *
 * The order of the methods in step() and advanceBy() is the physics, and the fields are what a save is made of:
 * read this before moving anything.
 *
 * FRAMES AND UNITS. SI everywhere, angles in rad.
 *   t           s of game time. Where the bodies are and how far each has turned follows from t alone (spin, nextSoi).
 *   body        The one body that pulls. r, v and q are in its frame, and switchBody() moves them to another's.
 *   r, v        m and m/s from the centre of `body`, in axes that don't turn with it (it spins about +Y). r is the
 *               bottom of the stack as it is staged now (bottomAt), not the centre of mass: rigid() gives that.
 *               So dropping a stage moves r up the nose (fireStage).
 *   q           [x, y, z, w]: from the craft's own axes to those of r. Craft +Y is the nose, +Z the belly.
 *   w           rad/s about the craft's own axes: x pitch, y roll, z yaw. rigid() turns it into the axes of r.
 *   pf, qpf     r and q in the frame that turns with the body. While 'landed' these are what is kept, and
 *               syncLanded() makes r, v, q from them and t: a ship at rest goes round with its planet at any warp
 *               and never creeps.
 *   epochR/V/T  While on 'rails': a state on the orbit and its time. Every later r, v is propagated from it, not from
 *               the step before, so no error builds up however long or fast it coasts. Whoever changes r or v by
 *               hand on rails calls setEpoch(). Docked, it is the shared orbit, and r stands dock.off from it.
 *   prop        kg in each pool. rcsProp: kg of monopropellant. stores: kg by resource. charge: Wh.
 *   tTop, tBot  K, the skin at the nose end and the tail end. worn: kg/m² of ablator gone, by part (skin.ts).
 *   thrustDv    m/s, in the axes of r: the sum of what engines, RCS and leaking tanks have pushed, all flight long.
 *   chuteT      Per parachute: t when it opened; NaN packed, -Infinity torn, Infinity cut loose, TANGLED (chutes.ts).
 *   pilot       The controls as the player set them. input: what is flown this tick, after a plugin's 'control'
 *               hook and after what the ship can't do is taken out (step).
 *
 * MODES (FlightMode), and where they change.
 *   'landed'     At rest on the ground, on water or on the pad: where it is isn't integrated, only kept. Any warp.
 *   'rails'      Coasting above body.railsFloor with nothing pushing: exact Kepler propagation. Any warp.
 *   'flight'     Everything else, integrated in small steps, at most PHYSICS_WARP_MAX times as fast. A ship that
 *                touches the ground but isn't at rest is in 'flight' too (`touched` is set, `grounded` is true).
 *   'destroyed'  Until reset() or restore(). Only someone outside still moves (aftermath).
 *
 *   landed -> flight     advanceBy: thrust or a module's push beats weight, or the wheels drive (pushesOff, setsOff,
 *                        modules.lifts), and the clamps are off; another ship disturbs it; setDown(). Also fireStage() (a stage dropped on the ground),
 *                        hit(), bumped(), hookOn(), and reset() for a plane, which starts on its wheels in 'flight'.
 *   flight -> landed     settle(): touching and all but still for 1 s. checkWater(): splashdown.
 *   flight -> rails      The end of advanceBy, once railsOk().
 *   rails -> flight      advanceBy: railsOk() fails (thrust, RCS translation, a module's push, a leaking tank, a ship near, too low),
 *                        or railsAdvance() stopped at the floor; coastDocked() there too. Also hit(), bumped().
 *   -> rails             moor(), reset('orbit' | 'moon').
 *   -> destroyed         press() (the ground, another ship), checkWater(), heat() (burned up, broke up), hit(),
 *                        struck().
 *
 * ONE TICK: tick(realDt) -> step(). In this order:
 *   1. tellHeld(): say why warp is held down. Destroyed: nothing more happens but to those outside.
 *   2. todo: what was asked since the last tick (the buttons'). Never in the middle of a step.
 *   3. dt = realDt x effWarp, then cut short at warpTarget, at what someone outside can take (crewReach) and at
 *      `limit`. No step goes past any of these, so warp can't skip them.
 *   4. input: the 'control' hook, then the control the ship has ('none', 'basic', 'full'), then holdStill() if docked.
 *   5. Part modules tick, then autoChutes() and spin(): all before the advance, which flies with what they switched.
 *   6. advance(dt). It may get less far than dt (a ship comes near, the orbit meets the floor), so everything after
 *      it goes by t - t0, the time really flown.
 *   7. pump, powerStep, fillUp: what is aboard. Then watch, bend, tearGrounded: what the ship went through. Then
 *      the crew outside.
 *   8. tick() says `stopped` last, so nothing said in the step talks over why warp ended.
 *
 * ONE ADVANCE: advance(dt) flies alone until another ship is near enough to matter (meets), then `engaged` for the
 * rest, in small steps. Each time it calls advanceBy(), which does one of:
 *   docked   coastDocked(): on along the shared orbit.
 *   landed   The hold and the pad's countdown, then t += dt and syncLanded(). If it lifts off instead, it goes on
 *            below as 'flight' in the same call.
 *   rails    railsAdvance(): along the orbit, in chunks where the floor or an SOI may be crossed, bisected to the
 *            crossing. Turning goes on only up to PHYSICS_WARP_MAX; faster, keepWay() alone holds it to its path. If it can't stay on rails the mode changes
 *            and the call ends: what is left of dt is not flown.
 *   flight   Substeps of at most SUBSTEP, or GROUND_STEP near the ground or a ship. In each: nearGround() (the
 *            outline against the ground), updateHold (throttle), updateAttitude (w and q), integrate (forces, then
 *            RK4, or press() where something can be touched), heat, t += h, the SOI check, then settle() or
 *            checkWater(). Attitude comes before integrate, so the thrust of a step points where the nose has
 *            just been turned to. t moves after both, so the ground under a step is where it was at its start.
 *            After the last substep: back on rails if railsOk().
 */
export class Flight {
  t = 0;
  warp = 1;
  warpTarget: number | null = null;
  mode: FlightMode = "landed";
  body: Body = TELLUS;
  r: Vec3 = [0, 0, 0];
  v: Vec3 = [0, 0, 0];
  q: Quat = [0, 0, 0, 1];
  w: Vec3 = [0, 0, 0]; // body angular rate (x pitch, y roll, z yaw), rad/s
  stageIdx = 0; // stage events fired so far
  prop: number[] = []; // kg per pool
  readonly tanks = new TankState(this); // and where in each pool: tank by tank (tankState.ts)
  thrustDv: Vec3 = [0, 0, 0];
  /** Landing legs deployed. They are parts of the "gear" group, which always moves as one, so any of them tells. */
  get gear() {
    return (
      this.gearParts.length > 0 &&
      !!this.mods.get(this.gearParts[0])?.deploy.open
    );
  }
  gearParts: number[] = [];
  hot = 0; // K the air is over a cold day, in air that does harm (hazard.ts)
  tTop = T_AMBIENT; // K, skin temperature of the nose end and the tail end
  tBot = T_AMBIENT;
  worn: Record<number, number> = {}; // kg/m² of ablator gone, by part (skin.ts)
  heatFlux = 0; // W/m², stagnation flux on the leading end (for effects)
  stress = 0; // aerodynamic side load q·sin α as a fraction of the airframe's limit
  burnedAt = -Infinity;
  strength = 1; // airframe strength left after dents (scales the stress limit)
  /** The air's side load this ship takes as it is now, Pa, a pilot's share more with one in the seat; Infinity: a capsule on its own, which no wind from the side breaks. */
  get airTakes() {
    return this.def.tough[this.stageIdx]
      ? Infinity
      : numberOr("stressLimit", airLimit()) *
          this.strength *
          this.wear.braced *
          (1 + this.crew.edge);
  }
  lost = new Gone(); // parts torn off by debris hits
  broken = new Set<number>(); // parts that are there and don't work (src/vessel/breaking.ts)
  heatLead = 1; // +1 nose into the airflow, −1 tail first
  /** Its parachutes: opened, by themselves too, how far they are out, cut (chutes.ts). */
  readonly chutes: Chutes = new Chutes(this);
  input: ControlInput = {
    pitch: 0,
    yaw: 0,
    roll: 0,
    throttle: 0,
    sas: "stability",
    targetDir: null,
    hold: null,
  };
  message = "";
  messageId = 0;
  /** Events since the last snapshot. */
  private events: SimEvent[] = [];
  rcsOn = false;
  rcsProp = 0;
  /** The RCS thrusters: what they can push, do push, and burn (rcs.ts). */
  readonly rcs: Rcs = new Rcs(this);
  fins: Surface[] = [];
  /** Those inside a fairing, by part: the segment whose going uncovers them. */
  housed = new Map<number, number>();
  held = new Map<number, number>();
  brakes: Brake[] = [];
  /**
   * Pad launch sequence (pad starts only): the first Space runs a countdown instead of lighting
   * the engines at once. seq: s since it began (-1 idle); held: clamps still on.
   */
  pad: {
    seq: number;
    held: boolean;
    deluge: boolean;
    vent: boolean;
    armsAway: boolean;
    heat?: number;
  } | null = null;

  // Landed: position/attitude fixed in the rotating body frame.
  pf: Vec3 = [0, 0, 0];
  qpf: Quat = [0, 0, 0, 1];
  // On rails: exact Kepler propagation from this epoch.
  private epochR: Vec3 = [0, 0, 0];
  private epochV: Vec3 = [0, 0, 0];
  private epochT = 0;
  /** Docked to other ships: held still, coasting on the shared orbit, and what is handed over (docked.ts). */
  readonly docked: Docked = new Docked(this);

  /** Everyone aboard and outside. */
  crew!: PartyCrew;

  constructor(readonly def: Compiled) {
    this.reset("pad");
  }
  /** Who is in command: crew and computers, and what the crew has to do with the ship (command.ts). */
  readonly command: Command = new Command(this);

  // ---- Mods: the values and aims they set ---------------------------------------------------------
  /** Actions waiting for the next tick: never in the middle of a step. */
  todo: (() => void)[] = [];
  /** Nobody is at the controls: its player has dropped out (alone.ts). */
  unmanned = false;
  private wasUnmanned = false;
  /** The pilot's own controls; `input` is what's used, after any mod's values and aims. */
  pilot: ControlInput = { ...this.input };
  /** A mod had the controls at the last tick. */
  private wasWanted = false;
  setInput(i: ControlInput) {
    this.getUp.told(i, this.input);
    this.pilot = this.unwell.answer(i, this.pilot);
    this.input = { ...this.pilot };
  }
  // ---- Electricity (power.ts) ---------------------------------------------------------------------

  /** The battery, what makes power and what uses it (electric.ts). */
  readonly power: Electric = new Electric(this);
  // Resources (src/vessel/resources.ts): what is aboard, and the parts that dig, make and use them.
  stores: Record<string, number> = {};
  /** Propellant and stores: pumped between tanks, filled from a depot or the water, loaded and thrown out (pumps.ts). */
  readonly pumps: Pumps = new Pumps(this);
  /** Go to stage event n: what was on the parts let go (stores, monopropellant) went with them. */
  stageTo(n: number) {
    const [bins, cap] = [this.pumps.bins(), this.rcs.rcsCap()];
    this.stageIdx = n;
    this.tanks.touch();
    this.pumps.keepStores(bins, cap);
  }
  // On the ground but not at rest (contact.ts): still 'flight', as everything it does there is physics.
  readonly contact = new Contact();
  // ---- Other ships (crowd.ts) ---------------------------------------------------------------------------------------
  readonly crowd = new Crowd((at, fuel) => this.crew.blast(at, fuel));
  /** The pieces of this ship, as the page drew them. */
  hulls: Hull[] = [];
  /** Meeting other ships: near enough to matter, touched, struck (meeting.ts). */
  readonly meeting: Meeting = new Meeting(this);
  private wentUp = false;
  splitAt = -Infinity;
  /** s, the longest step it is flown in through the air: longer for a look ahead (airPass.ts), never for a ship itself. */
  stride = SUBSTEP;
  /** The ship has just been destroyed: what it had aboard goes up among the ships near it. */
  private goUp() {
    if (this.wentUp) return;
    this.wentUp = true;
    const at = this.rigid(this.massProps()).com;
    const fuel = charge(
      this.def,
      this.prop,
      (seg) => this.attached(seg),
      [...this.lost],
      this.rcsProp,
    );
    // (on the ground, the blow it struck with counts too)
    const low =
      this.altitude -
        groundUnder(this.body.id, atBody(this.body, this.t, this.r)) <
      30;
    // (run into: the blow that did it, as for a ship nobody flies, crowd.ts kill)
    const speed =
      this.wear.rammedAt ??
      (low ? len(sub(this.v, surfaceVelocity(this.body, this.r))) : 0);
    this.wear.rammedAt = null;
    this.crowd.blow(at, fuel, pushes(fuel, this.massProps().m, speed));
    wentUp(this.crew, this, at, fuel);
    this.crowd.explode(this.body, this.t, null, null);
  }
  // ---- On the ground: touching it, on wheels, afloat (contact.ts, driving.ts) --------------------------------------

  /** What is felt aboard, m/s²: the ground's push, or the engines' and the air's. 0 coasting. */
  get felt() {
    if (this.mode === "landed") return this.body.mu / dot(this.r, this.r);
    return this.mode === "flight" ? this.lastFelt : 0;
  }
  private lastFelt = 0;
  get grounded() {
    return (
      this.mode === "landed" ||
      (this.mode === "flight" && !!this.meeting.touched)
    );
  }
  /** Wheels and legs: driving, braking, standing on them, and folding them away (undercarriage.ts). */
  readonly wheels: Undercarriage = new Undercarriage(this);
  /** Its wheels are under it, not beside it as when it stands on its tail. */
  get upright() {
    const W = this.wheels.driving.wheels;
    return !!W && dot(qRotate(this.q, W.up), norm(this.r)) > 0.5;
  }
  /** It flies on wings, no fins: with full tanks, whatever is left in them, not much more than a tonne on each square metre. */
  get winged() {
    const { area, round } = carriers(this.fins, (i) => this.fitted(i));
    return this.made().full < 1000 * area && (!round || this.wheels.lies);
  }
  /** Of the wings still on it, m². */
  get wingArea() {
    return carriers(this.fins, (i) => this.fitted(i)).area;
  }
  get weight() {
    return (this.mass * this.body.mu) / dot(this.r, this.r);
  }
  readonly getUp = new GetUp();
  faller(): Faller {
    const W = this.wheels.driving.wheels;
    return {
      ground: this.grounded && !this.pad && !this.afloat(),
      top: W && (this.wheels.lies || this.wheels.rover) ? W.up : [0, 1, 0],
      rover: this.wheels.rover,
      flown: this.command.control === "full" && !this.crew.out.length,
      rigid: () => {
        const mp = this.massProps();
        return { b: this.rigid(mp), com: mp.com, holds: this.crowd.holds };
      },
    };
  }
  private setsOff() {
    const p = this.wheels.pedals();
    return (
      this.wheels.rover && p.manned && p.power && (p.gas > 0.005 || p.brake)
    );
  }
  private floats: { pf: Vec3; is: boolean } | null = null;
  /** On the water (atSea.ts). */
  readonly sea: AtSea = new AtSea(this);
  afloat() {
    if (this.mode !== "landed") return false;
    if (this.floats?.pf !== this.pf)
      this.floats = {
        pf: this.pf,
        is: groundAt(this.body, norm(this.pf)).water,
      };
    return this.floats.is;
  }
  /** What is only meant for the ground doesn't survive leaving it open. */
  private tearGrounded() {
    if (this.mode === "landed" || this.meeting.touched) return;
    const torn = [...this.mods]
      .filter(
        ([i, s]) =>
          s.deploy?.at > 0.02 &&
          this.fitted(i) &&
          partDef(this.def.parts[i].def).modules!.deploy?.grounded,
      )
      .map(([i]) => i);
    if (!torn.length) return;
    const [bins, mono] = [this.pumps.bins(), this.rcs.rcsCap()];
    for (const i of torn) this.lost.add(i);
    this.pumps.keepStores(bins, mono);
    this.emit({ type: "tornOff", parts: torn });
    this.say(
      `${partDef(this.def.parts[torn[0]].def).name} torn off: fold it before you leave the ground`,
    );
  }
  // ---- Propellant from tank to tank ------------------------------------------------------------------

  // ---- Filling up at a fuel depot ----------------------------------------------------------------------

  // ---- Resources: by a water tower, thrown out, taken aboard, and the parts at work on them ------------------------

  // ---- Electricity, each step: what it holds, what is drawn, and powerStep (power.ts) ------------------------------

  // ---- Part modules (src/modules): their states, by part index ------------------------------------
  readonly mods = new Map<number, ModuleStates>();
  /** The parts' modules: what they are told, what they see of the ship, and what of it they hear (shipModules.ts). */
  readonly modules: ShipModules = new ShipModules(this);
  readonly buttons: ShipButtons = new ShipButtons(this);
  readonly switches: ShipSwitches = new ShipSwitches(this);
  // ---- What modules are told (src/modules/env.ts): nothing is worked out until one reads it ------------
  /** The target, as the main thread last said (null: none). */
  target: Aimed | null = null;
  /** The way to the target from the ship, world axes. */
  towardTarget(): Vec3 | null {
    const at = this.targetAt();
    return at && sub(at, add(bodyPos(this.body, this.t), this.r));
  }
  targetAt(): Vec3 | null {
    const x = this.target;
    return !x
      ? null
      : "body" in x
        ? bodyPos(BODIES[x.body], this.t)
        : add(add(bodyPos(this.body, this.t), this.r), x.off);
  }
  // ---- The air and what engines give in it; rcsThrust, which a plugin may change ------------------------

  /** The air at the ship and through its engines: pressure, intakes, spinning up, thrust (breathing.ts). */
  readonly breathing: Breathing = new Breathing(this);
  readonly reentry: Reentry = new Reentry(this);
  readonly engineHeat: EngineHeat = new EngineHeat(this);
  /** F of a part's thrusters as limited. nozzle: that one's; without it, the most any of them is let. */
  rcsThrust(part: number, F: number, nozzle?: number) {
    const { def } = this.def.parts[part];
    const s = this.mods.get(part);
    const all = partDef(def).rcs?.dirs;
    const share =
      nozzle !== undefined
        ? jetShare(s, nozzle)
        : all // (a pod's own have no limit)
          ? Math.max(0, ...all.map((_, k) => jetShare(s, k)))
          : 1;
    return F * share * factor("rcsThrust", def);
  }

  // ---- A new flight: reset() --------------------------------------------------------------------------------------
  // A fresh ship of this craft: on the pad or beside it, on its wheels, or in orbit. restore() calls it first and then
  // puts back what was saved, so a field that neither sets goes on from the flight before. What a save has is in FIELDS.
  /** (start on the ground: site and spot don't count.) site: the launch site's id (the first there is if it isn't there). spot: where there (spotsOf; absent: what suits the ship). */
  reset(start: StartAt, t = 0, site?: string, spot?: Spot, fill = 1, mono = 1) {
    this.wentUp = false;
    this.splitAt = -Infinity;
    this.orbitCoast = 0;
    this.climb.reset();
    this.t = t;
    this.limit = null;
    for (const [, how] of LINES)
      if (typeof how.reset === "function") how.reset(this, fill);
    this.warp = 1;
    this.warpTarget = null;
    const at = siteById(site);
    this.body = BODIES[at.body];
    this.heatFlux = 0;
    this.reentry.reset();
    this.engineHeat.reset();
    this.unwell.reset();
    this.alarms.reset();
    this.wear.calm();
    // (not in calm(): a destroyed ship's stress is let go there, before it has gone up)
    this.wear.rammedAt = null;
    this.todo = [];
    this.mods.clear();
    this.aside = launchAside(this.def);
    this.modules.was = null;
    this.def.parts.forEach((p, i) => {
      const d = partDef(p.def);
      const s = moduleStates(d, p.mod);
      if (s) {
        launchModules(d, s);
        this.mods.set(i, s);
      }
    });
    this.gearParts = [...this.mods.keys()].filter(
      (i) => partDef(this.def.parts[i].def).modules!.deploy?.group === "gear",
    );
    if (this.gearParts.some((i) => !this.mods.get(i)!.deploy.open)) {
      for (const i of this.gearParts) {
        const g = this.mods.get(i)!.deploy;
        g.open = false;
        g.at = 0;
      }
    } // all as one, from the start
    this.joints.start();
    this.rcs.jets = jetsOf(this.def);
    this.wheels.lowest.key = "";
    this.attitude.level = null;
    this.breathing.spun.clear();
    this.breathing.choked.clear();
    this.breathing.intakes = this.def.parts.flatMap((p, i) =>
      partDef(p.def).intake ? [i] : [],
    );
    this.attitude.flapAt = [];
    this.attitude.flapTurn = [];
    this.attitude.flapF = [0, 0, 0];
    Object.assign(this, inAir(this.def));
    this.rcsProp = this.rcs.rcsCap() * mono;
    this.power.electric = this.def.parts.flatMap((p, i) => {
      const e = powerOf(partDef(p.def));
      return e ? [{ i, p: e }] : [];
    });
    this.pumps.binParts = this.def.parts.flatMap((p, i) => {
      const { holds } = partDef(p.def);
      return holds ? [{ i, holds }] : [];
    });
    this.power.workers = [...this.mods.keys()].filter((i) =>
      hasWork(partDef(this.def.parts[i].def)),
    );
    this.pumps.flows = [];
    this.rcs.rcsK = rcsKinds(this.def);
    this.rcs.rcsW = new Float64Array(this.rcs.rcsK.fuels.length);
    this.pumps.filling = this.pumps.depotNear = false;
    this.pumps.draining = false;
    this.stores = this.pumps.binParts.length ? carriedOf(this.def) : {};
    this.mpStage = -1; // the middle of mass is worked out again
    this.power.working = {};
    this.power.workUse = this.power.workMake = 0;
    this.power.dead = this.power.unpowered = this.power.flatSaid = false;
    this.power.powerLevel = 0;
    this.power.wheelWork = this.power.cellsNow = 0;
    this.rcs.rcsFire = [0, 0, 0, 0, 0, 0];
    this.winch.cable = null;
    this.meeting.touched = null;
    this.meeting.quiet = false;
    this.meeting.steady = 0;
    this.meeting.shaped = "";
    this.contact.leave();
    if (typeof start === "object" && "ground" in start) {
      this.body = BODIES[start.body];
      return this.standing.putDown(start.ground);
    }
    const sb = BODIES[at.body];
    // (the site's own directions turn with its world: the pad's, as seen from space at this time)
    const up = atWorld(sb, t, at.up);
    const north = atWorld(sb, t, at.north);
    const east = cross(north, up);
    if (start !== "pad") {
      // The booster already spent. With no place given, a circular orbit: a low one over Tellus or Selene.
      const B = start === "moon" ? SELENE : TELLUS;
      const r0 = B.radius + lowHeight(B);
      const there =
        typeof start === "object"
          ? start
          : {
              body: B.id,
              r: scale(up, r0),
              v: scale(east, Math.sqrt(B.mu / r0)),
            };
      this.body = BODIES[there.body];
      // Everything below the last stage that lights an engine is already spent.
      const lastIgn = this.engines.engs.reduce(
        (m, e) => Math.max(m, e.stage),
        -1,
      );
      this.stageTo(lastIgn + 1); // only what is still attached is aboard
      this.r = [...there.r];
      this.v = [...there.v];
      const flies = typeof start === "object" && !!start.flies;
      const past = surfaceVelocity(this.body, this.r);
      const [ahead, N] = burnAxes(this.r, flies ? sub(this.v, past) : this.v);
      let right = norm(cross(ahead, scale(norm(this.r), -1)));
      // (straight up or down there is no such way, or only rounding, not square to its nose: then that of a plane with the line in it)
      if (!(Math.abs(dot(right, ahead)) <= 1e-9)) right = N;
      this.q = qFromBasis(right, ahead, cross(right, ahead)); // nose prograde, screen-up = radial out
      this.mode = "rails";
      this.pad = null;
      if (flies) {
        this.mode = "flight";
        this.wentUp = true;
        this.power.charge = this.power.powerCap();
        // Its nose as far above its way as its wings need to carry it: along it, it would drop first.
        const cap = this.stallAt * 0.85;
        const { lift } = wingsOf(this.def, this.fins, (i) => this.fitted(i), 1);
        const q = 0.5 * this.breathing.air() * len(sub(this.v, past)) ** 2;
        const a = Math.min(0.7 * cap, this.weight / (q * lift));
        const below = cross(right, ahead);
        const nose = sub(scale(ahead, Math.cos(a)), scale(below, Math.sin(a)));
        this.q = qFromBasis(right, nose, cross(right, nose));
        this.setInput({ ...this.pilot, sas: "plane" });
        return this.say(`${this.def.name} in the air`);
      }
      if (typeof start === "object") this.standing.openWings();
      this.power.charge = this.power.powerCap();
      this.setEpoch();
      const round =
        elements(this.r, this.v, this.body.mu).periapsis > this.body.radius;
      this.say(
        `${this.def.name} ${round ? "in orbit around" : "falling toward"} ${this.body.name}`,
      );
      return;
    }
    this.power.charge = this.power.powerCap();
    this.standing.stand(...standAt(site, spot));
  }
  /** How it is stood where it starts (standing.ts). */
  private readonly standing: Standing = new Standing(this);
  /** A ship that hasn't left yet, to another place at the site, as it is otherwise. */
  moveTo(site: string, spot: Spot) {
    if (this.mode === "destroyed" || this.wentUp || (this.pad?.seq ?? -1) >= 0)
      return;
    this.winch.cable = null;
    this.meeting.touched = null;
    this.w = [0, 0, 0];
    this.contact.leave();
    this.standing.stand(...standAt(site, spot));
  }
  // ---- The club's winch (terrain/winch.ts): a cable from under its belly to a drum at the far end ----

  /** The winch that tows a glider up: hooked on, pulling, let go (winch.ts). */
  readonly winch: Winch = new Winch(this);

  // ---- say() and emit(), which everything here talks through; then engines and the throttle -------------
  say(m: string) {
    this.message = m;
    this.messageId++;
  }
  emit(e: SimEvent) {
    this.events.push(e);
    this.modules.toModules(e);
  }

  attached(seg: number) {
    return attachedAt(this.def, seg, this.stageIdx);
  }
  /** The engines: which burn, how hard, their modes and limits, and the throttle that holds a height (engines.ts). */
  readonly engines: Engines = new Engines(this);
  // ---- Parachutes --------------------------------------------------------------------------------------------------
  // ---- Mass, blows from outside (hit), landing legs, nose and altitude ---------------------------------------------

  /** kg of all there is aboard. */
  get mass() {
    return kgNow(this.made(), this.tanks.sync(this.def, this.prop), this);
  }
  /** What is in it, for who weighs it part by part (massItems.ts). */
  aboard(): Aboard {
    const { prop, rcsProp, stores, worn } = this;
    const tank = this.tanks.sync(this.def, prop);
    return { prop, tank, rcsProp, stores, inv: this.pumps.packed, worn };
  }
  /** Leaks and crushed tanks (leaks.ts), and the one rule for alarms: warp stops once for each (alarm.ts). */
  readonly leaks: Leaks = new Leaks(this);
  /** Gas about the ship, which fouls spacesuits (haze.ts). */
  readonly haze: Haze = new Haze(this);
  /** How hot each spacewalker is (suitHeat.ts). */
  readonly suitHeat: SuitHeat = new SuitHeat(this);
  /** What being unwell does to somebody (unwell.ts). */
  readonly unwell: Unwell = new Unwell(this);
  private readonly alarms = new Alarms();
  alarm(kind: AlarmKind, key: string, text: string) {
    return this.alarms.raise(this, kind, key, text);
  }
  clearAlarm(key: string) {
    this.alarms.clear(key);
  }
  /** Its climb to orbit: where the nose belongs (climb.ts). */
  readonly climb: Climb = new Climb(this);
  /** What breaks, bends, burns off and comes off the ship (wear.ts). */
  readonly wear: Wear = new Wear(this);
  /** On the launch pad: the countdown, the clamps, lifting off, and heating the pad (launchPad.ts). */
  readonly launch: LaunchPad = new LaunchPad(this);
  /** Bottom of the stack (craft space) at stage k with the current gear state. */
  bottomAt(k: number) {
    return this.gear ? this.def.bottom[k] : this.def.bottomStowed[k];
  }

  get nose(): Vec3 {
    return qRotate(this.q, [0, 1, 0]);
  }
  get altitude() {
    return len(this.r) - this.body.radius;
  }
  // ---- Parts that are gone or broken -------------------------------------------------------------------------------
  fitted(i: number) {
    return this.attached(this.def.parts[i].seg) && !this.lost.has(i);
  }
  private readonly isOn = (i: number) => this.fitted(i);
  works(i: number) {
    return this.fitted(i) && !this.broken.has(i);
  }
  /** It is a sealed survival pod on its own: what that takes is in its part (PartDef.survival). */
  get survival() {
    return this.def.parts.length === 1
      ? partDef(this.def.parts[0].def).survival
      : undefined;
  }
  // ---- RCS, and the air on hull and wings --------------------------------------------------------------------------

  /** The air rushing past: gusts, how rough it is, its forces on wings and flaps (airflow.ts). */
  readonly airflow: Airflow = new Airflow(this);
  /** Turning the ship: what is asked of it, and the gimbals, flaps, wheels and RCS that do it (attitude.ts). */
  readonly attitude: Attitude = new Attitude(this);
  readonly inWind = (i: number) =>
    this.fitted(i) &&
    !covered(
      this,
      i,
      (seg) => this.attached(seg),
      (b) => (this.fitted(b) ? (this.mods.get(b)?.deploy?.at ?? 0) : 1),
    );
  toggleRcs() {
    if (!this.rcs.hasRcs) return this.say("No RCS on this vessel");
    if (!this.rcs.rcsCap() && this.rcs.rcsK.fuels.length < 2)
      return this.say("RCS has no monopropellant: add a tank");
    this.rcsOn = !this.rcsOn;
    this.say(
      this.rcsOn
        ? this.rcsProp > 0
          ? "RCS on"
          : "RCS on: no propellant"
        : "RCS off",
    );
    this.emit({ type: "rcs", on: this.rcsOn });
  }

  // ---- Thrust now, and time warp -----------------------------------------------------------------------------------
  get thrusting() {
    return this.engines.engs.some(
      (e) => this.engines.throttleOf(e) > 0 && this.engines.burning(e),
    );
  }
  thrustNow(): number {
    let F = 0;
    for (const e of this.engines.engs) {
      const at = this.engines.throttleOf(e); // (first: one that is off needs no look at its tanks)
      if (at > 0 && this.engines.burning(e))
        F += this.breathing.engineThrust(e, at);
    }
    return F;
  }

  get effWarp() {
    if (this.crew.busy || this.meeting.engaged)
      return Math.min(this.warp, PHYSICS_WARP_MAX);
    if (this.coasts)
      return Math.min(this.warp, this.freeWarp()?.most ?? Infinity);
    return Math.min(this.warp, this.fast ? BURN_WARP_MAX : this.airWarp);
  }
  /** Nothing pushes it: on rails, or at rest. */
  private get coasts() {
    return this.mode === "rails" || (this.mode === "landed" && !this.thrusting);
  }
  /** What holds back the warp asked for while it coasts (warp.ts). Null: nothing does. What was asked for is kept, and comes once this lets it. */
  private freeWarp(): WarpCap | null {
    if (!this.coasts || this.warp <= PHYSICS_WARP_MAX) return null;
    if (this.crew.busy || this.meeting.engaged) return null; // (those hold it lower)
    const cap = warpCap(this, () => [...this.mods.values()].some(watches));
    return cap && this.warp > cap.most ? cap : null;
  }
  /** The most warp for what is flown in small steps and isn't a burn. */
  private get airWarp(): number {
    const c = this.chutes;
    if (this.mode !== "flight" || this.thrusting) return PHYSICS_WARP_MAX;
    if (!c.chuteArea())
      return this.rcs.rcsTranslating
        ? PHYSICS_WARP_MAX
        : thinWarp(this.body, this.r, this.v, this.breathing.air());
    // (one still unfolding is where the pull changes)
    if (this.def.chutes.some((_, i) => c.chuteFrac(i) % 1))
      return PHYSICS_WARP_MAX;
    const d = norm(atBody(this.body, this.t, this.r));
    const above =
      this.altitude - groundHeight(this.body.id, d, this.body.radius);
    return above > CHUTE_WARP_ABOVE &&
      len(sub(this.v, surfaceVelocity(this.body, this.r))) < CHUTE_WARP_BELOW
      ? CHUTE_WARP
      : PHYSICS_WARP_MAX;
  }
  /** Burning faster than PHYSICS_WARP_MAX: far from air, ground and ships, held where it points (burnWarp.ts). Decided each tick. */
  private fast = false;
  /** What the burn check sees. */
  private burnView(): BurnView {
    return {
      body: this.body,
      r: this.r,
      v: this.v,
      altitude: this.altitude,
      air: this.breathing.air(),
      w: this.w,
      input: { ...this.input, sas: this.command.holds(this.input.sas) },
      warp: this.warp,
      tied: this.holed.length
        ? "a tank is venting"
        : this.docked.dock ||
            this.winch.cable ||
            this.wheels.rover ||
            this.chutes.chuteArea() > 0
          ? "it is held to something"
          : null,
      fuel: () => fuelTime(this.draws()),
      holds: () => this.attitude.holding().why,
      ships: (s) => this.meeting.meets(s),
    };
  }
  /** Each burning engine's draw, kg/s, and what it has left to draw on, kg (by pool, or the ship's own stores). */
  private draws() {
    return this.engines.engs
      .filter((e) => this.engines.burning(e) && burns(e))
      .map((e) => ({
        flow: drawn(
          e,
          engineMdot(e) *
            this.engines.throttleOf(e) *
            this.breathing.share(e) *
            (e.air ? this.breathing.breath(e) : 1),
        ),
        have: e.ship
          ? [e.ship === "mono" ? this.rcsProp : (this.stores[e.ship] ?? 0)]
          : this.tanks.have(this.def, e, this.stageIdx),
      }));
  }
  /** Back to PHYSICS_WARP_MAX at once, for something that happens now (staging, a new sphere of influence). */
  private slow(why: string) {
    if (!this.fast) return;
    this.fast = false;
    this.warp = PHYSICS_WARP_MAX;
    this.say(`Time warp held at ${PHYSICS_WARP_MAX}×: ${why}`);
  }

  /** Touching down or colliding ends time warp: at rest it may go far faster, so what was only asked for in the air would set in. */
  realTime() {
    this.warp = Math.min(this.warp, 1);
    this.warpTarget = null;
  }

  warpTo(t: number) {
    if (t <= this.t) return;
    this.warpTarget = t;
    this.warp = warpFor(t - this.t);
  }

  /** The winch's cable for the page: pulling, or lying hooked on a glider that could be pulled up now. */
  private cableSeen(): Pick<Snapshot, "cable" | "line"> {
    const { cable } = this.winch;
    const drum =
      !cable && this.winch.glider && !this.engines.engineLit
        ? this.winch.winchNear()
        : null;
    if (!cable && !drum) return {};
    const hook: Vec3 = [
      0,
      this.massProps().com[1] - this.bottomAt(this.stageIdx),
      Math.sqrt(this.def.area[this.stageIdx] / Math.PI) * 0.9,
    ];
    return cable
      ? { cable: { at: cable.at, pull: cable.pull / this.weight, hook } }
      : { cable: "ready", line: { at: drum!, hook } };
  }

  // ---- Staging, and the pad's controls -----------------------------------------------------------------------------
  stageNext(): Word {
    if (this.mode === "destroyed") return this.no("The ship is destroyed", "");
    if (!this.command.piloted)
      return this.no("Nobody aboard to fly it: it needs crew or a probe core");
    // Pressed again as it starts to roll, it is the same press: the cable takes a moment to pull.
    if (
      this.winch.cable &&
      this.contact.touching &&
      this.t - this.winch.cable.t < 5
    )
      return this.begun("On the cable: here it comes");
    if (this.winch.cable) {
      this.winch.letGo("Off the cable. Turn with {turn}: stay near the runway");
      return { ok: true, why: "Off the cable" };
    }
    const winch =
      this.winch.glider && !this.engines.engineLit
        ? this.winch.winchNear()
        : null;
    if (winch) {
      this.winch.hookOn(winch);
      return { ok: true, why: "On the cable, which pulls it up" };
    }
    if (this.pad?.held) {
      if (this.pad.seq < 0) {
        this.pad.seq = 0;
        this.emit({ type: "countdown" });
        return this.begun("Launch sequence started: T−6 s");
      }
      if (this.pad.seq < 6) return this.begun("Countdown in progress");
      // (else still held after T−0: whatever was staged didn't light an engine)
    }
    return this.fireStage();
  }
  /** What is said of an order that is refused, and of one that leads to a stage or takes its place: whoever waits for the word on it hears it too. */
  private no(why: string, said = why): Word {
    if (said) this.say(said);
    return { ok: false, why };
  }
  private begun(why: string): Word {
    this.say(why);
    return { ok: true, why };
  }

  /** A stage the ship fires by itself, in a burn it was told to fly: it says so, and what the next press does. */
  stageByItself() {
    const k = this.stageIdx;
    this.stageNext();
    if (this.stageIdx > k)
      this.say(
        `Staged by itself. Next: ${this.def.labels[this.stageIdx] ?? "nothing is left"}`,
      );
  }

  /** Fire the next stage now; on the pad this skips the launch sequence (the clamps still hold
   *  until thrust has beaten weight for a moment, and tear the tower arms free if still connected). */
  stageDirect(): Word {
    if (this.mode === "destroyed") return this.no("The ship is destroyed", "");
    if (!this.command.piloted)
      return this.no("Nobody aboard to fly it: it needs crew or a probe core");
    return this.fireStage();
  }

  /** now: the engines of a hot staging are up, and its decoupler lets go. */
  fireStage(now = false): Word {
    if (this.engines.hotAt !== undefined && !now)
      return this.begun("Hot staging: the engines are coming up");
    // Down with a canopy still on it: that goes first, whatever stages are left.
    if (this.grounded && !this.pad && this.chutes.letGo())
      return this.begun("Parachute cut");
    const k = this.stageIdx;
    if (this.docked.dock)
      return this.no("Docked with another agency's ship: undock first");
    if (k >= this.def.nStages)
      return this.no(
        this.winch.glider
          ? "No winch here to pull it up"
          : this.winged && this.engines.engineLit
            ? "The engine is running"
            : "No stages left",
      );
    if (this.wheels.rover) this.input.throttle = this.pilot.throttle = 0; // that was the gas
    const joint = this.def.joints.find(
      (j) => this.attached(j.seg) && this.def.segments[j.seg].detach === k,
    );
    if (joint)
      return this.no(
        `Undock ${joint.name} first: this stage would take it along`,
      );
    const aboard = this.crew.aboard.find(
      (c) => this.def.segments[this.def.parts[c.part].seg].detach === k,
    );
    if (aboard) {
      return this.no(
        this.def.joints.length
          ? "This stage would drop the crew: undock first"
          : `This stage would drop ${aboard.name}: move them to another cabin first`,
      );
    }
    const held = lockedBy("stage");
    if (held) return this.no(held);
    const flying = this.mode !== "landed";
    if (this.engines.staging(k, now, flying, this.t)) {
      // Hot staging: its engines first, with the stage below still on (engineHeat.ts leaves that alone), then the decoupler.
      this.emit({ type: "ignition", stage: k });
      return this.begun("Hot staging: engines first");
    }
    // Dropping parts can move the bottom of the stack up the nose. On the ground that leaves the
    // rest standing on nothing: it falls (staged in the wrong order, it lands on what it dropped).
    const onPad = this.mode === "landed" && !!this.pad;
    this.slow("staging");
    // (before anything moves: what is dropped is cut out of the ship as it was)
    const before = this.def.detaches[k] ? this.save() : undefined;
    delete before?.plugins;
    delete before?.parcels;
    const rise = this.bottomAt(k + 1) - this.bottomAt(k);
    this.r = add(this.r, scale(this.nose, rise));
    if (this.mode === "landed" && this.def.detaches[k] && rise > 0.05) {
      this.mode = "flight";
      this.leaveRest();
      this.pad = null;
      this.say("Stage separated on the ground!");
    }
    const store = this.power.powerCap();
    this.stageTo(this.stageIdx + 1);
    const lights = this.engines.staged(k, now, flying, this.t);
    if (store > 0) this.power.charge *= this.power.powerCap() / store;
    // A newly exposed end starts cool.
    if (this.def.heatTop[k + 1].id !== this.def.heatTop[k].id)
      this.tTop = T_AMBIENT;
    if (this.def.heatBot[k + 1].id !== this.def.heatBot[k].id)
      this.tBot = T_AMBIENT;
    let tangled = 0;
    this.def.chutes.forEach((c, i) => {
      if (
        c.stage === k &&
        attachedAt(this.def, c.seg, this.stageIdx) &&
        isNaN(this.chutes.chuteT[i])
      ) {
        // On the pad it can't fill: it lies in a heap (not fatal; repacked at rest, as any torn one).
        this.chutes.open(i, onPad);
        tangled += +onPad;
      }
    });
    // (a plane that drops nothing has no stages to count)
    const counts = !this.winged || this.def.detaches.some(Boolean);
    this.say(`${counts ? `Stage ${k + 1}: ` : ""}${this.def.labels[k]}`);
    if (tangled) this.say(chuteNote(tangled, k + 1));
    this.chutes.warn();
    this.emit({
      type: "stage",
      stage: k,
      label: this.def.labels[k],
      detaches: this.def.detaches[k],
      ...(before && { save: before }),
    });
    if (lights) this.emit({ type: "ignition", stage: k });
    if (
      this.engines.engs.some(
        (e) => e.stage === k && e.watts && !this.engines.fed(e),
      )
    ) {
      this.say("The electric engine has no power: it gives no thrust");
    }
    for (const m of wontLight(this.def, this.engines.engs, k, this.prop))
      this.say(m);
    if (this.mode === "rails") this.setEpoch();
    return { ok: true, fired: true };
  }

  // ---- One tick: step() (the order is in the class header) ---------------------------------------------------------
  /**
   * No ship to fly: it is gone but someone was outside, or it is a person on their own (world/persons.ts). Time goes on for
   * them; a wreck stays where it fell, and a person's flight is where they are.
   */
  private aftermath(dt: number) {
    const person = isPerson(this.def.parts[0]?.def);
    if (!person) {
      if (this.altitude < MAX_HEIGHT[this.body.id] + 1000) {
        this.r = turnedFor(this.body, this.r, this.t, this.t + dt);
        this.v = surfaceVelocity(this.body, this.r);
      } else
        ({ r: this.r, v: this.v } = propagate(
          this.r,
          this.v,
          dt,
          this.body.mu,
        ));
    }
    this.t += dt;
    this.crew.step(dt);
    this.haze.step(dt);
    this.suitHeat.step(dt, false);
    if (!person) return;
    this.crew.settles(dt, false);
    this.goAsTheyDo();
  }
  /** The flight of a person on their own: their body, place, attitude and mode are its. */
  private goAsTheyDo() {
    const o = this.crew.out[0];
    if (!o) {
      // (they were lost)
      if (this.mode !== "destroyed") {
        this.mode = "destroyed";
        this.emit({ type: "destroyed", reason: this.crew.lostTo });
      }
      return;
    }
    if (o.body !== this.body.id) {
      this.body = BODIES[o.body];
      this.slow("new sphere of influence");
      this.saved = false;
      this.say(`Entering ${this.body.name}'s sphere of influence`);
      this.emit({ type: "soi", body: this.body.id });
    }
    this.r = [...o.r];
    this.v = [...o.v];
    this.q = [...o.q];
    this.w = [...o.w];
    this.lastFelt = 0;
    if (o.mode === "ground" || o.mode === "swim") {
      this.mode = "landed";
      this.pf = [...o.pf];
      this.qpf = qmul(qAtBody(this.body, this.t), o.q);
      this.syncLanded();
    } else if (this.crew.coasting(o)) {
      this.mode = "rails";
      this.setEpoch();
    } else {
      this.mode = "flight";
      // (what they feel is the air's push on them: none, and they are weightless)
      const rel = len(sub(o.v, surfaceVelocity(this.body, o.r)));
      this.lastFelt =
        (density(this.body, this.altitude) * rel * rel * airOn(o.chute)) /
        (2 * kgOfPerson(o));
    }
  }

  /** No step takes someone adrift outside past the edge of the air or down among the mountains, nor anyone's oxygen past a warning: warp stops there, as for the ship. */
  private crewReach(dt: number): number {
    const c = this.crew.reach(dt);
    if (!c) return dt;
    this.warp = 1;
    this.warpTarget = null;
    this.stopped = `${c.why}: time warp stopped`;
    return c.dt;
  }
  /** See ToSim 'limit'. */
  limit: { at: number; stop: boolean } | null = null;
  private limitSaid: object | null = null;
  stopped = ""; // said once the step is done, so nothing in it talks over this
  private readonly warpHeld = new Held();
  private tellHeld() {
    const free =
      this.mode !== "flight" && !(this.mode === "landed" && this.thrusting);
    const burn =
      this.warp > PHYSICS_WARP_MAX &&
      this.mode === "flight" &&
      this.thrusting &&
      !this.crew.busy &&
      !this.meeting.engaged
        ? burnWhy(this.burnView())
        : undefined;
    this.fast = burn === null;
    const why =
      this.warp <= PHYSICS_WARP_MAX
        ? null
        : ((free ? this.crew.holds : null) ??
          (this.holed.length && this.mode === "flight"
            ? "a tank is venting"
            : null) ??
          burn ??
          null);
    const cap = why ? null : this.freeWarp();
    this.warpHeld.tell(this, why ?? cap?.why, cap?.most ?? PHYSICS_WARP_MAX);
  }

  /** A mod's `warpLimit`: warp that is faster comes down. A ship left to itself goes on at its own pace. */
  private keepWarpLimit() {
    const cap = this.modules.watched ? warpMost() : null;
    if (!cap || this.warp <= cap.most) return;
    this.warp = Math.max(...WARP_LEVELS.filter((w) => w <= cap.most));
    if (this.warp <= 1) this.warpTarget = null;
    this.say(cap.why);
  }

  tick(realDt: number) {
    this.step(realDt);
    if (this.stopped) {
      this.say(this.stopped);
      this.stopped = "";
    }
  }
  private step(realDt: number) {
    this.tellHeld();
    if (this.mode === "destroyed") {
      this.meeting.engaged = false;
      this.goUp();
      this.crowd.stop(this.t);
      if (this.crew.out.length)
        this.aftermath(this.crewReach(realDt * this.effWarp));
      return;
    }
    for (const act of this.todo.splice(0)) act();
    if (this.engines.hotAt! <= this.t) this.fireStage(true);
    this.tellHeld(); // (again: staged, or told to do something, it may have changed)
    this.keepWarpLimit();
    let dt = realDt * this.effWarp;
    let arrived = false;
    if (this.warpTarget !== null && this.t + dt >= this.warpTarget) {
      dt = Math.max(0, this.warpTarget - this.t);
      arrived = true;
    }
    const most = this.crewReach(this.power.until(stepNear(this, dt)));
    if (most < dt) {
      dt = most;
      arrived = false;
    }
    const lim = this.limit;
    if (lim && this.t + dt >= lim.at) {
      dt = Math.max(0, lim.at - this.t);
      arrived = false;
      if (lim.stop) {
        this.limit = null;
        this.warp = Math.min(this.warp, 1);
        this.warpTarget = null;
      }
      if (this.limitSaid !== lim) {
        this.limitSaid = lim;
        this.emit({ type: "limit", at: lim.at });
      }
      if (!dt) return;
    }
    if (takeValues()) this.breathing.airAt = this.airflow.soundAt = NaN; // the air may be another now
    // A person on their own: there is no ship to steer, move or wear, and others near stand still.
    if (isPerson(this.def.parts[0]?.def)) {
      this.meeting.engaged = false;
      this.crowd.stop(this.t);
      if (dt > 0) this.aftermath(dt);
      this.arrives(arrived);
      return;
    }
    const late = this.unwell.due(); // an unwell pilot's stick arrives
    if (late) {
      this.pilot = { ...this.pilot, ...late };
      this.input = { ...this.input, ...late };
    }
    if (this.t >= (this.pilot.letGo ?? Infinity)) {
      const free = {
        pitch: 0,
        yaw: 0,
        roll: 0,
        tx: 0,
        ty: 0,
        tz: 0,
        brake: false,
        letGo: undefined,
      };
      this.pilot = { ...this.pilot, ...free };
      this.input = { ...this.input, ...free };
    }
    const wanted = steer(this, wantedControls()); // the values, then what a mod aims for
    if (wanted) this.input = { ...this.pilot, ...wanted };
    else if (this.wasWanted) this.input = { ...this.pilot }; // given back
    this.wasWanted = !!wanted;
    this.climb.look();
    const control = this.command.control;
    if (control !== this.command.wasControl) {
      this.command.wasControl = control;
      this.input = { ...this.pilot };
    }
    if (control === "basic")
      this.input = {
        ...this.input,
        hold: null,
        sas: "off",
        tx: 0,
        ty: 0,
        tz: 0,
      };
    if (control === "full" && !this.command.computer)
      this.input = { ...this.input, hold: null, sas: "off" };
    if (control === "none") {
      this.input = {
        ...this.input,
        pitch: 0,
        yaw: 0,
        roll: 0,
        throttle: 0,
        hold: null,
        sas: "stability",
        tx: 0,
        ty: 0,
        tz: 0,
      };
    }
    if (this.docked.dock) this.docked.holdStill();
    if (this.unmanned) leftAlone(this, dt, !this.wasUnmanned);
    this.wasUnmanned = this.unmanned;
    this.buttons.tick(dt);
    this.joints.weigh();
    let ship: Env | null = null;
    for (const [i, s] of this.mods) {
      if (!this.wear.idleBroken(i) && this.fitted(i)) {
        tickModules(partDef(this.def.parts[i].def), s, dt, () =>
          this.modules.partEnv((ship ??= this.modules.shipEnv()), i, (sound) =>
            this.emit({ type: "partSound", part: i, sound }),
          ),
        );
      }
    }
    this.joints.move(dt);
    this.chutes.autoChutes();
    this.dropCanopies();
    this.breathing.spin(dt);
    const t0 = this.t;
    const { r: was, thrustDv: pushed } = this;
    this.chutes.kick(dt);
    const pointed = this.q;
    this.advance(dt);
    this.chutes.drift(pointed, pushed);
    if (this.winch.cable && this.mode !== "flight") {
      this.winch.letGo(
        (this.mode as FlightMode) === "destroyed" ? "" : "The cable has let go",
      ); // down, or broken up
    }
    this.pumps.pump(this.t - t0);
    this.power.powerStep(t0);
    boilOff(this, this.t - t0);
    this.leaks.step(this.t - t0);
    this.leaks.overpressure(this.stress);
    scorch(this, was);
    this.power.behind = tick(
      this.power.behind,
      this.body,
      this.r,
      this.v,
      this.t - t0,
      (m) => this.say(m),
    );
    this.pumps.fillUp(this.t - t0);
    this.modules.watch();
    this.wear.bend();
    if (this.t > t0) this.tearGrounded(); // not before the first step has touched anything
    if (this.crew.abroad && this.t > t0) this.crew.step(this.t - t0);
    this.haze.step(this.t - t0);
    this.crew.settles(this.t - t0, this.mode === "flight");
    this.suitHeat.step(this.t - t0, true);
    this.arrives(arrived);
  }
  /** At the time warp was asked to: back to 1. */
  private arrives(arrived: boolean) {
    if (arrived && this.t >= this.warpTarget! - 1e-6) {
      this.warpTarget = null;
      this.warp = 1;
    }
  }

  /** The orbit checkpoint: taken the first time the vessel is in a real orbit, and again round each body it reaches. (The others: src/main.ts.) */
  saved = false;
  private orbitCoast = 0;
  private checkOrbit(dt: number) {
    if (this.saved || (this.mode !== "flight" && this.mode !== "rails")) return;
    // In orbit, engines quiet for a few seconds.
    const inOrbit =
      orbiting(this.body, this.r, this.v) && this.thrustNow() === 0;
    this.orbitCoast = inOrbit ? this.orbitCoast + dt : 0;
    if (this.orbitCoast < 3) return;
    this.saved = true;
    this.emit({ type: "checkpoint", save: this.save() });
  }
  // ---- Save and restore --------------------------------------------------------------------------------------------
  // A field that changes how the flight goes on has to be in FlightSave, and so in FIELDS: test/world.test.ts flies a
  // restored copy beside the original and compares them.
  save(): FlightSave {
    return putAside(this.def, this.flownSave(), this.aside);
  }
  /** What the parts that are missing had (vessel/standIn.ts). */
  private aside: Aside | null = null;
  private flownSave(): FlightSave {
    this.power.settle();
    const out: Record<string, unknown> = {};
    for (const [k, how] of LINES) {
      const x = how.save === "none" ? undefined : how.save(this);
      if (x !== undefined || k === "mods") out[k] = x; // (what missing parts had goes in where `mods` stands)
    }
    return out as unknown as FlightSave;
  }
  /**
   * Ahead to time t at once, as far as nobody needs to be asked: its path is known while it coasts or stands.
   * False: not now.
   */
  skipTo(t: number): boolean {
    if (
      (this.mode !== "rails" &&
        this.mode !== "landed" &&
        !this.meeting.drifts) ||
      (this.pad && this.pad.seq >= 0) ||
      this.sea.fresh ||
      (this.meeting.engaged && !this.meeting.drifts) ||
      this.crowd.busy ||
      this.crowd.touching
    ) {
      return false;
    }
    const to = Math.min(t, this.limit?.at ?? Infinity);
    if (to <= this.t) return false;
    this.sea.rest();
    const s = this.save();
    const track = s.mode === "rails" ? trackOf(s) : null;
    if (track && to >= (track.stop ?? track.until)) return false;
    const { limit, message, messageId, warp, doubt } = this;
    this.restore(carryOn(s, track, to), "");
    this.limit = limit;
    this.message = message;
    this.messageId = messageId;
    this.warp = warp;
    this.doubt = doubt;
    return true;
  }
  /** The ship as it is, at once somewhere else, at time t: in orbit, or stood on the ground. */
  teleport(to: InOrbit | OnGround, t: number) {
    const was = this.save();
    const s = t > was.t ? carryOn(was, null, t) : was;
    const B = BODIES[to.body];
    let r: Vec3, v: Vec3, q: Quat;
    if ("ground" in to) {
      r = scale(atWorld(B, s.t, to.ground), B.radius);
      v = surfaceVelocity(B, r);
      q = s.q;
    } else {
      [r, v] = [to.r, to.v];
      const ahead = norm(v);
      const right = norm(cross(ahead, scale(norm(r), -1)));
      q = qFromBasis(right, ahead, cross(right, ahead)); // nose prograde, screen-up = radial out
    }
    this.restore(
      {
        ...s,
        body: to.body,
        r,
        v,
        q,
        w: [0, 0, 0],
        mode: "rails",
        pf: undefined,
        qpf: undefined,
        float: undefined,
        pad: null,
        throttle: 0,
      },
      "",
    );
    if ("ground" in to) this.standing.setDown(to.ground);
  }
  /** Back to a saved moment: a fresh Flight of the same craft, carrying on as if it had never stopped. */
  restore(saved: FlightSave, say: string) {
    const s = mended(saved);
    this.reset("pad", s.t);
    for (const [, how] of LINES)
      if (typeof how.restore === "function") how.restore(this, s);
    // (a tank that is gone holds none)
    this.prop = this.prop.map((kg, j) =>
      Math.min(kg, this.tanks.room(this.def, j)),
    );
    this.rcsProp = Math.min(this.rcsProp, this.rcs.rcsCap());
    this.joints.start();
    this.alarms.reset();
    for (const i of s.leaks?.fuel ?? [])
      this.alarms.known("leak", `leak:fuel:${i[0]}`, this.leaks.named(i[0]));
    if (this.leaks.cabinLeaking)
      this.alarms.known("air", "leak:cabin", "Cabin leak");
    for (const [key, text] of this.suitHeat.restore())
      this.alarms.known("heat", key, text);
    if (s.mode === "landed") this.syncLanded();
    this.setEpoch();
    this.mpStage = -1;
    this.command.wasControl = this.command.control;
    for (const e of this.engines.engs) {
      if (
        this.engines.litOn(e) &&
        this.engines.fed(e) &&
        (!e.air || this.breathing.breath(e) > 0)
      )
        this.breathing.spun.set(e.part, this.engines.asked(e)); // it was running: no waiting for it
    }
    this.takeAside(s);
    this.doubt = 0;
    if (say) this.say(say);
  }
  /** Set what the missing parts had aside, and fly without it. */
  private takeAside(s: FlightSave) {
    const rcs = this.rcs.rcsCap();
    const power = this.power.powerCap();
    const bins = this.pumps.bins();
    this.aside = takeAside(this.def, s, { rcs, power, bins });
    if (!this.aside) return;
    this.rcsProp = Math.min(this.rcsProp, rcs);
    this.power.charge = Math.min(this.power.charge, power);
    for (const [id, kg] of Object.entries(this.aside.stores ?? {}))
      this.stores[id] -= kg;
  }
  /**
   * Just loaded, and at rest: it may have been saved with nothing under it (its ground or its parts have changed since),
   * and then is set down on the ground. Looked at some ticks from now, once what else it may stand on is here and known.
   */
  mayHang() {
    if (this.mode === "landed") this.doubt = 300;
  }
  doubt = 0;
  /** The points it can touch the ground with, as its gear and folding wheels are now. */
  outline() {
    return outline(
      this.def,
      this.stageIdx,
      this.gear,
      (i) => this.wheels.holds(i),
      this.wheels.open,
      this.wheels.driving.flat,
      (i) => this.mods.get(i)?.level?.ext,
    );
  }
  /** Has this ship levelling feet at all? Asked once for each ship: most have none, and the step costs them nothing. */
  private levels: { def: Flight["def"]; any: boolean } | null = null;
  /** Levelling feet go out to the ground on the way down, until the ship has touched. */
  private levelFeetDown(h: number) {
    if (this.levels?.def !== this.def)
      this.levels = {
        def: this.def,
        any: this.def.parts.some((p) => partDef(p.def).feet),
      };
    if (!this.levels.any) return;
    if (this.meeting.touched || !(this.contact.clear < LEVEL_FROM)) return;
    const mp = this.massProps();
    const moved = levelLegs(
      this.def.parts,
      this.mods,
      (i) => this.fitted(i),
      this.gear,
      this.body,
      this.t,
      this.rigid(mp),
      mp.com,
      h,
    );
    if (moved) this.meeting.shaped = ""; // nearGround takes its outline again
  }
  private setDown() {
    const mp = this.massProps();
    this.contact.shape(this.outline(), mp.com);
    this.meeting.shaped = "";
    this.contact.look(
      this.body,
      this.t,
      this.meeting.me(mp, this.rigid(mp), true),
      mp.com,
    );
    const gap = this.contact.clear;
    const com = this.rigid(mp).com;
    // Another ship, a relic or a roof, which it may stand on.
    const held =
      !!this.crowd.solidAt(
        com,
        this.contact.reach + 0.5,
        this.body.id,
        this.t,
      ) ||
      this.crowd.statics.holds(
        this.body,
        this.t,
        this.meeting.me(mp, this.rigid(mp), false),
      );
    this.contact.leave();
    if (!(gap > 0.15 && gap < Infinity) || held) return;
    this.pf = scale(this.pf, 1 - (gap - 0.05) / len(this.pf));
    this.syncLanded();
    this.mode = "flight";
    this.leaveRest();
    this.meeting.quiet = true; // it finds its feet
  }

  // ---- One advance: which mode flies dt, and when the mode changes -------------------------------------------------
  /** On by dt: alone as far as that goes, with the others from where one comes within reach. */
  private advance(dt: number) {
    this.meeting.engaged = false;
    // Debris never holds warp back: past what is stepped, loose pieces are pictures.
    if (this.warp > PHYSICS_WARP_MAX && this.crowd.loose.count)
      this.crowd.loose.hurry();
    const free = this.meeting.meets(dt);
    if (free > 1e-3) this.advanceBy(Math.min(free, dt));
    if (free >= dt || this.mode === "destroyed") return;
    this.meeting.engaged = true;
    // (debris in the air, awake because the ship can't warp yet, leaves what was asked for)
    if (
      (this.warp > PHYSICS_WARP_MAX || this.warpTarget !== null) &&
      !this.crowd.debrisOnly
    ) {
      this.warp = 1;
      this.warpTarget = null;
      this.stopped = "Something is close: time warp stopped";
    }
    this.advanceBy(Math.min(dt - Math.max(0, free), PHYSICS_WARP_MAX / 10));
  }
  private advanceBy(dt: number) {
    // (flown in small steps it goes on step by step below)
    if (this.mode !== "flight") this.wear.ripple(dt);
    this.checkOrbit(dt);
    eatParts(this, dt);
    if (this.docked.dock) return this.docked.coastDocked(dt);
    if (this.meeting.engaged && this.mode === "rails") {
      this.mode = "flight";
      this.meeting.quiet = true;
    }
    if (this.meeting.engaged && this.mode === "landed" && !this.pad?.held) {
      const mp = this.massProps();
      const me = this.meeting.me(mp, this.rigid(mp), true);
      this.contact.shape(this.outline(), mp.com);
      this.meeting.shaped = "";
      this.contact.look(this.body, this.t, me, mp.com);
      if (
        this.crowd.disturbs(
          this.body.id,
          this.t,
          dt,
          me,
          this.contact.clear > 0.3 && !this.afloat(),
        )
      ) {
        this.mode = "flight";
        this.leaveRest();
        this.meeting.quiet = true;
      }
      this.contact.leave();
    }
    if (
      this.doubt > 0 &&
      this.mode === "landed" &&
      !--this.doubt &&
      !this.pad &&
      !this.afloat()
    )
      this.setDown();
    if (this.mode === "landed") {
      this.engines.updateHold(dt);
      if (this.pad) this.launch.padSequence(dt);
      if (
        (this.launch.pushesOff() ||
          this.setsOff() ||
          this.modules.lifts() ||
          (!this.pad && this.wheels.moving) ||
          this.getUp.wakes(this, () => this.faller())) &&
        !this.pad?.held
      ) {
        this.mode = "flight";
        this.leaveRest();
        this.meeting.quiet = !this.launch.pushesOff();
        if (this.launch.liftoffAccel() > 0 || this.modules.lifts()) {
          this.say("Liftoff!");
          this.emit({ type: "liftoff" });
        }
        this.pad = null;
        this.clearAlarm("heat:pad");
      } else {
        this.t += dt;
        this.sea.step(dt);
        this.syncLanded();
        this.wheels.driving.standing(dt, this.wheels.pedals().steer);
        this.attitude.flapAt = this.airflow.setFlaps(dt);
        this.reentry.rest(dt);
        this.launch.padHeating(dt);
        this.engineHeat.step(dt, 0); // (standing, with an engine running: what is in its flame burns here too)
        if (this.meeting.engaged) this.docked.others(dt);
        return;
      }
    }

    if (this.mode === "rails") {
      this.engines.updateHold(dt);
      this.reentry.rest(dt);
      const sped = this.effWarp > PHYSICS_WARP_MAX;
      const on = this.railsOk() && this.railsAdvance(dt);
      if (sped) this.attitude.keepWay(dt); // (a step that ends at the air too)
      if (on) {
        this.engineHeat.step(dt, 0); // (coasting beside another player's ship that burns: its flame reaches here too)
        if (!sped) {
          this.attitude.flapAt = this.airflow.setFlaps(dt);
          this.airflow.blow();
          this.attitude.updateAttitude(dt);
        }
        return;
      }
      this.mode = "flight";
      return;
    }

    // Powered / atmospheric / low flight: RK4 with fixed substeps.
    for (let left = dt; left > 1e-9 && this.mode === "flight";) {
      const near = this.nearGround();
      const most =
        near || this.meeting.engaged
          ? GROUND_STEP
          : this.fast
            ? burnStep(this.effWarp)
            : this.stride;
      let h = left / Math.max(1, Math.ceil(left / most - 1e-6));
      h = this.engines.toCut(h, () => (this.fast ? burnRate(this.draws()) : 0));
      left -= h;
      this.levelFeetDown(h);
      this.engines.updateHold(h);
      this.attitude.flapAt = this.airflow.setFlaps(h);
      this.airflow.blow();
      this.airflow.feltJolt = feels(
        this.airflow.feltJolt,
        this.airflow.jolt,
        h,
      );
      if (this.fast && !near) this.attitude.slew(h);
      else this.attitude.updateAttitude(h, near);
      if (this.crowd.domes.list.length) this.domed(h);
      this.integrate(h, near);
      // (engines heat what is in their flame on the ground too: a ship that lands or lifts beside another)
      this.engineHeat.step(h);
      if ((near || this.meeting.engaged) && this.mode !== "flight") return;
      const carry = !near && this.modules.pushes()?.carry;
      if (carry) this.carried(carry, h);
      this.reentry.step(h);
      this.t += h;
      this.wear.ripple(h);
      const nb = nextSoi(this.body, this.t, this.r);
      if (nb) this.switchBody(nb);
      if (near) this.settle(h);
      else this.checkWater();
      if (!this.meeting.engaged) {
        this.crowd.touching = this.crowd.bears = false;
        this.crowd.holds = [];
      }
    }
    if (this.mode === "flight" && this.railsOk()) {
      this.mode = "rails";
      this.setEpoch();
    }
  }

  /** A warp field carries the ship for h s (c: m/s, its own axes): where it is changes, how fast it goes does not. Slower the nearer its body, so it comes up to one and never into it, and not at all below where orbits hold. */
  private carried(c: Vec3, h: number) {
    const want = len(c);
    const most = (this.altitude - this.body.railsFloor) * CARRY_NEAR;
    if (!(want > 0) || !(most > 0)) return;
    const d = Math.min(
      Math.min(want, most) * h,
      CARRY_STEP * nearestChild(this.body, this.t, this.r),
    );
    this.r = add(this.r, scale(qRotate(this.q, c), d / want));
  }

  /** Held off by the shield over another agency's base. */
  private domed(h: number) {
    const mp = this.massProps();
    const b = this.rigid(mp);
    const radius = radiusOf(
      this.hulls,
      mp.com,
      stillOn(this.def, this.stageIdx, this.lost),
    );
    const met = this.crowd.domes.meet(
      this.body,
      this.t,
      h,
      b.com,
      radius,
      this.v,
    );
    this.v = met.v;
    this.crowd.bounced += met.thrown;
  }
  // ---- Docked to another agency's ship (vessel/moor.ts) --------------------------------------------------------

  // ---- Handed over between the two (src/vessel/cargo.ts) -----------------------------------------------------------

  // ---- Docked, each step: nobody steers, and it coasts on the shared orbit -----------------------------------------

  // ---- At rest with another ship near ------------------------------------------------------------------------------

  // ---- On rails: along the orbit, to the next body, back to physics at the floor -----------------------------------
  /** Move r/v into the frame of the body whose SOI we just crossed into. */
  private switchBody(to: Body) {
    ({ r: this.r, v: this.v } = reframe(this.body, to, this.t, this.r, this.v));
    this.body = to;
    this.slow("new sphere of influence");
    this.saved = false;
    this.orbitCoast = 0;
    this.say(`Entering ${this.body.name}'s sphere of influence`);
    this.emit({ type: "soi", body: this.body.id });
  }

  /**
   * Advance along the Kepler orbit. When the orbit can dip below the rails floor
   * (atmosphere or low terrain) or cross an SOI boundary, step in chunks and
   * bisect to the exact crossing, so high warp never skips past an event.
   * Returns false if it stopped at the floor (physics takes over).
   */
  railsAdvance(dt: number): boolean {
    const end = this.t + dt;
    while (this.t < end) {
      const B = this.body;
      const mu = B.mu;
      const at = (time: number) =>
        propagate(this.epochR, this.epochV, time - this.epochT, mu);
      const el = elements(this.epochR, this.epochV, mu);
      const floorR = B.radius + B.railsFloor;
      const dips = el.periapsis < floorR;
      const soi = mayChangeSoi(B, el.periapsis, el.apoapsis);
      let chunk = end - this.t;
      if (dips) chunk = FLOOR_CHUNK;
      else if (soi) {
        // Skip ahead while clear of every SOI boundary; sample finely inside a band (see soiGuard).
        const vmax = Math.sqrt(
          mu * Math.max(0, 2 / Math.max(el.periapsis, 1) - 1 / el.a),
        );
        const g = soiGuard(B, this.r, len(this.v), vmax);
        chunk = g.inBand
          ? Math.max(0.5, Math.min(SOI_CHUNK, g.step))
          : Math.max(1, g.safe * 0.9);
      }
      const t1 = Math.min(end, this.t + chunk);
      const s1 = at(t1);
      const put = (x: { r: Vec3; v: Vec3 }) => {
        this.r = fromOrbit(x.r, this.docked.dock ?? undefined);
        this.v = x.v;
      };

      const bisect = (hit: (time: number) => boolean) => {
        let lo = this.t;
        let hi = t1;
        for (let i = 0; i < 50 && hi - lo > 1e-4; i++) {
          const mid = (lo + hi) / 2;
          if (hit(mid)) hi = mid;
          else lo = mid;
        }
        this.t = hi;
        put(at(hi));
      };

      if (dips && len(s1.r) <= floorR) {
        bisect((time) => len(at(time).r) <= floorR);
        if (this.warp > PHYSICS_WARP_MAX || this.warpTarget !== null) {
          this.warp = 1;
          this.warpTarget = null;
          this.say(
            B.atmosphere
              ? "Entering atmosphere: time warp stopped"
              : "Approaching surface: time warp stopped",
          );
        }
        return false;
      }
      if (soi && nextSoi(B, t1, s1.r)) {
        bisect((time) => nextSoi(B, time, at(time).r) !== null);
        const to = nextSoi(
          B,
          this.t,
          orbitPoint(this.r, this.docked.dock ?? undefined),
        );
        if (to) this.switchBody(to);
        this.setEpoch();
        // (from here its new path says how fast: the rest of a long tick could take it through a moon's reach and out again)
        if (this.warp > PHYSICS_WARP_MAX) return true;
        continue;
      }
      this.t = t1;
      put(s1);
    }
    return true;
  }

  private railsOk() {
    return (
      this.altitude > this.body.railsFloor &&
      !this.thrusting &&
      !this.rcs.rcsTranslating &&
      !this.modules.pushes() &&
      !this.meeting.engaged &&
      !this.holed.length
    );
  }
  /**
   * Another page runs this ship, and this one runs ahead of it (src/online/rideAlong.ts): moved by part of how far it is
   * off that one: dr m, dv m/s, the turn R about the world's axes, dw rad/s in its own. Never on the ground or docked (worker.ts).
   */
  nudge(dr: Vec3, dv: Vec3, R: Quat, dw: Vec3) {
    this.r = add(this.r, dr);
    this.v = add(this.v, dv);
    this.q = qNorm(qmul(R, this.q));
    this.w = add(this.w, dw);
    this.setEpoch(); // (on rails it goes on from there; otherwise it isn't used)
  }
  setEpoch() {
    this.epochR = [...orbitPoint(this.r, this.docked.dock ?? undefined)];
    this.epochV = [...this.v];
    this.epochT = this.t;
  }
  // ---- Landed: the pad's countdown, leaving the ground, and r, v, q from pf, qpf -----------------------------------

  syncLanded() {
    this.r = this.breathing.worldOf(this.pf);
    this.v = surfaceVelocity(this.body, this.r);
    this.v = add(this.v, this.breathing.worldOf(this.sea.sway()));
    this.q = qmul(qAtWorld(this.body, this.t), this.qpf);
    this.w = [0, 0, 0];
  }
  // ---- In flight: gravity and drag, parachutes, leaks, and one integration step ------------------------------------
  private accel(r: Vec3, v: Vec3, mass: number, thrust: Vec3): Vec3 {
    const B = this.body;
    const r2 = dot(r, r);
    const rm = Math.sqrt(r2);
    let a = scale(r, -B.mu / (r2 * rm));
    const height = rm - B.radius;
    const rho = this.breathing.air(height);
    if (rho > 0) {
      const still = this.airflow.throughAir(r, v);
      const vrel = this.airflow.gust ? sub(still, this.airflow.gust.v) : still;
      const s = len(vrel);
      const hull = this.airflow.hull;
      const chutes = this.chutes.chuteArea();
      const all = hull.cd * hull.area * factor("drag") + chutes;
      // side on it isn't its end that meets the air: that part is in airLoads
      const on = s > 1 && !this.wheels.rover ? dot(this.nose, vrel) / s : 1;
      const end = Math.max(on, -on * hull.back);
      const air = { rho, sound: this.airflow.sound() };
      const bare = Math.max(0, all - chutes) * end;
      const drag =
        dragOf(B, height, s, bare, hull.wave, air) +
        dragOf(B, height, s, Math.min(all, chutes), null, air);
      a = add(a, scale(vrel, -drag / mass));
    }
    return add(a, scale(thrust, 1 / mass));
  }

  /** Snapshot.faults, cabin and leaking from the leaks, the haze and its fumes, and the alarms. */
  private leakView() {
    const faults = [...this.leaks.faults(), ...this.haze.faults()];
    const cabin = this.leaks.cabinAir();
    return {
      ...(faults.length ? { faults } : {}),
      ...(cabin ? { cabin } : {}),
      ...this.leaks.view(),
      ...this.haze.view(),
      ...this.unwell.view(),
      ...this.alarms.snap(),
    };
  }
  /** Tanks with a hole in them and something still to come out of it. */
  private get holed(): number[] {
    if (!this.broken.size) return NONE_HOLED; // (asked every step of the rails: nothing to make then)
    return [...this.broken].filter(
      (i) =>
        this.fitted(i) &&
        partDef(this.def.parts[i].def).prop > 0 &&
        this.prop[this.def.parts[i].pool] > 0,
    );
  }
  private hissed = 0;
  /** h s of what comes out of them: the propellant goes, the ship is pushed and turned. The push, world axes, N. */
  private vent(h: number): Vec3 {
    let F: Vec3 = [0, 0, 0];
    const holes = this.holed;
    const valves = valvesOpen(
      this.def,
      this.prop,
      this.broken,
      this.mods,
      this.input,
      this.rcsOn,
      this.power.dead,
      (i: number) => this.fitted(i),
    );
    if (holes.length + valves.length === 0) return F;
    const mp = this.massProps();
    const gone = letOut(valves, this.def, this.prop, mp.com, mp.I, this.w, h);
    F = add(F, qRotate(this.q, gone.push));
    this.w = gone.w;
    for (const i of holes) {
      const p = this.def.parts[i];
      const d = partDef(p.def);
      const rate = leakRate(d.prop);
      const a = i * 2.4;
      this.prop[p.pool] = Math.max(0, this.prop[p.pool] - rate * h);
      const out = orient(p, [Math.cos(a), 0, Math.sin(a)]);
      const at = add(
        add(p.pos, orient(p, [0, d.h / 2, 0])),
        scale(out, Math.max(d.rTop, d.rBot)),
      );
      const push = scale(out, -rate * LEAK_PUSH);
      const turn = cross(sub(at, mp.com), push);
      F = add(F, qRotate(this.q, push));
      this.w = [
        this.w[0] + (turn[0] / mp.I[0]) * h,
        this.w[1] + (turn[1] / mp.I[1]) * h,
        this.w[2] + (turn[2] / mp.I[2]) * h,
      ];
      if (this.t - this.hissed > 0.08) {
        this.crowd.vented(
          add(this.rigid(mp).com, qRotate(this.q, sub(at, mp.com))),
          qRotate(this.q, out),
        );
      }
    }
    if (this.t - this.hissed > 0.08) {
      this.hissed = this.t;
      showJets(this.crowd, gone.jets, this.rigid(mp).com, mp.com, this.q);
    }
    return F;
  }
  private integrate(h: number, near = false) {
    const mass = this.mass;
    let thrust = this.thrustForce();
    // RCS translation: body-axis thrust from the pods, burning monopropellant.
    const F = this.rcs.rcsTranslating ? this.rcs.rcsF : 0;
    if (F > 0) {
      const i = this.input;
      const t = ([i.tx ?? 0, i.ty ?? 0, i.tz ?? 0] as Vec3).map((x, a) =>
        x ? x * this.rcs.rcsPush(a, Math.sign(x)) : 0,
      ) as Vec3;
      thrust = add(thrust, qRotate(this.q, t));
      this.rcs.rcsBurn(Math.abs(t[0]) + Math.abs(t[1]) + Math.abs(t[2]), h);
    }
    thrust = add(thrust, this.vent(h));
    const felt = thrust;
    const { r: r0, v: v0 } = this;
    const { air, q: lay } = this.airflow.loads;
    if (air) {
      // held for the whole step, so on something very light it can't do more than stop it
      let push = add(air.F, this.attitude.flapF);
      if (this.airflow.jolt) push = add(push, this.airflow.jolt.F);
      this.airflow.airF = push;
      const most =
        (0.5 *
          mass *
          len(sub(this.airflow.overAir(), this.airflow.gust?.v ?? [0, 0, 0]))) /
        h;
      const F = len(push);
      thrust = add(
        thrust,
        qRotate(lay, F > most ? scale(push, most / F) : push),
      );
    }
    if (this.winch.cable) thrust = add(thrust, this.winch.cableForce());
    const pushed = this.modules.pushes();
    if (pushed) thrust = add(thrust, qRotate(this.q, pushed.F));
    const dm = this.fast ? burnRate(this.draws()) : 0; // the mass it burns, kg/s: thrust per kg grows through a long step
    if (near || this.meeting.engaged) {
      if (!this.press(h, mass, thrust, near)) return;
    } else {
      const { r, v } = this;
      const k1v = this.accel(r, v, mass, thrust);
      const k1r = v;
      const r2 = add(r, scale(k1r, h / 2));
      const v2 = add(v, scale(k1v, h / 2));
      const k2v = this.accel(r2, v2, mass - (dm * h) / 2, thrust);
      const k2r = v2;
      const r3 = add(r, scale(k2r, h / 2));
      const v3 = add(v, scale(k2v, h / 2));
      const k3v = this.accel(r3, v3, mass - (dm * h) / 2, thrust);
      const k3r = v3;
      const r4 = add(r, scale(k3r, h));
      const v4 = add(v, scale(k3v, h));
      const k4v = this.accel(r4, v4, mass - dm * h, thrust);
      const k4r = v4;
      const sum = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) =>
        add(add(a, scale(b, 2)), add(scale(c, 2), d));
      this.r = add(r, scale(sum(k1r, k2r, k3r, k4r), h / 6));
      this.v = add(v, scale(sum(k1v, k2v, k3v, k4v), h / 6));
    }
    this.thrustDv = add(this.thrustDv, scale(felt, h / (mass - (dm * h) / 2)));
    // (by how the flight really went: thrust, air, wings and ground all at once)
    this.lastFelt = len(
      add(
        scale(sub(this.v, v0), 1 / h),
        scale(r0, this.body.mu / len(r0) ** 3),
      ),
    );
    this.wear.underG(h, this.lastFelt, !near && !this.meeting.engaged);

    // Parachutes tear if the load (dynamic pressure × open fraction) passes their limit.
    const rho = this.breathing.air();
    if (rho > 0) {
      const vrel = this.airflow.overAir();
      const q = 0.5 * rho * dot(vrel, vrel);
      this.def.chutes.forEach((c, i) => {
        if (
          q * this.chutes.load(i) >
          numberOr("chuteLimit", c.maxQ, this.def.parts[c.part].def)
        ) {
          this.chutes.tornOff(i, q);
          this.emit({ type: "chuteTorn" });
        }
      });
    }
    this.tanks.tick(h, this.def, this.prop, this);
    for (const e of this.engines.engs) {
      if (!this.engines.burning(e) || !burns(e)) continue;
      const throttle = this.engines.throttleOf(e);
      const flow =
        drawn(
          e,
          engineMdot(e) *
            throttle *
            this.breathing.share(e) *
            (e.air ? this.breathing.breath(e) : 1),
        ) * factor("fuelFlow", this.def.parts[e.part].def);
      if (e.ship) {
        if (e.ship === "mono")
          this.rcsProp = Math.max(0, this.rcsProp - flow * h);
        else useStore(this.stores, e.ship, flow * h);
        continue;
      }
      const dry = this.tanks.burn(
        this.def,
        e,
        this.stageIdx,
        this.prop,
        flow * h,
      );
      for (const j of this.engines.burnouts(e, dry)) {
        const name = this.def.segments[this.def.pools[j].seg].name;
        this.say(`${name} burnout`);
        this.emit({ type: "burnout", segment: name });
      }
    }
  }

  // ---- The ground: where it is, one step in touch with it (press), coming to rest (settle), water ------------------
  /** Ground under planet-fixed direction d: radius and outward normal (planet-fixed). Oceans are flat at sea level. */

  /** Off a rest, with the ground still under it. */
  leaveRest() {
    this.meeting.touched = { t: this.t, calm: 0, told: true }; // (it was down already)
    this.meeting.off = 0;
    this.meeting.quiet = false;
    this.sea.leave();
  }
  /** Its outline and where the ground is under it. False: too far up, or over water, for the ground to matter in the next step. */
  private nearGround(): boolean {
    const B = this.body;
    const rl = len(this.r);
    const C = this.contact;
    const far = () => {
      C.leave();
      this.meeting.legsIn = {};
      if (this.meeting.touched) this.meeting.touched = null;
      return false;
    };
    this.airflow.over = Infinity;
    if (rl > B.radius + MAX_HEIGHT[B.id] + 500) return far();
    const folding = (this.wheels.driving.wheels?.list ?? []).map((w) =>
      w.tire.fold ? Math.round(this.wheels.open(w.part) * 20) : "",
    );
    const key = `${this.stageIdx} ${this.lost.size} ${this.broken.size} ${this.gear} ${folding.join()}`;
    const mp = this.massProps();
    if (key !== this.meeting.shaped) {
      this.meeting.shaped = key;
      C.shape(this.outline(), mp.com);
    }
    const b = this.rigid(mp);
    const d = norm(atBody(B, this.t, b.com));
    const v = len(sub(this.v, surfaceVelocity(B, this.r)));
    const h = groundHeight(B.id, d, B.radius);
    this.airflow.over = len(b.com) - B.radius - (B.ocean ? Math.max(0, h) : h);
    if (
      len(b.com) - B.radius - h > 3 * C.reach + 10 + v * 0.1 &&
      !this.crowd.touching
    )
      return far(); // (standing on a tall ship is still standing)
    if (B.ocean && h <= 0 && groundAt(this.body, d).water) return far();
    C.look(B, this.t, b, mp.com);
    return (
      C.clear < 1 + v * 0.05 || !!this.meeting.touched || this.crowd.touching
    );
  }
  /** It as the contact solver sees it. r is the bottom of the stack; what moves freely is its center of mass. */
  rigid(mp: MassProps): Rigid {
    const c: Vec3 = [
      mp.com[0],
      mp.com[1] - this.bottomAt(this.stageIdx),
      mp.com[2],
    ];
    return {
      com: add(this.r, qRotate(this.q, c)),
      v: this.v,
      w: qRotate(this.q, this.w),
      q: this.q,
      m: mp.m,
      I: mp.I,
    };
  }
  /** One step near the ground, or near other ships. force: all but gravity and drag, N. near: the ground can be met. False: it broke. */
  private press(h: number, mass: number, force: Vec3, near: boolean): boolean {
    const B = this.body;
    const mp = this.massProps();
    const b = this.rigid(mp);
    b.m = mass;
    const a0 = this.accel(this.r, this.v, mass, force);
    b.v = add(this.v, scale(a0, h));
    this.wear.landing(b, mp.com);
    const ride = this.wheels.driving;
    const rl = len(b.com);
    if (!near) this.contact.leave();
    const under = norm(atBody(B, this.t, b.com));
    const site = near && ride.wheels && siteOn(B.id, under, B.radius);
    const [, y, z] = site ? toPad(site, scale(under, B.radius)) : [0, 0, 0];
    const { grip, roll } = surfaceAt(site ? site.strips : [], y, z);
    const drives = near
      ? ride.plan(
          h,
          b,
          mp.com,
          sub(b.v, surfaceVelocity(B, b.com)),
          scale(b.com, -B.mu / (rl * rl * rl)),
          this.wheels.pedals(),
          (i) => this.wheels.rolls(i),
          this.contact,
          HOLDS[this.airflow.weather] * grip,
          roll,
        )
      : null;
    const met: Met = (point, into, along, n, falls, strut) => {
      // Its legs' dampers, or the canopy it still hangs from, which only then comes down.
      if (
        into > 0.1 &&
        ((point.leg && this.input.sas !== "off") ||
          (!this.meeting.touched && this.chutes.chuteArea() > 0))
      )
        this.meeting.steady = STEADY_S;
      return this.wear.met(point, into, along, n, falls, strut);
    };
    const turning = (2 * Math.PI) / B.rotationPeriod;
    this.contact.edge = this.crew.edge;
    if (this.meeting.engaged) {
      const ground = near
        ? this.contact.begin(B, this.t, b, mp.com, turning, h, drives, met)
        : null;
      if (near && !ground) return false;
      if (
        !this.crowd.step(
          h,
          B,
          this.t,
          this.meeting.me(mp, b, !!this.pad?.held),
          ground,
          this.meeting.struck,
        )
      )
        return false;
    } else if (
      !this.contact.step(B, this.t, b, mp.com, turning, h, drives, met)
    )
      return false;
    this.meeting.legsIn = this.contact.pressed();
    const hit = this.wear.hardest;
    if (near) ride.after(h, b, mp.com, this.contact);
    // A pod's skin takes the blow up, spin and all, and gives a little of it back as a bounce.
    if (this.survival && hit > BOUNCES) {
      b.v = add(
        surfaceVelocity(B, b.com),
        scale(norm(b.com), Math.min(MOST_BOUNCE, hit * 0.03)),
      );
      b.w = spinVec(B);
    }
    if (near && (this.contact.touching || this.crowd.touching)) {
      const on = (this.meeting.touched ??= { t: this.t, calm: 0 });
      // A wall run into is no landing: the ground, or something that bears it up.
      if (!on.told && (this.contact.touching || this.crowd.bears)) {
        on.told = true;
        if (!this.meeting.quiet) {
          this.realTime();
          if (!this.wear.said && !this.wear.leading)
            this.say(`Touchdown on ${B.name} at ${hit.toFixed(1)} m/s`);
          this.emit({ type: "touchdown", speed: hit, water: false });
        }
      }
      this.meeting.off = 0;
    } else this.meeting.off += h;
    if (this.contact.touching || this.contact.clear > 1)
      this.meeting.quiet = false;
    // One foot down before the others would throw it over; a slope too steep to stand on still does.
    if (this.meeting.steady > 0) {
      this.meeting.steady -= h;
      const turn = spinVec(B);
      b.w = add(turn, scale(sub(b.w, turn), Math.exp(-STEADY * h)));
    }
    this.v = b.v;
    this.q = b.q;
    this.w = qRotate([-b.q[0], -b.q[1], -b.q[2], b.q[3]], b.w);
    this.attitude.wPrev = [...this.w];
    this.r = sub(
      b.com,
      qRotate(b.q, [
        mp.com[0],
        mp.com[1] - this.bottomAt(this.stageIdx),
        mp.com[2],
      ]),
    );
    // free of the ground and of the others: a symmetric step, as the exact orbits of sleeping ships are (verlet.ts)
    mend(a0, (r, v) => this.accel(r, v, mass, force), this, h, [
      this.contact,
      this.crowd,
    ]);
    this.wear.landed();
    if (near && this.contact.touching) {
      this.wear.rolls(Math.abs(ride.speed), b, mp.com, this.contact);
      this.wear.scrape(b.com, this.contact);
    }
    return true;
  }
  /**
   * Back in the air, or come to rest? At rest it is 'landed': its place and attitude kept in the turning planet's frame, at
   * no cost, at any warp. Every ship ends there: one that only creeps is stopped in the end.
   */
  private settle(h: number) {
    const on = this.meeting.touched;
    if (!on) return;
    if (this.meeting.off > 2 && this.contact.clear > 1) {
      this.meeting.touched = null;
      return;
    }
    const B = this.body;
    const i = this.input;
    const weight = B.mu / dot(this.r, this.r);
    const slow = Math.max(0.03, Math.sqrt(weight / G0));
    const b = this.rigid(this.massProps());
    const turn = spinVec(B);
    const moves =
      len(sub(b.v, surfaceVelocity(B, b.com))) +
      len(sub(b.w, turn)) * this.contact.reach;
    const late = Math.max(0, Math.min(3, (this.t - on.t - 60) / 60)); // minutes past the first
    const still =
      (this.contact.touching || this.crowd.touching) &&
      !this.launch.pushesOff() &&
      !this.setsOff() &&
      !this.joints.moving &&
      !this.rcs.rcsTranslating &&
      !i.pitch &&
      (!i.yaw || this.wheels.rover) &&
      !i.roll &&
      (this.contact.stands(
        b,
        this.massProps().com,
        scale(b.com, -1),
        this.crowd.holds,
      )
        ? moves < 0.04 * slow * (1 + late)
        : // On another ship or a relic the points it bears on come and go from step to step: three of them and next to still will do.
          (this.crowd.holds.length > 2 && moves < 0.02 * slow) ||
          (late > 2 && moves < 0.01 * slow));
    on.calm = still ? on.calm + h : 0;
    if (on.calm < 1) return;
    this.pf = this.breathing.fixedOf();
    this.qpf = qmul(qAtBody(B, this.t), this.q);
    // (a pod or probe without feet, down under its parachute, has landed as it was meant to)
    const feet = this.wheels.driving.wheels ?? this.def.legs[this.stageIdx];
    if (feet || !this.chutes.chuteT.some((t) => t > TANGLED))
      this.getUp.rests(this, this.faller(), (news) => this.say(news));
    this.mode = "landed";
    this.meeting.touched = null;
    this.contact.leave();
    this.wheels.driving.rest();
    this.attitude.flapAt = this.airflow.setFlaps(h);
    this.syncLanded();
  }

  /** Standing, or all but: the canopy has nothing left to hold it up, and is let go before it falls on the ship. */
  private dropCanopies() {
    const on = this.meeting.touched;
    if (!on || !(this.contact.touching || this.crowd.touching)) return;
    if (len(sub(this.v, surfaceVelocity(this.body, this.r))) < CANOPY_FALLS)
      this.chutes.letGo(on.t);
  }

  /** Coming down on water: it goes under, comes up and floats (float.ts). */
  private checkWater() {
    const B = this.body;
    const rl = len(this.r);
    if (!B.ocean || rl > B.radius + 10) return;
    const d = norm(this.breathing.fixedOf());
    const g = groundAt(this.body, d);
    if (!g.water || rl >= g.R) return;
    const fall = sub(this.v, surfaceVelocity(B, this.r));
    if (dot(fall, this.r) > 0) return; // afloat it lies partly under, and starts from there
    this.realTime();
    const tail = this.def.heatBot[this.stageIdx].id;
    const water = splashLimits(
      tail >= 0 && this.fitted(tail)
        ? crashOf(partDef(this.def.parts[tail].def))
        : SAFE_SPEED,
      this.def.home[this.stageIdx],
    );
    const speed = this.wheels.driving.wheels
      ? Math.max(Math.abs(dot(fall, norm(this.r))), len(fall) / 2)
      : len(fall); // driven in, it isn't a fall
    const real = this.survival?.speed ?? water.safe;
    const { edge } = this.crew;
    const safe = withPilot(
      numberOr("landingSpeed", lands(real), "water"),
      edge,
    );
    // (past that, water is as hard as rock)
    const rock = this.survival?.speed ?? water.own;
    const own = withPilot(numberOr("landingSpeed", takes(rock), "water"), edge);
    if (speed > safe && !this.wear.splash(speed, safe, own)) return;
    // It goes on from here as it came: how it ends up is for the water to say (float.ts).
    this.pf = this.breathing.fixedOf();
    this.qpf = qmul(qAtBody(B, this.t), this.q);
    this.sea.plunge(
      this.breathing.fixedOf(fall),
      this.breathing.fixedOf(qRotate(this.q, this.w)),
      d,
    );
    this.mode = "landed";
    this.chutes.letGo();
    if (speed <= safe) this.say(`Splashdown at ${speed.toFixed(1)} m/s`);
    this.emit({ type: "touchdown", speed, water: true });
    this.syncLanded();
  }

  /** What is left of its propellant, 0 to 1. */
  get fuelShare() {
    const cap = this.def.pools.reduce((a, s) => a + s.cap, 0);
    return cap ? this.prop.reduce((a, b) => a + b, 0) / cap : 1;
  }
  /** The slowest it flies as it is, m/s. */
  slowestNow() {
    return slowest(
      this.def,
      this.fins,
      (i) => this.fitted(i),
      this.fuelShare,
      this.weight,
      this.breathing.air(),
    );
  }
  /** The angle to the wind at which the first of its wings stalls, rad. */
  get stallAt() {
    return carriers(this.fins, (i) => this.fitted(i)).stall;
  }

  // ---- What it weighs, where its middle is, and its engines' push --------------------------------------------------
  /** What mpVal was worked out for: stage, parts lost, and what is aboard in 5 kg steps (the tanks' in tankState.ts). -1: weigh every part afresh. */
  mpStage = -1;
  private mpLost = -1;
  private mpWorn = 0;
  private mpMono = -1;
  private mpKept: Kept | null = null;
  private mpOld = true; // mpVal is of another ship
  private mpVal: MassProps = { m: 1, com: [0, 0, 0], I: [1, 1, 1] };
  /** Centre of mass and inertia of what's still attached (propellant spread over its segment's tanks). */
  massProps(): MassProps {
    const mono = Math.round(this.rcsProp / 5);
    const stores = this.pumps.storesStepped();
    this.made();
    this.tanks.sync(this.def, this.prop);
    const worn = Math.round(wornKg(this.worn, this.def.parts, this.isOn) / 5);
    if (
      !this.tanks.stepped() &&
      !stores &&
      this.mpMono === mono &&
      !this.mpOld &&
      this.mpWorn === worn
    )
      return this.mpVal;
    const items = this.lumps();
    this.mpMono = mono;
    this.mpOld = false;
    this.mpWorn = worn;
    return (this.mpVal = items.length
      ? massProps(items)
      : { m: 1, com: [0, 0, 0], I: [1, 1, 1] });
  }
  /** For tankState.ts: where the centre of mass is, what the engines push with about it, and how much of the push is air. */
  balance() {
    const com = this.massProps().com;
    const loads = thrustLoads(this.rcs.thrusters(false), com);
    const air = this.airflow.airOn(com);
    return { com, loads, air: air ? len(air.F) : 0 };
  }
  /** What it is made of now, each part that is there with what it holds. (The same lumps each time, until the ship is another.) */
  lumps(): MassItem[] {
    const kept = this.made();
    weigh(kept, this.tanks.sync(this.def, this.prop), this);
    return kept.lumps;
  }
  /** Its parts as they are weighed, looked up again only when it is another ship. */
  private made() {
    const { stageIdx, lost, mpKept } = this;
    if (mpKept && this.mpStage === stageIdx && this.mpLost === lost.rev)
      return mpKept;
    this.mpStage = stageIdx;
    this.mpLost = lost.rev;
    this.mpOld = true;
    const attached = (s: number) => this.attached(s);
    return (this.mpKept = keep(
      this.def,
      this.isOn,
      this.pumps.packed,
      attached,
    ));
  }
  // ---- Joints (bending.ts) -----------------------------------------------------------------------------------------
  readonly joints: Bending = new Bending(this);
  reshaped() {
    this.rcs.jets = jetsOf(this.def);
    Object.assign(this, inAir(this.def));
    this.reweigh();
    this.meeting.shaped = this.wheels.lowest.key = "";
    this.wheels.driving.reshape(this.def.parts);
    this.crew.reshape();
  }
  reweigh() {
    this.mpStage = -1;
  }
  recentred(was: Vec3, now: Vec3) {
    const by = qRotate(this.q, sub(was, now));
    this.r = add(this.r, by);
    if (this.docked.dock)
      this.docked.dock = {
        ...this.docked.dock,
        off: add(this.docked.dock.off, by),
      };
    if (this.mode === "rails") this.setEpoch();
  }
  stir() {
    if (this.mode !== "landed" || this.afloat() || this.pad?.held) return;
    this.mode = "flight";
    this.leaveRest();
    this.meeting.quiet = true;
  }
  /** Net engine force in the world frame, N. */
  thrustForce(): Vec3 {
    const ts = this.rcs.thrusters(true);
    if (!ts.length) return [0, 0, 0];
    return qRotate(this.q, thrustLoads(ts, [0, 0, 0]).F);
  }
  // ---- What the page is told ---------------------------------------------------------------------------------------

  /** How things are now, to be passed on at once (handoff.ts) and never kept: the tanks, the stores and what the modules keep are the flight's own and go on changing. Whoever keeps it, or gives it to who may, makes a copy of it all (structuredClone). */
  snapshot(): Omit<Snapshot, "gen"> {
    const own = this.power.powerLoad();
    const load = beamed(shared(own, this.power.grid), this.power.beam);
    const cap = this.power.powerCap();
    const { noHolds } = this.command;
    return {
      power:
        this.power.unpowered || !cap
          ? null
          : {
              charge: Math.min(cap, this.power.charge),
              cap,
              make: this.pad?.held
                ? load.use
                : load.steady +
                  this.power.solar +
                  this.power.cellsNow +
                  this.power.workMake,
              use: load.use + (this.pad?.held ? 0 : this.power.workUse),
              sun: this.power.light,
              dead: this.power.dead,
              level: this.power.powerLevel,
              ...(this.power.grid && {
                grid: {
                  name: this.power.grid.name,
                  ships: this.power.grid.ships,
                  all: this.power.grid.all,
                },
              }),
              ...(this.power.beam && { beam: this.power.beam }),
              ...(own.beam && { beams: own.beam }),
            },
      stores: this.pumps.binParts.length
        ? { kg: this.stores, room: this.pumps.bins() }
        : null,
      works: this.power.workers.length ? this.power.working : undefined,
      depotHas: this.pumps.depot(),
      depot: this.pumps.byDepot
        ? this.pumps.filling
          ? "filling"
          : this.pumps.lacks()
            ? "ready"
            : "full"
        : undefined,
      flows: this.pumps.flows.length
        ? this.pumps.flows.map((f) => ({ ...f }))
        : undefined,
      mods: this.mods.size ? Object.fromEntries(this.mods) : undefined,
      press: this.wheels.press(),
      ...this.wheels.wheelSnap(),
      swift: this.rcs.grip(),
      broken: [...this.broken].filter((i) => this.fitted(i)),
      ...this.leakView(),
      computer: this.command.computer,
      ...(noHolds && { noHolds }),
      crew: this.crew.snapshot(),
      ...savedHeld(this.pumps.packed),
      manned: this.command.manned,
      type: "snapshot",
      runs: this.buttons.now(),
      switches: this.switches.report(),
      lights: this.switches.lights,
      others: this.crowd.report(this.t),
      ...this.crowd.loose.report(this.body, this.t),
      bumps: this.crowd.pushed(),
      harms: this.crowd.harmed(this.t),
      clashes: this.crowd.clashed(),
      bounced: this.crowd.bounced,
      t: this.t,
      behind: this.power.behind,
      warp: this.warp,
      effWarp: this.effWarp,
      warpTarget: this.warpTarget,
      mode: this.mode,
      ground: this.grounded,
      body: this.body.id,
      r: this.r,
      v: this.v,
      q: this.q,
      w: this.w,
      stageIdx: this.stageIdx,
      engineLit: this.engines.engineLit,
      prop: this.prop,
      tank: this.tanks.sync(this.def, this.prop),
      throttle: this.engines.throttle,
      thrust: this.thrustNow(),
      mass: this.mass,
      density: this.breathing.air(),
      mach: this.airflow.mach,
      thrustDv: this.thrustDv,
      gear: this.gear,
      heat: {
        top: this.tTop,
        bot: this.tBot,
        topLimit: this.reentry.limit("top"),
        botLimit: this.reentry.limit("bottom"),
        flux: this.heatFlux,
        lead: this.heatLead,
        cabin: this.reentry.cabin(),
      },
      ...(Object.keys(this.worn).length && { worn: { ...this.worn } }),
      rough: this.airflow.rough,
      weather: this.airflow.weather,
      stress: Math.max(this.stress, this.wear.strain, this.reentry.strain),
      ...(this.airTakes < Infinity && { airTakes: this.airTakes }),
      chutes: this.def.chutes.map((_, i) => this.chutes.shown(i)),
      message: this.message,
      messageId: this.messageId,
      events: this.events.splice(0),
      ...(this.docked.dock ? { dock: this.docked.dock } : {}),
      pad: this.pad && this.mode === "landed" ? { ...this.pad } : null,
      unflown: this.engines.unflown,
      engLevel: this.engines.engs.map((e) =>
        this.engines.burning(e)
          ? this.engines.throttleOf(e)
          : (this.breathing.spun.get(e.part) ?? 0),
      ),
      ...(this.engines.engs.some((e) => e.modes)
        ? { airPush: this.engines.airPush() }
        : {}),
      ...(this.engines.engs.some((e) => e.starts)
        ? {
            engStarts: this.engines.engs.map((e) =>
              e.starts === undefined
                ? -1
                : Math.max(0, e.starts - (this.engines.used.get(e.part) ?? 0)),
            ),
          }
        : {}),
      wet: this.sea.bagged(),
      gimbal: this.engines.engs.some((e) => e.gimbal > 0)
        ? this.attitude.gimbalNow.map((g) => [g[0], g[1]] as [number, number])
        : undefined,
      aim: this.attitude.aim,
      ...this.climb.told(),
      ...this.cableSeen(),
      ...(this.strength < 1 && { strength: this.strength }),
      ...(this.winged
        ? {
            plane: {
              rolls: this.wheels.rolling,
              stall:
                this.mode === "flight" &&
                !this.contact.touching &&
                this.attitude.flies()
                  ? this.attitude.nearStall()
                  : 0,
              land: landingFigures(
                this.mode === "flight" && !this.contact.touching,
                this.def,
                this.wheels.driving.wheels?.list ?? [],
                (i) => this.fitted(i),
                () => this.massProps(),
                () => this.slowestNow(),
                this.crew.edge,
              ),
              ...this.attitude.ordered.told(this),
            },
          }
        : {}),
      mono: this.rcsProp,
      airbrakes: this.brakes.some((b) => !b.gear && this.fitted(b.i)),
      fin:
        this.brakes.length || this.fins.some((f) => f.steer)
          ? turned(this.fins, this.attitude.flapAt, this.brakes)
          : undefined,
      rcs:
        this.rcs.hasRcs && this.rcs.rcsCap()
          ? {
              on: this.rcsOn,
              frac: this.rcsProp / this.rcs.rcsCap(),
              fire: [...this.rcs.rcsFire] as [
                number,
                number,
                number,
                number,
                number,
                number,
              ],
            }
          : null,
    };
  }
}

export { BODIES };
