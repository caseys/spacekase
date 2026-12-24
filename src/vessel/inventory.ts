import { partDef, type PartDef } from "./catalog";
import { RCS_POD } from "../config";
import { MOST_ITEMS, MOST_N, cleanItems, type Item } from "./items";

export interface Locker {
  slots: number;
  volume: number;
  mass?: number;
}
/** The part a thing is; null if it is from a mod that isn't here. */
export const defOf = (id: string) => {
  try {
    return partDef(id);
  } catch {
    return null; // not here: from a mod that isn't
  }
};
export type { Item };
/** kg of a thing as it comes: full of propellant, monopropellant and what it is launched with, as it is priced (progress/parts.ts). */
export const fullKg = (d: PartDef) =>
  d.mass +
  d.prop +
  (d.mono ?? 0) +
  (RCS_POD[d.id]?.prop ?? 0) +
  Object.values(d.carries ?? {}).reduce((n, x) => n + x, 0);
/** What the part packs as, if it can be packed. */
export const packsOf = (id: string) => defOf(id)?.packs ?? null;
/** The locker of a part, if it has one. */
export const lockerOf = (part: string): Locker | null =>
  defOf(part)?.locker ?? null;
/** Places an entry takes. */
const placesOf = (i: Item) =>
  Math.ceil(i.n / Math.max(1, packsOf(i.id)?.stack ?? 1));

/** What a list takes and weighs. */
export function usedOf(items: readonly Item[] | undefined) {
  let slots = 0;
  let volume = 0;
  let kg = 0;
  for (const i of items ?? []) {
    const d = defOf(i.id);
    slots += placesOf(i);
    volume += (d?.packs?.volume ?? 0) * i.n;
    kg += (d ? fullKg(d) : 0) * i.n;
  }
  return { slots, volume, kg };
}
/** kg of a list: what it adds to the part. */
export const kgOf = (items: readonly Item[] | undefined) =>
  items?.length ? usedOf(items).kg : 0;

/** How many more of this thing fit (0 if it can't be packed). */
export function room(
  lock: Locker,
  items: readonly Item[] | undefined,
  id: string,
): number {
  const p = packsOf(id);
  const d = defOf(id);
  if (!p || !d) return 0;
  const u = usedOf(items);
  const stack = Math.max(1, p.stack ?? 1);
  // Joining a heap that has room costs no place.
  const open = (items ?? []).find((i) => i.id === id && !i.kept);
  const free = open ? (stack - (open.n % stack)) % stack : 0;
  const byVolume = Math.floor((lock.volume - u.volume) / p.volume + 1e-9);
  const byMass =
    lock.mass === undefined || fullKg(d) <= 0
      ? Infinity
      : Math.floor((lock.mass - u.kg) / fullKg(d) + 1e-9);
  const byPlace = free + Math.max(0, lock.slots - u.slots) * stack;
  return Math.max(0, Math.min(byVolume, byMass, byPlace, MOST_N));
}
/** Adds up to n of a thing, as many as fit. Returns the new list, and how many went in. */
export function add(
  lock: Locker,
  items: readonly Item[] | undefined,
  id: string,
  n: number,
  kept?: Item["kept"],
): { items: Item[]; added: number } {
  const had = (items ?? []).map((i) => ({ ...i }));
  const k = Math.min(Math.floor(n), room(lock, had, id), kept ? 1 : MOST_N);
  if (!(k > 0) || had.length >= MOST_ITEMS) return { items: had, added: 0 };
  const heap = kept ? undefined : had.find((i) => i.id === id && !i.kept);
  if (heap) heap.n = Math.min(MOST_N, heap.n + k);
  else had.push({ id, n: k, ...(kept ? { kept: { ...kept } } : {}) });
  return { items: had, added: k };
}
/** Takes n out of entry `at` (all of it if there are fewer). The new list. */
export function take(
  items: readonly Item[] | undefined,
  at: number,
  n: number,
): Item[] {
  const had = (items ?? []).map((i) => ({ ...i }));
  const i = had[at];
  if (!i) return had;
  i.n -= Math.floor(n);
  return had.filter((x) => x.n > 0);
}
/** Is it all within the locker? (A list may not be, after a mod changed its sizes: it is still flown as it is.) */
export function fits(lock: Locker, items: readonly Item[] | undefined) {
  const u = usedOf(items);
  return (
    u.slots <= lock.slots &&
    u.volume <= lock.volume + 1e-9 &&
    (lock.mass === undefined || u.kg <= lock.mass + 1e-9)
  );
}

/** What a part of a design holds, if it has a locker and the list is sound: never throws. */
export const heldBy = (part: string, inv: unknown): Item[] | undefined => {
  if (!inv || !lockerOf(part)) return undefined;
  const l = cleanItems(inv);
  return l?.length ? l : undefined;
};
/** The sound lists of the parts of a design that has any, by part id, with their weight: as a compiled part has them. */
export function heldIn(
  parts: readonly { id: number; part: string; inv?: unknown }[],
) {
  const out = new Map<number, { inv: Item[]; kg: number }>();
  for (const p of parts) {
    const inv = p.inv ? heldBy(p.part, p.inv) : undefined;
    if (inv) out.set(p.id, { inv, kg: kgOf(inv) });
  }
  return out;
}
/** kg packed in the locker of a part of a design. */
export const invKg = (p: { part: string; inv?: unknown }) =>
  p.inv ? kgOf(heldBy(p.part, p.inv)) : 0;
/**
 * What a list from outside (a file, a link) may hold in this part: things here that can't be packed are dropped, and what is
 * more than the locker takes is left out. Unknown things stay. null: it has no locker.
 */
export function trimmed(part: string, items: readonly Item[]): Item[] | null {
  const lock = lockerOf(part);
  if (!lock) return null;
  let out: Item[] = [];
  for (const it of items) {
    if (!defOf(it.id)) {
      out.push({ ...it }); // from a mod that isn't here
    } else if (packsOf(it.id)) {
      const r = add(lock, out, it.id, it.n, it.kept);
      out = r.items;
    }
  }
  return out;
}
/** The same for a list not yet checked: undefined if it isn't sound or there is nothing to keep. */
export const strict = (part: string, raw: unknown): Item[] | undefined => {
  const l = cleanItems(raw);
  const t = l && trimmed(part, l);
  return t?.length ? t : undefined;
};
