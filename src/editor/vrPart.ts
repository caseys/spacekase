import { Glass, INK, LIT, MUTE, SMALL } from "../render/vrGlass";
import { COLORS } from "../render/vrPage";
import { FONT } from "../render/vrPanel";
import { canType, Words } from "../render/vrType";
import {
  isFolded,
  pressStep,
  stepped,
  limitHeld,
  limitSays,
  setFold,
  sliderScale,
  type Bind,
  type MenuRow,
  type Tone,
} from "../ui/partMenu";
import { monoIn } from "../config";
import { partDef, type PartDef } from "../vessel/catalog";
import { add, defOf, fits, room, take, usedOf } from "../vessel/inventory";
import type { Bench } from "./bench";
import { fmtT } from "./figures";
import { cells, num, packable, packedSays } from "./lockerGrid";
import type { LockerNode } from "./lockerRows";
import type { PartGroup } from "./partRows";
import { partPicture } from "./thumbs";
import { RAIL, pictured } from "./vrDrum";

export interface PartHost {
  bench: {
    state(): {
      version: number;
      craft: { parts: { id: number; part: string }[] };
    };
    part: {
      rows: Bench["part"]["rows"];
      twins: Bench["part"]["twins"];
      remove: Bench["part"]["remove"];
    };
  };
  /** A copy of it into the hand: it stays there until the next pull. */
  copy(id: number): void;
  say(text: string): void;
  /** In flight nothing of the ship is built: only the part's own menu, and Done. */
  flying?: boolean;
  /** In flight: what the part weighs now, as its menu's header says it. */
  mass?(): string | undefined;
}

/** The groups on the rail, top to bottom. */
const GROUPS: [PartGroup, string][] = [
  ["size", "Size"],
  ["fuel", "Fuel"],
  ["paint", "Paint"],
  ["buttons", "Buttons"],
  ["more", "More"],
];
/** Lamp colors beside the page's: white, warm, warmer, cold. */
const WHITES = ["#ffffff", "#fff1d0", "#ffd9a0", "#cfe4ff"];
const TONES: Record<Tone, string> = {
  good: "#8ff0b0",
  warn: LIT,
  bad: "#ff9a7a",
};
/** Rows to a page at most, and keys of a choice side by side at most. */
const ROWS = 5;
const SIDE = 4;
/** Dots: where the rows begin, the keys along the bottom, between things, round the sides. */
const TOP = 144;
const KEYS = 142;
const GAP = 16;
const EDGE = 30;
/** The bar that turns pages, and the room it takes. */
const BAR = 64;
const ROOM = BAR + 24;
/** A key's height, and the line that names what is under it. */
const KEY = 130;
const HEAD = 60;
/**
 * A pane narrower than this is as small as the watch's face (app/partChoice.ts): no rail and no title, but one key across
 * the top for the groups, each press the next, beside Done; and rows narrower than LINE have what they say over them.
 */
const ROOMY = 800;
const LINE = 600;
/** There the name is the first line, at NAMED dots down, and the groups' key begins under it. */
const NAMED = 38;
const UNDER = 62;
const STRIP = 88;
const BACK = 104;
const FOOT = 16;
/** (the pane's corners are 80 dots round: how far in the name line has to begin to clear them) */
const CORNER = 26;
/** Dots from one line of a wrapped text to the next, and where a row would be taller than the page. */
const LINES = 58;
const TIGHT = 52;
const DONE = 140;

/** Words in lines no wider than `most`, in the small size. */
function wrapped(p: Glass, text: string, most: number, bold = false) {
  p.g.font = `${bold ? 700 : 500} ${SMALL}px ${FONT}`;
  const lines = [""];
  for (const word of text.split(" ")) {
    const i = lines.length - 1;
    const longer = lines[i] ? `${lines[i]} ${word}` : word;
    if (!lines[i] || p.g.measureText(longer).width <= most) lines[i] = longer;
    else lines.push(word);
  }
  return lines;
}
/** Wrapped lines, the whole of them centred on mid. */
function stacked(
  p: Glass,
  lines: string[],
  x: number,
  mid: number,
  color: string,
  align: CanvasTextAlign,
  bold: boolean,
  most: number,
  size = SMALL,
  apart = LINES,
) {
  const top = mid - ((lines.length - 1) * apart) / 2;
  lines.forEach((s, i) =>
    p.text(s, x, top + i * apart, size, color, align, bold, most),
  );
}
/** No more than `most` lines: the last has all that is left, and is cut where it is too long. */
const fitted = (lines: string[], most: number) =>
  lines.length > most
    ? [...lines.slice(0, most - 1), lines.slice(most - 1).join(" ")]
    : lines;
/** As high as these lines ask for, and no lower than least. */
const holding = (lines: string[], least: number) =>
  Math.max(least, lines.length * LINES + 40);
/** One row as it is laid out: how high, and how it is painted from y down. */
interface Block {
  h: number;
  paint(y: number): void;
  /** A title: not to be left at the foot of a page. */
  head?: boolean;
  /** A title with no words: only a gap. */
  blank?: boolean;
  /** Blocks of one section stay on one page where they fit on one. */
  section?: string;
  /** What it is found by, to turn to its page. */
  id?: string;
}
/** A page of keys, in place of the rows. */
interface Sheet {
  title: string;
  cols: number;
  rows: number;
  keys: { label: string; under?: string; on: boolean; act: () => void }[];
}
type Slider = Extract<MenuRow, { kind: "slider" }>;
type Choice = Extract<MenuRow, { kind: "choice" }>;

/** The words of a drawing, a space between its pieces. */
function said(of: Node): string {
  if (of.nodeType === Node.TEXT_NODE) return of.textContent?.trim() ?? "";
  return [...of.childNodes].map(said).filter(Boolean).join(" ");
}

/** A row this pane can't draw, as what it can; null: nothing to show. */
function drawable(r: MenuRow): MenuRow | null {
  const { section } = r;
  // (the locker's grid is painted here; any other drawing of the page's own can't be: what it says stands for it)
  if (r.kind === "node") {
    if ("locker" in r) return r;
    const text = said(r.make());
    return text ? { kind: "info", text, section } : null;
  }
  // (a heading with no words is only the page's dividing line)
  if (r.kind === "heading" && !r.text) return null;
  if (r.kind !== "text" || canType()) return r;
  // (no keyboard: what it says, and nothing where it is only for adding to)
  if (r.clear && !r.value) return null;
  return {
    kind: "value",
    section,
    label: r.label,
    value: r.value || r.hint || "…",
  };
}

/** The settings of one part, on a pane of the palette. */
export class VrPart {
  id: number | null = null;
  private readonly words = new Words();
  private group: PartGroup = "size";
  private rows: { group: PartGroup; row: MenuRow }[] = [];
  private def: PartDef | null = null;
  private twins = 1;
  private picture: ImageBitmap | null = null;
  private page = 0;
  private pages = 1;
  /** Dots from the top of the rows to their foot. */
  private room = 0;
  private sheet: Sheet | null = null;
  /** The entry of the locker that is picked. */
  private packed: number | null = null;
  /** The list it was picked from, or that the locker's keys made: changed any other way (undo), its index may be another thing's. */
  private packedOf = "";
  /** The block whose page is to be shown next. */
  private seek: string | null = null;
  /** Things in the locker whose pictures are on their way. */
  private waits: PartDef[] = [];
  /** The page of rows it was opened from. */
  private under = 0;
  /** The handle that is held: low, the lower end of a limiter. */
  private drag: { row: Slider; v: number; low?: boolean } | null = null;
  /** The rows have to be asked for again. */
  private stale = true;
  private version = -1;
  private key = "";
  private stamp = 0;
  constructor(private readonly host: PartHost) {}
  get on() {
    return this.id !== null;
  }
  open(id: number) {
    this.words.close();
    this.id = id;
    this.page = 0;
    this.sheet = this.drag = this.packed = this.seek = null;
    this.stale = true;
    this.touch();
  }
  close() {
    this.words.close();
    this.id = this.sheet = this.drag = this.packed = this.seek = null;
  }
  /** The pane is somebody else's: the keyboard goes. */
  sleep() {
    this.words.close();
  }
  /** Turn the page. */
  leaf(way: number) {
    this.page = (this.page + way + this.pages) % this.pages;
    this.touch();
  }
  /** Each frame while it is open: closes itself once the part is gone. */
  draw(p: Glass) {
    if (this.id === null) return;
    const { version, craft } = this.host.bench.state();
    if (!this.drag && (this.stale || version !== this.version)) {
      this.version = version;
      this.load(craft.parts.find((q) => q.id === this.id)?.part);
      if (!this.def) return this.close();
    }
    if (this.words.on) return this.words.draw(p);
    if (!this.picture && this.def) {
      const d = this.def;
      this.picture = pictured(d.id, () => partPicture(d));
      if (this.picture) this.touch();
    }
    if (this.waits.some((d) => pictured(d.id, () => partPicture(d)))) {
      this.waits = [];
      this.touch();
    }
    p.paint(this.key, () => (this.sheet ? this.keyPage(p) : this.settings(p)));
  }

  /** What the pane says has changed. */
  private touch() {
    this.key = `part|${++this.stamp}`;
  }
  private load(part: string | undefined) {
    this.stale = false;
    if (!this.host.flying) this.leaveSheet(); // (in flight figures change by themselves)
    this.touch();
    const id = this.id!;
    this.twins = this.host.bench.part.twins(id).length;
    if (!part || !this.twins) {
      this.def = null;
      return;
    }
    const d = partDef(part);
    if (d !== this.def) this.picture = null;
    this.def = d;
    const all = this.host.bench.part.rows(id).flatMap(({ group, row }) => {
      const shown = drawable(row);
      if (!shown) return [];
      // (this pane draws no "i": in flight what is behind one is a note under its row)
      const notes =
        this.host.flying && "about" in shown ? (shown.about ?? []) : [];
      const { section } = shown;
      return [
        { group, row: shown },
        ...notes.map((text) => ({
          group,
          row: { kind: "info", text, section } as MenuRow,
        })),
      ];
    });
    // What can go on a button has a row for that among the buttons.
    for (const { group, row } of [...all]) {
      if (group === "buttons" || !("bind" in row) || !row.bind) continue;
      if (row.kind === "bind") continue;
      const { label, bind } = row;
      all.push({ group: "buttons", row: { kind: "bind", label, bind } });
    }
    this.rows = all;
    if (!this.has(this.group)) {
      // (in flight the rows begin with what the part is doing: that group first)
      const first = this.host.flying
        ? this.rows.find((x) => x.row.kind !== "heading")?.group
        : GROUPS.find(([g]) => this.has(g))?.[0];
      this.group = first ?? this.group;
      this.page = 0;
    }
  }
  private has(g: PartGroup) {
    return this.rows.some((x) => x.group === g && x.row.kind !== "heading");
  }
  /** A row was used: what it did may have changed the rest. */
  private used(act: () => void) {
    return () => {
      act();
      this.leaveSheet();
      this.stale = true;
      this.touch();
    };
  }
  private leaveSheet() {
    if (!this.sheet) return;
    this.sheet = null;
    this.page = this.under;
  }
  private turnTo(page: number) {
    if (page === this.page) return;
    this.page = page;
    this.touch();
  }

  private settings(p: Glass) {
    const small = p.W < ROOMY;
    // (on the watch Done is up there too, where it is all there is at the foot)
    const done = small && !!this.host.flying;
    if (small) this.strip(p, done);
    else {
      this.rail(p);
      this.title(p);
    }
    const x = small ? EDGE : RAIL + EDGE;
    const full = p.W - x - EDGE;
    const top = small ? UNDER + STRIP + GAP : TOP;
    const bottom = done ? p.H - FOOT : p.H - 28 - KEYS - GAP;
    this.room = bottom - top;
    this.waits = [];
    let pages = this.paged(this.blocks(p, x, full), bottom - top);
    // (with a bar at the side there is less width, which can make rows taller)
    if (pages.length > 1)
      pages = this.paged(this.blocks(p, x, full - ROOM), bottom - top);
    this.pages = Math.max(1, pages.length);
    if (this.seek) {
      const at = pages.findIndex((all) => all.some((b) => b.id === this.seek));
      if (at >= 0) this.page = at;
      this.seek = null;
    }
    this.page = Math.min(this.page, this.pages - 1);
    let y = top;
    for (const b of pages[this.page] ?? []) {
      b.paint(y);
      y += b.h + GAP;
    }
    if (this.pages > 1) this.bar(p, top, bottom - top);
    if (!done) this.foot(p, x, full);
  }
  /** Where the pane is as small as the watch's face: the part's name, under it its groups on one key, each press the next, and Done beside it. */
  private strip(p: Glass, done: boolean) {
    const have = GROUPS.filter(([g]) => this.has(g));
    const i = Math.max(
      0,
      have.findIndex(([g]) => g === this.group),
    );
    const next = have[(i + 1) % have.length];
    const w = p.W - 2 * EDGE - (done ? DONE + GAP : 0);
    const act = () => {
      if (!next) return;
      this.group = next[0];
      this.page = 0;
      this.touch();
    };
    const name = have[i]?.[1] ?? "";
    const { short } = this.def!;
    const mass = this.host.mass?.();
    if (mass) {
      p.g.font = `500 ${SMALL}px ${FONT}`;
      const most = p.W - 2 * CORNER - 10 - p.g.measureText(mass).width;
      p.text(short, CORNER, NAMED, SMALL, INK, "left", false, most);
      p.text(mass, p.W - CORNER, NAMED, SMALL, MUTE, "right");
    } else {
      const most = p.W - 2 * EDGE;
      p.text(short, p.W / 2, NAMED, SMALL, INK, "center", true, most);
    }
    p.g.font = `700 ${SMALL}px ${FONT}`;
    const more = `${name}  ›`;
    const fits = p.g.measureText(more).width <= w - 24;
    p.button(
      { x: EDGE, y: UNDER, w, h: STRIP, act },
      have.length > 1 && fits ? more : name,
      "",
      "on",
    );
    if (done)
      p.button(
        {
          x: p.W - EDGE - DONE,
          y: UNDER,
          w: DONE,
          h: STRIP,
          act: () => this.close(),
        },
        "Done",
        "",
        "main",
      );
  }
  private paged(blocks: Block[], room: number) {
    const pages: Block[][] = [];
    let some: Block[] = [];
    let used = 0;
    for (const [i, b] of blocks.entries()) {
      // (a section that begins here, won't fit what is left and would fit a page of its own begins the next)
      if (some.length && b.section && blocks[i - 1].section !== b.section) {
        const end = blocks.findIndex(
          (c, k) => k > i && c.section !== b.section,
        );
        const run = blocks.slice(i, end < 0 ? undefined : end);
        const tall = run.reduce((h, c) => h + c.h + GAP, -GAP);
        const fits = run.length <= ROWS && tall <= room;
        if (fits && (some.length + run.length > ROWS || used + tall > room)) {
          pages.push(some);
          some = [];
          used = 0;
        }
      }
      const over = some.length === ROWS || used + b.h > room;
      if (some.length && over) {
        const head = some.at(-1)!.head ? some.pop()! : null;
        // (a heading that was all there is leaves no empty page behind)
        if (some.length) pages.push(some);
        some = head ? [head] : [];
        used = head ? head.h + GAP : 0;
        // (the two don't fit a page together: the heading has one of its own)
        if (head && used + b.h > room) {
          // (a gap with no words is no page: it is left out)
          if (!head.blank) pages.push(some);
          some = [];
          used = 0;
        }
      }
      some.push(b);
      used += b.h + GAP;
    }
    // (nor is a dividing line left over at the end)
    if (some.length > 1 || (some.length && !some[0].blank)) pages.push(some);
    return pages;
  }
  private rail(p: Glass) {
    p.g.fillStyle = "rgba(0,0,0,.28)";
    p.g.fillRect(0, 0, RAIL, p.H);
    const h = (p.H - 24) / GROUPS.length;
    GROUPS.filter(([g]) => this.has(g)).forEach(([g, name], i) => {
      const act = () => {
        this.group = g;
        this.page = 0;
        this.touch();
      };
      const spot = { x: 12, y: 15 + i * h, w: RAIL - 24, h: h - 6, act };
      const on = g === this.group;
      if (on) p.card(spot.x, spot.y, spot.w, spot.h, true);
      const c = on ? LIT : INK;
      const y = spot.y + spot.h / 2;
      p.text(name, RAIL / 2, y, SMALL, c, "center", true, RAIL - 28);
      p.spots.push(spot);
    });
  }
  private title(p: Glass) {
    const x = RAIL + EDGE;
    if (this.picture) p.g.drawImage(this.picture, x - 6, 8, 128, 128);
    const at = x + 132;
    const many = this.twins > 1 ? `×${this.twins}` : "";
    // (the mass as the page's header has it: in the builder of all that are alike)
    const d = this.def!;
    const kg = (d.mass + d.prop + monoIn(d)) * this.twins;
    const mass = this.host.flying ? this.host.mass?.() : fmtT(kg);
    p.g.font = `500 ${SMALL}px ${FONT}`;
    const taken = mass ? p.g.measureText(mass).width + 2 * GAP : 0;
    const end = p.W - EDGE - taken;
    const most = end - at - (many ? 140 : 0);
    p.text(d.short, at, 72, 58, INK, "left", true, most);
    if (many) p.text(many, end, 72, 58, LIT, "right", true);
    if (mass) p.text(mass, p.W - EDGE, 72, SMALL, MUTE, "right");
  }
  private foot(p: Glass, x: number, w: number) {
    const k = (w - 2 * GAP) / 3;
    const y = p.H - 28 - KEYS;
    const at = (i: number) => ({ x: x + i * (k + GAP), y, w: k, h: KEYS });
    const id = this.id!;
    const done = () => this.close();
    if (this.host.flying)
      return p.button({ x, y, w, h: KEYS, act: done }, "Done", "", "main");
    const copy = () => {
      this.close();
      this.host.copy(id);
    };
    const remove = () => {
      const { short } = this.def!;
      this.host.bench.part.remove(id);
      this.stale = true;
      if (this.host.bench.part.twins(id).length) return;
      this.close();
      this.host.say(`${short}: gone. A brings it back`);
    };
    p.button({ ...at(0), act: copy }, "Copy");
    p.button({ ...at(1), act: remove }, "Delete");
    p.button({ ...at(2), act: () => this.close() }, "Done", "", "main");
  }
  /** The bar at the right: pressed or dragged to a page. */
  private bar(p: Glass, y: number, h: number) {
    const x = p.W - EDGE - BAR;
    const { page, pages } = this;
    p.card(x, y, BAR, h);
    const k = h / pages;
    p.g.fillStyle = LIT;
    p.g.beginPath();
    p.g.roundRect(x + 8, y + page * k + 8, BAR - 16, k - 16, 20);
    p.g.fill();
    const slide = (_u: number, v: number) =>
      this.turnTo(Math.min(pages - 1, Math.floor(v * pages)));
    p.spots.push({ x, y, w: BAR, h, slide });
  }

  private blocks(p: Glass, x: number, w: number): Block[] {
    const some = this.rows.filter((r) => r.group === this.group);
    // (in the size group the title and the figures say it: no heading there, and so none to fold by)
    const size = this.group === "size";
    const away = new Set(
      size
        ? []
        : some.flatMap(({ row: r }) =>
            r.kind === "heading" && isFolded(r, false) ? [r.section] : [],
          ),
    );
    const draw = (r: MenuRow): Block | Block[] | null => {
      switch (r.kind) {
        case "node":
          return "locker" in r ? this.locker(p, x, w, r as LockerNode) : null;
        case "heading":
          return size ? null : this.heading(p, x, w, r);
        case "info":
          return this.info(p, x, w, r.text, r.tone);
        case "value":
          return this.value(p, x, w, r);
        case "button":
          return this.keys(p, x, w, [{ ...r, act: this.used(r.act) }]);
        case "buttons": {
          const items = r.items.map((i) => ({ ...i, act: this.used(i.act) }));
          return this.keys(p, x, w, items);
        }
        case "toggle": {
          const label = size ? "Size what hangs below too" : r.label;
          const act = r.disabled ? undefined : this.used(r.act);
          return this.toggle(p, x, w, label, r.on, act);
        }
        case "check":
          return this.check(p, x, w, r);
        case "bind":
          return this.line(p, x, w, r.label, this.button(r.bind), r.bind);
        case "text": {
          const act = () => this.ask(r);
          const now = r.value || r.hint || "…";
          return this.line(p, x, w, r.label, now, act);
        }
        case "color":
          return this.color(p, x, w, r);
        case "choice":
          return this.choice(p, x, w, r);
        case "slider":
          return r.stepper ? this.stepper(p, x, w, r) : this.slider(p, x, w, r);
      }
    };
    return some.flatMap(({ row }): Block[] => {
      if (row.kind !== "heading" && row.section && away.has(row.section))
        return [];
      const b = draw(row);
      return [b ?? []].flat().map((c) => ({ ...c, section: row.section }));
    });
  }
  /** A title; one that folds is a key, with what is folded away said at its right. */
  private heading(
    p: Glass,
    x: number,
    w: number,
    r: Extract<MenuRow, { kind: "heading" }>,
  ): Block {
    const folded = isFolded(r, false);
    if (folded === undefined) {
      // (with no words it is the page's dividing line)
      const blank = !r.text.trim();
      return {
        h: 54,
        head: true,
        blank,
        paint: (y) => {
          if (!blank) return p.text(r.text, x + 6, y + 30, SMALL, MUTE);
          p.g.fillStyle = "rgba(255,255,255,.2)";
          p.g.fillRect(x, y + 26, w, 3);
        },
      };
    }
    const act = () => {
      setFold(r, !folded, false);
      // (opened it may no longer fit this page, folded there may be fewer: it is followed)
      this.seek = `head:${r.section}`;
      this.touch();
    };
    return {
      h: KEY,
      head: true,
      id: `head:${r.section}`,
      paint: (y) => {
        p.card(x, y, w, KEY);
        const mid = y + KEY / 2;
        const name = `${folded ? "▸" : "▾"} ${r.text}`;
        const half = w / 2 - 40;
        const said = folded ? r.summary : undefined;
        const most = said ? half : w - 60;
        p.text(name, x + 30, mid, SMALL, INK, "left", true, most);
        if (said)
          p.text(said, x + w - 30, mid, SMALL, MUTE, "right", false, half);
        p.spots.push({ x, y, w, h: KEY, act });
      },
    };
  }
  /**
   * A locker: its figures, its places in lines, and under those of the picked one what can be done with it. An empty
   * place opens the things that still fit.
   */
  private locker(
    p: Glass,
    x: number,
    w: number,
    { locker: { lock, items, set } }: LockerNode,
  ): Block[] {
    const { full, empty } = cells(items, lock);
    const used = usedOf(items);
    const over = !fits(lock, items);
    const now = JSON.stringify(items);
    if (now !== this.packedOf) this.packed = null;
    /** A change by the locker's own keys: what is picked stays picked. */
    const change = (list: typeof items) => {
      this.packedOf = JSON.stringify(list);
      set(list);
    };
    const picked = this.packed;
    const cols = Math.max(3, Math.floor((w + GAP) / (180 + GAP)));
    const k = (w - (cols - 1) * GAP) / cols;
    const high = Math.min(150, Math.round(k));
    const figures = 90 + (over ? HEAD : 0);
    const keys = HEAD + KEY + GAP;
    // (lines to a block: with the title, the figures and the keys they stay on one page)
    const lines = Math.max(
      1,
      Math.floor((this.room - 2 * keys - figures + GAP) / (high + GAP)),
    );
    const places = [...full, ...new Array<null>(empty).fill(null)];
    const bar = (at: number, y: number, n: number, of?: number, unit = "") => {
      const wide = (w - GAP) / 2;
      const from = x + at * (wide + GAP);
      const says = `${num(n)}${of ? ` of ${num(of)}` : ""} ${unit}`;
      p.text(says, from + 6, y + 30, SMALL, MUTE, "left", false, wide - 6);
      if (!of) return;
      p.g.fillStyle = "rgba(255,255,255,.14)";
      p.g.fillRect(from, y + 64, wide, 14);
      p.g.fillStyle = n > of + 1e-9 ? TONES.bad : LIT;
      p.g.fillRect(from, y + 64, wide * clamp(n / of), 14);
    };
    const pick = () => {
      const some = packable().filter((d) => room(lock, items, d.id) > 0);
      if (!some.length) return this.host.say("Nothing more fits");
      // (two across only where every full name fits)
      p.g.font = `700 ${SMALL}px ${FONT}`;
      const half = (p.W - 2 * EDGE - ROOM - GAP) / 2 - 24;
      const long = some.some((d) => p.g.measureText(d.name).width > half);
      this.show({
        title: "Things to pack",
        cols: p.W < ROOMY || long ? 1 : 2,
        rows: 5,
        keys: some.map((d) => ({
          label: d.name,
          under: packedSays(d),
          on: false,
          act: this.used(() => change(add(lock, items, d.id, 1).items)),
        })),
      });
    };
    const place = (c: (typeof places)[number], px: number, y: number) => {
      const it = c && items[c.at];
      const on = !!c && c.at === picked;
      p.card(px, y, k, high, on);
      const [cx, cy] = [px + k / 2, y + high / 2];
      if (it) {
        const d = defOf(it.id);
        const pic = d && pictured(d.id, () => partPicture(d));
        const side = Math.min(k, high) - 8;
        if (d && !pic) this.waits.push(d);
        if (pic) p.g.drawImage(pic, cx - side / 2, cy - side / 2, side, side);
        else
          p.text(d?.short ?? "?", cx, cy, SMALL, INK, "center", true, k - 16);
        if (c.n > 1)
          p.text(
            `${c.n}`,
            px + k - 14,
            y + high - 30,
            SMALL,
            INK,
            "right",
            true,
          );
      } else p.text("+", cx, cy, 64, MUTE, "center");
      const act = c
        ? () => {
            this.packed = on ? null : c.at;
            this.packedOf = now;
            if (!on) this.seek = "picked";
            this.touch();
          }
        : pick;
      p.spots.push({ x: px, y, w: k, h: high, act });
    };
    /** The picked one's name, and what can be done with it. */
    const tools = (at: number, y: number) => {
      const it = items[at];
      const key = Math.min(KEY, Math.round(w * 0.14));
      const out = 2 * key;
      const from = x + w - out - 2 * (key + GAP);
      const name = defOf(it.id)?.name ?? "Unknown thing";
      p.text(
        `${name} ×${it.n}`,
        x + 6,
        y + 30,
        SMALL,
        INK,
        "left",
        true,
        w - 12,
      );
      const at2 = y + HEAD;
      const less = this.used(() => {
        if (it.n === 1) this.packed = null;
        change(take(items, at, 1));
      });
      const more =
        !it.kept && room(lock, items, it.id) > 0
          ? this.used(() => change(add(lock, items, it.id, 1).items))
          : undefined;
      const all = this.used(() => {
        this.packed = null;
        change(take(items, at, it.n));
      });
      p.button({ x: from, y: at2, w: key, h: KEY, act: less }, "−");
      p.button({ x: from + key + GAP, y: at2, w: key, h: KEY, act: more }, "+");
      p.button(
        { x: x + w - out, y: at2, w: out, h: KEY, act: all },
        "Take out",
      );
    };
    const blocks: Block[] = [];
    for (let i = 0; i < places.length; i += lines * cols) {
      const some = places.slice(i, i + lines * cols);
      const top = i ? 0 : figures;
      const tall = Math.ceil(some.length / cols) * (high + GAP) - GAP;
      const here = picked !== null && some.some((c) => c?.at === picked);
      // (an entry over several blocks has its keys once)
      const first = here && full.findIndex((c) => c.at === picked) >= i;
      blocks.push({
        h: top + tall + (first ? keys : 0),
        id: first ? "picked" : undefined,
        paint: (y) => {
          if (top) {
            bar(0, y, used.volume, lock.volume, "L");
            bar(1, y, used.kg, lock.mass, "kg");
            if (over)
              p.text(
                "More than it holds now",
                x + 6,
                y + 110,
                SMALL,
                TONES.bad,
              );
          }
          some.forEach((c, n) =>
            place(
              c,
              x + (n % cols) * (k + GAP),
              y + top + Math.floor(n / cols) * (high + GAP),
            ),
          );
          if (first) tools(picked!, y + top + tall + GAP);
        },
      });
    }
    return blocks;
  }
  /** − value +, a step at a press; it stops at the ends. In the size group: the widths, m. */
  private stepper(p: Glass, x: number, w: number, r: Slider): Block {
    const { min, max, step, show } = sliderScale(r);
    const size = this.group === "size";
    const label = size ? "Across, m" : r.label;
    // (what was last pressed, which the rows may not say yet)
    const value = stepped(r);
    const by = (sign: -1 | 1) =>
      this.used(() => {
        const from = stepped(r);
        const to = +Math.max(min, Math.min(max, from + sign * step)).toFixed(6);
        if (to === from) return;
        pressStep(r, from, to);
        r.set(to);
        r.done?.(to);
      });
    const less = value > min ? by(-1) : undefined;
    const more = value < max ? by(1) : undefined;
    // (on the watch the keys narrow, to leave room for the figure between them)
    const key = Math.min(KEY, Math.round(w * 0.28));
    const wide = 2 * key + 240;
    p.g.font = `500 ${SMALL}px ${FONT}`;
    const over = w < LINE || p.g.measureText(label).width > w - wide - 60;
    const top = over ? HEAD : 0;
    return {
      h: top + KEY,
      paint: (at) => {
        const y = at + top;
        const mid = y + KEY / 2;
        if (over) p.text(label, x + 6, at + 30, SMALL, MUTE, "left", false, w);
        else {
          p.card(x, y, w, KEY);
          p.text(label, x + 30, mid, SMALL, INK, "left", false, w - wide - 50);
        }
        const from = over ? x : x + w - wide;
        const span = over ? w : wide;
        p.button({ x: from, y, w: key, h: KEY, act: less }, "−");
        p.button({ x: x + w - key, y, w: key, h: KEY, act: more }, "+");
        // (while the fine slider is held, as it would be)
        const says = size && this.drag ? this.across() : show(value);
        const most = span - 2 * key - 2 * GAP;
        p.text(says, from + span / 2, mid, 64, INK, "center", true, most);
      },
    };
  }
  /** Up to three short names side by side in one bar, the chosen one lit; null where they don't fit. */
  private segments(
    p: Glass,
    x: number,
    w: number,
    label: string,
    keys: { label: string; on: boolean; act: () => void }[],
  ): Block | null {
    p.g.font = `700 ${SMALL}px ${FONT}`;
    const long = Math.max(...keys.map((k) => p.g.measureText(k.label).width));
    const least = keys.length * (long + 32) + 16;
    if (least > w) return null;
    const named = p.g.measureText(label).width + 60;
    const over = w < LINE || named + least > w;
    const top = over ? HEAD : 0;
    const span = over ? w : Math.max(least, Math.min(w * 0.6, w - named));
    return {
      h: top + KEY,
      paint: (at) => {
        const y = at + top;
        const mid = y + KEY / 2;
        if (over) p.text(label, x + 6, at + 30, SMALL, MUTE, "left", false, w);
        p.card(x, y, w, KEY);
        if (!over)
          p.text(label, x + 30, mid, SMALL, INK, "left", false, w - span - 40);
        const from = x + w - span + 8;
        const k = (span - 16) / keys.length;
        keys.forEach(({ label: name, on, act }, i) => {
          const spot = { x: from + i * k, y: y + 8, w: k, h: KEY - 16, act };
          p.card(spot.x, spot.y, spot.w, spot.h, on);
          const c = on ? LIT : INK;
          p.text(name, spot.x + k / 2, mid, SMALL, c, "center", true, k - 24);
          p.spots.push(spot);
        });
      },
    };
  }
  private info(
    p: Glass,
    x: number,
    w: number,
    text: string,
    tone?: Tone,
  ): Block {
    const lines = wrapped(p, text, w - 40);
    const c = tone ? TONES[tone] : INK;
    return {
      h: lines.length * 58 + 16,
      paint: (y) =>
        lines.forEach((s, i) =>
          p.text(s, x + 20, y + 36 + i * 58, SMALL, c, "left", false, w - 40),
        ),
    };
  }
  private value(
    p: Glass,
    x: number,
    w: number,
    r: Extract<MenuRow, { kind: "value" }>,
  ): Block {
    const level = r.level === undefined ? null : clamp(r.level || 0);
    const over = w < LINE;
    const half = w / 2 - 40;
    const names = wrapped(p, r.label, over ? w : half);
    const figures = wrapped(p, r.value, over ? w - 60 : half, true);
    // (where the name is over the card, its further lines push the card down; else the longer of the two sizes it)
    const top = over ? HEAD + (names.length - 1) * 58 : 0;
    const more = (Math.max(figures.length, over ? 1 : names.length) - 1) * 58;
    const high = more + (level === null ? 96 : 124);
    return {
      h: top + high,
      paint: (at) => {
        const y = at + top;
        p.card(x, y, w, high);
        const c = r.tone ? TONES[r.tone] : INK;
        names.forEach((s, i) =>
          over
            ? p.text(s, x + 6, at + 30 + i * 58, SMALL, MUTE, "left", false, w)
            : p.text(
                s,
                x + 30,
                y + 48 + i * 58,
                SMALL,
                MUTE,
                "left",
                false,
                half,
              ),
        );
        figures.forEach((s, i) =>
          p.text(
            s,
            x + w - 30,
            y + 48 + i * 58,
            SMALL,
            c,
            "right",
            true,
            over ? w - 60 : half,
          ),
        );
        if (level === null) return;
        p.g.fillStyle = "rgba(255,255,255,.14)";
        p.g.fillRect(x + 30, y + more + 92, w - 60, 14);
        p.g.fillStyle = c === INK ? LIT : c;
        p.g.fillRect(x + 30, y + more + 92, (w - 60) * level, 14);
      },
    };
  }
  /** Keys side by side, or in lines where they don't fit. */
  private keys(
    p: Glass,
    x: number,
    w: number,
    items: { label: string; on?: boolean; act: () => void }[],
  ): Block {
    p.g.font = `700 ${SMALL}px ${FONT}`;
    const long = Math.max(...items.map((i) => p.g.measureText(i.label).width));
    let cols = Math.min(items.length, items.length > 5 ? 3 : 5);
    while (cols > 1 && (w - (cols - 1) * GAP) / cols - 24 < long) cols--;
    const rows = Math.ceil(items.length / cols);
    const k = (w - (cols - 1) * GAP) / cols;
    const says = items.map((i) => fitted(wrapped(p, i.label, k - 24, true), 4));
    const tall = Math.max(...says.map((s) => holding(s, KEY)));
    const high = Math.min(tall, Math.max(KEY, this.room));
    return {
      h: rows * (high + GAP) - GAP,
      paint: (y) =>
        items.forEach(({ on, act }, i) => {
          const at = {
            x: x + (i % cols) * (k + GAP),
            y: y + Math.floor(i / cols) * (high + GAP),
            w: k,
            h: high,
            act,
          };
          p.button(at, "", "", on ? "on" : "plain");
          const [cx, mid] = [at.x + k / 2, at.y + high / 2];
          const c = on ? LIT : INK;
          const apart = Math.min(LINES, (high - 32) / says[i].length);
          stacked(p, says[i], cx, mid, c, "center", true, k - 24, 48, apart);
        }),
    };
  }
  private toggle(
    p: Glass,
    x: number,
    w: number,
    label: string,
    on: boolean,
    act: (() => void) | undefined,
  ): Block {
    const narrow = w < LINE;
    const all = wrapped(p, label, narrow ? w : w - 200);
    const names = narrow ? fitted(all, 3) : all;
    const tall = HEAD + (names.length - 1) * LINES + KEY > this.room;
    const apart = narrow && tall ? TIGHT : LINES;
    const over = narrow ? HEAD + (names.length - 1) * apart : 0;
    const high = narrow ? Math.min(KEY, this.room - over) : holding(names, KEY);
    return {
      h: over + high,
      paint: (top) => {
        // (one that takes no press is dim)
        p.g.save();
        if (!act) p.g.globalAlpha = 0.45;
        if (narrow)
          names.forEach((s, i) =>
            p.text(
              s,
              x + 6,
              top + 30 + i * apart,
              SMALL,
              INK,
              "left",
              false,
              w,
            ),
          );
        const y = top + over;
        p.card(x, y, w, high);
        const mid = y + high / 2;
        if (!narrow)
          stacked(p, names, x + 30, mid, INK, "left", false, w - 200);
        const at = x + w - 152;
        p.g.beginPath();
        p.g.roundRect(at, mid - 32, 124, 64, 32);
        p.g.fillStyle = on ? LIT : "#31476a";
        p.g.fill();
        p.g.beginPath();
        p.g.arc(at + (on ? 92 : 32), mid, 25, 0, 7);
        p.g.fillStyle = "#fff";
        p.g.fill();
        p.g.restore();
        p.spots.push({ x, y: top, w, h: over + high, act });
      },
    };
  }
  private check(
    p: Glass,
    x: number,
    w: number,
    r: Extract<MenuRow, { kind: "check" }>,
  ): Block {
    const h = r.note ? 150 : KEY;
    return {
      h,
      paint: (y) => {
        const wide = r.remove ? w - KEY - GAP : w;
        p.card(x, y, wide, h, r.on);
        const mid = y + (r.note ? 48 : h / 2);
        const c = r.on ? LIT : INK;
        p.text(r.on ? "☑" : "☐", x + 30, mid, 64, c);
        p.text(r.label, x + 116, mid, SMALL, c, "left", true, wide - 136);
        if (r.note)
          p.text(
            r.note,
            x + 116,
            y + 108,
            SMALL,
            MUTE,
            "left",
            false,
            wide - 136,
          );
        p.spots.push({ x, y, w: wide, h, act: this.used(r.act) });
        if (!r.remove) return;
        const act = this.used(r.remove);
        p.button({ x: x + w - KEY, y, w: KEY, h, act }, "✕");
      },
    };
  }
  /** A key across: what it is at the left, what it is set to at the right. Pressed, more comes up. */
  private line(
    p: Glass,
    x: number,
    w: number,
    label: string,
    now: string,
    to: (() => void) | Bind,
  ): Block {
    const act = typeof to === "function" ? to : () => this.bindKeys(label, to);
    const narrow = w < LINE;
    const half = w / 2 - 40;
    const all = wrapped(p, label, narrow ? w : half + 60);
    const names = narrow ? fitted(all, 3) : all;
    const most = narrow ? w - 24 : half - 40;
    // (the arrow is left out where what it is set to needs all the width)
    let set = wrapped(p, `${now}  ›`, most, true);
    if (set.length > 1) set = wrapped(p, now, most, true);
    const tall = HEAD + (names.length - 1) * LINES + KEY > this.room;
    const apart = narrow && tall ? TIGHT : LINES;
    const over = narrow ? HEAD + (names.length - 1) * apart : 0;
    const fits = narrow ? this.room - over : Infinity;
    const want = Math.max(holding(set, KEY), narrow ? 0 : holding(names, KEY));
    const high = Math.min(want, fits);
    const pad = narrow ? 12 : 30;
    return {
      h: over + high,
      paint: (top) => {
        if (narrow)
          names.forEach((s, i) =>
            p.text(
              s,
              x + 6,
              top + 30 + i * apart,
              SMALL,
              INK,
              "left",
              false,
              w,
            ),
          );
        const y = top + over;
        p.card(x, y, w, high);
        const mid = y + high / 2;
        if (!narrow)
          stacked(p, names, x + 30, mid, INK, "left", false, half + 60);
        stacked(p, set, x + w - pad, mid, LIT, "right", true, most);
        p.spots.push({ x, y: top, w, h: over + high, act });
      },
    };
  }
  private button(b: Bind) {
    return b.on === null ? "None" : `Button ${b.on}`;
  }
  private bindKeys(title: string, b: Bind) {
    const all = [null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    this.show({
      title,
      cols: 3,
      rows: 4,
      keys: all.map((n) => ({
        label: n === null ? "None" : String(n),
        on: b.on === n,
        act: this.used(() => b.set(n)),
      })),
    });
  }
  private show(sheet: Sheet) {
    this.sheet = sheet;
    this.under = this.page;
    const on = Math.max(
      0,
      sheet.keys.findIndex((k) => k.on),
    );
    this.page = Math.floor(on / (sheet.cols * sheet.rows));
    this.touch();
  }
  private keyPage(p: Glass) {
    const small = p.W < ROOMY;
    const { title, cols, keys } = this.sheet!;
    // (on the watch fewer lines of keys to a page, as high as ever)
    const rows = small ? Math.min(2, this.sheet!.rows) : this.sheet!.rows;
    const per = cols * rows;
    this.pages = Math.ceil(keys.length / per);
    this.page = Math.min(this.page, this.pages - 1);
    const b = small ? DONE : 230;
    p.text(title, 36, 70, 50, INK, "left", true, p.W - 110 - b);
    const back = () => {
      this.leaveSheet();
      this.touch();
    };
    p.button({ x: p.W - 28 - b, y: 18, w: b, h: BACK, act: back }, "Back");
    const top = small ? BACK + 2 * GAP : TOP;
    const w = p.W - 2 * EDGE - (this.pages > 1 ? ROOM : 0);
    const k = (w - (cols - 1) * GAP) / cols;
    const tall = p.H - top - 28;
    const h = (tall - (rows - 1) * GAP) / rows;
    keys
      .slice(this.page * per, (this.page + 1) * per)
      .forEach(({ label, under, on, act }, i) => {
        const at = {
          x: EDGE + (i % cols) * (k + GAP),
          y: top + Math.floor(i / cols) * (h + GAP),
          w: k,
          h,
          act,
        };
        p.button(at, label, under, on ? "on" : "plain");
      });
    if (this.pages > 1) this.bar(p, top, tall);
  }
  private ask(r: Extract<MenuRow, { kind: "text" }>) {
    this.words.ask({
      title: r.label,
      value: r.value,
      max: r.max,
      ok: "Set",
      done: (text) => {
        r.set(text);
        this.stale = true;
      },
    });
  }
  private color(
    p: Glass,
    x: number,
    w: number,
    r: Extract<MenuRow, { kind: "color" }>,
  ): Block {
    const all = [...COLORS, ...WHITES];
    const cols = w < LINE ? 4 : 6;
    const k = (w - (cols - 1) * GAP) / cols;
    return {
      h: HEAD + Math.ceil(all.length / cols) * (KEY + GAP) - GAP,
      paint: (y) => {
        p.text(r.label, x + 6, y + 30, SMALL, MUTE);
        all.forEach((c, i) => {
          const at = {
            x: x + (i % cols) * (k + GAP),
            y: y + HEAD + Math.floor(i / cols) * (KEY + GAP),
            w: k,
            h: KEY,
            act: this.used(() => r.set(c)),
          };
          p.card(at.x, at.y, at.w, at.h, r.value === c, c);
          if (r.value === c) {
            // (the card's own fill is the lit one: the color goes back over it, inside the rim)
            p.g.fillStyle = c;
            p.g.fillRect(at.x + 16, at.y + 16, at.w - 32, at.h - 32);
          }
          p.spots.push(at);
        });
      },
    };
  }
  private choice(p: Glass, x: number, w: number, r: Choice): Block {
    const keys = r.options.map((o) => ({
      label: o.name,
      on: o.id === r.value,
      act: this.used(() => {
        if (o.id !== r.value) r.set(o.id);
      }),
    }));
    if (
      r.segmented &&
      keys.length <= 3 &&
      r.options.every((o) => o.name.length <= 12)
    ) {
      const bar = this.segments(p, x, w, r.label, keys);
      if (bar) return bar;
    }
    const under = this.keys(p, x, w, keys);
    // (too many to lay out, or one under the other taller than the pane has room for: a key that opens them)
    if (keys.length > SIDE || HEAD + under.h > this.room) {
      const now = keys.find((k) => k.on)?.label ?? "";
      // (on the watch one key across, so that the names fit)
      const cols = p.W < ROOMY ? 1 : 2;
      const open = () =>
        this.show({ title: r.label, cols, rows: 5, keys: keys });
      return this.line(p, x, w, r.label, now, open);
    }
    return {
      h: HEAD + under.h,
      paint: (y) => {
        p.text(r.label, x + 6, y + 30, SMALL, MUTE, "left", false, w);
        under.paint(y + HEAD);
      },
    };
  }
  /** How wide the part is, m, as the size rows say it; while the fine slider is held, as it would be. */
  private across() {
    const { drag } = this;
    let says = drag?.row.show?.(drag.v);
    if (!says) {
      const head = this.rows.find(
        (x) => x.group === "size" && x.row.kind === "heading",
      )?.row;
      says = head?.kind === "heading" ? head.text : "";
    }
    return says.split("· ")[1]?.replace(" m", "") ?? "";
  }
  private slider(p: Glass, x: number, w: number, r: Slider): Block {
    const size = this.group === "size";
    const ranged = r.min !== undefined && r.max !== undefined;
    const min = ranged ? r.min! : 0;
    const max = ranged ? r.max! : 1;
    const step = r.step ?? (max - min) / 100;
    const show = (v: number) =>
      size
        ? `×${v.toFixed(2)}`
        : r.show
          ? r.show(v)
          : ranged
            ? `${+v.toPrecision(6)}${r.unit ?? ""}`
            : `${Math.round(v * 100)}%`;
    const low = r.limit?.low;
    // (two ends by name are too long to sit beside the label, and so is any figure on a narrow row: a line of its own)
    const under2 = r.limit?.names || w < LINE ? 52 : 0;
    const h = HEAD + 110 + under2;
    /** What the two ends stand at, the held one as the hand has it. */
    const ends = () => {
      const held = this.drag?.row === r ? this.drag : null;
      const other = r.limit?.mirrored && held ? -held.v : undefined;
      return {
        v: held && !held.low ? held.v : (other ?? r.value),
        under: held?.low ? held.v : (other ?? low?.value ?? min),
      };
    };
    return {
      h,
      paint: (y) => {
        const { v, under } = ends();
        const label = size ? "Fine" : r.label;
        p.text(
          label,
          x + 6,
          y + 30,
          SMALL,
          MUTE,
          "left",
          false,
          under2 ? w - 12 : w / 2,
        );
        p.text(
          r.limit ? limitSays(show, r, v, low ? under : undefined) : show(v),
          x + w - 6,
          y + 30 + under2,
          SMALL,
          INK,
          "right",
          true,
          under2 ? w - 12 : w / 2 - 20,
        );
        const [from, long, mid] = [x + 30, w - 60, y + HEAD + 50 + under2];
        const t = (n: number) =>
          from + long * clamp((n - min) / (max - min || 1));
        const { g } = p;
        g.lineCap = "round";
        g.lineWidth = 12;
        // (a limiter is lit from where nothing is, where it has no lower end)
        const lit = low ? under : r.limit ? Math.max(min, 0) : min;
        for (const [a, b, c] of [
          [from, from + long, "rgba(255,255,255,.14)"],
          [t(lit), t(r.limit?.lowOnly ? 0 : v), LIT],
        ] as const) {
          g.strokeStyle = c;
          g.beginPath();
          g.moveTo(a, mid);
          g.lineTo(b, mid);
          g.stroke();
        }
        if (r.limit) {
          g.fillStyle = MUTE;
          g.fillRect(from + long / 2 - 2, mid - 24, 4, 48);
        }
        g.fillStyle = "#ffd08a";
        for (const n of r.limit?.lowOnly ? [under] : low ? [under, v] : [v]) {
          g.beginPath();
          g.arc(t(n), mid, 30, 0, 7);
          g.fill();
        }
        const slide = (u: number) => {
          const at = min + clamp((u * w - 30) / long) * (max - min);
          let to = min + Math.round((at - min) / step) * step;
          const now = ends();
          // (the nearer handle is taken; two on one spot: the side of it that is pointed at says which)
          const lower =
            this.drag?.row === r
              ? this.drag.low
              : !!low &&
                (!!r.limit!.lowOnly ||
                  Math.abs(at - now.under) < Math.abs(at - now.v) ||
                  (now.under === now.v && at < now.under));
          if (r.limit)
            to = limitHeld(min, to, !!lower, lower ? now.v : now.under);
          const next = Math.min(max, +to.toPrecision(12));
          const was = lower ? now.under : now.v;
          this.drag = { row: r, v: next, low: lower };
          if (next === was) return;
          (lower ? low! : r).set(next);
          this.touch();
        };
        const slid = () => {
          const { drag } = this;
          this.drag = null;
          if (drag?.row !== r) return;
          if (!drag.low) r.done?.(drag.v);
          this.stale = true;
        };
        p.spots.push({ x, y: y + HEAD, w, h: h - HEAD, slide, slid });
      },
    };
  }
}
const clamp = (v: number) => Math.max(0, Math.min(1, v));
