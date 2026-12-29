import type { ItemKind, StageItem } from "../vessel/staging";

// ---- Stage list: the cards of the staging palette, in the hangar and in flight ----------
// One card per stage. A stage with one item is one line; a group lists its items under a
// header. Drag a card by its grip to reorder it, or drop it on another card to group them;
// drag an item out of a group to give it a stage of its own. Right-click (long-press on touch)
// a card or an item for its menu.

const ICON: Record<ItemKind, string> = {
  ign: "▲",
  sep: "✕",
  fair: "◇",
  chu: "☂",
};
const GRIP =
  '<svg viewBox="0 0 6 10"><g fill="currentColor"><circle cx="1.2" cy="1.5" r="1"/><circle cx="4.8" cy="1.5" r="1"/><circle cx="1.2" cy="5" r="1"/><circle cx="4.8" cy="5" r="1"/><circle cx="1.2" cy="8.5" r="1"/><circle cx="4.8" cy="8.5" r="1"/></g></svg>';

const el = (tag: string, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export interface StageCard {
  root: HTMLElement;
  dv: HTMLElement;
  fuel: HTMLElement;
  fuelBar: HTMLElement;
  oxBar: HTMLElement;
  /** Below the items: hangar performance lines, warnings. */
  extra: HTMLElement;
}

/**
 * A card for stage e. locked: already fired (in flight), or not one's own to set: it isn't draggable and has no menu.
 */
export function stageCard(
  e: number,
  items: StageItem[],
  locked: boolean,
): StageCard {
  const group = items.length > 1;
  const root = el(
    "div",
    `sl-card${group ? " group" : ""}${locked ? " locked" : ""}`,
  );
  root.dataset.e = String(e);
  const hd = el("div", "sl-hd");
  const grip = el("span", "sl-grip");
  grip.innerHTML = GRIP;
  grip.dataset.grip = "stage";
  grip.title = group
    ? "Drag the group"
    : "Drag to reorder · drop on a stage to group";
  const item = (it: StageItem, inGroup: boolean) => {
    const r = el("span", `sl-it ${it.kind}`);
    r.dataset.ids = it.ids.join(",");
    if (inGroup) {
      const g = el("span", "sl-grip");
      g.innerHTML = GRIP;
      g.dataset.grip = "item";
      g.title = "Drag out of the group";
      r.append(g);
    }
    r.append(
      el("i", "sl-ic", ICON[it.kind]),
      el("span", "sl-name", `${it.name}${it.n > 1 ? ` ×${it.n}` : ""}`),
    );
    return r;
  };
  hd.append(grip, el("span", "sl-n", String(e + 1)));
  if (group) {
    hd.append(el("span", "sl-sum"));
  } else if (items[0]) hd.append(item(items[0], false));
  const dv = el("span", "sl-dv num");
  hd.append(dv);
  root.append(hd);
  if (group) {
    const list = el("div", "sl-items");
    for (const it of items) list.append(item(it, true));
    root.append(list);
  }
  const extra = el("div", "sl-extra");
  const fuel = el("div", "fuel");
  const fuelBar = el("i");
  const oxBar = el("i", "ox");
  fuel.append(fuelBar, oxBar);
  fuel.title = "Fuel · oxidiser";
  root.append(extra, fuel);
  return { root, dv, fuel, fuelBar, oxBar, extra };
}

/** What is dragged: a whole stage, or some parts (an item) out of stage e. */
export interface DragSrc {
  e: number;
  ids: number[] | null;
}
/** Where it lands: a new place before stage `before` (n: the end), or into stage `into`. */
export type DropDst = { before: number } | { into: number };
export interface StageDragHooks {
  drop(src: DragSrc, dst: DropDst): void;
  /** Right-click or long-press on a card (ids: the item under the pointer, null for the card). */
  menu(x: number, y: number, src: DragSrc): void;
}

/** Drag, drop and menus for the cards inside `list` (bound once; cards can be rebuilt freely). */
export class StageDrag {
  private ghost = el("div", "sl-ghost");
  private line = el("div", "sl-line");
  private drag: {
    src: DragSrc;
    id: number;
    x0: number;
    y0: number;
    dx: number;
    dy: number;
    on: boolean;
    from: HTMLElement;
    touch: boolean;
  } | null = null;
  private dst: DropDst | null = null;
  private press = 0;
  private pressAt = [0, 0];
  private lastMenu = 0;
  /** True while a drag is running (the palette holds its rebuilds until the drop). */
  get active() {
    return !!this.drag?.on;
  }

  constructor(
    private list: HTMLElement,
    private h: StageDragHooks,
  ) {
    document.body.append(this.ghost, this.line);
    list.addEventListener("pointerdown", (e) => this.down(e));
    list.addEventListener("pointermove", (e) => this.move(e));
    list.addEventListener("pointerup", (e) => this.up(e));
    list.addEventListener("pointercancel", () => this.cancel());
    list.addEventListener("lostpointercapture", () => {
      if (this.drag && !this.drag.on) this.drag = null;
    });
    list.addEventListener("contextmenu", (e) => {
      const src = this.srcAt(e.target as HTMLElement, false);
      e.preventDefault();
      // A long-press already opened it (Android sends contextmenu as well).
      if (!src || performance.now() - this.lastMenu < 800) return;
      this.cancel();
      this.h.menu(e.clientX, e.clientY, src);
    });
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (this.drag?.on && e.code === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.cancel();
        }
      },
      true,
    );
  }

  /** The stage (or, on an item of a group, the item) under t; grips decide between the two. */
  private srcAt(
    t: HTMLElement,
    gripOnly: boolean,
  ): (DragSrc & { from: HTMLElement }) | null {
    const card = t.closest<HTMLElement>(".sl-card");
    if (!card || card.classList.contains("locked") || !this.list.contains(card))
      return null;
    const grip = t.closest<HTMLElement>(".sl-grip");
    if (gripOnly && !grip) return null;
    const it = t.closest<HTMLElement>(".sl-items .sl-it");
    const asItem = it && (!grip || grip.dataset.grip === "item");
    return {
      e: Number(card.dataset.e),
      ids: asItem ? it.dataset.ids!.split(",").map(Number) : null,
      from: asItem ? it : card,
    };
  }

  private down(e: PointerEvent) {
    if (e.button !== 0 || this.drag) return;
    const t = e.target as HTMLElement;
    if (t.closest("button, input")) return;
    const touch = e.pointerType !== "mouse";
    // Touch: the grips drag at once (anywhere else the list scrolls); a long press opens the menu.
    let src = this.srcAt(t, touch);
    if (src && src.e < 0) src = null; // the launch infrastructure card has a menu but doesn't move
    const any = touch ? this.srcAt(t, false) : src;
    if (touch && any) {
      clearTimeout(this.press);
      this.pressAt = [e.clientX, e.clientY];
      this.press = window.setTimeout(() => {
        if (this.drag?.on) return;
        this.drag = null;
        this.lastMenu = performance.now();
        this.h.menu(e.clientX, e.clientY, any);
      }, 480);
    }
    if (!src) return;
    const r = src.from.getBoundingClientRect();
    this.drag = {
      src: { e: src.e, ids: src.ids },
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      on: false,
      from: src.from,
      touch,
    };
    if (!touch) e.preventDefault(); // no text selection
  }

  private move(e: PointerEvent) {
    const d = this.drag;
    if (
      this.press &&
      Math.hypot(e.clientX - this.pressAt[0], e.clientY - this.pressAt[1]) > 8
    ) {
      clearTimeout(this.press);
      this.press = 0;
    }
    if (e.pointerId !== d?.id) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
      d.on = true;
      clearTimeout(this.press);
      this.press = 0;
      this.list.setPointerCapture(e.pointerId);
      const r = d.from.getBoundingClientRect();
      this.ghost.replaceChildren(d.from.cloneNode(true));
      this.ghost.style.width = `${r.width}px`;
      this.ghost.classList.add("on");
      d.from.classList.add("sl-dragging");
      document.body.classList.add("sl-grabbing");
    }
    this.ghost.style.transform = `translate(${e.clientX - d.dx}px, ${e.clientY - d.dy}px)`;
    // Keep scrolling while held near the list's top or bottom edge.
    const lr = this.list.getBoundingClientRect();
    if (e.clientY < lr.top + 16) this.list.scrollTop -= 8;
    else if (e.clientY > lr.bottom - 16) this.list.scrollTop += 8;
    this.target(e.clientY);
  }

  /** Pick the drop under y: the middle of a card groups, its edges and the gaps insert. */
  private target(y: number) {
    const d = this.drag!;
    const cards = [
      ...this.list.querySelectorAll<HTMLElement>(
        ".sl-card:not(.locked):not(.infra)",
      ),
    ];
    for (const c of this.list.querySelectorAll(".sl-into"))
      c.classList.remove("sl-into");
    this.dst = null;
    if (!cards.length) return this.show(null);
    const n = Number(cards[cards.length - 1].dataset.e) + 1;
    let dst: DropDst = { before: n };
    let lineAt = cards[cards.length - 1].getBoundingClientRect().bottom + 1.5;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      const e = Number(c.dataset.e);
      const edge = Math.min(9, r.height * 0.28);
      if (y < r.top + edge) {
        dst = { before: e };
        lineAt = r.top - 1.5;
        break;
      }
      if (y <= r.bottom - edge) {
        dst = { into: e };
        break;
      }
      if (y <= r.bottom) {
        dst = { before: e + 1 };
        lineAt = r.bottom + 1.5;
        break;
      }
    }
    // Drops that change nothing show nothing.
    const s = d.src;
    const whole = s.ids === null;
    if (
      "into" in dst
        ? dst.into === s.e
        : whole && (dst.before === s.e || dst.before === s.e + 1)
    ) {
      return this.show(null);
    }
    this.dst = dst;
    if ("into" in dst) {
      this.list
        .querySelector(`.sl-card[data-e="${dst.into}"]`)
        ?.classList.add("sl-into");
      this.show(null);
    } else this.show(lineAt);
  }

  private show(y: number | null) {
    this.line.classList.toggle("on", y !== null);
    if (y === null) return;
    const r = this.list.getBoundingClientRect();
    this.line.style.transform = `translate(${r.left + 4}px, ${y - 1}px)`;
    this.line.style.width = `${r.width - 8}px`;
  }

  private up(e: PointerEvent) {
    clearTimeout(this.press);
    this.press = 0;
    const d = this.drag;
    if (e.pointerId !== d?.id) return;
    const dst = this.dst;
    this.cancel();
    if (d.on && dst) this.h.drop(d.src, dst);
  }

  private cancel() {
    clearTimeout(this.press);
    this.press = 0;
    if (this.drag?.on) {
      this.drag.from.classList.remove("sl-dragging");
      document.body.classList.remove("sl-grabbing");
    }
    this.drag = null;
    this.dst = null;
    this.ghost.classList.remove("on");
    this.ghost.replaceChildren();
    this.show(null);
    for (const c of this.list.querySelectorAll(".sl-into"))
      c.classList.remove("sl-into");
  }
}
