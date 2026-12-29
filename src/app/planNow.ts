/** What the cockpit's PLAN and TARGETS pages show, and what their keys do (render/planPage.ts). */
import { BODIES, bodyPos, planetOf } from "../sim/bodies";
import type { Snapshot } from "../sim/protocol";
import { add, len, sub, type Vec3 } from "../sim/vec";
import type { Aimable, PlanDo, PlanShown } from "../render/planPage";
import { fmtDist } from "../ui/hud";
import {
  autoExec,
  live,
  queue,
  setPickedId,
  target,
  targetShip,
  type ManeuverNode,
} from "./ctx";
import {
  addAtApsis,
  burnName,
  burnSays,
  editNode,
  queueView,
  roundsOf,
  shiftNode,
} from "./nodePanel";
import { online } from "./online";
import { shipWorld } from "./othersView";
import { refused } from "./simLink";
import { picked, planAgain, planBusy, preset, removeNode } from "./targeting";
import { worldsToAimAt } from "./targets";
import { next, offersNow, PRESET_NAMES } from "./transferTab";
import { landable } from "../sim/suborbital";
import { canLand, landRefused } from "./autoBurn";
import { ownSites } from "./worldNow";

const AXES = ["pg", "nm", "rd"] as const;

/** The burn planned by that one of the Circularize keys, if there is one. */
const circled = (act: string): ManeuverNode | undefined =>
  queue.find((n) => {
    const r = n.recipe;
    return (
      !n.hand &&
      (r?.kind === "circularize" || r?.kind === "capture") &&
      r.ap === (act === "circ-ap")
    );
  });
/** For the board's Circularize keys: planned, could be, or not from here (null). */
export const circleLit = (act: string) =>
  circled(act)
    ? true
    : offersNow().list.some((o) => o.act === act && o.ready)
      ? false
      : null;
/** Pressed: plans that burn, or drops the one it planned. */
export function circleKey(act: string) {
  const n = circled(act);
  if (!n) return preset(act);
  if (!refused()) removeNode(n);
}

export function planNow(s: Snapshot): PlanShown {
  const n = picked();
  const offered = offersNow();
  // Land where the flat card has it, after the two for a round orbit.
  const list = [...offered.list];
  if (landable(s.body))
    list.splice(2, 0, {
      act: "land",
      name: PRESET_NAMES.land.toUpperCase(),
      label: PRESET_NAMES.land,
      note: "",
      ready: canLand(s) && !queue.length,
    });
  // (the cockpit says it in capitals)
  const no = landRefused();
  const why =
    no || (s.ground || planBusy ? offered.why.toUpperCase() : offered.why);
  if (!n) return { burn: null, offers: list, next, why };
  const { early, more } = roundsOf(n);
  const says = burnSays(n);
  return {
    burn: {
      name: burnName(n),
      n: queue.indexOf(n) + 1,
      of: queue.length,
      in: n.t - s.t,
      dv: says.dv,
      enough: queueView().enough,
      axes: AXES.map((k) => n[k]) as [number, number, number],
      after: says.why || says.orbit,
      bad: says.bad,
      refused: no,
      auto: autoExec,
      early,
      later: more,
    },
    offers: list,
    next,
    why,
  };
}
export const planDo: PlanDo = {
  offer: (act) => {
    if (act === "ap" || act === "pe") addAtApsis(act);
    else preset(act);
  },
  push: (axis, by) =>
    editNode((n) => {
      n[AXES[axis]] += by;
    }),
  move: (by) =>
    editNode((n) => {
      n.t += by;
    }),
  round: shiftNode,
  other: () => {
    const n = picked();
    if (n) setPickedId(queue[(queue.indexOf(n) + 1) % queue.length].id);
  },
  drop: () => {
    const n = picked();
    if (n && !refused()) removeNode(n);
  },
  again: () => {
    const n = picked();
    if (n) planAgain(n);
  },
};

/** What can be aimed at: the worlds round this planet, then ships and sites, then the rest. */
export function aimables(s: Snapshot): Aimable[] {
  const B = BODIES[s.body];
  const me = add(bodyPos(B, s.t), s.r);
  const off = (r: Vec3 | undefined) => (r ? fmtDist(len(sub(r, me))) : "");
  const worlds = worldsToAimAt(B, target, !!online?.playing()).map((o) => {
    const b = BODIES[+o.i.slice(4)];
    return {
      near: planetOf(b) === planetOf(B),
      row: {
        id: o.i,
        name: b.name,
        deep: o.deep ?? 0,
        on: b.id === target,
        far: () => off(bodyPos(b, s.t)),
      },
    };
  });
  const ship = (id: string, name: string): Aimable => ({
    id: `ship${id}`,
    name,
    deep: 0,
    on: id === targetShip,
    far: () => off(shipWorld(id, s.t)?.r),
  });
  return [
    ...worlds.filter((w) => w.near).map((w) => w.row),
    ...[...live.idle.values()]
      .filter((i) => i.craft)
      .map((i) => ship(i.v.id, i.v.name)),
    ...(online?.targets.ships ?? []).map((o) => ship(o.i.slice(4), o.name)),
    ...ownSites().map((x) => ship(`site:${x.id}`, x.name)),
    ...worlds.filter((w) => !w.near).map((w) => w.row),
  ];
}
