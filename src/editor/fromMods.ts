import { installed } from "../plugins/manifests";
import type { PartDef } from "../vessel/catalog";
import { safeText } from "../vessel/partFile";

/** The name of the mod a part is from, safe in HTML. "": it is the game's own. */
const modOf = (d: PartDef) =>
  safeText(installed.get(d.plugin!)?.name ?? d.plugin ?? "");

/** Mods converted from a KSP pack are named ksp-... (src/ksp/pack.ts). */
const fromKsp = (id: string) => id.startsWith("ksp-");

/** Is a part of this mod ("" for the game's own) in the chosen source: "", built, mods, ksp, or m:<mod>? */
export const inSource = (src: string, mod: string) =>
  !src ||
  (src === "built"
    ? !mod
    : src === "mods"
      ? !!mod && !fromKsp(mod)
      : src === "ksp"
        ? fromKsp(mod)
        : src === `m:${mod}`);

const FOUND_MANY = 8; // from this many mods the menu has a search of its own

/** One thing to choose as the source, with how many parts are of it. */
export interface Source {
  src: string;
  name: string;
  n: number;
}
/** What there is to filter the source by: all, built in, mods, KSP mods, then each by name. Null: no mod has parts, so there is nothing to filter by. */
export function sourcesOf(parts: PartDef[]) {
  const mods = new Map<string, Source>();
  for (const d of parts) {
    if (!d.plugin) continue;
    const m = mods.get(d.plugin) ?? {
      src: `m:${d.plugin}`,
      name: installed.get(d.plugin)?.name ?? d.plugin,
      n: 0,
    };
    m.n++;
    mods.set(d.plugin, m);
  }
  if (!mods.size) return null;
  const list = [...mods].sort(([, a], [, b]) =>
    safeText(a.name).localeCompare(safeText(b.name)),
  );
  const built = parts.filter((d) => !d.plugin).length;
  const top: Source[] = [
    { src: "", name: "Everything", n: parts.length },
    { src: "built", name: "Built in", n: built },
  ];
  const groups = [false, true].map((ksp) => {
    const own = list.filter(([id]) => fromKsp(id) === ksp).map(([, m]) => m);
    const n = own.reduce((s, m) => s + m.n, 0);
    if (own.length > 1)
      top.push({
        src: ksp ? "ksp" : "mods",
        name: ksp ? "All KSP mods" : "All mods",
        n,
      });
    return { name: ksp ? "KSP mods" : "Mods", mods: own };
  });
  return { top, groups, count: mods.size };
}

/** The source menu of the page. "": there is nothing to filter by. */
export function sourceMenu(parts: PartDef[]): string {
  const all = sourcesOf(parts);
  if (!all) return "";
  const row = ({ src, name, n }: Source) =>
    `<button class="pt-so${src ? "" : " on"}" role="menuitemradio" aria-checked="${!src}" data-src="${src}"><span>${safeText(name)}</span><small>${n}</small></button>`;
  const by = all.groups
    .map(({ name, mods }) =>
      mods.length
        ? `<div role="group" aria-label="${name}"><div class="pt-from">${name}</div>${mods.map(row).join("")}</div>`
        : "",
    )
    .join("");
  const find =
    all.count >= FOUND_MANY
      ? `<input class="pt-srcfind" type="search" placeholder="Find a mod" spellcheck="false" aria-label="Find a mod">`
      : "";
  return `<div class="pt-src" role="menu" aria-label="Source">${find}${all.top.map(row).join("")}${by}</div>`;
}

/** The same menu once a mod has come in while the game runs: its rows counted again, the source chosen still chosen. */
export function refillSources(menu: HTMLElement, parts: PartDef[]) {
  const fresh = document.createElement("template");
  fresh.innerHTML = sourceMenu(parts);
  const rows = fresh.content.firstElementChild;
  if (!rows) return;
  const was = menu.querySelector<HTMLElement>(".pt-so.on")?.dataset.src ?? "";
  for (const old of [...menu.children])
    if (!old.matches(".pt-srcfind")) old.remove();
  for (const row of [...rows.children])
    if (!row.matches(".pt-srcfind")) menu.append(row);
  for (const b of menu.querySelectorAll<HTMLElement>(".pt-so")) {
    const on = b.dataset.src === was;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
  }
}

/** The tile list's note when nothing is left, and the way out. */
export const NONE =
  '<p class="pt-none" hidden>No parts match<button class="pt-reset">Clear filters</button></p>';

const found = new WeakMap<PartDef, string>();
/** What a part is found by. Kept, so that typing stays quick among thousands. */
export function wordsOf(d: PartDef) {
  let words = found.get(d);
  if (words === undefined) {
    words = `${d.name} ${d.kind} ${d.short} ${modOf(d)}`.toLowerCase();
    found.set(d, words);
  }
  return words;
}
