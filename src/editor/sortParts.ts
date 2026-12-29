import { fullKg } from "../vessel/inventory";
import { categoryOf, partDef, type PartDef } from "../vessel/catalog";
import { inSource, wordsOf } from "./fromMods";
import { SIZES, sizeKeys } from "./partSize";

/** What of the parts is wanted: the page's list and the headset's go by the same. */
export interface Filter {
  /** A category's name. "": all kinds. */
  cat: string;
  /** "1.2", "side". "": all sizes. */
  size: string;
  /** As inSource takes it. "": everything. */
  src: string;
  /** What was typed, from wordsIn: each has to be found. */
  words: string[];
}
export const wordsIn = (typed: string) => typed.toLowerCase().split(/\s+/);
export const SIZE_CHOICES = ["", ...SIZES.map(String), "side"];
export const sizeName = (s: string) =>
  s === "side" ? "Side" : s ? `${s} m` : "All sizes";
const fitsSize = (d: PartDef, size: string) => {
  if (!size) return true;
  const keys = sizeKeys(d);
  return keys ? keys.split(" ").includes(size) : size !== "side";
};
export const fits = (d: PartDef, f: Filter) =>
  (!f.cat || categoryOf(d) === f.cat) &&
  inSource(f.src, d.plugin ?? "") &&
  fitsSize(d, f.size) &&
  f.words.every((w) => wordsOf(d).includes(w));
/** Which kinds and sizes have a part in the chosen source. */
export function within(parts: PartDef[], src: string) {
  const here = parts.filter((d) => inSource(src, d.plugin ?? ""));
  const cats = new Set<string>(here.map(categoryOf));
  return {
    kind: (cat: string) => !cat || cats.has(cat),
    size: (size: string) => !size || here.some((d) => fitsSize(d, size)),
  };
}

/** The orders there are, with their names, as the menu lists them. */
export const ORDERS = [
  ["type", "Type"],
  ["mass", "Mass, light first"],
  ["cost", "Cost, cheap first"],
  ["size", "Size, small first"],
  ["name", "Name"],
  ["recent", "Recently used"],
] as const;

/** The parts list's order: by type as listed (the default), or by mass, size, name, or what was used last. */
const KEY = "spacerace.recentParts";
const recent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
};
/** How often one has been remembered: whoever goes by the last used knows to look again. */
export let remembered = 0;
/** A part was picked up from the list. */
export const remember = (id?: string) => {
  if (!id) return;
  remembered++;
  localStorage.setItem(
    KEY,
    JSON.stringify([id, ...recent().filter((x) => x !== id)].slice(0, 40)),
  );
};

/** A list in one of the ORDERS. Ties keep the order it is listed in. of: the part of each. */
export function inOrder<T>(
  list: T[],
  of: (x: T) => PartDef,
  order: string,
  price: (d: PartDef) => number,
): T[] {
  const used = order === "recent" ? recent() : [];
  const key = (d: PartDef): number | string => {
    if (order === "mass") return fullKg(d);
    if (order === "cost") return price(d);
    if (order === "size") return 2 * Math.max(d.rTop, d.rBot);
    if (order === "name") return d.name.toLowerCase();
    if (order === "recent")
      return used.includes(d.id) ? used.indexOf(d.id) : 1e6;
    return 0;
  };
  return list
    .map((x, i) => ({ x, i, k: key(of(x)) }))
    .sort(
      (a, b) =>
        (typeof a.k === "string"
          ? a.k.localeCompare(String(b.k))
          : a.k - Number(b.k)) || a.i - b.i,
    )
    .map((a) => a.x);
}
/** Put the tiles in order, ahead of `end`. They are listed as they are given. */
export function arrange(
  order: string,
  tiles: HTMLElement[],
  grid: HTMLElement,
  end: HTMLElement,
  price: (d: PartDef) => number,
) {
  const of = (t: HTMLElement) => partDef(t.dataset.part!);
  for (const t of inOrder(tiles, of, order, price)) grid.insertBefore(t, end);
}

/** The cost entry shows only where there are prices. True: it was the order in use and is gone, so back to the type order. */
export function costOption(menu: HTMLElement, priced: boolean, order: string) {
  const cost = menu.querySelector<HTMLButtonElement>("[data-sort=cost]");
  if (!cost) return false;
  cost.hidden = !priced;
  if (priced || order !== "cost") return false;
  menu.querySelector<HTMLButtonElement>("[data-sort=type]")?.click();
  return true;
}
