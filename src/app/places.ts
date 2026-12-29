/**
 * places.ts: where the player is, as far as mods are concerned: the title page, the builder (and the ship list), a
 * flight, or the map (in a flight, or browsing from the builder). main.ts sets it as the player moves; the walls
 * (src/gate/walled.ts) and the page's mods (src/plugins/ui.ts) listen. `runs` in a mod's plugin.json names the ones it is in.
 */
export const PLACES = ["title", "builder", "flight", "map"] as const;
export type Place = (typeof PLACES)[number];

let here: Place = "title";
const ears = new Set<(p: Place) => void>();
export const place = () => here;
/** Where the player is, from what main.ts knows: the title covering, the app's mode, a map open (in flight, or browsing),
 *  and the Infra tab (putting up buildings: the builder's, though it opens over the map). */
export const placeFrom = (
  title: boolean,
  mode: string,
  map: boolean,
  infra = false,
): Place =>
  title
    ? "title"
    : infra
      ? "builder"
      : map
        ? "map"
        : mode === "editor"
          ? "builder"
          : "flight";
/** Says where the player is now; the listeners hear it only if it changed. */
export function setPlace(p: Place) {
  if (p === here) return;
  here = p;
  for (const f of [...ears]) f(p);
}
/** Hear each move. Returns the way to stop. */
export function onPlace(fn: (p: Place) => void) {
  ears.add(fn);
  return () => void ears.delete(fn);
}
/** Does a mod with this `runs` run in a place? Leaving it out is all four. */
export const runsIn = (runs: readonly string[] | undefined, p: Place) =>
  !runs || runs.includes(p);
