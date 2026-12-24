/** The title once one is in a world already, for a headset: the page's own is only there as a page starts, and starting a page anew ends VR. */
import { titleLines } from "../ui/splash";
import { button, el } from "../ui/worlds";
import type { Vessel } from "../world/store";
import { appMode, live } from "./ctx";
import { builderLines } from "./leaving";
import type { VrView } from "../render/vr";

/** The page's menu is open behind it, so the flight waits. */
export function vrTitle(
  vr: VrView,
  h: {
    whereIs(v: Vessel): string;
    /** The menu is open still: a headset taken off leaves the player there. */
    open(): boolean;
    close(): void;
    pad(): unknown;
    builder(): unknown;
    worlds(into: HTMLElement): unknown;
  },
) {
  const root = el("div");
  const box = el("div", "sp-btns");
  const list = el("div");
  const go = (label: string, act?: () => unknown) =>
    button(
      label,
      () => {
        h.close();
        void act?.();
      },
      act ? "sp-start sp-alt" : "sp-start",
    );
  box.append(
    go("Continue"),
    go("Launch pad", () => h.pad()),
  );
  // (in the builder, Continue is the way back to it)
  const v = appMode === "flight" ? live.active : null;
  if (appMode === "flight") box.append(go("Builder", () => h.builder()));
  // (the page's menu is open there: the flight waits for whoever takes the headset off)
  box.append(button("Exit VR", () => vr.leave("the title"), "sp-start sp-alt"));
  root.append(box, list);
  titleLines(
    box,
    v ? [v.name, h.whereIs(v)] : builderLines(live.world.name, live.all.length),
  );
  void h.worlds(list);
  vr.pages.show(root, () => h.open());
}
