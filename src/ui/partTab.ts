/**
 * Parts chosen in flight (a click or tap on the ship) show in the Environment card: it gets two tabs,
 * Part and Environment, and opens on Part. ✕ lets go of them all, and the tabs go with them.
 * Each part is a pane that folds under its title, several open at once, with the rows its own menu has
 * (main's partMenuFor). An icon in the title chooses the parts like it too.
 */
import { alike } from "../sim/vec";
import { bindIcon, holdFolds, menuRows, rowsKey, type Menu } from "./partMenu";

type Build = (i: number) => Menu | null;

const el = (tag: string, cls: string, text = "") => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};

/** Choose the parts like it: three of one shape, the front one ticked. */
const LIKE =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="1.5" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".55"/><rect x="3.5" y="3.5" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".8"/><rect x="1.5" y="5.5" width="9" height="9" rx="2" fill="var(--panel-bg-strong)" stroke="currentColor" stroke-width="1.3"/><path d="M3.8 10l1.8 1.8 3-3.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export class PartTab {
  /** The parts chosen, in the order they were. */
  chosen: number[] = [];
  private readonly bar = el("div", "env-tabs part-tabs");
  private readonly partBtn = el("button", "env-tab", "Part");
  private readonly count = el("span", "part-n");
  private readonly envBtn = el("button", "env-tab", "Environment");
  private readonly page = el("div", "part-tab");
  private onParts = true;
  private last: unknown = null;
  private pressed = false;
  /** The panes folded shut. */
  private readonly shut = new Set<number>();
  /** Each open pane's fold defaults, as they were when it was opened. */
  private readonly held = new Map<number, Map<string, boolean>>();

  constructor(
    private readonly card: HTMLElement,
    private readonly build: Build,
    /** The parts of the ship like this one (itself too). */
    private readonly like: (i: number) => number[],
  ) {
    const x = el("button", "env-auto part-x", "✕");
    x.title = "Let go of the parts";
    x.setAttribute("aria-label", "Let go of the parts");
    x.onclick = () => this.clear();
    this.partBtn.append(this.count);
    this.partBtn.onclick = () => this.pick(true);
    this.envBtn.onclick = () => this.pick(false);
    this.bar.setAttribute("role", "tablist");
    for (const b of [this.partBtn, this.envBtn]) b.setAttribute("role", "tab");
    this.bar.append(this.partBtn, this.envBtn, x);
    this.bar.hidden = this.page.hidden = true;
    card.insertBefore(this.bar, card.querySelector(".env-body"));
    card.insertBefore(this.page, this.bar.nextSibling);
    // Not redrawn under a press: replacing a button would lose its click.
    this.page.addEventListener("pointerdown", () => (this.pressed = true));
    // Caught on the way down: the card's own handlers stop it from reaching the window.
    for (const ev of ["pointerup", "pointercancel"])
      addEventListener(
        ev,
        () => setTimeout(() => (this.pressed = false)),
        true,
      );
  }

  /** Its bar and its page, for a pane of the column (app/leftColumn.ts). */
  get pieces() {
    return [this.bar, this.page];
  }
  /** In or out of the chosen; a newly chosen one opens the Part tab. */
  toggle(i: number) {
    this.held.delete(i);
    const at = this.chosen.indexOf(i);
    if (at >= 0) this.chosen.splice(at, 1);
    else {
      this.chosen.push(i);
      this.shut.delete(i);
      this.onParts = true;
    }
    this.last = null;
  }
  clear() {
    this.chosen = [];
    this.shut.clear();
    this.held.clear();
    this.last = null;
  }
  /** All the parts like this one chosen; if they already are, the others let go. */
  private similar(i: number) {
    const all = this.like(i);
    if (all.every((k) => this.chosen.includes(k)))
      this.chosen = this.chosen.filter((k) => k === i || !all.includes(k));
    else
      for (const k of all) {
        if (!this.chosen.includes(k)) {
          this.chosen.push(k);
          this.held.delete(k);
          this.shut.add(k); // they come folded: the one already open stays the one to read
        }
      }
    this.last = null;
  }
  private pick(parts: boolean) {
    this.onParts = parts;
    this.last = null;
  }

  private of: object | null = null;
  private at = 0;
  /** Called each frame, looks ten times a second, or at once after a change here: drops parts that are gone (build gives null), all of them for another ship (of), then draws what changed. */
  tick(of: object | null = this.of) {
    if (of !== this.of) {
      this.of = of;
      this.clear();
    }
    if (!this.chosen.length && this.bar.hidden) return; // nothing to show, and nothing shown
    const t = performance.now();
    const due = this.onParts && !this.last;
    if (this.chosen.length && !due && t - this.at < 100) return;
    this.at = t;
    const now = this.chosen.map((i) => ({ i, m: this.build(i) }));
    const gone = now.filter((x) => !x.m).length;
    if (gone) this.chosen = now.filter((x) => x.m).map((x) => x.i);
    const any = this.chosen.length > 0;
    const parts = any && this.onParts;
    if (this.bar.hidden === any) this.bar.hidden = !any;
    if (this.page.hidden === parts) this.page.hidden = !parts;
    this.card.classList.toggle("parts-on", parts);
    this.partBtn.classList.toggle("on", parts);
    this.envBtn.classList.toggle("on", any && !parts);
    for (const [b, on] of [
      [this.partBtn, parts],
      [this.envBtn, any && !parts],
    ] as const)
      if (b.getAttribute("aria-selected") !== String(on))
        b.setAttribute("aria-selected", String(on));
    if (this.count.textContent !== String(this.chosen.length))
      this.count.textContent = String(this.chosen.length);
    if (!parts || this.pressed || this.busy) return;
    const menus = now.flatMap((x) => {
      if (!x.m) return [];
      if (this.shut.has(x.i)) this.held.delete(x.i);
      const held = this.held.get(x.i) ?? new Map<string, boolean>();
      this.held.set(x.i, held);
      return [{ ...x.m, i: x.i, rows: holdFolds(x.m.rows, held) }];
    });
    const key = menus.map((m) => {
      const like = this.like(m.i);
      return this.shut.has(m.i)
        ? [m.title, m.sub, like.length]
        : [
            m.title,
            m.sub,
            like.every((k) => this.chosen.includes(k)),
            like.length,
            rowsKey(m.rows),
          ];
    });
    if (alike(key, this.last)) {
      // (the mass goes down as it burns: written in place, no pane drawn anew for it)
      menus.forEach((m, k) => {
        const e = this.page.children[k]?.querySelector(".part-head .pm-mass");
        if (e && m.mass && e.textContent !== m.mass) e.textContent = m.mass;
      });
      return;
    }
    this.last = key;
    const redraw = () => {
      this.last = null;
      this.tick();
    };
    this.page.replaceChildren(
      ...menus.map((m) => {
        const open = !this.shut.has(m.i);
        const box = el("div", `part-one${open ? " open" : ""}`);
        const head = el("div", "pm-title part-head pm-fold");
        head.setAttribute("role", "button");
        head.setAttribute("aria-expanded", String(open));
        head.tabIndex = 0;
        const who = el("span", "part-who");
        who.append(el("span", "part-name", m.title));
        if (m.sub) who.append(el("span", "pm-sub", m.sub));
        head.append(who);
        if (m.mass) head.append(el("span", "pm-mass", m.mass));
        head.onclick = () => {
          if (open) this.shut.add(m.i);
          else this.shut.delete(m.i);
          redraw();
        };
        head.onkeydown = (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            head.click();
          }
        };
        const like = this.like(m.i);
        if (like.length > 1) {
          const all = like.every((k) => this.chosen.includes(k));
          const b = el("button", `part-like${all ? " on" : ""}`);
          b.innerHTML = LIKE;
          b.title = all
            ? "Let go of the others like it"
            : `Choose all ${like.length} like it`;
          b.setAttribute("aria-label", b.title);
          b.onclick = (e) => {
            e.stopPropagation();
            this.similar(m.i);
            redraw();
          };
          head.append(b);
        }
        if (open) head.append(...bindIcon(m.rows, redraw));
        box.append(head);
        if (open)
          box.append(...menuRows(m.rows, redraw, (on) => (this.pressed = on)));
        return box;
      }),
    );
  }
  /** A name being typed or a list open: a redraw would throw it away. */
  private get busy() {
    const a = document.activeElement;
    return (
      (a instanceof HTMLSelectElement ||
        (a instanceof HTMLInputElement && a.type === "text")) &&
      this.page.contains(a)
    );
  }
}
