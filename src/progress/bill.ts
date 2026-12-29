import type { StepId } from "./steps";
import { cleanItems } from "../vessel/items";
import { bulkOf, widthAsked } from "../vessel/jointWidths";
import { scaleOf, unscaled } from "../vessel/scaleName";
import { planDef } from "../vessel/shapedWing";

/** What a design costs and needs. mass: kg as launched; wide: the widest part of its stack, m; odd: parts nobody else has the numbers of. */
export interface Bill {
  price: number;
  steps: StepId[];
  wide: number;
  mass: number;
  odd: number;
}
/** The same of one part. */
export interface PartRule {
  price: number;
  steps: StepId[];
  wide: number;
  mass: number;
  /** Credits of the price that are for the propellant it comes full of (left out: none). */
  fuel?: number;
  /** kg of its mass that are propellant (left out: none). */
  prop?: number;
  /** What its versions weigh, by the choice and option in their names: kg more of metal, and how many times the propellant. Those that weigh the same are left out, and how far a tank is filled. */
  as?: Record<string, [metal: number, prop: number]>;
  /** m² of a wing or tail: what a shaped one weighs goes by it (planRule). */
  area?: number;
}
/** Credits a kg of propellant costs on the ground, whatever it is, and a kg of monopropellant, a pod's own included. The page and the server must have the same: put the server out first if they change. */
const PROP_KG = 0.04;
const MONO_KG = 1;
/** Credits for so much of them. */
export const fuelPrice = (prop: number, mono: number) =>
  prop * PROP_KG + mono * MONO_KG;
const round = (x: number) => {
  const n = x < 100 ? 5 : x < 1000 ? 10 : x < 10_000 ? 50 : 500;
  return Math.max(5, Math.round(x / n) * n);
};
/** What a part costs, in whole credits: one for each kg it weighs dry, and what it holds and does beside (a wing or tail: nothing). */
export const partPrice = (dry: number, beside = 0) => round(dry + beside);
/** What comes of so many kg going into a ship at a depot, in whole credits: below 0 it is paid, above 0 (kg below 0: pumped out) it is got. */
export function fuelBill(prop: number, mono: number): number {
  const p = fuelPrice(prop, mono);
  return p > 0 ? 0 - Math.ceil(p - 1e-6) : Math.floor(1e-6 - p);
}
export type Table = Record<string, PartRule>;
/** The step that opens parts so wide, m. */
const WIDTHS: [most: number, StepId][] = [
  [0.65, "w06"],
  [1.25, "w12"],
  [1.85, "w18"],
  [2.5, "w24"],
  [3.8, "w37"],
  [4.9, "w48"],
  [Infinity, "w60"],
];
export const widthStep = (m: number) => WIDTHS.find(([most]) => m <= most)![1];
/** The step that opens a wing, a tail or a wheel: swept, heavy or light. */
export const wingStep = (kg: number, sweep = 0, heavy = 60): StepId =>
  sweep >= 1.6 ? "jets" : kg > heavy || sweep > 1 ? "props" : "glider";
/** The rule of a wing or tail whose outline is in its name (shapedWing.ts): it isn't in the table, but weighs as ours there do for their area, and costs by its weight as they do. (Undefined: it isn't one, or the table is from before it had areas.) */
function planRule(
  rule: (id: string) => PartRule | undefined,
  id: string,
): PartRule | undefined {
  const d = planDef(id, (x) => {
    const r = rule(x);
    if (!r?.area) return undefined;
    const full = { add: { prop: r.as?.["tank=full"]?.[0] ?? 0 } }; // (it is empty unless it is that version: all that one weighs more is fuel)
    return {
      id: x,
      mass: r.mass - (r.prop ?? 0),
      fin: { area: r.area },
      versions: { tank: { options: { full } } },
    };
  });
  if (!d?.base) return undefined;
  return {
    price: partPrice(d.mass), // (the fuel in it is not paid for, as in ours: weights() in parts.ts)
    steps: [widthStep(0), wingStep(d.mass, d.fin.sweep)],
    wide: 0,
    mass: d.mass + d.prop,
  };
}
/** A joint's rule in the size its name asks for: only that changes what a version costs. */
function sizedRule(r: PartRule, id: string): PartRule {
  const wide = widthAsked(id);
  if (!wide || !(r.wide > 0)) return r;
  const k = bulkOf(wide, r.wide);
  return {
    price: Math.max(5, Math.round((r.price * k) / 5) * 5),
    steps: [...r.steps.filter((s) => s !== widthStep(r.wide)), widthStep(wide)],
    wide,
    mass: r.mass * k,
    ...(r.fuel && { fuel: r.fuel * k }),
  };
}
/** A part s times as big costs and weighs s³ times as much, and is s times as wide. */
function sizeRule(r: PartRule, id: string): PartRule {
  const s = scaleOf(id);
  if (s === 1) return r;
  const k = s ** 3;
  return {
    ...r,
    price: Math.max(5, Math.round((r.price * k) / 5) * 5),
    mass: r.mass * k,
    wide: r.wide * s,
    ...(r.fuel && { fuel: r.fuel * k }),
  };
}
/** Another version of a part costs what the part does, but may weigh more or less: a tank filled with hydrolox holds a third of the weight. */
function versionRule(r: PartRule, id: string): PartRule {
  let metal = 0;
  let share = 1;
  for (const pick of (unscaled(id).split("@", 2)[1] ?? "").split(",")) {
    const filled = /^fill=f([1-9]0)$/.exec(pick);
    if (filled) share *= Number(filled[1]) / 100;
    else if (r.as && Object.hasOwn(r.as, pick)) {
      metal += r.as[pick][0];
      share *= r.as[pick][1];
    }
  }
  return { ...r, mass: r.mass + metal + (r.prop ?? 0) * (share - 1) };
}
const base = (id: string) => unscaled(id).split("@", 1)[0];
/** The rule of a part as it is named, in its version and size. */
export function ruled(
  rule: (id: string) => PartRule | undefined,
  id: string,
): PartRule | undefined {
  const usual = rule(base(id));
  return usual
    ? sizeRule(versionRule(sizedRule(usual, id), id), id)
    : planRule(rule, id);
}

/** Pure, and all that the server needs of the parts: it has no catalog, only the table the game was published with (table.ts). */
export function billWith(
  rule: (id: string) => PartRule | undefined,
  parts: readonly { part: string; inv?: unknown }[],
  /** What one costs to buy, where that differs from what it is worth. */
  cost: (id: string, price: number) => number = (_, price) => price,
): Bill {
  const steps = new Set<StepId>();
  const b = { price: 0, wide: 0, mass: 0, odd: 0 };
  for (const p of parts) {
    const r = ruled(rule, p.part);
    if (!r) {
      b.odd++;
      continue;
    }
    b.price += cost(base(p.part), r.price);
    b.mass += r.mass;
    b.wide = Math.max(b.wide, r.wide);
    for (const s of r.steps) steps.add(s);
    // What is packed in it costs what the parts do (and is no wider than its locker).
    for (const { id, n } of (p.inv !== undefined && cleanItems(p.inv)) || []) {
      const q = rule(base(id));
      if (!q) b.odd++;
      else {
        b.price += cost(base(id), q.price) * n;
        b.mass += q.mass * n;
        for (const s of q.steps) steps.add(s);
      }
    }
  }
  return { ...b, steps: [...steps] };
}
