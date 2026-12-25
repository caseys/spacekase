import type { StepId } from "./steps";
import { cleanItems } from "../vessel/items";
import { bulkOf, widthAsked } from "../vessel/jointWidths";
import { scaleOf, unscaled } from "../vessel/scaleName";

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
/** A joint's rule in the size its name asks for: only that changes what a version costs. */
export function sizedRule(r: PartRule, id: string): PartRule {
  const wide = widthAsked(id);
  if (!wide || !(r.wide > 0)) return r;
  const k = bulkOf(wide, r.wide);
  return {
    price: Math.max(5, Math.round((r.price * k) / 5) * 5),
    steps: [...r.steps.filter((s) => s !== widthStep(r.wide)), widthStep(wide)],
    wide,
    mass: r.mass * k,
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
  };
}
/** Any other version of a part costs what the part does. */
const base = (id: string) => unscaled(id).split("@", 1)[0];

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
    const usual = rule(base(p.part));
    if (!usual) {
      b.odd++;
      continue;
    }
    const r = sizeRule(sizedRule(usual, p.part), p.part);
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
