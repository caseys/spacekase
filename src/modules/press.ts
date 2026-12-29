import type { ActValue, Row } from "../sim/buttonRuns";
import type { PartAct } from "../vessel/craft";
import { sameValue, type Can } from "./acts";
import { NEXT_MODE } from "./buttons";

/** An act on the button that is pressed, and what it can do now. */
export interface Bound {
  part: number;
  act: PartAct;
  can: Can;
}

/** Is everything on it that has an A and a B in B? That is when the next press goes back. Only one-way things: never. What doesn't work (no `now`) isn't counted. */
export function inB(list: Bound[]) {
  const two = list.filter(
    (x) => x.act.to && x.can.kind !== "once" && x.can.now !== undefined,
  );
  return two.length > 0 && two.every((x) => sameValue(x.can.now, x.act.to![1]));
}
/** Whether it is lit: in B, or, for one from before there was A and B, all of it switched on. */
export function lit(list: Bound[]) {
  if (list.some((x) => x.act.to)) return inB(list);
  const s = list.filter((x) => x.can.kind === "switch");
  return s.length > 0 && s.every((x) => x.can.now === true);
}

/** What the sim is to do, going to B (or back). An act from before there was A and B does what it did: it flips, or sets its one value. */
export function rowsOf(list: Bound[]): Row[] {
  let engines: boolean | undefined;
  return list.flatMap(({ part, act, can }): Row[] => {
    const base = { part, k: act.k, wait: act.wait ?? 0, takes: can.takes };
    if (can.kind === "once") return [{ ...base, b: true }];
    if (act.to) {
      const [a, b] = act.to;
      const takes = can.rate
        ? Math.abs(Number(b) - Number(a)) / can.rate
        : can.takes;
      return [{ ...base, takes, a, b }];
    }
    let v: ActValue | undefined = act.v;
    if (can.kind === "switch") {
      v = !can.now;
      if (act.k === "engine") v = engines ??= v; // all together, whatever each was
    } else if (act.k === "mode" && v === NEXT_MODE) {
      const ids = Object.keys(can.options!);
      v = ids[(ids.indexOf(can.now as string) + 1) % ids.length];
    }
    return v === undefined ? [] : [{ ...base, a: v, b: v }];
  });
}
