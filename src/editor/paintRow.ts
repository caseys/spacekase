import { themes } from "../render/paints";
import type { MenuRow } from "../ui/partMenu";

/** The ship's paint, among its figures: nothing when no paints are offered. */
export function paintRow(
  theme: string | undefined,
  set: (id: string) => void,
): MenuRow[] {
  const all = themes(theme);
  if (!all.length) return [];
  return [
    {
      kind: "choice",
      label: "Ship paint",
      value: all.some((t) => t.id === theme) ? theme! : "",
      options: [{ id: "", name: "Standard" }, ...all],
      set,
    },
  ];
}
