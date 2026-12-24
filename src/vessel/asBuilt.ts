import { cloneCraft, type Craft } from "./craft";
import { matchTanks } from "./match";

/**
 * A design as the builder would show it: fuels told apart, tanks holding what the engines burn. What a new flight starts from,
 * so that it flies the figures the builder gave. say: what to tell the player, if a tank was changed.
 */
export function asBuilt(c: Craft): { craft: Craft; say: string } {
  const craft = cloneCraft(c);
  craft.told = true;
  return {
    craft,
    say: matchTanks(craft) ? "Tanks changed to hold what its engines burn" : "",
  };
}
