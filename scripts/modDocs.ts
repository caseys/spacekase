/**
 * The /modding page, made from the code as the game is built, so it can't fall behind: the guide is plugins/README.md,
 * the reference is the doc comments of src/plugins/api.ts (and what they name), plugin.json's fields are its schema.
 * Only what those files use is understood: a small Markdown, and Prettier-formatted TypeScript.
 */

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[`*]/g, "")
    .replace(/[^\w]+/g, "-")
    .replace(/^-|-$/g, "");

// ---- Markdown ---------------------------------------------------------------------------------
function inline(s: string): string {
  const codes: string[] = [];
  let t = s.replace(/`([^`]+)`/g, (_, c: string) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `\uE000${codes.length - 1}\uE000`;
  });
  t = esc(t)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<i>$2</i>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, href: string) =>
      /^(https?:|\/|#|mailto:)/.test(href)
        ? `<a href="${href}">${text}</a>`
        : text,
    );
  return t.replace(/\uE000(\d+)\uE000/g, (_, i: string) => codes[+i]);
}
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => inline(c.trim().replace(/\\\|/g, "|")));

/** A part of the guide (`# Title`), and its sections (`## Title`), by id and title. */
export interface Part {
  id: string;
  title: string;
  sections: [string, string][];
}
/** The guide's sections, each a <section> with the id of its heading. The first `#` is the page's own title, left out; the others begin parts. */
export function markdown(md: string): { html: string; parts: Part[] } {
  const lines = md.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  const parts: Part[] = [];
  let titled = false;
  let para: string[] = [];
  let open = false;
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("```")) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !lines[i].startsWith("```"))
        body.push(lines[i]);
      out.push(`<pre><code>${esc(body.join("\n"))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) {
      flush();
      const level = h[1].length;
      const id = slug(h[2]);
      if (level === 1) {
        if (!titled) {
          titled = true; // the page has its own title
          continue;
        }
        if (open) out.push("</section>");
        open = false;
        parts.push({ id, title: h[2], sections: [] });
        out.push(`<h2 class="part" id="${id}">${inline(h[2])}</h2>`);
        continue;
      }
      if (level === 2) {
        if (open) out.push("</section>");
        out.push(`<section id="${id}">`);
        open = true;
        parts.at(-1)?.sections.push([id, h[2].replace(/[`*]/g, "")]);
      }
      out.push(`<h${level} id="${id}">${inline(h[2])}</h${level}>`);
      continue;
    }
    if (/^\s*\|/.test(l)) {
      flush();
      const rows: string[] = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++)
        rows.push(lines[i]);
      i--;
      const [head, , ...body] = rows;
      out.push(
        `<div class="table"><table><tr>${cells(head)
          .map((c) => `<th>${c}</th>`)
          .join("")}</tr>${body
          .map(
            (r) =>
              `<tr>${cells(r)
                .map((c) => `<td>${c}</td>`)
                .join("")}</tr>`,
          )
          .join("")}</table></div>`,
      );
      continue;
    }
    const li = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(l);
    if (li) {
      flush();
      const tag = /\d/.test(li[2]) ? "ol" : "ul";
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (m) items.push((m[1].length ? "\uE001" : "") + m[3]);
        else if (/^\s+\S/.test(lines[i]) && items.length)
          items[items.length - 1] += " " + lines[i].trim();
        else break;
      }
      i--;
      // One level of nesting: items indented under the one before.
      const html: string[] = [];
      for (const it of items)
        if (it.startsWith("\uE001") && html.length)
          html[html.length - 1] = html[html.length - 1].replace(
            /(<ul>.*<\/ul>)?$/,
            (had) =>
              had
                ? had.replace(/<\/ul>$/, `<li>${inline(it.slice(1))}</li></ul>`)
                : `<ul><li>${inline(it.slice(1))}</li></ul>`,
          );
        else html.push(inline(it.replace(/^\uE001/, "")));
      out.push(`<${tag}>${html.map((x) => `<li>${x}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (!l.trim()) flush();
    else para.push(l.trim());
  }
  flush();
  if (open) out.push("</section>");
  return { html: out.join("\n"), parts };
}

// ---- The reference, from the types ------------------------------------------------------------
interface Member {
  name: string;
  doc: string;
  code: string;
}
const clean = (doc: string) =>
  doc
    .replace(/^\/\*\*|\*\/$/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*\*\s?/, "").trim())
    .join(" ")
    .trim();

/**
 * The members of one block of a Prettier-formatted TypeScript file: `export interface Name … {` or `export type Name … {`.
 * A member starts on a line indented by two; what is indented further, or closes at two, belongs to it.
 */
export function members(ts: string, name: string): Member[] {
  const lines = ts.split("\n");
  let i = lines.findIndex((l) =>
    new RegExp(`^export (interface|type) ${name}\\b`).test(l),
  );
  if (i < 0) throw new Error(`${name} isn't in the file`);
  while (!lines[i].trimEnd().endsWith("{")) i++;
  const out: Member[] = [];
  let doc = "";
  let cur: string[] | null = null;
  const done = () => {
    if (!cur) return;
    const code = cur
      .join(" ")
      .replace(/\/\*\*.*?\*\//g, "")
      .replace(/\s+/g, " ")
      .replace(/([([{<]) /g, "$1")
      .replace(/ ([)\]}>])/g, "$1")
      .replace(/,([)\]}>])/g, "$1")
      .replace(/;\s*([)\]}>])/g, "$1")
      .replace(/[;,]\s*$/, "")
      .trim();
    const n = /^(?:readonly\s+)?["']?([\w$]+)/.exec(code);
    if (n) out.push({ name: n[1], doc: doc.trim(), code });
    cur = null;
    doc = "";
  };
  for (i++; i < lines.length && !/^\S/.test(lines[i]); i++) {
    const l = lines[i];
    const top = /^ {2}\S/.test(l);
    const t = l.trim();
    if (top && t.startsWith("/**")) {
      done();
      let c = t;
      while (!c.includes("*/")) c += "\n" + lines[++i];
      doc += " " + clean(c.trim());
    } else if (top && t.startsWith("//")) continue;
    else if (top && !/^[}\])]/.test(t)) {
      done();
      // A comment after it on its line says what it is too.
      const [head, said] = t.split(/ \/\/ (.*)/);
      if (said) doc += " " + said;
      cur = [head];
    } else if (cur) cur.push(t);
  }
  done();
  return out;
}

/** The kinds in a union of `{ type: "…" }`, with their doc comments. */
export function kinds(ts: string, name: string, skip: string[]): Member[] {
  const start = ts.indexOf(`export type ${name} =`);
  if (start < 0) throw new Error(`${name} isn't in the file`);
  const end = ts.indexOf(";\n\n", start);
  const body = ts.slice(start, end < 0 ? undefined : end);
  const out: Member[] = [];
  const re = /(\/\*\*(?:(?!\*\/).)*\*\/\s*)?\|\s*(\{\s*type: "(\w+)"[^}]*\})/gs;
  for (let m; (m = re.exec(body));)
    if (!skip.includes(m[3]))
      out.push({
        name: m[3],
        doc: m[1] ? clean(m[1].trim()) : "",
        code: m[2].replace(/\s+/g, " ").replace(/^\{ type: "\w+";?\s*/, "{ "),
      });
  return out;
}

/** Its type: a line of its own when short, a box when long. */
const sig = (r: Member) =>
  !r.code || r.code === r.name
    ? ""
    : r.code.length <= 70
      ? `<div class="sig"><code>${esc(r.code)}</code></div>`
      : `<pre><code>${esc(r.code)}</code></pre>`;
const table = (title: string, id: string, rows: Member[], intro = "") =>
  `<h3 id="${id}">${title}</h3>${intro ? `<p>${intro}</p>` : ""}<div class="table"><table class="ref"><tr><th>Name</th><th>What it is</th></tr>${rows
    .map(
      (r) =>
        `<tr><td><code>${esc(r.name)}</code></td><td>${inline(r.doc || "")}${sig(r)}</td></tr>`,
    )
    .join("")}</table></div>`;

interface Schema {
  required?: string[];
  properties: Record<string, { type?: string; description?: string }>;
}
export function reference(src: {
  api: string;
  registry: string;
  protocol: string;
  schema: string;
  panels: string;
}): string {
  const { api, registry, protocol } = src;
  const schema = JSON.parse(src.schema) as Schema;
  const fields: Member[] = Object.entries(schema.properties)
    .filter(([k]) => k !== "$schema")
    .map(([k, v]) => ({
      name: k,
      doc: `${schema.required?.includes(k) ? "**Needed.** " : ""}${v.description ?? ""}`,
      code: v.type ?? "",
    }));
  const simEvents = kinds(protocol, "SimEvent", ["plugin", "pluginError"]);
  return [
    `<h2 class="part" id="reference">Reference</h2><section id="reference-about"><p>Made from the game's own code (<code>src/plugins/api.ts</code>) each time it is built. Types are TypeScript; "(API 2)" says a thing came with API 2.</p>`,
    table(
      "plugin.json",
      "ref-plugin-json",
      fields,
      `Checked as the game loads, by the same rules as <a href="/modding/plugin.schema.json">plugin.schema.json</a>.`,
    ),
    table(
      "Every side: p",
      "ref-p",
      members(registry, "PluginApi"),
      "What <code>parts.ts</code>, <code>sim.ts</code> and <code>ui.ts</code> are each given.",
    ),
    table("parts.ts: p", "ref-parts-p", members(api, "PartsPlugin")),
    table("sim.ts: ctx", "ref-sim-ctx", members(api, "SimCtx")),
    table(
      "sim.ts: events of its own",
      "ref-sim-events",
      members(api, "SimEventMap"),
    ),
    table(
      "Events in sim.ts and ui.ts",
      "ref-events",
      simEvents,
      "What the flight reports, heard on both sides. The fields are what <code>info</code> has.",
    ),
    table("ui.ts: p", "ref-ui-p", members(api, "UiPlugin")),
    table("ui.ts: ctx", "ref-ui-ctx", members(api, "UiCtx")),
    table(
      "Flight state",
      "ref-flight-state",
      members(api, "FlightState"),
      "<code>ctx.instruments</code>, what <code>p.when</code> compares and what commands answer with.",
    ),
    table("Panels: p.panel(…)", "ref-panel", members(src.panels, "Panel")),
    "</section>",
  ].join("\n");
}

/** The reference's own sections, for the contents. */
export const REFERENCE: Part = {
  id: "reference",
  title: "Reference",
  sections: [
    ["ref-plugin-json", "plugin.json"],
    ["ref-p", "Every side: p"],
    ["ref-parts-p", "parts.ts"],
    ["ref-sim-ctx", "sim.ts"],
    ["ref-events", "Events"],
    ["ref-ui-p", "ui.ts"],
    ["ref-flight-state", "Flight state"],
    ["ref-panel", "Panels"],
  ],
};

/** The top of the page: a button for each part, then every section under its part. */
export function contents(parts: Part[]) {
  const all = [...parts, REFERENCE];
  return {
    nav: all.map((p) => `<a href="#${p.id}">${p.title}</a>`).join(""),
    list: `<div class="contents">${all
      .map(
        (p) =>
          `<div><a class="part" href="#${p.id}">${p.title}</a><ul>${p.sections
            .map(([id, t]) => `<li><a href="#${id}">${esc(t)}</a></li>`)
            .join("")}</ul></div>`,
      )
      .join("")}</div>`,
  };
}
