import type { MenuRow } from "../ui/partMenu";
import type { CraftPart } from "../vessel/craft";
import { heldBy, lockerOf, usedOf, type Item } from "../vessel/inventory";
import { lockerGrid } from "./lockerGrid";

/** Is its locker shown in the part's menu? */
let shown = false;

/**
 * The locker of the selected parts (all the same part), in their menu: a row that opens it as a grid of places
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
      kind: "button",
      label: `Locker · ${usedOf(items).slots} of ${lock.slots}`,
      on: shown,
      act: () => {
        shown = !shown;
        after();
      },
    },
  ];
  if (!shown) return rows;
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
  rows.push({
    kind: "node",
    key: JSON.stringify(["locker", lock, items]),
    make: () => lockerGrid(lock, items, set),
  });
  return rows;
}
