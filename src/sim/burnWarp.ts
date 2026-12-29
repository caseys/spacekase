import { soiGuard, type Body } from "./bodies";
import { thrustLoads, type Thruster } from "./massprops";
import type { SasMode } from "./protocol";
import { cross, dot, len, norm, type Vec3 } from "./vec";

/**
 * Burning under time warp. Thrust holds warp at PHYSICS_WARP_MAX because the flight is then worked out in small steps with
 * the ground, the air and the others in them. Far from all of those, in vacuum, with the ship held where it points, a
 * burn is only RK4 of gravity and thrust, and long steps do it well: a fixed step per warp level, so the same flight gives the
 * same result.
 */
export const BURN_WARP_MAX = 100;
/** s of the integration step at this warp (of 0.2 to 0.5): a fixed function of the level. */
export const burnStep = (warp: number) =>
  Math.min(0.5, Math.max(0.2, warp / 200));

const LOOK = 30; // s ahead in which no other ship may come near
const FUEL = 5; // s of fuel that has to be left, as well as the next tick's worth
const SOI = 300; // s from the edge of any sphere of influence

/** What the ship says of itself. */
export interface BurnView {
  body: Body;
  r: Vec3;
  v: Vec3;
  /** m above the ground, and the air's density there, kg/m³. */
  altitude: number;
  air: number;
  /** rad/s */
  w: Vec3;
  input: {
    pitch: number;
    yaw: number;
    roll: number;
    tx?: number;
    ty?: number;
    tz?: number;
    hold: number | null;
    sas: SasMode;
  };
  /** Something that holds it to the ground or to another: a dock, a cable, wheels driving, a parachute, a leaking tank. */
  tied: string | null;
  /** s the engines can burn before a tank runs dry (Infinity: no telling). */
  fuel(): number;
  /** Why the engines' own torque is more than the ship can hold against (null: it can). */
  holds(): string | null;
  /** How long until another ship comes near, out of the next `s` seconds (s if none does). */
  ships(s: number): number;
  warp: number;
}

/** The SAS modes that point the ship somewhere; the rest of them hold it as it is. */
const AIMS = new Set<SasMode>([
  "prograde",
  "retrograde",
  "maneuver",
  "body",
  "radialout",
  "radialin",
  "normal",
  "antinormal",
]);
const HOLDS = new Set<SasMode>(["off", "stability"]);

/** Why this burn cannot go faster than PHYSICS_WARP_MAX, or null when it can (it is the same look each tick). */
export function burnWhy(s: BurnView): string | null {
  const { input: i, body: B } = s;
  if (s.tied) return s.tied;
  if (
    s.air > 0 ||
    s.altitude <
      Math.max(B.railsFloor, B.surfaceRefAlt) +
        5_000 +
        60 * Math.max(0, -dot(s.r, s.v) / len(s.r))
  )
    return "in the air or near the ground";
  if (s.ships(LOOK) < LOOK) return "another ship is near";
  const g = soiGuard(B, s.r, len(s.v), 1.5 * len(s.v) + 100);
  if (g.inBand || g.safe < SOI) return "near the edge of a sphere of influence";
  if (i.pitch || i.yaw || i.roll || i.tx || i.ty || i.tz || i.hold !== null)
    return "the ship is being steered";
  if (i.sas === "off") return "SAS is off, so the ship would turn as it burns";
  if (!AIMS.has(i.sas) && !HOLDS.has(i.sas)) return "this SAS mode steers";
  if (len(s.w) > 0.02) return "the ship is still turning";
  const turns = s.holds();
  if (turns) return turns;
  if (s.fuel() < FUEL + Math.min(s.warp, BURN_WARP_MAX) / 30)
    return "fuel is nearly out";
  return null;
}

/**
 * Where the nose has to point to follow the SAS mode (null: it holds as it is). The same directions as the
 * attitude does in vacuum at the normal rate (attitude.ts), without the dynamics, which a long step could not follow.
 */
export function burnAim(
  i: { sas: SasMode; targetDir: Vec3 | null },
  r: Vec3,
  v: Vec3,
): Vec3 | null {
  switch (i.sas) {
    case "prograde":
      return len(v) > 1 ? norm(v) : null;
    case "retrograde":
      return len(v) > 1 ? norm([-v[0], -v[1], -v[2]]) : null;
    case "maneuver":
    case "body":
      return i.targetDir;
    case "radialout":
      return norm(r);
    case "radialin":
      return norm([-r[0], -r[1], -r[2]]);
    case "normal":
    case "antinormal": {
      const n = cross(r, v);
      if (len(n) <= 1) return null;
      return i.sas === "normal" ? norm(n) : norm([-n[0], -n[1], -n[2]]);
    }
    default:
      return null;
  }
}

/** Seconds until the first of them runs dry, if all draw at once (a safe guess). flow: kg/s, have: the kg in each pool it draws on. */
export const fuelTime = (on: { flow: number; have: number[] }[]) => {
  const flow = on.reduce((a, e) => a + e.flow, 0);
  const left = (e: { have: number[] }) => e.have.reduce((a, x) => a + x, 0);
  return Math.min(Infinity, ...on.map((e) => left(e) / Math.max(flow, 1e-9)));
};

/** kg/s, all of them. */
export const burnRate = (on: { flow: number }[]) =>
  on.reduce((a, e) => a + e.flow, 0);

export interface TorqueHeld {
  /** Null: held. */
  why: string | null;
  /** How much of the wheels' torque it takes, 0..1, and how much of the RCS thrusters', summed over the axes. */
  work: number;
  rcs: number;
}
/**
 * The torque the engines make about the centre of mass (from the thrusters, N·m) against what the ship can give back: its gimbals
 * (about pitch and yaw only, up to `gimbal`), wheels (`wheels`, by axis) and the RCS thrusters (rcs(axis, sign)).
 */
export function holdTorque(
  engines: (Thruster & { g: number })[],
  com: Vec3,
  wheels: Vec3,
  rcs: (axis: number, sign: number) => number,
): TorqueHeld {
  const tau = thrustLoads(engines, com).tau;
  const gimbal = engines.reduce(
    (a, t) => a + t.thrust * t.g * Math.abs(t.pos[1] - com[1]),
    0,
  );
  let work = 0;
  let use = 0;
  for (let a = 0; a < 3; a++) {
    const wheel = wheels[a];
    const need = Math.max(0, Math.abs(tau[a]) - (a === 1 ? 0 : gimbal));
    const thrusters = need > wheel ? rcs(a, -Math.sign(tau[a])) : 0;
    if (need > wheel + thrusters + 1e-6)
      return {
        why: "the engines turn the ship more than SAS can hold",
        work: 1,
        rcs: 0,
      };
    if (wheel > 0) work = Math.max(work, Math.min(1, need / wheel));
    if (thrusters > 0) use += (need - wheel) / thrusters;
  }
  return { why: null, work, rcs: use };
}
