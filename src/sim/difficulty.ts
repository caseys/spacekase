/**
 * What a world's difficulty changes for people and parts, in one table. The level is
 * the world's (bodies.ts). The numbers are first guesses, to tune by playing.
 */
import { level, type Level } from "./bodies";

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
  /** The least speed, m/s, at which a ship comes down unhurt, on wheels, legs, belly or water, whatever limits.ts says. */
  soft: number;
  /** m/s of coming down that wheels without a motor take: an aeroplane's. (A rover's take limits.ts SAFE_TIRE, or they would burst on every bump.) */
  wheels: number;
  /** How hard rough ground shakes a wheel that rolls over it, as a share of the speed: against `wheels`, as a blow from below. */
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
    soft: 20,
    wheels: 20,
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
    ease: 0.6,
    soft: 0,
    wheels: 4.5,
    rough: 0.13,
    roughest: STEPS.bends,
    steps: STEPS,
    down: STEPS,
  },
  hard: {
    ...UNWELL,
    boil: 1,
    blow: 1,
    g: 1,
    ease: 0,
    soft: 0,
    wheels: 3,
    rough: 0.13,
    roughest: STEPS.folds,
    steps: STEPS,
    down: STEPS,
  },
};

/** This world's. */
export const difficulty = () => TABLE[level];

/** A realistic speed, m/s, as parts and crew take it in this world. */
export const takes = (speed: number) =>
  Math.round(speed * difficulty().blow * 10) / 10;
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
