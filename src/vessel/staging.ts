import { partDef } from "./catalog";
import {
  type Burn,
  Compiled,
  Craft,
  type Filled,
  type Phase,
  compactStages,
  inTanks,
} from "./craft";
import { parting } from "./pools";

// ---- Staging edits: reorder, group and ungroup stage events -------------------------
// A stage is an event index; its items are the parts firing at it, grouped by part type.
// Every edit keeps events below `min` (already fired in flight) where they are, so a flight
// can restage what is left without changing anything that has happened.

export type ItemKind = "ign" | "sep" | "fair" | "chu";
export interface StageItem {
  ids: number[];
  part: string;
  kind: ItemKind;
  name: string;
  n: number;
}

const kindOf = (part: string): ItemKind => {
  const d = partDef(part);
  return d.engine ? "ign" : d.chute ? "chu" : d.fairing ? "fair" : "sep";
};
export const nStagesOf = (c: Craft) =>
  c.parts.reduce((m, p) => Math.max(m, p.stage + 1), 0);

/** The items of each stage, in firing order. */
export function stageItems(c: Craft): StageItem[][] {
  const out: StageItem[][] = Array.from({ length: nStagesOf(c) }, () => []);
  for (const p of c.parts) {
    if (p.stage < 0) continue;
    const list = out[p.stage];
    let it = list.find((x) => x.part === p.part);
    if (!it)
      list.push(
        (it = {
          ids: [],
          part: p.part,
          kind: kindOf(p.part),
          name: partDef(p.part).short,
          n: 0,
        }),
      );
    it.ids.push(p.id);
    it.n++;
  }
  // Separations first, then ignitions, fairings, chutes: the order they happen in.
  const rank: Record<ItemKind, number> = { fair: 0, sep: 1, ign: 2, chu: 3 };
  for (const l of out) l.sort((a, b) => rank[a.kind] - rank[b.kind]);
  return out;
}

/** Move stage `from` so it fires just before what is now stage `before` (n: last). */
export function moveStage(c: Craft, from: number, before: number) {
  const n = nStagesOf(c);
  if (from < 0 || from >= n || before === from || before === from + 1) return;
  const order = [...Array(n).keys()].filter((e) => e !== from);
  order.splice(before > from ? before - 1 : before, 0, from);
  const at = new Map(order.map((o, i) => [o, i]));
  for (const p of c.parts) if (p.stage >= 0) p.stage = at.get(p.stage)!;
}

/** Stage `from` joins stage `into`: they fire together, at `into`'s place. */
export function mergeStage(c: Craft, from: number, into: number) {
  if (from === into) return;
  for (const p of c.parts) if (p.stage === from) p.stage = into;
  compactStages(c);
}

/** Parts `ids` move to stage `into`. */
export function moveItem(c: Craft, ids: number[], into: number) {
  for (const p of c.parts) if (ids.includes(p.id)) p.stage = into;
  compactStages(c);
}

/** Parts `ids` become a stage of their own, just before what is now stage `before`. */
export function splitItem(c: Craft, ids: number[], before: number) {
  for (const p of c.parts) if (p.stage >= before) p.stage++;
  for (const p of c.parts) if (ids.includes(p.id)) p.stage = before;
  compactStages(c);
}

/** A drag in the staging palette: a stage or an item (ids) moved before stage `before`, or into stage `into`. */
export function applyDrop(
  c: Craft,
  src: { e: number; ids: number[] | null },
  dst: { before: number } | { into: number },
) {
  if ("into" in dst) {
    if (src.ids) moveItem(c, src.ids, dst.into);
    else mergeStage(c, src.e, dst.into);
  } else if (src.ids) splitItem(c, src.ids, dst.before);
  else moveStage(c, src.e, dst.before);
}

/**
 * Copy the staging of `src` (the same craft, recompiled after a restage) into `dst` in place,
 * so the sim, renderer and debris that hold `dst` follow the new order. Parts and segments are
 * the same; only event numbers and the per-event tables change.
 */
export function restageInto(dst: Compiled, src: Compiled) {
  dst.nStages = src.nStages;
  src.segments.forEach((s, i) => (dst.segments[i].detach = s.detach));
  src.parts.forEach((p, i) => (dst.parts[i].stage = p.stage));
  src.engines.forEach((e, i) => (dst.engines[i].stage = e.stage));
  src.chutes.forEach((ch, i) => (dst.chutes[i].stage = ch.stage));
  dst.bottom = src.bottom;
  dst.bottomStowed = src.bottomStowed;
  dst.top = src.top;
  dst.area = src.area;
  dst.cd = src.cd;
  dst.side = src.side;
  dst.legs = src.legs;
  dst.tough = src.tough;
  dst.heatTop = src.heatTop;
  dst.heatBot = src.heatBot;
  dst.labels = src.labels;
  dst.detaches = src.detaches;
}

/**
 * Why an autopilot whose stage is spent must not fire the next, number k: it would lose something for good that the player
 * may want. "" when it may.
 */
export function wontStage(
  c: Compiled,
  k: number,
  prop: ArrayLike<number>,
): string {
  if (k >= c.nStages) return "no stages left";
  if (c.chutes.some((x) => x.stage === k))
    return "the next stage opens a parachute";
  const full = c.pools.some(
    (p, i) =>
      c.segments[p.seg].detach === k &&
      prop[i] > p.cap * 0.02 &&
      !parting(c, i, k),
  );
  return full ? "the next stage drops a tank with fuel in it" : "";
}

/**
 * What an autopilot that fires the stages itself gets out of the tanks (inTanks): up to the first event it won't fire
 * (wontStage, by what is in the tanks when it gets there). The stage before that one burns all it can reach.
 */
export function willBurn(c: Compiled, s: Filled): Phase[] {
  const burns: Burn[] = [];
  const all = inTanks(c, s, (b) => burns.push(b));
  const prop = [...s.prop];
  let k = s.stageIdx;
  for (; k < c.nStages; k++) {
    for (const b of burns)
      if (b.k === k) b.drawn.forEach((m, i) => (prop[i] -= m * b.dt));
    if (wontStage(c, k, prop)) break;
  }
  if (k >= c.nStages) return all;
  const kept = (e: number) => (e >= k ? -1 : e);
  return inTanks(
    {
      ...c,
      nStages: k,
      segments: c.segments.map((x) => ({ ...x, detach: kept(x.detach) })),
      engines: c.engines.map((x) => ({ ...x, stage: kept(x.stage) })),
    },
    s,
  );
}
