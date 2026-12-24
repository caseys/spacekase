import type { Patch } from "../sim/predict";
import type { Vec3 } from "../sim/vec";
import { add, len, sub } from "../sim/vec";
import { BODIES, bodyPos } from "../sim/bodies";
import { fmtDist, fmtTime } from "../ui/hud";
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
import { refused } from "./simLink";
import type { PlanNow } from "./vrMapPlan";
import type { MapRoomHost } from "./vrMapRoom";

/** What the headset's map asks of main.ts, which does it for the page's map too. */
type Same =
  | "map"
  | "picked"
  | "addNode"
  | "editNode"
  | "rate"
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
  missed(n: ManeuverNode): boolean;
  burnTime(dv: number): number;
  burnName(n: ManeuverNode): string;
  shipName(id: string): string | null | undefined;
  shipAt(id: string, t: number): Vec3 | null;
  /** The burn that comes next, of those that work themselves out. */
  next(): string | null;
  names: Record<string, string>;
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
const orbitOf = (p: Patch) => {
  const { radius } = BODIES[p.body];
  const low = `Pe ${fmtDist(p.el.periapsis - radius)}`;
  return p.el.e < 1 ? `Ap ${fmtDist(p.el.apoapsis - radius)} · ${low}` : low;
};

function burnNow(h: MapHooks, n: ManeuverNode): PlanNow["burn"] {
  const gone = h.missed(n);
  const dv = Math.hypot(n.pg, n.nm, n.rd);
  const long = h.burnTime(dv);
  const name = h.burnName(n);
  return {
    name: queue.length > 1 ? `${queue.indexOf(n) + 1}. ${name}` : name,
    dv,
    starts: Math.round(n.t - h.at().t - long / 2),
    length: Math.round(long),
    axes: WAYS.map(([name, k], i) => ({
      name,
      color: h.colors[i],
      dv: +n[k].toFixed(1),
    })),
    after: gone
      ? "Missed"
      : (n.err ?? (n.path.length ? orbitOf(n.path[0]) : "")),
    bad: gone || !!n.err,
    auto: autoExec,
  };
}
function targetNow(h: MapHooks): PlanNow["target"] {
  if (target === null && targetShip === null) return null;
  const { t, r } = h.at();
  const at =
    target === null ? h.shipAt(targetShip!, t) : bodyPos(BODIES[target], t);
  const rows: [string, string][] = [];
  if (at)
    rows.push([
      "Distance",
      fmtDist(len(sub(at, add(bodyPos(BODIES[snap!.body], t), r)))),
    ]);
  const near = caPlan ?? caCur;
  if (near)
    rows.push(
      ["Closest", fmtDist(near.dist)],
      ["In", fmtTime(Math.max(0, Math.round(near.t - t)))],
      ["Speed there", `${Math.round(near.relSpeed)} m/s`],
    );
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
  const next = h.next();
  const trip = h.trip();
  const offers = ["circ-ap", "circ-pe"].filter((a) => a !== next);
  return {
    burn: n && burnNow(h, n),
    offers: [
      ...(next ? [{ name: h.names[next], act: next }] : []),
      { name: "Burn at Ap", act: "ap" },
      { name: "Burn at Pe", act: "pe" },
      ...offers.map((act) => ({ name: h.names[act], act })),
    ],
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
