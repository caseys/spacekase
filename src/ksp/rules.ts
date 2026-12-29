import { val, type Node } from "./cfg.ts";

/**
 * ModuleManager's rules: a pack's own fixes to its parts, parts made out of others, and what changes when another mod is
 * there. They are data, and this follows them: which parts a rule is for, in what order rules go, and what each line does.
 * What it can't follow it leaves as it was.
 */
export interface Rule {
  op: string;
  /** Names it is for (none: all). */ names: RegExp[];
  has: Test[];
  body: Node;
  /** When it goes: the later ones have the last word. */ turn: [
    number,
    string,
    number,
  ];
}
type Test = (n: Node) => boolean;
/** Is this mod there? */
export type There = (mod: string) => boolean;

/** What it says between brackets after a word (":NEEDS[...]"), with brackets in it. */
function after(s: string, word: string): string | undefined {
  const at = s.toUpperCase().indexOf(`:${word}[`);
  if (at < 0) return undefined;
  const from = at + word.length + 2;
  const to = shut(s, from);
  return to < 0 ? undefined : s.slice(from, to);
}
/** Where the bracket that is open at `from` shuts. */
function shut(s: string, from: number) {
  let deep = 1;
  for (let i = from; i < s.length; i++) {
    if (s[i] === "[") deep++;
    else if (s[i] === "]" && !--deep) return i;
  }
  return -1;
}
/** Parted at these, but not between brackets. */
function parted(s: string, at: string): string[] {
  const out: string[] = [];
  let deep = 0;
  let from = 0;
  for (let i = 0; i <= s.length; i++) {
    if (s[i] === "[") deep++;
    else if (s[i] === "]") deep--;
    else if (i === s.length || (!deep && at.includes(s[i]))) {
      out.push(s.slice(from, i).trim());
      from = i + 1;
    }
  }
  if (from < s.length && deep) out.push(s.slice(from).trim());
  return out.filter(Boolean);
}
/** Do its conditions hold? "A,B|C,!D": A, and B or C, and no D. */
function holds(s: string, there: There): boolean {
  const needs = after(s, "NEEDS");
  return (
    needs === undefined ||
    needs
      .split(/[,&]/)
      .filter((x) => x.trim())
      .every((any) =>
        any.split("|").some((x) => {
          const m = x.trim();
          return m.startsWith("!") ? !there(m.slice(1)) : there(m);
        }),
      )
  );
}
/** "a*b?" as a test. */
function like(s: string): RegExp {
  const parts = s.trim().split(/\*+/);
  if (parts.length > 6) return /(?!)/; // none asks for that much, and it could take for ever
  const plain = parts.map((x) =>
    x.replace(/[.+^${}()|\\[\]]/g, "\\$&").replace(/\?/g, "."),
  );
  return new RegExp(`^${plain.join(".*")}$`, "i");
}
/** KSP writes "_" in a part's name as ".". */
const dots = (s: string) => s.replace(/_/g, ".");
const nameOf = (n: Node) => val(n, "name") ?? "";

/** ":HAS[@MODULE[a],!RESOURCE[b],#key[c],~key[d]]" */
function testsOf(s: string): Test[] {
  const has = after(s, "HAS");
  return has === undefined ? [] : parted(has, ",&").map(testOf);
}
function testOf(s: string): Test {
  const m = /^([@!\-#~])([^[\]:]+)(?:\[(.*?)\])?/s.exec(s);
  if (!m) return () => false;
  const [, op, what] = m;
  const open = s.indexOf("[");
  const colon = s.search(/:HAS\[/i);
  const which =
    open >= 0 && (colon < 0 || open < colon)
      ? s.slice(open + 1, shut(s, open + 1))
      : undefined;
  if (op === "@" || op === "!" || op === "-") {
    const names = which === undefined ? [] : parted(which, "|,").map(like);
    const more = testsOf(s);
    const some: Test = (n) =>
      n.nodes.some(
        (c) =>
          like(what).test(c.name) &&
          (!names.length || names.some((x) => x.test(nameOf(c)))) &&
          more.every((t) => t(c)),
      );
    return op === "@" ? some : (n) => !some(n);
  }
  const key = like(what);
  const good = (v: string) => {
    if (which === undefined || which === "") return true;
    const than = /^([<>])\s*(-?[\d.]+)/.exec(which);
    if (than)
      return than[1] === "<"
        ? Number(v) < Number(than[2])
        : Number(v) > Number(than[2]);
    return which.split("|").some((w) => like(w).test(v));
  };
  const some: Test = (n) =>
    n.values.some(([k, v]) => key.test(k) && good(v.trim()));
  return op === "#" ? some : (n) => !some(n);
}

/** What a line or a block is called without its marks and conditions. */
const HEAD = /^([@+$\-!%&|#*]?)([^[\],:]+)(.*)$/s;
function headOf(s: string) {
  const m = HEAD.exec(s.trim());
  if (!m) return null;
  const rest = m[3];
  const open = rest.startsWith("[") ? shut(rest, 1) : -1;
  const tail = open >= 0 ? rest.slice(open + 1) : rest;
  return {
    op: m[1],
    what: m[2].trim(),
    which: open >= 0 ? rest.slice(1, open) : undefined,
    index: /^\s*,\s*(\*|-?\d+)/.exec(tail)?.[1],
    tail,
  };
}
const copy = (n: Node): Node => ({
  name: n.name,
  values: n.values.map(([k, v]) => [k, v]),
  nodes: n.nodes.map(copy),
});
const bare = (s: string) => s.replace(/:NEEDS\[[^\]]*\]/gi, "").trim();
/** What is only there with some other mod, taken out or freed of its condition. */
function settled(n: Node, there: There): Node {
  return {
    name: bare(n.name),
    values: n.values
      .filter(([k]) => holds(k, there))
      .map(([k, v]) => [bare(k), v]),
    nodes: n.nodes
      .filter((c) => holds(c.name, there))
      .map((c) => settled(c, there)),
  };
}

const PASS = ["FIRST", "", "FOR", "LAST", "FINAL"];
/** Every value of this name, however deep. */
const deep = (n: Node, key: string): string[] => [
  ...n.values.flatMap(([k, v]) => (k === key ? [v] : [])),
  ...n.nodes.flatMap((c) => deep(c, key)),
];
/** The rules for parts in one file. n: how many came before. tank: is this a kind of tank that is known? A rule that fills a part's tanks with one that isn't would leave them empty. */
export function rulesOf(
  cfg: Node,
  there: There,
  n: number,
  tank: (type: string) => boolean,
): Rule[] {
  return cfg.nodes.flatMap((node, i): Rule[] => {
    const h = headOf(node.name);
    if (h?.what !== "PART" || !h.op || h.op === "&") return [];
    if (!holds(node.name, there)) return [];
    let turn: Rule["turn"] = [1, "", n + i];
    if (/:FIRST\b/i.test(h.tail)) turn = [0, "", n + i];
    else if (/:FINAL\b/i.test(h.tail)) turn = [4, "", n + i];
    for (const [k, word] of ["BEFORE", "FOR", "AFTER", "LAST"].entries()) {
      const mod = after(node.name, word);
      if (mod === undefined) continue;
      if (word !== "FOR" && !there(mod)) return [];
      turn =
        word === "LAST"
          ? [PASS.indexOf("LAST"), mod.toLowerCase(), n + i]
          : [PASS.indexOf("FOR"), `${mod.toLowerCase()} ${k}`, n + i];
    }
    const body = settled(node, there);
    if (!deep(body, "tankType").every(tank)) return [];
    return [
      {
        op: h.op,
        names:
          h.which === undefined
            ? []
            : parted(h.which, "|,").map((x) => like(dots(x))),
        has: testsOf(node.name),
        body,
        turn,
      },
    ];
  });
}
/** Mods that a pack's rules make known by name (":FOR[...]"). */
export const madeKnown = (cfg: Node): string[] =>
  cfg.nodes.flatMap((n) => after(n.name, "FOR") ?? []);

/** What flames and sounds an engine has is read from the rules elsewhere (flames.ts). */
const FLAMES = "ModuleWaterfallFX";
const isFlames = (n: Node) =>
  /EFFECTS\b/.test(n.name) ||
  (/MODULE\b/.test(n.name) &&
    (n.name.includes(FLAMES) || JSON.stringify(n).includes(`"${FLAMES}"`)));

/** Follows the rules: parts are changed where they are, and those made come out in the list. touched: how many rules changed something. */
const modulesOf = (p: Node) =>
  p.nodes.flatMap((m) =>
    m.name === "MODULE"
      ? (m.values.find(([k]) => k === "name")?.[1] ?? [])
      : [],
  );
export function follow(
  parts: Node[],
  rules: Rule[],
  /** Told of each module a rule gives a part that had none of that name. */
  gave?: (p: Node, r: Rule, modules: string[]) => void,
  /** What else a rule may read a figure from ("#$@B9_TANK_TYPE[x]/tankMass$"): blocks that aren't parts. */
  others: Node[] = [],
): { parts: Node[]; touched: number; from: Map<Node, Node> } {
  beside = others;
  /** What each new one was made out of. */
  const from = new Map<Node, Node>();
  let all = parts;
  let touched = 0;
  const sorted = [...rules].sort(
    ({ turn: a }, { turn: b }) =>
      a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[2] - b[2]),
  );
  for (const r of sorted) {
    const mine = all.filter(
      (p) =>
        (!r.names.length || r.names.some((x) => x.test(dots(nameOf(p))))) &&
        r.has.every((t) => t(p)),
    );
    if (!mine.length) continue;
    touched++;
    // One it takes away stays: a saved ship may have it.
    if (r.op === "!" || r.op === "-") continue;
    const made = r.op === "+" || r.op === "$";
    for (const p of mine) {
      const to = made ? copy(p) : p;
      const was = gave && new Set(modulesOf(to));
      change(to, r.body, [to], all);
      if (was)
        gave(
          from.get(p) ?? p,
          r,
          modulesOf(to).filter((m) => !was.has(m)),
        );
      // A copy without a name of its own would take the place of the first.
      if (made && !all.some((o) => dots(nameOf(o)) === dots(nameOf(to)))) {
        all = [...all, to];
        from.set(to, from.get(p) ?? p);
      }
    }
  }
  return { parts: all, touched, from };
}

/** The blocks beside the parts that the rules being followed may read from (follow). */
let beside: Node[] = [];
/** up: the blocks n is in, from the part down to itself. */
function change(n: Node, by: Node, up: Node[], all: Node[]) {
  for (const [k, v] of by.values) line(n, k, v, up, all);
  for (const c of by.nodes) if (!isFlames(c)) block(n, c, up, all);
}

/** "@mass *" (but "@key,*" is all of them, and in "!fx_*" it is part of the name). */
const SIGN = /^\s*([@%].*?)(?<!,)\s*([+\-*/^!])$/s;
const tidy = (x: number) => String(Number(x.toPrecision(9)));
/** Does a sum, or changes some of the text (":from:to:"). undefined: it can't be done. */
function worked(was: string, sign: string, by: string): string | undefined {
  if (sign === "^") {
    const [, from, to = ""] = by.split(by[0]);
    try {
      return was.replace(new RegExp(from, "g"), to.replace(/\$0/g, "$$&"));
    } catch {
      return undefined;
    }
  }
  const [a, b] = [Number(was), Number(by)];
  if (!was.trim() || !Number.isFinite(a) || !Number.isFinite(b))
    return undefined;
  const x =
    sign === "+"
      ? a + b
      : sign === "-"
        ? a - b
        : sign === "*"
          ? a * b
          : sign === "/"
            ? a / b
            : a ** b;
  return Number.isFinite(x) ? tidy(x) : undefined;
}
function line(n: Node, key: string, value: string, up: Node[], all: Node[]) {
  const s = SIGN.exec(key);
  const h = headOf(s ? s[1] : key);
  if (!h) return;
  const v = filled(value, up, all);
  if (v === undefined) return;
  if (!h.op) return void n.values.push([h.what, v]);
  const is = like(h.what);
  const at = n.values.flatMap(([k], i) => (is.test(k) ? [i] : []));
  const mine =
    h.index === "*"
      ? at
      : at.slice(Number(h.index ?? 0)).slice(0, 1); /* the first, unless told */
  switch (h.op) {
    case "!":
    case "-": {
      const gone = new Set(h.index === undefined ? at : mine);
      n.values = n.values.filter((_, i) => !gone.has(i));
      return;
    }
    case "&":
      if (!at.length) n.values.push([h.what, v]);
      return;
    case "|":
      for (const i of mine) n.values[i][0] = v;
      return;
    case "%":
      if (!at.length && !s) return void n.values.push([h.what, v]);
      break;
    case "+":
    case "$":
      return void n.values.push([h.what, v]);
    case "@":
      break;
    default:
      return;
  }
  for (const i of mine) {
    const to = put(n.values[i][1], h.which, s?.[2], v);
    if (to !== undefined) n.values[i][1] = to;
  }
}
/** All of a value, or one piece of it: "[1, ]" is the second, parted at spaces. */
function put(
  was: string,
  which: string | undefined,
  sign: string | undefined,
  v: string,
): string | undefined {
  const one = (x: string) => (sign ? worked(x, sign, v) : v);
  if (which === undefined) return one(was);
  const [at, by] = pieceOf(which);
  const all = was.split(by);
  let done = false;
  const to = all.map((x, i) => {
    if (at !== "*" && Number(at) !== i) return x;
    const y = one(x.trim());
    done ||= y !== undefined;
    return y ?? x;
  });
  return done ? to.join(by) : undefined;
}
const pieceOf = (which: string): [at: string, by: string] => {
  const comma = which.indexOf(",");
  if (comma < 0) return [which.trim(), ","];
  const by = which.slice(comma + 1);
  return [which.slice(0, comma).trim(), by === "\\t" ? "\t" : by || ","];
};

function block(n: Node, c: Node, up: Node[], all: Node[]) {
  const h = headOf(c.name);
  if (!h) return;
  /** With its lines filled in, as something new. */
  const fresh = () => {
    const made: Node = { name: h.what, values: [], nodes: [] };
    if (h.which && !/[*?|]/.test(h.which) && !val(c, "name"))
      made.values.push(["name", h.which]);
    change(made, c, [...up, made], all);
    n.nodes.push(made);
  };
  if (!h.op) return fresh();
  if (h.op === "#") {
    const from = found(c.name.trim().slice(1), up, all);
    if (!from) return;
    const made = copy(from);
    change(made, c, [...up, made], all);
    return void n.nodes.push(made);
  }
  const names = h.which === undefined ? [] : parted(h.which, "|,").map(like);
  const has = testsOf(c.name);
  const what = like(h.what);
  const every = n.nodes.filter(
    (x) =>
      what.test(x.name) &&
      (!names.length || names.some((y) => y.test(nameOf(x)))),
  );
  const mine = (
    h.index === undefined || h.index === "*"
      ? every
      : every.slice(Number(h.index)).slice(0, 1)
  ).filter((x) => has.every((t) => t(x)));
  switch (h.op) {
    case "!":
    case "-":
      n.nodes = n.nodes.filter((x) => !mine.includes(x));
      return;
    case "&":
      if (!mine.length) fresh();
      return;
    case "%":
      if (!mine.length) return fresh();
      break;
    case "+":
    case "$":
      for (const x of mine) {
        const made = copy(x);
        change(made, c, [...up, made], all);
        n.nodes.push(made);
      }
      return;
    case "@":
      break;
    default:
      return;
  }
  for (const x of mine) change(x, c, [...up, x], all);
}

/** "#$/mass$ kg": with what stands there in place of the names. undefined: something of it isn't there. */
function filled(v: string, up: Node[], all: Node[]): string | undefined {
  if (!v.startsWith("#") || !v.includes("$")) return v;
  let gone = false;
  const to = v.slice(1).replace(/\$([^$]*)\$/g, (_, path: string) => {
    const x = read(path, up, all);
    gone ||= x === undefined;
    return x ?? "";
  });
  return gone ? undefined : to;
}
function read(path: string, up: Node[], all: Node[]): string | undefined {
  const steps = parted(path, "/");
  const key = steps.pop();
  const h = key && headOf(key);
  if (!h) return undefined;
  const slash = path.startsWith("/") ? "/" : "";
  const n = steps.length
    ? found(slash + steps.join("/"), up, all)
    : slash
      ? up[0]
      : up.at(-1);
  const is = like(h.what);
  const v = n?.values.filter(([k]) => is.test(k))[Number(h.index ?? 0)]?.[1];
  if (v === undefined || h.which === undefined) return v;
  const [at, by] = pieceOf(h.which);
  return v.split(by)[Number(at)]?.trim();
}
/** "/" goes from the part, "../" one block up, "@PART[x]/" from another part, "@B9_TANK_TYPE[x]/" from a block beside them. */
function found(path: string, up: Node[], all: Node[]): Node | undefined {
  let line = path.startsWith("/") ? up.slice(0, 1) : [...up];
  for (const s of parted(path, "/")) {
    if (s === "..") {
      line = line.slice(0, -1);
      if (!line.length) return undefined;
      continue;
    }
    const h = headOf(s);
    if (!h) return undefined;
    const names = h.which === undefined ? [] : parted(h.which, "|,").map(like);
    const what = like(h.what);
    const has = testsOf(s);
    const from =
      h.op !== "@" ? line.at(-1)?.nodes : h.what === "PART" ? all : beside;
    const next = (from ?? []).filter(
      (x) =>
        what.test(x.name) &&
        (!names.length || names.some((y) => y.test(nameOf(x)))) &&
        has.every((t) => t(x)),
    )[Number(h.index ?? 0)];
    if (!next) return undefined;
    line = h.op === "@" ? [next] : [...line, next];
  }
  return line.at(-1);
}
/** A part as it is with only these mods there (null: it isn't). */
export const withOnly = (part: Node, there: There): Node | null =>
  holds(part.name, there) ? settled(part, there) : null;
