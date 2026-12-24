import type { Surface } from "../sim/aero";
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
): ModuleAction<any, S> => ({
  label: () => label,
  ...(hide ? { hide } : {}),
  slider: { min: 0, max: 100, step: 5, unit: "%", value: (_, s) => s[key] },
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
    swings: onOff<Engine>("swings", "Gimbal", (d) => !d.swings),
    swing: percent<Engine>(
      "swing",
      "Gimbal range",
      (d, s) => !d.swings || !s.swings,
    ),
    own: onOff<Engine>("own", "Own throttle", (d) => !d.throttles),
    at: percent<Engine>("at", "Throttle", (d, s) => !d.throttles || !s.own),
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
const flap: PartModule<object, Flap> = {
  settings: {},
  state: () => ({
    pitch: true,
    yaw: true,
    roll: true,
    most: 100,
    out: false,
    angle: 20,
  }),
  actions: {
    pitch: onOff<Flap>("pitch", "Steers pitch"),
    yaw: onOff<Flap>("yaw", "Steers yaw"),
    roll: onOff<Flap>("roll", "Steers roll"),
    most: percent<Flap>("most", "Steering range"),
    out: onOff<Flap>("out", "Flap out"),
    angle: {
      label: () => "Flap angle (+ down)",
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
): PartModule<object, Strength> => ({
  settings: {},
  state: () => ({ on: true, most: 100 }),
  actions: {
    on: onOff<Strength>("on", name),
    most: percent<Strength>("most", what, (_, s) => !s.on),
  },
});

interface Tires {
  motor: boolean;
  pull: number;
  steer: boolean;
  brake: number;
}
const tires: PartModule<{ motor: boolean; steer: boolean }, Tires> = {
  settings: { motor: true, steer: true },
  state: () => ({ motor: true, pull: 100, steer: true, brake: 100 }),
  actions: {
    motor: onOff<Tires>("motor", "Motor", (d) => !d.motor),
    pull: percent<Tires>("pull", "Motor power", (d, s) => !d.motor || !s.motor),
    steer: onOff<Tires>("steer", "Steers", (d) => !d.steer),
    brake: percent<Tires>("brake", "Brake strength"),
  },
};

export const TUNING: Record<string, PartModule> = {
  engine,
  flap,
  airbrake,
  valve,
  thrusters: strength("Thrusters", "Thruster power"),
  gyro: strength("Reaction wheel", "Wheel torque"),
  tires,
};
export const isTuning = (module: string) => Object.hasOwn(TUNING, module);

/** The ones a part has by what it is. d: a part, or a part file not yet read. */
export function tuningOf(d: {
  engine?: { gimbal?: number; throttleable?: boolean; modes?: any[] };
  fin?: { steer?: boolean; flap?: number };
  airbrake?: unknown;
  valve?: unknown;
  rcs?: unknown;
  wheel?: unknown;
  tire?: { motor?: number; steer?: number };
}): Record<string, object> {
  const ways = d.engine ? [d.engine, ...(d.engine.modes ?? [])] : [];
  const throttles = d.engine?.throttleable !== false;
  const swings = ways.some((e) => (e.gimbal ?? (throttles ? 5 : 0)) > 0);
  return {
    ...(d.engine && (swings || throttles)
      ? { engine: { swings, throttles } }
      : {}),
    ...(d.fin && (d.fin.flap ?? (d.fin.steer ? 1 : 0)) > 0 ? { flap: {} } : {}),
    ...(d.airbrake ? { airbrake: {} } : {}),
    ...(d.valve ? { valve: {} } : {}),
    ...(d.rcs ? { thrusters: {} } : {}),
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
/** How much of their strength its thrusters or its reaction wheel use. */
export const strengthOf = (s: States, module: "thrusters" | "gyro") =>
  s?.[module] ? (s[module].on ? share(s[module].most) : 0) : 1;
export const tiresOf = (s: States) => ({
  pull: s?.tires ? (s.tires.motor ? share(s.tires.pull) : 0) : 1,
  steer: s?.tires?.steer ?? true,
  brake: share(s?.tires?.brake),
});
/** Was it told to stay out? */
export const brakeOut = (s: States): boolean => s?.airbrake?.out === true;
/** A wing's or fin's flap as it was told to work. Gives back how far it stands out, rad, as the game draws it. */
export function setFlap(f: Surface, s: States): number {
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
  const out = f.n[2] < -0.3 ? -a : a;
  f.trim = f.swing ? (out * f.turn) / f.swing : 0;
  return out;
}
/** A release valve as it was told to work: whether it is open, whether it helps the RCS, and how much of its flow it uses (0 to 1). */
export const valveOf = (s: States) => ({
  open: s?.valve?.open === true,
  rcs: s?.valve?.rcs === true,
  most: share(s?.valve?.most),
});
