import { CATEGORIES, PARTS, categoryOf, type PartDef } from "../vessel/catalog";
import { inWorld } from "../plugins/manifests";
import { GEAR } from "../ui/gear";
import { NONE, sourceMenu, wordsOf } from "./fromMods";
import { SIZES, byKindAndSize, sizeKeys, sizeTag } from "./partSize";
import { SYMS, pie, symLabel } from "./symmetry";

export const CHEVRON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
/** A palette's title with its arrow: it folds the palette down to just that, in its corner. */
export const foldButton = (pal: string, title: string) =>
  `<button data-act="fold" data-pal="${pal}" class="fold" title="Fold or unfold" aria-label="Fold or unfold">${CHEVRON}${title ? `<b>${title}</b>` : ""}</button>`;
/** The bar's pictures of what is chosen. */
export const HANDS = {
  off: '<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  move: '<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/>',
};
export const picture = (inner: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
/** A part's tile in the parts list. */
export const partTile = (d: PartDef, i: number) =>
  `<button class="part" data-i="${i}" data-mass="${d.mass + d.prop}" data-diam="${2 * Math.max(d.rTop, d.rBot)}" data-part="${d.id}" data-cat="${categoryOf(d)}" data-mod="${d.plugin ?? ""}" data-size="${sizeKeys(d)}" data-q="${wordsOf(d)}"><span class="pt-img"><img alt="" draggable="false">${sizeTag(d)}</span><b>${d.name}</b></button>`;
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
/** The page of the builder: its bars, palettes and menus, empty. */
export function chrome() {
  const tabs = ["All", ...CATEGORIES.map((c) => c.name)]
    .map(
      (n, i) =>
        `<button class="pt-tab${i ? "" : " on"}" role="menuitemradio" aria-checked="${!i}" data-cat="${n}">${i ? n : "All parts"}</button>`,
    )
    .join("");
  const shown = PARTS.filter(
    (d) => !d.hidden && (!d.plugin || inWorld(d.plugin)),
  );
  const tile = partTile;
  const source = sourceMenu(shown);
  const sizes = ["", ...SIZES.map(String), "side"]
    .map(
      (s) =>
        `<button class="pt-sz${s ? "" : " on"}" role="menuitemradio" aria-checked="${!s}" data-size="${s}"${s === "side" ? ' title="Parts that only go on a side"' : s ? ` title="${s} m across"` : ""}>${s === "side" ? "Side<small>mounts on a hull</small>" : s ? `${s} m` : "All sizes"}</button>`,
    )
    .join("");
  return `
      <div class="ed-top">
        <button data-act="back" class="in-back" title="Builder (Esc)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>Builder</button>
        <span class="in-title">Your base</span>
        <button data-act="m-parts" class="icb ed-col" title="Show or hide the parts" aria-label="Show or hide the parts"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9.5 4v16"/></svg></button>
        <div class="ed-file"><button data-act="file" aria-haspopup="true" aria-expanded="false">File<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="ed-file-list"><button data-act="new">New</button><button data-act="open" title="Choose a ship to open">Open</button><button data-act="save">Save</button></div></div>
        <input class="ed-name" spellcheck="false" maxlength="40">
        <button data-act="undo" class="icb" title="Undo (⌘Z)" aria-label="Undo"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg></button><button data-act="redo" class="icb" title="Redo (⇧⌘Z)" aria-label="Redo"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg></button>
        <button data-act="map" class="icb" title="Map: see your ships, and pick one to fly (M)" aria-label="Map"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg></button>
        <button data-act="settings" class="icb" title="Settings (Esc)" aria-label="Settings"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${GEAR}</svg></button>
        <button data-act="sites" class="ed-site" title="Choose where to launch from"><span>Launch site</span><b></b></button>
        <button data-act="launch" class="go">Go to pad</button>
      </div>
      <div class="ed-parts">
        <div class="pt-top" role="tablist"><button data-act="pal" data-pal="parts" class="on" role="tab">Parts</button><button data-act="pal" data-pal="crew" role="tab">Crew</button><button data-act="pal" data-pal="cargo" role="tab" title="What each locker holds at launch">Cargo</button><button data-act="pal" data-pal="infra" role="tab" title="Outside at the launch site: put up buildings">Infra</button><button data-act="pal" data-pal="auto" role="tab" title="Automation: buttons that work parts of the ship">Auto</button></div>
        <div class="pt-bar">
          <div class="pt-find"><button class="pt-go" title="Search parts" aria-label="Search parts" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg></button><input class="pt-search" type="search" placeholder="Search parts" spellcheck="false" aria-label="Search parts"><button class="pt-clear" title="Close the search" aria-label="Close the search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
          <button class="pt-filter pt-kind" aria-haspopup="menu" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8"/></svg><span></span></button>
          <button class="pt-filter pt-width" aria-haspopup="menu" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5v14M21 5v14M7 12h10M7 12l3-3M7 12l3 3M17 12l-3-3M17 12l-3 3"/></svg><span></span></button>
          ${source ? `<button class="pt-filter pt-source" aria-haspopup="menu" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg><span></span></button>` : ""}
          <button class="pt-filter pt-sort" aria-haspopup="menu" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg><span></span></button>
        </div>
        <div class="pt-tabs" role="menu" aria-label="Kind of part">${tabs}</div>
        ${source}
        <div class="pt-order" role="menu" aria-label="Sort"><button class="pt-sz on" role="menuitemradio" aria-checked="true" data-sort="type">Type</button><button class="pt-sz" role="menuitemradio" aria-checked="false" data-sort="mass">Mass, light first</button><button class="pt-sz" role="menuitemradio" aria-checked="false" data-sort="cost" hidden>Cost, cheap first</button><button class="pt-sz" role="menuitemradio" aria-checked="false" data-sort="size">Size, small first</button><button class="pt-sz" role="menuitemradio" aria-checked="false" data-sort="name">Name</button><button class="pt-sz" role="menuitemradio" aria-checked="false" data-sort="recent">Recently used</button></div>
        <div class="pt-sizes" role="menu" aria-label="Size">${sizes}</div>
        <div class="pt-grid">${shown
          .sort(byKindAndSize)
          .map((d, i) => tile(d, i))
          .join("")}${NONE}</div>
        <div class="pt-info"></div>
      </div>
      <div class="ed-right"><div class="ed-stages"></div><div class="ed-ship"></div><div class="ed-legend"><span><i class="cm"></i>Mass</span><span><i class="cd"></i>Mass, empty</span><span><i class="cl"></i>Lift</span><span><i class="ct"></i>Thrust ↑</span></div></div>
      <div class="ed-where" hidden></div>
      <div class="ed-tip"></div>
      <div class="ed-tools">
        <div class="tg tg-hand"><div class="tl">Handles</div>
        <div class="tseg"><button data-act="mode" data-mode="off" class="on">Off</button><button data-act="mode" data-mode="move">Move</button><button data-act="mode" data-mode="rotate">Rotate</button></div></div>
        <div class="tg tg-sym"><div class="tl">Symmetry</div>
        <div class="tseg">${SYMS.map((s) => `<button data-act="sym" data-sym="${s.n}${s.mirror === "x" ? "x" : s.mirror ? "m" : ""}"${s.mirror ? ` title="A pair: ${s.mirror === "x" ? "left and right, as on a plane" : "belly side and back"}"` : !s.n ? ' title="Every point like the one it goes on"' : ""}${s.n === 1 ? ' class="on"' : ""}>${picture(pie(s))}<span>${symLabel(s)}</span></button>`).join("")}</div></div>
        <div class="tg tg-ang"><div class="tl">Turn by</div>
        <div class="tseg">${[15, 45].map((a) => `<button data-act="ang" data-deg="${a}">${a}°</button>`).join("")}</div></div>
        <div class="tg tg-rest">
        <button class="trow" data-act="lay" title="As a plane stands; side parts go on in left and right pairs (L)"><span>Lying on its belly</span><i></i></button>
        <button class="trow" data-act="snap"><span>Snap to grid and angle</span><i></i></button>
        <button class="trow" data-act="multi"><span>Select several parts</span><i></i></button>
        <button class="trow" data-act="com"><span>Center of mass</span><i></i></button>
        <button class="trow" data-act="col" title="Where the wings lift: it has to be behind the center of mass"><span>Center of lift</span><i></i></button>
        <button class="trow" data-act="cot"><span>Center of thrust</span><i></i></button>
        <button class="trow" data-act="fuel" title="Which tanks the engines drain, and in what order"><span>Fuel flow</span><i></i></button>
        <button class="trow" data-act="gear" title="The launch tower and clamps round the ship"><span>Tower and clamps</span><i></i></button>
        </div>
      </div>
      <div class="ed-mbar"><button data-act="m-tools" class="tb" title="Builder tools" aria-label="Builder tools"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></button><button data-act="m-sym" class="tb" title="Symmetry" aria-label="Symmetry">${picture(pie({ n: 1, mirror: false }))}</button><button data-act="m-ang" class="tb" title="How far W A S D Q E turn a part" aria-label="Angle parts turn by">15°</button><button data-act="m-hand" class="tb" title="Move or rotate" aria-label="Move or rotate">${picture(HANDS.off)}</button></div>
      <button data-act="m-drop" class="ed-trash" aria-label="Delete part"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5"/></svg><span>Delete</span></button>
`;
}
/** Too little room for palettes beside the rocket: they start folded, and fold again when they aren't in use. */
export const NARROW = matchMedia("(max-width: 900px), (max-height: 560px)");
