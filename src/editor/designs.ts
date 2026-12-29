import { online } from "../app/online";
import { heardBy, tell } from "../gate/door";
import { asDesign, cloneCraft, type Craft } from "../vessel/craft";
import { EXAMPLES } from "../vessel/stock";
import { changeCrafts, craftNames, savedCraft, savedCrafts } from "./kept";

export { craftNames, savedCraft, savedCrafts };
export function deleteCraft(name: string) {
  const was = savedCraft(name);
  if (was) online?.designGone(name, was);
  changeCrafts([], [name]).catch((e: unknown) =>
    console.error("Not deleted", e),
  );
}
const presets = new Set(EXAMPLES.map((e) => e.name));
/** This name, or with the next number to it if a ship has it: "Tern (2)". */
function freeName(name: string, taken: Set<string>) {
  if (!taken.has(name)) return name;
  const base = name.replace(/ \(\d+\)$/, "").slice(0, 36);
  let n = 2;
  while (taken.has(`${base} (${n})`)) n++;
  return `${base} (${n})`;
}
/** What a ship of this name would be saved as, and whether one that is saved already gives way to it. */
export function savedAs(name: string): { name: string; replaces: boolean } {
  const all = craftNames();
  const replaces = all.includes(name);
  if (replaces || !presets.has(name)) return { name, replaces };
  return { name: freeName(name, new Set([...all, ...presets])), replaces };
}
/** It has a name of its own: not one of the game's, and not none. */
export const isNamed = (c: Craft) =>
  c.name !== "Untitled" && (!presets.has(c.name) || !!savedCraft(c.name));
/** A name for a ship nobody has named: "Ship 1", or with the next number that is free. */
export function plainName() {
  const all = new Set(craftNames());
  let n = 1;
  while (all.has(`Ship ${n}`)) n++;
  return `Ship ${n}`;
}
/** A copy to work on, under a name that no saved ship and none of the game's has. */
export const copyCraft = (c: Craft): Craft => ({
  ...cloneCraft(c),
  name: freeName(c.name, new Set([...craftNames(), ...presets])),
});
/** Among the saved designs, in place of one of that name; under one of the game's own names it gets a number instead (c is renamed). Throws if there is no room. */
export function saveCraft(c: Craft) {
  if (presets.has(c.name) && !savedCraft(c.name)) c.name = copyCraft(c).name;
  return changeCrafts([asDesign(c)]);
}
/** The builder's Save: the same, and the mods that listen are told. */
export async function saveFromBuilder(c: Craft) {
  const replaced = craftNames().includes(c.name);
  await saveCraft(c);
  if (heardBy("saved")) tell("saved", { name: c.name, replaced });
}
/** Keep ships that came from files among the saved designs, each under a name that no saved or stock ship has. Gives them back as kept; throws if there is no room for all. */
export async function keepCrafts(cs: Craft[]): Promise<Craft[]> {
  const taken = new Set([...craftNames(), ...presets]);
  for (const c of cs) {
    c.name = freeName(c.name in {} ? "Ship" : c.name, taken); // "__proto__" can't be kept
    taken.add(c.name);
  }
  await changeCrafts(cs.map(asDesign));
  return cs;
}
