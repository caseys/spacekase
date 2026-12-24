import type { Node } from "../cfg.ts";

/** A plain name, or one with @ or % in front: it sets or changes, where the rest of ModuleManager's marks do something else. */
const SET = /^([@%]?)([A-Za-z_][\w.-]*)$/;
/** A sum on the first number of a value: @radius *= 0.5 (the = is the file's own). */
const SUM = /^@([A-Za-z_][\w.-]*)\s*([-+*/])$/;
const SUMS: Record<string, (a: number, b: number) => number> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
};
function sum(into: Node, name: string, op: string, by: number): boolean {
  const at = into.values.findIndex(([x]) => x === name);
  const now = parseFloat(into.values[at]?.[1]);
  const made = SUMS[op](now, by);
  if (Number.isFinite(made)) into.values[at] = [name, String(made)];
  return Number.isFinite(made);
}
const copy = (n: Node): Node => ({
  name: n.name,
  values: [...n.values],
  nodes: n.nodes.map(copy),
});

/**
 * A change to a world of the same pack, put into it where it sets values, does a sum with one, and adds or changes blocks. false: something in
 * it does more (takes a block away, picks by place) and was not done.
 */
export function applyPatch(into: Node, patch: Node): boolean {
  let all = true;
  for (const [k, v] of patch.values) {
    const m = SET.exec(k);
    if (!m) {
      const n = SUM.exec(k);
      if (!n || !sum(into, n[1], n[2], Number(v))) all = false;
      continue;
    }
    const at = into.values.findIndex(([x]) => x === m[2]);
    if (at >= 0 && m[1]) into.values[at] = [m[2], v];
    else into.values.push([m[2], v]);
  }
  for (const c of patch.nodes) {
    const m = SET.exec(c.name);
    if (!m) {
      all = false;
      continue;
    }
    const there = into.nodes.find((n) => n.name === m[2]);
    if (m[1] && there) all = applyPatch(there, c) && all;
    else if (m[1] === "@")
      all = false; // a change to what is not there
    else into.nodes.push({ ...copy(c), name: m[2] });
  }
  return all;
}
