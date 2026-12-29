/// <reference lib="webworker" />
import { setImpacts, type Hole } from "../terrain/impacts";
import "../plugins/buildings";
import { isPerson, type Compiled, type Craft } from "../vessel/craft";
import { ownPose } from "../vessel/pose";
import { setSites, type Site } from "../terrain/sites";
import { useLevel, type Level } from "./bodies";
import { Flight } from "./flight";
import { sendValue } from "./valueMsg";
import { clearValues } from "./values";
import type { FlightSave, ValueMsg } from "./protocol";
import { dot } from "./vec";
import { flyPass, type Pass, type PassOrder } from "./airPass";

/**
 * A ship nobody is flying has come down to the air or the ground: fly it on, hands off, until it is at rest, gone,
 * or back on a clear path. In a worker of its own, because plugins' hooks belong to the one flight in each.
 */
export interface IdleRun {
  id: number;
  craft: Compiled;
  save: FlightSave;
  sites: Site[];
  /** The holes in the ground. */ impacts?: readonly Hole[];
  level: Level;
  /** What holds in the air and the limits, as the flown ship has them: the same air for every ship. */
  values?: ValueMsg[];
  /** Only work out what it uses and makes left to itself: it has just come apart from another. */ settle?: boolean;
  /** Only what the air ahead does to the path of the flown ship. */ pass?: PassOrder;
}
/** save: how it came out, at the time it did (null: destroyed, at time t). */
export interface IdleDone {
  id: number;
  save: FlightSave | null;
  t: number;
  why: string;
  pass?: Pass;
}
/**
 * An IdleRun as it is sent. The sites and the holes are left out while they are those sent last; the ship and its design too, for a pass, and for
 * one that goes on with another (`on`), which has them already. Any other run is of a ship of its own: it is sent, and not kept.
 */
export type IdleAsk = Omit<IdleRun, "craft" | "sites" | "pass"> &
  Partial<Pick<IdleRun, "craft" | "sites">> & {
    pass?: Omit<PassOrder, "craft"> & { craft?: Craft };
  };
type Rest = NonNullable<Pass["rest"]>;
/** An IdleDone as it is sent. pts: PER_POINT numbers each (t, r, v), handed over. rest: its ship and design only if it broke in two. */
export type IdleSaid = Omit<IdleDone, "pass"> & {
  pass?: Omit<Pass, "pts" | "rest"> & {
    pts: Float64Array<ArrayBuffer>;
    rest: (Pick<Rest, "id" | "save"> & Partial<Rest>) | null;
  };
};
export const PER_POINT = 7;

interface Held {
  c: Compiled;
  craft: Craft;
}
/** The ship of the passes, as last sent. */
const held: Partial<Held> = {};
/** Those of the passes that aren't over, by their rest's `id`: as many as airPass.ts keeps the flights of. */
const open = new Map<number, Held>();
const KEPT = 4;

function pass(
  { id, save }: IdleAsk,
  { craft, ...order }: NonNullable<IdleAsk["pass"]>,
  c: Compiled | undefined,
) {
  if (c) held.c = c;
  if (craft) held.craft = craft;
  const on = order.on ?? -1;
  // (a flight bends the ship it has, if it has joints)
  const has = open.get(on) ?? { c: ownPose(held.c!), craft: held.craft! };
  open.delete(on);
  const { pts, rest, ...flew } = flyPass(unwatched(has.c), save, {
    ...order,
    craft: has.craft,
  });
  if (rest) {
    open.set(rest.id, { c: rest.c, craft: rest.craft });
    for (const old of open.keys()) if (open.size > KEPT) open.delete(old);
  }
  const flat = new Float64Array(pts.length * PER_POINT);
  for (const [i, { t, r, v }] of pts.entries())
    flat.set([t, ...r, ...v], i * PER_POINT);
  const said: IdleSaid = {
    id,
    save: null,
    t: save.t,
    why: "",
    pass: {
      ...flew,
      pts: flat,
      rest: rest && {
        id: rest.id,
        save: rest.save,
        ...(rest.c !== has.c && { c: rest.c }),
        ...(rest.craft !== has.craft && { craft: rest.craft }),
      },
    },
  };
  (self as unknown as Worker).postMessage(said, [flat.buffer]);
}
/** Nobody flies it: modules hear nothing. */
function unwatched(c: Compiled) {
  const f = new Flight(c);
  f.modules.watched = false;
  return f;
}

const MOST = 6 * 3600; // s: after that it is given up as lost

self.onmessage = (ev: MessageEvent<IdleAsk>) => {
  const { id, craft, save, sites, level, settle, values, impacts } = ev.data;
  if (sites) setSites(sites);
  if (impacts) setImpacts(impacts);
  useLevel(level);
  clearValues();
  // (faults, and rates said of a part by its place, are the flown ship's alone)
  values
    ?.filter((v) => v.name !== "faults" && !v.key?.includes("#"))
    .forEach(sendValue);
  if (ev.data.pass) return pass(ev.data, ev.data.pass, craft);
  const f = unwatched(craft!);
  f.unmanned = isPerson(craft!.parts[0]?.def); // (they pull their own parachute)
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
