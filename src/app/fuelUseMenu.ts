import { fuelUseUi } from "../editor/fuelUseRow";
import type { Switches } from "../sim/protocol";
import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { Compiled, Craft } from "../vessel/craft";

/** The in-flight "Drain order" rows of a tank: priority and lock (vessel/tankSwitch.ts), its symmetric copies' too. */
export function fuelUseMenu(w: {
  craft: () => Compiled;
  flown: () => Craft;
  /** How the ship is set now. */ set: () => Switches;
  tell: (m: {
    type: "fuelUse";
    part: number;
    pri?: number;
    lock?: boolean;
  }) => void;
}) {
  const set = (i: number, use: { pri?: number; lock?: boolean }) => {
    const ps = w.flown().parts;
    const p = ps[i];
    ps.forEach((q, part) => {
      if (q === p || (p.sym && q.sym === p.sym && q.part === p.part))
        w.tell({ type: "fuelUse", part, ...use });
    });
  };
  const fuelUseRows = (i: number): MenuRow[] => {
    if (partDef(w.craft().parts[i].def).prop <= 0) return [];
    const { pri = 0, lock = false } = w.set()[i] ?? {};
    return fuelUseUi(i, pri, lock, {
      auto: () => set(i, { pri: 0, lock: false }),
      pri: (v) => set(i, { pri: v }),
      lock: (on) => set(i, { lock: on }),
    });
  };
  return { fuelUseRows };
}
