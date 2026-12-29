/** building.ts: what has to be there before something can be put up at a base. */
import type { Works } from "../progress/steps";
import { buildingOf, type BuildingKind } from "../terrain/base";
import { fmtKg } from "../vessel/resources";
import { lacks } from "./sites";
import { weighs } from "./stock";

/** At a base away from home: kg there is to build with, and whether an engineer is there. */
export interface Means {
  left: number;
  /** How much of it is still aboard ships standing there. */
  aboard?: number;
  engineer: boolean;
}
/** What kind needs before it can stand there (null: nothing). have: how far the base is upgraded, where bases are earned. */
export function tooEarly(
  kind: BuildingKind,
  have: Works | undefined,
  m: Means | null,
): string | null {
  const why = have && lacks(kind, have);
  if (why) return why;
  const b = buildingOf(kind);
  if (have && (b.power || b.works || b.homes))
    return "Only in worlds of your own for now";
  if (m && !m.engineer) return "Needs an engineer there";
  if (m && m.left < weighs(kind)) return `Takes ${fmtKg(weighs(kind))}`;
  return null;
}
