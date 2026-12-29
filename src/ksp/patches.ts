import type { Node } from "./cfg.ts";

/**
 * ModuleManager patches that change how a part looks: `@PART[name]:HAS[...]:FOR[mod] { ... }` blocks that take a model out,
 * put another in, and change values and nodes. Plain lines add, `@` changes, `%` changes or adds, `!` and `-` take out;
 * `NODE[name]` picks a node by its name, `NODE,*` is all of them, `NODE,1` the second. Kept simple: no wildcards in part names,
 * and `:NEEDS` can't be told, so a block that needs a mod's absence is left out and one that needs its presence is taken as met.
 */
export interface Patch {
  node: Node;
  /** The parts it is for. */ names: string[];
  /** FIRST and BEFORE, then the rest, then AFTER and LAST. */ pass: number;
  has?: string;
  /** The file it is in. */ path: string;
  /** It goes with another mod (NEEDS, BEFORE, AFTER): what it changes may be that mod's, not KSP's own. */ other?: boolean;
}

/** `NAME[arg]:COND[arg]...` cut at the colons outside brackets. */
function pieces(s: string): { word: string; arg?: string }[] {
  const out: { word: string; arg?: string }[] = [];
  let depth = 0;
  let from = 0;
  const cut = (end: number) => {
    const t = s.slice(from, end);
    const b = t.indexOf("[");
    out.push(
      b < 0
        ? { word: t }
        : {
            word: t.slice(0, b) + t.slice(t.lastIndexOf("]") + 1),
            arg: t.slice(b + 1, t.lastIndexOf("]")),
          },
    );
  };
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "[") depth++;
    else if (s[i] === "]") depth--;
    else if (s[i] === ":" && depth === 0) {
      cut(i);
      from = i + 1;
    }
  }
  cut(s.length);
  return out;
}

/** The patches in a file: each top-level `@PART` block. */
export function patchesIn(root: Node, path = ""): Patch[] {
  const out: Patch[] = [];
  for (const node of root.nodes) {
    if (!/^@PART(\[|:|$)/.test(node.name)) continue;
    const [head, ...conds] = pieces(node.name.slice(1));
    const has = conds.find((c) => c.word === "HAS")?.arg;
    const needs = conds.find((c) => c.word === "NEEDS")?.arg ?? "";
    if (needs.split(/[,&|]/).some((x) => x.trim().startsWith("!"))) continue;
    const when = conds.find((c) =>
      /^(FIRST|BEFORE|FOR|AFTER|LAST)$/.test(c.word),
    )?.word;
    out.push({
      node,
      path,
      names: (head.arg ?? "").split(/[|,]/).map((x) => x.trim()),
      pass: /^(FIRST|BEFORE)$/.test(when ?? "")
        ? 0
        : /^(AFTER|LAST)$/.test(when ?? "")
          ? 2
          : 1,
      ...(has ? { has } : {}),
      ...(needs || /^(BEFORE|AFTER)$/.test(when ?? "") ? { other: true } : {}),
    });
  }
  return out;
}

/**
 * What a file of patches calls the parts it is for, where its author lists them in comments: `// - Title (name)`.
 * KSP's own names for its parts aren't in a mod's zip otherwise.
 */
export function titlesIn(text: string, into: Map<string, string>) {
  for (const m of text.matchAll(
    /^[ \t]*\/\/[ \t]*-[ \t]*(\S.*?)[ \t]*\(([\w.-]+)\)[ \t]*$/gm,
  ))
    into.set(dot(m[2]), m[1].replace(/\s+/g, " ").slice(0, 60));
}

const dot = (s: string) => s.replace(/_/g, ".");
const same = (a: string, b: string) => dot(a) === dot(b);

/** Does the part have what a `:HAS[...]` asks: `@NODE[name]`, `!NODE`, `#key[value]`, `~key`, joined by commas. */
function holds(n: Node, has: string): boolean {
  let depth = 0;
  let from = 0;
  const terms: string[] = [];
  for (let i = 0; i <= has.length; i++) {
    if (i === has.length || (has[i] === "," && depth === 0)) {
      terms.push(has.slice(from, i).trim());
      from = i + 1;
    } else if (has[i] === "[") depth++;
    else if (has[i] === "]") depth--;
  }
  return terms.every((t) => {
    if (!t) return true;
    const mark = t[0];
    const body = "@#~!".includes(mark) ? t.slice(1) : t;
    const [{ word, arg }] = pieces(body);
    const key = word.replace(/,.*/, "");
    if (mark === "#")
      return n.values.some(
        ([k, v]) => k === key && (arg === undefined || like(v, arg)),
      );
    if (mark === "~") return !n.values.some(([k]) => k === key);
    const hit = n.nodes.some(
      (c) => c.name === key && (arg === undefined || named(c, arg)),
    );
    return mark === "!" ? !hit : hit;
  });
}
function like(v: string, pattern: string) {
  return pattern.split("|").some((p) =>
    new RegExp(
      `^${p
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\?/g, ".")}$`,
    ).test(v),
  );
}
const named = (n: Node, arg: string) =>
  like(n.values.find(([k]) => k === "name")?.[1] ?? "", arg);

/** A line's key: its mark, its name, which of them (all, or the nth), and a sum to do. */
function keyOf(raw: string) {
  const bare = raw.replace(/:(NEEDS|HAS|FOR|FIRST|BEFORE|AFTER|LAST)\[.*$/, "");
  const m =
    /^([@%!+\-$]?)\s*([^,\s*+/^]+?)(?:,(\*|\d+))?(?:\s*([*+\-/^]))?\s*$/.exec(
      bare,
    );
  return m
    ? {
        op: m[1],
        name: m[2],
        at: m[3],
        sum: m[4],
        skip: raw !== bare && /NEEDS\[[^\]]*!/.test(raw),
      }
    : { op: "", name: bare, at: undefined, sum: undefined, skip: false };
}

function sum(a: string, b: string, op: string) {
  const x = Number(a);
  const y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return a;
  return String(
    op === "*"
      ? x * y
      : op === "+"
        ? x + y
        : op === "-"
          ? x - y
          : op === "/"
            ? x / y
            : x ** y,
  );
}

const plain = (n: Node): Node => ({
  name: n.name.replace(/^[@%!+\-$]/, "").replace(/:(NEEDS|HAS)\[.*$/, ""),
  values: n.values.map(([k, v]) => [keyOf(k).name, v]),
  nodes: n.nodes.map(plain),
});

/**
 * The patch done to a node, in place. bare: the node is a part of KSP's own, whose file isn't here. A module a patch changes
 * there is one that part has, so it is made with what the patch says of it (an engine's shroud, by its name), and so is
 * what the patch changes inside it (a variant).
 */
export function change(into: Node, p: Node, bare?: "part" | "module") {
  for (const [raw, v] of p.values) {
    const { op, name, at, sum: how, skip } = keyOf(raw);
    if (skip) continue;
    const mine = into.values.flatMap(([k], i) => (k === name ? i : []));
    const pick =
      at === "*"
        ? mine
        : mine.slice(Number(at ?? 0))[0] === undefined
          ? []
          : [mine[Number(at ?? 0)]];
    if (op === "!" || op === "-") {
      const gone = new Set(at === undefined ? mine : pick);
      into.values = into.values.filter((_, i) => !gone.has(i));
    } else if (op === "@" || op === "%") {
      if (pick.length)
        for (const i of pick)
          into.values[i] = [name, how ? sum(into.values[i][1], v, how) : v];
      else if (op === "%" || (bare === "module" && !how))
        into.values.push([name, v]);
    } else into.values.push([name, v]);
  }
  for (const c of p.nodes) {
    const [head, ...conds] = pieces(c.name);
    const { op, name, at } = keyOf(head.word);
    const has = conds.find((x) => x.word === "HAS")?.arg;
    if (
      conds.some((x) => x.word === "NEEDS" && /(^|[,&|])\s*!/.test(x.arg ?? ""))
    )
      continue;
    const mine = into.nodes.flatMap((x, i) =>
      x.name === name &&
      (head.arg === undefined || named(x, head.arg)) &&
      (!has || holds(x, has))
        ? i
        : [],
    );
    const pick =
      at === "*" ? mine : mine.slice(Number(at ?? 0), Number(at ?? 0) + 1);
    if (op === "!" || op === "-") {
      const gone = new Set(pick);
      into.nodes = into.nodes.filter((_, i) => !gone.has(i));
    } else if (op === "@") {
      const called = head.arg;
      const made =
        (bare === "part" ? name === "MODULE" : !!bare) &&
        !mine.length &&
        !has &&
        called !== undefined &&
        !/[*?|]/.test(called);
      if (made) {
        into.nodes.push({ name, values: [["name", called]], nodes: [] });
        pick.push(into.nodes.length - 1);
      }
      for (const i of pick)
        change(into.nodes[i], c, made ? "module" : undefined);
    } else if (op === "%" && pick.length)
      for (const i of pick) change(into.nodes[i], c);
    else if (op === "" || op === "+" || op === "%") {
      const made = plain(c);
      made.name = name;
      if (head.arg !== undefined && !made.values.some(([k]) => k === "name"))
        made.values.push(["name", head.arg]);
      into.nodes.push(made);
    }
  }
}

/** The part as the patches leave it, applied in their order: a part of that name that is there, else an empty one. undefined: none is for it. */
export function restyled(
  patches: readonly Patch[],
  name: string,
  base?: Node,
): Node | undefined {
  const mine = patches
    .filter((p) => p.names.some((n) => same(n, name)))
    .sort((a, b) => a.pass - b.pass);
  const part: Node = base ?? {
    name: "PART",
    values: [["name", name]],
    nodes: [],
  };
  let did = false;
  for (const p of mine) {
    if (p.has && !holds(part, p.has)) continue;
    change(part, p.node, base && !p.other ? "part" : undefined);
    did = true;
  }
  return did ? part : undefined;
}
