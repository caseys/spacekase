import type { Node } from "../cfg.ts";

/**
 * ModuleManager's conditions, as they stand after a block's name (:NEEDS[…], :AFTER[…], :HAS[…]): a pack holds changes that
 * count only beside another mod, or with a setting of its own that is off.
 */
const CLOSE: Record<string, number> = { "[": 1, "]": -1 };
/** A text cut at a mark, but not inside brackets. */
function cut(s: string, mark: RegExp): string[] {
  const out = [""];
  let deep = 0;
  for (const c of s) {
    deep += CLOSE[c] ?? 0;
    if (!deep && mark.test(c)) out.push("");
    else out[out.length - 1] += c;
  }
  return out;
}
/** The conditions after a name: what each is, in capitals, and what stands in its brackets. */
const conditions = (name: string): [string, string][] =>
  cut(name, /:/)
    .slice(1)
    .flatMap((c) => {
      const m = /^\s*(\w+)\s*(?:\[(.*)\])?\s*$/.exec(c);
      return m ? [[m[1].toUpperCase(), m[2] ?? ""] as [string, string]] : [];
    });

const like = (want: string, is: string) =>
  new RegExp(
    `^${want
      .trim()
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".")}$`,
    "i",
  ).test(is.trim());
/** One term of HAS: a block (@ there, ! not) or a value (# is so, ~ isn't) of the node. */
function holds(n: Node, term: string): boolean {
  const [what, ...rest] = cut(term.trim(), /:/);
  const m = /^([@!\-#~])([^[]+)(?:\[(.*)\])?$/.exec(what);
  if (!m) return false;
  const [, mark, name, want] = m;
  if (mark === "#" || mark === "~") {
    const is = n.values.some(
      ([k, v]) => like(name, k) && (want === undefined || like(want, v)),
    );
    return is === (mark === "#");
  }
  const more = conditions(`:${rest.join(":")}`).find(([k]) => k === "HAS");
  const there = n.nodes.some(
    (c) =>
      like(name, c.name) &&
      (!want || c.values.some(([k, v]) => k === "name" && like(want, v))) &&
      (!more || has(c, more[1])),
  );
  return there === (mark === "@");
}
const has = (n: Node, all: string) =>
  cut(all, /[,&]/).every((t) => holds(n, t));

/** The mods a block says it is part of. */
export const partOf = (name: string) =>
  conditions(name).flatMap(([k, v]) => (k === "FOR" ? [v.toLowerCase()] : []));
/** Whether a block with this name counts: mods, in lower case, are those there, and all is what its HAS looks at. */
export function counts(
  name: string,
  mods: ReadonlySet<string>,
  all: Node,
): boolean {
  const there = (m: string) =>
    m.trim().startsWith("!")
      ? !mods.has(m.trim().slice(1).toLowerCase())
      : mods.has(m.trim().toLowerCase());
  return conditions(name).every(([k, v]) => {
    if (k === "NEEDS")
      return v.split(/[,&]/).every((one) => one.split("|").some(there));
    if (k === "BEFORE" || k === "AFTER" || k === "LAST") return there(v);
    return k !== "HAS" || has(all, v);
  });
}
