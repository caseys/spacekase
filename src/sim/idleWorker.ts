/// <reference lib="webworker" />
import "../plugins/buildings";
import type { Compiled } from "../vessel/craft";
import { setSites, type Site } from "../terrain/sites";
import { useLevel, type Level } from "./bodies";
import { Flight } from "./flight";
import { sendValue } from "./valueMsg";
import { clearValues } from "./values";
import type { FlightSave, ValueMsg } from "./protocol";
import { dot } from "./vec";

/**
 * A ship nobody is flying has come down to the air or the ground: fly it on, hands off, until it is at rest, gone,
 * or back on a clear path. In a worker of its own, because plugins' hooks belong to the one flight in each.
 */
export interface IdleRun {
  id: number;
  craft: Compiled;
  save: FlightSave;
  sites: Site[];
  level: Level;
  /** What holds in the air and the limits, as the flown ship has them: the same air for every ship. */
  values?: ValueMsg[];
  /** Only work out what it uses and makes left to itself: it has just come apart from another. */ settle?: boolean;
}
/** save: how it came out, at the time it did (null: destroyed, at time t). */
export interface IdleDone {
  id: number;
  save: FlightSave | null;
  t: number;
  why: string;
}

const MOST = 6 * 3600; // s: after that it is given up as lost

self.onmessage = (ev: MessageEvent<IdleRun>) => {
  const { id, craft, save, sites, level, settle, values } = ev.data;
  setSites(sites);
  useLevel(level);
  clearValues();
  // (faults, and rates said of a part by its place, are the flown ship's alone)
  values
    ?.filter((v) => v.name !== "faults" && !v.key?.includes("#"))
    .forEach(sendValue);
  const f = new Flight(craft);
  f.modules.watched = false; // nobody flies it: modules hear nothing
  f.restore({ ...save, throttle: 0, sas: "plane" }, ""); // with wings it glides, wings level; without, this only holds it still
  if (settle) {
    return (self as unknown as Worker).postMessage({
      id,
      save: f.save(),
      t: f.t,
      why: "",
    } satisfies IdleDone);
  }
  let out: IdleDone | null = null;
  let why = "never heard from again";
  while (!out && f.t < save.t + MOST) {
    f.warp = 4;
    const t = f.t;
    f.tick(0.05);
    if (f.mode === "destroyed") {
      for (const e of f.snapshot().events) {
        if (e.type === "destroyed") {
          why =
            e.reason === "aero"
              ? "broke up in the air"
              : e.reason === "burnup"
                ? "burned up"
                : e.reason;
        }
      }
      break;
    }
    // At rest; or out of the air again and climbing, where its orbit can carry it.
    if (
      f.mode === "landed" ||
      (f.mode === "rails" && dot(f.r, f.v) > 0 && f.t > save.t + 1)
    ) {
      out = { id, save: f.save(), t: f.t, why: "" };
    }
    if (f.t === t && !out) break;
  }
  (self as unknown as Worker).postMessage(
    out ?? ({ id, save: null, t: f.t, why } satisfies IdleDone),
  );
};
