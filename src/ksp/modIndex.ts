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
  /** What it takes models from that isn't fetched along, and why (server/ckan.ts, unsaid): the player is told. */
  left: [what: string, why: string][];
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
  /** By mod: what it takes models from that isn't fetched along, and why. */
  left?: Record<string, [string, string][]>;
}

/** A version by its letters and its numbers, by turns, after its epoch (the number before a colon). */
const inPieces = (v: string) => {
  const m = /^(\d+):(.*)$/.exec(v);
  return {
    epoch: Number(m?.[1] ?? 0),
    all: [...(m?.[2] ?? v).matchAll(/(\D*)(\d*)/g)].filter((p) => p[0]),
  };
};
/** Which of two versions is the later one (above 0: a), as CKAN itself has it: with a v is later than without, and 1.0.1 later than 1.0b. */
export function later(a: string, b: string): number {
  const x = inPieces(a);
  const y = inPieces(b);
  if (x.epoch !== y.epoch) return x.epoch - y.epoch;
  for (let i = 0; i < Math.max(x.all.length, y.all.length); i++) {
    if (!x.all[i]) return -1;
    if (!y.all[i]) return 1;
    const [, p, n] = x.all[i];
    const [, q, m] = y.all[i];
    if (p !== q) {
      const dots = +p.startsWith(".") - +q.startsWith(".");
      if (p && q && dots) return dots;
      if (p === "." && q.startsWith(".")) return 1;
      if (q === "." && p.startsWith(".")) return -1;
      return p < q ? -1 : 1;
    }
    if (Number(n) !== Number(m)) return Number(n) - Number(m);
  }
  return 0;
}

const words = (s: string) => (s ? s.split(" ") : []);

/** What isn't fetched along with a mod, as sentences for whoever adds it. */
export const leftOut = (m: Pick<Indexed, "left">): string[] => {
  const of = (why: string) =>
    m.left.filter((x) => x[1] === why).map((x) => x[0]);
  const all = (x: string[]) =>
    x.length > 1 ? `${x.slice(0, -1).join(", ")} and ${x.at(-1)}` : x[0];
  const big = of("big");
  const many = of("many");
  // (folders as mods name them, without what is inside)
  const folders = (why: string) => [
    ...new Set(of(why).map((x) => x.split("/")[0])),
  ];
  const shared = folders("shared");
  const lost = folders("unknown");
  return [
    ...(big.length
      ? [
          `Some parts take models from ${all(big)}, which is too big to fetch along: add it yourself for those parts`,
        ]
      : []),
    ...(many.length
      ? [
          `Some parts take models from ${all(many)}: too many mods to fetch along, so add those you want`,
        ]
      : []),
    ...(shared.length
      ? [
          `Some parts take models from the folder ${all(shared)}, which several mods share: it can't be told whose, so those parts stay out`,
        ]
      : []),
    ...(lost.length
      ? [
          `Some parts take models from the folder ${all(lost)}, which no mod we know has: those parts stay out`,
        ]
      : []),
  ];
};

let all: Promise<Indexed[]> | null = null;
export function modIndex(): Promise<Indexed[]> {
  if (!all) {
    all = (async () => {
      const r = await fetch("/ksp/mods.json");
      if (!r.ok) throw new Error(`No list of mods: ${r.status}`);
      const { mods, left } = (await r.json()) as IndexFile;
      return mods.map(([id, name, sha, needs, has, lent]) => ({
        id,
        name,
        sha,
        needs: words(needs),
        has: words(has),
        lent: !!lent,
        left: left?.[id] ?? [],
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
