/**
 * What a world's difficulty changes for people and parts, in one table. The level is
 * the world's (bodies.ts). The numbers are first guesses, to tune by playing.
 */
import { level, type Level } from "./bodies";
import { STRESS_LIMIT } from "./limits";

interface Difficulty {
  /** By stage of being unwell, 0 to 3: how fast they move, how late a pilot's stick answers (s), how far it goes. */
  pace: readonly number[];
  lag: readonly number[];
  stick: readonly number[];
  /** Below this stage they can still run. */
  run: number;
  /** Being hot, ill or irradiated costs: repairs, oxygen, overheating, radiation's level penalty and forced rest. */
  costs: boolean;
  /** Times today's rate that cold propellant boils away in sunlight. */
  boil: number;
  /** Times the realistic speed (limits.ts) that parts and crew take, landing or struck. */
  blow: number;
  /** Times the g that parts take. */
  g: number;
  /** Times the heat that parts take before they burn (catalog.ts, tempLimit). */
  heatLimit: number;
  /**
   * What a ship's own flames and engine heat do to it: they only warn; they burn at re-entry's times; or that, and a nuclear
   * engine needs a radiator too.
   */
  engineHeat: "warns" | "burns" | "radiator";
  /** g that the crew live through: held over it for CREW_G_TIME (aboard.ts) they are lost. */
  crewG: number;
  /** s of oxygen in a full suit (eva.ts, suitAir): 12, 8 and 6 hours. */
  suitAir: number;
  /** A heat shield aboard covers the whole ship, whichever way it meets the air (skin.ts, coverOf). */
  shieldAll: boolean;
  /** Times limits.ts STRESS_LIMIT: the air's side load that the airframe takes, and with it the push its flaps turn against (airflow.ts). */
  air: number;
  /** The least speed, m/s, at which a ship comes down unhurt, on its belly or on water, whatever limits.ts says. */
  soft: number;
  /**
   * Times what a hull takes (limits.ts crashOf) that comes down on the ground on its underside, not on what is made for it.
   * Hard: 1.5 m/s for a bare tank, the 5 ft/s that a jet's tanks have to stand in a wheels-up landing without spilling
   * (14 CFR 25.721(b)). That is where it dents: what is worse comes as far past it as after any other blow.
   */
  belly: number;
  /** The same for an engine: on Hard 3 m/s, so that set down at a walk it still works. */
  bell: number;
  /** Times the load that a wheel or a landing leg takes by itself (landingLimits.ts, gearTakes): its strut pushes with no more. Hard has the margin real aeroplanes are built with (14 CFR 25.303). */
  gear: number;
  /** m/s of coming down that any landing leg takes before its damage starts, however heavy the ship (landingLimits.ts, gearLeast). */
  legs: number;
  /**
   * However heavy the ship, a wheel or a leg takes the round figure of its kind, m/s (landingLimits.ts, gearLeast), and past
   * what it takes it gives way by the speed, not by the load, which goes by the speed squared: bent well before it folds.
   */
  helps: boolean;
  /** Translating thrusters that sit unevenly about the centre of mass turns the ship (rcs.ts). Without it the game trims that away. */
  jetSpin: boolean;
  /** m/s of a bump from below that wheels without a motor take on rough ground: an aeroplane's. */
  bump: number;
  /**
   * How hard rough ground shakes a light plane's wheel that rolls over it, as a share of the speed: against `bump`, as a blow
   * from below (landingLimits.ts, rollsTo). On Standard 50 m/s: a light plane comes down in a meadow whole, a fast jet doesn't.
   */
  rough: number;
  /** The worst that rolling over rough ground does to a wheel, however fast: up to this in `steps` (1: nothing). */
  roughest: number;
  steps: Steps;
  /**
   * The same for a ship that comes down, on the ground or on water: past the safe speed, each time over is one more of
   * the speed it would take without `soft`. (Counted in times `soft`, a capsule would not need its parachute. A bare probe
   * falls at 35 m/s without one: `sheds` has to end that.)
   */
  down: Steps;
  /** How much a rover eases off by itself over rough ground, 0 (not at all) to 1. */
  ease: number;
}
/**
 * How a ship breaks: times the safe speed up to which each step goes. Under 1 nothing happens. The last thing past them all
 * is that it goes up (knock.ts, blow).
 */
interface Steps {
  /** Something small gives: a tyre bursts, a leg's damper is spent, a panel snaps, the hull dents. */
  bends: number;
  /** A leg or a wheel folds under it, the hull is crushed; wings come off. */
  folds: number;
  /** What was struck comes off. Past this a tank with something in it goes up, and so does what has nothing left to lose and no joint to break at. */
  sheds: number;
  /** It breaks in two. */
  parts: number;
}
const STEPS: Steps = { bends: 1.5, folds: 2.5, sheds: 4, parts: 6 };

const UNWELL = {
  pace: [1, 0.8, 0.6, 0.45],
  lag: [0, 0.25, 0.6, 1],
  stick: [1, 0.85, 0.7, 0.55],
  run: 2,
  costs: true,
};
const TABLE: Record<Level, Difficulty> = {
  easy: {
    pace: [1, 0.92, 0.85, 0.8],
    lag: [0, 0.1, 0.2, 0.3],
    stick: [1, 0.95, 0.9, 0.85],
    run: 4,
    costs: false,
    boil: 0,
    blow: 2,
    g: 1.5,
    heatLimit: 1.5,
    engineHeat: "warns",
    crewG: 25,
    suitAir: 43_200,
    shieldAll: true,
    air: 1,
    soft: 20,
    belly: 1,
    bell: 1,
    gear: 6,
    legs: 20,
    helps: true,
    jetSpin: false,
    bump: 20,
    rough: 0,
    roughest: 1,
    steps: STEPS,
    down: { bends: 1.5, folds: 2, sheds: 2.4, parts: 4 },
    ease: 1,
  },
  standard: {
    ...UNWELL,
    boil: 0.5,
    blow: 1.3,
    g: 1.2,
    heatLimit: 1,
    engineHeat: "burns",
    crewG: 18,
    suitAir: 28_800,
    shieldAll: false,
    air: 0.5,
    ease: 0.6,
    soft: 0,
    belly: 1,
    bell: 1,
    gear: 3,
    legs: 11,
    helps: true,
    jetSpin: true,
    bump: 4.5,
    rough: 0.09,
    roughest: STEPS.bends,
    steps: STEPS,
    down: STEPS,
  },
  hard: {
    ...UNWELL,
    boil: 1,
    blow: 1,
    g: 1,
    heatLimit: 1,
    engineHeat: "radiator",
    crewG: 12,
    suitAir: 21_600,
    shieldAll: false,
    air: 1 / 3,
    ease: 0,
    soft: 0,
    belly: 0.3,
    bell: 0.5,
    gear: 1.5,
    legs: 9,
    helps: false,
    jetSpin: true,
    bump: 3,
    rough: 0.13,
    roughest: STEPS.folds,
    steps: STEPS,
    down: STEPS,
  },
};

/** This world's; at: another's, for what is worked out without being in it (impact.ts settle). */
export const difficulty = (at: Level = level) => TABLE[at];

/** The air's side load that an airframe takes in this world, Pa (limits.ts STRESS_LIMIT). */
export const airLimit = () => STRESS_LIMIT * difficulty().air;

/** A realistic speed, m/s, as parts and crew take it in this world. */
export const takes = (speed: number, at?: Level) =>
  Math.round(speed * difficulty(at).blow * 10) / 10;
/** The same for a ship that comes down, on the ground or on water. */
export const lands = (speed: number) =>
  Math.max(takes(speed), difficulty().soft);
/**
 * It comes down at `speed` where `safe` hurts nothing; without `soft` it would take `own`. The safe speed that this blow is
 * judged by, so that `steps` fall where `down` has them.
 */
export function asBlow(speed: number, safe: number, own: number) {
  if (speed <= safe) return safe;
  const { steps, down } = difficulty();
  const over = 1 + (speed - safe) / own;
  let had = 1;
  let was = 1;
  for (const k of ["bends", "folds", "sheds", "parts"] as const) {
    if (over <= down[k])
      return (
        speed / (was + ((over - had) * (steps[k] - was)) / (down[k] - had))
      );
    had = down[k];
    was = steps[k];
  }
  return (speed * had) / (was * over);
}
