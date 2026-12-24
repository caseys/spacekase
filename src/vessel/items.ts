/** Things one can count, as a plain list: no catalog, so that the server may read it too. */
export interface Item {
  /** The part it is. One from a mod that isn't here stays in the list, weighs nothing and takes a place. */
  id: string;
  n: number;
  /** What it keeps of its own (a battery's charge, where a sample came from). Such things don't lie in a heap. */
  kept?: Record<string, number | string | boolean>;
}
export const MOST_ITEMS = 64;
export const MOST_N = 1000;
const MOST_KEPT = 8;
/** Times in seconds run to 1e9 in 31 years of game time: far beyond that is not a time. */
const MOST_KEPT_NUMBER = 1e12;
const ID = /^[\w.@-]{1,80}$/;
const KEY = /^[\w.-]{1,40}$/;
const BAD_KEY = new Set(["__proto__", "constructor", "prototype"]);

/** A list from somewhere that can't be trusted (a file, a link, a message): its sound entries if it is a small list, else null. One bad entry doesn't take the rest with it. */
export function cleanItems(raw: unknown): Item[] | null {
  if (!Array.isArray(raw) || raw.length > MOST_ITEMS) return null;
  return raw.flatMap((r) => cleanItem(r) ?? []);
}
/** One entry, if it is sound. */
function cleanItem(r: any): Item | null {
  if (
    !r ||
    typeof r !== "object" ||
    typeof r.id !== "string" ||
    !ID.test(r.id) ||
    !Number.isInteger(r.n) ||
    r.n < 1 ||
    r.n > MOST_N
  )
    return null;
  const item: Item = { id: r.id, n: r.n };
  if (r.kept === undefined) return item;
  const k = r.kept;
  if (
    r.n > 1 || // what keeps its own state lies by itself
    !k ||
    typeof k !== "object" ||
    Array.isArray(k) ||
    Object.keys(k).length > MOST_KEPT
  )
    return null;
  for (const [key, v] of Object.entries(k)) {
    if (
      BAD_KEY.has(key) ||
      !KEY.test(key) ||
      !(
        typeof v === "boolean" ||
        (typeof v === "number" && Math.abs(v) <= MOST_KEPT_NUMBER) ||
        (typeof v === "string" && v.length <= 60)
      )
    )
      return null;
  }
  item.kept = { ...k };
  return item;
}
