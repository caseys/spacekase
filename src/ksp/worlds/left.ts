import type { Worlds } from "./make.ts";

/** What worlds say that the game has no use for, in one line each: said once for the pack, behind the info button. */
export function leftOut(w: Worlds): string[] {
  const out: string[] = [];
  if (w.measured)
    out.push(
      "Its worlds are made for another measure: they are scaled to ours, its biggest as big as our biggest and its smallest as our smallest",
    );
  if (w.changes)
    out.push(
      "Its changes to worlds that are there already stay behind: ours are never changed",
    );
  if (w.unmade)
    out.push(
      "Some of its changes to its own worlds do more than set a value or add a block, and stay behind",
    );
  if (w.planets.length)
    out.push(
      "Biomes, science values, normal maps, shaders and the ring shader's own settings stay behind",
    );
  return out;
}
