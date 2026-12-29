/**
 * modPanels.ts: panels that mods add (p.panel), for the flight view, the map or the builder. They all go in one MODS
 * section under the staging palette, one at a time (a button picks it), folded or not as it was left. A panel holds rows
 * of controls as in a part's menu, a box the mod fills as it likes, or both.
 */
import { tell } from "../gate/door";
import { columned, outOfSight } from "./column";
import { titled } from "./info";
import { menuRows, PartMenu, rowsKey, type MenuRow } from "./partMenu";

/** The game's colors and fonts, to draw with. */
export interface Look {
  ink: string;
  dim: string;
  /** Lines and grids. */
  line: string;
  cyan: string;
  orange: string;
  green: string;
  yellow: string;
  red: string;
  /** For g.font: words, or figures that are all equally wide. */
  words(px: number): string;
  figures(px: number): string;
}
let look: Look | null = null;
function theLook(): Look {
  if (look) return look;
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const words = v("--font-family");
  const figures = v("--font-num").replace(/^.*?px(\/\S+)?\s+/, "");
  return (look = {
    ink: v("--ink"),
    dim: v("--ink-dim"),
    line: v("--panel-border"),
    cyan: v("--cyan"),
    orange: v("--accent"),
    green: v("--green"),
    yellow: v("--warn"),
    red: v("--danger"),
    words: (px) => `500 ${px}px ${words}`,
    figures: (px) => `500 ${px}px ${figures}`,
  });
}
export type PanelPlace = "flight" | "map" | "builder";
/** C: what the mod's functions are handed (UiCtx). */
export interface Panel<C> {
  /** Its own among this mod's panels. Where it was left is remembered by it: don't rename it. */
  id: string;
  title: string;
  /** Where it can be opened. */
  in: PanelPlace[];
  /** It starts open, until the player closes it. */
  open?: boolean;
  /** What it is about, a paragraph each: behind a small "i". */
  about?: string[];
  /** Is there any use for it now? Left out: always. */
  when?(ctx: C): boolean;
  /** Its controls, as in a part's menu. Asked several times a second while it is open. */
  rows?(ctx: C): MenuRow[];
  /**
   * A picture under the rows, drawn anew every frame: it starts blank, w by h, and is sharp on any screen. size: [w, h] in px,
   * [260, 140] if left out; on a phone it is as wide as the screen lets it, so go by w.
   */
  draw?(
    g: CanvasRenderingContext2D,
    w: number,
    h: number,
    look: Look,
    ctx: C,
  ): void;
  size?: [number, number];
  /**
   * Fill a box of its own, each time it opens: any HTML, a canvas, a style sheet. It is apart from the rest of the page, so styles
   * don't get out or in; the game's colors are there as var(--ink), var(--cyan) and so on. What it returns is called when it closes.
   */
  content?(box: HTMLElement, ctx: C): void | (() => void);
  /**
   * Plain HTML for a box of its own, put there when it changes (asked as often as `rows`). The game cleans it: no scripts, no
   * handlers, no styles that reach out. A click on an element with an id goes to `press`.
   */
  markup?(ctx: C): string;
  press?(id: string, ctx: C): void;
}
/** One, with whose it is. run: does what is the mod's; false if that failed, and the mod is off. */
interface Owned {
  key: string;
  panel: Panel<any>;
  ctx: () => unknown;
  off: () => boolean;
  run: (what: string, f: () => void) => boolean;
  /** The name of the mod, if the player added it: its panel says whose it is, so that it can't pass for the game's. */
  by?: string;
}
const all: Owned[] = [];
/** The panels there are, or how they were left, changed: the dock is looked at again at the next frame. */
let changed = false;
const PLACES: PanelPlace[] = ["flight", "map", "builder"];
export function addPanel(mod: string, o: Omit<Owned, "key">) {
  const { id, title, in: places } = o.panel;
  const key = `${mod}/${id}`;
  if (!/^[\w-]{1,40}$/.test(id) || all.some((x) => x.key === key))
    throw new Error(`"${id}" can't be a panel's id, or is taken`);
  if (typeof title !== "string" || !title.trim())
    throw new Error(`The panel "${id}" needs a title`);
  if (!Array.isArray(places) || !places.every((p) => PLACES.includes(p)))
    throw new Error(`The panel "${id}" can be in: ${PLACES.join(", ")}`);
  if (!o.panel.rows && !o.panel.content && !o.panel.draw && !o.panel.markup)
    throw new Error(`The panel "${id}" needs rows, draw, markup or content`);
  const mine = { ...o, key };
  all.push(mine);
  changed = true;
  /** Taken away, and closed if open (at the next frame). */
  return () => {
    const i = all.indexOf(mine);
    if (i >= 0) all.splice(i, 1);
    changed = true;
  };
}

// ---- How they were left ----------------------------------------------------------------------------
const LS = "spacerace.panels.v1";
interface Left {
  /** The MODS section is unfolded. */
  open?: boolean;
  /** The panel it shows (its key). */
  pick?: string;
}
let left: Record<string, Left> = {};
try {
  left = (JSON.parse(localStorage.getItem(LS) ?? "{}") ?? {}) as typeof left;
} catch {
  /* none kept */
}
function keep(at: string, was: Left) {
  left[at] = { ...left[at], ...was };
  changed = true;
  try {
    localStorage.setItem(LS, JSON.stringify(left));
  } catch {
    /* private mode, or full */
  }
}
/** Too little room for more than one: it lies along the bottom there (modPanels.css). */
const NARROW = matchMedia("(max-width: 900px), (max-height: 560px)");
const ICON =
  '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M13 9v11"/></svg>';
/** Rows are asked for this often, ms. */
const OFTEN = 120;
const typing = (e: Event) => {
  const t = e.composedPath()[0];
  return (
    (t instanceof HTMLInputElement && t.type !== "range") ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement
  );
};

/** The panel shown in the dock. */
class Shown {
  readonly root = document.createElement("div");
  private readonly list = document.createElement("div");
  private readonly box = document.createElement("div");
  private done: (() => void) | undefined;
  private last = "";
  private asked = -Infinity;
  private busy = false;
  private readonly gone = new AbortController();
  constructor(
    readonly o: Owned,
    about: HTMLElement | null,
  ) {
    const { panel } = o;
    this.root.className = "mp-body";
    if (o.by) {
      const by = document.createElement("div");
      by.className = "mp-by";
      by.textContent = `Mod: ${o.by}`;
      this.root.append(by);
    }
    if (about) this.root.append(about);
    this.list.className = "mod-tab";
    this.root.append(this.list);
    const { signal } = this.gone;
    this.root.addEventListener("pointerdown", () => (this.busy = true));
    for (const ev of ["pointerup", "pointercancel"])
      addEventListener(ev, () => setTimeout(() => (this.busy = false)), {
        signal,
      });
    // Keys are the ship's, but for what is typed; and Space must not press the button clicked last again.
    for (const ev of ["keydown", "keyup"])
      this.root.addEventListener(ev, (e) => {
        if (typing(e) && (e as KeyboardEvent).code !== "Escape")
          e.stopPropagation();
      });
    this.root.addEventListener("click", (e) => {
      const b = (e.composedPath()[0] as Element).closest?.("button");
      b?.blur();
    });
    if (panel.draw) {
      const [w, h] = panel.size ?? [260, 140];
      this.sheet = document.createElement("canvas");
      this.sheet.className = "mp-sheet";
      this.sheet.style.cssText = `--w: ${w}px; height: ${h}px`;
      this.root.append(this.sheet);
    }
    if (panel.content || panel.markup) {
      const host = document.createElement("div");
      host.className = "mp-own";
      host.attachShadow({ mode: "open" }).append(this.box);
      this.root.append(host);
    }
    if (panel.press)
      this.box.addEventListener("click", (e) => {
        const id = (e.target as Element).closest?.("[id]")?.id;
        if (id) o.run(`panel ${panel.id}`, () => panel.press!(id, o.ctx()));
      });
    if (panel.content)
      o.run(`panel ${panel.id}`, () => {
        this.done = panel.content!(this.box, o.ctx()) ?? undefined;
      });
  }
  private sheet: HTMLCanvasElement | null = null;
  /** The markup the box shows now. */
  private html: string | null = null;
  private draw(sheet: HTMLCanvasElement) {
    const { panel, ctx, run } = this.o;
    const w = sheet.clientWidth;
    const h = sheet.clientHeight;
    const sharp = Math.min(3, devicePixelRatio || 1);
    const W = Math.round(w * sharp);
    const H = Math.round(h * sharp);
    if (sheet.width !== W) sheet.width = W;
    if (sheet.height !== H) sheet.height = H;
    const g = sheet.getContext("2d")!;
    g.reset();
    g.scale(sharp, sharp);
    run(`panel ${panel.id}`, () => panel.draw!(g, w, h, theLook(), ctx()));
  }
  /** One of its controls was just used: draw it anew even so. */
  private again = false;
  /** In use: drawing it anew would take the control out of the player's hands. */
  private get held() {
    const a = document.activeElement;
    return (
      (a instanceof HTMLSelectElement ||
        (a instanceof HTMLInputElement && a.type !== "range")) &&
      this.list.contains(a)
    );
  }
  tick(now: number) {
    if (outOfSight(this.root)) return;
    const { panel, ctx, run } = this.o;
    if (this.sheet) this.draw(this.sheet);
    if (panel.markup)
      run(`panel ${panel.id}`, () => {
        const html = panel.markup!(ctx());
        if (html === this.html) return;
        this.html = html;
        this.box.replaceChildren(cleanHtml(html));
      });
    if (!panel.rows || this.busy) return;
    if (!this.again && (this.held || now - this.asked < OFTEN)) return;
    this.again = false;
    this.asked = now;
    run(`panel ${panel.id}`, () => {
      const rows = panel.rows!(ctx());
      const key = rowsKey(rows);
      if (key === this.last) return;
      this.last = key;
      const texts = () => [...this.list.querySelectorAll("input.pm-text")];
      const typing = texts().indexOf(document.activeElement!);
      this.list.replaceChildren(
        ...menuRows(
          rows,
          () => {
            this.last = "";
            this.again = true;
          },
          () => {
            this.last = "";
          },
        ),
      );
      // Still typing: one thing after another can be added.
      (texts()[typing] as HTMLInputElement | undefined)?.focus();
    });
  }
  close() {
    const { done } = this;
    if (done) this.o.run(`panel ${this.o.panel.id}`, done);
    this.gone.abort();
    this.root.remove();
  }
}

// ---- The MODS section under the staging palette ------------------------------------------------------
const CHEVRON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
const show = (e: HTMLElement, on: boolean) => {
  if (e.hidden === on) e.hidden = !on;
};
/** Every panel of a mod goes here, one at a time: in the builder's staging card, and in flight's staging palette. */
class ModPanels {
  private place: PanelPlace | null = null;
  private shown: Shown | null = null;
  /** What the header was drawn for. */
  private headFor = "";
  private readonly dock = document.createElement("section");
  private readonly head = document.createElement("div");
  private readonly name = document.createElement("div");
  private readonly menu = document.createElement("button");
  private readonly body = document.createElement("div");
  constructor() {
    const { dock, name, menu, body } = this;
    dock.className = "mods-dock mod-panel";
    dock.hidden = true;
    const hd = this.head;
    hd.className = "md-hd";
    this.choice.className = "lc-seg";
    const fold = document.createElement("button");
    fold.className = "md-fold";
    fold.title = "Fold or unfold";
    fold.setAttribute("aria-label", "Fold or unfold the mods");
    fold.innerHTML = `${CHEVRON}<b>MODS</b>`;
    fold.onclick = () => keep("dock", { open: !this.isOpen() });
    name.className = "md-name";
    menu.className = "md-menu";
    menu.innerHTML = ICON;
    menu.title = "Panels of your mods";
    menu.setAttribute("aria-label", "Panels of your mods");
    menu.onclick = () => {
      menu.blur();
      this.choose(menu);
    };
    body.className = "md-body";
    hd.append(fold, name, menu);
    dock.append(hd, this.choice, body);
  }
  private useful(o: Owned) {
    if (o.off() || !this.place || !o.panel.in.includes(this.place))
      return false;
    let yes = true;
    if (o.panel.when)
      o.run(`panel ${o.panel.id}`, () => {
        yes = !!o.panel.when!(o.ctx());
      });
    return yes && !o.off();
  }
  /** In the column the pane is what folds, and what there is to choose from is all in sight. */
  private readonly choice = document.createElement("div");
  private listAll(here: Owned[], on: Owned) {
    const key = [...here, on].map((o) => o.key).join();
    if (this.choice.dataset.key === key) return;
    this.choice.dataset.key = key;
    this.choice.replaceChildren(
      ...here.map((o) => {
        const b = document.createElement("button");
        b.textContent = o.panel.title;
        b.classList.toggle("on", o === on);
        b.onclick = () => keep("dock", { pick: o.key });
        return b;
      }),
    );
  }
  /** What the pane's title says: how many there are here. */
  get count() {
    return this.dock.hidden ? 0 : this.here().length;
  }
  private isOpen = () => columned() || (left.dock?.open ?? !NARROW.matches);
  private here = () => all.filter((o) => this.useful(o));
  private pick(here: Owned[]) {
    return (
      here.find((o) => o.key === left.dock?.pick) ??
      here.find((o) => o.panel.open) ??
      here[0]
    );
  }
  private choose(b: HTMLElement) {
    const here = this.here();
    const r = b.getBoundingClientRect();
    const now = this.pick(here);
    PartMenu.shared.show(r.left, r.bottom, () => ({
      title: "Mods",
      sub: "",
      rows: here.map((o) => ({
        kind: "toggle",
        label: o.panel.title,
        on: o === now,
        act: () => {
          keep("dock", { pick: o.key, open: true });
          PartMenu.shared.hide();
        },
      })),
    }));
  }
  private drop() {
    this.shown?.close();
    this.shown = null;
    this.headFor = "";
  }
  /** Every frame: the open panel's own picture. What is in the dock: when something of it changed, else ten times a second. place: the screen there is now, or null: none a panel belongs on. */
  tick(place: PanelPlace | null) {
    if (!all.length && !this.shown) return;
    const now = performance.now();
    if (
      changed ||
      place !== this.place ||
      this.shown?.o.off() ||
      now - this.looked >= 100
    ) {
      changed = false;
      this.looked = now;
      this.settle(place);
    }
    this.shown?.tick(now);
  }
  private looked = -Infinity;
  private settle(place: PanelPlace | null) {
    if (place !== this.place) {
      this.place = place;
      this.drop();
    }
    const here = this.here();
    const inPane = columned();
    const home =
      place === "builder"
        ? inPane
          ? "#editor .lc-mods"
          : ".ed-stages"
        : inPane
          ? "#leftColumn .lc-mods"
          : "#stages";
    const to = place && document.querySelector(home);
    if (!here.length || !to) {
      show(this.dock, false);
      return this.drop();
    }
    if (this.dock.parentElement !== to) {
      if (inPane) to.prepend(this.dock);
      else to.append(this.dock);
    }
    show(this.head, !inPane);
    show(this.choice, inPane && here.length > 1);
    show(this.dock, true);
    const o = this.pick(here);
    const open = this.isOpen();
    this.dock.classList.toggle("closed", !open);
    if (inPane) this.listAll(here, o);
    show(this.menu, here.length > 1);
    if (this.shown && (this.shown.o !== o || !open)) this.drop();
    const head = `${o.key}/${open}`;
    if (head !== this.headFor) {
      this.headFor = head;
      const title = document.createElement("span");
      title.className = "mp-title";
      title.textContent = o.panel.title;
      const [row, about] = open
        ? titled(title, `panel ${o.key}`, o.panel.title, o.panel.about ?? [])
        : [title, null];
      this.name.replaceChildren(row);
      this.body.replaceChildren();
      if (open) {
        this.shown = new Shown(o, about ?? null);
        this.body.append(this.shown.root);
      }
    }
  }
}
export const modPanels = new ModPanels();

// ---- Panels from a walled mod: data, no functions ---------------------------------------------------
/** A row of a part's menu as data: where a function would be, an `id`; what is done comes back as news `press`. */
export interface RowData {
  kind: string;
  [field: string]: unknown;
}
/** A mod's words as text (a number or a yes/no is said as one); undefined: there are none. */
const words = (v: unknown) =>
  ["string", "number", "boolean"].includes(typeof v) ? String(v) : undefined;
/** A row that only says something, with nothing in it the menus can't draw; null: it has no words. */
function quietRow(r: Record<string, unknown>): MenuRow | null {
  const tone = words(r.tone) as never;
  if (r.kind === "value") {
    const label = words(r.label);
    const value = words(r.value);
    if (label === undefined || value === undefined) return null;
    const level = Number.isFinite(r.level) ? (r.level as number) : undefined;
    return { kind: "value", label, value, tone, level };
  }
  const text = words(r.text);
  if (text === undefined) return null;
  if (r.kind === "info") return { kind: "info", text, tone };
  return {
    kind: "heading",
    text,
    fold: typeof r.fold === "boolean" ? r.fold : undefined,
    summary: words(r.summary),
    of: words(r.of),
  };
}
/** Rows as a mod gives them, for a menu or a tab of the game's: one that has an `id` where a function would be is made into one that tells the mod. */
export const asRows = (mod: string, rows: readonly unknown[]): MenuRow[] =>
  rows.flatMap((r): MenuRow[] => {
    const { kind, act, set, items, section } = r as Record<string, unknown>;
    const quiet = ["info", "heading", "value"].includes(kind as string);
    const fn = (f: unknown) => typeof f === "function";
    if (!quiet && (fn(act) || fn(set) || fn((items as any)?.[0]?.act)))
      return [r as MenuRow];
    let row: MenuRow | null;
    try {
      row = quiet
        ? quietRow(r as Record<string, unknown>)
        : rowFrom(mod, r as RowData);
    } catch (e) {
      // (it alone is left out: the mod's other rows stand)
      console.warn(`${mod}: a row is left out`, e);
      return [];
    }
    if (!row) return [];
    return [typeof section === "string" ? { ...row, section } : row];
  });
/** A panel as a walled mod says it (the gate's `panels`). */
export interface PanelData {
  id: string;
  title: string;
  in: PanelPlace[];
  open?: boolean;
  about?: string[];
  rows?: RowData[];
  /** Plain HTML: see `Panel.markup`. */
  html?: string;
  /** The name of one of the mod's pictures (the gate's `pictures`), drawn under the rows. */
  picture?: string;
  size?: [number, number];
}

const MOST_PANELS = 8;
const MOST_ROWS = 100;
const MOST_HTML = 20_000;
const MOST_NODES = 1500;
const bad = (why: string): never => {
  throw new Error(why);
};
const must = (ok: boolean, why: string) => void (ok || bad(why));
const str = (v: unknown, what: string, most = 200) => {
  must(typeof v === "string" && v.length <= most, `${what} must be text`);
  return v as string;
};
const flag = (v: unknown) => v === true;
const numb = (v: unknown, what: string) => {
  must(typeof v === "number" && Number.isFinite(v), `${what} must be a number`);
  return v as number;
};
const idOf = (v: unknown) => {
  must(
    typeof v === "string" && /^[\w-]{1,40}$/.test(v),
    "An id is letters, digits, - and _",
  );
  return v as string;
};

/** A slider's value in words, from those given: one for each step from min. */
function wordsFor(r: RowData) {
  const words = r.words as unknown[];
  must(Array.isArray(words) && words.length <= 1000, "words needs a list");
  words.forEach((w) => str(w, "words", 40));
  const min = numb(r.min, "min");
  const step = numb(r.step, "step");
  return (v: number) =>
    (words[Math.round((v - min) / step)] as string | undefined) ?? "";
}

/** A data row made into a menu row. Only what is known is taken; what is done is a press with the row's id. */
function rowFrom(mod: string, r: RowData): MenuRow {
  must(typeof r === "object" && r !== null, "A row is an object");
  const press = (id: unknown, value?: string | number | boolean) => {
    const i = idOf(id);
    return () =>
      void tell(
        "press",
        value === undefined ? { id: i } : { id: i, value },
        mod,
      );
  };
  const tone = r.tone as never;
  switch (r.kind) {
    case "info":
      return { kind: "info", text: str(r.text, "text", 1000), tone };
    case "heading":
      return { kind: "heading", text: str(r.text, "text") };
    case "value":
      return {
        kind: "value",
        label: str(r.label, "label"),
        value: str(r.value, "value"),
        tone,
        level: r.level === undefined ? undefined : numb(r.level, "level"),
      };
    case "button":
      return {
        kind: "button",
        label: str(r.label, "label"),
        on: flag(r.on),
        act: press(r.id),
      };
    case "buttons":
      must(
        Array.isArray(r.items) && r.items.length <= 12,
        "buttons needs items",
      );
      return {
        kind: "buttons",
        items: (r.items as RowData[]).map((x) => ({
          label: str(x?.label, "label"),
          on: flag(x.on),
          act: press(x.id),
        })),
      };
    case "toggle":
      return {
        kind: "toggle",
        label: str(r.label, "label"),
        on: flag(r.on),
        act: press(r.id),
      };
    case "check":
      return {
        kind: "check",
        label: str(r.label, "label"),
        on: flag(r.on),
        note: r.note === undefined ? undefined : str(r.note, "note"),
        act: press(r.id),
        // A swipe away: a press of its own id.
        remove: r.remove === undefined ? undefined : press(r.remove),
      };
    case "text": {
      const id = idOf(r.id);
      return {
        kind: "text",
        label: str(r.label, "label"),
        value: str(r.value, "value", 1000),
        hint: r.hint === undefined ? undefined : str(r.hint, "hint"),
        clear: flag(r.clear),
        max: Math.min(1000, numb(r.max, "max")),
        set: (t) => press(id, t)(),
      };
    }
    case "color": {
      const id = idOf(r.id);
      return {
        kind: "color",
        label: str(r.label, "label"),
        value: str(r.value, "value", 20),
        set: (c) => press(id, c)(),
      };
    }
    case "choice": {
      const id = idOf(r.id);
      must(
        Array.isArray(r.options) && r.options.length <= 40,
        "choice needs options",
      );
      return {
        kind: "choice",
        label: str(r.label, "label"),
        value: str(r.value, "value"),
        options: (r.options as { id: string; name: string }[]).map((o) => ({
          id: str(o?.id, "an option's id"),
          name: str(o.name, "an option's name"),
        })),
        set: (v) => press(id, v)(),
        about:
          r.about === undefined
            ? undefined
            : (r.about as unknown[]).map((a) => str(a, "about", 1000)),
      };
    }
    case "slider": {
      const id = idOf(r.id);
      const opt = (k: string) =>
        r[k] === undefined ? undefined : numb(r[k], k);
      return {
        kind: "slider",
        label: str(r.label, "label"),
        value: numb(r.value, "value"),
        min: opt("min"),
        max: opt("max"),
        step: opt("step"),
        unit: r.unit === undefined ? undefined : str(r.unit, "unit", 10),
        show: r.words === undefined ? undefined : wordsFor(r),
        set: flag(r.done) ? () => {} : (v) => press(id, v)(),
        done: flag(r.done) ? (v) => press(id, v)() : undefined,
      };
    }
    default:
      return bad(`"${String(r.kind)}" is not a kind of row`);
  }
}

// What a panel may hold in HTML: a short list of tags and attributes, and a few styles. Nothing else is made.
const TAGS = new Set(
  "div span p b i em strong u small br hr h3 h4 ul ol li table thead tbody tr th td button pre code sub sup".split(
    " ",
  ),
);
/** Their text is not shown either. */
const SKIP = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
]);
const STYLES = new Set(
  "color background-color font-size font-weight font-style text-align margin margin-top margin-bottom margin-left margin-right padding padding-top padding-bottom padding-left padding-right border border-bottom border-top border-radius width height opacity text-decoration".split(
    " ",
  ),
);
/** The styles that are allowed: no urls, no calls but colors, nothing that moves it out of the box. */
function cleanStyle(css: string): string {
  return css
    .split(";")
    .map((d) => d.split(":"))
    .filter(
      ([k, ...v]) =>
        STYLES.has(k.trim().toLowerCase()) &&
        /^[\w\s#.,%()\-+]*$/.test(v.join(":")) &&
        !/url|image|expression|attr|env|\\/i.test(v.join(":")),
    )
    .map(([k, ...v]) => `${k.trim()}:${v.join(":").trim()}`)
    .join(";");
}
/** The HTML as nodes the game made itself, from the allowed tags and attributes only. */
function cleanHtml(html: string): DocumentFragment {
  const doc = new DOMParser().parseFromString(
    html.slice(0, MOST_HTML),
    "text/html",
  );
  const out = document.createDocumentFragment();
  let n = 0;
  const copy = (from: Node, into: ParentNode) => {
    for (const c of from.childNodes) {
      if (++n > MOST_NODES) return;
      if (c.nodeType === Node.TEXT_NODE)
        into.append(document.createTextNode(c.textContent ?? ""));
      else if (c instanceof Element && !SKIP.has(c.localName)) {
        if (!TAGS.has(c.localName)) {
          copy(c, into); // (its words stay)
          continue;
        }
        const e = document.createElement(c.localName);
        const id = c.getAttribute("id");
        if (id && /^[\w-]{1,40}$/.test(id)) e.id = id;
        for (const k of ["title", "aria-label"]) {
          const v = c.getAttribute(k);
          if (v) e.setAttribute(k, v.slice(0, 200));
        }
        for (const k of ["colspan", "rowspan"]) {
          const v = Number(c.getAttribute(k));
          if (Number.isInteger(v) && v > 0 && v < 20)
            e.setAttribute(k, String(v));
        }
        const st = c.getAttribute("style");
        if (st) e.setAttribute("style", cleanStyle(st));
        copy(c, e);
        into.append(e);
      }
    }
  };
  copy(doc.body, out);
  return out;
}

/** Why this panel can't be taken, or nothing. */
function checkPanel(mod: string, d: PanelData) {
  const id = idOf(d?.id);
  must(
    typeof d.title === "string" && !!d.title.trim() && d.title.length <= 40,
    `"${id}" needs a title`,
  );
  must(
    Array.isArray(d.in) &&
      d.in.length > 0 &&
      d.in.every((p) => PLACES.includes(p)),
    `"${id}" can be in: ${PLACES.join(", ")}`,
  );
  must(
    d.about === undefined ||
      (Array.isArray(d.about) &&
        d.about.length <= 10 &&
        d.about.every((t) => typeof t === "string" && t.length <= 1000)),
    `"${id}": about is a list of text`,
  );
  must(
    d.html === undefined ||
      (typeof d.html === "string" && d.html.length <= MOST_HTML),
    `"${id}": html is text up to ${MOST_HTML} letters`,
  );
  must(
    d.picture === undefined || typeof d.picture === "string",
    `"${id}": picture is the name of one of its pictures`,
  );
  must(
    d.size === undefined ||
      (Array.isArray(d.size) &&
        d.size.length === 2 &&
        d.size.every((x) => typeof x === "number" && x >= 40 && x <= 800)),
    `"${id}": size is [w, h], 40 to 800`,
  );
  must(
    d.rows === undefined ||
      (Array.isArray(d.rows) && d.rows.length <= MOST_ROWS),
    `"${id}": up to ${MOST_ROWS} rows`,
  );
  for (const r of d.rows ?? []) rowFrom(mod, r);
  must(
    d.rows !== undefined || d.html !== undefined || d.picture !== undefined,
    `"${id}" needs rows, html or a picture`,
  );
}

interface Live {
  /** What the panel is made of: if it changes, it is made anew. The rest is read as it is set. */
  shell: string;
  data: PanelData;
  remove: () => void;
}
const live = new Map<string, Map<string, Live>>();

// ---- A walled mod's sign ------------------------------------------------------------------------------------
/** Each mod's sign, one under another at the top of the view. */
const signs = new Map<string, HTMLButtonElement>();
let signBox: HTMLDivElement | null = null;
/** What a mod's sign says now (null: it has none). A press of it is news `press` with its id. */
export function setSign(mod: string, is: { text: string; id: string } | null) {
  let sign = signs.get(mod);
  if (!is) {
    sign?.remove();
    signs.delete(mod);
    return;
  }
  must(/^.{1,120}$/.test(is.text), "text must be one line of 1 to 120 letters");
  const id = idOf(is.id);
  if (!sign) {
    if (!signBox) {
      signBox = document.createElement("div");
      signBox.className = "mod-signs";
      document.body.append(signBox);
    }
    sign = document.createElement("button");
    sign.type = "button";
    signs.set(mod, sign);
    signBox.append(sign);
  }
  if (sign.textContent !== is.text) sign.textContent = is.text;
  sign.onclick = () => void tell("press", { id }, mod);
}

/**
 * A walled mod's panels, as it last said them (null: none, or the mod is off). Checks them first and throws why not.
 * pic: one of the mod's pictures by name. by: its name, if the player added it.
 */
export function setPanels(
  mod: string,
  list: PanelData[] | null,
  pic: (name: string) => ImageBitmap | null,
  by?: string,
) {
  must(
    list === null || (Array.isArray(list) && list.length <= MOST_PANELS),
    `Up to ${MOST_PANELS} panels`,
  );
  for (const d of list ?? []) checkPanel(mod, d);
  must(
    new Set(list?.map((d) => d.id)).size === (list?.length ?? 0),
    "A panel's id is used twice",
  );
  const mine = live.get(mod) ?? new Map<string, Live>();
  live.set(mod, mine);
  const next = new Set(list?.map((d) => d.id));
  for (const [id, x] of mine)
    if (!next.has(id)) {
      x.remove();
      mine.delete(id);
    }
  for (const d of list ?? []) {
    const shell = JSON.stringify([
      d.title,
      d.in,
      d.open,
      d.about,
      d.size,
      !!d.rows,
      d.html !== undefined,
      !!d.picture,
    ]);
    let x = mine.get(d.id);
    if (x && x.shell !== shell) {
      x.remove();
      mine.delete(d.id);
      x = undefined;
    }
    if (x) {
      x.data = d;
      continue;
    }
    const made = { shell, data: d } as Live;
    made.remove = addPanel(mod, {
      panel: {
        id: d.id,
        title: d.title,
        in: d.in,
        open: d.open,
        about: d.about,
        size: d.size,
        rows:
          d.rows && (() => (made.data.rows ?? []).map((r) => rowFrom(mod, r))),
        markup: d.html === undefined ? undefined : () => made.data.html ?? "",
        press: (id) => void tell("press", { id }, mod),
        draw:
          d.picture === undefined
            ? undefined
            : (g, w, h) => {
                const b = pic(made.data.picture ?? "");
                if (!b) return;
                const k = Math.min(w / b.width, h / b.height);
                g.drawImage(
                  b,
                  (w - b.width * k) / 2,
                  (h - b.height * k) / 2,
                  b.width * k,
                  b.height * k,
                );
              },
      },
      by,
      ctx: () => null,
      off: () => !live.has(mod),
      run: (what, f) => {
        try {
          f();
          return true;
        } catch (e) {
          console.warn(`Panel of mod "${mod}" (${what}) failed.`, e);
          return false;
        }
      },
    });
    mine.set(d.id, made);
  }
  if (!mine.size) live.delete(mod);
}
