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

/** The source menu: all, built in, mods, KSP mods, then each by name, with how many parts. "": no mod has parts, so there is nothing to filter by. */
export function sourceMenu(parts: PartDef[]): string {
  const mods = new Map<string, { name: string; n: number }>();
  for (const d of parts) {
    if (!d.plugin) continue;
    const m = mods.get(d.plugin) ?? { name: modOf(d), n: 0 };
    m.n++;
    mods.set(d.plugin, m);
  }
  if (!mods.size) return "";
  const row = (src: string, name: string, n: number) =>
    `<button class="pt-so${src ? "" : " on"}" role="menuitemradio" aria-checked="${!src}" data-src="${src}"><span>${name}</span><small>${n}</small></button>`;
  const list = [...mods].sort(([, a], [, b]) => a.name.localeCompare(b.name));
  const group = (name: string, ksp: boolean) => {
    const own = list.filter(([id]) => fromKsp(id) === ksp);
    const n = own.reduce((s, [, m]) => s + m.n, 0);
    return {
      all:
        own.length > 1
          ? row(ksp ? "ksp" : "mods", ksp ? "All KSP mods" : "All mods", n)
          : "",
      by: own.length
        ? `<div role="group" aria-label="${name}"><div class="pt-from">${name}</div>${own.map(([id, m]) => row(`m:${id}`, m.name, m.n)).join("")}</div>`
        : "",
    };
  };
  const own = group("Mods", false);
  const ksp = group("KSP mods", true);
  const find =
    mods.size >= FOUND_MANY
      ? `<input class="pt-srcfind" type="search" placeholder="Find a mod" spellcheck="false" aria-label="Find a mod">`
      : "";
  return `<div class="pt-src" role="menu" aria-label="Source">${find}${row("", "Everything", parts.length)}${row("built", "Built in", parts.filter((d) => !d.plugin).length)}${own.all}${ksp.all}${own.by}${ksp.by}</div>`;
}

/** The tile list's note when nothing is left, and the way out. */
export const NONE =
  '<p class="pt-none" hidden>No parts match<button class="pt-reset">Clear filters</button></p>';

/** What a part is found by. */
export const wordsOf = (d: PartDef) =>
  `${d.name} ${d.kind} ${d.short} ${modOf(d)}`.toLowerCase();
