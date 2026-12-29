import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";
import {
  heldBy,
  lockerOf,
  usedOf,
  type Item,
  type Locker,
} from "../vessel/inventory";
import { lockerGrid } from "./lockerGrid";

/** The grid's row, with what it is made of: a headset paints its own (vrPart.ts). */
export type LockerNode = Extract<MenuRow, { kind: "node" }> & {
  locker: { lock: Locker; items: Item[]; set: (list: Item[]) => void };
};

/**
 * The locker of the selected parts (all the same part), in their menu: a section that unfolds into a grid of places
 * (lockerGrid.ts). Changes go to every part selected (symmetric copies are alike).
 */
export function lockerRows(
  ps: CraftPart[],
  all: CraftPart[],
  before: () => void,
  after: () => void,
): MenuRow[] {
  const lock = ps.length ? lockerOf(ps[0].part) : null;
  if (!lock || !ps.every((p) => p.part === ps[0].part)) return [];
  // What is changed: the parts selected and their copies by symmetry.
  const mine = all.filter((p) =>
    ps.some((q) => q === p || (q.sym && q.sym === p.sym)),
  );
  const items = heldBy(ps[0].part, ps[0].inv) ?? [];
  const alike = mine.every(
    (p) =>
      JSON.stringify(heldBy(p.part, p.inv) ?? []) === JSON.stringify(items),
  );
  const rows: MenuRow[] = [
    {
      kind: "heading",
      text: `Locker · ${usedOf(items).slots} of ${lock.slots}`,
      fold: true,
      of: partDef(ps[0].part).kind,
    },
  ];
  if (!alike) {
    // Not the same in each: set one by itself, or take them out and begin again.
    rows.push({
      kind: "info",
      text: "These hold different things: pick one by itself",
    });
    return rows;
  }
  const set = (list: Item[]) => {
    before();
    for (const p of mine) {
      if (list.length) p.inv = structuredClone(list);
      else delete p.inv;
    }
    after();
  };
  const grid: LockerNode = {
    kind: "node",
    key: JSON.stringify(["locker", lock, items]),
    make: () => lockerGrid(lock, items, set),
    locker: { lock, items, set },
  };
  rows.push(grid);
  return rows;
}
