import { fullKg } from "../vessel/inventory";
import { CATEGORIES, PARTS, categoryOf, type PartDef } from "../vessel/catalog";
import { inWorld } from "../plugins/manifests";
import { NONE, sourceMenu, wordsOf } from "./fromMods";
import { byKindAndSize, sizeKeys, sizeTag } from "./partSize";
import { ORDERS, SIZE_CHOICES, sizeName } from "./sortParts";
import { SYMS, pie, symLabel } from "./symmetry";

export const CHEVRON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
export const picture = (inner: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
/** The pictures of the parts' filter bar, 24 across: the headset's glass draws the same (signPath). */
export const SIGNS = {
  find: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  kind: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8"/>',
  size: '<path d="M3 5v14M21 5v14M7 12h10M7 12l3-3M7 12l3 3M17 12l-3-3M17 12l-3 3"/>',
  source:
    '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  sort: '<path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/>',
};
const sign = (inner: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
/** One of those as a canvas draws it. */
export function signPath(inner: string) {
  const path = new Path2D();
  for (const [, tag, rest] of inner.matchAll(/<(\w+) ([^>]*)\/>/g)) {
    const a: Record<string, string> = {};
    for (const [, k, v] of rest.matchAll(/(\w+)="([^"]*)"/g)) a[k] = v;
    const n = (k: string) => Number(a[k]);
    if (tag === "path") path.addPath(new Path2D(a.d));
    else if (tag === "rect")
      path.roundRect(n("x"), n("y"), n("width"), n("height"), n("rx"));
    else {
      path.moveTo(n("cx") + n("r"), n("cy"));
      path.arc(n("cx"), n("cy"), n("r"), 0, 2 * Math.PI);
    }
  }
  return path;
}
/** A part's tile in the parts list. */
export const partTile = (d: PartDef, i: number) =>
  `<button class="part" data-i="${i}" data-mass="${fullKg(d)}" data-diam="${2 * Math.max(d.rTop, d.rBot)}" data-part="${d.id}" data-cat="${categoryOf(d)}" data-mod="${d.plugin ?? ""}" data-size="${sizeKeys(d)}" data-q="${wordsOf(d)}"><span class="pt-img"><img alt="" draggable="false">${sizeTag(d)}</span><b>${d.name}</b></button>`;
/** Tiles for these at the end of the list (those that are shown at all). */
export function addTiles(
  grid: HTMLElement,
  all: PartDef[],
  add: (t: HTMLElement) => void,
) {
  for (const d of all) {
    if (d.hidden) continue;
    grid.insertAdjacentHTML("beforeend", partTile(d, grid.children.length));
    add(grid.lastElementChild as HTMLElement);
  }
}
/** The parts the list has: none that is hidden, nor of a mod this world is without. */
export const shownParts = () =>
  PARTS.filter((d) => !d.hidden && (!d.plugin || inWorld(d.plugin)));
/** The page of the builder: its bars, palettes and menus, empty. */
export function chrome() {
  const tabs = ["All", ...CATEGORIES.map((c) => c.name)]
    .map(
      (n, i) =>
        `<button class="pt-tab${i ? "" : " on"}" role="menuitemradio" aria-checked="${!i}" data-cat="${n}">${i ? n : "All parts"}</button>`,
    )
    .join("");
  const shown = shownParts();
  const tile = partTile;
  const source = sourceMenu(shown);
  const sizes = SIZE_CHOICES.map(
    (s) =>
      `<button class="pt-sz${s ? "" : " on"}" role="menuitemradio" aria-checked="${!s}" data-size="${s}"${s === "side" ? ' title="Parts that only go on a side"' : s ? ` title="${s} m across"` : ""}>${sizeName(s)}${s === "side" ? "<small>mounts on a hull</small>" : ""}</button>`,
  ).join("");
  const orders = ORDERS.map(
    ([k, n]) =>
      `<button class="pt-sz${k === "type" ? " on" : ""}" role="menuitemradio" aria-checked="${k === "type"}" data-sort="${k}"${k === "cost" ? " hidden" : ""}>${n}</button>`,
  ).join("");
  return `
      <div class="ed-top">
        <span class="in-title">Your base</span>
        <button data-act="new">New</button><button data-act="open" title="Choose a ship to open">Open</button><button data-act="save">Save</button>
        <input class="ed-name" spellcheck="false" maxlength="40">
        <button data-act="undo" class="icb" title="Undo (⌘Z)" aria-label="Undo"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg></button><button data-act="redo" class="icb" title="Redo (⇧⌘Z)" aria-label="Redo"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg></button>
      </div>
      <div class="ed-parts">
        <div class="pt-bar">
          <div class="pt-find"><button class="pt-go" title="Search parts" aria-label="Search parts" aria-expanded="false">${sign(SIGNS.find)}</button><input class="pt-search" type="search" placeholder="Search parts" spellcheck="false" aria-label="Search parts"><button class="pt-clear" title="Close the search" aria-label="Close the search">${sign(SIGNS.close)}</button></div>
          <button class="pt-filter pt-kind" aria-haspopup="menu" aria-expanded="false">${sign(SIGNS.kind)}<span></span></button>
          <button class="pt-filter pt-width" aria-haspopup="menu" aria-expanded="false">${sign(SIGNS.size)}<span></span></button>
          ${source ? `<button class="pt-filter pt-source" aria-haspopup="menu" aria-expanded="false">${sign(SIGNS.source)}<span></span></button>` : ""}
          <button class="pt-filter pt-sort" aria-haspopup="menu" aria-expanded="false">${sign(SIGNS.sort)}<span></span></button>
        </div>
        <div class="pt-tabs" role="menu" aria-label="Kind of part">${tabs}</div>
        ${source}
        <div class="pt-order" role="menu" aria-label="Sort">${orders}</div>
        <div class="pt-sizes" role="menu" aria-label="Size">${sizes}</div>
        <div class="pt-grid">${shown
          .sort(byKindAndSize)
          .map((d, i) => tile(d, i))
          .join("")}${NONE}</div>
        <div class="pt-info"></div>
      </div>
      <div class="ed-right"><div class="ed-stages"></div><div class="ed-ship"></div></div>
      <div class="ed-where" hidden></div>
      <div class="ed-tip"></div>
      <div class="ed-tools">
        <div class="tg tg-hand"><div class="tl">Handles</div>
        <div class="tseg"><button data-act="mode" data-mode="off" class="on">Off</button><button data-act="mode" data-mode="move">Move</button><button data-act="mode" data-mode="rotate">Rotate</button></div></div>
        <div class="tg tg-sym"><div class="tl">Symmetry</div>
        <div class="tseg">${SYMS.map((s) => `<button data-act="sym" data-sym="${s.n}${s.mirror === "x" ? "x" : s.mirror ? "m" : ""}"${s.mirror ? ` title="A pair: ${s.mirror === "x" ? "left and right, as on a plane" : "belly side and back"}"` : ` title="${s.n ? symLabel(s) : "Every point like the one it goes on"}"`}${s.n === 1 ? ' class="on"' : ""}>${picture(pie(s))}<span>${symLabel(s)}</span></button>`).join("")}</div></div>
        <div class="tg tg-ang"><div class="tl">Turn by</div>
        <div class="tseg">${[5, 15, 45, 90].map((a) => `<button data-act="ang" data-deg="${a}">${a}°</button>`).join("")}</div></div>
        <div class="tg tg-rest">
        <button class="trow" data-act="lay" data-short="On belly" title="As a plane stands; side parts go on in left and right pairs (L)"><span>Lying on its belly</span><i></i></button>
        <button class="trow" data-act="snap" data-short="Snap" title="Snap to grid and angle"><span>Snap to grid and angle</span><i></i></button>
        <button class="trow" data-act="multi" data-short="Several" title="Select several parts"><span>Select several parts</span><i></i></button>
        <button class="trow" data-act="com"><span>Center of mass</span><i></i></button>
        <button class="trow" data-act="rcs" title="Which ways the thrusters push, and whether that turns the ship"><span>RCS balance</span><i></i></button>
        <button class="trow" data-act="balance" hidden><span>Balance thrusters</span></button>
        <button class="trow" data-act="col" title="Where the wings lift: it has to be behind the center of mass"><span>Center of lift</span><i></i></button>
        <button class="trow" data-act="cot"><span>Center of thrust</span><i></i></button>
        <button class="trow" data-act="fuel" title="Which tanks the engines drain, and in what order"><span>Fuel flow</span><i></i></button>
        <button class="trow" data-act="gear" title="The launch tower and clamps round the ship"><span>Tower and clamps</span><i></i></button>
        </div>
      </div>
      <div class="ed-mbar"><div class="ed-legend"><span><i class="cm"></i>Mass</span><span><i class="cd"></i>Mass, empty</span><span><i class="cl"></i>Lift</span><span><i class="ct"></i>Thrust ↑</span><span class="rcs" hidden></span></div></div>
      <button data-act="m-drop" class="ed-trash" aria-label="Delete part"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5"/></svg><span>Delete</span></button>
`;
}
