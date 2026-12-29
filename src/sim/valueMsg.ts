import type { ValueMsg } from "./protocol";
import { aimsOf } from "./steering";
import {
  setAims,
  setAir,
  setFactor,
  setFaults,
  setLock,
  setNumber,
  setWanted,
  setWarpMost,
  type AirValues,
  type WarpMost,
  type Faults,
} from "./values";

/** Names that are a body's air (key: the body's number), numbers that replace a limit, and locks; any other name is a factor. */
const AIR = new Set(["density", "sound", "turbulence", "wind"]);
const NUMBERS = new Set([
  "heatLimit",
  "stressLimit",
  "chuteLimit",
  "landingSpeed",
  "landingTilt",
]);
const LOCKS = new Set(["stage"]);

let waiting: ValueMsg[] = [];

/** A value from the page: kept until the start of the next tick. */
export const sendValue = (m: ValueMsg) => void waiting.push(m);

/** What waits is taken into the values, in the order it came. True: something was. */
export function takeValues() {
  if (!waiting.length) return false;
  const list = waiting;
  waiting = [];
  for (const { name, key, is } of list) {
    if (AIR.has(name))
      setAir(Number(key), name as keyof AirValues, is as never);
    else if (NUMBERS.has(name)) setNumber(name, is as number | null, key);
    else if (LOCKS.has(name)) setLock(name, is as string | null);
    else if (name === "faults") setFaults(is as Faults | null);
    else if (name === "warpMost") setWarpMost(is as WarpMost | null);
    else if (name === "control") {
      // sticks (what the pilot's own would be) and aims (where to hold, where to point)
      const { place, point, ...sticks } = (is ?? {}) as Record<string, unknown>;
      setWanted(is && Object.keys(sticks).length ? sticks : null);
      setAims(aimsOf(is));
    } else setFactor(name, is as number | null, key);
  }
  return true;
}
