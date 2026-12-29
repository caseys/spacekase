import type { World } from "../world/store";
import {
  standing,
  wrong,
  type Entry,
  type Facts,
  type Standing,
} from "./ledger";

/** Where the list is kept with the world (World.data, under a name no mod can have). Online it goes along with the rest of that. */
export const KEY = "core:ledger";
const listOf = (w: World): Entry[] => {
  const l = w.data?.[KEY]?.list;
  return Array.isArray(l) ? l : [];
};

/** Is progress earned in this world? My Worlds are free: nothing is locked or costs anything, and no list is kept. */
export const earns = (w: World) => !!w.rules?.earn;

/** What an agency has earned, for the world being played. The sums are kept until the list changes. */
export class Program {
  private was: { list: Entry[]; n: number; now: Standing } | null = null;
  constructor(
    private readonly world: () => World,
    private readonly keep: () => void,
  ) {}
  get on() {
    return earns(this.world());
  }
  get list(): readonly Entry[] {
    return listOf(this.world());
  }
  get now(): Standing {
    const list = listOf(this.world());
    if (this.was?.list !== list || this.was.n !== list.length)
      this.was = { list, n: list.length, now: standing(list) };
    return this.was.now;
  }
  /** Something happened. Returns why it can't be added (null: it is). quiet: whoever says so sees to it that it is saved. */
  add(e: Entry, f: Facts, quiet = false): string | null {
    if (!this.on) return "Nothing is earned here";
    const why = wrong(this.now, e, f);
    if (why) return why;
    const w = this.world();
    const at = ((w.data ??= {})[KEY] ??= {});
    (Array.isArray(at.list) ? at.list : (at.list = [])).push(e);
    if (!quiet) this.keep();
    return null;
  }
}
/** A world where progress is earned, with what was earned so far. */
export function earning(w: World, list: Entry[]): World {
  return {
    ...w,
    rules: { ...w.rules, earn: true },
    data: { ...w.data, [KEY]: { ...w.data?.[KEY], list } },
  };
}
/** How long the list is, to come back to. By number and not by time: a ship is paid for at the very moment one goes back to. */
export const lengthOf = (w: World) => listOf(w).length;
export function cutTo(w: World, n: number | undefined) {
  const l = listOf(w);
  if (n !== undefined && l.length > n) l.length = n;
}
