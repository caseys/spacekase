import { squash } from "./stockParts";
/**
 * The parts of a KSP ship as a tree. adj: who is joined to whom. It grows from the first part, as KSP has it; if that one isn't
 * here, from the first that is of the heaviest piece without it, so that the rest still hangs together round what is missing.
 * Parts that nothing joins to the first have trees of their own, after it. parent: -1 for the first of each.
 */
export function treeOf(
  adj: ReadonlySet<number>[],
  /** kg of each, 0 for one that isn't here. */ weight: (i: number) => number,
): { parent: number[]; order: number[] } {
  const here = (i: number) => weight(i) > 0;
  const grow = (first: number) => {
    const parent = adj.map(() => -2);
    const order: number[] = [];
    for (const s of [first, ...adj.keys()]) {
      if (parent[s] !== -2) continue;
      parent[s] = -1;
      order.push(s);
      for (let h = order.length - 1; h < order.length; h++)
        for (const j of adj[order[h]])
          if (parent[j] === -2) {
            parent[j] = order[h];
            order.push(j);
          }
    }
    const size = adj.map((_, i) => weight(i));
    for (const i of [...order].reverse())
      if (parent[i] >= 0) size[parent[i]] += size[i];
    return { parent, order, size };
  };
  const t = grow(0);
  if (here(0)) return t;
  const covered = (i: number): boolean => {
    for (let p = t.parent[i]; p >= 0; p = t.parent[p]) if (here(p)) return true;
    return false;
  };
  const best = t.order
    .filter((i) => here(i) && !covered(i))
    .sort((a, b) => t.size[b] - t.size[a])[0];
  return best === undefined ? t : grow(best);
}

/** The ship's name. KSP's own ships are called by a code, with the name in a comment beside it. */
export function nameIn(text: string): string {
  const called = /^\s*ship\s*=\s*([^\r\n]*)/m.exec(text)?.[1] ?? "";
  return called.startsWith("#autoLOC")
    ? (/\/\/.*?=\s*(.+)$/.exec(called)?.[1] ?? "")
    : called.replace(/\s*\/\/.*$/, "");
}

/** `name_id`, the name possibly with underscores of its own and fields after the id. */
const NAME = /^(.*?)_(\d{4,})(?:_.*)?$/;
const NAME2 = /^(.*?)_(\d+)(?:_.*)?$/;
export const nameOf = (token: string) => {
  const m = NAME.exec(token) ?? NAME2.exec(token);
  return m ? m[1] : token;
};
/** The same reference however it is written: its `name_id`, maybe with fields after it. */
export const keyOf = (r: string) => {
  const m = NAME.exec(r) ?? NAME2.exec(r);
  return m ? `${squash(m[1])}_${m[2]}` : r;
};

/** Some files give a joint twice: a port set end to end on a battery also says it is on its side. The ends, when both name each other, are right. */
export function endsFirst(
  node: readonly ReadonlyMap<number, string>[],
  srfOf: number[],
) {
  srfOf.forEach((j, i) => {
    if (j >= 0 && node[i].has(j) && node[j].has(i)) srfOf[i] = -1;
  });
}
/** Whether a part is fixed to a side by its foot, from the direction in its srfN line. */
export const byFoot = (srfN = "") =>
  /^[^,]*,[^,]*,[^,]*,[^,]*,-?0(\.0*)?\|-1(\.0*)?\|/.test(srfN);
export const one = (s: string | undefined) =>
  (s ?? "").trim().split(/[,\s]/)[0];
/** An attN line: the point's name, and who is there. */
export const joinOf = (s: string): [string, string] => [
  s.split(",")[0].trim(),
  one(s.split(",").slice(1).join(",")),
];
