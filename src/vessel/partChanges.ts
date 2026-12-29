import { renamed } from "./sound";
import { isObj } from "./versions";

/**
 * Change files of mods, and parts made from another: data only, worked out on the part files before anything reads them,
 * so that every version of a part has the change. What a rule may say is in plugins/README.md ("Changing parts").
 */
export interface PartFile {
  id: string;
  value: unknown;
  plugin?: string;
  path: string;
}
type Fields = Record<string, unknown>;
export interface Rule {
  /** Whose it is, and where: for telling the author. */ mod: string;
  path: string;
  /** Mods that have to be there, or with a "!" not. */ if: string[];
  for: Fields;
  change: Fields;
}
/** One field that a rule changed. how: "+10%", or nothing for a value put in its place. */
export interface Changed {
  mod: string;
  field: string;
  how?: string;
  was: unknown;
  now: unknown;
}

const KEYS = ["for", "change", "if", "note"];
/** What says which part it is: that never changes. */
const FIXED = ["id", "kind", "like", "art", "price"];
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);

/** The rules in one change file: one, or a list of them. Throws what is wrong with it. */
export function readRules(value: unknown, mod: string, path: string): Rule[] {
  return list(value).map((r, i, all) => {
    const at = all.length > 1 ? `rule ${i + 1}: ` : "";
    if (!isObj(r)) throw new Error(`${at}must be { for, change }`);
    const odd = Object.keys(r).find((k) => !KEYS.includes(k));
    if (odd) throw new Error(`${at}unknown field "${odd}"`);
    if (!isObj(r.for)) throw new Error(`${at}"for" must say which parts`);
    if (!isObj(r.change) || !Object.keys(r.change).length)
      throw new Error(`${at}"change" must say what to change`);
    const fixed = FIXED.find((k) => Object.hasOwn(r.change, k));
    if (fixed)
      throw new Error(
        `${at}"${fixed}" can't be changed${fixed === "price" ? ': the value "prices" changes what parts cost' : ""}`,
      );
    const when = r.if === undefined ? [] : list(r.if);
    if (!when.every((x) => typeof x === "string" && /^!?[\w-]+$/.test(x)))
      throw new Error(`${at}"if" must be a mod's id, or a list of them`);
    return {
      mod,
      path: all.length > 1 ? `${path}, rule ${i + 1}` : path,
      if: when as string[],
      for: r.for,
      change: r.change,
    };
  });
}

// ---- Which parts ----------------------------------------------------------------------------------------------------
const wild = (s: string) =>
  new RegExp(
    `^${s.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
    "i",
  );
/** Does a value pass a test? A list: any of it. true, false: it is there, or not. Text: the same, with * for anything, or "> 5". */
function passes(v: unknown, want: unknown): boolean {
  if (Array.isArray(want)) return want.some((w) => passes(v, w));
  const there = v !== undefined && v !== null && v !== false;
  if (want === true) return there;
  if (want === false || want === null) return !there;
  if (isObj(want))
    return Object.entries(want).every(([k, w]) =>
      passes(isObj(v) && Object.hasOwn(v, k) ? v[k] : undefined, w),
    );
  if (Array.isArray(v)) return v.some((x) => passes(x, want));
  if (typeof want !== "string") return v === want;
  const than = /^([<>]=?)\s*(-?\d+(?:\.\d+)?)$/.exec(want);
  if (!than) return typeof v === "string" && wild(want).test(v);
  if (typeof v !== "number") return false;
  const n = +than[2];
  return than[1] === "<"
    ? v < n
    : than[1] === "<="
      ? v <= n
      : than[1] === ">"
        ? v > n
        : v >= n;
}
/** A part as a rule sees it: its file, and which it is. */
const seen = (f: PartFile): Fields => ({
  kind: "part",
  ...(f.value as Fields),
  id: f.id,
  from: f.plugin ?? "game",
});
export const fits = (f: PartFile, want: Fields): boolean => {
  const { not, ...rest } = want;
  const s = seen(f);
  return passes(s, rest) && !(isObj(not) && passes(s, not));
};

/** How many letters apart two words are. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length];
}
/** "", or the nearest of the words there are, as a question. */
export function nearest(word: string, words: Iterable<string>): string {
  let best = "";
  let least = Math.max(2, word.length / 3) + 1;
  for (const w of new Set(words)) {
    const n = apart(word.toLowerCase(), w.toLowerCase());
    if (n < least) [best, least] = [w, n];
  }
  return best && `. Did you mean "${best}"?`;
}
const at = (v: unknown, path: string[]): unknown =>
  path.reduce<unknown>(
    (x, k) => (isObj(x) && Object.hasOwn(x, k) ? x[k] : undefined),
    v,
  );
const leaves = (o: Fields, under: string[] = []): [string[], unknown][] =>
  Object.entries(o).flatMap(([k, v]) =>
    isObj(v) && Object.keys(v).length
      ? leaves(v, [...under, k])
      : [[[...under, k], v] as [string[], unknown]],
  );
/** Why a rule fits no part: the first of its tests that nothing left passes. */
export function whyNone(rule: Rule, files: PartFile[]): string {
  const { not, ...rest } = rule.for;
  let left = files;
  for (const [path, want] of leaves(rest)) {
    const next = left.filter((f) => passes(at(seen(f), path), want));
    if (next.length) {
      left = next;
      continue;
    }
    const name = path.join(".");
    const all = left.map((f) => at(seen(f), path));
    if (all.every((v) => v === undefined)) {
      const has = left.flatMap((f) => {
        const o = at(seen(f), path.slice(0, -1));
        return isObj(o) ? Object.keys(o) : [];
      });
      return `none of the parts it is for has "${name}"${nearest(path.at(-1)!, has)}`;
    }
    const words = all.flat().filter((v) => typeof v === "string");
    return `no part has "${name}": ${JSON.stringify(want)}${typeof want === "string" ? nearest(want, words) : ""}`;
  }
  return not ? `"not" leaves no part` : "there is no such part";
}

// ---- What to change -------------------------------------------------------------------------------------------------
const OP = /^([*+-])\s*(\d+(?:\.\d+)?)\s*(%?)$/;
/** A sum: "+10%", "-20%", "*1.5", "+50", "-50". null: a plain value. times: it goes by how much there is. */
function sumOf(v: unknown) {
  const m = typeof v === "string" ? OP.exec(v) : null;
  if (!m || (m[1] === "*" && m[3])) return null;
  const n = +m[2];
  const down = m[1] === "-";
  const f = (x: number) =>
    m[1] === "*"
      ? x * n
      : m[3]
        ? (x * (100 + (down ? -n : n))) / 100
        : x + (down ? -n : n);
  return {
    of: (x: number) => +f(x).toPrecision(10),
    times: m[1] === "*" || !!m[3],
  };
}
type Sum = NonNullable<ReturnType<typeof sumOf>>;
const isNum = (v: unknown): v is number => typeof v === "number";

/** A sum on a field counts for the versions and the engine modes that have a value of their own there as well. */
function alsoIn(raw: Fields, path: string[], sum: Sum) {
  const put = (o: unknown, p: string[]) => {
    const home = at(o, p.slice(0, -1));
    const k = p.at(-1)!;
    if (isObj(home) && Object.hasOwn(home, k) && isNum(home[k]))
      home[k] = sum.of(home[k]);
  };
  const modes = (o: unknown) => {
    const m = at(o, ["engine", "modes"]);
    if (path[0] === "engine" && Array.isArray(m))
      for (const x of m) put(x, path.slice(1));
  };
  modes(raw);
  if (!isObj(raw.versions)) return;
  for (const c of Object.values(raw.versions))
    for (const o of Object.values(isObj(c?.options) ? c.options : {})) {
      const set = at(o, ["set"]);
      put(set, path);
      modes(set);
      if (sum.times) put(at(o, ["add"]), path);
    }
}
function amend(
  raw: Fields,
  here: Fields,
  change: Fields,
  under: string[],
  log: (
    path: string[],
    how: string | undefined,
    was: unknown,
    now?: unknown,
  ) => void,
) {
  for (const [k, by] of Object.entries(change)) {
    if (k === "__proto__") continue;
    const path = [...under, k];
    const was = Object.hasOwn(here, k) ? here[k] : undefined;
    const sum = typeof was === "string" ? null : sumOf(by);
    if (sum) {
      // Nothing to add to: many parts leave out what they have the usual amount of.
      if (!isNum(was)) continue;
      here[k] = sum.of(was);
      alsoIn(raw, path, sum);
      log(path, by as string, was, here[k]);
    } else if (by === null) {
      if (was === undefined) continue;
      delete here[k];
      log(path, undefined, was);
    } else if (isObj(by)) {
      const block = isObj(was) ? was : {};
      const empty = !Object.keys(by).length;
      amend(raw, block, by, path, log);
      if (isObj(was) || empty || Object.keys(block).length) here[k] = block;
    } else {
      if (JSON.stringify(was) === JSON.stringify(by)) continue;
      here[k] = structuredClone(by);
      log(path, undefined, was, by);
    }
  }
}
/** A part's file with a change made, and what it changed in it. The file itself is left as it is. */
export function changed(raw: unknown, change: Fields, mod: string) {
  const value = structuredClone(raw) as Fields;
  const what: Changed[] = [];
  amend(value, value, change, [], (path, how, was, now) =>
    what.push({ mod, field: path.join("."), how, was, now }),
  );
  return { value, what };
}

// ---- A part from another --------------------------------------------------------------------------------------------
/**
 * A part's file, whole, where it says "like" another: that one's, with what it says itself in place of it. The model stays in
 * the mod that has it (art). Throws if there is no such part.
 */
export function whole(
  f: PartFile,
  find: (id: string) => PartFile | undefined,
  deep = 0,
): PartFile {
  const own = f.value;
  if (!isObj(own) || own.like === undefined) return f;
  const src =
    typeof own.like === "string" && own.like !== f.id && deep < 10
      ? find(own.like)
      : undefined;
  if (!src || !isObj(src.value))
    throw new Error(`"like": there is no part "${String(own.like)}"`);
  const from = whole(src, find, deep + 1).value as Fields;
  const { like: _, ...mine } = own;
  const { id: _id, short: _short, price: _price, ...rest } = from;
  const { value } = changed(rest, mine, "");
  const home = (from.art as string | undefined) ?? src.plugin ?? "";
  if (mine.model === undefined && mine.inside === undefined) value.art = home;
  else {
    delete value.art;
    if (mine.inside === undefined) delete value.inside;
  }
  const engine = value.engine;
  if (isObj(engine) && src.plugin && at(mine, ["engine", "sound"]) == null) {
    const its = (o: Record<string, any>) => {
      if (o.sound)
        o.sound = renamed(o.sound, (s) =>
          s.includes(".") ? s : `${src.plugin}.${s}`,
        );
    };
    its(engine);
    if (Array.isArray(engine.modes)) engine.modes.forEach(its);
  }
  value.like = from.like ?? src.id; // the first of them: the game's own flames go by its name
  return { ...f, value };
}
