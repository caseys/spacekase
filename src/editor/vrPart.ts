import { Glass, INK, LIT, MUTE, SMALL } from "../render/vrGlass";
import { COLORS } from "../render/vrPage";
import { FONT } from "../render/vrPanel";
import { canType, Words } from "../render/vrType";
import type { Bind, MenuRow, Tone } from "../ui/partMenu";
import { partDef, type PartDef } from "../vessel/catalog";
import type { Bench } from "./bench";
import type { PartGroup } from "./partRows";
import { partPicture } from "./thumbs";
import { DOTS, RAIL, pictured } from "./vrDrum";

export interface PartHost {
  bench: Bench;
  /** A copy of it into the hand: it stays there until the next pull. */
  copy(id: number): void;
  say(text: string): void;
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

/** One row as it is laid out: how high, and how it is painted from y down. */
interface Block {
  h: number;
  paint(y: number): void;
  /** A title: not to be left at the foot of a page. */
  head?: boolean;
}
/** A page of keys, in place of the rows. */
interface Sheet {
  title: string;
  cols: number;
  rows: number;
  keys: { label: string; on: boolean; act: () => void }[];
}
type Slider = Extract<MenuRow, { kind: "slider" }>;
type Choice = Extract<MenuRow, { kind: "choice" }>;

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
  private sheet: Sheet | null = null;
  /** The page of rows it was opened from. */
  private under = 0;
  private drag: { row: Slider; v: number } | null = null;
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
    this.sheet = this.drag = null;
    this.stale = true;
    this.touch();
  }
  close() {
    this.words.close();
    this.id = this.sheet = this.drag = null;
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
    p.paint(this.key, () => (this.sheet ? this.keyPage(p) : this.settings(p)));
  }

  /** What the pane says has changed. */
  private touch() {
    this.key = `part|${++this.stamp}`;
  }
  private load(part: string | undefined) {
    this.stale = false;
    this.leaveSheet();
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
    const all = this.host.bench.part.rows(id).filter(({ row }) => {
      if (row.kind === "node") return false;
      return canType() || row.kind !== "text";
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
      this.group = GROUPS.find(([g]) => this.has(g))?.[0] ?? this.group;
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
    this.rail(p);
    this.title(p);
    const x = RAIL + EDGE;
    const full = DOTS - x - EDGE;
    const bottom = p.H - 28 - KEYS - GAP;
    let pages = this.paged(this.blocks(p, x, full), bottom - TOP);
    // (with a bar at the side there is less width, which can make rows taller)
    if (pages.length > 1)
      pages = this.paged(this.blocks(p, x, full - ROOM), bottom - TOP);
    this.pages = Math.max(1, pages.length);
    this.page = Math.min(this.page, this.pages - 1);
    let y = TOP;
    for (const b of pages[this.page] ?? []) {
      b.paint(y);
      y += b.h + GAP;
    }
    if (this.pages > 1) this.bar(p, TOP, bottom - TOP);
    this.foot(p, x, full);
  }
  private paged(blocks: Block[], room: number) {
    const pages: Block[][] = [];
    let some: Block[] = [];
    let used = 0;
    for (const b of blocks) {
      const over = some.length === ROWS || used + b.h > room;
      if (some.length && over) {
        const head = some.at(-1)!.head ? some.pop()! : null;
        pages.push(some);
        some = head ? [head] : [];
        used = head ? head.h + GAP : 0;
      }
      some.push(b);
      used += b.h + GAP;
    }
    if (some.length) pages.push(some);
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
    const most = DOTS - EDGE - at - (many ? 140 : 0);
    p.text(this.def!.short, at, 72, 58, INK, "left", true, most);
    if (many) p.text(many, DOTS - EDGE, 72, 58, LIT, "right", true);
  }
  private foot(p: Glass, x: number, w: number) {
    const k = (w - 2 * GAP) / 3;
    const y = p.H - 28 - KEYS;
    const at = (i: number) => ({ x: x + i * (k + GAP), y, w: k, h: KEYS });
    const id = this.id!;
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
    const x = DOTS - EDGE - BAR;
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
    const size = this.group === "size";
    return some.flatMap(({ row: r }): Block[] => {
      switch (r.kind) {
        case "node":
          return [];
        case "heading":
          // (in the size group the title and the figures say it)
          if (size) return [];
          return [
            {
              h: 54,
              head: true,
              paint: (y) => p.text(r.text, x + 6, y + 30, SMALL, MUTE),
            },
          ];
        case "info":
          return [this.info(p, x, w, r.text, r.tone)];
        case "value":
          return [this.value(p, x, w, r)];
        case "button": {
          // (a locker's grid can't be painted: what it says is all there is)
          if (r.label.startsWith("Locker ·"))
            return [this.info(p, x, w, r.label)];
          return [this.keys(p, x, w, [{ ...r, act: this.used(r.act) }])];
        }
        case "buttons": {
          const items = r.items.map((i) => ({ ...i, act: this.used(i.act) }));
          return [this.keys(p, x, w, items)];
        }
        case "toggle": {
          const label = size ? "Size what hangs below too" : r.label;
          return [this.toggle(p, x, w, label, r.on, this.used(r.act))];
        }
        case "check":
          return [this.check(p, x, w, r)];
        case "bind":
          return [this.line(p, x, w, r.label, this.button(r.bind), r.bind)];
        case "text": {
          const act = () => this.ask(r);
          const now = r.value || r.hint || "…";
          return [this.line(p, x, w, r.label, now, act)];
        }
        case "color":
          return [this.color(p, x, w, r)];
        case "choice":
          return [this.choice(p, x, w, r)];
        case "slider":
          return [this.slider(p, x, w, r)];
      }
    });
  }
  private info(
    p: Glass,
    x: number,
    w: number,
    text: string,
    tone?: Tone,
  ): Block {
    p.g.font = `500 ${SMALL}px ${FONT}`;
    const lines = [""];
    for (const word of text.split(" ")) {
      const i = lines.length - 1;
      const longer = lines[i] ? `${lines[i]} ${word}` : word;
      if (!lines[i] || p.g.measureText(longer).width <= w - 40)
        lines[i] = longer;
      else lines.push(word);
    }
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
    return {
      h: level === null ? 96 : 124,
      paint: (y) => {
        p.card(x, y, w, level === null ? 96 : 124);
        const c = r.tone ? TONES[r.tone] : INK;
        const half = w / 2 - 40;
        p.text(r.label, x + 30, y + 48, SMALL, MUTE, "left", false, half);
        p.text(r.value, x + w - 30, y + 48, SMALL, c, "right", true, half);
        if (level === null) return;
        p.g.fillStyle = "rgba(255,255,255,.14)";
        p.g.fillRect(x + 30, y + 92, w - 60, 14);
        p.g.fillStyle = c === INK ? LIT : c;
        p.g.fillRect(x + 30, y + 92, (w - 60) * level, 14);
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
    return {
      h: rows * (KEY + GAP) - GAP,
      paint: (y) =>
        items.forEach(({ label, on, act }, i) => {
          const at = {
            x: x + (i % cols) * (k + GAP),
            y: y + Math.floor(i / cols) * (KEY + GAP),
            w: k,
            h: KEY,
            act,
          };
          p.button(at, label, "", on ? "on" : "plain");
        }),
    };
  }
  private toggle(
    p: Glass,
    x: number,
    w: number,
    label: string,
    on: boolean,
    act: () => void,
  ): Block {
    return {
      h: KEY,
      paint: (y) => {
        p.card(x, y, w, KEY);
        const mid = y + KEY / 2;
        p.text(label, x + 30, mid, SMALL, INK, "left", false, w - 200);
        const at = x + w - 152;
        p.g.beginPath();
        p.g.roundRect(at, mid - 32, 124, 64, 32);
        p.g.fillStyle = on ? LIT : "#31476a";
        p.g.fill();
        p.g.beginPath();
        p.g.arc(at + (on ? 92 : 32), mid, 25, 0, 7);
        p.g.fillStyle = "#fff";
        p.g.fill();
        p.spots.push({ x, y, w, h: KEY, act });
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
    return {
      h: KEY,
      paint: (y) => {
        p.card(x, y, w, KEY);
        const mid = y + KEY / 2;
        const half = w / 2 - 40;
        p.text(label, x + 30, mid, SMALL, INK, "left", false, half + 60);
        p.text(
          `${now}  ›`,
          x + w - 30,
          mid,
          SMALL,
          LIT,
          "right",
          true,
          half - 40,
        );
        p.spots.push({ x, y, w, h: KEY, act });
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
    const { title, cols, rows, keys } = this.sheet!;
    const per = cols * rows;
    this.pages = Math.ceil(keys.length / per);
    this.page = Math.min(this.page, this.pages - 1);
    p.text(title, 36, 70, 50, INK, "left", true, DOTS - 340);
    const back = () => {
      this.leaveSheet();
      this.touch();
    };
    p.button({ x: DOTS - 258, y: 18, w: 230, h: 104, act: back }, "Back");
    const w = DOTS - 2 * EDGE - (this.pages > 1 ? ROOM : 0);
    const k = (w - (cols - 1) * GAP) / cols;
    const tall = p.H - TOP - 28;
    const h = (tall - (rows - 1) * GAP) / rows;
    keys
      .slice(this.page * per, (this.page + 1) * per)
      .forEach(({ label, on, act }, i) => {
        const at = {
          x: EDGE + (i % cols) * (k + GAP),
          y: TOP + Math.floor(i / cols) * (h + GAP),
          w: k,
          h,
          act,
        };
        p.button(at, label, "", on ? "on" : "plain");
      });
    if (this.pages > 1) this.bar(p, TOP, tall);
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
    const cols = 6;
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
    const size = this.group === "size";
    const keys = r.options.map((o) => ({
      label: o.name,
      on: o.id === r.value,
      act: this.used(() => {
        if (o.id !== r.value) r.set(o.id);
      }),
    }));
    if (!size && keys.length > SIDE) {
      const now = keys.find((k) => k.on)?.label ?? "";
      const open = () =>
        this.show({ title: r.label, cols: 2, rows: 5, keys: keys });
      return this.line(p, x, w, r.label, now, open);
    }
    const under = this.keys(p, x, w, keys);
    return {
      h: HEAD + under.h,
      paint: (y) => {
        if (size) {
          p.text("Across, m", x + 6, y + 30, SMALL, MUTE);
          p.text(this.across(), x + w - 6, y + 26, 64, INK, "right", true);
        } else p.text(r.label, x + 6, y + 30, SMALL, MUTE, "left", false, w);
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
    const h = HEAD + 110;
    return {
      h,
      paint: (y) => {
        const v = this.drag?.row === r ? this.drag.v : r.value;
        const label = size ? "Fine" : r.label;
        p.text(label, x + 6, y + 30, SMALL, MUTE, "left", false, w / 2);
        p.text(
          show(v),
          x + w - 6,
          y + 30,
          SMALL,
          INK,
          "right",
          true,
          w / 2 - 20,
        );
        const [from, long, mid] = [x + 30, w - 60, y + HEAD + 50];
        const t = clamp((v - min) / (max - min || 1));
        const { g } = p;
        g.lineCap = "round";
        g.lineWidth = 12;
        for (const [to, c] of [
          [long, "rgba(255,255,255,.14)"],
          [long * t, LIT],
        ] as const) {
          g.strokeStyle = c;
          g.beginPath();
          g.moveTo(from, mid);
          g.lineTo(from + to, mid);
          g.stroke();
        }
        g.fillStyle = "#ffd08a";
        g.beginPath();
        g.arc(from + long * t, mid, 30, 0, 7);
        g.fill();
        const slide = (u: number) => {
          const at = min + clamp((u * w - 30) / long) * (max - min);
          const to = min + Math.round((at - min) / step) * step;
          const next = Math.min(max, +to.toPrecision(12));
          const was = this.drag?.row === r ? this.drag.v : r.value;
          this.drag = { row: r, v: next };
          if (next === was) return;
          r.set(next);
          this.touch();
        };
        const slid = () => {
          const { drag } = this;
          this.drag = null;
          if (drag?.row !== r) return;
          r.done?.(drag.v);
          this.stale = true;
        };
        p.spots.push({ x, y: y + HEAD, w, h: h - HEAD, slide, slid });
      },
    };
  }
}
const clamp = (v: number) => Math.max(0, Math.min(1, v));
