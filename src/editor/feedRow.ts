import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { CraftPart } from "../vessel/craft";
import { letsThrough } from "../vessel/feed";

/** all: the ship, as its copies go along. The switch of a decoupler to let fuel through (vessel/feed.ts). Nothing unless all of these are decouplers. */
export function feedRow(
  ps: CraftPart[],
  all: CraftPart[],
  before: () => void,
  after: () => void,
): MenuRow[] {
  if (!ps.length || !ps.every((p) => letsThrough(partDef(p.part)))) return [];
  const side = ps.every((p) => partDef(p.part).kind === "radial");
  const on = ps.every((p) => p.feeds);
  return [
    {
      kind: "toggle",
      label: side ? "Feeds fuel inward" : "Lets fuel through",
      on,
      act: () => {
        before();
        for (const p of all) {
          if (!ps.some((q) => q === p || (q.sym && q.sym === p.sym))) continue;
          if (on) delete p.feeds;
          else p.feeds = true;
        }
        after();
      },
    },
  ];
}
