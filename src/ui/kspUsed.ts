import { savedCrafts } from "../editor/designs";
import { PLANE_PARTS, STOCK_PARTS, squash } from "../ksp/stockParts";
import type { Craft } from "../vessel/craft";

/** The parts of the player's ships here, saved ones and the one in the builder, by our id. */
function used(): Set<string> {
  const crafts: Craft[] = Object.values(savedCrafts());
  try {
    const now = JSON.parse(localStorage.getItem("spacerace.current.v1") ?? "");
    if (now && Array.isArray(now.parts)) crafts.push(now);
  } catch {
    /* none in the builder */
  }
  return new Set(crafts.flatMap((c) => c.parts.map((p) => p.part)));
}

/** Of a pack's parts (by key): those that stand in KSP for one of ours that the player's ships have. */
export function partsMyShipsUse(keys: string[]): string[] {
  const mine = used();
  return keys.filter((k) => {
    const key = squash(k);
    const id = STOCK_PARTS.get(key) ?? PLANE_PARTS.get(key);
    return !!id && mine.has(id);
  });
}
