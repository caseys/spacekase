import { monoIn } from "../config";
import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import {
  ablatorOf,
  faceArea,
  gLimit,
  wingLimits,
  PartDef,
  partDef,
} from "../vessel/catalog";
import { HOME_AIR } from "../vessel/curve";
import { ispNow, limitsNow } from "../vessel/craft";
import { powerAbout } from "../vessel/power";
import { fmtKg, holdsAbout } from "../vessel/resources";
import { fuelName, fuelsOf, tankFuel } from "../vessel/propellants";
import { moduleAbout } from "../modules";
import { partThumb } from "./thumbs";
import { eraRow } from "./partSize";
import { tilePictures } from "./tilePictures";
import { safeText } from "../vessel/partFile";
import {
  arrange,
  costOption,
  fits,
  remember,
  within,
  wordsIn,
} from "./sortParts";
import { dropMenu } from "./dropMenu";
import { priceOf, stepsOf } from "../progress/parts";
import { STEPS, secret } from "../progress/steps";
import type { Earning } from "../world/earning";
import { fmtN, fmtT } from "./figures";
import { addTiles, shownParts } from "./chrome";
import { refillSources } from "./fromMods";
import type { Held } from "./poses";
import type { Placing } from "./placement";
const TILE_HOLD_MS = 220; // touch: on a palette tile, before it lifts off (sooner, the list scrolls)
import { PHONE } from "../ui/mobile";

interface Host {
  ui: () => HTMLDivElement;
  active: () => boolean;
  held: () => Held[] | null;
  compOpen: () => boolean;
  earning: () => Earning | null;
  icon: HTMLImageElement;
  mouse: THREE.Vector2;
  spot: Placing;
  click: (multi: boolean) => void;
  closeComponents: () => void;
  dropHeld: () => void;
  grab: (d: PartDef) => void;
  handIcon: (x: number, y: number) => void;
  overPanel: (x: number, y: number) => boolean;
  overTrash: (x: number, y: number) => boolean;
  showInfo: (d: PartDef | null) => void;
}

/** A part's figures, the most telling first, and what else is said of it: the page's table has them all, the headset's strip as many as fit. price: null where nothing costs. fuel: with its propellant. */
export function partFigures(d: PartDef, price: number | null, fuel = true) {
  const e = d.engine;
  const rows: [string, string][] = [];
  const notes: string[] = [];
  if (price !== null) rows.push(["Price", `${fmtN(price)} credits`]);
  if (e) {
    rows.push([
      "Thrust",
      e.air
        ? `${+(e.thrustVac / 1000).toFixed(1)} kN`
        : `${fmtN(e.thrustVac / 1000)} kN`,
    ]);
    if (!e.air) {
      const now = ispNow(e);
      rows.push(["Isp", `${fmtN(now.ispSL)} / ${fmtN(now.ispVac)} s`]);
    } else if (e.air.fuel !== false) rows.push(["Isp", `${e.ispVac} s`]);
  }
  if (fuel && d.prop)
    rows.push(["Propellant", `${fmtT(d.prop)} ${fuelName(tankFuel(d))}`]);
  if (fuel && monoIn(d)) rows.push(["Propellant", fmtT(monoIn(d))]);
  rows.push([d.prop || monoIn(d) ? "Dry mass" : "Mass", fmtT(d.mass)]);
  rows.push(["Width", `${+(2 * Math.max(d.rTop, d.rBot)).toFixed(2)} m`]);
  if (e) {
    if (e.spool && e.spool >= 3) rows.push(["Full thrust in", `${e.spool} s`]);
    const gimbal = e.gimbal ?? (e.throttleable ? 5 : 0);
    const { throttleMin, starts } = limitsNow(e);
    if (e.throttleable)
      rows.push([
        "Throttle",
        !throttleMin
          ? "Any"
          : throttleMin >= 1
            ? "On or off"
            : `${Math.round(throttleMin * 100)}–100%`,
      ]);
    else rows.push(["Throttle", "None"]);
    if (e.throttleable) rows.push(["Starts", starts ? `${starts}` : "Any"]);
    rows.push(["Gimbal", gimbal > 0 ? `±${gimbal}°` : "Fixed"]);
    if (e.air)
      rows.push(["Needs", e.air.oxygen ? "air with oxygen, an intake" : "air"]);
    if (e.modes && e.modes.length > 1)
      rows.push(["Modes", e.modes.map((m) => safeText(m.name)).join(", ")]);
    const eats = fuelsOf(e).map(fuelName).join(", ");
    if (eats) rows.push(["Burns", eats]);
  }
  rows.push(["G limit", `${gLimit(d)} g`]);
  const wing = wingLimits(d);
  if (wing.air < Infinity)
    rows.push([
      "Top speed",
      `${Math.round(Math.sqrt((2 * wing.air) / HOME_AIR))} m/s at sea level`,
    ]);
  if (wing.lift < Infinity)
    rows.push(["Lift limit", `${Math.round(wing.lift / 9.81)} kg/m²`]);
  const ablator = ablatorOf(d) * faceArea(d);
  if (ablator > 0)
    rows.push([
      "Ablator",
      ablator < 10 ? `${ablator.toFixed(1)} kg` : fmtKg(ablator),
    ]);
  rows.push(...eraRow(d));
  for (const s of [
    ...powerAbout(d),
    ...holdsAbout(d).map(safeText),
    ...moduleAbout(d).map(safeText),
  ]) {
    const m = /^(Stores|Makes|Uses|Needs|Holds|Starts with|Torque) (.+)$/.exec(
      s.replace(/^Turns the ship with/, "Torque"),
    );
    if (m) rows.push([m[1], m[2]]);
    else notes.push(s);
  }
  return { rows, notes };
}

/** The part palette: its tiles, tabs, search and drag to place, and what it says about a part. */
export class Palette {
  constructor(private readonly host: Host) {}
  private get ui() {
    return this.host.ui();
  }
  private get active() {
    return this.host.active();
  }
  private get held() {
    return this.host.held();
  }
  private get compOpen() {
    return this.host.compOpen();
  }
  private get earning() {
    return this.host.earning();
  }
  private get icon() {
    return this.host.icon;
  }
  private get mouse() {
    return this.host.mouse;
  }
  private get spot() {
    return this.host.spot;
  }
  private get click() {
    return this.host.click;
  }
  private get closeComponents() {
    return this.host.closeComponents;
  }
  private get dropHeld() {
    return this.host.dropHeld;
  }
  private get grab() {
    return this.host.grab;
  }
  private get handIcon() {
    return this.host.handIcon;
  }
  private get overPanel() {
    return this.host.overPanel;
  }
  private get overTrash() {
    return this.host.overTrash;
  }
  private get showInfo() {
    return this.host.showInfo;
  }
  private q = <T extends Element>(s: string) => this.ui.querySelector<T>(s)!;

  // ---- Part palette: thumbnails, tabs, search, drag to place --------------------------------
  /** What still has to be done before this part can be had. */
  partNeed(d: PartDef) {
    const lock = this.earning?.on ? this.lockOf(d) : "";
    return lock ? `<span class="need">${lock}</span>` : "";
  }
  /** A part's figures as a small table: two to a line, and a long one on its own. fuel: with its propellant (not when the slider above shows it). headed: under a header that says what it needs, and the mass of this many such parts: one's needs no row. */
  partFacts(d: PartDef, fuel = true, headed = 0) {
    const price = this.earning?.on ? priceOf(d) : null;
    const { rows, notes } = partFigures(d, price, fuel);
    return `${headed ? "" : this.partNeed(d)}<dl class="pt-facts">${rows
      .filter(([k]) => headed !== 1 || k !== "Mass")
      .map(
        ([k, v]) =>
          `<div${v.length > 12 ? ' class="wide"' : ""}><dt>${k}</dt><dd>${v}</dd></div>`,
      )
      .join("")}</dl>${notes.map((n) => `<span>${n}</span>`).join("")}`;
  }
  /** What a part's description says besides the figures the table has. */
  partWords(d: PartDef) {
    const s = d.desc
      .replace(/^[\d.]+ m × [\d.]+ m /, "")
      .replace(d.mono ? /^[\d.]+ k?[gt] of / : /^$/, "")
      .split(/(?<=\.)\s+/)
      .filter(
        (x) => !/^[\d.,]+ (k?g|t|[kM]N)\b.*(propellant|dry|Isp|vac)/.test(x),
      )
      .join(" ");
    return s && s[0].toUpperCase() + s.slice(1);
  }
  partInfo(d: PartDef) {
    const words = this.partWords(d);
    return `<b>${d.name}</b>${this.partFacts(d)}${words ? `<span class="dim">${words}</span>` : ""}`;
  }

  bindPalette() {
    const box = this.q<HTMLDivElement>(".ed-parts");
    const tiles = [
      ...box.querySelectorAll<HTMLButtonElement>(".part[data-part]"),
    ];
    let cat = "All";
    let src = "";
    let size = "";
    const grid = this.q<HTMLDivElement>(".pt-grid");
    const search = this.q<HTMLInputElement>(".pt-search");
    // The order: by type as listed (default), or by mass, size, name, or what was used last.
    let order = "type";
    const none = this.q<HTMLElement>(".pt-none");
    const filter = () => {
      arrange(order, tiles, grid, none, priceOf);
      const words = wordsIn(search.value);
      const want = { cat: cat === "All" ? "" : cat, size, src, words };
      for (const t of tiles)
        t.hidden = this.only
          ? !this.only.includes(t.dataset.part!)
          : !fits(partDef(t.dataset.part!), want);
      this.q<HTMLElement>(".pt-none").hidden = tiles.some((t) => !t.hidden);
      grid.scrollTo(0, 0);
    };
    this.offer = (parts) => {
      this.only = parts;
      filter();
    };
    // The search: an icon that opens into a box, and squeezes the two menus beside it down to their icons.
    const bar = this.q<HTMLDivElement>(".pt-bar");
    const go = this.q<HTMLButtonElement>(".pt-go");
    const openSearch = (on: boolean, refocus = false) => {
      bar.classList.toggle("finding", on);
      go.setAttribute("aria-expanded", String(on));
      if (on) search.focus();
      else if (refocus) go.focus();
    };
    const clearSearch = () => {
      search.value = "";
      filter();
    };
    go.addEventListener("click", () => openSearch(true));
    this.q<HTMLButtonElement>(".pt-clear").addEventListener("click", () => {
      clearSearch();
      openSearch(false, true);
    });
    search.addEventListener("input", filter);
    search.addEventListener("keydown", (e) => {
      if (e.code !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (search.value) clearSearch();
      else openSearch(false, true);
    });
    // The kinds, the sizes and the source: a menu under each button. Those with no part in the source are faint.
    const kinds = this.q<HTMLDivElement>(".pt-tabs");
    const sizes = this.q<HTMLDivElement>(".pt-sizes");
    const menus = [kinds, sizes];
    const faint = () => {
      const has = within(
        tiles.map((t) => partDef(t.dataset.part!)),
        src,
      );
      for (const b of kinds.querySelectorAll<HTMLElement>("button"))
        b.classList.toggle(
          "none",
          b.dataset.cat !== "All" && !has.kind(b.dataset.cat ?? ""),
        );
      for (const b of sizes.querySelectorAll<HTMLElement>("button"))
        b.classList.toggle("none", !has.size(b.dataset.size ?? ""));
    };
    const drop = (
      btn: HTMLButtonElement,
      list: HTMLElement,
      what: string,
      pick: (b: HTMLElement) => boolean,
    ) => dropMenu({ bar, btn, list, what, pick, done: filter });
    drop(this.q(".pt-kind"), kinds, "Kind", (b) => {
      cat = b.dataset.cat ?? "All";
      return cat !== "All";
    });
    drop(this.q(".pt-width"), sizes, "Size", (b) => {
      size = b.dataset.size!;
      return !!size;
    });
    const orders = this.q<HTMLDivElement>(".pt-order");
    menus.push(orders);
    // Prices only count in a world where things are earned: the sandbox is free.
    this.q(".pt-sort").addEventListener("click", () => {
      if (costOption(orders, !!this.earning?.on, order)) order = "type";
    });
    drop(this.q(".pt-sort"), orders, "Sort", (b) => {
      order = b.dataset.sort!;
      return order !== "type";
    });
    const from = box.querySelector<HTMLDivElement>(".pt-src");
    if (from) {
      menus.push(from);
      drop(this.q(".pt-source"), from, "Source", (b) => {
        src = b.dataset.src!;
        faint();
        return !!src;
      });
    }
    // Nothing left: one press puts every filter back.
    this.q(".pt-reset").addEventListener("click", () => {
      for (const l of menus) l.querySelector("button")!.click();
      clearSearch();
    });
    // An empty search closes when you go elsewhere; one with words in it stays in sight.
    const leave = (to: EventTarget | null) => {
      if (search.value || !bar.classList.contains("finding")) return;
      if (![bar, ...menus].some((el) => el.contains(to as Node)))
        openSearch(false);
    };
    addEventListener("pointerdown", (e) => leave(e.target), true);
    bar.addEventListener("focusout", (e) => {
      if (e.relatedTarget) leave(e.relatedTarget);
    });
    const pictures = tilePictures(grid, tiles, (t) =>
      partThumb(partDef(t.dataset.part!)),
    );
    this.refillThumbs = pictures;
    this.addTile = (t) => {
      pictures.add(t);
      filter();
    };
    // A tile's description floats beside the panel, so the list keeps its height (on phones it goes in the panel).
    const card = document.createElement("div");
    card.className = "pt-card";
    card.hidden = true;
    this.ui.appendChild(card);
    const hideCard = () => {
      card.hidden = true;
    };
    const show = (t: HTMLElement) => {
      const d = partDef(t.dataset.part!);
      if (PHONE.matches) return this.showInfo(d); // no room beside it
      card.innerHTML = this.partInfo(d);
      card.hidden = false;
      card.style.left = `${box.getBoundingClientRect().right + 8}px`;
      card.style.top = `${Math.max(52, Math.min(t.getBoundingClientRect().top, innerHeight - card.offsetHeight - 8))}px`;
    };
    const tileOf = (e: Event) =>
      (e.target as HTMLElement).closest<HTMLElement>(".part[data-part]");
    box.addEventListener("pointerdown", (e) =>
      remember(tileOf(e)?.dataset.part),
    );
    box.addEventListener("pointerleave", () => {
      hideCard();
      this.showInfo(null);
    });
    box.addEventListener("pointerover", (e) => {
      const t = tileOf(e);
      if (t) show(t);
      else {
        hideCard();
        if (!(e.target as HTMLElement).closest(".pt-grid, .cr-pane"))
          this.showInfo(null);
      }
    });
    box.addEventListener("focusin", (e) => {
      const t = tileOf(e);
      if (t?.matches(":focus-visible")) show(t);
    });
    box.addEventListener("focusout", hideCard);
    box.addEventListener("pointerdown", hideCard);
    this.q<HTMLDivElement>(".pt-grid").addEventListener("scroll", hideCard);
    // The components pop-up closes on a press elsewhere, or Escape.
    addEventListener(
      "pointerdown",
      (e) => {
        if (!(e.target as HTMLElement).closest?.(".pc-list, .pc-btn"))
          this.closeComponents();
      },
      true,
    );
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (e.code === "Escape" && this.compOpen && this.active) {
          e.stopImmediatePropagation();
          this.closeComponents();
        }
      },
      true,
    );

    // Drag a tile onto the rocket (mouse or touch). A tap (no drag) still picks the part up as before.
    this.icon.className = "pt-ghost";
    this.icon.alt = "";
    this.icon.hidden = true;
    this.ui.appendChild(this.icon);
    // far: it has been pulled clear of where it was pressed (if not, letting go is a tap).
    let drag: {
      id: string;
      ptr: number;
      x: number;
      y: number;
      on: boolean;
      far: boolean;
      touch: boolean;
      el: HTMLElement;
    } | null = null;
    let hold = 0;
    const lift = () => {
      const d = drag!;
      clearTimeout(hold);
      d.on = true;
      try {
        d.el.setPointerCapture(d.ptr);
      } catch {
        /* already let go */
      }
      this.grab(partDef(d.id));
      this.ui.classList.add("pt-dragging");
      audio.play("ed_pick", { bus: "ui" });
      if (d.touch) navigator.vibrate?.(12);
    };
    const aim = (e: { clientX: number; clientY: number }) => {
      this.mouse.set(
        (e.clientX / innerWidth) * 2 - 1,
        -(e.clientY / innerHeight) * 2 + 1,
      );
      this.spot.updatePlacement();
      const over =
        this.overTrash(e.clientX, e.clientY) ||
        this.overPanel(e.clientX, e.clientY);
      if (over) this.spot.placement = null;
      this.handIcon(e.clientX, e.clientY);
      return over;
    };
    box.addEventListener("pointerdown", (e: PointerEvent) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>(
        ".part[data-part]",
      );
      if (
        !t ||
        (drag && !e.isPrimary) ||
        (e.pointerType === "mouse" && e.button !== 0)
      )
        return;
      const d = (drag = {
        id: t.dataset.part!,
        ptr: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        on: false,
        far: false,
        touch: e.pointerType !== "mouse",
        el: t,
      });
      clearTimeout(hold);
      // Touch: a swipe scrolls the list, so a part lifts after a short hold.
      if (d.touch) {
        hold = window.setTimeout(() => {
          if (drag === d && !d.on && this.active) {
            lift();
            aim({ clientX: d.x, clientY: d.y });
          }
        }, TILE_HOLD_MS);
      }
    });
    // Once a part is lifted the finger moves it, not the list (iOS decides at the first move, so this can't wait).
    box.addEventListener(
      "touchmove",
      (e) => {
        if (drag?.on && e.cancelable) e.preventDefault();
      },
      { passive: false },
    );
    box.addEventListener("contextmenu", (e) => {
      if ((e.target as HTMLElement).closest(".part[data-part]"))
        e.preventDefault();
    }); // Android's long press
    addEventListener("pointermove", (e: PointerEvent) => {
      if (e.pointerId !== drag?.ptr || !this.active) return;
      if (!drag.on) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (Math.hypot(dx, dy) < 8) return;
        if (drag.touch) {
          // Along the list is a scroll; straight across it pulls the part off at once.
          if (Math.abs(dx) < Math.abs(dy) * 1.5) {
            clearTimeout(hold);
            drag = null;
            return;
          }
        }
        lift();
      }
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 24)
        drag.far = true;
      aim(e);
    });
    const end = (e: PointerEvent, cancel: boolean) => {
      if (e.pointerId !== drag?.ptr) return;
      const d = drag;
      drag = null;
      clearTimeout(hold);
      if (!d.on) return;
      // Aim first: with little room the parts are out of the way only while dragging, and it must not count as the drop target.
      const over = cancel || aim(e);
      this.ui.classList.remove("pt-dragging");
      d.el.dataset.dragged = "1"; // swallow the click that follows
      setTimeout(() => delete d.el.dataset.dragged, 300);
      // Let go where it was pressed: a tap, so the part stays in hand.
      if (!cancel && !d.far && this.held) {
        this.handIcon(e.clientX, e.clientY);
      } else if (!over && this.held) {
        this.click(false);
      } else {
        if (this.held) audio.play("ed_drop", { bus: "ui" });
        this.dropHeld();
      }
    };
    addEventListener("pointerup", (e: PointerEvent) => end(e, false));
    addEventListener("pointercancel", (e: PointerEvent) => end(e, true));
  }
  /** The steps still to be learned for a part ('': none). */
  lockOf(d: PartDef) {
    const x = this.earning!.now;
    const need = stepsOf(d).filter((s) => !x.steps.has(s));
    return need.length
      ? `Needs ${need.map((s) => STEPS[s].name).join(", ")}`
      : "";
  }
  drawLocks() {
    // A part behind a step nobody has heard of yet isn't in the list at all.
    const x = this.earning?.on ? this.earning.now : null;
    const tiles = this.ui.querySelectorAll<HTMLElement>(".part[data-part]");
    for (const t of tiles) {
      t.classList.toggle(
        "secret",
        !!x &&
          stepsOf(partDef(t.dataset.part!)).some(
            (s) => !x.steps.has(s) && secret(s, x.done),
          ),
      );
    }
    if (!x) return;
    for (const t of tiles) {
      const need = this.lockOf(partDef(t.dataset.part!));
      let tag = t.querySelector<HTMLElement>(".pt-need");
      t.classList.toggle("locked", !!need);
      if (!need) tag?.remove();
      else {
        if (!tag) {
          tag = document.createElement("span");
          tag.className = "pt-need";
          t.append(tag);
        }
        tag.textContent = need;
      }
    }
  }
  /** Only these are in the list, whatever is searched for (null: all). */
  offer = (_parts: string[] | null) => {};
  private only: string[] | null = null;
  refillThumbs = () => {};
  private addTile = (_t: HTMLElement) => {};
  /** Parts of a mod added while the game runs (plugins/live.ts): in the list from now on. */
  addParts(all: PartDef[]) {
    addTiles(this.q(".pt-grid"), all, this.addTile);
    const from = this.ui.querySelector<HTMLElement>(".pt-src");
    if (from) refillSources(from, shownParts());
    this.drawLocks();
  }
}
