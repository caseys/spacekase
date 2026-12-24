import { kids, num, vals, type Node } from "./cfg.ts";
import { kasOf } from "./dialects.ts";

const GROUND = new Set([
  "ModuleGroundPart",
  "ModuleGroundSciencePart",
  "ModuleGroundExperiment",
  "ModuleGroundExpControl",
  "ModuleGroundCommsPart",
]);
const MOST_LITERS = 1e5; // as the part files allow
const NO_LIMIT = 1e6;
const kind = (m: Node) => m.values.find(([k]) => k === "name")?.[1];
const of = (modules: Node[], name: string) =>
  modules.find((m) => kind(m) === name);
const rounded = (x: number) => Math.round(x * 1000) / 1000;

/**
 * What a KSP part packs as and holds, by the public meaning of the settings of its modules (liters, places, tonnes), not by
 * anything of KSP's or KIS's code or numbers. size: the part's own, for one that gives no volume; m.
 * - ModuleCargoPart: packedVolume (liters; below 0: it can't be packed) and stackableQuantity (how many lie in a place).
 * - ModuleKISItem: volumeOverride, else the part's size.
 * - ModuleInventoryPart: InventorySlots, packedVolumeLimit, massLimit (tonnes).
 * - KAS's resource connector (by the module's name, dialects.ts `kasOf`): a thing that is carried, and a hose when it is run.
 *   Its winches, cables and harpoons only make a note: nothing here pulls two ships together.
 * - ModuleKISInventory: slotsX times slotsY, maxVolume (0 or absent: no limit).
 */
export function storageOf(
  modules: Node[],
  size: { r: number; h: number },
  note: (t: string) => void,
) {
  const out: {
    packs?: { volume: number; stack?: number };
    locker?: { slots: number; volume: number; mass?: number };
    hose?: true;
    thing?: "loose";
  } = {};
  // The ground-set modules are said to give the same two settings; read where they do (not confirmed by a file we have).
  const cargo =
    of(modules, "ModuleCargoPart") ??
    modules.find(
      (m) => GROUND.has(kind(m) ?? "") && num(m, "packedVolume", NaN) >= -1,
    );
  const item = of(modules, "ModuleKISItem");
  const bare = Math.PI * size.r * size.r * size.h * 1000; // liters of the part's own space
  const given = num(cargo, "packedVolume", 0);
  const over = num(item, "volumeOverride", 0);
  // Below 0, it can't be packed, whatever else is said.
  const volume =
    given < 0 ? 0 : over > 0 ? over : given > 0 ? given : item ? bare : 0;
  if (volume > 0) {
    const stack = Math.floor(num(cargo, "stackableQuantity", 1));
    out.packs = {
      volume: rounded(Math.min(MOST_LITERS, Math.max(0.001, volume))),
      ...(stack > 1 ? { stack: Math.min(1000, stack) } : {}),
    };
  }
  const bag = of(modules, "ModuleInventoryPart");
  // What a part comes with: told, not packed.
  const comes = kids(bag, "DEFAULTPARTS").flatMap((d) => vals(d, "name"));
  if (comes.length)
    note(
      `It comes with ${[...new Set(comes)].slice(0, 6).join(", ")} in KSP: not packed here`,
    );
  const box = of(modules, "ModuleKISInventory");
  if (bag) {
    const slots = Math.floor(num(bag, "InventorySlots", 0));
    const liters = num(bag, "packedVolumeLimit", 0);
    const tonnes = num(bag, "massLimit", 0);
    if (slots >= 1)
      out.locker = {
        slots: Math.min(200, slots),
        volume: Math.max(
          0.001,
          rounded(liters > 0 ? Math.min(NO_LIMIT, liters) : NO_LIMIT),
        ),
        ...(tonnes > 0
          ? {
              mass: Math.max(0.001, rounded(Math.min(NO_LIMIT, tonnes * 1000))),
            }
          : {}),
      };
  } else if (box) {
    const slots = Math.floor(num(box, "slotsX", 0) * num(box, "slotsY", 0));
    const liters = num(box, "maxVolume", 0);
    if (slots >= 1)
      out.locker = {
        slots: Math.min(200, slots),
        volume: Math.max(
          0.001,
          rounded(liters > 0 ? Math.min(NO_LIMIT, liters) : NO_LIMIT),
        ),
      };
  }
  hoses(modules, bare, out, note);
  return out;
}

/** KAS's modules: the connector makes a hose, carried and run as ours is; winches, tow bars and joints only get a note. */
function hoses(
  modules: Node[],
  liters: number,
  out: {
    packs?: { volume: number; stack?: number };
    hose?: true;
    thing?: "loose";
  },
  note: (t: string) => void,
) {
  const names = modules.flatMap((m) => {
    const k = kasOf(kind(m) ?? "");
    return k ? [[k, kind(m)!] as const] : [];
  });
  if (names.some(([k]) => k === "hose")) {
    out.hose = true;
    out.thing = "loose"; // carried: it goes in lockers, not on a ship
    out.packs ??= {
      volume: rounded(Math.min(MOST_LITERS, Math.max(0.001, liters))),
    };
  }
  for (const [k, name] of names)
    if (k === "pull")
      note(
        `${name} pulls two ships together, which nothing here does: it is only carried`,
      );
}
