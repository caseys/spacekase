import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

/** The shape of what is saved, read from the source: each type's members and their types, by what saves them (migrate.ts). */
export type Shape = Record<string, Record<string, string>>;
export const ROOTS = {
  world: [
    "src/world/store.ts#World",
    "src/world/store.ts#Vessel",
    "src/world/store.ts#Design",
  ],
  flight: ["src/sim/protocol.ts#FlightSave", "src/sim/eva.ts#CrewSave"],
  design: ["src/vessel/craft.ts#Craft"],
  rows: [],
} as const;
export type Kind = keyof typeof ROOTS;

const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = `${d}/${f}`;
    return statSync(p).isDirectory()
      ? files(p)
      : p.endsWith(".ts") && !p.endsWith(".d.ts")
        ? [p]
        : [];
  });
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|\s)\/\/.*$/gm, "$1");
/** Text up to the closer of the bracket that opens at i. */
function close(s: string, i: number) {
  let d = 0;
  for (let k = i; k < s.length; k++) {
    if ("{[(<".includes(s[k]) && !(s[k] === "<" && s[k - 1] === " ")) d++;
    else if ("}])>".includes(s[k]) && s[k - 1] !== "=") if (--d === 0) return k;
  }
  return s.length;
}
function split(body: string): string[] {
  const out: string[] = [];
  let d = 0;
  let from = 0;
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if ("{[(".includes(c) || (c === "<" && body[k - 1] !== " ")) d++;
    else if ("}])".includes(c) || (c === ">" && body[k - 1] !== "=")) d--;
    else if (c === ";" && d === 0) {
      out.push(body.slice(from, k));
      from = k + 1;
    }
  }
  out.push(body.slice(from));
  return out.map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
}

interface Decl {
  file: string;
  name: string;
  members: Record<string, string>;
}
/** Every exported interface and type of the game, with what each file imports (name → file it comes from). */
function index() {
  const decls: Decl[] = [];
  const imports: Record<string, Record<string, string>> = {};
  for (const f of files("src")) {
    const text = strip(readFileSync(f, "utf8"));
    const from: Record<string, string> = (imports[f] = {});
    for (const m of text.matchAll(
      /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"(\.[^"]*)"/g,
    )) {
      const base = resolve(dirname(f), m[2]);
      const target = [`${base}.ts`, `${base}/index.ts`].find((x) =>
        existsSync(x),
      );
      if (!target) continue;
      for (const n of m[1].split(",")) {
        const [orig, as] = n
          .replace(/^\s*type\s+/, "")
          .trim()
          .split(/\s+as\s+/);
        if (orig) from[as ?? orig] = relative(".", target);
      }
    }
    for (const m of text.matchAll(
      /export (interface|type) (\w+)(<[^>{=]*>)?([^{=;]*?)(\{|=)/g,
    )) {
      const [, kind, name, , ext, open] = m;
      const at = m.index + m[0].length - 1;
      const members: Record<string, string> = {};
      if (kind === "interface") {
        const body = text.slice(at + 1, close(text, at));
        if (ext.trim()) members.extends = ext.replace(/\s+/g, " ").trim();
        for (const x of split(body)) {
          const k = /^(?:readonly )?("[^"]+"|\w+)(\?)?\s*(?::|\()/.exec(x);
          if (k) members[k[1] + (k[2] ?? "")] = x.slice(k[0].length - 1).trim();
        }
      } else {
        const to = /;\s*$/m.exec(text.slice(at));
        const end =
          open === "=" ? text.indexOf(";\n", at) : (to?.index ?? 0) + at;
        members["="] = text
          .slice(at + (open === "=" ? 1 : 0), end < 0 ? undefined : end)
          .replace(/\s+/g, " ")
          .trim();
      }
      decls.push({ file: relative(".", f), name, members });
    }
  }
  return { decls, imports };
}

/** What each kind of save holds, following the types it names; one kind stops where another's own roots begin. Types two files share a name for are told apart by file. */
export function shapes(): Record<Kind, Shape> {
  const { decls, imports } = index();
  const count = (n: string) => decls.filter((d) => d.name === n).length;
  // (By the game's own files: the record has to be the same where the online part and the story aren't.)
  const own = decls.filter((d) => !/^src\/(online|story)\//.test(d.file));
  const keyOf = (d: Decl) =>
    own.filter((x) => x.name === d.name).length > 1
      ? `${d.name} (${d.file})`
      : d.name;
  /** Which declaration a name in a type means, read in a file. */
  const find = (name: string, file: string) =>
    decls.find((d) => d.name === name && d.file === file) ??
    decls.find((d) => d.name === name && d.file === imports[file]?.[name]) ??
    (count(name) === 1 ? decls.find((d) => d.name === name) : undefined);
  const result = {} as Record<Kind, Shape>;
  for (const kind of Object.keys(ROOTS) as Kind[]) {
    const others = new Set(
      (Object.keys(ROOTS) as Kind[])
        .filter((k) => k !== kind)
        .flatMap((k) =>
          (ROOTS[k] as readonly string[]).map((r) => r.split("#")[1]),
        ),
    );
    const seen = new Map<Decl, Decl["members"]>();
    const todo = decls.filter((d) =>
      (ROOTS[kind] as readonly string[]).includes(`${d.file}#${d.name}`),
    );
    while (todo.length) {
      const d = todo.pop()!;
      if (seen.has(d)) continue;
      seen.set(d, d.members);
      for (const text of Object.values(d.members))
        for (const w of text.match(/\b[A-Z]\w*/g) ?? []) {
          const t = find(w, d.file);
          if (t && !seen.has(t) && !others.has(w)) todo.push(t);
        }
    }
    if (kind === "rows") {
      result[kind] = rowKeys();
      continue;
    }
    result[kind] = Object.fromEntries(
      [...seen]
        .map(([d, m]) => [keyOf(d), m] as const)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([n, m]) => [
          n,
          Object.fromEntries(
            Object.entries(m).sort(([a], [b]) => a.localeCompare(b)),
          ),
        ]),
    );
  }
  return result;
}

/** How each line of the server's tables looks (server/schema.ts); none where the server isn't. */
export function schemaLines(): string[] {
  try {
    const text = readFileSync("server/schema.ts", "utf8");
    const list =
      /export const SCHEMA = \[([\s\S]*?)\n\];/.exec(text)?.[1] ?? "";
    return [...list.matchAll(/`[^`]*`/g)].map((m) =>
      createHash("sha1").update(m[0]).digest("hex").slice(0, 12),
    );
  } catch {
    return [];
  }
}

/** The differences between what was recorded and what is. */
export function diff(was: Shape, now: Shape) {
  const removed: string[] = [];
  const added: string[] = [];
  const requiredAdded: string[] = [];
  for (const t of new Set([...Object.keys(was), ...Object.keys(now)])) {
    for (const k of new Set([
      ...Object.keys(was[t] ?? {}),
      ...Object.keys(now[t] ?? {}),
    ])) {
      const a = was[t]?.[k];
      const b = now[t]?.[k];
      const nameOf = `${t}.${k}`;
      if (a === b) continue;
      if (a === undefined) {
        added.push(nameOf);
        if (!k.endsWith("?") && k !== "=" && was[t]) requiredAdded.push(nameOf);
      } else if (b === undefined) removed.push(nameOf);
      else removed.push(`${nameOf} (its type changed)`);
    }
  }
  return { removed, added, requiredAdded };
}

/** The fields of the online world's rows (src/online/store.ts): what is written for a ship and for the rest, by name; none where the online part isn't. */
function rowKeys(): Shape {
  let text: string;
  try {
    text = strip(readFileSync("src/online/store.ts", "utf8"));
  } catch {
    return {};
  }
  const out: Shape = {};
  for (const [name, marker] of [
    ["common", "const commonText"],
    ["ship", "private saveOf"],
  ] as const) {
    const at = text.indexOf("toText({", text.indexOf(marker));
    const open = text.indexOf("{", at);
    const body = text.slice(open + 1, close(text, open));
    const keys: Record<string, string> = {};
    let d = 0;
    let from = 0;
    const take = (end: number) => {
      const x = body.slice(from, end).replace(/\s+/g, " ").trim();
      const k = /^(\w+)\s*:/.exec(x);
      if (x) keys[k ? k[1] : x] = "1";
    };
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if ("{[(".includes(c)) d++;
      else if ("}])".includes(c)) d--;
      else if (c === "," && d === 0) {
        take(i);
        from = i + 1;
      }
    }
    take(body.length);
    out[name] = keys;
  }
  return out;
}
