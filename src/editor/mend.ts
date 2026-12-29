import { done, got } from "../idb";
import { fromCraftFile } from "../ksp/craftFile";
import { modParts } from "../ksp/modParts";
import { squash } from "../ksp/stockParts";
import type { Craft } from "../vessel/craft";
import { changeCrafts, designsOpen, markOf, savedCraft } from "./kept";

/**
 * KSP ships that came in without some of their parts, as KSP wrote them, by the name of the design each became. Once a mod
 * is there that has some of those parts, the ship is put together again. A design changed since then is the player's own.
 */
interface Waiting {
  text: string;
  missing: number;
  /** Its missing parts, as squash() has them. */ gone: string[];
  /** How the design was when it was made of this. */ mark: string;
}
const DB = "spacerace.waiting";
const STORE = "ships";
/** There are some: else boot.ts doesn't even load this. */
const SOME = "spacerace.waiting";
const CURRENT = "spacerace.current.v1";
/** What came of it, until the player is told. */
const TOLD = "spacerace.mended";

async function open(): Promise<IDBDatabase> {
  const rq = indexedDB.open(DB, 1);
  rq.onupgradeneeded = () => void rq.result.createObjectStore(STORE);
  return got(rq);
}
export interface Unfinished {
  craft: Craft;
  text: string;
  missing: number;
  gone: string[];
}
/** Remember these until their mods are there. Without room for it, they stay as they are. */
export async function keepWaiting(all: Unfinished[]) {
  if (!all.length) return;
  const d = await open();
  try {
    const t = d.transaction(STORE, "readwrite");
    for (const { craft, text, missing, gone } of all)
      t.objectStore(STORE).put(
        {
          text,
          missing,
          gone: gone.map(squash),
          mark: markOf(craft),
        } satisfies Waiting,
        craft.name,
      );
    await done(t);
    localStorage.setItem(SOME, "1");
  } finally {
    d.close();
  }
}

/** The one in the builder too, if it is still as it was. */
function mendCurrent(was: Craft, now: Craft) {
  const c = JSON.parse(localStorage.getItem(CURRENT) ?? "null") as Craft | null;
  if (c?.name === was.name && markOf(c) === markOf(was))
    localStorage.setItem(CURRENT, JSON.stringify(now));
}
/** Puts together again those that have more of their parts now: before the builder is there, or once a mod was added. Gives each as it was and is. */
export async function mendShips(): Promise<[Craft, Craft][]> {
  if (!designsOpen()) return []; // what localStorage has is only some of them
  const d = await open();
  try {
    const s = d.transaction(STORE).objectStore(STORE);
    const [names, all] = await Promise.all([
      got(s.getAllKeys()) as Promise<string[]>,
      got(s.getAll()) as Promise<Waiting[]>,
    ]);
    const there = modParts();
    const drop: string[] = [];
    const still: [string, Waiting][] = [];
    const better: Craft[] = [];
    const fixed: [Craft, Craft][] = [];
    for (const [i, name] of names.entries()) {
      const w = all[i];
      const was = savedCraft(name);
      if (!was || markOf(was) !== w.mark) {
        drop.push(name);
        continue;
      }
      if (!w.gone.some((g) => there.has(g))) continue;
      const o = fromCraftFile(w.text);
      if (o.missing >= w.missing) continue;
      const now = { ...o.craft, name };
      better.push(now);
      fixed.push([was, now]);
      if (!o.missing) drop.push(name);
      else
        still.push([
          name,
          {
            ...w,
            missing: o.missing,
            gone: o.gone.map(squash),
            mark: markOf(now),
          },
        ]);
    }
    if (better.length) await changeCrafts(better);
    for (const [was, now] of fixed) mendCurrent(was, now);
    const t = d.transaction(STORE, "readwrite");
    for (const name of drop) t.objectStore(STORE).delete(name);
    for (const [name, w] of still) t.objectStore(STORE).put(w, name);
    await done(t);
    if (names.length === drop.length) localStorage.removeItem(SOME);
    if (better.length)
      sessionStorage.setItem(
        TOLD,
        JSON.stringify([better.length, better.length - still.length]),
      );
    return fixed;
  } finally {
    d.close();
  }
}
/** Once: how many ships got parts, and how many of those have all of them. null: none. */
export function mended(): [number, number] | null {
  try {
    const x = sessionStorage.getItem(TOLD);
    sessionStorage.removeItem(TOLD);
    return x ? (JSON.parse(x) as [number, number]) : null;
  } catch {
    return null;
  }
}
