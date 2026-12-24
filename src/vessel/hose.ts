import { CHARGE, FUEL, MONO, isItem, kinds } from "./cargo";
import type { Compiled } from "./craft";

/** A hose that is out, kept with the ship it starts at (a), so that it is saved with the world, and online by the server, and comes back. */
export interface HoseTie {
  /** The other ship's id. */
  with: string;
  what: string;
  /** From this ship into the other, or the other way. */
  out: boolean;
}
/** m from the one outside to each of the two ships, to run a hose between them. Once out, it stretches as far as they go. */
export const HOSE_LENGTH = 20;
/** m/s the ships may move in relation to each other. */
export const HOSE_SPEED = 2;
/** kg a second through a hose, Wh for charge. */
const RATE: Record<string, number> = { [FUEL]: 40, [MONO]: 4, [CHARGE]: 600 };
/** How much goes in dt seconds: what the hose carries, bounded by what is there to give and the room there is. */
export const pumped = (what: string, dt: number, give: number, room: number) =>
  Math.max(0, Math.min((RATE[what] ?? 20) * dt, give, room));
/** What can go both ways between two ships: what both of them have places for. */
export const shared = (a: Compiled, b: Compiled) => {
  const k = new Set(kinds(b));
  return kinds(a).filter((x) => k.has(x) && !isItem(x));
};
