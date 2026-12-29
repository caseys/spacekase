import { themes } from "../render/paints";
import type { MenuRow } from "../ui/partMenu";

/** A row that is one of a list: here, and on the glass in a headset (vrPalette.ts). */
export type PaintChoice = Extract<MenuRow, { kind: "choice" }>;

/** The ship's paint, among its figures. The first is what a ship wears with none, and is kept as none. */
export function paintRow(
  theme: string | undefined,
  set: (id: string) => void,
): PaintChoice[] {
  const all = themes(theme);
  const usual = all[0].id;
  return [
    {
      kind: "choice",
      label: "Ship paint",
      value: all.some((t) => t.id === theme) ? theme! : usual,
      options: all,
      set: (id) => set(id === usual ? "" : id),
    },
  ];
}
