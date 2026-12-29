import { WorldArrows } from "./worldArrows";

/**
 * The map's Target palette (left, under the Environment card): a menu of the bodies you can target,
 * and with a target set, its orbital speed, average altitude over its parent, distance, relative
 * speed, and the closest approach on the current and planned paths. Rows are plain text built by
 * main.ts; this only owns the element, the menu and writing when something changed.
 * On the builder's map, where nothing flies, the same menu moves the view (go).
 */
export interface MapInfoData {
  /** Bodies that can be targeted (not the one the vessel is in). */
  options: {
    i: string;
    name: string;
    ship?: boolean;
    agency?: boolean;
    /** How many steps from what the planets go round: 1 is a moon. */ deep?: number;
    /** The heading it stands under. */ group?: string;
  }[];
  target: string | null;
  go?: boolean;
  tgtRows: {
    k: string;
    v: string;
    cls?: string;
    tip?: string;
    tile?: boolean;
  }[];
  /** What can be done with the target. off: why not now. */
  act?: { label: string; off?: string; run: () => void };
}

export class MapInfo {
  private readonly el: HTMLDivElement;
  /** Its element, for the palette it sits in (src/ui/navPalette.ts). */
  get root() {
    return this.el;
  }
  private readonly title = document.createElement("span");
  private readonly sel: HTMLSelectElement;
  private readonly rows: HTMLDivElement;
  private readonly act = document.createElement("button");
  private readonly arrows: WorldArrows;
  private run = () => {};
  private lastOpts = "";
  private lastRows = "";
  private busy = false;
  constructor(onPick: (i: string | null) => void) {
    this.arrows = new WorldArrows(onPick);
    this.el = document.createElement("div");
    this.el.id = "mapinfo";
    const hd = document.createElement("div");
    hd.className = "mi-hd";
    this.title.className = "pal-title";
    this.sel = document.createElement("select");
    this.sel.className = "mi-sel";
    this.sel.onchange = () => {
      onPick(this.sel.value || null);
      this.sel.blur();
    };
    hd.append(this.title, this.sel);
    this.rows = document.createElement("div");
    this.act.className = "mi-act";
    this.act.hidden = true;
    this.act.onclick = () => {
      this.act.blur();
      this.run();
    };
    this.el.append(hd, this.rows, this.act);
    document.body.appendChild(this.el);
    // Map drags, wheel and keys stay off it: the palette it sits in sees to that.
  }

  /**
   * Phones only (elsewhere CSS puts the panel bottom right): sit under the Environment card (width from CSS). Measured
   * only when the map opens and when the card or the window changes size: measuring every frame forced an
   * extra page layout.
   */
  private watched = false;
  private dock() {
    const card = document.getElementById("environment");
    if (!card) return;
    if (!this.watched) {
      this.watched = true;
      new ResizeObserver(() => {
        if (this.busy) this.dock();
      }).observe(card);
      addEventListener("resize", () => {
        if (this.busy) this.dock();
      });
    }
    // In the palette's card, the card has the place.
    if (
      this.el.parentElement?.id === "navpal" ||
      !document.body.classList.contains("mobile")
    ) {
      this.el.style.left = this.el.style.top = "";
      return;
    }
    const o = card.getBoundingClientRect();
    if (o.width <= 0) {
      this.el.style.left = this.el.style.top = "";
      return;
    } // folded away: its own place
    this.el.style.left = `${o.left}px`;
    this.el.style.top = `${o.bottom + 8}px`;
  }

  update(d: MapInfoData | null) {
    if (!d) {
      if (!this.busy) return;
      this.busy = false;
      this.lastRows = "";
      this.el.style.display = "none";
      return;
    }
    if (!this.busy) {
      this.busy = true;
      this.el.style.display = "block";
      this.dock();
    }
    // Before a flight with nowhere else to go, there is nothing to pick from.
    this.el.style.display = d.go && d.options.length < 2 ? "none" : "block";
    const opts = `${!!d.go}|${d.options.map((o) => `${o.i}:${o.name}:${o.group ?? ""}`).join("|")}`;
    if (opts !== this.lastOpts) {
      this.lastOpts = opts;
      this.title.textContent = d.go ? "Go to" : "Target";
      this.sel.title = d.go
        ? "Pick a planet or moon to look at"
        : "Pick a body or a ship to target (Y sets the focused body)";
      this.sel.setAttribute("aria-label", this.title.textContent);
      const some = (ok: (o: MapInfoData["options"][number]) => boolean) =>
        d.options
          .filter(ok)
          .map(
            (o) =>
              new Option(
                "\u2003".repeat(Math.max(0, o.deep ?? 0)) + o.name,
                o.i,
              ),
          );
      const group = (label: string, all: HTMLOptionElement[]) => {
        if (!all.length) return [];
        const g = document.createElement("optgroup");
        g.label = label;
        g.append(...all);
        return [g];
      };
      this.sel.replaceChildren(
        ...(d.go ? [] : [new Option("None", "")]),
        ...some((o) => !o.ship && !o.agency && !o.group),
        ...[...new Set(d.options.flatMap((o) => o.group ?? []))].flatMap((g) =>
          group(
            g,
            some((o) => o.group === g),
          ),
        ),
        ...group(
          "Ships",
          some((o) => !!o.ship),
        ),
        ...group(
          "Space agencies",
          some((o) => !!o.agency),
        ),
      );
    }
    if (d.go)
      this.arrows.update(
        d.options.filter((o) => !o.ship && !o.agency && !o.group),
        d.target,
      );
    const v = d.target ?? "";
    if (this.sel.value !== v && document.activeElement !== this.sel)
      this.sel.value = v;
    const tip = (r: MapInfoData["tgtRows"][number]) =>
      r.tip ? ` title="${r.tip}"` : "";
    const tiles = d.tgtRows
      .filter((r) => r.tile)
      .map(
        (r) =>
          `<div${tip(r)}><span class="lbl">${r.k}</span><span class="num">${r.v}</span></div>`,
      )
      .join("");
    const rows = d.tgtRows
      .filter((r) => !r.tile)
      .map(
        (r) =>
          `<div class="mi-row ${r.cls ?? ""}"${tip(r)}><span class="mi-k">${r.k}</span><span class="mi-v">${r.v}</span></div>`,
      )
      .join("");
    const html = tiles ? `<div class="mi-grid">${tiles}</div>${rows}` : rows;
    if (html !== this.lastRows) {
      this.lastRows = html;
      this.rows.innerHTML = html;
      this.rows.style.marginTop = html ? "6px" : "0";
    }
    this.run = d.act?.run ?? this.run;
    if (this.act.hidden !== !d.act) this.act.hidden = !d.act;
    if (d.act && this.act.textContent !== d.act.label)
      this.act.textContent = d.act.label;
    if (
      d.act &&
      (this.act.disabled !== !!d.act.off ||
        this.act.title !== (d.act.off ?? ""))
    ) {
      this.act.disabled = !!d.act.off;
      this.act.title = d.act.off ?? "";
    }
  }
}
