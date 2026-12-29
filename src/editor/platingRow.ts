import type { MenuRow } from "../ui/partMenu";
import type { CraftPart } from "../vessel/craft";
import { PLATING, canPlate } from "../vessel/plating";

/** all: the ship, as its copies go along. A command module's radiation plating: none, light or heavy. Nothing unless all are command modules. */
export function platingRow(
  ps: CraftPart[],
  all: CraftPart[],
  before: () => void,
  after: () => void,
): MenuRow[] {
  if (!ps.length || !ps.every((p) => canPlate(p.part))) return [];
  const now = PLATING[ps[0].plate ?? 0]?.id ?? "none";
  return [
    {
      kind: "choice",
      label: "Radiation plating",
      segmented: true,
      value: now,
      options: PLATING.map(({ id, name, kg }) => ({
        id,
        name: kg ? `${name} (+${kg} kg)` : name,
      })),
      about: [
        "A layer of dense shielding inside the module. It keeps radiation off the crew in belts and near the star, and it makes the module heavier by the mass shown.",
        "It does little against deep space's own rays, and a full tank or two between the crew and the belt does about as much, free.",
      ],
      set: (id) => {
        const n = PLATING.findIndex((x) => x.id === id);
        if (n < 0) return;
        before();
        for (const p of all) {
          if (!ps.some((q) => q === p || (q.sym && q.sym === p.sym))) continue;
          if (n === 0) delete p.plate;
          else p.plate = n as 1 | 2;
        }
        after();
      },
    },
  ];
}
