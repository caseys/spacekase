import {
  CATEGORIES,
  categoryOf,
  stacks,
  type PartDef,
} from "../vessel/catalog";

/** How advanced a part is, 1 to 10, or 0 for one that says nothing (a mod's file may say anything). */
export const eraOf = (d: PartDef) =>
  Math.min(10, Math.max(0, Math.round(Number(d.era)) || 0));

/** The standard diameters across a stack end, m. */
export const SIZES = [0.6, 1.2, 1.8, 2.4, 3.7, 4.85, 6];
/** A part this close to a size counts as it: converted parts come out a little off. */
const NEAR = 0.05;
const sizeOf = (r: number) =>
  SIZES.find((s) => Math.abs(2 * r - s) <= s * NEAR);

/**
 * The sizes a part fits: none for one that goes on a hull or has an odd end, two (top first) for an
 * adapter. An engine's and a solid's lower radius is their nozzle's, and says nothing.
 */
function sizesOf(d: PartDef): number[] {
  if (!stacks(d)) return [];
  if (
    d.top &&
    d.bottom &&
    d.kind !== "engine" &&
    d.kind !== "solid" &&
    d.kind !== "pod"
  ) {
    const a = sizeOf(d.rTop);
    const b = sizeOf(d.rBot);
    if (a && b && a !== b) return [a, b];
  }
  const s = sizeOf(Math.max(d.rTop, d.rBot));
  return s ? [s] : [];
}

/** What the size chips match: "1.2", "1.2 2.4" or "side". Empty: it stacks but is of no standard size, and shows with every one. */
export const sizeKeys = (d: PartDef) =>
  stacks(d) ? sizesOf(d).join(" ") : "side";

/** The list's order: by category and kind, then size, then thrust or length. */
export function byKindAndSize(a: PartDef, b: PartDef) {
  const rank = (d: PartDef) => {
    const c = CATEGORIES.findIndex((x) => x.name === categoryOf(d));
    const s = sizesOf(d);
    return [
      c,
      eraOf(d),
      CATEGORIES[c]?.kinds.indexOf(d.kind) ?? 0,
      s.length ? Math.max(...s) : 2 * Math.max(d.rTop, d.rBot),
      s.length > 1 ? Math.min(...s) : 0,
      d.engine?.thrustVac ?? d.h,
    ];
  };
  // Parts of the plain kind are many different things: keep each sort together.
  const sort =
    a.kind === "part" && b.kind === "part" && categoryOf(a) === categoryOf(b)
      ? eraOf(a) - eraOf(b) || a.short.localeCompare(b.short)
      : 0;
  if (sort) return sort;
  const x = rank(a);
  const y = rank(b);
  const i = x.findIndex((v, k) => v !== y[k]);
  return i < 0 ? a.name.localeCompare(b.name) : x[i] - y[i];
}
/** In the corner of a part's picture. */
export const sizeTag = (d: PartDef) => {
  const s = sizesOf(d).join("→");
  return s ? `<i class="pt-size">${s}</i>` : "";
};

/** The era, as a row of the part's details: none for a part that has none. */
export const eraRow = (d: PartDef): [string, string][] =>
  d.era ? [["Era", `${eraOf(d)} of 10`]] : [];
