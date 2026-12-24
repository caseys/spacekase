import type { Compiled } from "../vessel/craft";
import { cleanItems, type Item } from "../vessel/items";
import { kgOf, lockerOf } from "../vessel/inventory";

/** Lockers whose contents are not as the design had them (a thing put in or taken out in flight), by part index. */
export type Held = Record<number, Item[]>;

/** The list a save has for part i, if it is a sound list and the part has a locker. */
const saved = (def: Compiled, over: Held | undefined, i: number) => {
  const p = def.parts[i];
  const v = over?.[i];
  return p && v !== undefined && lockerOf(p.def) ? cleanItems(v) : null;
};
/** kg in the locker of part i now: what a save says, else what the design had. */
export const kgAt = (def: Compiled, over: Held | undefined, i: number) => {
  const l = saved(def, over, i);
  return l ? kgOf(l) : (def.parts[i]?.kg ?? 0);
};
/** kg more than the design had, in the parts that count. */
export function moreKg(
  def: Compiled,
  over: Held | undefined,
  on: (i: number) => boolean,
) {
  let m = 0;
  for (const k in over) {
    const i = Number(k);
    const l = saved(def, over, i);
    if (l && on(i)) m += kgOf(l) - (def.parts[i].kg ?? 0);
  }
  return m;
}
/** What a save says of them: only of parts that are there and have a locker, and sound. */
export function heldFrom(raw: unknown, def: Compiled): Held {
  const out: Held = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    const p = def.parts[i];
    const items = p && lockerOf(p.def) ? cleanItems(v) : null;
    if (items) out[i] = items;
  }
  return out;
}
/** Where the parts went (to: old index to new), the contents of the lockers that differ from the design go with them. */
export function carryHeld(from: Held | undefined, to: Map<number, number>) {
  const out: Held = {};
  for (const [i, n] of to) if (from?.[i]) out[n] = structuredClone(from[i]);
  return out;
}
/** For a save: nothing if they are all as the design had them. */
export const savedHeld = (h: Held) =>
  Object.keys(h).length ? { inv: structuredClone(h) } : {};
/** A part of a design with the contents a save has for it (index i), where it has any. */
export const withHeld = <P extends { inv?: Item[] }>(
  p: P,
  over: Held | undefined,
  i: number,
): P => (over?.[i] ? { ...p, inv: over[i] } : p);
