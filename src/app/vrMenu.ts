/** What the menu in a headset (src/render/vrMenu.ts) has in it. main.ts hands in how each thing is done. */
import { appMode, live, menu, vrMap } from "./ctx";
import { losesWorld, panelRow, takeVrTab } from "./applying";
import { menuLines } from "./gameMenu";
import { lessonOf, type Room } from "./lessons";
import { ROWS, type MenuHost, type MenuLine } from "../render/vrMenu";
import { online } from "./online";
import { quickSettings } from "../ui/quickSettings";
import { ask, asked } from "../ui/worlds";
import type { Vessel } from "../world/store";

export interface VrMenuHooks {
  open(): boolean;
  /** In the builder there, which has a menu too, a shorter one. */
  building(): boolean;
  /** The title, without leaving the headset. */
  title(): void;
  /** The page's title, which ends what is loading. */
  home(): void;
  toggle(on: boolean): void;
  toPad(): void;
  switchTo(id: string): unknown;
  whereIs(v: Vessel): string;
  /** Takes the headset's picture away: what comes next is on the page. */
  leave(): void;
  agencies(): MenuLine[];
}
const STOP = "Stop loading?";

export function vrMenuHost(h: VrMenuHooks): MenuHost {
  const closing = (go: () => unknown) => () => {
    h.toggle(false);
    void go();
  };
  const ways = () =>
    menuLines(h.building() ? "hangar" : "flight", {
      title: () => h.title(),
      toPad: () => h.toPad(),
      exit: () => h.leave(),
    });
  /** The page's lines (gameMenu.ts), as a headset draws them. */
  const lines = (): MenuLine[] => {
    const all = ways();
    const room: Room | null = vrMap?.on ? "map" : h.building() ? "room" : null;
    const out = all.flatMap((l): MenuLine[] => {
      if (!("returns" in l)) {
        return l.kind ? [] : [{ label: l.label, go: l.go }];
      }
      // Only so many rows fit: the latest two checkpoints and the start, fewer where other lines need the rows.
      const left = ROWS - (all.length - 3) - l.more.length - (room ? 1 : 0);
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
    // The room's lesson (lessons.ts) again.
    if (room)
      out.unshift({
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
    askStop: () => {
      if (asked?.title === STOP) return;
      void ask(STOP, "", ["Back to title", "Keep waiting"], {
        player: true,
        over: true,
      }).then((n) => {
        if (n === 0) h.home();
      });
    },
    loaded: () => {
      if (asked?.title === STOP) asked.pick(-1);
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
    row: (tab) => panelRow(ways(), tab, quickSettings()),
    warning: () =>
      menu.recallNote ? "Leaving recalls the ship" : losesWorld(),
    opensOn: takeVrTab,
  };
}
