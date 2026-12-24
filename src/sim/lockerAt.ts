import type { Compiled } from "../vessel/craft";
import { cleanItems, type Item } from "../vessel/items";
import { lockerOf } from "../vessel/inventory";
import type { Held } from "./lockers";

/** What lies in the locker of part i now: what a save says, else what the design had. null: it has no locker. */
export function listAt(def: Compiled, over: Held, i: number): Item[] | null {
  const p = def.parts[i];
  if (!p || !lockerOf(p.def)) return null;
  const v = over[i] === undefined ? null : cleanItems(over[i]);
  return structuredClone(v ?? p.inv ?? []);
}
/** Writes it down: nothing at all if it is what the design had. */
export function putAt(def: Compiled, over: Held, i: number, items: Item[]) {
  if (JSON.stringify(items) === JSON.stringify(def.parts[i].inv ?? []))
    delete over[i];
  else over[i] = structuredClone(items);
}
/**
 * Takes these things out of the lockers, one for one, where they lie (a ship put back as it was, whose things went away with
 * somebody who is on another ship now). Things go by what they are, whatever state they keep.
 */
export function takeOutOf(def: Compiled, over: Held, things: readonly Item[]) {
  for (const t of things) {
    let left = t.n;
    for (let i = 0; i < def.parts.length && left > 0; i++) {
      const list = listAt(def, over, i);
      if (!list) continue;
      const at = list.findIndex((x) => x.id === t.id);
      if (at < 0) continue;
      const n = Math.min(left, list[at].n);
      list[at].n -= n;
      left -= n;
      putAt(
        def,
        over,
        i,
        list.filter((x) => x.n > 0),
      );
    }
  }
}
