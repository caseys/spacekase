/**
 * The part menu: right-click (two-finger click) a part of the vessel in flight for its name and
 * whatever it can do (legs, propellant, engine on/off and thrust limit, lights, parachute...).
 * main.ts fills it; this only shows it at the pointer and closes it on outside clicks or Escape.
 */
import { titled } from "./info";
/** Which action button (1..10, null: none) an action is on, and a way to move it (src/modules/buttons.ts). */
export interface Bind {
  on: number | null;
  set: (button: number | null) => void;
}
/** Green, yellow or red: fine, look out, trouble. */
export type Tone = "good" | "warn" | "bad";
export type MenuRow =
  | { kind: "info"; text: string; tone?: Tone }
  /** Something drawn by its own code. key: what it shows now, so that the same is not drawn again. */
  | { kind: "node"; key: string; make: () => HTMLElement }
  /** A title over the rows that follow. */
  | { kind: "heading"; text: string }
  /** A name at the left and what it is at the right. level: a bar under it, 0 to 1. */
  | {
      kind: "value";
      label: string;
      value: string;
      tone?: Tone;
      level?: number;
    }
  /** Several side by side: actions, or one of a few (on: the one chosen). */
  | {
      kind: "buttons";
      items: { label: string; on?: boolean; act: () => void }[];
    }
  | {
      kind: "button";
      label: string;
      on?: boolean;
      act: () => void;
      bind?: Bind;
    }
  /** An on/off switch. */
  | { kind: "toggle"; label: string; on: boolean; act: () => void; bind?: Bind }
  /** Something to tick off. note: a few dim words under it. remove: with a small ✕ that does this. */
  | {
      kind: "check";
      label: string;
      on: boolean;
      act: () => void;
      note?: string;
      remove?: () => void;
    }
  /** Only the choice of action button, for an action the part has no row for. */
  | { kind: "bind"; label: string; bind: Bind }
  /** A short text, set when it is entered. hint: shown while it is empty. clear: it is empty again after that, to add one thing after another. */
  | {
      kind: "text";
      label: string;
      value: string;
      /** The name of an action button: there while buttons are being given out. */
      names?: boolean;
      hint?: string;
      clear?: boolean;
      max: number;
      set: (text: string) => void;
    }
  /** A colour picker. set runs as it's picked. */
  | { kind: "color"; label: string; value: string; set: (hex: string) => void }
  /** One of a list. */
  | {
      kind: "choice";
      label: string;
      value: string;
      options: { id: string; name: string }[];
      set: (id: string) => void;
      bind?: Bind;
      /** What the options mean, a paragraph each: behind a small "i". */
      about?: string[];
    }
  /** 0 to 1, shown as a percentage; or with min and max, a number in that range (step, and unit written after it). show: its value in words. done: it was let go there. */
  | {
      kind: "slider";
      label: string;
      value: number;
      set: (v: number) => void;
      min?: number;
      max?: number;
      step?: number;
      unit?: string;
      show?: (v: number) => string;
      done?: (v: number) => void;
      bind?: Bind;
    };

const h = (t: string, cls: string, txt = "") => {
  const e = document.createElement(t);
  e.className = cls;
  e.textContent = txt;
  return e;
};
/** What rows look like now: the same text, nothing to draw anew. */
export const rowsKey = (rows: MenuRow[]) =>
  JSON.stringify(
    rows.map((r) => [
      r.kind === "node"
        ? [r.key]
        : r.kind === "info" || r.kind === "heading"
          ? [r.kind, r.text, "tone" in r ? r.tone : 0]
          : r.kind === "value"
            ? [r.label, r.value, r.tone, r.level?.toFixed(2)]
            : r.kind === "buttons"
              ? r.items.map((x) => [x.label, x.on])
              : r.kind === "check"
                ? [r.label, r.note, r.on]
                : r.kind === "button" || r.kind === "toggle"
                  ? [r.kind, r.label, r.on]
                  : r.kind === "color" || r.kind === "bind"
                    ? [r.label]
                    : r.kind === "choice" || r.kind === "text"
                      ? [r.label, r.value]
                      : [r.label, r.value.toFixed(2)],
      "bind" in r ? r.bind?.on : 0,
      binding,
    ]),
  );
/** Buttons are being given out: each action shows the one it is on. Off, the menus say nothing of them. */
let binding = false;
const KEYS =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="12" height="12" rx="3"/><circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none"/></svg>';
/** The icon at the top of a part's menu that shows and hides the action buttons (none: nothing there can go on one). */
export function bindIcon(rows: MenuRow[], redraw: () => void) {
  if (!rows.some((r) => "bind" in r && r.bind)) return [];
  const b = document.createElement("button");
  b.type = "button";
  b.className = `pm-keys${binding ? " on" : ""}`;
  b.innerHTML = KEYS;
  b.title = "Action buttons";
  b.setAttribute("aria-label", b.title);
  b.setAttribute("aria-pressed", String(binding));
  b.onclick = (e) => {
    e.stopPropagation();
    binding = !binding;
    redraw();
  };
  return [b];
}
/** The controls for some rows (also used by the builder's part panel). redraw: one was used; sliding: a slider is held. */
export function menuRows(
  rows: MenuRow[],
  redraw: () => void,
  sliding: (on: boolean) => void = () => {},
): HTMLElement[] {
  const shown = binding
    ? rows
    : rows.filter((r) => r.kind !== "bind" && !(r.kind === "text" && r.names));
  return shown.map((r) => {
    const row = menuRow(r, redraw, sliding);
    if (!binding || !("bind" in r) || !r.bind || r.kind === "bind") return row;
    const box = h("div", "pm-bound");
    box.append(row, binder(r.bind, redraw));
    return box;
  });
}
/** The small square beside an action: the number of its button, or nothing. */
function binder(b: Bind, redraw: () => void) {
  const s = document.createElement("select");
  s.className = `pm-bind${b.on === null ? "" : " on"}`;
  s.title = "Action button (Alt+number in flight)";
  s.setAttribute("aria-label", "Action button");
  s.append(
    new Option("", ""),
    ...Array.from(
      { length: 10 },
      (_, i) => new Option(String(i + 1), String(i + 1)),
    ),
  );
  s.value = b.on === null ? "" : String(b.on);
  s.onchange = () => {
    b.set(s.value ? +s.value : null);
    redraw();
  };
  return s;
}
function menuRow(
  r: MenuRow,
  redraw: () => void,
  sliding: (on: boolean) => void,
): HTMLElement {
  if (r.kind === "bind") {
    const box = h("div", "pm-bound");
    box.append(h("span", "", r.label), binder(r.bind, redraw));
    return box;
  }
  if (r.kind === "text") {
    const row = h("label", "pm-choice");
    const t = document.createElement("input");
    t.type = "text";
    t.maxLength = r.max;
    t.value = r.value;
    t.className = "pm-text";
    t.placeholder = r.hint ?? "";
    t.onchange = () => {
      const { value } = t;
      if (r.clear) {
        if (!value.trim()) return;
        t.value = "";
      }
      r.set(value);
      redraw();
    };
    // Entered, the keys are the game's again, unless there is more to add.
    t.onkeydown = (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      if (r.clear) t.dispatchEvent(new Event("change"));
      else t.blur();
    };
    row.append(h("span", "", r.label), t);
    return row;
  }
  if (r.kind === "node") return r.make();
  const tone = "tone" in r && r.tone ? ` tone-${r.tone}` : "";
  if (r.kind === "info") return h("div", `pm-info${tone}`, r.text);
  if (r.kind === "heading") return h("div", "pm-heading", r.text);
  if (r.kind === "value") {
    const row = h("div", `pm-value${tone}`);
    row.append(h("span", "", r.label), h("b", "", r.value));
    if (r.level !== undefined) {
      const bar = h("i", "pm-level");
      bar.style.setProperty(
        "--level",
        String(Math.max(0, Math.min(1, r.level || 0))),
      );
      row.append(bar);
    }
    return row;
  }
  if (r.kind === "buttons") {
    const row = h("div", "pm-buttons");
    row.append(
      ...r.items.map((x) => menuRow({ kind: "button", ...x }, redraw, sliding)),
    );
    return row;
  }
  if (r.kind === "button") {
    const b = h(
      "button",
      `pm-btn${r.on ? " on" : ""}`,
      r.label,
    ) as HTMLButtonElement;
    b.onclick = () => {
      r.act();
      redraw();
    };
    return b;
  }
  if (r.kind === "toggle") {
    const b = h("button", `pm-tog${r.on ? " on" : ""}`) as HTMLButtonElement;
    b.setAttribute("role", "switch");
    b.setAttribute("aria-checked", String(r.on));
    b.append(h("span", "", r.label), h("i", "pm-sw"));
    b.onclick = () => {
      r.act();
      redraw();
    };
    return b;
  }
  if (r.kind === "check") {
    const row = h("div", `pm-check${r.on ? " on" : ""}`);
    const b = h("button", "pm-tick") as HTMLButtonElement;
    b.setAttribute("role", "checkbox");
    b.setAttribute("aria-checked", String(r.on));
    b.append(h("i", "pm-box"), h("span", "", r.label));
    if (r.note) b.append(h("small", "", r.note));
    b.onclick = () => {
      r.act();
      redraw();
    };
    row.append(b);
    const { remove } = r;
    if (remove) {
      const x = h("button", "pm-x", "✕") as HTMLButtonElement;
      x.title = "Remove";
      x.setAttribute("aria-label", `Remove ${r.label}`);
      x.onclick = () => {
        remove();
        redraw();
      };
      row.append(x);
    }
    return row;
  }
  if (r.kind === "choice") {
    const row = h("label", "pm-choice");
    const s = document.createElement("select");
    s.append(...r.options.map((o) => new Option(o.name, o.id)));
    s.value = r.value;
    s.onchange = () => {
      r.set(s.value);
      redraw();
    };
    row.append(h("span", "", r.label), s);
    if (!r.about) return row;
    const box = h("div", "pm-about");
    box.append(...titled(row, `choice ${r.label}`, r.label, r.about));
    return box;
  }
  const inp = document.createElement("input");
  if (r.kind === "color") {
    const row = h("label", "pm-color");
    inp.type = "color";
    inp.value = r.value;
    inp.oninput = () => r.set(inp.value);
    inp.onchange = redraw;
    row.append(h("span", "", r.label), inp);
    return row;
  }
  const row = h("label", "pm-slider");
  const ranged = r.min !== undefined && r.max !== undefined;
  const unit = r.unit ?? "";
  const show = (v: number) =>
    r.show
      ? r.show(v)
      : ranged
        ? `${Math.abs(v) < 1000 ? +v.toPrecision(6) : (+v.toPrecision(6)).toLocaleString("en")}${unit}`
        : `${Math.round(v * 100)}%`;
  const lab = h("span", "", `${r.label} ${show(r.value)}`);
  inp.type = "range";
  if (ranged) {
    inp.min = String(r.min);
    inp.max = String(r.max);
    inp.step = String(r.step ?? (r.max! - r.min!) / 100);
    inp.value = String(r.value);
  } else {
    inp.min = "0";
    inp.max = "100";
    inp.value = String(Math.round(r.value * 100));
  }
  inp.onpointerdown = () => sliding(true);
  inp.oninput = () => {
    const v = ranged ? Number(inp.value) : Number(inp.value) / 100;
    r.set(v);
    lab.textContent = `${r.label} ${show(v)}`;
  };
  inp.onchange = () => {
    sliding(false);
    if (!r.done) return;
    r.done(ranged ? Number(inp.value) : Number(inp.value) / 100);
    redraw();
  };
  row.append(lab, inp);
  return row;
}

/** What a menu shows now; null: what it is about is gone, and so is the menu. */
type Build = () => { title: string; sub: string; rows: MenuRow[] } | null;
export class PartMenu {
  private static one: PartMenu | null = null;
  /** The one menu, shared by the part menu (flight) and the staging palette (flight and hangar). */
  static get shared() {
    return (PartMenu.one ??= new PartMenu());
  }
  readonly root = document.createElement("div");
  private open = false;
  /** Re-run while open so readouts stay live (propellant, state). */
  private refresh: Build | null = null;
  private sliding = false;
  private pressed = false;

  /** kept: it stays open, beside others, until it is closed; its title moves it. */
  constructor(private readonly kept = false) {
    this.root.className = `part-menu${kept ? " kept" : ""}`;
    if (!kept) this.root.id = "partMenu";
    document.body.appendChild(this.root);
    if (kept) this.movable();
    // Nor while a button is held down: replacing it would lose the click. A slider let go of where it was says nothing itself.
    this.root.addEventListener("pointerdown", () => {
      this.pressed = true;
    });
    for (const ev of ["pointerup", "pointercancel"]) {
      addEventListener(
        ev,
        () =>
          setTimeout(() => {
            this.pressed = false;
            if (this.sliding) {
              this.sliding = false;
              this.last = "";
            }
          }),
        { signal: this.gone.signal },
      );
    }
    addEventListener(
      "pointerdown",
      (e) => {
        if (this.open && !this.kept && !this.root.contains(e.target as Node))
          this.hide();
      },
      { capture: true, signal: this.gone.signal },
    );
    addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (this.open && e.code === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.hide();
        }
      },
      { capture: true, signal: this.gone.signal },
    );
  }
  private readonly gone = new AbortController();
  get isOpen() {
    return this.open;
  }
  private movable() {
    this.root.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest(".pm-title") || t.closest(".pm-x")) return;
      const at = this.root.getBoundingClientRect();
      const dx = at.left - e.clientX;
      const dy = at.top - e.clientY;
      const stop = new AbortController();
      addEventListener(
        "pointermove",
        (m: PointerEvent) => this.put(m.clientX + dx, m.clientY + dy),
        {
          signal: stop.signal,
        },
      );
      for (const ev of ["pointerup", "pointercancel"]) {
        addEventListener(ev, () => stop.abort(), { signal: stop.signal });
      }
    });
  }
  private put(x: number, y: number) {
    const r = this.root.getBoundingClientRect();
    this.root.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    this.root.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  }

  show(x: number, y: number, build: Build) {
    this.refresh = build;
    this.open = true;
    this.last = ""; // a fresh menu, even if it reads the same as the last one
    this.root.classList.add("open");
    this.render();
    this.put(x + 8, y + 8);
  }
  /** When a click outside last closed it, so that same click needn't open another. */
  closedAt = -Infinity;
  hide() {
    if (this.open) this.closedAt = performance.now();
    this.open = false;
    this.refresh = null;
    this.root.classList.remove("open");
    if (this.kept) {
      this.gone.abort();
      this.root.remove();
    }
  }
  /** A name being typed, or a list being chosen from: a redraw would throw it away. */
  private get busy() {
    const a = document.activeElement;
    return (
      (a instanceof HTMLSelectElement ||
        (a instanceof HTMLInputElement && a.type === "text")) &&
      this.root.contains(a)
    );
  }
  /** Called each frame by main: refreshes the readouts (not while a control is in use). */
  tick() {
    if (this.open && !this.sliding && !this.pressed && !this.busy)
      this.render();
  }

  private last = "";
  private render() {
    if (!this.refresh) return;
    const now = this.refresh();
    if (!now) return this.hide();
    const { title, sub, rows } = now;
    const key = JSON.stringify([title, sub, rowsKey(rows)]);
    if (key === this.last) return;
    this.last = key;
    const again = () => {
      this.last = "";
      this.render();
    };
    const kids: HTMLElement[] = [h("div", "pm-title", title)];
    kids[0].append(...bindIcon(rows, again));
    if (this.kept) {
      const x = h("button", "pm-x", "✕") as HTMLButtonElement;
      x.title = "Close";
      x.onclick = () => this.hide();
      kids[0].append(x);
    }
    if (sub) kids.push(h("div", "pm-sub", sub));
    kids.push(
      ...menuRows(rows, again, (on) => {
        this.sliding = on;
        if (!on) this.last = "";
      }),
    );
    this.root.replaceChildren(...kids);
    // More rows than before: it may not reach past the edge of the window.
    if (rows.length !== this.rows) {
      this.rows = rows.length;
      const at = this.root.getBoundingClientRect();
      this.put(at.left, at.top);
    }
  }
  private rows = 0;
}
