import { BODIES } from "../sim/bodies";
import { atBody } from "../sim/axis";
import { hasRegions, regionAt } from "../sim/regions";
import { norm, type Vec3 } from "../sim/vec";
import { sampleTerrain } from "../terrain/height";
import type { Notebook } from "./notebook";

/**
 * Somebody on foot is in a named place: the first to walk each has it in the notebook by name, and nothing more. Asked about once
 * a second, for each who is out.
 */
export function noteWalks(
  book: Notebook,
  s: {
    t: number;
    crew: {
      out: readonly { id: string; body: number; r: Vec3; mode: string }[];
    };
  },
  who: (id: string) => { name: string } | undefined,
  ship: string,
  say: (text: string) => void,
) {
  const found: string[] = [];
  for (const w of s.crew.out) {
    const b = BODIES[w.body];
    if (w.mode !== "ground" || !b || !hasRegions(b)) continue;
    const d = norm(atBody(b, s.t, w.r));
    const name = regionAt(b, d, sampleTerrain(b.id, d, b.radius).h);
    if (
      name &&
      book.walked(b, name, { who: who(w.id)?.name ?? "", ship, t: s.t })
    )
      found.push(`${name} on ${b.name}`);
  }
  if (found.length) say(`In the notebook: ${found.join(", ")}`);
}
