import { isTuning } from "../modules/tuning";
import type { PartDef } from "./catalog";

/** Parts that can stop working, and who can mend them. A broken part stays where it is and does nothing. */

/** A capsule or a probe core: what breaks is its computer, and without one there is no SAS. Nobody aboard is hurt. */
export const isComputer = (d: PartDef) => d.kind === "pod";
/** Small machinery. Tanks and hulls dent, crack or come off; engines stop; wheels, legs and parachutes have ways of their own. */
export const canBreak = (d: PartDef) =>
  isComputer(d) ||
  (!d.tire &&
    !d.crew &&
    !d.prop &&
    d.kind !== "leg" &&
    d.kind !== "chute" &&
    d.kind !== "engine" &&
    (d.power?.source === "sun" ||
      d.power?.source === "fuel" ||
      !!d.light ||
      !!d.rcs ||
      Object.keys(d.modules ?? {}).some(
        (m) => m !== "autoOpen" && !isTuning(m),
      )));
/** What opens out into the wind, and bends in it. */
export const isFlimsy = (d: PartDef) =>
  canBreak(d) &&
  !!d.modules?.deploy &&
  d.modules.deploy.group !== "gear" &&
  !d.modules.deploy.grounded &&
  !d.modules.deploy.sturdy;
/** A wheel or a leg: what breaks is that it folds under the ship. It bears nothing until it is straightened. */
export const isGear = (d: PartDef) => !!d.tire || d.kind === "leg";
/** How far open a folded one hangs, as its deploy module has it: a leg splayed out; a wheel as it was (its strut has bent, models.ts foldWheel). */
export const foldedAt = (d: PartDef) => (d.kind === "leg" ? 0.75 : 1);
/** Turned by an engine with no nozzle: blades. */
export const isPropeller = (d: PartDef) =>
  !!d.engine?.air && !d.engine.nozzles.length;
export const menderOf = (d: PartDef): "engineer" | "scientist" =>
  isComputer(d) ? "scientist" : "engineer";
export const breakName = (d: PartDef) =>
  isComputer(d) ? `${d.name} computer` : d.name;
/** "Main gear, small": no more than that it is main gear, in a list of what has broken. */
export const plainly = (name: string) => name.split(",")[0];
export const brokenText = (d: PartDef) =>
  isComputer(d)
    ? "Computer broken: no SAS. A scientist can mend it, from inside too"
    : isGear(d)
      ? "Folded under the ship. An engineer outside can straighten it"
      : "Broken. An engineer outside can mend it";
/** Pa of wind that bends what is open. */
export const BEND_Q = 8000;
