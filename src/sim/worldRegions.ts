import {
  MAP_H,
  MAP_W,
  MOST_REGIONS,
  type Region,
  type RegionMap,
} from "./regionTypes";

/** What worldFile.ts's Fields lets this file ask. */
interface Reader {
  has(k: string): boolean;
  name(k: string): string;
  text(k: string, most: number): string;
  flag(k: string): boolean;
  list(k: string, most: number): number[];
  many(k: string, most: number): Reader[];
  end(): void;
}
const pair = (
  f: Reader,
  k: string,
  most: number,
  fail: (s: string) => Error,
) => {
  if (!f.has(k)) return undefined;
  const v = f.list(k, most);
  if (v.length !== 2)
    throw fail(`${f.name(k)} must be two numbers, from and to`);
  return v as [number, number];
};
/** "regions" of a world's file: places that follow from latitude, longitude, height and the sea. The first that fits wins. */
export function regionsFrom(
  f: Reader,
  fail: (s: string) => Error,
): Region[] | undefined {
  if (!f.has("regions")) return undefined;
  const out = f.many("regions", MOST_REGIONS * 4).map((r): Region => {
    const name = r.text("name", 24);
    const lat = pair(r, "lat", 90, fail);
    const lon = pair(r, "lon", 180, fail);
    const height = pair(r, "height", 100_000, fail);
    if (lat && lat[0] > lat[1])
      throw fail(`${r.name("lat")} must go up, from south to north`);
    if (height && height[0] > height[1])
      throw fail(`${r.name("height")} must go up`);
    const sea = r.has("sea") ? r.flag("sea") : undefined;
    r.end();
    return {
      name,
      ...(lat && { lat }),
      ...(lon && { lon }),
      ...(height && { height }),
      ...(sea !== undefined && { sea }),
    };
  });
  if (new Set(out.map((r) => r.name)).size > MOST_REGIONS)
    throw fail(`"regions" may name at most ${MOST_REGIONS} places`);
  return out.length ? out : undefined;
}
/** "regionMap": the names, and a picture of them as digits (what an import from a pack writes). */
export function regionMapFrom(
  raw: unknown,
  fail: (s: string) => Error,
): RegionMap | undefined {
  if (raw === undefined) return undefined;
  const m: Record<string, unknown> =
    typeof raw === "object" && raw ? (raw as Record<string, unknown>) : {};
  const names = m.names;
  const cells = m.cells;
  if (
    !Array.isArray(names) ||
    names.length < 1 ||
    names.length > MOST_REGIONS ||
    !names.every(
      (n: unknown) => typeof n === "string" && n.trim() && n.length <= 40,
    ) ||
    typeof cells !== "string" ||
    cells.length !== MAP_W * MAP_H ||
    [...cells].some((c) => !(Number(c) < names.length))
  )
    throw fail(
      `"regionMap" must have "names" (1 to ${MOST_REGIONS}) and "cells": ${MAP_W * MAP_H} digits, each a place in the names`,
    );
  return {
    names: (names as string[]).map((n) => n.replace(/[<>&"'`\\]/g, "").trim()),
    cells,
  };
}
