import { modSet } from "../app/worldMods";
import { added, choose, chosen } from "../plugins/choices";
import { installed, isActive, onByDefault } from "../plugins/manifests";
import { isHidden } from "../plugins/modRegistry";
import { supportLine } from "./modSupport";
import { modsScreen, shipsUsing } from "./mods";
import type { Setting } from "./quickSettings";

const GROUP = "Mods";
/** The mods of the open world, each a switch: what the settings list of the headset and of the page have of the Mods list. */
export function modSettings(): Setting[] {
  if (!modsScreen.world) return [];
  const ids = [
    ...new Set([...installed.keys(), ...Object.keys(added())]),
  ].filter((id) => !isHidden(id));
  const mod = (id: string) => installed.get(id) ?? added()[id]?.manifest;
  const on = (id: string) =>
    chosen()[id] ??
    (installed.has(id) ? onByDefault(installed.get(id)!) : true);
  return ids
    .sort((a, b) => (mod(a)?.name ?? a).localeCompare(mod(b)?.name ?? b))
    .map((id) => ({
      id: `mod:${id}`,
      group: GROUP,
      name: mod(id)?.name ?? id,
      value: () => (on(id) ? "ON" : "OFF"),
      step: () => {
        choose({ [id]: !on(id) });
        modsScreen.world?.keep(modSet());
      },
      note: () => {
        const n = shipsUsing.of(id);
        const sup = mod(id)?.support;
        return [
          on(id) !== isActive(id) ? "Needs a restart." : "",
          !on(id) && n
            ? `${n} ship${n === 1 ? "" : "s"} here use${n === 1 ? "s" : ""} it: stand-in parts while off.`
            : "",
          sup ? supportLine(sup) : "",
        ]
          .filter(Boolean)
          .join(" ");
      },
    }));
}
