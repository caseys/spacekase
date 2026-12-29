import { skinsOf, type Skin } from "./looks.ts";
import { kids, num, val, vals, type Node } from "./cfg.ts";

/** A choice the player has in KSP's hangar: B9PartSwitch's, the game's own variants, or which set of attach points a mount has (ModuleDynamicNodes: `mounts` is what the names of the set's points start with). */
export interface Switch {
  of: Node;
  id: string;
  name: string;
  options: {
    node: Node;
    id: string;
    name: string;
    show: string[];
    skins: Skin[];
    mounts?: string;
  }[];
  first: number;
}
/** What an option may set on a choice that can be changed in flight (vessel/versions.ts takes no more). */
const IN_FLIGHT = ["prop", "fuel", "mono", "mass", "holds", "carries", "desc"];
/** Does the switch's file say it can be thrown on a flying ship? */
export const inFlight = (x: Switch) =>
  /true/i.test(
    val(x.of, "switchInFlight") ?? val(x.of, "availableInFlight") ?? "",
  );
/** Can it here: its options change something, and nothing but what a tank holds and weighs. */
export const fliesWith = (options: Record<string, any>) =>
  Object.values(options).some((o) => o.set) &&
  Object.values(options).every((o) =>
    Object.keys(o.set ?? {}).every((k) => IN_FLIGHT.includes(k)),
  );
export const slug = (t: string, taken: Set<string>) => {
  let id =
    t
      .replace(/[^\w.]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "it";
  if (/^\d+$/.test(id)) id = `v${id}`;
  for (let n = 2, was = id; taken.has(id); n++) id = `${was}-${n}`;
  taken.add(id);
  return id;
};
/** The volume the part's other switches, as chosen, add to the tanks of this one (B9's parentID). */
export function lentTo(to: Switch, switches: Switch[], picks: number[]) {
  const id = val(to.of, "moduleID");
  return switches.reduce(
    (v, x, k) =>
      id && x !== to && val(x.of, "parentID") === id
        ? v + num(x.options[picks[k]].node, "volumeAddedToParent", 0)
        : v,
    0,
  );
}
export function switchesOf(
  part: Node,
  say: (s: string | undefined) => string | undefined,
): Switch[] {
  const out: Switch[] = [];
  const ids = new Set<string>();
  for (const m of kids(part, "MODULE")) {
    const b9 = val(m, "name") === "ModuleB9PartSwitch";
    const own = val(m, "name") === "ModulePartVariants";
    const sets = val(m, "name") === "ModuleDynamicNodes";
    const all = b9
      ? kids(m, "SUBTYPE")
      : own
        ? kids(m, "VARIANT")
        : sets
          ? kids(m, "NODE_SET")
          : [];
    if (!all.length) continue;
    // KSP's own variants may leave out the usual one, which is the part as its model has it.
    const usual = val(m, "baseVariant");
    const theme = val(m, "baseThemeName");
    const unsaid = usual ?? theme ?? val(m, "baseDisplayName");
    if (own && unsaid && !all.some((x) => val(x, "name") === usual)) {
      const called = usual ?? theme ?? "Basic";
      all.unshift({
        name: "VARIANT",
        values: [
          ["name", called],
          ["displayName", val(m, "baseDisplayName") ?? called],
          ["mass", val(m, "baseMass") ?? "0"],
        ],
        nodes: [],
      });
    }
    const pieces = [
      ...new Set(
        all.flatMap((x) =>
          (kids(x, "GAMEOBJECTS")[0]?.values ?? []).map(([n]) => n),
        ),
      ),
    ]; // a variant that says nothing of a piece has it
    // What the player has from the start, and of that what holds something: a tank is sold as a tank.
    const open = all
      .map((_, i) => i)
      .filter((i) => !val(all[i], "upgradeRequired"));
    const full = open.filter((i) => kids(all[i], "RESOURCE").length);
    const free =
      full.length && !open.some((i) => num(all[i], "defaultSubtypePriority", 0))
        ? full
        : open;
    const taken = new Set<string>();
    const first = b9
      ? (free.length ? free : all.map((_, i) => i)).reduce(
          (a, i) =>
            num(all[i], "defaultSubtypePriority", 0) >
            num(all[a], "defaultSubtypePriority", 0)
              ? i
              : a,
          free[0] ?? 0,
        )
      : Math.max(
          0,
          all.findIndex((x) => val(x, "name") === usual),
        );
    const label = (x: Node, i: number) =>
      (
        [
          say(val(x, "real_title")),
          say(val(x, "title")),
          say(val(x, "displayName")),
          say(val(x, "DisplayText")),
        ].find((t) => t && !t.startsWith("#")) ??
        val(x, "name") ??
        val(x, "SetCount") ??
        `${i + 1}`
      ).slice(0, 60);
    const name =
      (b9 ? say(val(m, "switcherDescription")) : undefined) ??
      (sets ? "Mounts" : "Variant");
    out.push({
      of: m,
      id: slug(val(m, "moduleID") ?? name, ids),
      name,
      first,
      options: all.map((x, i) => ({
        node: x,
        id: slug(val(x, "name") ?? `${i + 1}`, taken),
        name: label(x, i),
        skins: skinsOf(x, b9),
        ...(sets ? { mounts: val(x, "NodePrefix") ?? "" } : {}),
        show: b9
          ? vals(x, "transform")
          : sets
            ? vals(x, "MeshTransform")
            : pieces.filter(
                (k) =>
                  !(kids(x, "GAMEOBJECTS")[0]?.values ?? []).some(
                    ([n, on]) => n === k && !/true/i.test(on),
                  ),
              ),
      })),
    });
  }
  return out;
}
