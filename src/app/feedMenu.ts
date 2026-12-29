import type { Switches } from "../sim/protocol";
import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { Compiled, Craft } from "../vessel/craft";
import { portRun } from "../vessel/feed";
import { heads } from "../vessel/feedSwitch";

/** The in-flight switch of a decoupler or a docking port, to let fuel through (vessel/feedSwitch.ts). */
export function feedMenu(w: {
  craft: () => Compiled;
  flown: () => Craft;
  /** How the ship is set now. */ set: () => Switches;
  tell: (m: { type: "feeds"; part: number; on: boolean }) => void;
}) {
  const feedRows = (k: number): MenuRow[] => {
    const all = w.flown().parts;
    // (of ports face to face one has the switch for all)
    const i = heads(w.craft(), k)
      ? k
      : all.findIndex(
          (q, j) =>
            !q.docked &&
            portRun(all[k], all).includes(q) &&
            heads(w.craft(), j),
        );
    if (i < 0) return [];
    const p = all[i];
    const on = !!w.set()[i]?.feeds;
    const side = partDef(p.part).kind === "radial";
    return [
      {
        kind: "toggle",
        label: side ? "Feeds fuel inward" : "Lets fuel through",
        on,
        // (its symmetric copies too)
        act: () =>
          all.forEach((q, part) => {
            if (q === p || (p.sym && q.sym === p.sym && q.part === p.part))
              w.tell({ type: "feeds", part, on: !on });
          }),
      },
    ];
  };
  return { feedRows };
}
