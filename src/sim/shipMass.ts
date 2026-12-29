import type { Compiled } from "../vessel/craft";
import { lumpsOf } from "./massItems";
import { massProps } from "./massprops";
import type { FlightSave } from "./protocol";

/** Mass, middle and moments of a ship as saved: the flight's own sum (massItems.ts). */
export function massOfShip(c: Compiled, s: FlightSave, lost: Set<number>) {
  const mp = massProps(lumpsOf(c, s, s.stageIdx, lost));
  return { ...mp, m: Math.max(1, mp.m) };
}
