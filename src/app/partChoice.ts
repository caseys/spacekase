import type * as THREE from "three/webgpu";
import type { MenuRow } from "../ui/partMenu";
import { PartTab } from "../ui/partTab";

/** Parts chosen with a click on the ship: their panes on the card's Part tab (nothing is lit on the ship in flight: that is the builder's). */
export function partChoice(
  card: HTMLElement,
  ship: () => {
    craft: { parts: { def: string }[] };
    mesh: (i: number) => THREE.Object3D | undefined;
  },
  on: (i: number) => boolean,
  menu: (i: number) => { title: string; sub: string; rows: MenuRow[] },
) {
  const tab = new PartTab(
    card,
    (i) => (ship().craft.parts[i] && on(i) ? menu(i) : null),
    (i) => {
      const { parts } = ship().craft;
      return parts.flatMap((p, k) =>
        p.def === parts[i].def && on(k) ? [k] : [],
      );
    },
  );
  return {
    tab,
    /** Each frame. */
    tick() {
      tab.tick(ship().craft);
    },
  };
}
