import { kids, readCfg } from "./cfg.ts";

/** The English texts of a mod's Localization files: #LOC_... → words. */
export function readWords(cfgs: string[]): Map<string, string> {
  const words = new Map<string, string>();
  const plain = (v: string) =>
    v
      .replace(/\\u([0-9a-f]{4})/gi, (_, x) =>
        String.fromCharCode(parseInt(x, 16)),
      )
      .trim();
  for (const c of cfgs) {
    for (const l of kids(readCfg(c), "Localization")) {
      for (const en of kids(l, "en-us"))
        for (const [k, v] of en.values) words.set(k, plain(v));
    }
  }
  return words;
}

/**
 * KSP writes the English beside a key in a part file (`title = #autoLOC_1 //#autoLOC_1 = Fuel Tank`): those, into words.
 * It only fills keys that no Localization file has.
 */
export function commentWords(cfg: string, into: Map<string, string>) {
  const beside =
    /=[ \t]*(#(?:auto)?LOC[\w.-]*)[ \t]*\/\/[ \t]*(?:#[\w.-]+[ \t]*=[ \t]*)?([^#\r\n][^\r\n]*)/gi;
  for (const [, key, said] of cfg.matchAll(beside))
    if (said.trim()) into.set(key, said.replace(/\\n/g, " ").trim());
}

/** A part's word, or undefined where it gives a key that nothing here has the words for (KSP's own, mostly). */
export const sayIn =
  (words: ReadonlyMap<string, string>) => (s: string | undefined) =>
    s === undefined
      ? undefined
      : (words.get(s) ??
        (/^#(\w+|(auto)?LOC[\w.-]*)$/i.test(s) ? undefined : s));

/** A name to read, from the one a part file goes by: "roverBody.v2" is "Rover body". */
export function readable(name: string): string {
  const words = name
    .replace(/[._ -]v\d+$/i, "")
    .replace(/([a-z])([A-Z])|(\d)([A-Z][a-z])/g, "$1$3 $2$4")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((w) => (/^[A-Z\d]{2,}$/.test(w) ? w : w.toLowerCase()))
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
