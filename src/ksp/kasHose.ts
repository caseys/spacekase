import type { Item } from "../vessel/inventory";
import { add, lockerOf } from "../vessel/inventory";
import { squash } from "./stockParts";

/** KAS's parts that run a pipe to another ship. Each is a small locker here, with a hose of ours in it (vessel/hose.ts). */
const PIPES = new Set(["KAS.RTS1"].map(squash));
const HOSE = "kit.hose";

/** What the part that stands in for this one of KSP's holds: with a hose, if it was a pipe socket. */
export function withHose(name: string, part: string, held: Item[]): Item[] {
  const lock = PIPES.has(squash(name)) && lockerOf(part);
  return lock ? add(lock, held, HOSE, 1).items : held;
}
