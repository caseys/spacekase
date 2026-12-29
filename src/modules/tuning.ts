import { flapTo, type Surface } from "../sim/aero";
import { OWN } from "./behave";
import type { ModuleAction, PartModule } from "./types";

/**
 * How a part does its work, for whoever wants to say: how far an engine swings, what a flap steers, how hard a wheel brakes.
 * Every part that can be told has one of these without its file asking (tuningOf), and each starts as if it weren't there. They
 * only keep what was chosen: the flight model asks them (sim/flight.ts).
 */
const percent = <S extends Record<string, any>>(
  key: keyof S & string,
  label: string,
  hide?: (d: any, s: S) => boolean,
  limit: NonNullable<ModuleAction<any, S>["slider"]>["limit"] = {},
): ModuleAction<any, S> => ({
  label: () => label,
  ...(hide ? { hide } : {}),
  slider: {
    min: 0,
    max: 100,
    step: 5,
    unit: "%",
    limit,
    value: (_, s) => s[key],
  },
  run(_, s, _env, v) {
    (s as any)[key] = v;
  },
});
const onOff = <S extends Record<string, any>>(
  key: keyof S & string,
  label: string,
  hide?: (d: any, s: S) => boolean,
): ModuleAction<any, S> => ({
  label: () => label,
  ...(hide ? { hide } : {}),
  on: (_, s) => s[key],
  run(_, s, _env, v) {
    (s as any)[key] = v;
  },
});
const setup = <D, S>(a: ModuleAction<D, S>): ModuleAction<D, S> => ({
  ...a,
  section: "setup",
});
/** A limit that is one number, either way about 0. */
const MIRRORED = { mirrored: true } as const;
/** A share in percent from a save, as 0 to 1. */
const share = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.max(0, Math.min(1, v / 100))
    : 1;

interface Engine {
  swings: boolean;
  swing: number;
  own: boolean;
  at: number;
}
const engine: PartModule<{ swings: boolean; throttles: boolean }, Engine> = {
  settings: { swings: true, throttles: true },
  state: () => ({ swings: true, swing: 100, own: false, at: 100 }),
  actions: {
    swings: setup(onOff<Engine>("swings", "Gimbal", (d) => !d.swings)),
    swing: setup(
      percent<Engine>(
        "swing",
        "Gimbal range",
        (d, s) => !d.swings || !s.swings,
        MIRRORED,
      ),
    ),
    own: setup(onOff<Engine>("own", "Own throttle", (d) => !d.throttles)),
    at: setup(
      percent<Engine>("at", "Throttle", (d, s) => !d.throttles || !s.own),
    ),
  },
};

/** Degrees a flap can be put out by, either way. */
const OUT = 40;
interface Flap {
  pitch: boolean;
  yaw: boolean;
  roll: boolean;
  most: number;
  out: boolean;
  angle: number;
}
const flap: PartModule<{ axes: number[] }, Flap> = {
  // (what it steers at first, [pitch, roll, yaw]: the part's fin.axes, by tuningOf)
  settings: { axes: [1, 1, 1] },
  state: (d) => ({
    pitch: d.axes[0] > 0,
    roll: d.axes[1] > 0,
    yaw: d.axes[2] > 0,
    most: 100,
    out: false,
    angle: 20,
  }),
  actions: {
    pitch: {
      ...onOff<Flap>("pitch", "Steers pitch"),
      chip: { under: "Steers", label: "Pitch" },
    },
    yaw: {
      ...onOff<Flap>("yaw", "Steers yaw"),
      chip: { under: "Steers", label: "Yaw" },
    },
    roll: {
      ...onOff<Flap>("roll", "Steers roll"),
      chip: { under: "Steers", label: "Roll" },
    },
    most: {
      ...percent<Flap>("most", "Steering range", undefined, MIRRORED),
      section: "details",
    },
    out: setup(onOff<Flap>("out", "Flap out")),
    angle: {
      label: () => "Flap angle (+ down)",
      section: "setup",
      slider: {
        min: -OUT,
        max: OUT,
        step: 1,
        unit: "°",
        value: (_, s) => s.angle,
      },
      run(_, s, _env, v) {
        s.angle = v;
      },
    },
  },
};

const airbrake: PartModule<object, { out: boolean }> = {
  settings: {},
  state: () => ({ out: false }),
  actions: { out: onOff<{ out: boolean }>("out", "Airbrake out") },
};

interface Valve {
  open: boolean;
  rcs: boolean;
  most: number;
}
const valve: PartModule<object, Valve> = {
  settings: {},
  state: () => ({ open: false, rcs: false, most: 100 }),
  actions: {
    open: onOff<Valve>("open", "Valve open"),
    rcs: onOff<Valve>("rcs", "Helps the RCS"),
    most: percent<Valve>("most", "Flow"),
  },
};

interface Strength {
  on: boolean;
  most: number;
}
const strength = (
  name: string,
  what: string,
  limit?: { mirrored: true },
): PartModule<object, Strength> => ({
  settings: {},
  state: () => ({ on: true, most: 100 }),
  actions: {
    on: onOff<Strength>("on", name),
    most: percent<Strength>("most", what, (_, s) => !s.on, limit),
  },
});

interface Jets {
  on: boolean;
  most: number;
  /** A nozzle's own share, in percent, in place of `most` (below 0: none of its own): n0, n1, ... */
  [nozzle: `n${number}`]: number;
}
/** A thruster block: a limit on each of its nozzles, which the menu shows by the ways of the ship (ui/partMenu.ts jetRows). */
const thrusters: PartModule<{ nozzles: number }, Jets> = {
  settings: { nozzles: 0 },
  // (every number there is from the start: a saved one without a place here would be dropped)
  state: (d) => ({
    on: true,
    most: 100,
    ...Object.fromEntries(
      Array.from({ length: d.nozzles }, (_, k) => [`n${k}`, -1]),
    ),
  }),
  actionsOf: (d) => ({
    on: onOff<Jets>("on", "Thrusters"),
    most: {
      ...percent<Jets>("most", "Thruster power", (_, s) => !s.on),
      noRow: true,
      // (all of them alike again)
      run(_, s, _env, v) {
        s.most = v;
        for (let k = 0; k < d.nozzles; k++) s[`n${k}`] = -1;
      },
    },
    ...Object.fromEntries(
      Array.from(
        { length: d.nozzles },
        (_, k): [string, ModuleAction<any, Jets>] => [
          `n${k}`,
          {
            label: () => "Thruster power",
            alone: true,
            noRow: true,
            slider: {
              min: 0,
              max: 100,
              step: 1,
              unit: "%",
              value: (_, s) => jetLimit({ thrusters: s }, k),
            },
            run(_, s, _env, v) {
              s[`n${k}`] = v;
            },
          },
        ],
      ),
    ),
  }),
};

interface Tires {
  motor: boolean;
  pull: number;
  /** The motor's share in reverse. */ back: number;
  steer: boolean;
  brake: number;
}
const tires: PartModule<{ motor: boolean; steer: boolean }, Tires> = {
  settings: { motor: true, steer: true },
  state: () => ({
    motor: true,
    pull: 100,
    back: 100,
    steer: true,
    brake: 100,
  }),
  actions: {
    motor: onOff<Tires>("motor", "Motor", (d) => !d.motor),
    pull: percent<Tires>(
      "pull",
      "Motor power",
      (d, s) => !d.motor || !s.motor,
      { low: "back" },
    ),
    back: percent<Tires>("back", "Motor power", (d, s) => !d.motor || !s.motor),
    steer: onOff<Tires>("steer", "Steers", (d) => !d.steer),
    brake: percent<Tires>("brake", "Brake strength"),
  },
};

/** A capsule or probe core that can sleep (PartPower.sleep): asleep it uses less, and its computer does nothing. */
const computer: PartModule<object, { asleep: boolean }> = {
  settings: {},
  state: () => ({ asleep: false }),
  actions: { asleep: onOff<{ asleep: boolean }>("asleep", "Asleep") },
};

export const TUNING: Record<string, PartModule> = {
  engine,
  computer,
  flap,
  airbrake,
  valve,
  thrusters,
  gyro: strength("Reaction wheel", "Wheel torque", MIRRORED),
  tires,
};
export const isTuning = (module: string) => Object.hasOwn(TUNING, module);

/** The ones a part has by what it is. d: a part, or a part file not yet read. */
export function tuningOf(d: {
  engine?: { gimbal?: number; throttleable?: boolean; modes?: any[] };
  fin?: { steer?: boolean; flap?: number; axes?: number[] };
  airbrake?: unknown;
  valve?: unknown;
  rcs?: { dirs?: unknown[] };
  wheel?: unknown;
  tire?: { motor?: number; steer?: number };
  power?: { sleep?: number };
}): Record<string, object> {
  const ways = d.engine ? [d.engine, ...(d.engine.modes ?? [])] : [];
  const throttles = d.engine?.throttleable !== false;
  const swings = ways.some((e) => (e.gimbal ?? (throttles ? 5 : 0)) > 0);
  return {
    ...(d.engine && (swings || throttles)
      ? { engine: { swings, throttles } }
      : {}),
    ...(d.fin && (d.fin.flap ?? (d.fin.steer ? 1 : 0)) > 0
      ? { flap: d.fin.axes ? { axes: d.fin.axes } : {} }
      : {}),
    ...(d.power?.sleep !== undefined ? { computer: {} } : {}),
    ...(d.airbrake ? { airbrake: {} } : {}),
    ...(d.valve ? { valve: {} } : {}),
    ...(d.rcs ? { thrusters: { nozzles: d.rcs.dirs?.length ?? 0 } } : {}),
    ...(d.wheel ? { gyro: {} } : {}),
    ...(d.tire
      ? {
          tires: {
            motor: (d.tire.motor ?? 0) > 0,
            steer: (d.tire.steer ?? 0) > 0,
          },
        }
      : {}),
  };
}

// ---- What was chosen, as the flight model wants it: s is the part's module states (none: as built) -----------------
type States = Record<string, Record<string, any>> | undefined;
/** Its computer is asleep. */
export const asleep = (s: States) => !!s?.computer?.asleep;
/** How much of its gimbal an engine uses, 0 to 1. */
export const gimbalShare = (s: States) =>
  s?.engine ? (s.engine.swings ? share(s.engine.swing) : 0) : 1;
/** The throttle an engine keeps to by itself, 0 to 1; undefined: the ship's. */
export const ownThrottle = (s: States) =>
  s?.engine?.own
    ? share(s.engine.at)
    : (s?.behave?.[OWN] ?? -1) >= 0
      ? Math.min(1, s!.behave[OWN])
      : undefined;
/** How much of its strength its reaction wheel uses. */
export const strengthOf = (s: States, module: "gyro") =>
  s?.[module] ? (s[module].on ? share(s[module].most) : 0) : 1;
/** The limit set on nozzle k of its thrusters, in percent. */
export const jetLimit = (s: States, k: number) => {
  const own = s?.thrusters?.[`n${k}`];
  return share(own >= 0 ? own : s?.thrusters?.most) * 100;
};
/** How much of its strength nozzle k of its thrusters uses, 0 to 1. */
export const jetShare = (s: States, k: number) =>
  s?.thrusters && !s.thrusters.on ? 0 : jetLimit(s, k) / 100;
export const tiresOf = (s: States) => ({
  pull: s?.tires ? (s.tires.motor ? share(s.tires.pull) : 0) : 1,
  back: s?.tires ? (s.tires.motor ? share(s.tires.back) : 0) : 1,
  steer: s?.tires?.steer ?? true,
  brake: share(s?.tires?.brake),
});
/** Was it told to stay out? */
export const brakeOut = (s: States): boolean => s?.airbrake?.out === true;
/** A wing's or fin's flap as it was told to work, h seconds on (left out: at once). Gives back how far it stands out, rad, as the game draws it. */
export function setFlap(f: Surface, s: States, h?: number): number {
  const x = s?.flap;
  if (!x || !f.steer) return 0;
  f.steers = [x.pitch, x.roll, x.yaw];
  f.most = share(x.most);
  if (f.end) return 0;
  // Down is toward the belly, +Z, on both sides of the ship. One that stands upright has no down.
  const a =
    x.out && Number.isFinite(x.angle)
      ? (Math.max(-OUT, Math.min(OUT, x.angle)) * Math.PI) / 180
      : 0;
  return flapTo(f, f.n[2] < -0.3 ? -a : a, h);
}
/** A release valve as it was told to work: whether it is open, whether it helps the RCS, and how much of its flow it uses (0 to 1). */
export const valveOf = (s: States) => ({
  open: s?.valve?.open === true,
  rcs: s?.valve?.rcs === true,
  most: share(s?.valve?.most),
});
