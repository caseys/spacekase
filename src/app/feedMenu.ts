import type { MenuRow } from "../ui/partMenu";
import { partDef } from "../vessel/catalog";
import type { Compiled, Craft } from "../vessel/craft";
import { heads, setFeeds } from "../vessel/feedSwitch";

/** The in-flight switch of a decoupler, or of the port a docked piece hangs by, to let fuel through (vessel/feedSwitch.ts). */
export function feedMenu(w: {
  craft: () => Compiled;
  flown: () => Craft;
  refused: () => boolean;
  tell: (m: { type: "feeds"; part: number; on: boolean }) => void;
  kept: () => void;
}) {
  /** Part i lets fuel through (or not): here, in the design that is flown (its symmetric copies too, so docking and saves keep it), and in the sim. */
  const set = (i: number, on: boolean) => {
    const ps = w.flown().parts;
    const p = ps[i];
    ps.forEach((q, k) => {
      if (q !== p && !(p.sym && q.sym === p.sym && q.part === p.part)) return;
      if (!setFeeds(w.craft(), k, on)) return;
      if (on) q.feeds = true;
      else {
        delete q.feeds;
        const by = partner(k);
        if (by) delete by.feeds; // (a docked joint lets fuel through if either port does: off is off for both)
      }
      w.tell({ type: "feeds", part: k, on });
    });
    w.kept();
  };
  /** The port a docked piece hangs on: its own flag counts too (vessel/feed.ts gives). */
  const partner = (i: number) => {
    const c = w.craft().parts[i];
    return c.docked && c.on !== undefined ? w.flown().parts[c.on] : undefined;
  };
  const feedRows = (i: number): MenuRow[] => {
    const p = w.flown().parts[i];
    const lets = () => !!p.feeds || !!partner(i)?.feeds;
    if (!heads(w.craft(), i)) return [];
    const side = partDef(p.part).kind === "radial";
    return [
      {
        kind: "toggle",
        label: side ? "Feeds fuel inward" : "Lets fuel through",
        on: lets(),
        act: () => {
          if (!w.refused()) set(i, !lets());
        },
      },
    ];
  };
  return { feedRows };
}
