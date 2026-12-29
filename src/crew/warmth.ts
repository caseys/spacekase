import type { Sick } from "../sim/unwell";

/** The color and the word of each way of being unwell. */
export const SICK = {
  hot: { hex: 0xff3a22, word: "Hot" },
  cold: { hex: 0x00e5ff, word: "Cold" },
  nuked: { hex: 0x4dff6a, word: "Nuked" },
  ill: { hex: 0x9d4dff, word: "Ill" },
} as const;
let sick: Record<string, Sick> = {};
let noted = 0;

/** How hot and how fouled each spacewalker is, as the last picture of the flight had it, for whoever draws them. */
const warm = new Map<string, number>();
const dirt = new Map<string, number>();
const poorly = new Map<string, number>();
export function noteWarmth(
  out: readonly { id: string; heat?: number; foul?: number; unwell?: number }[],
  ails: Record<string, Sick> = {},
) {
  sick = ails;
  noted = performance.now();
  warm.clear();
  dirt.clear();
  poorly.clear();
  for (const o of out) {
    if (o.heat) warm.set(o.id, o.heat);
    if (o.foul) dirt.set(o.id, o.foul);
    if (o.unwell) poorly.set(o.id, o.unwell);
  }
}
/** 0 to 1: how red they are (sim/suitHeat.ts). Nothing until they are getting warm. */
export const flushOf = (id: string) => {
  const h = warm.get(id) ?? 0;
  return h < 30 ? 0 : h / 100;
};
/** 0 to 1: how ill they look. A suit fouled with thruster residue for now; other causes of illness add to this. */
export const illOf = (id: string) => {
  const f = dirt.get(id) ?? 0;
  return f < 0.2 ? 0 : f;
};
/** 0 to 3: how unwell they are (sim/unwell.ts), for how they carry themselves. */
export const unwellOf = (id: string) => poorly.get(id) ?? 0;
/** What ails somebody, aboard or outside; nothing once the flight's pictures stop coming. */
export const sickOf = (id: string): Sick | undefined =>
  performance.now() - noted < 2000 ? sick[id] : undefined;
