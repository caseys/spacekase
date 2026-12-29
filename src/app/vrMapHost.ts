import type { Patch } from "../sim/predict";
import { len, type Vec3 } from "../sim/vec";
import { BODIES } from "../sim/bodies";
import {
  autoExec,
  caCur,
  caPlan,
  patches,
  queue,
  snap,
  target,
  targetShip,
  type ManeuverNode,
} from "./ctx";
import { passSays, targetSays } from "./frameHud";
import { burnSays } from "./nodePanel";
import { refused } from "./simLink";
import { next, offersNow } from "./transferTab";
import type { PlanNow } from "./vrMapPlan";
import type { MapRoomHost } from "./vrMapRoom";

/** What the headset's map asks of main.ts, which does it for the page's map too. */
type Same =
  | "map"
  | "picked"
  | "addNode"
  | "editNode"
  | "pull"
  | "colors"
  | "crew"
  | "shine"
  | "warp"
  | "auto"
  | "planTrip"
  | "warpTrip";
export interface MapHooks extends Pick<MapRoomHost, Same> {
  /** The time shown, and where the ship is round its world. */
  at(): { t: number; r: Vec3 };
  /** The path before burn i, and from when on a burn could go there. */
  path(i: number): [Patch[], number];
  burnName(n: ManeuverNode): string;
  /** What an arm caught, while the burn is as it was then. */
  caught(n: ManeuverNode): string | null;
  shipName(id: string): string | null | undefined;
  trip(): Omit<NonNullable<PlanNow["trip"]>, "now"> | null;
  preset(act: string): void;
  addAtApsis(a: "ap" | "pe"): void;
  removeNode(n: ManeuverNode): void;
  planAgain(n: ManeuverNode): void;
}
const WAYS = [
  ["Prograde", "pg"],
  ["Normal", "nm"],
  ["Radial", "rd"],
] as const;

function burnNow(h: MapHooks, n: ManeuverNode): PlanNow["burn"] {
  const says = burnSays(n);
  const name = h.burnName(n);
  return {
    name: queue.length > 1 ? `${queue.indexOf(n) + 1}. ${name}` : name,
    // (as it is shown: it changes all the while it is flown)
    dv: +says.dv.toFixed(1),
    starts: Math.round(says.startsIn),
    length: Math.round(says.burn),
    axes: WAYS.map(([name, k], i) => ({
      name,
      color: h.colors[i],
      dv: +n[k].toFixed(1),
    })),
    after: says.why || (h.caught(n) ?? says.orbit),
    bad: says.bad,
    again: says.again,
    auto: autoExec,
  };
}
function targetNow(h: MapHooks): PlanNow["target"] {
  if (target === null && targetShip === null) return null;
  const { t, r } = h.at();
  const says = targetSays(t, r);
  const rows: [string, string][] = says ? [["Distance", says.dist]] : [];
  const near = caPlan ?? caCur;
  if (near) {
    const { dist, wait, speed } = passSays(near, t);
    rows.push(["Closest", dist], ["In", wait], ["Speed there", speed]);
  }
  return {
    name:
      target === null
        ? (h.shipName(targetShip!) ?? "Ship")
        : BODIES[target].name,
    ship: target === null,
    rows,
  };
}
function planNow(h: MapHooks): PlanNow {
  const n = h.picked();
  const trip = h.trip();
  const { list, why } = offersNow();
  return {
    burn: n && burnNow(h, n),
    offers: list,
    next,
    why,
    target: targetNow(h),
    trip: trip && { ...trip, now: h.at().t },
  };
}

export const mapHost = (h: MapHooks): MapRoomHost => ({
  ...h,
  plan: () => planNow(h),
  time: () => h.at().t,
  ship: () => ({ body: snap!.body, r: h.at().r }),
  reach: () => {
    const B = BODIES[snap!.body];
    const far = [patches, ...queue.map((n) => n.path)]
      .flatMap((ps) => ps.slice(0, 1))
      .filter((p) => p.body === B.id && p.el.e < 1)
      .map((p) => Math.min(p.el.apoapsis, B.soi));
    return Math.max(B.radius * 1.35, len(h.at().r), ...far);
  },
  target: () => target,
  paths: () =>
    snap!.ground
      ? []
      : Array.from({ length: queue.length + 1 }, (_, i) => {
          const [ps, from] = h.path(i);
          return {
            i,
            ps,
            from,
            till: i < queue.length ? queue[i].t : Infinity,
          };
        }).slice(+!!queue.at(0)?.begun),
  offer: (a) => {
    if (a === "ap" || a === "pe") h.addAtApsis(a);
    else h.preset(a);
  },
  drop: () => {
    const n = h.picked();
    if (n && !refused()) h.removeNode(n);
  },
  again: () => {
    const n = h.picked();
    if (n) h.planAgain(n);
  },
});
