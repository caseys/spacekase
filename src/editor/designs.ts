import { online } from "../app/online";
import type { Craft } from "../vessel/craft";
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
/** Among the saved designs, in place of one of that name. Throws if there is no room. */
export const saveCraft = (c: Craft) => changeCrafts([c]);
/** Keep ships that came from files among the saved designs, each under a name that no saved or stock ship has. Gives them back as kept; throws if there is no room for all. */
export async function keepCrafts(cs: Craft[]): Promise<Craft[]> {
  const taken = new Set([...craftNames(), ...EXAMPLES.map((e) => e.name)]);
  for (const c of cs) {
    const base = (c.name = c.name in {} ? "Ship" : c.name); // "__proto__" can't be kept
    for (let n = 2; taken.has(c.name); n++)
      c.name = `${base.slice(0, 36)} (${n})`;
    taken.add(c.name);
  }
  await changeCrafts(cs);
  return cs;
}
