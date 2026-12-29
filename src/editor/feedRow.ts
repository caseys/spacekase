import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";
import { feedsAt, letsThrough, noneToPass, setFeedsAt } from "../vessel/feed";

/** all: the ship, as its copies go along. The switch of a decoupler to let fuel through (vessel/feed.ts). Nothing unless all of these are decouplers that have fuel to let through. */
export function feedRow(
  ps: CraftPart[],
  all: CraftPart[],
  before: () => void,
  after: () => void,
): MenuRow[] {
  if (
    !ps.length ||
    !ps.every((p) => letsThrough(partDef(p.part)) && !noneToPass(p, all))
  )
    return [];
  const side = ps.every((p) => partDef(p.part).kind === "radial");
  const on = ps.every((p) => feedsAt(p, all));
  return [
    {
      kind: "toggle",
      label: side ? "Feeds fuel inward" : "Lets fuel through",
      on,
      act: () => {
        before();
        for (const p of all) {
          if (!ps.some((q) => q === p || (q.sym && q.sym === p.sym))) continue;
          setFeedsAt(p, !on, all);
        }
        after();
      },
    },
  ];
}
