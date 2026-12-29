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

const root = fileURLToPath(new URL("..", import.meta.url));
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
      // physics.ts: entry(name, about, input, read, group)
      if (
        n.callee.name === "entry" &&
        file.endsWith("physics.ts") &&
        a.length >= 4
      )
        make({
          name: a[0],
          kind: "value",
          group: known(a[4]) && a[4] ? a[4] : "physics",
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

/** A number of the game's, from its own file: the guide can't fall behind it. */
const figure = (name, file = "src/gate/limits.ts") => {
  const n = new RegExp(`const ${name} = ([\\d_]+)`).exec(read(file))?.[1];
  if (!n) throw new Error(`${name} isn't in ${file}`);
  return Number(n.replaceAll("_", "")).toLocaleString("en");
};
/**
 * The guide, for the page and for agents both: a piece is words, code, a list of rows (a table; the first is its head) or a
 * note. Everything shown here works for a mod a player adds.
 */
const GUIDE = [
  {
    id: "can",
    title: "What your mod can do",
    parts: [
      {
        p: "The game brings in Kerbal Space Program mods too: their parts, models, worlds and buildings. A mod made for this game has all of that and code beside it, which a Kerbal mod loses on the way in.",
      },
      {
        table: [
          ["", "Kerbal mod, brought in", "Made for this game"],
          ["Parts, worlds, buildings", "Yes, converted", "Yes, as files"],
          [
            "Crew, suits, paints, scenery, songs",
            "No",
            "Yes, as [files](#files)",
          ],
          [
            "Parts that do something",
            "What the converter knows",
            "Any, with [`behave`](#files)",
          ],
          ["Panels", "No", "[Rows, HTML, pictures](#panels)"],
          [
            "Menus, map tabs, cockpit pages, keys",
            "Cockpit screens only",
            "[All of them](#menus)",
          ],
          ["Hearing what happens", "No", "[About 60 kinds of news](#hooks)"],
          ["Being asked first", "No", "[Before six actions](#hooks)"],
          [
            "Changing the physics, making parts fail",
            "Its own parts only",
            "[Any ship](#hooks)",
          ],
          [
            "Warp drives, and buildings that work for a base",
            "Yes, converted",
            "[Yes, as files](#colony)",
          ],
          ["Things to carry and use", "To carry", "[Both](#carry)"],
          ["Steps for the action buttons", "No", "[Yes](#auto)"],
          ["Flying the ship", "No", "[Every order a pilot has](#ship)"],
          ["Camera shots", "No", "[Yes](#shots)"],
          ["Explosions for show", "No", "[Yes](#blast)"],
          [
            "3D things of its own",
            "On its parts",
            "[On ships and pads](#draw)",
          ],
          ["Keeping data", "No", "[World, settings, ship, base](#keep)"],
          [
            "Working with AI agents",
            "No",
            "[Commands and numbers of its own](#together)",
          ],
          [
            "Doing the work of a mod of ours",
            "No",
            "[Communications, Autopilot and more](#replace)",
          ],
        ],
      },
      {
        p: "Mods players add run in worlds of their own, not in the online world.",
      },
    ],
  },
  {
    id: "panels",
    title: "Panels",
    parts: [
      {
        p: "A panel is data: rows of controls, a box of HTML, a picture, or all three. Give a row an `id`, and using it comes back as `press`.",
      },
      {
        code: `// "can": ["fly"] in plugin.json: it sets the throttle
ctx.mod.on("begin", () => {
  let limit = 50;
  const show = () =>
    ctx.screen.set("panel", {
      panels: [{
        id: "main",
        title: "Throttle guard",
        in: ["flight"], // "flight", "map", "builder"
        rows: [
          { kind: "slider", id: "limit", label: "Limit",
            value: limit, min: 0, max: 100, unit: "%" },
          { kind: "button", id: "now", label: "Set it now" },
        ],
      }],
    });
  ctx.screen.on("press", async ({ id, value }) => {
    if (id === "limit") limit = value;
    if (id === "now") await ctx.ship.throttle({ percent: limit });
    show();
  });
  show();
});`,
      },
      {
        p: "Set it again when what it says changes. Up to 8 panels of 100 rows. The same rows work in a part's menu and in a map tab.",
      },
      {
        table: [
          ["`kind`", "Beside `label`", "`press` gives"],
          ["`info`, `heading`", "`text`, no label", ""],
          ["`value`", "`value`, `level?` 0 to 1 for a bar", ""],
          ["`button`", "`id`, `on?`", "`id`"],
          ["`buttons`", "`items`: up to 12 of `{ id, label, on? }`", "`id`"],
          ["`toggle`", "`id`, `on`", "`id`"],
          [
            "`check`, to tick off: struck through when `on`",
            "`id`, `on`, `note?`, `remove?` (an id)",
            "`id`",
          ],
          [
            "`slider`",
            "`id`, `value`, `min?`, `max?`, `step?`, `unit?`, `done?`, `words?`",
            "`id`, `value`",
          ],
          [
            "`choice`",
            "`id`, `value`, `options`: `{ id, name }`, `about?`",
            "`id`, `value`",
          ],
          [
            "`text`",
            "`id`, `value`, `max`, `hint?`, `clear?`",
            "`id`, `value`",
          ],
          ["`color`", "`id`, `value`", "`id`, `value`"],
        ],
      },
      {
        p: "A slider tells you while it is dragged; with `done: true` only once it is let go. `words` shows text in place of the number: a list, one for each step from `min`. `about` on a choice is a list of lines behind a small question mark.",
      },
      {
        p: "`info` and `value` take a `tone`: `good`, `warn` or `bad`. For HTML, give the panel `html`: plain tags and simple styles stay, scripts go. A `button` in it with an `id` is a `press` too. For a drawing, see [pictures](#draw).",
      },
    ],
  },
  {
    id: "hooks",
    title: "Hooks: hear, change, be asked",
    parts: [
      {
        p: "Nothing in the game is overridden. A mod joins in at named points, in three ways.",
      },
      { h: "Hear it" },
      {
        code: `ctx.ship.on("dock", ({ with: ship }) => ctx.screen.message({ text: "Hello, " + ship }));
ctx.ship.on("touchdown", ({ speed }) => { if (speed < 1) ctx.sound.play({ id: "my-mod.cheer" }); });`,
      },
      { h: "Change it, by holding a value" },
      {
        code: `ctx.physics.set("thrust", { factor: 1.2 });               // needs "physics"
ctx.ship.set("stageLock", { reason: "Not in the tower" }); // needs "physics"
ctx.physics.set("thrust", null);                          // taken back`,
      },
      {
        p: "The game reads the value by itself, so it costs nothing however often it is used. All of them go when the mod is switched off.",
      },
      { h: "Be asked first" },
      {
        code: `ctx.ship.before("launch", ({ crew }) => { // needs "fly"
  if (crew.length > 1) return { refuse: "Solo flights only" };
  // nothing given back: go. Or change who flies: { change: { crew: [...] } }
});`,
      },
      {
        p: "The player reads the reason beside your mod's name. The game waits for your answer, so answer at once: the player sees who is waited for. A mod that is stopped or turned off counts as a yes, as does giving nothing back. The questions: `ctx.ship` has `launch`, `recover`, `dock` and `eva`; `ctx.world` has `hireCrew` and `build`. Only `launch` takes a change; the others go or are refused.",
      },
      { h: "Make a part fail" },
      {
        code: `// an engine goes out, and the player reads why
const engine = ctx.ship.parts.find((p) => p.faults.includes("engine"));
ctx.physics.set("faults", { parts: { [engine.part]: "engine" }, why: "Gremlins" }); // needs "physics"
ctx.physics.set("faults", null); // it works again`,
      },
      {
        p: "Kinds: `engine`, `chute`, `panel`, `generator`, `battery`, `wheel`, `gyro`, `rcs`. The faults fall away when docking or breaking up changes the ship's list of parts. `ctx.ship.parts` has the parts with their numbers, and which faults each can have.",
      },
      { h: "Where to join in" },
      {
        table: [
          ["When", "Hear", "Change", "Be asked"],
          [
            "Launch",
            "`ship`: `launch`, `countdown`, `ignition`, `liftoff`",
            "`physics`, `ship.noControl`",
            "`launch`",
          ],
          ["Staging", "`ship`: `stage`, `burnout`", "`ship.stageLock`", ""],
          ["Docking", "`ship`: `dock`, `undock`", "`ship.dockLock`", "`dock`"],
          [
            "Landing and breaking",
            "`ship`: `touchdown`, `broken`, `tornOff`, `overheat`",
            "`physics`: `landingSpeed`, `stressLimit`, `heatLimit`",
            "",
          ],
          [
            "End of a flight",
            "`ship`: `flightEnded`, `destroyed`",
            "",
            "`recover`",
          ],
          [
            "Crew outside",
            "`ship`: `eva`, `crewActionsFor`",
            "`ship.crewActions`",
            "`eva`",
          ],
          [
            "Things carried",
            "`ship`: `carried`, `itemUsed`, `pickedUp`, `putDown`, `gave`, `got`",
            "",
            "",
          ],
          [
            "Time",
            "`clock`: `warp`, `alarm`",
            "`clock.warpLimit`, `clock.calendar`",
            "",
          ],
          ["Going back", "", "`ship.noRevert`", ""],
          [
            "Parts working",
            "`ship`: `power`, `joints`, `stores`",
            "`physics`: `partRate`, `faults`",
            "",
          ],
          [
            "Action buttons",
            "`ship`: `autoStep`, `autoStepRun`",
            "`ship.autoSteps`",
            "",
          ],
          ["Crew", "`world`: `crew`", "", "`hireCrew`"],
          [
            "Building",
            "`hangar`: `design`, `saved`; `world`: `sites`",
            "`hangar.prices`",
            "`build`",
          ],
          ["Messages", "`screen`: `said`", "`screen.hideMessages`", ""],
        ],
      },
    ],
  },
  {
    id: "menus",
    title: "Menus, keys and the cockpit",
    parts: [
      {
        p: "A row in a part's menu, set as it opens. The rows are a panel's.",
      },
      {
        code: `ctx.ship.on("partMenuFor", ({ index, part }) => {
  if (part.engine)
    ctx.ship.set("partMenu", {
      rows: { [index]: [{ kind: "button", id: "boost", label: "Boost" }] },
    });
});`,
      },
      {
        p: "A tab in the map, a page on the cockpit's screens, and something for a crew member outside to do:",
      },
      {
        code: `ctx.screen.set("mapTabs", { tabs: [{ title: "Survey", rows }] });
ctx.screen.set("cockpitPage", {
  pages: [{
    title: "FUEL",
    rows: [{ label: "Left", value: "82%", level: 0.82 }],
    keys: [{ id: "dump", label: "DUMP" }],
  }],
});
ctx.ship.set("crewActions", { // needs "fly"
  actions: [{ key: "K", id: "scan", label: "Scan the ground", gesture: "kneel" }],
});`,
      },
      {
        p: "All of them come back as `press`, with the `id`. A key of your own:",
      },
      {
        code: `ctx.screen.set("keys", { codes: ["KeyX", "Shift+KeyX"] });
ctx.screen.on("key", ({ code, shift }) => { /* … */ });`,
      },
    ],
  },
  {
    id: "draw",
    title: "Draw: pictures and 3D",
    parts: [
      {
        p: "Draw on a canvas of the mod's own, send the picture by name, then name it in a panel, a cockpit page, a map overlay or on the navball.",
      },
      {
        code: `const c = new OffscreenCanvas(400, 200);
const g = c.getContext("2d");
g.fillStyle = "#ffb347";
g.fillRect(20, 80, 200, 40);
ctx.screen.set("pictures", { images: { chart: c.transferToImageBitmap() } });
ctx.screen.set("panel", {
  panels: [{ id: "chart", title: "Chart", in: ["flight"], picture: "chart", size: [400, 200] }],
});`,
      },
      {
        p: "In 3D, say what should stand there and how it moves. The game does the rest, so nothing is sent each frame. Up to 64 things: a shape, or a model from `models/`.",
      },
      {
        code: `ctx.screen.set("scene", {
  things: [
    { id: "hat", model: "hat.glb", on: "ship", at: { up: 12 } },
    { id: "sign", shape: "box", color: 0xffb347, on: "pad",
      at: { east: 20 }, scale: [4, 2, 0.2], turns: { heading: 0.5 } },
  ],
});`,
      },
      {
        p: "A model can play its own animations, and its named meshes or materials can be changed. It can ride on a part of the ship, or stand at a base while that is within 20 km.",
      },
      {
        code: `ctx.screen.set("scene", {
  things: [
    { id: "fan", model: "fan.glb", on: { part: 2 }, at: { up: 1 },
      plays: { clip: "spin", speed: 2 } },
    { id: "board", model: "board.glb", on: { site: ctx.world.sites[0].id },
      at: { east: 40 }, looks: { face: { picture: "chart", glow: 1 } } },
  ],
});`,
      },
    ],
  },
  {
    id: "shots",
    title: "Camera shots",
    parts: [
      {
        p: "Show the player their ship from outside for a few seconds, then their own view comes back. The camera glides through the points you give.",
      },
      {
        code: `ctx.ship.on("liftoff", () => {
  ctx.screen.shot({
    name: "tower",
    seconds: 6,
    eye: [[60, 2, 25], [60, 30, 40]],  // where the camera is: [ahead, up, side], m from the ship
    look: [[0, 0, 0]],                 // what it looks at: the ship, if left out
    fov: [35, 50],                     // from close to wide
  }).catch(() => {});                  // not now: the player is busy
});`,
      },
      {
        p: '`ahead` is the way the ship travels and `up` is away from the planet. With `from: "ship"` they are its nose and its top, and the camera turns with it.',
      },
      {
        p: "It is shown at once or refused with the reason: money shots are off in the settings, hands are on the controls, a burn the player flies is near, a landing on engines, or 20 seconds haven't passed since the last one. Fast time warp drops for it and comes back.",
      },
    ],
  },
  {
    id: "blast",
    title: "Explosions",
    parts: [
      {
        p: "Set one off for show: say where, how much and what it is. The game does the rest, by the air, the ground and the sea there. It is seen, heard and felt, and trees near it may go over, but it harms no ship, building or person.",
      },
      {
        code: `const here = ctx.ship.figures;
if (here)
  ctx.screen.blast({
    latitude: here.latitude, longitude: here.longitude + 0.05,
    up: 800,         // m over the ground, sea or pad; 0 if left out
    kg: 5000,        // as rocket fuel, 1 to 1000000
    why: "meteor",   // up to 40 characters
  }).catch(() => {}); // too soon, or nobody would see it`,
      },
      {
        p: "In flight only, up to 15 km from the ship, 6 a minute, and 3 seconds after the last one of any mod. It is refused, with the reason, while the game is paused, on a world with no ground, and for 20 seconds after a real ship goes up near by: there is one fireball at a time. A refused one doesn't count.",
      },
      {
        p: "Harm comes only from parts that go up. In a part's file, `bursts` says how hard the propellant and thruster fuel in it go off: `0.5` half as hard, `3` three times, the most there is, and `0` never. `explosive` adds kg of its own, whatever is in the part.",
      },
    ],
  },
  {
    id: "carry",
    title: "Things to carry, and the crew",
    parts: [
      {
        p: "A file makes a thing. Players pack it in the builder's Cargo tab, and carry, hand over and put it down like the game's own. With `use`, it gets a button.",
      },
      {
        json: `// items/snack.json
{
  "name": "Snack",
  "desc": "Keeps a crew cheerful.",
  "mass": 0.3,
  "volume": 0.4,
  "stack": 6,
  "shape": "box",
  "color": "#e8641f",
  "use": { "label": "Eat", "spends": true }
}`,
      },
      {
        code: `ctx.ship.on("itemUsed", ({ id, who }) => {
  if (id === \`\${ctx.mod.id}.snack\`) ctx.screen.message({ text: who + " had a snack" });
});
await ctx.ship.giveItem({ item: \`\${ctx.mod.id}.snack\`, to: "Ada", count: 2 }); // needs "build"`,
      },
      {
        p: "`ctx.ship.carried` says who and which locker has what. A person takes things of up to 5 liters. Where progress is earned, a mod gives only things of its own. `ctx.world.crew` has everybody hired, and where and how they are.",
      },
    ],
  },
  {
    id: "colony",
    title: "Warp drives and colonies",
    parts: [
      {
        p: "Both are files, without code. This makes a part a warp drive, in its `modules`:",
      },
      {
        code: `"modules": { "warp": { "speed": 2e8, "watts": 50000 } }`,
      },
      {
        p: "Its field carries the ship the way the part's top points, in space only. The throttle sets how fast, up to `speed` in m/s; `watts` is what that takes. The ship keeps the speed it had, so it comes out on the orbit it went in with, somewhere else. Near a planet the field is slower.",
      },
      {
        p: "A building joins in at the base it stands at. This one is `buildings/refinery.json`:",
      },
      {
        code: `{
  "name": "Refinery",
  "about": "Makes propellant, and has beds for two.",
  "half": [8, 8],
  "solids": [[-5, 5, 0, 4, -5, 5]],
  "roofs": [],
  "model": "refinery.glb",
  "at": [0, 0, 0],
  "works": { "makes": "propellant", "rate": 100 },
  "use": 20000,
  "homes": 2,
  "tank": 5000,
  "power": { "sun": 0, "steady": 25000, "store": 10000 }
}`,
      },
      {
        p: "`works` makes `material` or `propellant`, at so many kg an hour on rich ground, with power and people enough. `use` is what it takes, W. `homes` is how many people can live in it, `tank` how many kg of propellant it keeps for the base, and `power` what it gives the base. Leave out what it doesn't do.",
      },
    ],
  },
  {
    id: "auto",
    title: "Steps for the action buttons",
    parts: [
      {
        p: "A step of yours shows in the builder's Auto tab beside what a part does. The player puts it on a button; when it runs, your mod hears `autoStepRun`.",
      },
      {
        code: `ctx.ship.set("autoSteps", { // needs "fly"
  steps: [{ id: "horn", label: "Horn", value: { min: 1, max: 10, start: 3, unit: "s" } }],
});
ctx.ship.on("autoStepRun", ({ id, value }) => { if (id === "horn") blow(value); });`,
      },
      {
        p: "Up to 20 steps. A saved ship keeps them; without the mod they are passed over.",
      },
    ],
  },
  {
    id: "keep",
    title: "Keep data",
    parts: [
      {
        code: `ctx.kept.world.visits = 3;       // with this world
ctx.kept.settings.loud = true;   // in every world
ctx.kept.save();

await ctx.kept.keepOn({ ship: "Kestrel" }, { refits: 2 }); // with one ship, or { base: name }
const it = await ctx.kept.on({ ship: "Kestrel" });`,
      },
      {
        p: "Plain data only. Read it from `begin` on. No mod sees another's.",
      },
    ],
  },
  {
    id: "together",
    title: "Work with AI agents",
    parts: [
      {
        p: "A player can let an AI agent fly. It finds a command of your mod's in its list of tools, by its description.",
      },
      {
        code: `ctx.mod.command("forecast", ({ hours }) => ({ wind: 4 * hours }), {
  description: "The wind ahead, m/s",
  input: { hours: { type: "number", min: 0, max: 24 } },
  readOnly: true,
});`,
      },
      {
        p: "It is called `<your mod's id>.forecast`. Give back words or data, or throw to refuse. Mods players add can't call each other.",
      },
    ],
  },
  {
    id: "runs",
    title: "How mods run",
    parts: [
      {
        p: "Your `ui.js` runs in a web worker of its own, and that worker lives in a hidden, sandboxed page. The game runs in the page the player sees, and the flight itself in a worker of the game's. So a slow mod slows only itself: the picture and the physics go on.",
      },
      {
        table: [
          ["Where", "What runs there"],
          ["The player's page", "The game, its picture, and the gate"],
          ["A worker of the game's", "The physics of the flight"],
          [
            "A sandboxed page and worker for each mod",
            "Your `ui.js`, with `ctx`",
          ],
        ],
      },
      { h: "Messages, once a frame" },
      {
        p: "`ctx` is a thin layer over messages. What you ask, hold and listen for in one frame (16 ms) goes over in one message, and answers and news come back the same way. That is why an ask is `await`ed, and why a read is the last copy the game sent. Figures of the flight come 4 times a second. For a place at an exact moment, `ctx.world.positionAt` works it out in your worker, with no message.",
      },
      { h: "The gate" },
      {
        p: "Every message goes through one gate, the same for our mods, yours and AI agents. It checks that the thing exists, that your mod listed the permission in `can`, that the data has the right shape, and that it isn't too often. A refusal comes back with its reason, and nothing half done.",
      },
      { h: "What the worker has, and hasn't" },
      {
        table: [
          ["It has", "It hasn't"],
          ["Plain JavaScript, one file", "`import`, `eval`, other scripts"],
          [
            "`setTimeout`, `setInterval`, promises",
            "The page: no `document`, no `window`",
          ],
          [
            "`OffscreenCanvas`, to draw pictures for panels",
            "The network: no `fetch`, no sockets",
          ],
          [
            "`ctx.kept`, to keep data",
            "`localStorage`, cookies, the player's login",
          ],
        ],
      },
      { h: "Limits" },
      {
        p: `Generous on purpose: twice what our own autopilot uses at its busiest. Over one, the extra is refused or left out. It doesn't stop your mod, but the player is told if it goes on.`,
      },
      {
        table: [
          ["What", "How much"],
          [
            "Asks and holds",
            `${figure("BUDGET")} a second, ${figure("BURST")} at once after a quiet second`,
          ],
          ["Asks still waiting for an answer", figure("WAITING")],
          ["News", `${figure("NEWS")} a second`],
          ["Ships and bases saved", `${figure("BUILDS")} a minute`],
          [
            "One message",
            `${figure("MOST_ITEMS", "src/gate/walled.ts")} things, 2 MB, and 20 MB of pictures`,
          ],
        ],
      },
      { h: "Start and stop" },
      {
        p: "It starts when the player comes to a place in `runs`, and stops when they leave for one that isn't. When it stops, everything it held goes back to the game's own: controls, physics, panels, 3D things. Only what you kept stays. The last thing it hears is `ctx.mod.on(\"end\", …)`.",
      },
      {
        p: "Parts, planets and the other files aren't code, and don't run here. The game reads them as it loads. `behave` in a part runs in the physics itself, at every step, which a worker beside it couldn't.",
      },
    ],
  },
  {
    id: "edit",
    title: "Edit and see it at once",
    parts: [
      {
        p: "The game can watch the mod you work on. Save a file, and a second later the change is in the game, in the middle of a flight too.",
      },
      {
        table: [
          ["Browser", "How"],
          [
            "Chrome or Edge",
            "**Menu, Mods, Folder**: pick your mod's folder. On Windows, then switch on **Watch for changes** in the mod's menu and pick it once more",
          ],
          [
            "Safari, Firefox and any other",
            "Serve the folder on your computer, with `Access-Control-Allow-Origin: *`, and add its address, such as `http://localhost:8000/my-mod/`",
          ],
        ],
      },
      {
        table: [
          ["You save", "What happens"],
          ["`ui.js`", "The new code runs at once. What your mod kept stays"],
          [
            "A part, a model, `plugin.json`, anything else",
            "It is kept, and is there when you reload the game",
          ],
          [
            "A mistake",
            "The last good copy goes on, and you are told what is wrong",
          ],
        ],
      },
      {
        p: "You are asked whether its code may run when you add it, and again only if `can` or `replaces` ask for more. To stop, switch off **Watch for changes** in the mod's menu.",
      },
      { h: "TypeScript, and more than one file", id: "bundle" },
      {
        p: "A mod's code is one plain script, `ui.js`. To write it as several files, or in TypeScript, bundle them into that one. With this running, each save is in the game too:",
      },
      {
        code: `npx esbuild src/main.ts --bundle --format=iife --outfile=ui.js --watch`,
      },
      {
        p: "For types, put `/modding/mod.d.ts` beside your code. Leave the script readable (no `--minify`): the line of an error is a line in `ui.js`. Our Autopilot is made this way, from eight files or so: [plugins/autopilot](https://github.com/caseys/spacekase/tree/main/plugins/autopilot).",
      },
    ],
  },
  {
    id: "errors",
    title: "When your code fails",
    parts: [
      {
        p: "Turn on **Mod development details** in **Settings, Development**. Your mod's menu in the Mods list then shows each error: the message, the line in `ui.js`, what it was handling, and how often. The browser's console has them too.",
      },
      {
        table: [
          ["What happens", "What the game does"],
          [
            "An error in something you listen to, or in a timer",
            "Your mod goes on",
          ],
          [
            "An error in `begin`, or errors in 5 of 10 seconds",
            "It is started again. The third time in five minutes it is stopped, and the player is told",
          ],
          ["No answer for 10 seconds, such as an endless loop", "The same"],
          ["`ui.js` can't run to its end once", "It is stopped at once"],
          [
            "One message of over 10 MB of words, or a flood of them",
            "It is stopped at once",
          ],
        ],
      },
      {
        p: "A read is `undefined` until the game has told it. Check for that first: it is the most common error.",
      },
    ],
  },
  {
    id: "safe",
    title: "How players are kept safe",
    parts: [
      {
        p: "A player should be able to try any mod without fearing for their account, their computer or their other worlds. So the code of a mod a player adds gets no more than it needs, on our list or not. This is what we do about it, and what it means for your mod.",
      },
      { h: "Walled off" },
      {
        table: [
          ["What we do", "What it means for your mod"],
          [
            "Your code runs in a worker of its own, in a sandboxed page that counts as another site",
            "It can't reach the game's page, its memory, cookies or storage, or another mod",
          ],
          [
            "That page has a rule that allows no network at all",
            "Bring everything in `files`. Nothing can be fetched, sent or loaded later",
          ],
          [
            "All it can do is send messages, and every one goes through [the gate](#runs)",
            "If it isn't in [the reference](#reference), it can't be done",
          ],
          [
            "What a mod has no use for is taken out of its worker: more workers, `postMessage`, and all that uses a network",
            "Work in the one worker you have, and talk through `ctx`",
          ],
          [
            "None of your code runs in the physics or on the player's page",
            "Say what holds with a value; the game does the work",
          ],
        ],
      },
      { h: "Away from accounts" },
      {
        table: [
          ["What we do", "What it means for your mod"],
          [
            "Worlds of one's own and the online game are at two web addresses, which a browser keeps apart",
            "Where your code runs, there is no login to find",
          ],
          [
            "Mods with code don't run in the online world, or while visiting somebody",
            "Don't plan on it. Another player never runs your code because you do",
          ],
        ],
      },
      { h: "Only what the player allowed" },
      {
        table: [
          ["What we do", "What it means for your mod"],
          [
            "Looking, showing and keeping its own data are free. `fly`, `physics`, `build`, `delete` and `files` have to be listed in `can`",
            "List only what you use: the player reads it, in words, before your code runs",
          ],
          [
            "The player is asked before code runs, and again if a new version wants more or its code has changed. Not for a mod on our list: we have read that one",
            "Keep `ui.js` readable: the player can look at the new one. An update of data only asks nothing",
          ],
          [
            "Deleting or replacing a ship is put to the player each time. No answer is Keep",
            "Expect a no, and go on",
          ],
          [
            "A mod keeps data under its own id, and can't read another's",
            "Up to 256 KB for the world, 256 KB of settings, and 16 KB on a ship or a base",
          ],
        ],
      },
      { h: "Nothing gets stuck" },
      {
        p: "Messages are gathered on both sides and go over once a frame, so a slow mod slows only itself. [Limits](#runs) hold for each mod by itself. One that stops answering or keeps failing is started again, and [stopped](#errors) the third time; one that floods the game is stopped at once, and everything it held goes back to the game's own. A question such as `before(\"launch\")` waits a quarter of a second in all: no answer is yes, and after three misses in a row your mod isn't asked again until it restarts.",
      },
      {
        p: "The player can switch a mod off in the middle of a flight, and `?mods=off` at the end of the address starts the game without any.",
      },
      { h: "Checked on the way in" },
      {
        table: [
          ["What we do", "What it means for your mod"],
          [
            "Only known kinds of file, in known folders, up to a size",
            "Anything else in `files` keeps the mod out, with the reason",
          ],
          [
            "Fetched once over `https`, without cookies or where the player came from, and kept",
            "Your site can't follow players, or change a mod under them",
          ],
          [
            "A model must hold its own textures",
            "Export `.glb` with everything inside",
          ],
          [
            "Pictures and models are measured before they are opened. One that is too big is left out, with what uses it, and the mod's menu says why",
            "A picture: up to 8192 by 8192 pixels. A model: up to 2 million points, 256 MB of shapes once unpacked, and 134 million pixels of pictures",
          ],
          [
            "A zip's files are counted as they are unpacked",
            "Up to 128 MB a file, 16 MB of JSON and code, 512 MB in all",
          ],
          [
            "Your HTML is taken apart and built again from a short list of tags and styles, and your names lose what could be read as a tag",
            "No scripts, links, images or forms in it. Use rows for controls, and `picture` for pictures",
          ],
          [
            "Your panels say your mod's name, and AI agents are told that your commands' descriptions are yours",
            "Describe what a command does. Don't put orders to the agent in it",
          ],
          [
            "A file you hand the player is plain text or data: `txt`, `csv`, `tsv`, `json`, `md` or `log`",
            "Any other name gets `.txt`",
          ],
          [
            "Pictures your code sends are measured before they are opened",
            "Up to 16, each up to 2048 by 2048",
          ],
        ],
      },
      { h: "Our list" },
      {
        table: [
          ["What we do", "What it means for your mod"],
          [
            "We read a mod before it is listed, at a tag in a public GitHub repo",
            "Keep `ui.js` readable, and say in `can` what it does",
          ],
          [
            "The list holds a fingerprint of the files we read",
            "A tag that was moved or edited won't install. Make a new one",
          ],
          [
            "An id belongs to the repo that has it listed, also after the mod was taken off",
            "Nobody else can put theirs over yours",
          ],
          [
            "We compare a new version with the one that is listed",
            "Small updates are read sooner",
          ],
          [
            "A mod, or one old version of it, can be taken off the list, with a reason",
            "It is switched off for players who have it, and they are told why",
          ],
        ],
      },
      { h: "What gets a mod refused", id: "refused" },
      {
        table: [
          ["We refuse a mod that", "So"],
          [
            "Has code we can't read: minified, scrambled, or put together from text as it runs",
            "Send `ui.js` as you would show it to somebody",
          ],
          [
            "Asks in `can` for more than it uses",
            "Leave out what you don't need",
          ],
          [
            "Does something its description doesn't say",
            "Say what it changes, and what it deletes",
          ],
          [
            "Tries to get out of its wall, to reach a network or an account, or to slow the game on purpose",
            "If you found a way, [tell us](#safe) instead",
          ],
          [
            "Passes for the game, for us or for another mod, or asks players for passwords, money or personal data",
            "Use a name and an id of your own",
          ],
          [
            "Tells AI agents to do things the player didn't ask for",
            "Describe your commands, nothing more",
          ],
          [
            "Breaks the player's ships or worlds without asking",
            "Ask first, and leave a way back",
          ],
          [
            "Has work of others without their permission, or files taken from KSP",
            "Name whose it is, and its license",
          ],
          ["Is hateful, sexual, or meant to hurt somebody", ""],
          [
            "Doesn't load, or doesn't do what it says",
            "Try it from its tag before you send it in",
          ],
        ],
      },
      {
        p: "The reason shows under Submit your mod. Put it right, make a new tag, and send that in. A listed mod that turns out to do any of this is taken off.",
      },
      {
        p: "A player can report a mod from its menu in the Mods list. That is a letter to us, with your mod's id and version.",
      },
      { h: "Found a way around?" },
      {
        p: `Please tell us before you tell others: ${JSON.parse(read("game.json")).policies.contact}. Say what your mod did, and in which browser. A small mod that shows it helps most.`,
      },
    ],
  },
  {
    id: "replace",
    title: "Replace a mod of ours",
    parts: [
      {
        p: "Some of the game is mods of ours, and yours can do their work another way. Name one in `replaces`, and its code stands still while yours is on.",
      },
      {
        json: `{
  "id": "my-signal",
  "name": "My signal",
  "version": "1.0.0",
  "api": 7,
  "needs": ["comms"],
  "replaces": ["comms"],
  "runs": ["flight", "map"],
  "files": ["ui.js"]
}`,
      },
      {
        p: "Only the code stops. The parts, models and other files of the mod you replace stay, so ships that have them still fly. Name it in `needs` too if you use its parts.",
      },
      {
        p: "If yours is turned off, or fails, ours goes on from there. In the online world ours always runs. Two mods can't replace the same one: the second isn't loaded, and the Mods list says why.",
      },
      {
        table: [
          ["Mod", "`replaces`", "Can be replaced"],
          ["Communications", "`comms`", "Yes: [all it does](#replace)"],
          [
            "Autopilot",
            "`autopilot`",
            "Yes: [all it does](#replace-autopilot)",
          ],
          [
            "Living off the land",
            "`isru`",
            "Its survey, map and menus: [all it does](#replace-isru). The drills and plants are parts",
          ],
          [
            "A hand when stuck",
            "`stuck`",
            "Yes: it only talks, with `ctx.screen.narrate`",
          ],
          [
            "Reach, Flight recorder, Reminders",
            "`reach`, `recorder`, `reminders`",
            "Yes: a panel each. Theirs is [below](#samples)",
          ],
          [
            "Snacks, Gremlins, Iron flight",
            "`snacks`, `gremlins`, `iron`",
            "Yes, though a player can also leave them off",
          ],
          ["AI pilot, Holidays", "", "No: yours and ours would both run"],
          ["A mod a player added", "its id", "Yes, if it has code"],
        ],
      },
      { h: "Communications" },
      {
        p: "It decides whether the ship flown hears the ground. This is everything it gives the game. What you leave out is simply not there.",
      },
      {
        table: [
          ["What", "Line", "What the game does with it"],
          [
            "No signal",
            '[`ctx.ship.set("blackout", { length })`](#ship-blackout)',
            "A ship with nobody aboard takes no orders; a crew flies on, and only Capcom is silent. `length`: s until the signal is back, if you know. `null`: there is a signal",
          ],
          [
            "SIGNAL",
            '[`ctx.screen.set("readings", { rows })`](#screen-readings)',
            "A row beside the staging panel",
          ],
          [
            "The links",
            '[`ctx.screen.set("mapLines", { lines })`](#screen-mapLines)',
            "Lines on the map",
          ],
          [
            "Capcom",
            '[`ctx.screen.message({ text, from: "Capcom" })`](#screen-message)',
            "Signal lost, signal back",
          ],
          [
            "Antennas that open by themselves",
            "[`ctx.ship.usePart(…)`](#ship-usePart)",
            "After a minute cut off. Needs `fly` in `can`",
          ],
          [
            "`signal`, `forecast`",
            "[`ctx.mod.command(…)`](#together)",
            "For AI agents: the strength in %, and when it comes and goes",
          ],
        ],
      },
      {
        p: "And what it works from:",
      },
      {
        table: [
          ["What", "Line"],
          [
            "Ships, with their parts and power",
            "`ctx.world.ships`: `flying`, `crewed`, `powered`, `parts`",
          ],
          [
            "An antenna on a part",
            '`part.modules["comms.antenna"]`: `range` in m, and `gate`, the module that opens it (`deploy` if left out)',
          ],
          [
            "Is it open?",
            "`part.state[gate].at`: 0 folded, 1 open. No such state: it doesn't fold",
          ],
          ["Planets, moons and bases", "`ctx.world.bodies`, `ctx.world.sites`"],
          [
            "Where any of them is, at any time",
            "`ctx.world.positionAt(thing, time)`",
          ],
        ],
      },
      {
        p: 'Every capsule and probe core has an antenna of 16,000 km built in. A part of your own gets one with `"modules": { "comms.antenna": { "range": 50000000 } }`.',
      },
      {
        p: "This one is whole: a signal wherever the best open antenna reaches Tellus, without relays. It is `replace-starter` in the [example mods](#share).",
      },
      { file: "public/modding/replace-starter/ui.js" },
      { h: "Autopilot", id: "replace-autopilot" },
      {
        p: "Ours runs the way yours does: in a worker, behind the same gate, with the same limits and only the lines on this page. So yours can do all of this.",
      },
      {
        table: [
          ["What", "Line"],
          [
            "Its tab on the map: the modes, their settings, Go and Stop",
            '[`ctx.screen.set("mapTabs", { tabs })`](#screen-mapTabs)',
          ],
          [
            "Steering, held until let go",
            '[`ctx.ship.set("control", …)`](#ship-control), or one turn with `ctx.ship.pointNose`',
          ],
          [
            "Throttle and stages",
            "`ctx.ship.throttle`, `ctx.ship.stage`, and `autoStage` for stages by themselves",
          ],
          [
            "Burns",
            "`ctx.ship.planBurn`, `planCircularize`, `planToTarget`, `planTransfer`, then `autoBurn`; `burnDone` tells when",
          ],
          [
            "Waiting",
            '`ctx.clock.warpTo`, and `ctx.clock.waitUntil({ until: ["burnout"], seconds: 15 })`. When none of them came in time it throws "Not yet…": look, and wait again',
          ],
          [
            "How the ship is, right now",
            "`await ctx.ship.flightState()`. `null`: no ship is flown. An order takes about a third of a second to show in it",
          ],
          [
            "How the ship is, a few times a second",
            "`ctx.ship.figures`: the same fields, for a tab or a panel",
          ],
          [
            "For working out a way",
            "`position`, `velocity` and `world_time` in the state, and `ctx.world.bodies`, `ctx.world.ships`, `ctx.world.positionAt`, all in the same axes",
          ],
          [
            "When to stage",
            "`next_drops_spent` and `engines_fueled` in the state",
          ],
          [
            "The sign at the top of the view",
            '[`ctx.screen.set("sign", { text, id })`](#screen-sign): what it is doing. A press comes back as `press` with the `id`, and ours lets go of the ship',
          ],
          [
            "The player takes the ship back",
            '`ctx.screen.on("key", …)`: any flight key stops ours',
          ],
          [
            "Commands `to_orbit` and `fly`, and the number `on`",
            '`ctx.mod.command`, and [`ctx.mod.set("numbers", …)`](#mod-numbers), so an agent can wait until it is done',
          ],
        ],
      },
      {
        p: "What flies the ship needs `fly` in `can`. This is the heart of ours: give an order, look, wait.",
      },
      {
        code: `// round off the orbit at its highest point, then tell the player
async function roundOff() {
  let s = await ctx.ship.flightState();
  if (!s || s.situation !== "coasting") return;
  ctx.screen.set("sign", { text: "Rounding the orbit · Stop", id: "stop" });
  try {
    await ctx.ship.planCircularize({ at: "apoapsis" });
    await ctx.ship.autoBurn({ on: true });
    await ctx.clock.warpTo({ what: "burn" });
    do {
      await ctx.clock.waitUntil({ until: ["burnDone"], seconds: 3 }).catch(() => {});
      s = await ctx.ship.flightState();
    } while (s && s.burns > 0 && s.auto_burn);
    ctx.screen.message({ text: s && !s.burns ? "In a round orbit" : "Stopped" });
  } finally {
    ctx.screen.set("sign", null);
  }
}
ctx.screen.on("press", ({ id }) => {
  if (id === "stop") ctx.ship.autoBurn({ on: false });
});`,
      },
      { h: "Living off the land", id: "replace-isru" },
      {
        table: [
          ["What", "Line"],
          [
            "The ore map",
            '`ctx.screen.on("mapOverlayFor", …)`, answered with [`mapOverlay`](#screen-mapOverlay)',
          ],
          [
            "What a lab finds in the ground",
            '`ctx.world.on("soilFor", …)`, answered with [`soil`](#world-soil)',
          ],
          [
            "Rows in the menus of drills and tanks",
            '`ctx.ship.on("partMenuFor", …)`, answered with `partMenu`',
          ],
          [
            "Scanning by hand",
            '`ctx.ship.on("crewActionsFor", …)`, answered with `crewActions`',
          ],
          ["The ORE MAP page in a cockpit", "`cockpitPage`"],
          ["The ore aboard", "`readings`, and `numbers` for agents"],
        ],
      },
      {
        p: "How a drill or a plant works is in its part, not in this code, and runs in the physics. To change that, change the parts: a file in `changes/` can take our module off and put a `converter` or a `behave` in its place.",
      },
      {
        json: `// changes/drills.json
[{
  "for": { "modules": { "isru.drill": true } },
  "change": { "modules": {
    "isru.drill": null,
    "converter": {
      "where": "ground",
      "recipes": [{ "id": "dig", "name": "Dig up material", "rates": { "material": 20 }, "power": 500 }]
    }
  } }
}]`,
      },
      {
        p: "Our drills dig up what this says is in the ground. If yours still uses them, start from it, so that your map is right:",
      },
      { file: "plugins/isru/deposits.ts", open: "Where our ore is" },
    ],
  },
  {
    id: "samples",
    title: "Samples from the game",
    parts: [
      {
        p: "These mods of ours are in the game, and written with the same `ctx` as yours. Copy what you like. A copy needs an `id` of its own, and `files` in its `plugin.json`.",
      },
      ...[
        ["reach", "A panel in the builder that follows the design"],
        ["recorder", "A graph drawn as a picture, and a file to download"],
        [
          "reminders",
          "A list the player types in, kept with the world, and alarms",
        ],
        ["snacks", "Things to carry, and who eats them"],
        ["gremlins", "Parts that fail"],
        ["iron", "Limits, locks and prices"],
      ].map(([id, what]) => ({ file: `plugins/${id}/ui.js`, open: what })),
    ],
  },
];
/** A file shown whole: its code, and for one that is folded, whose it is. */
const fileOf = (x) => ({
  code: read(x.file).trim(),
  name: x.open
    ? JSON.parse(read(x.file.replace(/[^/]+$/, "plugin.json"))).name
    : "",
});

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
        "A command of the mod's own, as `<id>.<name>`: an AI agent finds it among its tools. A mod a player adds can't call another's. Gives back a function that takes it away.",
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
              : {
                  number: "numbers",
                  string: "strings",
                  object: "objects",
                  array: "points",
                }[f.items.type]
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

  /** The code of a mod of ours, all its files as one text. */
  const codes = new Map();
  function codeOf(mod) {
    if (!codes.has(mod)) {
      const dir = `plugins/${mod}`;
      codes.set(
        mod,
        existsSync(root + dir)
          ? readdirSync(root + dir)
              .filter((f) => /\.[jt]s$/.test(f))
              .map((f) => read(`${dir}/${f}`))
              .join("\n")
          : null,
      );
    }
    return codes.get(mod);
  }
  /** An example of a line: its code, and the mod of ours it is from if that mod does use it. */
  function exampleOf(l) {
    const m = /^([\s\S]*?)\s+\(([a-z][\w-]*)\)$/.exec(l.example);
    const from = m && codeOf(m[2]);
    const mod =
      from && [l.name, l.gate].some((n) => n && from.includes(n)) ? m[2] : "";
    return {
      code: (from != null ? m[1] : l.example).replace(/ ;$/, ";"),
      mod,
    };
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
    `<b>Start</b><a href="#first">Your first mod</a><b>Learn</b><a href="#can">What it can do</a><a href="#glance">At a glance</a>${GUIDE.slice(
      1,
    )
      .map((g) => `<a href="#${g.id}">${esc(g.title.split(":")[0])}</a>`)
      .join(
        "",
      )}<a href="#reference">Every line</a><b>Parts</b>${PARTS.map(([p]) => `<a href="#${p}"><code>ctx.${p}</code></a>`).join("")}<b>More</b><a href="#files">Files without code</a><a href="#formats">File formats</a><a href="#share">Share a mod</a>`;

  const firstHtml = () =>
    `<ol class="steps"><li><h3>Make a folder</h3><p>Anywhere. Its name is the mod's id.</p><pre class="tree"><code>${FIRST.id}/\n  plugin.json\n  ui.js</code></pre></li><li><h3>Say what it is</h3><span class="file">plugin.json</span><pre><code>${jsonLit(FIRST.json(API))}</code></pre><p>The <code>api</code> is the game's own number, <b>${API}</b> now. It only grows, and a mod made for an older number keeps working.</p></li><li><h3>Write about ten lines</h3><span class="file">ui.js</span><pre><code>${lit(FIRST.code)}</code></pre><p>No <code>import</code>, no <code>export</code>: the file runs as it is, with <code>ctx</code> in reach.</p></li><li><h3>Add it in the game</h3><p>Open <b>Menu, Mods</b>, press <b>Folder</b> and pick the folder. It runs at once. Fly, and launch. (<a href="#edit">Later changes</a> can come in as you save.)</p><div class="done">You should see <code>Launch number 1</code>. Reload the game and launch again: <code>2</code>.</div></li></ol>`;
  /** The guide's words: `code`, **bold** and [links](#within). */
  const words = (t) =>
    rich(t).replace(/\[([^\]]+)\]\((#[\w-]+)\)/g, '<a href="$2">$1</a>');
  const guideHtml = (list) =>
    list
      .map(
        (g) =>
          `<section id="${g.id}"><h2><small>Learn</small>${esc(g.title)}</h2>${g.parts
            .map((x) =>
              x.file
                ? x.open
                  ? `<details><summary><b>${esc(fileOf(x).name)}</b> ${esc(x.open)}</summary><pre><code>${lit(fileOf(x).code)}</code></pre></details>`
                  : `<pre><code>${lit(fileOf(x).code)}</code></pre>`
                : (x.code ?? x.json)
                  ? `<pre><code>${x.code ? lit(x.code) : jsonLit(x.json)}</code></pre>`
                  : x.h
                    ? `<h3${x.id ? ` id="${x.id}"` : ""}>${esc(x.h)}</h3>`
                    : x.table
                      ? `<div class="table"><table class="files">${x.table
                          .map(
                            (r, i) =>
                              `<tr>${r.map((c) => (i ? `<td>${words(c)}</td>` : `<th>${words(c)}</th>`)).join("")}</tr>`,
                          )
                          .join("")}</table></div>`
                      : `<p>${words(x.p)}</p>`,
            )
            .join("")}</section>`,
      )
      .join("");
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
  const guideMd = () =>
    GUIDE.map(
      (g) =>
        `## ${g.title}\n\n${g.parts
          .map((x) =>
            x.file
              ? `${x.open ? `### ${fileOf(x).name}\n\n${x.open}.\n\n` : ""}\`\`\`js\n${fileOf(x).code}\n\`\`\``
              : (x.code ?? x.json)
                ? `\`\`\`${x.code ? "js" : "json"}\n${x.code ?? x.json}\n\`\`\``
                : x.h
                  ? `### ${x.h}`
                  : x.table
                    ? x.table
                        .map(
                          (r, i) =>
                            `| ${r.map((c) => plainLinks(c).replace(/\|/g, "\\|")).join(" | ")} |${i ? "" : `\n|${" --- |".repeat(r.length)}`}`,
                        )
                        .join("\n")
                    : plainLinks(x.p),
          )
          .join("\n\n")}`,
    ).join("\n\n");
  /** (The page's own anchors aren't in the Markdown.) */
  const plainLinks = (t) => t.replace(/\[([^\]]+)\]\(#[\w-]+\)/g, "$1");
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
  function formats(file = "src/plugins/formats.ts", only) {
    const src = read(file).split("\n");
    const out = [];
    for (let i = 0; i < src.length; i++) {
      const named = /^export (?:interface|type) (\w+)/.exec(src[i]);
      if (!named || (only && named[1] !== only)) continue;
      let a = i - 1;
      while (a >= 0 && !src[a].startsWith("/**")) a--;
      const doc = src
        .slice(a, i)
        .map((l) => l.replace(/^\/\*\*|^ \*\/|^ \* ?/g, "").trim())
        .filter((l) => l && l !== "@public" && !l.startsWith("//"));
      let b = i;
      if (src[i].endsWith("{")) while (!/^\};?$/.test(src[b])) b++;
      else while (!/;\s*$/.test(src[b])) b++;
      const body = src
        .slice(i, b + 1)
        .join("\n")
        .replace(/^export /, "");
      const file = doc[0]?.startsWith("File:")
        ? doc.shift().slice(5).trim()
        : "";
      out.push({
        name: named[1],
        file,
        doc: doc.join(" "),
        body,
      });
    }
    return out;
  }
  const fmts = [
    ...formats(),
    // What `ctx.ship.figures` holds.
    ...formats("src/plugins/api.ts", "FlightState"),
  ];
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
      can: guideHtml(GUIDE.slice(0, 1)),
      guide: guideHtml(GUIDE.slice(1)),
      glance: glanceHtml(),
      reference: referenceHtml(),
      formats: htmlFormats(),
    },
    md: {
      first: firstMd(),
      guide: guideMd(),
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
