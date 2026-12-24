import { fuelUseUi } from "../editor/fuelUseRow";
import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { Compiled, Craft } from "../vessel/craft";
import { setFuelUse } from "../vessel/tankSwitch";

/** The in-flight "Drain order" rows of a tank: priority and lock (vessel/tankSwitch.ts), in the flown design, its symmetric copies, and the sim. */
export function fuelUseMenu(w: {
  craft: () => Compiled;
  flown: () => Craft;
  refused: () => boolean;
  tell: (m: {
    type: "fuelUse";
    part: number;
    pri?: number;
    lock?: boolean;
  }) => void;
  kept: () => void;
}) {
  const set = (i: number, use: { pri?: number; lock?: boolean }) => {
    if (w.refused()) return;
    const ps = w.flown().parts;
    const p = ps[i];
    ps.forEach((q, k) => {
      if (q !== p && !(p.sym && q.sym === p.sym && q.part === p.part)) return;
      if (use.pri !== undefined) {
        if (use.pri) q.pri = use.pri;
        else delete q.pri;
      }
      if (use.lock !== undefined) {
        if (use.lock) q.lock = true;
        else delete q.lock;
      }
      setFuelUse(w.craft(), k, use);
      w.tell({ type: "fuelUse", part: k, ...use });
    });
    w.kept();
  };
  const fuelUseRows = (i: number): MenuRow[] => {
    const p = w.flown().parts[i];
    if (!p || partDef(w.craft().parts[i].def).prop <= 0) return [];
    return fuelUseUi(i, p.pri ?? 0, !!p.lock, {
      auto: () => set(i, { pri: 0, lock: false }),
      pri: (v) => set(i, { pri: v }),
      lock: (on) => set(i, { lock: on }),
    });
  };
  return { fuelUseRows };
}
