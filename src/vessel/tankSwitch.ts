import { partDef } from "./catalog";
import type { Compiled } from "./craft";
import { PRI_MAX } from "./tanks";

/**
 * Sets the priority (CraftPart.pri / CPart.pri) and the lock of the tank in part i on a ship that is already compiled, as a flight
 * goes on. What is not given stays. False: no tank there, or nothing changed.
 */
export function setFuelUse(
  c: Compiled,
  i: number,
  use: { pri?: number; lock?: boolean },
): boolean {
  const p = c.parts[i];
  if (!p || partDef(p.def).prop <= 0) return false;
  let changed = false;
  if (use.pri !== undefined && Number.isInteger(use.pri)) {
    const pri = Math.max(-PRI_MAX, Math.min(PRI_MAX, use.pri));
    if ((p.pri ?? 0) !== pri) {
      if (pri) p.pri = pri;
      else delete p.pri;
      changed = true;
    }
  }
  if (use.lock !== undefined && !!p.lock !== use.lock) {
    if (use.lock) p.lock = true;
    else delete p.lock;
    changed = true;
  }
  return changed;
}
