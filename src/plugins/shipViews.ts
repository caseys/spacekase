import type { Compiled } from "../vessel/craft";
import { attachedAt } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import { isComputer } from "../vessel/breaking";
import type { ModuleStates } from "../modules/types";
import type { FlightSave } from "../sim/protocol";
import type { Vec3 } from "../sim/vec";
import { carryOn, type Track } from "../sim/idle";

/** A part still on a ship, and not broken: the settings its file gives its modules, and how those are now. */
export interface ShipPart {
  index: number;
  id: string;
  modules: Record<string, Record<string, any>>;
  state: ModuleStates;
}
/** A piece of a coasting ship's way: round `body`, from this state (m, m/s, relative to the body) at `t0`, until the next piece. */
export interface Piece {
  body: number;
  t0: number;
  r0: Vec3;
  v0: Vec3;
}
/** A ship in the world: the one being flown, or one left to itself. */
export interface ShipView {
  id: string;
  name: string;
  flying: boolean; // the one being flown
  body: number; // the body it is at
  landed: boolean;
  position: Vec3; // m, root frame (the star's), as for `bodies` and `sites`
  crewed: boolean; // someone is aboard
  powered: boolean; // its battery isn't flat
  parts: ShipPart[];
  /** Its way from here, while it coasts (a few pieces, one when it stays round one body); left out while it burns, flies in air or lies on the ground. */
  orbit?: Piece[];
  /** Where it was, up to a while ago (or is, at `time`): over what, planet-fixed and unit length, and how high above the mean radius, m. */
  over(time: number): { body: number; place: Vec3; altitude: number };
}

export function partsOn(
  c: Compiled,
  stage: number,
  lost: number[],
  mods: Record<number, ModuleStates> | undefined,
  broken: number[] = [],
): ShipPart[] {
  return c.parts.flatMap((p, index) =>
    attachedAt(c, p.seg, stage) &&
    !lost.includes(index) &&
    !(broken.includes(index) && !isComputer(partDef(p.def)))
      ? [
          {
            index,
            id: p.def,
            modules: partDef(p.def).modules ?? {},
            state: mods?.[index] ?? {},
          },
        ]
      : [],
  );
}
/** What doesn't change while a ship is left to itself is worked out once for each state it is left in; its battery, every couple of seconds. */
const kept = new WeakMap<
  FlightSave,
  { parts: ShipPart[]; powered: boolean; at: number }
>();
export function idleView(
  c: Compiled,
  s: FlightSave,
  track: Track | null,
  t: number,
): { parts: ShipPart[]; powered: boolean } {
  let k = kept.get(s);
  const now = performance.now();
  if (!k)
    kept.set(
      s,
      (k = {
        parts: partsOn(c, s.stageIdx, s.lost, s.mods, s.broken),
        powered: true,
        at: -Infinity,
      }),
    );
  if (now - k.at > 2000) {
    k.at = now;
    k.powered = !carryOn(s, track, t).power?.dead;
  }
  return k;
}
