import "../plugins/buildings";
import { setImpacts, type Hole } from "../terrain/impacts";
import { chain, type Step } from "./queue";
import { transferWindows, type TransferInput } from "./transfer";
/// <reference lib="webworker" />
import { launchWindows } from "./plan";
import type { Stage } from "./climb";
import { trackOf } from "./idle";
import type { FlightSave } from "./protocol";
import { bodyAim, closestApproach, shipAim } from "./mapTools";
import { AHEAD, predict, type Patch } from "./predict";
import { judgeLanding, type Lander, type PathEnd } from "./landing";
import { setSites, type Site } from "../terrain/sites";
import { useLevel, type Level } from "./bodies";
import type { Vec3 } from "./vec";
import { groundUnder } from "../terrain/height";
import {
  chartGround,
  layOver,
  OVER,
  type ChartAsk,
  type LayAsk,
} from "../terrain/groundChart";
import {
  landToFly,
  toFly,
  landingPlan,
  type Other,
  type Push,
  type Suborbital,
} from "./suborbital";
import { BODIES } from "./bodies";
import {
  LOST,
  planFlight,
  prove,
  type Auto,
  type Rec,
  type Route,
} from "../world/routes";
import type { Craft } from "../vessel/craft";

// Trajectory prediction off the main thread: a low pass through the terrain shell searches for
// the impact point and could take 5–20 ms, a visible hitch when it ran in the frame loop. The closest
// approaches to the target (hundreds of samples per patch) run here too.
/** What a coasting ship's path follows from (trackOf). */
type Coasting = Pick<FlightSave, "body" | "r" | "v" | "t" | "dock">;
export type PredictRequest =
  | { id: number; kind: "path"; body: number; r: Vec3; v: Vec3; t: number }
  | {
      id: number;
      kind: "approach";
      paths: Patch[][];
      target: number | Patch[];
      t: number;
    } // a body, or a ship's path
  | { id: number; kind: "track"; save: Coasting }
  | { id: number; kind: "chain"; path: Patch[]; tMin: number; steps: Step[] }
  | { id: number; kind: "windows"; from: TransferInput }
  | {
      id: number;
      kind: "launch";
      /** Fixed to the world, a unit vector. */ site: Vec3;
      body: number;
      track: Patch[];
      craft: Stage[];
      t: number;
      beside: boolean;
    }
  | {
      id: number;
      kind: "landing";
      ways: ({ ship: Lander; path: PathEnd } | null)[];
      t: number;
    }
  | {
      id: number;
      kind: "prove";
      rec: Rec;
      to: string;
      craft: Craft;
      ship: string;
      route: string;
    }
  | {
      id: number;
      kind: "auto";
      route: Route;
      auto: Auto;
      /** The ship, for a hop. */ craft?: Craft;
    }
  | {
      id: number;
      kind: "suborbital";
      body: number;
      from: Vec3;
      to: Vec3;
      t: number;
      push: Push;
    }
  | {
      id: number;
      kind: "landAgain";
      body: number;
      f: Suborbital;
      s: { t: number; r: Vec3; v: Vec3 };
      to: Vec3;
      push: Push;
    }
  | {
      id: number;
      kind: "landPlan";
      body: number;
      s: { t: number; r: Vec3; v: Vec3 };
      td: number;
      ship: Lander;
      to?: Vec3;
      until?: number;
      other?: Other;
    }
  | { id: number; kind: "chart"; of: ChartAsk }
  | { id: number; kind: "lay"; of: LayAsk }
  | { id: number; kind: "level"; level: Level }
  | { id: number; kind: "sites"; sites: Site[] }
  | { id: number; kind: "impacts"; impacts: Hole[] };

const answer = (id: number, result: unknown, give: Transferable[] = []) =>
  (self as unknown as Worker).postMessage({ id, result }, give);

/** Work for the ground map: a slice at a time, each a message to itself, so that whatever was asked meanwhile is answered first. */
interface Slow {
  run: Generator<void, void>;
  /** Begin it anew: the ground is another. */
  anew?(): Generator<void, void>;
}
const slow: Slow[] = [];
const { port1, port2 } = new MessageChannel();
port1.onmessage = () => {
  let done: boolean | undefined = true; // (also if it throws)
  try {
    done = slow[0].run.next().done;
  } finally {
    if (done) slow.shift();
    if (slow.length) port2.postMessage(0);
  }
};
function later(run: () => Generator<void, void>, ofGround: boolean) {
  slow.push({ run: run(), anew: ofGround ? run : undefined });
  if (slow.length === 1) port2.postMessage(0);
}
function* chartFor(id: number, of: ChartAsk) {
  const c = yield* chartGround(of);
  answer(id, c, [c.land.buffer, c.hatch.buffer]);
}
/** null: no canvas to be had here (an older Safari); the page does it. */
function* layFor(id: number, of: LayAsk) {
  const g =
    typeof OffscreenCanvas === "undefined"
      ? null
      : new OffscreenCanvas(OVER, OVER).getContext("2d", {
          willReadFrequently: true,
        });
  if (!g) return answer(id, null);
  const out = yield* layOver(g, of);
  answer(id, out, [out.buffer]);
}

/** A trip that can't be read may throw: said, not thrown, or whoever else waits for an answer gets none either. */
function planAuto(route: Route, auto: Auto, craft?: Craft) {
  try {
    return planFlight(route, auto, craft);
  } catch (e) {
    if (route.hop || !route.lost) throw e;
    return LOST;
  }
}

self.onmessage = (ev: MessageEvent<PredictRequest>) => {
  const m = ev.data;
  if (m.kind === "sites") setSites(m.sites);
  if (m.kind === "impacts") setImpacts(m.impacts);
  if (m.kind === "level") useLevel(m.level);
  if (m.kind === "sites" || m.kind === "level")
    for (const x of slow) if (x.anew) x.run = x.anew();
  if (m.kind === "chart") return later(() => chartFor(m.id, m.of), true);
  if (m.kind === "lay") return later(() => layFor(m.id, m.of), false);
  const result =
    m.kind === "sites" || m.kind === "level" || m.kind === "impacts"
      ? null
      : m.kind === "path"
        ? predict(m.body, m.r, m.v, m.t, undefined, AHEAD)
        : m.kind === "landing"
          ? m.ways.map((w) => w && judgeLanding(w.ship, w.path, m.t))
          : m.kind === "prove"
            ? prove(m.rec, m.to, m.craft, m.ship, m.route)
            : m.kind === "auto"
              ? planAuto(m.route, m.auto, m.craft)
              : m.kind === "suborbital"
                ? toFly(BODIES[m.body], m.from, m.to, m.t, m.push, (p) =>
                    groundUnder(m.body, p),
                  )
                : m.kind === "landAgain"
                  ? landToFly(BODIES[m.body], m.f, m.s, m.to, m.push, (p) =>
                      groundUnder(m.body, p),
                    )
                  : m.kind === "landPlan"
                    ? landingPlan(
                        BODIES[m.body],
                        m.s,
                        m.td,
                        m.ship,
                        (p) => groundUnder(m.body, p),
                        m.to,
                        m.until,
                        m.other,
                      )
                    : m.kind === "windows"
                      ? transferWindows(m.from)
                      : m.kind === "launch"
                        ? launchWindows(
                            m.site,
                            BODIES[m.body],
                            m.track,
                            m.craft,
                            m.t,
                            m.beside,
                          )
                        : m.kind === "chain"
                          ? chain(m.path, m.tMin, m.steps)
                          : m.kind === "track"
                            ? trackOf(m.save as FlightSave)
                            : m.paths.map((p) =>
                                closestApproach(
                                  p,
                                  typeof m.target === "number"
                                    ? bodyAim(m.target)
                                    : shipAim(m.target),
                                  m.t,
                                ),
                              );
  answer(m.id, result);
};
