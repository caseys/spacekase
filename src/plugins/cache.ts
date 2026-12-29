import type { HostedMod } from "./choices";

/** Where added mods' models, images and sounds are kept: the browser's cache, under an address of their own. Also used by the worker that converts KSP packs. */
export const CACHE = "spacerace-mods";
export const keyOf = (id: string, h: Pick<HostedMod, "at">, file: string) =>
  `${location.origin}/mods/${id}/${h.at}/${file}`;

/** On a stored model (a header): its pictures are packed for the graphics chip, as far as they can be (plugins/packer.ts). */
export const PACKED = "x-packed";

/** A zip of one of our own mods, by the names in it: the folder plugin.json is in ('' or ending in /). null: it isn't one. */
export const modFile = (names: string[]): string | null => {
  const at = names
    .filter((n) => /(^|\/)plugin\.json$/.test(n) && !n.startsWith("__MACOSX/"))
    .sort((a, b) => a.length - b.length)[0];
  return at === undefined || at.split("/").length > 3
    ? null
    : at.slice(0, -"plugin.json".length);
};
