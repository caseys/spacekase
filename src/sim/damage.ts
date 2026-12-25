/**
 * Damage as one class: one pure function says how damaged a part, system, pad or ship is from
 * what happened to it, on one shared scale, and why. The sim, the page and the server all ask it, so a number is judged
 * the same way everywhere and a new cause is added here and nowhere else. Nothing here runs by itself.
 */
import { difficulty } from "./difficulty";

/** 0 whole, 1 marked, 2 broken, 3 wrecked (said the same way in the log and the interface). */
export type DamageLevel = 0 | 1 | 2 | 3;
export const HURT_WORDS = ["whole", "marked", "broken", "wrecked"] as const;

/** What happened. Each is a measure against what the thing can stand (1 is its limit unless said). */
export type Cause =
  /** The air's side load against the airframe's limit (Flight.stress). */
  | { kind: "air"; load: number }
  /** Skin temperature against its limit, K. */
  | { kind: "heat"; temp: number; limit: number }
  /** g pulled against the g it is built for. */
  | { kind: "g"; g: number; limit: number }
  /** A blow, ground or debris: its speed against the safe speed (m/s). */
  | { kind: "impact"; speed: number; safe: number }
  /** Docking at a speed against the safe one. */
  | { kind: "docking"; speed: number; safe: number }
  /** What has leaked out of a tank or cabin, 0..1 of it. */
  | { kind: "leak"; lost: number }
  /** A dose against what the thing can take. */
  | { kind: "radiation"; dose: number; limit: number }
  /** Outside pressure on a sealed, hollow tank, kPa, against what its walls take. */
  | { kind: "crush"; outside: number; inside: number; walls: number };

export interface Damage {
  level: DamageLevel;
  /** In plain words, for the log: "dented", "crushed"... */
  why: string;
}

const rank = (v: number, a: number, b: number, c: number): DamageLevel =>
  v >= c ? 3 : v >= b ? 2 : v >= a ? 1 : 0;

/** How damaged is it, and why? The one place that turns a measure into a level. */
export function damageOf(c: Cause): Damage {
  switch (c.kind) {
    case "air": {
      const level = rank(c.load, 0.7, 0.9, 1);
      return { level, why: "the air is too much for it" };
    }
    case "heat": {
      const level = rank(c.temp / c.limit, 0.75, 0.9, 1);
      return { level, why: "too hot" };
    }
    case "g": {
      const level = rank(c.g / c.limit, 0.8, 1, 1.5);
      return { level, why: "too many g" };
    }
    case "impact":
    case "docking": {
      const over = c.speed / c.safe;
      const { bends, folds } = difficulty().steps;
      const level: DamageLevel =
        over <= 1 ? 0 : over <= bends ? 1 : over <= folds ? 2 : 3;
      return { level, why: `hit at ${c.speed.toFixed(1)} m/s` };
    }
    case "leak": {
      const level = rank(c.lost, 0.05, 0.4, 0.9);
      return { level, why: "it has leaked" };
    }
    case "radiation": {
      const level = rank(c.dose / c.limit, 0.5, 1, 2);
      return { level, why: "too much radiation" };
    }
    case "crush": {
      const level = rank((c.outside - c.inside) / c.walls, 0.5, 0.8, 1);
      return { level, why: "crushed by the outside pressure" };
    }
  }
}
