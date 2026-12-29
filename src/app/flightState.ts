/**
 * flightState.ts: how the ship being flown is, in a few plain numbers: what a pilot reads off the
 * instruments, worked out, so that nobody who asks has to do it from position and velocity.
 */
import { crewMember } from "../crew/roster";
import type { BurnState, FlightState } from "../plugins/api";
import {
  BODIES,
  BREATHES,
  level as worldLevel,
  oxygenPresses,
  surfaceVelocity,
} from "../sim/bodies";
import { climbTilt, riseOf } from "../sim/climb";
import { elements, timeToPeAp } from "../sim/kepler";
import type { Snapshot } from "../sim/protocol";
import {
  cross,
  dot,
  len,
  norm,
  qmul,
  qRotate,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { groundHeight } from "../terrain/height";
import { driversView } from "./controls";
import type { spaceNow } from "./spaceCommands";
import type { Compiled, Phase } from "../vessel/craft";
import { parting } from "../vessel/pools";
import { atBody } from "../sim/axis";
import { northHere } from "../sim/north";

const DEG = 180 / Math.PI;
const clamp1 = (x: number) => Math.max(-1, Math.min(1, x));
/** East, up, north at a place. */
function level(r: Vec3) {
  const up = norm(r);
  const north = norm(northHere(up));
  return { up, north, east: cross(north, up) };
}
/** Degrees above the horizon, and compass heading. */
export function angles(d: Vec3, r: Vec3): { pitch: number; heading: number } {
  const { up, north, east } = level(r);
  return {
    pitch: Math.asin(clamp1(dot(d, up))) * DEG,
    heading: (Math.atan2(dot(d, east), dot(d, north)) * DEG + 360) % 360,
  };
}
/** The attitude that points the nose there, turned from q the shortest way. */
export function attitudeFor(
  q: Quat,
  r: Vec3,
  pitch: number,
  heading: number,
): Quat {
  const { up, north, east } = level(r);
  const p = pitch / DEG;
  const h = heading / DEG;
  const along = (e: number, n: number, u: number): Vec3 =>
    [0, 1, 2].map((i) => e * east[i] + n * north[i] + u * up[i]) as Vec3;
  const want = along(
    Math.cos(p) * Math.sin(h),
    Math.cos(p) * Math.cos(h),
    Math.sin(p),
  );
  const nose = qRotate(q, [0, 1, 0]);
  const c = dot(nose, want);
  // Right about: over the ship's own side, as the two directions name no axis.
  if (c < -0.999999) return qmul([...qRotate(q, [1, 0, 0]), 0] as Quat, q);
  const a = cross(nose, want);
  const k = Math.sqrt((1 + c) * 2);
  return qmul([a[0] / k, a[1] / k, a[2] / k, k / 2], q);
}

export interface Flown {
  s: Snapshot;
  craft: Compiled;
  phases: Phase[];
  name: string;
  /** Since it stood on the pad, s. */
  met: number;
  /** How far out the flaps are set, 0 to 1; null: none. */
  flaps: number | null;
  paused: boolean;
  sas: string;
  turning: boolean;
  around: Pick<FlightState, "warp" | "map" | "auto_burn">;
  plan: BurnState[];
  space: ReturnType<typeof spaceNow>;
  readings: FlightState["readings"];
  /** What the panels tell of a runway, and the flight's record of where it took off. */
  field: Pick<FlightState, "runway" | "land" | "runway_left" | "from_takeoff">;
}
function situationOf(s: Snapshot): FlightState["situation"] {
  if (s.mode === "destroyed") return "destroyed";
  if (s.pad?.held) return "on the pad";
  if (s.ground || s.mode === "landed") return "on the ground";
  return s.mode === "rails" ? "coasting" : "flying";
}
/** The stage burning: the first with something in it. */
const burning = (ph: Phase[]) => ph.find((p) => p.mdot > 0 || p.fed);

/** What the next stage lets go of has burnt out, and there is something of the sort, while an engine it keeps has fuel. */
function dropsSpent(s: Snapshot, c: Compiled) {
  const { segments, pools, engines } = c;
  const off = pools.flatMap((x, i) =>
    segments[x.seg].detach === s.stageIdx ? [i] : [],
  );
  return (
    off.some((i) => pools[i].cap > 0) &&
    off.every(
      (i) =>
        (s.prop[i] ?? 0) <= pools[i].cap * 1e-5 || parting(c, i, s.stageIdx),
    ) &&
    engines.some(
      (e) => !e.starved && !off.includes(e.pool) && (s.prop[e.pool] ?? 0) > 0,
    )
  );
}
/** An engine that has been lit has something left to burn. */
const fueled = (s: Snapshot, { segments, pools, engines }: Compiled) =>
  engines.some((e) => {
    const { detach } = segments[e.seg];
    return (
      !e.starved &&
      e.stage < s.stageIdx &&
      (detach < 0 || detach >= s.stageIdx) &&
      (s.prop[e.pool] ?? 0) > pools[e.pool].cap * 0.001
    );
  });

/** Where its nose points. (A rover's is the way its driver sees it.) */
export const noseOf = (s: Snapshot) =>
  angles(qRotate(s.drive ? driversView(s.q) : s.q, [0, 1, 0]), s.r);

/** Everybody on their suit's air: outside, and in the open seats. */
function suitAirOf(s: Snapshot): FlightState["suit_air"] {
  const B = BODIES[s.body];
  const air = oxygenPresses(B, len(s.r) - B.radius) > BREATHES;
  return [
    ...s.crew.aboard.flatMap((c) =>
      c.o2 === undefined ? [] : { id: c.id, o2: c.o2, air },
    ),
    ...s.crew.out,
  ].map((o) => ({
    name: crewMember(o.id)?.name ?? o.id,
    left: o.air ? null : o.o2,
  }));
}

/** Height above the ground or the sea below it, m: 0 on the ground. ground: how high the land there is, if that is known already. */
export function heightOver(s: Snapshot, ground?: number) {
  if (s.ground) return 0;
  const B = BODIES[s.body];
  const land =
    ground ?? groundHeight(B.id, norm(atBody(B, s.t, s.r)), B.radius);
  return len(s.r) - B.radius - (B.ocean ? Math.max(0, land) : land);
}

export function flightState(f: Flown): FlightState {
  const { s, craft } = f;
  const B = BODIES[s.body];
  const rm = len(s.r);
  const air = sub(s.v, surfaceVelocity(B, s.r));
  const speed = len(air);
  const situation = situationOf(s);
  const up = situation === "flying" || situation === "coasting";
  const el = up ? elements(s.r, s.v, B.mu) : null;
  const when = up ? timeToPeAp(s.r, s.v, B.mu) : null;
  const nose = noseOf(s);
  const path = speed > 1 ? angles(norm(air), s.r) : null;
  const over = norm(atBody(B, s.t, s.r));
  const ground = groundHeight(B.id, over, B.radius);
  const rise = riseOf(B, s.r, s.v);
  const now = burning(f.phases);
  const counting = s.pad?.held && s.pad.seq >= 0;
  return {
    ship: f.name,
    body: B.name,
    level: worldLevel,
    situation,
    paused: f.paused,
    time: f.met,
    world_time: s.t,
    position: [...s.r],
    velocity: [...s.v],
    countdown: counting ? Math.max(0, 6 - s.pad!.seq) : null,
    latitude: Math.asin(clamp1(over[1])) * DEG,
    longitude: Math.atan2(-over[2], over[0]) * DEG,
    altitude: rm - B.radius,
    ground: heightOver(s, ground),
    climb: dot(s.v, norm(s.r)),
    speed,
    orbit_speed: len(s.v),
    mach: s.mach,
    pressure: (s.density * speed * speed) / 2000,
    apoapsis: el ? el.apoapsis - B.radius : null,
    periapsis: el ? el.periapsis - B.radius : null,
    to_apoapsis: when && Number.isFinite(when.toAp) ? when.toAp : null,
    coasts_to: up ? (s.coasts ?? el!.apoapsis - B.radius) : null,
    to_periapsis: when ? when.toPe : null,
    pitch: nose.pitch,
    heading: nose.heading,
    climb_pitch: 90 - climbTilt(B, rise, ground),
    path_pitch: path?.pitch ?? null,
    path_heading: path?.heading ?? null,
    sas: f.sas,
    turning: f.turning,
    throttle: s.throttle * 100,
    flaps: f.flaps === null ? null : Math.round(f.flaps * 100),
    thrust_to_weight: (s.thrust * rm * rm) / (s.mass * B.mu),
    stage: s.stageIdx,
    stages: craft.nStages,
    next_stage: craft.labels[s.stageIdx] ?? null,
    next_drops_spent: dropsSpent(s, craft),
    engines_fueled: fueled(s, craft),
    fuel: now ? now.propFrac * 100 : 0,
    delta_v: f.phases.reduce((a, p) => a + p.dv, 0),
    heat:
      Math.max(s.heat.top / s.heat.topLimit, s.heat.bot / s.heat.botLimit) *
      100,
    stress: s.stress * 100,
    chutes: s.chutes.filter((c) => c > 0).length,
    battery: s.power?.cap ? (s.power.charge / s.power.cap) * 100 : null,
    ...f.around,
    burns: f.plan.length,
    to_burn: f.plan[0]?.starts_in ?? null,
    burn_delta_v: f.plan[0]?.delta_v ?? null,
    plan: f.plan,
    ...f.space,
    readings: f.readings,
    suit_air: suitAirOf(s),
    rcs: s.rcs ? s.rcs.on : null,
    monopropellant: s.rcs ? s.rcs.frac * 100 : null,
    ...f.field,
  };
}
