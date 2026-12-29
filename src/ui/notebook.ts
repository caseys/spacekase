import { BODIES } from "../sim/bodies";
import { el } from "./worlds";
import { pageLines, worldsKnown, type Notebook } from "../science/notebook";

/** The notebook: what has been found out about each world, and who found it first. */
export class NotebookPanel {
  private readonly root = el("div", "pal");
  constructor(
    private readonly book: Notebook,
    private readonly when: (t: number) => string,
  ) {
    this.root.id = "notebook";
    this.root.hidden = true;
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-label", "Notebook");
    document.body.append(this.root);
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (e.key === "Escape" && this.open) {
          e.stopImmediatePropagation();
          this.hide();
        }
      },
      true,
    );
    addEventListener(
      "pointerdown",
      (e) => {
        if (this.open && !this.root.contains(e.target as Node)) this.hide();
      },
      true,
    );
  }
  /** Shown only once there is something in the notebook: nothing in it is worth a button. Looked at once a second. */
  whenFull(e: HTMLElement) {
    const look = () => (e.hidden = !worldsKnown(this.book).length);
    look();
    setInterval(look, 1000);
    return e;
  }
  get open() {
    return !this.root.hidden;
  }
  hide() {
    this.root.hidden = true;
  }
  show(first?: number) {
    const all = worldsKnown(this.book).sort(
      (a, b) => Number(b.id === first) - Number(a.id === first) || a.id - b.id,
    );
    const hd = el("div", "pal-hd");
    const x = el("button", "nb-x", "×");
    x.setAttribute("aria-label", "Close");
    x.onclick = () => this.hide();
    hd.append(el("span", "pal-title", "Notebook"), x);
    const list = el("div", "nb-list");
    if (first !== undefined && !this.book.page(BODIES[first]))
      list.append(this.page(first));
    list.append(...all.map((b) => this.page(b.id)));
    if (!list.children.length) {
      list.append(
        el(
          "p",
          "nb-none",
          "Nothing yet. Put a counter or another instrument on a ship and fly.",
        ),
      );
    }
    this.root.replaceChildren(hd, list);
    this.root.hidden = false;
  }
  private page(id: number) {
    const b = BODIES[id];
    const s = el("section");
    const p = this.book.page(b);
    s.append(
      el("h3", "", b.name),
      ...pageLines(this.book, b).map((x) => el("p", "", x)),
    );
    if (p?.by) {
      s.append(
        el(
          "p",
          "nb-by",
          `First measured by ${p.by.who ? `${p.by.who} on ` : ""}${p.by.ship}, ${this.when(p.by.t)}`,
        ),
      );
    }
    return s;
  }
}
