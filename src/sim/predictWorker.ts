import "../plugins/buildings";
import { chain, type Step } from "./queue";
import { transferWindows, type TransferInput } from "./transfer";
/// <reference lib="webworker" />
import { trackOf } from "./idle";
import type { FlightSave } from "./protocol";
import { bodyAim, closestApproach, shipAim } from "./mapTools";
import { predict, type Patch } from "./predict";
import { judgeLanding, type Lander, type PathEnd } from "./landing";
import { setSites, type Site } from "../terrain/sites";
import { useLevel, type Level } from "./bodies";
import type { Vec3 } from "./vec";
import { groundUnder } from "../terrain/height";
import { landToFly, toFly, type Push, type Suborbital } from "./suborbital";
import { BODIES } from "./bodies";
import {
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
export type PredictRequest =
  | { id: number; kind: "path"; body: number; r: Vec3; v: Vec3; t: number }
  | {
      id: number;
      kind: "approach";
      paths: Patch[][];
      target: number | Patch[];
      t: number;
    } // a body, or a ship's path
  | { id: number; kind: "track"; save: FlightSave }
  | { id: number; kind: "chain"; path: Patch[]; tMin: number; steps: Step[] }
  | { id: number; kind: "windows"; from: TransferInput }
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
  | { id: number; kind: "level"; level: Level }
  | { id: number; kind: "sites"; sites: Site[] };

self.onmessage = (ev: MessageEvent<PredictRequest>) => {
  const m = ev.data;
  if (m.kind === "sites") setSites(m.sites);
  if (m.kind === "level") useLevel(m.level);
  const result =
    m.kind === "sites" || m.kind === "level"
      ? null
      : m.kind === "path"
        ? predict(m.body, m.r, m.v, m.t)
        : m.kind === "landing"
          ? m.ways.map((w) => w && judgeLanding(w.ship, w.path, m.t))
          : m.kind === "prove"
            ? prove(m.rec, m.to, m.craft, m.ship, m.route)
            : m.kind === "auto"
              ? planFlight(m.route, m.auto, m.craft)
              : m.kind === "suborbital"
                ? toFly(BODIES[m.body], m.from, m.to, m.t, m.push, (p) =>
                    groundUnder(m.body, p),
                  )
                : m.kind === "landAgain"
                  ? landToFly(BODIES[m.body], m.f, m.s, m.to, m.push)
                  : m.kind === "windows"
                    ? transferWindows(m.from)
                    : m.kind === "chain"
                      ? chain(m.path, m.tMin, m.steps)
                      : m.kind === "track"
                        ? trackOf(m.save)
                        : m.paths.map((p) =>
                            closestApproach(
                              p,
                              typeof m.target === "number"
                                ? bodyAim(m.target)
                                : shipAim(m.target),
                              m.t,
                            ),
                          );
  (self as unknown as Worker).postMessage({ id: m.id, result });
};
