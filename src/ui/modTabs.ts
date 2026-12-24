import { titled } from "./info";
import { menuRows, rowsKey, type MenuRow } from "./partMenu";

/** A tab a mod adds to the palette in the map, beside Maneuver and Transfer. */
export interface MapTab {
  /** A word or two, up to 14 letters. */
  title: string;
  /** Its controls, as in a part's menu. */
  rows: MenuRow[];
  /** What it is about, a paragraph each: behind a small "i". */
  about?: string[];
}
const isText = (v: unknown) => typeof v === "string";
export const areTabs = (l: unknown) =>
  Array.isArray(l) &&
  l.every(
    (t) =>
      isText(t?.title) &&
      !!t.title.trim() &&
      t.title.length <= 14 &&
      Array.isArray(t.rows) &&
      t.rows.every((r: unknown) => isText((r as MenuRow | null)?.kind)) &&
      (t.about === undefined ||
        (Array.isArray(t.about) && t.about.every(isText))),
  );

const tabId = (t: MapTab) => `mod ${t.title}`;

const safe = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
/** The palette's head: the tabs there are, or only a title if there is one. own: the game's, by id. */
function tabHead(
  own: Record<string, string>,
  tabs: MapTab[],
  on: string,
): string {
  const all = [...Object.entries(own), ...tabs.map((t) => [tabId(t), t.title])];
  if (all.length < 2)
    return `<span class="pal-title">${safe(all[0]?.[1] ?? "")}</span>`;
  return `<span class="nd-tabs">${all.map(([id, title]) => `<button data-tab="${safe(id)}" class="${id === on ? "on" : ""}">${safe(title)}</button>`).join("")}</span>`;
}

/** Which tabs there are now, and whether a mod's is on. picked: "burn", "transfer" or a mod's. transfer: there is a planet to go to. */
export function paletteTabs(
  tabs: MapTab[],
  picked: string,
  landed: boolean,
  transfer: boolean,
): { mods: MapTab | undefined; head: string } {
  const mods =
    tabs.find((t) => tabId(t) === picked) ??
    (landed && !transfer ? tabs[0] : undefined);
  const own = {
    ...(landed ? {} : { burn: "Maneuver" }),
    ...(transfer ? { transfer: "Transfer" } : {}),
  };
  const game = transfer && (landed || picked === "transfer");
  const on = mods ? tabId(mods) : game ? "transfer" : "burn";
  return { mods, head: tabHead(own, tabs, on) };
}

/** What is under the head: a tab's controls, drawn anew only when they change and nobody is using one. */
export class ModTab {
  readonly root = document.createElement("div");
  private last = "";
  private sliding = false;
  private pressed = false;
  constructor() {
    this.root.className = "mod-tab";
    this.root.addEventListener("pointerdown", () => {
      this.pressed = true;
    });
    for (const ev of ["pointerup", "pointercancel"])
      addEventListener(ev, () =>
        setTimeout(() => {
          this.pressed = this.sliding = false;
        }),
      );
  }
  private get busy() {
    const a = document.activeElement;
    return (
      this.sliding ||
      this.pressed ||
      ((a instanceof HTMLSelectElement ||
        (a instanceof HTMLInputElement && a.type === "text")) &&
        this.root.contains(a))
    );
  }
  update(t: MapTab) {
    const key = t.title + rowsKey(t.rows);
    if (key === this.last || this.busy) return;
    this.last = key;
    const [first, ...rest] = menuRows(
      t.rows,
      () => {
        this.last = "";
      },
      (on) => {
        this.sliding = on;
        if (!on) this.last = "";
      },
    );
    this.root.replaceChildren(
      ...(first
        ? titled(first, `map-tab ${t.title}`, t.title, t.about ?? [])
        : []),
      ...rest,
    );
  }
}
