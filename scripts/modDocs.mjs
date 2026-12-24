/**
 * modDocs.mjs: what a mod sees, written out from the code. Nothing it makes is kept in git: `made()` is called as the game is
 * built and as it is served (vite.config.ts), and `node scripts/modDocs.mjs` runs it once to say what it found.
 *
 * What it is for: /modding (modding.html), the agents' public/agents/MODDING.md and the editor's /modding/mod.d.ts,
 * made from three things in the game: the lines of src/gate/surface.ts (the nine parts of `ctx`), the gate's table (each line's
 * shapes, group, rate and `about`) and the file formats of src/plugins/formats.ts. The api number is PLUGIN_API of
 * src/plugins/manifests.ts (and scripts/modSince.json for lines that came earlier). So the docs can't part from the game.
 * How it reads them: without the game. Each file that adds entries to the table is parsed (types stripped by Node, then read by
 * Vite's parser) and the few forms that make entries are worked out as far as they are plain data: a command's object,
 * `value(...)` in page.ts, `entry(...)` in physics.ts, news lists, the helpers of src/gate/shape.ts, and the loops and `.map`s
 * over them. What can't be worked out without the game (a list from another file, a name made at run time) shows as "…" or is
 * left out. surface.ts is run as it is, with its types stripped (it imports only types), and its own `modTypes` writes mod.d.ts.
 * What it owns: the blocks between `<!--name-->` and `<!--/name-->` in the two pages (modding.html and MODDING.md keep the
 * marks and what is written by hand; the blocks are put in as the page is made), and all of mod.d.ts. What is written by hand
 * is the rest of those pages, and, here, the nine parts' words, the first mod, and what `ctx.kept` and `ctx.mod` have beside
 * their lines.
 *
 * `api` numbers: a line has none in surface.ts. A line is of the game's own number (PLUGIN_API) while that is new; the older ones are in
 * modSince.json, where `npm run docs -- --freeze N` puts every line not yet there at N: do it before PLUGIN_API goes up.
 */
import { stripTypeScriptTypes } from "node:module";
import { parseAst } from "vite";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const read = (f) => readFileSync(root + f, "utf8");

// ---- Working out plain data from the code ---------------------------------------------------------
const NO = Symbol("not worked out");
const known = (v) => v !== NO;

/** Every `const x = …` of a file by name, for looking things up. */
function constants(ast) {
  const found = new Map();
  (function walk(n) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (
      n.type === "VariableDeclarator" &&
      n.id?.type === "Identifier" &&
      n.init
    )
      if (!found.has(n.id.name)) found.set(n.id.name, n.init);
    for (const k in n) if (k !== "type") walk(n[k]);
  })(ast);
  return found;
}

function evaluator(consts) {
  const busy = new Set();
  const key = (p) =>
    p.computed ? NO : p.key.type === "Identifier" ? p.key.name : p.key.value;
  function bind(pattern, value, scope) {
    if (pattern.type === "Identifier") scope.set(pattern.name, value);
    else if (pattern.type === "AssignmentPattern")
      bind(
        pattern.left,
        value === NO || value === undefined ? ev(pattern.right, scope) : value,
        scope,
      );
    else if (pattern.type === "ArrayPattern")
      pattern.elements.forEach((p, i) => {
        if (p) bind(p, Array.isArray(value) ? (value[i] ?? NO) : NO, scope);
      });
    else if (pattern.type === "ObjectPattern")
      for (const p of pattern.properties)
        if (p.type === "Property")
          bind(
            p.value,
            value && typeof value === "object" ? (value[key(p)] ?? NO) : NO,
            scope,
          );
  }
  function call(fn, args, scope) {
    const inner = new Map([[Symbol.for("up"), scope]]);
    fn.params.forEach((p, i) => bind(p, args[i] ?? NO, inner));
    let body = fn.body;
    if (body.type === "BlockStatement") {
      const r = body.body.find((s) => s.type === "ReturnStatement");
      if (!r?.argument) return NO;
      body = r.argument;
    }
    return ev(body, inner);
  }
  function lookup(name, scope) {
    for (let s = scope; s; s = s.get(Symbol.for("up")))
      if (s.has(name)) return s.get(name);
    if (consts.has(name) && !busy.has(name)) {
      busy.add(name);
      try {
        return ev(consts.get(name), null);
      } finally {
        busy.delete(name);
      }
    }
    return NO;
  }
  const ARRAY_METHODS = {
    map: (a, [f], s) => a.map((x, i) => call(f, [x, i], s)),
    filter: (a, [f], s) => a.filter((x, i) => call(f, [x, i], s) === true),
    join: (a, [d]) => a.join(known(d) ? d : ","),
    slice: (a, [x, y]) => a.slice(x, y),
    at: (a, [i]) => a.at(i),
    includes: (a, [x]) => a.includes(x),
  };
  function ev(n, scope) {
    switch (n.type) {
      case "Literal":
        return n.value;
      case "Identifier":
        return n.name === "undefined" ? undefined : lookup(n.name, scope);
      case "ParenthesizedExpression":
        return ev(n.expression, scope);
      case "TemplateLiteral": {
        let s = n.quasis[0].value.cooked;
        n.expressions.forEach((e, i) => {
          const v = ev(e, scope);
          s +=
            (known(v) && typeof v !== "object" ? String(v) : "…") +
            n.quasis[i + 1].value.cooked;
        });
        return s;
      }
      case "UnaryExpression": {
        const v = ev(n.argument, scope);
        if (!known(v)) return NO;
        return n.operator === "-"
          ? -v
          : n.operator === "!"
            ? !v
            : n.operator === "+"
              ? +v
              : NO;
      }
      case "BinaryExpression": {
        const a = ev(n.left, scope),
          b = ev(n.right, scope);
        if (!known(a) || !known(b)) return NO;
        const ops = {
          "+": (x, y) => x + y,
          "-": (x, y) => x - y,
          "*": (x, y) => x * y,
          "/": (x, y) => x / y,
          "===": (x, y) => x === y,
          "!==": (x, y) => x !== y,
          "<": (x, y) => x < y,
          ">": (x, y) => x > y,
        };
        return ops[n.operator]?.(a, b) ?? NO;
      }
      case "LogicalExpression": {
        const a = ev(n.left, scope);
        if (!known(a)) return NO;
        if (n.operator === "&&") return a ? ev(n.right, scope) : a;
        if (n.operator === "||") return a ? a : ev(n.right, scope);
        return a ?? ev(n.right, scope);
      }
      case "ConditionalExpression": {
        const t = ev(n.test, scope);
        return known(t) ? ev(t ? n.consequent : n.alternate, scope) : NO;
      }
      case "ArrayExpression": {
        const out = [];
        for (const e of n.elements) {
          if (!e) continue;
          if (e.type === "SpreadElement") {
            const v = ev(e.argument, scope);
            if (Array.isArray(v)) out.push(...v);
            else out.push(NO);
          } else out.push(ev(e, scope));
        }
        return out;
      }
      case "ObjectExpression": {
        const out = {};
        for (const p of n.properties) {
          if (p.type === "SpreadElement") {
            const v = ev(p.argument, scope);
            if (v && typeof v === "object") Object.assign(out, v);
            continue;
          }
          const k = key(p);
          if (k !== NO) out[k] = ev(p.value, scope);
        }
        return out;
      }
      case "MemberExpression": {
        const o = ev(n.object, scope);
        if (!known(o) || o === null || o === undefined) return NO;
        const k = n.computed ? ev(n.property, scope) : n.property.name;
        return known(k) && (typeof o === "object" || typeof o === "string")
          ? (o[k] ?? NO)
          : NO;
      }
      case "CallExpression": {
        const c = n.callee;
        if (c.type === "Identifier") {
          const fn = consts.get(c.name);
          if (fn && /Function/.test(fn.type))
            return call(
              fn,
              n.arguments.map((a) => ev(a, scope)),
              scope,
            );
          if (c.name === "String") return String(ev(n.arguments[0], scope));
          return NO;
        }
        if (c.type !== "MemberExpression") return NO;
        if (c.object.type === "Identifier" && c.object.name === "Object") {
          const o = ev(n.arguments[0], scope);
          if (!o || typeof o !== "object") return NO;
          return (
            {
              entries: Object.entries,
              keys: Object.keys,
              values: Object.values,
            }[c.property.name]?.(o) ?? NO
          );
        }
        const o = ev(c.object, scope);
        const f = ARRAY_METHODS[c.property.name];
        if (!Array.isArray(o) || !f || o.some((x) => !known(x))) return NO;
        const args = n.arguments.map((a) =>
          /Function/.test(a.type) ? a : ev(a, scope),
        );
        return f(o, args, scope);
      }
      default:
        return NO;
    }
  }
  return { ev, bind };
}

// ---- Finding the entries --------------------------------------------------------------------------
const text = (v) => (typeof v === "string" ? v : "");
/** A rate in words: `once`, `change`, `frame`, `alone`, or `{ perMinute }` as "60 a minute". */
const rateText = (v) =>
  typeof v === "string"
    ? v
    : v && typeof v.perMinute === "number"
      ? `${v.perMinute} a minute`
      : "";
/** A command's input, or an entry's `in`: fields worked out one by one, so one that isn't known doesn't lose the rest. */
function fieldsOf(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return [];
  return Object.entries(v)
    .filter(([, f]) => f && typeof f === "object" && known(f.type))
    .map(([name, f]) => ({
      name,
      type: f.type,
      optional: f.optional === true,
      about: text(f.description),
      options: Array.isArray(f.enum)
        ? f.enum.map((x) => (known(x) ? String(x) : "…"))
        : null,
      min: typeof f.min === "number" ? f.min : null,
      max: typeof f.max === "number" ? f.max : null,
      // A list: of numbers, strings, or objects (with the fields they have, where it says).
      items:
        f.items && known(f.items.type)
          ? {
              type: f.items.type,
              of: f.items.shape ? fieldsOf(f.items.shape) : null,
            }
          : null,
      shape: f.shape ? fieldsOf(f.shape) : null,
    }));
}

const parsed = (file) =>
  parseAst(stripTypeScriptTypes(read(file), { mode: "strip" }));
function entriesOf(file) {
  const ast = parsed(file);
  const consts = constants(ast);
  // The helpers that make fields (`typed`, `numbers`, `maybe`…) are in shape.ts, whatever file uses them.
  for (const [k, v] of constants(parsed("src/gate/shape.ts")))
    if (!consts.has(k)) consts.set(k, v);
  const { ev, bind } = evaluator(consts);
  const out = [];
  const make = (e) => {
    if (typeof e.name === "string" && e.name && typeof e.about === "string")
      out.push({ ...e, file });
  };
  function visit(n, scope) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((x) => visit(x, scope));
    if (n.type === "ForOfStatement") {
      const items = ev(n.right, scope);
      const pattern = n.left.declarations?.[0]?.id;
      if (Array.isArray(items) && pattern) {
        for (const item of items) {
          const inner = new Map([[Symbol.for("up"), scope]]);
          bind(pattern, item, inner);
          visit(n.body, inner);
        }
        return;
      }
    }
    // `list.map((a) => entry(…))`: the callback, once for each of the list.
    if (
      n.type === "CallExpression" &&
      n.callee.type === "MemberExpression" &&
      n.callee.property.name === "map" &&
      /Function/.test(n.arguments[0]?.type)
    ) {
      const items = ev(n.callee.object, scope);
      const fn = n.arguments[0];
      if (Array.isArray(items) && items.length && items.every(known)) {
        visit(n.callee.object, scope);
        items.forEach((item, i) => {
          const inner = new Map([[Symbol.for("up"), scope]]);
          fn.params.forEach((p, j) => bind(p, [item, i][j] ?? NO, inner));
          visit(fn.body, inner);
        });
        return;
      }
    }
    if (n.type === "ObjectExpression") {
      const o = ev(n, scope);
      // A command: { name, description, run }
      if (
        typeof o.name === "string" &&
        typeof o.description === "string" &&
        n.properties.some((p) => p.key?.name === "run")
      )
        make({
          name: o.name,
          kind: "command",
          group: o.group ?? (o.readOnly === true ? "look" : "fly"),
          rate: rateText(o.rate),
          takes: fieldsOf(o.input),
          about: o.description,
          was: text(o.was),
        });
      // An entry added to the gate: { name, kind, group, rate, in, about }
      else if (
        ["command", "news", "value", "question"].includes(o.kind) &&
        typeof o.name === "string" &&
        typeof o.about === "string" &&
        typeof o.group === "string"
      )
        make({
          name: o.name,
          kind: o.kind,
          group: o.group,
          rate: rateText(o.rate),
          takes: fieldsOf(o.in),
          about: o.about,
        });
    }
    if (n.type === "CallExpression" && n.callee.type === "Identifier") {
      const a = n.arguments.map((x) => ev(x, scope));
      // page.ts: value(name, group, about, input, check, rate)
      if (
        n.callee.name === "value" &&
        file.endsWith("page.ts") &&
        a.length >= 5
      )
        make({
          name: a[0],
          kind: "value",
          group: a[1],
          rate: rateText(a[5]),
          takes: fieldsOf(a[3]),
          about: a[2],
        });
      // physics.ts: entry(name, about, input, read)
      if (
        n.callee.name === "entry" &&
        file.endsWith("physics.ts") &&
        a.length === 4
      )
        make({
          name: a[0],
          kind: "value",
          group: "physics",
          rate: "change",
          takes: fieldsOf(a[2]),
          about: a[1],
        });
    }
    for (const k in n) if (k !== "type") visit(n[k], scope);
  }
  visit(ast, null);
  return out;
}

// ---- The lines of src/gate/surface.ts, and the api number each came with ---------------------------
// surface.ts has only `import type`, so with its types stripped it runs on its own: no game, no build. Its lines are read as
// data, and `modTypes` (the same file) writes mod.d.ts from them and the entries.
const surfaceOf = () =>
  import(
    "data:text/javascript;base64," +
      Buffer.from(
        stripTypeScriptTypes(read("src/gate/surface.ts"), { mode: "strip" }),
      ).toString("base64")
  );
const SINCE = "scripts/modSince.json";
/** A line's name in modSince.json: how it is spelt in `ctx`. */
const lineKey = (l) => `${l.as} ${l.part}.${l.name}`;
/** Every line not yet in modSince.json is of api `n`, the game's number before it goes up. */
async function freeze(n) {
  const since = JSON.parse(read(SINCE));
  if (!Number.isInteger(n) || n < since.frozen)
    throw new Error(`--freeze needs the api number the lines have now`);
  for (const l of (await surfaceOf()).surface) since.lines[lineKey(l)] ??= n;
  since.frozen = n;
  writeFileSync(root + SINCE, JSON.stringify(since, null, 2) + "\n");
}

/** The first mod: `launch-count`. One list, for the page and for agents. */
const FIRST = {
  id: "launch-count",
  json: (api, name = "Launch count") => `{
  "id": "launch-count",
  "name": "${name}",
  "version": "1.0.0",
  "api": ${api}
}`,
  code: `ctx.mod.on("begin", () => {
  // The mod's kept data is here now.
  let n = ctx.kept.world.launches ?? 0;

  ctx.ship.on("launch", () => {
    ctx.kept.world.launches = ++n;
    ctx.kept.save();
    ctx.screen.message({ text: \`Launch number \${n}\` });
  });
});`,
};

/**
 * Everything the docs say, made from the code as it is now: `html` and `md` are the blocks of modding.html and MODDING.md by
 * the tag of their marks, `types` is mod.d.ts. Each call reads the code again, so what is served in dev is never behind.
 */
export async function made() {
  const files = [
    ...readdirSync(root + "src/gate")
      .filter((f) => f.endsWith(".ts"))
      .map((f) => `src/gate/${f}`),
    "src/plugins/commands.ts",
    ...readdirSync(root + "src/app")
      .filter((f) => /ommands\.ts$/.test(f))
      .map((f) => `src/app/${f}`),
  ];
  const seen = new Map();
  for (const f of files)
    for (const e of entriesOf(f)) {
      if (e.kind === "news" && seen.has(e.name)) continue;
      if (seen.has(e.name) && e.kind === "command") continue;
      seen.set(e.name, e);
    }
  const all = [...seen.values()];

  // ---- The lines of src/gate/surface.ts -------------------------------------------------------------
  // surface.ts has only `import type`, so with its types stripped it runs on its own: no game, no build. Its lines are read as
  // data, and `modTypes` (the same file) writes mod.d.ts from them and the entries above.
  const surf = await surfaceOf();
  // (`before_test` is the trial question of the dev console, not a mod's)
  const lines = surf.surface.filter((l) => l.gate !== "before_test");
  /** The API number of the game: PLUGIN_API, where it is set. */
  const API = Number(
    /export const PLUGIN_API = (\d+)/.exec(
      read("src/plugins/manifests.ts"),
    )?.[1],
  );
  if (!API) throw new Error("PLUGIN_API isn't in src/plugins/manifests.ts");
  /** The api number a line came with: the game's own while it is new, and what modSince.json says of the older ones. */
  const since = JSON.parse(read(SINCE));
  if (API > since.frozen + 1)
    throw new Error(
      `PLUGIN_API is ${API} and the lines are frozen at ${since.frozen}: run \`npm run docs -- --freeze ${API - 1}\` first`,
    );
  const apiOf = (l) => since.lines[lineKey(l)] ?? API;

  const byName = new Map(all.map((e) => [e.name, e]));
  const shapeOf = (takes) =>
    takes.length
      ? Object.fromEntries(
          takes.map((f) => [
            f.name,
            {
              type: f.type,
              ...(f.optional && { optional: true }),
              ...(f.items && {
                items: {
                  type: f.items.type,
                  ...(f.items.of?.length && { shape: shapeOf(f.items.of) }),
                },
              }),
              ...(f.shape?.length && { shape: shapeOf(f.shape) }),
              ...(f.options && !f.options.includes("…") && { enum: f.options }),
            },
          ]),
        )
      : undefined;
  const typedEntries = all.map((e) => ({ ...e, in: shapeOf(e.takes) }));

  // ---- What is written here: the parts' words, and the first mod ------------------------------------
  const PARTS = [
    ["ship", "the ship flown"],
    ["world", "what is out there"],
    ["clock", "time"],
    ["hangar", "building"],
    ["physics", "the values of the simulation"],
    ["kept", "the mod's own data"],
    ["sound", "sound and music"],
    ["screen", "what the player sees"],
    ["mod", "itself"],
  ];
  const SPELLINGS = ["read", "hear", "ask", "hold", "before"];
  const PILL = { read: "r", hear: "h", ask: "a", hold: "o", before: "a" };
  /** What `ctx.kept` and `ctx.mod` have beside their lines (written in the game's worker and on the page, not in surface.ts). */
  const OWN = [
    {
      part: "kept",
      as: "ask",
      name: "save",
      sig: "ctx.kept.save()",
      about:
        "Send `ctx.kept.world` and `ctx.kept.settings` to be kept. Change them as you like, then save; the game keeps them with the world and for every world.",
      gives: "nothing",
      group: "own",
      rate: "once a second at most; 256 KB each",
      example: "ctx.kept.world.at = at;\nctx.kept.save();",
    },
    {
      part: "mod",
      as: "read",
      name: "id",
      sig: "ctx.mod.id",
      about: "The mod's own id, the same as its folder.",
      type: "string",
      group: "own",
      rate: "",
      example: "ctx.screen.message({ text: `${ctx.mod.id} is on` })",
    },
    {
      part: "mod",
      as: "read",
      name: "can",
      sig: "ctx.mod.can",
      about:
        "The groups the player allowed it, as `can` in plugin.json says. `look`, `own` and `show` are always there.",
      type: "readonly string[]",
      group: "own",
      rate: "",
      example: 'if (!ctx.mod.can.includes("fly")) return;',
    },
    {
      part: "mod",
      as: "ask",
      name: "command",
      sig: "ctx.mod.command(name, fn)",
      about:
        "A command of the mod's own, as `<id>.<name>`: other mods and agents can call it. Gives back a function that takes it away.",
      takes: "name: string; fn: (args) => unknown",
      group: "own",
      rate: "",
      example: 'ctx.mod.command("cheer", () => "Hooray")',
    },
  ];

  /** A line whose gate has no entry in the table: the figures are the sim's own, not a command's. */
  const NOTES = {
    figures: {
      about:
        "The flight figures of the ship flown: altitude, speeds, orbit, fuel and more. `null` when no ship is flown.",
      type: "FlightState | null",
    },
  };

  // ---- Printing -------------------------------------------------------------------------------------
  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  /** Plain `code` and **bold** of a sentence, as HTML. */
  const rich = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  const range = (f) =>
    f.min !== null && f.max !== null
      ? `${f.min} to ${f.max}`
      : f.min !== null
        ? `at least ${f.min}`
        : f.max !== null
          ? `at most ${f.max}`
          : "";
  const typeOf = (f) =>
    [
      f.items
        ? `list of ${
            f.items.of?.length
              ? `{ ${f.items.of.map((g) => `${g.name}${g.optional ? "?" : ""}: ${typeOf(g)}`).join(", ")} }`
              : { number: "numbers", string: "strings", object: "objects" }[
                  f.items.type
                ]
          }`
        : f.shape?.length
          ? `{ ${f.shape.map((g) => `${g.name}${g.optional ? "?" : ""}: ${typeOf(g)}`).join(", ")} }`
          : f.type,
      f.options && `one of ${f.options.join(" ")}`,
      range(f),
    ]
      .filter(Boolean)
      .join(", ");
  const RATES = {
    once: "once for each caller",
    change: "only when what is sent differs",
    frame: "at most once a frame",
    alone: "one at a time",
  };
  const rateWords = (r) => (r ? (RATES[r] ?? r) : "no limit");
  const FREE = ["look", "own", "show"];

  /** Colours JavaScript for the page. */
  function lit(code) {
    const re =
      /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(const|let|var|if|else|await|async|return|function|for|of|new|null|true|false|undefined|typeof)\b|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)(?=\()/g;
    let out = "",
      at = 0,
      m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(at, m.index));
      const cls = m[1] ? "c" : m[2] ? "s" : m[3] ? "k" : m[4] ? "n" : "f";
      out += `<span class="${cls}">${esc(m[0])}</span>`;
      at = m.index + m[0].length;
    }
    return out + esc(code.slice(at));
  }
  const jsonLit = (code) =>
    esc(code)
      .replace(/&quot;/g, '"')
      .replace(/("[\w$-]+")(:)/g, '<span class="f">$1</span>$2')
      .replace(/: ("[^"\n]*")/g, ': <span class="s">$1</span>')
      .replace(/: (\d+)/g, ': <span class="n">$1</span>');

  /** An example of a line: its code and the mod of ours it is from. */
  function exampleOf(l) {
    const m = /^([\s\S]*?)\s+\(([a-z][\w-]*)\)$/.exec(l.example);
    const mod = m && existsSync(root + `plugins/${m[2]}`) ? m[2] : "";
    return { code: (mod ? m[1] : l.example).replace(/ ;$/, ";"), mod };
  }

  /**
   * A gate's name in a sentence, as a mod spells it (`snow_lights` is `snowLights`): what a mod maker reads has one naming. The
   * gate's own is told once, small, beside each line ("gate: snow_lights"), for agents that name commands by it.
   */
  const spelt = new Map(
    lines
      .filter((l) => l.gate.includes("_"))
      .map((l) => [
        l.gate,
        l.name === surf.camel(l.gate) ? l.name : `${l.part}.${l.name}`,
      ]),
  );
  const cx = (text) =>
    String(text ?? "").replace(
      /\b[a-z]+(?:_[a-z]+)+\b/g,
      (w) => spelt.get(w) ?? w,
    );

  /** Everything a page says of one line, as data. */
  function describe(l) {
    const e = byName.get(l.gate);
    const group = e?.group ?? "look";
    const sig = {
      read: `ctx.${l.part}.${l.name}`,
      hear: `ctx.${l.part}.on("${l.name}", fn)`,
      ask: `await ctx.${l.part}.${l.name}(${e?.takes.length ? "args" : ""})`,
      hold: `ctx.${l.part}.set("${l.name}", is)`,
      before: `ctx.${l.part}.before("${l.name}", fn)`,
    }[l.as];
    let about = e?.about ?? NOTES[l.gate]?.about ?? "";
    let takes = e?.takes ?? [];
    let type = NOTES[l.gate]?.type;
    // A read of one field of news that has several (`now` gives time, warp, shown...): that field only.
    const one = l.as === "read" && takes.find((f) => f.name === l.name);
    if (one) {
      type = typeOf(one);
      about = one.about || about;
      takes = [];
    }
    return {
      ...l,
      sig,
      about: cx(about),
      type,
      api: apiOf(l),
      group,
      rate: e?.rate ?? "",
      takes,
      id: `${l.part}-${l.name}`,
      example: exampleOf(l).code,
      mod: exampleOf(l).mod,
    };
  }
  const described = lines.map(describe);
  // The same name in one part, spelt two ways (a read that is also heard is one line; a hold and a read are two).
  for (const d of described)
    if (described.some((o) => o !== d && o.id === d.id)) d.id += `-${d.as}`;
  /** The sim's own news: many lines with one example, shown as a short table. */
  const isSim = (d) =>
    d.as === "hear" && d.example === `ctx.ship.on("${d.name}", (e) => log(e))`;
  const byPart = (part) => described.filter((d) => d.part === part);
  const extra = (part) => OWN.filter((o) => o.part === part);

  function pills(part) {
    const mine = byPart(part).filter((d) => !isSim(d));
    const sim = byPart(part).filter(isSim).length;
    const all = [
      ...extra(part).map((o) => [o.as, o.name]),
      ...SPELLINGS.flatMap((s) =>
        mine.filter((d) => d.as === s).map((d) => [s, d.name]),
      ),
    ];
    const shown = all.slice(0, 7);
    return (
      shown
        .map(([s, n]) => `<span class="pill ${PILL[s]}">${esc(n)}</span>`)
        .join("") +
      (all.length > shown.length || sim
        ? `<span class="pill m">+${all.length - shown.length + sim} more</span>`
        : "")
    );
  }

  function metaOf(d) {
    const meta = [];
    const fields = (list) =>
      `<ul class="fields">${list.map((f) => `<li><code>${esc(f.name)}${f.optional ? "?" : ""}</code> ${esc(typeOf(f))}${f.about ? ` — ${esc(cx(f.about))}` : ""}</li>`).join("")}</ul>`;
    if (d.type) meta.push(["Type", `<code>${esc(d.type)}</code>`]);
    if (d.takes?.length)
      meta.push([
        d.as === "hear" || d.as === "before"
          ? "Gives"
          : d.as === "read"
            ? "Shape"
            : "Takes",
        typeof d.takes === "string"
          ? `<code>${esc(d.takes)}</code>`
          : fields(d.takes),
      ]);
    else if (d.as === "ask" && !d.takes) meta.push(["Takes", "nothing"]);
    if (d.gives) meta.push(["Gives", esc(d.gives)]);
    meta.push([
      "Permission",
      FREE.includes(d.group)
        ? `${d.group}, free`
        : `<b>${d.group}</b>: add <code>"${d.group}"</code> to <code>can</code> in plugin.json`,
    ]);
    meta.push(["Rate", esc(rateWords(d.rate))]);
    if (d.as === "read" && d.part !== "mod")
      meta.push([
        "Also heard",
        `<code>ctx.${d.part}.on("${d.name}", fn)</code>`,
      ]);
    return `<dl class="meta">${meta.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
  }
  function entryHtml(d) {
    const from = d.mod
      ? `<div class="from">From <code>plugins/${esc(d.mod)}/</code>.</div>`
      : "";
    return `<div class="entry" id="${d.id}"><header><span class="sig"><i class="${PILL[d.as]}">${d.as}</i> ${esc(d.sig)}</span><span class="tag g-${d.group}">${d.group}</span><span class="tag">api ${d.api ?? API}</span>${d.gate ? `<span class="gate">gate: ${esc(d.gate)}</span>` : ""}</header>${d.about ? `<p>${rich(d.about)}</p>` : ""}${metaOf(d)}${d.example ? `<pre><code>${lit(d.example)}</code></pre>` : ""}${from}</div>`;
  }

  const nav = () =>
    `<b>Start</b><a href="#first">Your first mod</a><b>Learn</b><a href="#glance">At a glance</a><a href="#reference">Every line</a><b>Parts</b>${PARTS.map(([p]) => `<a href="#${p}"><code>ctx.${p}</code></a>`).join("")}<b>More</b><a href="#files">Files without code</a><a href="#formats">File formats</a><a href="#share">Share a mod</a>`;

  const firstHtml = () =>
    `<ol class="steps"><li><h3>Make a folder</h3><p>Anywhere. Its name is the mod's id.</p><pre class="tree"><code>${FIRST.id}/\n  plugin.json\n  ui.js</code></pre></li><li><h3>Say what it is</h3><span class="file">plugin.json</span><pre><code>${jsonLit(FIRST.json(API))}</code></pre><p>The <code>api</code> is the game's own number, <b>${API}</b> now. It only grows, and a mod made for an older number keeps working.</p></li><li><h3>Write about ten lines</h3><span class="file">ui.js</span><pre><code>${lit(FIRST.code)}</code></pre><p>No <code>import</code>, no <code>export</code>: the file runs as it is, with <code>ctx</code> in reach.</p></li><li><h3>Add it in the game</h3><p>Open <b>Menu, Mods</b>, press <b>Folder</b> and pick the folder. It runs at once. Fly, and launch.</p><div class="done">You should see <code>Launch number 1</code>. Reload the game and launch again: <code>2</code>.</div></li></ol>`;
  const glanceHtml = () =>
    `<div class="parts">${PARTS.map(([p, about]) => `<a class="part" href="#${p}"><h4>ctx.${p}</h4><em>${esc(about)}</em>${pills(p)}</a>`).join("")}</div>`;
  const referenceHtml = () =>
    PARTS.map(([part, about]) => {
      const mine = byPart(part);
      const sim = mine.filter(isSim);
      const entries = [
        ...extra(part).map((o) => ({
          ...o,
          id: `${part}-${o.name}`,
          group: o.group,
          mod: exampleOf(o).mod,
          example: exampleOf(o).code,
        })),
        ...SPELLINGS.flatMap((s) =>
          mine.filter((d) => d.as === s && !isSim(d)),
        ),
      ];
      return `<div class="grp" id="${part}"><h3>ctx.${part}<span>${esc(about)}</span></h3></div>${entries.map(entryHtml).join("")}${
        sim.length
          ? `<div class="entry" id="${part}-sim"><header><span class="sig"><i class="h">hear</i> ctx.${part}.on(name, fn)</span><span class="tag g-look">look</span><span class="tag">api ${sim[0].api}</span></header><p>The simulation's own news, ${sim.length} of them. Each is heard the same way, and gives what its row says.</p><pre><code>${lit(`ctx.ship.on("liftoff", (e) => log(e));`)}</code></pre><div class="table"><table class="ref"><tr><th>Name</th><th>What it is</th><th>Gives</th></tr>${sim.map((d) => `<tr><td><code>${esc(d.name)}</code></td><td>${esc(d.about)}</td><td>${d.takes.length ? d.takes.map((f) => `<code>${esc(f.name)}${f.optional ? "?" : ""}</code>`).join(" ") : "—"}</td></tr>`).join("")}</table></div></div>`
          : ""
      }`;
    }).join("");

  // ---- Markdown, for agents -------------------------------------------------------------------------
  const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
  const takesMd = (d) =>
    typeof d.takes === "string"
      ? `\`${d.takes}\``
      : d.takes?.length
        ? d.takes
            .map(
              (f) =>
                `\`${f.name}${f.optional ? "?" : ""}\` ${cell(typeOf(f))}${f.about ? ` (${cell(cx(f.about))})` : ""}`,
            )
            .join("; ")
        : d.type
          ? `\`${d.type}\``
          : "—";
  const firstMd = () =>
    `Make a folder \`${FIRST.id}/\` with two files.\n\n\`plugin.json\`:\n\n\`\`\`json\n${FIRST.json(API)}\n\`\`\`\n\n\`ui.js\` (no \`import\`, no \`export\`: it runs as it is, with \`ctx\` in reach):\n\n\`\`\`js\n${FIRST.code}\n\`\`\`\n\n\`api\` is the game's own number, **${API}** now. It only grows, and a mod made for an older number keeps working. Add the folder under **Menu, Mods, Folder**. Fly and launch: the screen says \`Launch number 1\`; after a reload, \`2\`.`;
  const glanceMd = () =>
    `| Part | About | Lines |\n| --- | --- | --- |\n${PARTS.map(([p, about]) => `| \`ctx.${p}\` | ${about} | ${byPart(p).length + extra(p).length} |`).join("\n")}`;
  const referenceMd = () =>
    PARTS.map(([part, about]) => {
      const rows = [
        ...extra(part).map((o) => ({ ...o, example: exampleOf(o).code })),
        ...SPELLINGS.flatMap((s) =>
          byPart(part).filter((d) => d.as === s && !isSim(d)),
        ),
      ];
      const sim = byPart(part).filter(isSim);
      return `### \`ctx.${part}\`: ${about}\n\n| Line | Gate | Takes or gives | Permission | Rate | What it is | Example |\n| --- | --- | --- | --- | --- | --- | --- |\n${rows
        .map(
          (d) =>
            `| \`${d.sig.replace(/^await /, "")}\` | ${d.gate ? `\`${d.gate}\`` : ""} | ${takesMd(d)} | ${d.group} | ${cell(rateWords(d.rate))} | ${cell(d.about)} | ${d.example ? `\`${cell(d.example).replace(/`/g, "'")}\`` : ""} |`,
        )
        .join("\n")}${
        sim.length
          ? `\n\nThe simulation's own news of \`ctx.${part}\`, heard as \`ctx.${part}.on(name, fn)\`:\n\n${sim.map((d) => `- \`${d.name}\`: ${cell(d.about)}${d.takes.length ? ` Gives ${d.takes.map((f) => `\`${f.name}${f.optional ? "?" : ""}\` ${cell(typeOf(f))}`).join(", ")}.` : ""}`).join("\n")}`
          : ""
      }`;
    }).join("\n\n");

  // ---- The formats, from formats.ts -----------------------------------------------------------------
  // ---- The formats, from formats.ts -----------------------------------------------------------------
  function formats() {
    const src = read("src/plugins/formats.ts").split("\n");
    const out = [];
    for (let i = 0; i < src.length; i++) {
      if (!/^export (interface|type) /.test(src[i])) continue;
      let a = i - 1;
      while (a >= 0 && !src[a].startsWith("/**")) a--;
      const doc = src
        .slice(a, i)
        .map((l) => l.replace(/^\/\*\*|^ \*\/|^ \* ?/g, "").trim())
        .filter((l) => l && l !== "@public");
      let b = i;
      if (src[i].endsWith("{")) while (src[b] !== "}") b++;
      else while (!/;\s*$/.test(src[b])) b++;
      const body = src
        .slice(i, b + 1)
        .join("\n")
        .replace(/^export /, "");
      const file = doc[0]?.startsWith("File:")
        ? doc.shift().slice(5).trim()
        : "";
      out.push({
        name: /(?:interface|type) (\w+)/.exec(src[i])[1],
        file,
        doc: doc.join(" "),
        body,
      });
    }
    return out;
  }
  const fmts = formats();
  const htmlFormats = () =>
    fmts
      .map(
        (f) =>
          `<h3 id="format-${f.name}">${esc(f.name)}</h3>${f.file || f.doc ? `<p>${rich(f.file || f.doc)}</p>` : ""}<pre><code>${esc(f.body)}</code></pre>`,
      )
      .join("");
  const mdFormats = () =>
    fmts
      .map(
        (f) =>
          `### ${f.name}\n\n${f.file || f.doc}\n\n\`\`\`ts\n${f.body}\n\`\`\``,
      )
      .join("\n\n");

  return {
    html: {
      nav: nav(),
      first: firstHtml(),
      glance: glanceHtml(),
      reference: referenceHtml(),
      formats: htmlFormats(),
    },
    md: {
      first: firstMd(),
      glance: glanceMd(),
      reference: referenceMd(),
      formats: mdFormats(),
    },
    // The table doesn't say what a news gives, so its types say `any` rather than that it gives nothing.
    types: surf
      .modTypes(typedEntries, lines, apiOf)
      .replaceAll("(info: Record<string, never>)", "(info: any)"),
    summary: `${all.length} entries, ${lines.length} lines in ${PARTS.length} parts, ${fmts.length} formats, api ${API}`,
  };
}

/** `<!--tag-->…<!--/tag-->` of a page, with what is made put between. */
export function within(s, tag, inner) {
  const re = new RegExp(`(<!--${tag}-->)[\\s\\S]*?(<!--/${tag}-->)`);
  if (!re.test(s))
    throw new Error(`the marks <!--${tag}--> and <!--/${tag}--> aren't there`);
  return s.replace(re, (_, a, b) => `${a}\n${inner}\n${b}`);
}
/** A page of the repository with all its blocks put in: `blocks` by the tag of each. */
export const filled = (s, blocks) =>
  Object.entries(blocks).reduce((t, [tag, text]) => within(t, tag, text), s);

// ---- Run alone: what it found; `--freeze N` puts the lines not yet in modSince.json there, at N ----------------
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--freeze");
  if (at > 0) await freeze(Number(process.argv[at + 1]));
  const { summary } = await made();
  console.log(summary);
}
