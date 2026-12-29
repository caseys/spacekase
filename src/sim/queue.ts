import { BODIES, stepsInto } from "./bodies";
import { planReturn } from "./goHome";
import { propagate, timeToPeAp } from "./kepler";
import { burnAxes, planBurn, planToShip, type PlanNode } from "./plan";
import { AHEAD, goesRound, predict, stateAt, type Patch } from "./predict";
import { planTransfer } from "./transfer";
import { Vec3, add, scale } from "./vec";
import type { Phase } from "../vessel/craft";

// Several burns in a row, each on the path the one before it leaves. No DOM: the chain runs in the predict worker.

/** align, meet, match: another ship's orbit plane, its place, its speed. */
export type BurnKind =
  | "manual"
  | "circularize"
  | "capture"
  | "planes"
  | "intercept"
  | "transfer"
  | "return"
  | "align"
  | "meet"
  | "match";
/** What a preset is for, so that it can be worked out again when the path before it changes. after: not before this time. */
export type Recipe =
  | { kind: "circularize"; ap: boolean; body: number; after?: number }
  | { kind: "capture"; ap: boolean; body: number; after?: number }
  | { kind: "planes" | "intercept"; target: number; after?: number }
  | { kind: "align" | "meet" | "match"; ship: string; after?: number }
  | {
      kind: "transfer";
      target: number;
      td: number;
      tof: number;
      after?: number;
    }
  | { kind: "return"; body: number; after?: number }
  /** A meeting with a ship set off from it or hurried: see ShipPlanInput (src/sim/plan.ts). */
  | {
      kind: "meet";
      ship: string;
      after?: number;
      offset?: number;
      within?: number;
    };
/** solve: work the recipe out anew; otherwise the numbers are taken as they are. track: the path of the ship it is about, as it is now (null: it is on none). */
export interface Step extends PlanNode {
  recipe: Recipe | null;
  solve: boolean;
  track?: Patch[] | null;
}
export type StepResult =
  | {
      node: PlanNode;
      note: string;
      body: number;
      r: Vec3;
      v: Vec3;
      dv: Vec3;
      path: Patch[];
    }
  | { error: string };

/** Soonest a burn may follow the one before it. */
export const GAP = 30;

const steady = (p: Patch) => p.end === "none" && p.el.e < 1;
/** The path's first stretch round a body that is still to come at time t. */
const stretch = (ps: Patch[], body: number, t: number) =>
  ps.find((p) => p.body === body && (p.t1 > t || steady(p))) ?? null;
/** The steady orbit a path comes to, if it does: one that goes round before anything changes it. */
export const endOrbit = (ps: Patch[]): Patch | null => {
  return ps.find(goesRound) ?? null;
};
/** Where Circularize goes: the body about to be met, if any; else the first stretch with that point still ahead. */
export function roundAt(
  ps: Patch[],
  ap: boolean,
  t: number,
): { patch: Patch; t: number; dv: number } | null {
  const met = ap
    ? undefined
    : ps.find(
        (p, i) =>
          i > 0 &&
          stepsInto(BODIES[p.body], ps[i - 1].body) &&
          !goesRound(ps[i - 1]), // (rounds from now is not about to)
      );
  for (const p of met ? [met] : ps) {
    const c = roundIn(p, ap, t);
    if (c) return { patch: p, ...c };
  }
  return null;
}
/** The pure prograde or retrograde burn at that point of this stretch that makes the orbit round. */
function roundIn(
  p: Patch,
  ap: boolean,
  after: number,
): { t: number; dv: number } | null {
  const { el } = p;
  const mu = BODIES[p.body].mu;
  if (ap ? el.e >= 1 : p.end === "impact") return null;
  const t0 = Math.max(p.t0, after);
  const s = propagate(p.r0, p.v0, t0 - p.t0, mu);
  const tt = timeToPeAp(s.r, s.v, mu);
  const dt = ap ? tt.toAp : tt.toPe;
  const rr = ap ? el.apoapsis : el.periapsis;
  if (!isFinite(dt) || dt <= 0 || (p.end === "soi" && t0 + dt > p.t1))
    return null;
  return {
    t: t0 + dt,
    dv: Math.sqrt(mu / rr) - Math.sqrt(mu * (2 / rr - 1 / el.a)),
  };
}

/** Prograde / normal / radial-out unit vectors for a state. */
export function frameAt(r: Vec3, v: Vec3) {
  const [P, N, R] = burnAxes(r, v);
  return { P, N, R };
}

function solve(
  q: Recipe,
  ps: Patch[],
  tMin: number,
  track?: Patch[] | null,
): { node: PlanNode; note: string } | { error: string } {
  const after = Math.max(tMin, q.after ?? 0);
  if (q.kind === "circularize" || q.kind === "capture") {
    const B = BODIES[q.body];
    for (const p of ps) {
      const c = p.body === q.body ? roundIn(p, q.ap, after) : null;
      if (c) return { node: { t: c.t, pg: c.dv, nm: 0, rd: 0 }, note: "" };
    }
    if (!ps.some((p) => p.body === q.body))
      return { error: `The path no longer gets to ${B.name}` };
    return {
      error: `The path has no ${q.ap ? "high" : "low"} point ahead at ${B.name}`,
    };
  }
  if ("ship" in q) {
    if (!track?.length) return { error: "The target is not in orbit" };
    const on = stateAt(track, after)?.patch.body;
    const p = on === undefined ? null : stretch(ps, on, after);
    if (!p)
      return { error: "The path does not go round what the target orbits" };
    const t = Math.max(p.t0, after);
    const s = propagate(p.r0, p.v0, t - p.t0, BODIES[p.body].mu);
    return planToShip({
      kind: q.kind,
      path: ps,
      after,
      body: p.body,
      r: s.r,
      v: s.v,
      t,
      tMax: steady(p) ? Number.MAX_VALUE : p.t1,
      track,
      ...("offset" in q && { offset: q.offset, within: q.within }),
    });
  }
  const body =
    q.kind === "return"
      ? q.body
      : q.kind === "transfer"
        ? null
        : BODIES[q.target].parent!;
  // A trip to another planet starts from the orbit the path ends in.
  const p = body === null ? endOrbit(ps) : stretch(ps, body, after);
  if (!p) {
    return {
      error:
        body === null
          ? "Get into a steady orbit first"
          : `The path no longer goes round ${BODIES[body].name}`,
    };
  }
  const t = Math.max(p.t0, after);
  const s = propagate(p.r0, p.v0, t - p.t0, BODIES[p.body].mu);
  if (q.kind === "return") {
    return goesRound(p)
      ? planReturn(p.body, s.r, s.v, t)
      : { error: `Get into orbit around ${BODIES[p.body].name} first` };
  }
  if (q.kind === "transfer") {
    const to = planTransfer(
      { from: p.body, to: q.target, t, r: s.r, v: s.v },
      q.td,
      q.tof,
    );
    return "node" in to && !steady(p) && to.node.t > p.t1
      ? { error: "This orbit comes to another world before then" }
      : to;
  }
  return planBurn({
    kind: q.kind,
    body: p.body,
    r: s.r,
    v: s.v,
    t,
    target: q.target,
    tMax: steady(p) ? Number.MAX_VALUE : p.t1,
  });
}

/** Burn after burn, from a path: each gets its numbers (worked out, or kept) and the path it leaves. The first that can't be flown ends it. */
export function chain(
  from: Patch[],
  tMin: number,
  steps: Step[],
): StepResult[] {
  const out: StepResult[] = [];
  let ps = from;
  for (const st of steps) {
    const got =
      st.solve && st.recipe
        ? solve(st.recipe, ps, tMin, st.track)
        : { node: { t: st.t, pg: st.pg, nm: st.nm, rd: st.rd }, note: "" };
    if ("error" in got) {
      out.push(got);
      break;
    }
    const n = got.node;
    const s = n.t < tMin - GAP ? null : stateAt(ps, n.t);
    if (!s) {
      out.push({
        error:
          n.t < tMin - GAP
            ? "Comes before the burn ahead of it"
            : "The path ends before this burn",
      });
      break;
    }
    const f = frameAt(s.r, s.v);
    const dv = add(add(scale(f.P, n.pg), scale(f.N, n.nm)), scale(f.R, n.rd));
    const v = add(s.v, dv);
    if (
      ![n.t, ...s.r, ...v].every(Number.isFinite) ||
      !(Math.hypot(...v) > 1e-6)
    ) {
      out.push({ error: "This burn can't be worked out" });
      break;
    }
    ps = predict(s.patch.body, s.r, v, n.t, undefined, AHEAD);
    out.push({
      node: n,
      note: got.note,
      body: s.patch.body,
      r: s.r,
      v: s.v,
      dv,
      path: ps,
    });
    tMin = n.t + GAP;
  }
  return out;
}

/**
 * The stages a burn is timed by, both lists from the same stage on: what each can burn now (able), then what that leaves in its
 * tanks, as if all its engines ran. So no burn is timed shorter than what is in the tanks would take, and begins too late.
 */
export const timedStages = (tanks: Phase[], now: Phase[]): Phase[] =>
  tanks.flatMap((all, i) => {
    const p = now[i];
    if (!(p.mdot > 0)) return [all];
    const dv = all.dv - p.dv;
    const burnt = all.burnt - p.burnt;
    const m0 = p.m0 - p.burnt;
    // (the same propellant for fewer m/s is burned too: nothing is left)
    if (!(dv > 1e-6 && burnt > 1e-3)) return [p];
    const rest = {
      ...all,
      dv,
      dvSL: all.dvSL - p.dvSL,
      m0,
      twr: (all.twr * all.m0) / m0,
      twrSL: (all.twrSL * all.m0) / m0,
      burnt,
      burn: (all.burn * burnt) / all.burnt,
    };
    return [p, rest];
  });
/** Burn times for one burn after another, stage by stage. Short: the propellant runs out on the way. */
export function burnTimes(
  stages: { dv: number; F: number; mdot: number; m0: number }[],
  dvs: number[],
): number[] {
  let k = 0;
  let used = 0;
  return dvs.map((dv) => {
    let time = 0;
    while (dv > 1e-6 && k < stages.length) {
      const s = stages[k];
      const part = Math.min(dv, s.dv - used);
      if (s.mdot > 0 && part > 0) {
        const ve = s.F / s.mdot;
        time +=
          (s.m0 / s.mdot) * Math.exp(-used / ve) * (1 - Math.exp(-part / ve));
        used += part;
        dv -= part;
      }
      if (dv > 1e-6) {
        k++;
        used = 0;
      }
    }
    return time;
  });
}

/** For other code to look at, not to change: what is planned, in order. list[0] is the one Warp and Auto burn use. */
export interface ManeuverView {
  id: number;
  kind: BurnKind;
  body: number; // where it is burned
  target: number | null; // where it leads
  t: number; // world time the burn starts, s
  dv: number; // m/s still to burn
  burn: number; // s
  state: "ready" | "burning" | "missed" | "unreachable";
}
export interface QueueView {
  list: ManeuverView[];
  total: number;
  left: number;
  enough: boolean;
}
