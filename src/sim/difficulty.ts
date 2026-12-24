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
}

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
  },
  standard: { ...UNWELL, boil: 0.5, blow: 1.3, g: 1.2 },
  hard: { ...UNWELL, boil: 1, blow: 1, g: 1 },
};

/** This world's. */
export const difficulty = () => TABLE[level];

/** A realistic speed, m/s, as parts and crew take it in this world. */
export const takes = (speed: number) =>
  Math.round(speed * difficulty().blow * 10) / 10;
