import type { PartDef } from "./catalog";

/**
 * A wing, tail or control surface whose outline is in its name, as a stand-in's size is in its own (standIn.ts): what a ship
 * from KSP gets in place of its wing panels, at their size here. The builder keeps the wings of fixed sizes. A name may come
 * from a stranger, so every figure is checked: plain numbers within the limits below, in one way of writing only.
 *
 * Its name: base_root_tip_span_sweep[_w][_e_reach_tip_sweep][_f_fuel][_c_from_to_deep..], lengths in m (at most two places): its chord at the root and at the tip, how far
 * out it reaches, and how far the leading edge is back at the tip (less than 0: ahead). _w: a winglet at its tip. _e: its tip bends up into a fin (PartDef fin.ends). _f: tonnes of jet fuel in it. _c: slots cut out of its
 * trailing edge, for the control surfaces that hang there: from and to how far out, and how deep, each.
 */
export type PlanKind = "wing" | "tail" | "fin" | "flap";
export interface Plan {
  kind: PlanKind;
  root: number;
  tip: number;
  span: number;
  sweep: number;
  winglet?: boolean;
  ends?: Ends;
  /** t of jet fuel in it. */ fuel?: number;
  slots?: Slot[];
}
export interface Ends {
  reach: number;
  tip: number;
  sweep: number;
}
export type Slot = [from: number, to: number, deep: number];
const BASE: Record<PlanKind, string> = {
  wing: "wing.plan",
  tail: "tail.plane.plan",
  fin: "tail.fin.plan",
  flap: "flap.plan",
};
const KIND = new Map(Object.entries(BASE).map(([k, b]) => [b, k as PlanKind]));
/** How it steers: the share of it that turns, and how far, degrees. */
const STEER: Record<PlanKind, [number, number]> = {
  wing: [0.12, 15],
  tail: [0.35, 25],
  fin: [0.3, 25],
  flap: [1, 20],
};
const NAME: Record<PlanKind, [string, string]> = {
  wing: [
    "Wing",
    "A wing shaped like the one it stands in for, with an aileron.",
  ],
  tail: ["Tailplane", "Half of a level tail, with an elevator."],
  fin: ["Tail fin", "An upright tail surface, with a rudder."],
  flap: ["Control surface", "All of it turns, to steer."],
};
/** Ours of fixed sizes that each weighs like, by its area. */
const LIKE: Record<PlanKind | "swept" | "delta", string[]> = {
  wing: ["wing.straight.S", "wing.straight.L"],
  swept: ["wing.swept.S", "wing.swept.L"],
  delta: ["wing.delta.S", "wing.delta.L", "wing.delta.XL"],
  tail: ["tail.plane.S", "tail.plane.L"],
  fin: ["tail.fin.S", "tail.fin.L", "tail.fin.XL"],
  flap: ["tail.plane.S", "tail.plane.L"],
};
/** How tall a winglet is, as a share of the span. */
export const WINGLET = 0.12;
/** Its leading edge leans back this far (degrees) or more: a delta, which gets no winglet. */
export const DELTA_SWEEP = 38;
const MOST = 60;
const LEAST = 0.05;
/** Letters in a name, as elsewhere (readDesign.ts, shipFile.ts), and the slots there is room for. */
const MOST_NAME = 200;
export const MOST_SLOTS = 8;
const r2 = (x: number) => Math.round(x * 100) / 100 + 0; // + 0: no minus zero
const NUM = /^-?\d{1,2}(?:\.\d{1,2})?$/;
const PREFIX = /^(?:wing\.plan|tail\.plane\.plan|tail\.fin\.plan|flap\.plan)_/;

export const isPlanId = (id: string) => PREFIX.test(id);
/** Within the limits, rounded: null if it can't be one. */
export function planOf(p: Plan): Plan | null {
  const q: Plan = {
    ...p,
    root: r2(p.root),
    tip: r2(Math.max(0, p.tip)),
    span: r2(p.span),
    sweep: r2(p.sweep),
    ...(p.ends
      ? {
          ends: {
            reach: r2(p.ends.reach),
            tip: r2(p.ends.tip),
            sweep: r2(p.ends.sweep),
          },
        }
      : {}),
    ...(p.slots?.length
      ? { slots: p.slots.map((s) => s.map(r2) as Slot) }
      : {}),
  };
  if (
    !(q.root >= LEAST && q.root <= MOST) ||
    !(q.tip <= MOST) ||
    !(q.span >= LEAST && q.span <= MOST) ||
    !(Math.abs(q.sweep) <= MOST)
  )
    return null;
  if (!q.ends) delete q.ends;
  else if (
    q.kind !== "tail" ||
    !(q.tip >= LEAST) ||
    ![q.ends.reach, q.ends.tip].every((x) => x >= LEAST && x <= MOST) ||
    !(Math.abs(q.ends.sweep) <= MOST)
  )
    return null;
  q.fuel = r2(p.fuel ?? 0);
  if (q.fuel > MOST || q.fuel < 0) return null;
  if (!q.fuel) delete q.fuel;
  if (!q.slots?.length) delete q.slots;
  if ((q.slots?.length ?? 0) > MOST_SLOTS) return null;
  let end = 0;
  for (const [from, to, deep] of q.slots ?? []) {
    const chord = (x: number) => q.root + ((q.tip - q.root) * x) / q.span;
    if (
      !(from >= end && to - from >= LEAST && to <= q.span) ||
      !(deep >= LEAST && deep <= Math.min(chord(from), chord(to)))
    )
      return null;
    end = to;
  }
  if (planId(q).length > MOST_NAME) delete q.fuel;
  return q;
}
export const planId = (p: Plan) =>
  [
    BASE[p.kind],
    p.root,
    p.tip,
    p.span,
    p.sweep,
    ...(p.winglet ? ["w"] : []),
    ...(p.ends ? ["e", p.ends.reach, p.ends.tip, p.ends.sweep] : []),
    ...(p.fuel ? ["f", p.fuel] : []),
    ...(p.slots?.length ? ["c", ...p.slots.flat()] : []),
  ]
    .map(String)
    .join("_");
/** The outline a name says, or null: it isn't one, or not in its one way of writing. */
export function readPlan(id: string): Plan | null {
  if (id.length > MOST_NAME || !isPlanId(id)) return null;
  const [base, root, tip, span, sweep, ...more] = id.split("_");
  const w = more[0] === "w" && more.shift();
  const e = more[0] === "e" ? more.splice(0, 4).slice(1) : [];
  const f = more[0] === "f" ? more.splice(0, 2).slice(1) : [];
  const cuts = more[0] === "c" && more.length % 3 === 1 ? more.splice(0) : [];
  const slots = cuts.slice(1);
  const kind = KIND.get(base);
  if (
    !kind ||
    more.length ||
    e.length % 3 ||
    ![root, tip, span, sweep, ...e, ...f, ...slots].every(
      (x) => x !== undefined && NUM.test(x),
    )
  )
    return null;
  const p = planOf({
    kind,
    root: +root,
    tip: +tip,
    span: +span,
    sweep: +sweep,
    ...(w ? { winglet: true } : {}),
    ...(e.length ? { ends: { reach: +e[0], tip: +e[1], sweep: +e[2] } } : {}),
    ...(f.length ? { fuel: +f[0] } : {}),
    slots: slots.flatMap((_, i) =>
      i % 3 ? [] : [slots.slice(i, i + 3).map(Number) as Slot],
    ),
  });
  return p && planId(p) === id ? p : null;
}
/** Its leading edge's sweep, degrees. */
export const sweepOf = (p: Pick<Plan, "span" | "sweep">) =>
  (Math.atan2(p.sweep, p.span) * 180) / Math.PI;
export const areaOf = (p: Pick<Plan, "span" | "root" | "tip">) =>
  (p.span * (p.root + p.tip)) / 2;

/** kg for its area, as ours of its kind weigh for theirs: between two of them by their areas, past the last as one that much bigger (mass with area^1.5). */
function massFor(area: number, like: PartDef[]): number {
  const at = like
    .filter((d) => d.fin && d.fin.area > 0)
    .map((d) => [Math.log(d.fin!.area), Math.log(d.mass / d.fin!.area)])
    .sort((a, b) => a[0] - b[0]);
  if (!at.length) return 10 * area;
  const x = Math.log(area);
  let k = 0;
  while (k < at.length - 2 && x > at[k + 1][0]) k++;
  const [a, b] = [at[k], at[Math.min(k + 1, at.length - 1)]];
  const per =
    x <= at[0][0]
      ? at[0][1] + 0.5 * (x - at[0][0])
      : x >= at.at(-1)![0]
        ? at.at(-1)![1] + 0.5 * (x - at.at(-1)![0])
        : a[1] + ((x - a[0]) / (b[0] - a[0] || 1)) * (b[1] - a[1]);
  return Math.round(Math.exp(per) * area * 10) / 10;
}

/** The part a name says (null: it isn't one). fixed: ours of fixed size by name. */
export function planDef(
  id: string,
  fixed: (id: string) => PartDef | undefined,
): PartDef | null {
  const p = readPlan(id);
  if (!p) return null;
  const cut = (p.slots ?? []).reduce((a, [x, y, d]) => a + (y - x) * d, 0);
  const area = Math.max(0.005, areaOf(p) - cut);
  const lean = sweepOf(p);
  const fam =
    p.kind === "wing"
      ? lean > DELTA_SWEEP
        ? "delta"
        : lean > 12
          ? "swept"
          : "wing"
      : p.kind;
  const like = LIKE[fam].flatMap((x) => fixed(x) ?? []);
  const near = like.reduce<PartDef | undefined>(
    (a, d) =>
      !a ||
      Math.abs(Math.log(d.fin!.area / area)) <
        Math.abs(Math.log(a.fin!.area / area))
        ? d
        : a,
    undefined,
  );
  // (one with slots too: what turns there bends the air over all of it)
  const [flap, turn] = STEER[p.kind];
  const [name, desc] = NAME[p.kind];
  return {
    id,
    ...(near ? { base: near.id } : {}),
    name: `${name}, ${p.span} m`,
    short: name,
    kind: "fin",
    category: "Wings",
    look: "white",
    desc,
    mass:
      massFor(area, like) +
      (p.ends ? massFor((p.ends.reach * (p.tip + p.ends.tip)) / 2, like) : 0),
    prop: Math.round((p.fuel ?? 0) * 1000),
    ...(p.fuel ? { fuel: "kerosene" as const } : {}),
    h: p.root,
    rTop: 0.1,
    rBot: 0.1,
    top: false,
    bottom: false,
    srf: true,
    srfTarget: false,
    srfR: 0.02,
    fin: {
      shape: "plate",
      span: p.span,
      tip: p.tip,
      sweep: p.sweep,
      area: Math.round(area * 1000) / 1000,
      flap,
      turn,
      ...(p.winglet ? { winglet: WINGLET } : {}),
      ...(p.ends ? { ends: p.ends } : {}),
      ...(p.slots ? { slots: p.slots } : {}),
    },
    sources: [],
  };
}
/** Each kind as a part of the game by its base name, the outline left out: what a design's name is looked up by (versions.ts baseId). Never in the builder's list. */
export const planBases = (fixed: (id: string) => PartDef | undefined) =>
  (Object.keys(BASE) as PlanKind[]).map((kind) => ({
    ...planDef(planId({ kind, root: 1, tip: 1, span: 1, sweep: 0 }), fixed)!,
    id: BASE[kind],
    hidden: true,
  }));
