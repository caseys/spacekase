import type { RocketView } from "../render/rocket";
import type { PartDef } from "../vessel/catalog";
import type { MenuRow } from "./partMenu";

/** The part menu's switch for a part whose wall can be seen through, while flying. */
export const seeThroughRow = (
  view: RocketView,
  i: number,
  d: PartDef,
): MenuRow[] => {
  const on = view.partGhost.has(i);
  return d.seeThrough
    ? [
        {
          kind: "toggle",
          label: "See-through",
          on,
          act: () => view.setPartGhost(i, !on),
        },
      ]
    : [];
};
