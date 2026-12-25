/** What the menu in a headset (src/render/vrMenu.ts) has in it. main.ts hands in how each thing is done. */
import { appMode, live, menu, vrMap } from "./ctx";
import { menuLines } from "./gameMenu";
import { lessonOf, type Room } from "./lessons";
import { ROWS, type MenuHost, type MenuLine } from "../render/vrMenu";
import { online } from "./online";
import { quickSettings } from "../ui/quickSettings";
import type { Vessel } from "../world/store";

export interface VrMenuHooks {
  open(): boolean;
  /** In the builder there, which has a menu too, a shorter one. */
  building(): boolean;
  /** The title, without leaving the headset. */
  title(): void;
  toggle(on: boolean): void;
  toPad(): void;
  switchTo(id: string): unknown;
  whereIs(v: Vessel): string;
  /** Takes the headset's picture away: what comes next is on the page. */
  leave(): void;
  /** Into the map (null: not from here). */
  map(): (() => void) | null;
  agencies(): MenuLine[];
}
export function vrMenuHost(h: VrMenuHooks): MenuHost {
  const closing = (go: () => unknown) => () => {
    h.toggle(false);
    void go();
  };
  /** The page's lines (gameMenu.ts), as a headset draws them. */
  const lines = (): MenuLine[] => {
    const map = h.map();
    const all = menuLines(h.building() ? "hangar" : "flight", {
      title: () => h.title(),
      toPad: () => h.toPad(),
      map,
      exit: () => h.leave(),
    });
    const room: Room | null = vrMap?.on ? "map" : h.building() ? "room" : null;
    const out = all.flatMap((l): MenuLine[] => {
      if (!("returns" in l)) {
        const recall = l.kind === "resume" && menu.recallNote;
        return [
          {
            label: l.label,
            note: recall ? "Leaving recalls the ship" : undefined,
            go: l.go,
          },
        ];
      }
      // Only so many rows fit: the latest two checkpoints and the start, fewer where other lines need the rows.
      const left = ROWS - (all.length - 1) - l.more.length - (room ? 1 : 0);
      const marks = l.returns.filter(
        (_, i, of) => i < Math.min(2, left - 1) || i === of.length - 1,
      );
      return [
        ...marks.map((r) => ({
          label: `Checkpoint: ${r.label}`,
          note: r.ago && `${r.ago} ago`,
          go: r.go,
        })),
        ...l.more,
      ];
    });
    // The room's lesson (lessons.ts) again, right under "Resume".
    if (room)
      out.splice(1, 0, {
        label: "Lesson",
        go: closing(() => lessonOf(room).replay()),
      });
    return out;
  };
  return {
    get open() {
      // (gone in from the title, the page's own menu may not be made yet)
      return (appMode === "flight" || h.building()) && h.open();
    },
    toggle: (on) => {
      if (appMode === "flight" || h.building()) h.toggle(on);
    },
    lines,
    ships: () =>
      live.all
        .filter((v) => v !== live.active && !online?.leaves())
        .map((v) => ({
          label: v.name,
          note: h.whereIs(v),
          go: closing(() => h.switchTo(v.id)),
        })),
    agencies: () => h.agencies(),
    settings: quickSettings,
  };
}
