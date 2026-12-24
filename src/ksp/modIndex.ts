/**
 * Which KSP mod has which parts and worlds: public/ksp/mods.json, for the game without a server of its own to ask. It is made
 * from CKAN's list by `npm run ksp:update`, and holds names only: where a mod is to be had now, CKAN says (ckan.ts).
 */
export interface Indexed {
  id: string;
  name: string;
  /** How the SHA-256 of its zip began when it was read. */ sha: string;
  /** The mods it takes models or pictures from. */ needs: string[];
  /** Its parts (squash) and worlds (bodyName). */ has: string[];
  /** It is only there because others need it. */ lent: boolean;
}
/** A mod in the file: id, name, sha, needs, has, and 1 if it is lent. */
export type Line = [string, string, string, string, string, 1?];
export interface IndexFile {
  /** The day it was made. */ at: string;
  /** The versions of what we follow the ways of, when it was. */ seen: Record<
    string,
    string
  >;
  /** The most downloaded first. */ mods: Line[];
}
const words = (s: string) => (s ? s.split(" ") : []);

let all: Promise<Indexed[]> | null = null;
export function modIndex(): Promise<Indexed[]> {
  if (!all) {
    all = (async () => {
      const r = await fetch("/ksp/mods.json");
      if (!r.ok) throw new Error(`No list of mods: ${r.status}`);
      const { mods } = (await r.json()) as IndexFile;
      return mods.map(([id, name, sha, needs, has, lent]) => ({
        id,
        name,
        sha,
        needs: words(needs),
        has: words(has),
        lent: !!lent,
      }));
    })();
    all.catch(() => (all = null));
  }
  return all;
}

/** The fewest mods that have these between them, each with those it is asked for. Of two that have as many, the first. */
export function fewest(
  mods: Iterable<readonly [id: string, has: readonly string[]]>,
  names: readonly string[],
  most: number,
): Record<string, string[]> {
  const left = new Set(names);
  const some = [...mods]
    .map(([id, has]) => [id, has.filter((n) => left.has(n))] as const)
    .filter(([, has]) => has.length);
  const out: Record<string, string[]> = {};
  while (left.size && Object.keys(out).length < most) {
    let best: string[] = [];
    let of = "";
    for (const [id, has] of some) {
      const n = has.filter((x) => left.has(x));
      if (n.length > best.length) [best, of] = [n, id];
    }
    if (!of) break;
    out[of] = best;
    for (const n of best) left.delete(n);
  }
  return out;
}
