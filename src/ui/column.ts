/**
 * The column along the left side of a big screen: every palette is a pane in it, folded under a title that is always to be
 * seen, with its most important figure. What stands over and under the panes stays put: the screens' tabs, the ship, and the
 * buttons for what comes next. app/leftColumn.ts fills the one for flight and the map, editor/edColumn.ts the builder's.
 * On a phone held upright it is a sheet along the bottom (body.sheet): the titles are a row of tabs, one pane is open at a
 * time, and it can be lowered to just that row.
 */

export interface PaneSpec {
  id: string;
  title: string;
  /** What is inside its 24 by 24 picture. */
  icon: string;
  /** Panes of one group stand together, with a gap to the next. */
  group: number;
  /** It stands at the foot of the column, under what scrolls, and is always in reach. */
  docked?: true;
}
/** What a title says beside the name. alarm: "!" near a limit, "!!" past it. */
export interface Figure {
  text: string;
  alarm?: "warn" | "danger" | undefined;
  /** It says more than the name does, where there is room for one of them only. */
  tells?: boolean;
}
export interface ColumnTab {
  id: string;
  label: string;
  icon: string;
  tip: string;
}
interface Pane {
  spec: PaneSpec;
  title: HTMLButtonElement;
  name: HTMLElement;
  figure: HTMLElement;
  body: HTMLElement;
  /** There is something in it now. */
  has: boolean;
}

export const svg = (inner: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
export const COLUMN_ICONS = {
  build:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-8 8l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 8-8z"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/>',
  ship: '<path d="M12 2c3.5 3 5 7 5 11v4H7v-4c0-4 1.5-8 5-11zM7 13l-3 4v3l3-3M17 13l3 4v3l-3-3"/>',
  world:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 2.6 4.2 5.6 4.2 9s-1.2 6.4-4.2 9c-3-2.6-4.2-5.6-4.2-9S9 5.6 12 3z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  flight: '<circle cx="12" cy="12" r="9"/><path d="M3 12h5l4 3 4-3h5"/>',
  mission: '<path d="M5 21V4M5 4h12l-3 4 3 4H5"/>',
  suit: '<circle cx="12" cy="7" r="4.5"/><path d="M8 6.5h8M5 21v-4a5 5 0 0 1 5-4h4a5 5 0 0 1 5 4v4"/>',
  target:
    '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  maneuver:
    '<circle cx="6.5" cy="17.5" r="3"/><path d="M9 15L19 5M12.5 5H19v6.5"/>',
  autopilot: '<path d="M4 18a8 8 0 1 1 16 0M12 18l4-6"/>',
  parts:
    '<rect x="3" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8"/>',
  picked: '<path d="M5 3l14 8-6.5 1.8L9 19z"/>',
  staging: '<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  supplies:
    '<rect x="3" y="8" width="16" height="9" rx="2"/><path d="M22 11v3M7 11v3M11 11v3"/>',
  crew: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7"/>',
  buttons:
    '<rect x="3" y="6" width="18" height="12" rx="6"/><circle cx="9" cy="12" r="2.5"/>',
  infra: '<path d="M3 21h18M5 21V9l6-4v16M11 21V11h8v10M14 14h2M14 17h2"/>',
  environment:
    '<path d="M3 8.5h10.5a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17.5h7"/>',
  view: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  mods: '<path d="M9 4.5a2.5 2.5 0 0 1 5 0V6h4a1 1 0 0 1 1 1v4h-1.5a2.5 2.5 0 0 0 0 5H19v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4z"/>',
};
const CHEVRON = '<path d="M9 6l6 6-6 6"/>';
const FOLD = '<path d="M11 6l-6 6 6 6M19 6l-6 6 6 6"/>';
const MENU =
  '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 8h10M7 12h10M7 16h10"/>';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};
const put = (e: Element, s: string) => {
  if (e.textContent !== s) e.textContent = s;
};
const show = (e: HTMLElement, on: boolean) => {
  if (e.hidden === on) e.hidden = !on;
};

/** Px, as in column.css. */
const WIDTH = 312;
const TITLE = matchMedia("(pointer: coarse)").matches ? 40 : 31;
const GAP = 7;
/** Less room than this between the titles, px, and they scroll along with what is under them. */
const ROOM = 110;
const LS_OPEN = "spacerace.column.v2";
const LS_SHUT = "spacerace.columnShut";

/** Whether the palettes are in the column: everywhere but in a phone's flight view, which has the dock (dock.ts). */
export const columned = () => document.body.classList.contains("columned");
/** Each pane's title, by what is under it (a phone's sheet has the titles in a row of their own). */
const titles = new WeakMap<Element, Element>();
/** What to point at for a control: itself or, in a pane that is folded, that pane's title. */
export function inSight(e: Element): Element {
  const folded = e.closest(".lc-body[hidden]");
  return (folded && titles.get(folded)) ?? e;
}
/** A picture without the panels is being taken: the next frames are drawn as if there were none. */
let bare = false;
export const pictured = () => bare;
export const setPictured = (on: boolean) => void (bare = on);
/** The panels have slid off the window (app/shots/panels.ts): all of it is clear. */
export const panelsAway = () => document.body.classList.contains("panels-away");
/** The player has folded the column away (a phone's sheet is never). */
export const columnShut = () => {
  const { classList } = document.body;
  return classList.contains("lc-shut") && !classList.contains("sheet");
};
/** Whether something in the column can't be seen: its pane is folded, or all of the column. */
export const outOfSight = (e: Element) =>
  !!e.closest(".lc-body[hidden]") || (columnShut() && !!e.closest(".lc"));
/** How much of the window's left side the column has, px. */
export function columnWidth() {
  if (bare || panelsAway()) return 0;
  const has = (c: string) => document.body.classList.contains(c);
  return columned() && !has("lc-shut") && !has("sheet") ? WIDTH : 0;
}
/** How much of the screen's height each sheet has now, px (0: it isn't there). */
const sheets = new Map<HTMLElement, number>();
/** Px at the top that the tabs have. */
const TABS = 60;
/** With a sheet at the bottom: how far the middle of the rest is above the screen's own, px, and how much smaller the rest is. */
export function sheetRoom() {
  if (bare || panelsAway()) return null;
  if (!document.body.classList.contains("sheet")) return null;
  const h = Math.max(0, ...sheets.values());
  const free = innerHeight - TABS - h;
  return {
    up: (h - TABS) / 2,
    left: 0,
    less: Math.max(1, Math.min(2, (innerHeight - TABS) / free)),
  };
}
/** Which panes are open, by screen; as the player left them. */
function kept(): Record<string, string[]> {
  try {
    return (JSON.parse(localStorage.getItem(LS_OPEN) ?? "{}") ?? {}) as Record<
      string,
      string[]
    >;
  } catch {
    return {};
  }
}

/** One of the two at the foot: a word over what a press does. */
export class FootButton {
  readonly root = el("button", "lc-act");
  private readonly over = el("small");
  private readonly word = el("span");
  private act = () => {};
  constructor(cls: string) {
    this.root.classList.add(cls);
    this.root.append(this.over, this.word);
    this.root.onclick = () => this.act();
  }
  show(
    x: {
      over?: string | undefined;
      word: string;
      act: () => void;
      on?: boolean;
    } | null,
  ) {
    show(this.root, !!x);
    if (!x) return;
    put(this.over, x.over ?? "");
    show(this.over, !!x.over);
    put(this.word, x.word);
    this.root.classList.toggle("on", !!x.on);
    const on = x.on === undefined ? null : String(x.on);
    if (this.root.getAttribute("aria-pressed") !== on) {
      if (on === null) this.root.removeAttribute("aria-pressed");
      else this.root.setAttribute("aria-pressed", on);
    }
    this.act = x.act;
  }
}

export class Column {
  readonly root = el("aside", "lc");
  /** Under the tabs: the ship, and a line of what goes with the screen. */
  readonly head = el("div", "lc-head");
  readonly foot = el("div", "lc-foot");
  private readonly nav = el("nav", "lc-tabs");
  /** What a phone has as its sheet: all but the tabs and the head. */
  private readonly main = el("div", "lc-main");
  private readonly strip = el("div", "lc-strip");
  private sheet = false;
  /** The sheet's pane, open or lowered; by screen, for as long as the game runs. */
  private front = "";
  private readonly fronts = new Map<string, string>();
  private lowered = false;
  private readonly scroll = el("div", "lc-scroll");
  /** The panes that don't scroll. */
  private readonly dock = el("div", "lc-dock");
  private readonly panes = new Map<string, Pane>();
  private screen = "";
  private shown: ReadonlySet<string> = new Set();
  private open = new Set<string>();
  private tabKey = "";
  private laid = "";
  /** Where what was taken in stood before. */
  private readonly taken: { e: HTMLElement; mark: Comment }[] = [];

  constructor(
    specs: PaneSpec[],
    private readonly acts: {
      menu(): void;
      tab(id: string): void;
      /** Asked before a pane opens or folds by a click; true: it has been seen to. */
      flip?(id: string, open: boolean): boolean;
      /** Other panes are open than before. */
      changed?(): void;
      /** It has become a sheet, or a column again. */
      formed?(sheet: boolean): void;
    },
  ) {
    const top = el("div", "lc-top");
    const menu = el("button", "lc-ib lc-menu");
    menu.innerHTML = svg(MENU);
    menu.title = "Menu (Esc)";
    menu.setAttribute("aria-label", "Menu");
    menu.onclick = () => acts.menu();
    // A handle on the column's edge: in reach whether the column is there or not.
    const fold = el("button", "lc-fold");
    fold.innerHTML = svg(FOLD, 13);
    // (there is one in each column, and both go together)
    const say = () => {
      const shut = document.body.classList.contains("lc-shut");
      for (const f of [
        fold,
        ...document.querySelectorAll<HTMLElement>(".lc-fold"),
      ]) {
        f.title = shut ? "Show the column" : "Fold the column away";
        f.setAttribute("aria-label", f.title);
      }
    };
    document.body.classList.toggle(
      "lc-shut",
      localStorage.getItem(LS_SHUT) === "1",
    );
    say();
    fold.onclick = () => {
      const shut = document.body.classList.toggle("lc-shut");
      localStorage.setItem(LS_SHUT, shut ? "1" : "0");
      say();
    };
    this.nav.setAttribute("aria-label", "Screens");
    top.append(menu, this.nav);
    for (const spec of specs) this.make(spec);
    const grip = el("button", "lc-grip");
    grip.title = "Raise or lower the sheet";
    grip.setAttribute("aria-label", grip.title);
    grip.onclick = () => this.lower(!this.lowered);
    this.main.append(grip, this.strip, this.scroll, this.dock, this.foot);
    this.root.append(top, this.head, this.main, fold);
    this.bindSwipe(grip);
    new ResizeObserver(() => {
      sheets.set(this.main, this.sheet ? this.main.offsetHeight : 0);
      const h = Math.max(0, ...sheets.values());
      document.body.style.setProperty("--sheet-h", `${h}px`);
    }).observe(this.main);
    new ResizeObserver(() => this.lay()).observe(this.scroll);
    this.scroll.addEventListener("wheel", () => (this.place = null), {
      passive: true,
    });
    // The view's drags, wheel and clicks stay off it; and Space is for the ship, not for the button pressed last.
    for (const e of ["pointerdown", "wheel"])
      this.root.addEventListener(e, (x) => x.stopPropagation(), {
        passive: true,
      });
    this.root.addEventListener("click", (e) => {
      if (e.detail) (e.target as Element).closest("button")?.blur();
    });
  }

  /** Pushed down, or up, by its grip or its tabs. */
  private bindSwipe(grip: HTMLElement) {
    let from: { id: number; y: number } | null = null;
    const start = (e: PointerEvent) => {
      if (this.sheet) from = { id: e.pointerId, y: e.clientY };
    };
    grip.addEventListener("pointerdown", start);
    this.strip.addEventListener("pointerdown", start);
    addEventListener("pointermove", (e: PointerEvent) => {
      if (from?.id !== e.pointerId) return;
      const by = e.clientY - from.y;
      if (Math.abs(by) < 24) return;
      from = null;
      this.lower(by > 0);
      // (the click that may follow would undo it)
      this.swiped = performance.now();
    });
    for (const ev of ["pointerup", "pointercancel"])
      addEventListener(ev, () => (from = null));
    this.main.addEventListener(
      "click",
      (e) => {
        if (performance.now() - this.swiped < 400) e.stopPropagation();
      },
      true,
    );
  }
  private swiped = -1e9;
  /** The sheet down to its tabs, or up with the pane it had. */
  lower(on: boolean) {
    if (!this.sheet || this.lowered === on) return;
    this.lowered = on;
    this.raise();
  }
  private raise() {
    this.fronts.set(this.screen, this.lowered ? "" : this.front);
    this.open = new Set(this.lowered ? [] : [this.front]);
    this.lay();
    this.acts.changed?.();
  }
  /** A sheet or a column, as the phone is held. */
  form() {
    const sheet = document.body.classList.contains("sheet");
    if (sheet === this.sheet) return;
    this.sheet = sheet;
    for (const p of this.panes.values()) {
      const at = p.spec.docked ? this.dock : this.scroll;
      if (sheet) {
        if (p.spec.docked) this.foot.prepend(p.title);
        else this.strip.append(p.title);
        this.scroll.append(p.body);
      } else at.append(p.title, p.body);
      p.title.style.top = p.title.style.bottom = "";
    }
    this.laid = "";
    this.acts.formed?.(sheet);
    const { screen, was } = this;
    this.screen = "";
    if (screen && was) this.use(screen, ...was);
  }
  private was: [panes: string[], open: string[], front: string] | null = null;

  private make(spec: PaneSpec) {
    const title = el("button", "lc-title");
    const name = el("strong");
    name.textContent = spec.title;
    const figure = el("span", "lc-fig");
    title.innerHTML = `<span class="lc-ch">${svg(CHEVRON, 12)}</span><span class="lc-ic">${svg(spec.icon)}</span>`;
    title.append(name, figure);
    title.onclick = () => this.flip(spec.id);
    const body = el("div", `lc-body lc-${spec.id}`);
    titles.set(body, title);
    (spec.docked ? this.dock : this.scroll).append(title, body);
    this.panes.set(spec.id, {
      spec,
      title,
      name,
      figure,
      body,
      has: true,
    });
  }
  private pane(id: string) {
    return this.panes.get(id)!;
  }
  body(id: string) {
    return this.pane(id).body;
  }

  /** A palette into a pane, from wherever it is. */
  take(id: string, els: HTMLElement[]) {
    this.takeTo(this.body(id), els);
  }
  takeTo(to: HTMLElement, els: HTMLElement[]) {
    for (const e of els) {
      const mark = document.createComment("");
      e.replaceWith(mark);
      this.taken.push({ e, mark });
      to.append(e);
    }
  }
  /** All of it back where it was. */
  giveBack() {
    for (const { e, mark } of this.taken.splice(0).reverse()) {
      if (mark.parentNode) mark.replaceWith(e);
      else e.remove(); // (made for the column: it was nowhere)
    }
  }

  /** The screens there are, and which one this is. */
  tabs(list: ColumnTab[], on: string) {
    const key = JSON.stringify([list, on]);
    if (key === this.tabKey) return;
    this.tabKey = key;
    this.nav.replaceChildren(
      ...list.map((t) => {
        const b = el("button", t.id === on ? "on" : "");
        b.innerHTML = svg(t.icon, 14);
        const word = el("span");
        word.textContent = t.label;
        b.append(word);
        b.title = t.tip;
        b.dataset.screen = t.id;
        if (t.id === on) b.setAttribute("aria-current", "page");
        b.onclick = () => {
          if (t.id !== on) this.acts.tab(t.id);
        };
        return b;
      }),
    );
  }

  /**
   * Another screen: the panes it has, and those open there until the player says otherwise.
   * front: the one a sheet begins with ("": lowered).
   */
  use(screen: string, panes: string[], open: string[], front: string) {
    if (screen === this.screen) return;
    this.screen = screen;
    this.was = [panes, open, front];
    this.shown = new Set(panes);
    if (this.sheet) {
      const now = this.fronts.get(screen) ?? front;
      this.lowered = !now;
      this.front = now || front || panes[0];
      this.open = new Set(now ? [now] : []);
    } else this.open = new Set(kept()[screen] ?? open);
    this.scroll.scrollTop = 0;
    this.lay();
    this.acts.changed?.();
  }
  /** Whether there is anything in it. */
  has(id: string, on: boolean) {
    const p = this.pane(id);
    if (p.has === on) return;
    p.has = on;
    this.lay();
  }
  name(id: string, text: string) {
    put(this.pane(id).name, text);
  }
  figure(id: string, { text, alarm, tells }: Figure) {
    const { figure } = this.pane(id);
    put(figure, alarm ? `${alarm === "warn" ? "!" : "!!"} ${text}` : text);
    figure.classList.toggle("tells", !!tells);
    figure.classList.toggle("warn", alarm === "warn");
    figure.classList.toggle("danger", alarm === "danger");
  }
  isOpen(id: string) {
    return this.open.has(id);
  }
  /** Open or folded, whoever asks. */
  set(id: string, on: boolean) {
    if (this.open.has(id) === on) return;
    if (this.sheet) {
      this.lowered = !on;
      this.front = id;
      this.scroll.scrollTop = 0;
      return this.raise();
    }
    if (on) this.open.add(id);
    else this.open.delete(id);
    try {
      localStorage.setItem(
        LS_OPEN,
        JSON.stringify({ ...kept(), [this.screen]: [...this.open] }),
      );
    } catch {
      /* private mode, or full */
    }
    this.lay();
    this.acts.changed?.();
  }
  /** Open, and in sight. */
  reveal(id: string) {
    this.set(id, true);
    if (this.sheet || this.pane(id).spec.docked) return;
    const w = this.where(id);
    let by = 0;
    if (w.top < w.from) by = w.top - w.from;
    else if (w.top + w.height > w.to)
      by = Math.min(w.top + w.height - w.to, w.top - w.from);
    if (by)
      this.scroll.scrollBy({
        top: by,
        // (a long way, past every part there is, is no way to glide)
        behavior:
          Math.abs(by) > 2 * this.scroll.clientHeight ||
          matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
      });
  }
  private place: { was: number; id: string } | null = null;
  /** Open and in sight for as long as it is wanted: letGo goes back to where the list was. */
  peek(id: string) {
    if (this.sheet) {
      // (lowered, it stays out of the way: its tab is there)
      if (this.lowered) this.front = id;
      else if (this.front !== id) {
        this.before = this.front;
        this.reveal(id);
      }
      return;
    }
    this.place ??= { was: this.scroll.scrollTop, id };
    this.reveal(id);
  }
  private before = "";
  letGo() {
    if (this.sheet) {
      const { before } = this;
      this.before = "";
      const gone = !this.panes.get(this.front)?.has;
      const to = before || this.was![2] || [...this.shown][0];
      if (!before && !gone) return; // (the player has gone on elsewhere)
      if (this.lowered) this.front = to;
      else this.set(to, true);
      return;
    }
    const { place } = this;
    this.place = null;
    // (unless the player has gone on elsewhere)
    if (place && this.open.has(place.id)) this.scroll.scrollTop = place.was;
  }
  private flip(id: string) {
    const open = this.open.has(id);
    if (this.sheet) {
      this.before = "";
      if (open || (this.lowered && id === this.front)) return this.lower(open);
      if (!this.acts.flip?.(id, true)) this.reveal(id);
      return;
    }
    if (open && !this.pane(id).spec.docked) {
      const w = this.where(id);
      const seen = Math.min(w.top + w.height, w.to) - Math.max(w.top, w.from);
      // Open, but out of sight behind the titles: a click brings it out.
      if (seen < Math.min(40, w.height)) return this.reveal(id);
    }
    if (this.acts.flip?.(id, !open)) return;
    if (open) this.set(id, false);
    else this.reveal(id);
  }
  /** A pane's body among the titles over and under it, px down the list. */
  private where(id: string) {
    const { body, title } = this.pane(id);
    const box = this.scroll.getBoundingClientRect();
    const r = body.getBoundingClientRect();
    const px = (v: string) => (this.sticky ? parseFloat(v) || 0 : 0);
    return {
      top: r.top - box.top,
      height: r.height,
      from: px(title.style.top) + title.offsetHeight,
      to: this.scroll.clientHeight - px(title.style.bottom),
    };
  }
  private sticky = true;

  /** Which panes there are, and where each title comes to rest. */
  private lay() {
    const all = [...this.panes.values()].filter(
      (p) => p.has && this.shown.has(p.spec.id),
    );
    const here = all.filter((p) => !p.spec.docked);
    this.root.classList.toggle("low", this.sheet && this.lowered);
    for (const p of this.panes.values()) {
      const on = all.includes(p);
      const open = on && this.open.has(p.spec.id);
      show(p.title, on);
      show(p.body, open);
      p.title.classList.toggle("open", open);
      p.title.setAttribute("aria-expanded", String(open));
    }
    if (this.sheet) {
      this.sticky = false;
      this.scroll.classList.remove("sticks");
      if (!this.lowered)
        this.panes.get(this.front)?.title.scrollIntoView({ inline: "nearest" });
      return;
    }
    const tall = here.map(
      (p, i) =>
        TITLE + (i && here[i - 1].spec.group !== p.spec.group ? GAP : 0),
    );
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const room = this.scroll.clientHeight - sum(tall);
    const key = JSON.stringify([here.map((p) => p.spec.id), room]);
    if (key === this.laid) return;
    this.laid = key;
    this.sticky = room >= ROOM;
    this.scroll.classList.toggle("sticks", this.sticky);
    let y = 0;
    here.forEach((p, i) => {
      p.title.classList.toggle("gap", tall[i] > TITLE);
      p.title.style.top = `${y}px`;
      y += tall[i];
      p.title.style.bottom = `${sum(tall.slice(i + 1))}px`;
    });
  }
}
