import { val } from "../cfg.ts";
import { standIn } from "./names.ts";
import { block, Refused, type Planet } from "./planet.ts";

/** A file's name for a world: letters, digits and dashes. */
export const stemOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "world";

/** What it goes round: a name of ours, or the file of another world of the pack. star: it is a star. */
export interface Around {
  name: string;
  star: boolean;
}
/** stems: the pack's worlds, by name in lower case. stars: those that are stars. */
export function aroundOf(
  p: Planet,
  stems: ReadonlyMap<string, string>,
  stars: ReadonlySet<string>,
): Around {
  const ref = val(block(p.node, "Orbit"), "referenceBody")?.trim();
  if (!ref) throw new Refused("It goes round nothing");
  const mine = stems.get(ref.toLowerCase());
  if (mine) return { name: mine, star: stars.has(ref.toLowerCase()) };
  const ours = standIn(ref);
  if (ours) return { name: ours, star: ours === "Helios" };
  throw new Refused(
    ours === null
      ? `It goes round ${ref}, which has no world here to stand in for it`
      : `It goes round ${ref}, which isn't in this zip`,
  );
}
