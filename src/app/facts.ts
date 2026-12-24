import type { Snapshot } from "../sim/protocol";
import type { Compiled } from "../vessel/craft";
import { onBoard } from "../vessel/fuelCheck";
import { PROPELLANTS, fuelName } from "../vessel/propellants";
import { RESOURCES } from "../vessel/resources";
import type { Look, Value } from "../render/formula";
import type { Readings } from "../render/cockpitPages";
import {
  cross,
  dot,
  len,
  norm,
  qRotate,
  type Quat,
  type Vec3,
} from "../sim/vec";

/** What only the game knows, for the instruments of a cabin that brings its own. */
export interface Known {
  ut: number;
  met: number;
  name: string;
  body: string;
  place: string;
  /** How the ship lies, whichever way its pilot faces. */ q: Quat;
  ground: boolean;
  landing: boolean;
  docking: boolean;
  mass: number;
  dry: number;
  /** m/s², where it is. */ weight: number;
  thrust: number;
  thrustMax: number;
  density: number;
  pressure: number;
  mach: number;
  stage: number;
  /** m/s over the ground, in the world. */ over: Vec3;
  orbital: number;
  skin: number;
  skinMax: number;
  /** On the turning world, 1 long. */ at: Vec3;
  north: Vec3;
  felt: Vec3;
  stick: [number, number, number];
  crew: string[];
  /** Newest first is what is used now; amount, room and per second. */
  stores: Record<
    string,
    { name: string; now: number; max: number; used?: number }
  >;
}
/** What is in its tanks, batteries and holds, each by itself: a mixture as its two halves. */
function storesAboard(s: Snapshot, craft: Compiled): Known["stores"] {
  const burns: Known["stores"] = {};
  const put = (id: string, name: string, now: number, max: number) => {
    const had = burns[id] ?? { name, now: 0, max: 0 };
    burns[id] = { name, now: had.now + now, max: had.max + max };
  };
  if (s.power) {
    put("battery", "Battery", s.power.charge, s.power.cap);
    burns.battery.used = s.power.use - s.power.make;
  }
  for (const [id, x] of onBoard(craft, s.prop, s.stageIdx)) {
    const { oxygen, ...rest } = PROPELLANTS[id]?.mix ?? {};
    if (oxygen) {
      const [first = "fuel"] = Object.keys(rest);
      const own = `${first[0].toUpperCase()}${first.slice(1)}`;
      put("fuel", own, x.kg * (1 - oxygen), x.cap * (1 - oxygen));
      put("oxidizer", "Oxygen", x.kg * oxygen, x.cap * oxygen);
    } else put(id === "xenon" ? "xenon" : "fuel", fuelName(id), x.kg, x.cap);
  }
  if (s.rcs) put("rcs", "RCS fuel", s.rcs.frac * 100, 100);
  for (const [id, kg] of Object.entries(s.stores?.kg ?? {}))
    if (kg > 0.5) put(id, RESOURCES.get(id)?.name ?? id, kg, Math.max(kg, 1));
  return burns;
}
/** What its own state says by itself. */
export const ofShip = (s: Snapshot, craft: Compiled) => ({
  ut: s.t,
  q: s.q,
  ground: s.ground,
  mass: s.mass,
  dry: s.mass - s.prop.reduce((x, y) => x + y, 0),
  thrust: s.thrust,
  density: s.density,
  mach: s.mach,
  stage: Math.max(0, craft.nStages - s.stageIdx),
  orbital: len(s.v),
  skin: Math.max(s.heat.top, s.heat.bot),
  skinMax: Math.min(s.heat.topLimit, s.heat.botLimit),
  stores: storesAboard(s, craft),
});
const DEG = 180 / Math.PI;
const once = <T>(f: () => T) => {
  let is: { v: T } | undefined;
  return () => (is ??= { v: f() }).v;
};
/** The numbers formulas go by (render/formula.ts), under names of our own. SI units; angles in degrees. */
export function facts(r: Readings, more: () => Known): Look {
  const k = once(more);
  const path = once(() => r.path());
  const burn = once(() => r.burn());
  const target = once(() => r.target());
  const land = once(() => r.land());
  const stages = once(() => r.stages());
  const deck = once(() => r.deck());
  const stores = once(() => Object.values(k().stores).filter((s) => s.max > 0));
  const stands = once(() => {
    const up = norm(r.r);
    const nose = qRotate(k().q, [0, 1, 0]);
    const top = qRotate(k().q, [0, 0, -1]);
    const north = k().north;
    const east = cross(north, up);
    const flat = (v: Vec3) => [dot(v, east), dot(v, north)];
    const [e, n] = flat(nose);
    const side = cross(nose, up);
    return {
      heading: (Math.atan2(e, n) * DEG + 360) % 360,
      pitch: Math.asin(Math.max(-1, Math.min(1, dot(nose, up)))) * DEG,
      roll:
        len(side) < 1e-3
          ? 0
          : Math.atan2(
              dot(top, norm(side)),
              dot(top, cross(norm(side), nose)),
            ) * DEG,
    };
  });
  const across = once(() => {
    const up = norm(r.r);
    const v = k().over;
    return len(v.map((x, i) => x - up[i] * dot(v, up)) as Vec3);
  });
  const all: Record<string, () => Value | boolean | null | undefined> = {
    altitude: () => r.alt,
    radar: () => r.radar ?? r.alt,
    climb: () => r.climb,
    speed: () => r.speed,
    surface: () => !r.orbit,
    surfaceSpeed: () => len(k().over),
    orbitSpeed: () => k().orbital,
    drift: across,
    driftRight: () => land().drift[0],
    driftUp: () => land().drift[1],
    g: () => r.g,
    acceleration: () => k().thrust / k().mass,
    accelerationMax: () => k().thrustMax / k().mass,
    "felt.x": () => k().felt[0],
    "felt.y": () => k().felt[1],
    "felt.z": () => k().felt[2],
    "stick.pitch": () => k().stick[0],
    "stick.yaw": () => k().stick[1],
    "stick.roll": () => k().stick[2],
    throttle: () => r.throttle,
    twr: () => k().thrust / (k().mass * k().weight),
    twrMax: () => k().thrustMax / (k().mass * k().weight),
    push: () => (k().density * dot(k().over, k().over)) / 2,
    outside: () => (k().density > 0 ? 15 : -100),
    dv: () => stages().dv,
    dvStage: () => stages().list.find((x) => x.dv > 0)?.dv,
    warp: () => r.warpNow,
    ap: () => path() && path()!.el.apoapsis - path()!.radius,
    pe: () => path() && path()!.el.periapsis - path()!.radius,
    toAp: () => path()?.toAp,
    toPe: () => path()?.toPe,
    period: () => path()?.el.period,
    inclination: () => (path()?.tilt ?? 0) * DEG,
    eccentricity: () => path()?.el.e,
    latitude: () => Math.asin(k().at[1]) * DEG,
    longitude: () => Math.atan2(-k().at[2], k().at[0]) * DEG,
    heading: () => stands().heading,
    pitch: () => stands().pitch,
    roll: () => stands().roll,
    burn: () => !!burn(),
    "burn.dv": () => burn()?.dv,
    "burn.in": () => burn()?.starts,
    "burn.length": () => burn()?.length,
    "burn.auto": () => burn()?.auto,
    target: () => !!target(),
    "target.name": () => target()?.name ?? "",
    "target.distance": () => target()?.dist,
    "target.closing": () => target()?.closing,
    "target.closest": () => target()?.closest?.dist,
    "target.closestIn": () => target()?.closest?.in,
    impactIn: () => land().end?.in,
    slope: () => land().slope,
    sinking: () => r.radar !== null && r.radar < 400 && r.climb < -10,
    dead: () => r.dead,
    situation: () => (k().ground ? "LANDED" : path() ? "IN FLIGHT" : "FLYING"),
    random: Math.random,
    "on.brake": () => deck().lit.brake,
  };
  const seek = (name: string): Value | boolean | null | undefined => {
    if (all[name]) return all[name]();
    if (name in k()) return k()[name as "mass"];
    const [a, b, c] = name.split(".");
    if (a === "on") return r.on[b as "sas"];
    if (a === "lit") return deck().lit[name.slice(4)];
    if (a === "crew")
      return c === "there" ? !!k().crew[+b] : (k().crew[+b] ?? "");
    if (a === "action")
      return c
        ? deck().lit[`button:${b}`]
        : (deck().text[`button:${b}`]?.replace(/^\d+ ?/, "") ?? "");
    const s = a === "store" ? k().stores[b] : a === "list" && stores()[+b];
    if (!s) return a === "list" && c === "name" ? "" : 0;
    return c === "name"
      ? s.name
      : c === "max"
        ? s.max
        : c === "share"
          ? s.now / (s.max || 1)
          : c === "used"
            ? (s.used ?? 0)
            : s.now;
  };
  return (name) => {
    const v = seek(name);
    return typeof v === "string"
      ? v
      : typeof v === "number"
        ? Number.isFinite(v)
          ? v
          : 0
        : v
          ? 1
          : 0;
  };
}
