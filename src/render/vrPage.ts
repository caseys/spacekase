import * as THREE from "three/webgpu";
import { questionInHeadset, wordsOf, type CardAtHand } from "../ui/cards";
import { WATCH_FACE } from "./vrGadget";
import { Board } from "./vrPanel";
import { bigName } from "./vrTitleView";

const W = 1300;
/** How high: for a question, and for more than that. */
const LOW = 560;
const TALL = 1000;
/** The least dots across a picture that hangs beside the board is painted with. */
const SHOWN = 1280;
/** From the edges, and between things. */
const PAD = 44;
const GAP = 14;
/** How high the letters of a key's name are (vrPanel.ts paints them so). */
const LABEL = 38;
/** The column at the side with the keys that turn the page. */
const SIDE = 96;
/** Pictures to choose among: so many in a line, and how high. */
const TILES = 5;
const TILE = 150;
/** The large face beside what is said of them: how big, and how often it is looked at again (ms). */
const FACE = 210;
const LIVE = 250;
/** A board grown out of the watch is so much of the size it has in a room (vr.ts). */
export const WORN = 0.25;
/**
 * How it is laid out, dots: in a room, and on the watch, where it is no larger than the watch's face, with letters as
 * large as in a room: less round things, keys and pictures fewer to a line, a smaller face, and shorter keys to turn pages.
 */
interface Lay {
  W: number;
  pad: number;
  gap: number;
  side: number;
  tiles: number;
  keys: number;
  face: number;
  turn: number;
}
const ROOM: Lay = {
  W,
  pad: PAD,
  gap: GAP,
  side: SIDE,
  tiles: TILES,
  keys: 4,
  face: FACE,
  turn: 110,
};
const ON_WATCH: Lay = {
  W: Math.round((WATCH_FACE / WORN) * 1000),
  pad: 14,
  gap: 10,
  side: 64,
  tiles: 2,
  keys: 1,
  face: 120,
  turn: 80,
};
export const COLORS = [
  "#f08a24",
  "#e5484d",
  "#e6c229",
  "#3fb950",
  "#2f9e9e",
  "#3b82f6",
  "#8b5cf6",
  "#d9dee5",
];
/** What stands still over and under the rest, which is turned by pages. */
const TOP = ".wd-title, .sp-from, .sp-btns";
const FOOT = ".wd-acts, .sp-foot";
/** Not for a headset: what is only a picture, or needs a file of the computer's. */
const OUT =
  "svg, canvas, img, [aria-hidden=true], [data-page=out], .sp-kicker, h1, .sp-build";

/** Something of the page's, as it is painted here: how high it is, and how. */
interface Block {
  key: string;
  h: number;
  where: "top" | "mid" | "foot";
  paint(y: number): void;
}
const high = (o: THREE.Object3D) =>
  (o as THREE.Mesh<THREE.PlaneGeometry>).geometry.parameters.height;
const shows = (e: Element) =>
  e instanceof HTMLElement &&
  !e.hidden &&
  e.style.display !== "none" &&
  !e.matches(OUT);
const words = (e: Element) => (e.textContent ?? "").replace(/\s+/g, " ").trim();
/** What a list offers: not what is off or hidden, nor the empty first line that only says what it is for. */
const offered = (s: HTMLSelectElement) =>
  [...s.options].filter(
    (o, i) =>
      !o.matches(":disabled") &&
      !o.hidden &&
      o.style.display !== "none" &&
      !(i === 0 && !o.value),
  );
/** So many years or more are chosen by their ten first. */
const MANY = 24;
const ten = (o: HTMLOptionElement) => `${o.label.slice(0, 3)}0s`;
const pictureOf = (e: Element) =>
  e.querySelector<HTMLImageElement>(
    "img:not([aria-hidden=true], [data-page=out])",
  );
/** A button that is chosen by what it shows. (One whose picture failed stays among the others.) */
const tile = (b: Element) =>
  (!words(b) && !!pictureOf(b)) ||
  (b.matches("[role=radio]") &&
    !!pictureOf(b.closest("[role=radiogroup]") ?? b));
/** From another origin it would spoil the whole board for the headset. */
const ours = (src: string) =>
  /^(data|blob):/.test(src) ||
  new URL(src, location.href).origin === location.origin;
/** Whether a picture can be painted, is still to come, or never will be. */
function stateOf(i: HTMLImageElement): "there" | "coming" | "lost" {
  const src = i.getAttribute("src");
  if (!src || !i.complete) return "coming";
  return i.naturalWidth && ours(src) ? "there" : "lost";
}
/** A picture as large as fits in the box, in its middle, in its own shape. */
function fit(
  g: CanvasRenderingContext2D,
  pic: HTMLImageElement | HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const [pw, ph] =
    pic instanceof HTMLImageElement
      ? [pic.naturalWidth, pic.naturalHeight]
      : [pic.width, pic.height];
  if (!pw || !ph) return;
  const k = Math.min(w / pw, h / ph);
  g.drawImage(pic, x + (w - pw * k) / 2, y + (h - ph * k) / 2, pw * k, ph * k);
}
/** Where a picture is still to come. */
function awaited(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.fillStyle = "#2b3a50";
  g.beginPath();
  g.arc(x, y, r, 0, 2 * Math.PI);
  g.fill();
}

/**
 * Any question, list or card of the page's as a board in a headset: its words, and its own buttons and fields, which are
 * pressed there when they are pressed here. So there is one of each, and whatever it does it does in both.
 */
export class PageBoard {
  private readonly low = new Board(1.3, LOW / 1000, W, LOW, true);
  private readonly tall = new Board(1.3, TALL / 1000, W, TALL, true);
  private readonly worn = new Board(
    ON_WATCH.W / 1000,
    ON_WATCH.W / 1000,
    ON_WATCH.W,
    ON_WATCH.W,
    true,
  );
  board = this.tall;
  private lay = ROOM;
  private blocks: Block[] = [];
  private page = 0;
  private readAt = 0;
  private root: Element | null = null;
  /** How far in from the left what is being read stands: beside a face. */
  private inset = 0;
  /** Paints what moves, over what is there already. */
  private live: (() => void) | null = null;
  private livedAt = 0;
  /** A list of the page's that is open here, the ten years chosen in it, and the page it was opened from. */
  private list: {
    of: HTMLSelectElement;
    ten: string | null;
    from: number;
  } | null = null;
  /** Two lists that look alike are not one. */
  private readonly ids = new WeakMap<Element, number>();
  private lists = 0;

  get mesh(): THREE.Object3D {
    return this.board.mesh;
  }
  /**
   * Each frame it is up. watch: it is on the watch's face, where all of it is turned by pages, its title and the keys at
   * its foot too.
   */
  draw(root: Element, now: number, watch = false) {
    const lay = watch ? ON_WATCH : ROOM;
    const other = root !== this.root || lay !== this.lay;
    if (other) {
      this.root = root;
      this.lay = lay;
      this.page = this.readAt = 0;
      this.list = null;
    }
    if (now - this.readAt > 100) {
      this.readAt = now;
      const of = this.list?.of;
      // (gone, hidden or shut while its list was open)
      if (of && (!root.contains(of) || of.disabled || !shows(of)))
        this.shut(this.list!.from);
      this.blocks = this.list ? this.options() : this.read(root, "mid");
    }
    const { pad, gap } = lay;
    const sum = (all: Block[]) => all.reduce((h, b) => h + b.h + gap, 0);
    // (it doesn't shrink under a hand that is at it)
    const low = sum(this.blocks) + 2 * pad <= LOW;
    if (watch) this.board = this.worn;
    else if (other || !low) this.board = low ? this.low : this.tall;
    this.board.settle();
    const { H } = this.board;
    const of = (w: Block["where"]) =>
      this.blocks.filter((b) => b.where === w || (watch && w === "mid"));
    const [top, mid, foot] = watch
      ? [[], of("mid"), []]
      : [of("top"), of("mid"), of("foot")];
    const from = pad + sum(top);
    const till = H - pad - sum(foot);
    const pages: Block[][] = [[]];
    let y = from;
    for (const b of mid) {
      if (y + b.h > till && pages.at(-1)!.length) {
        pages.push([]);
        y = from;
      }
      pages.at(-1)!.push(b);
      y += b.h + gap;
    }
    this.page = Math.min(this.page, pages.length - 1);
    // (a title's version: in the board's corner, in the margin round all else)
    const build = watch ? null : root.querySelector(".sp-build");
    const mark = build ? words(build) : "";
    const key = [
      ...this.blocks.map((b) => b.key),
      this.page,
      pages.length,
      mark,
    ];
    this.board.draw(key.join("|"), () => {
      this.live = null;
      const put = (all: Block[], at: number) => {
        for (const b of all) {
          b.paint(at);
          at += b.h + gap;
        }
      };
      put(top, pad);
      put(pages[this.page], from);
      put(foot, till + gap);
      if (mark)
        this.board.text(
          mark,
          lay.W - pad / 2,
          H - pad / 2,
          24,
          "#6f86a6",
          Infinity,
          false,
          "right",
        );
      if (pages.length > 1) this.turner(from, till, pages.length);
    });
    if (this.live && now - this.livedAt >= LIVE) {
      this.livedAt = now;
      this.live();
    }
  }
  private turner(from: number, till: number, pages: number) {
    const { board: b, page } = this;
    const { W, pad, side, gap, turn } = this.lay;
    const x = W - pad - side + gap;
    const w = side - gap;
    const go = (by: number) =>
      page + by >= 0 && page + by < pages ? () => (this.page += by) : null;
    b.button("▲", x, from, w, turn, go(-1));
    b.button("▼", x, till - turn, w, turn, go(1));
    b.text(
      `${page + 1}/${pages}`,
      x + w / 2,
      (from + till) / 2,
      28,
      "#93a1b1",
      w,
      false,
      "center",
    );
  }

  private read(e: Element, where: Block["where"]): Block[] {
    const out: Block[] = [];
    let row: HTMLElement[] = [];
    const flush = () => {
      if (row.length) out.push(this.row(row, where));
      row = [];
    };
    for (const c of e.children) {
      if (!shows(c)) continue;
      const at = c.matches(TOP) ? "top" : c.matches(FOOT) ? "foot" : where;
      // (a world's name and the signs beside it are one line, whether it can be chosen or is)
      if (c instanceof HTMLButtonElement || c.matches(".sp-row-main")) {
        row.push(c as HTMLElement);
        if (row.length === (tile(c) ? this.lay.tiles : this.lay.keys)) flush();
        continue;
      }
      flush();
      if (c.matches(".wd-me")) {
        out.push(this.faced(c, at));
        continue;
      }
      if (c instanceof HTMLInputElement) out.push(...this.field(c, at));
      else if (c instanceof HTMLSelectElement) out.push(this.chosen(c, at));
      else if (c.matches(".wd-points"))
        out.push(...[...c.children].flatMap((li) => this.say(li, at)));
      else if (c.querySelector("button, input, select, .sp-row-main"))
        out.push(...this.read(c, at));
      else if (words(c)) out.push(...this.say(c, at));
    }
    flush();
    return out;
  }
  private get wide() {
    const { W, pad, side } = this.lay;
    return W - 2 * pad - side - this.inset;
  }
  /** As wide as what stands over and under the pages may be: on the watch they are among them. */
  private across(where: Block["where"]) {
    const { W, pad } = this.lay;
    return where === "mid" || this.lay === ON_WATCH ? this.wide : W - 2 * pad;
  }
  /** The large face, and beside it what goes with it. The page hides it from readers, as it says nothing: here too it is seen. */
  private faced(e: Element, where: Block["where"]): Block {
    const { pad, gap, face: f } = this.lay;
    // (on the watch over what goes with it: beside it there would be no room)
    const over = this.lay === ON_WATCH;
    this.inset = over ? 0 : f + gap;
    const beside = this.read(e, where);
    this.inset = 0;
    const words = beside.reduce((sum, b) => sum + b.h + gap, -gap);
    const h = over ? f + gap + words : Math.max(f, words);
    return {
      key: `face${beside.map((b) => b.key).join()}`,
      h,
      where,
      paint: (y) => {
        const board = this.board;
        const face = () => {
          const { g } = board;
          g.fillStyle = "#05080b";
          g.fillRect(pad, y, f, f);
          // (another face is another element)
          const pic = e.querySelector<HTMLImageElement | HTMLCanvasElement>(
            ":scope > canvas, :scope > img",
          );
          awaited(g, pad + f / 2, y + f / 2, f * 0.3);
          if (
            pic instanceof HTMLCanvasElement ||
            (pic && stateOf(pic) === "there")
          )
            fit(g, pic, pad, y, f, f);
          board.mesh.material.map!.needsUpdate = true;
        };
        face();
        this.live = face;
        let at = over ? y + f + gap : y;
        for (const b of beside) {
          b.paint(at);
          at += b.h + gap;
        }
      },
    };
  }
  private say(e: Element, where: Block["where"]): Block[] {
    // (lines of their own, as the page has them)
    if (e.matches(".sp-from"))
      return [...e.children].flatMap((c) => this.say(c, where));
    const text = words(e);
    const head = e.matches(".wd-title");
    const size = head ? 54 : e.matches("b") ? 38 : 31;
    const bold = size > 31;
    const wide = this.across(where);
    const x = this.lay.pad + this.inset;
    const { g } = this.board;
    g.font = `${bold ? 700 : 400} ${size}px ui-sans-serif, system-ui, sans-serif`;
    const color = bold ? "#fff" : "#c9d5e3";
    // On the watch each line is a block of its own, so that a page ends where a line does: as far apart as in a paragraph.
    if (this.lay === ON_WATCH)
      return this.broken(text, wide).map((l, i, all) => ({
        key: `${size}${i}${l}`,
        h:
          size * 1.35 -
          (i < all.length - 1 ? this.lay.gap : 0) +
          (head && i === all.length - 1 ? 12 : 0),
        where,
        paint: (y) =>
          this.board.text(l, x, y + size * 0.7, size, color, wide, bold),
      }));
    // One line more than it needs at most: words don't fill their lines. (A title is one line.)
    const lines = bold
      ? 1
      : Math.min(14, Math.ceil((g.measureText(text).width * 1.12) / wide));
    return [
      {
        key: `${size}${text}`,
        h: size * 1.35 * lines + (head ? 12 : 0),
        where,
        paint: (y) => {
          const mid = y + size * 0.7;
          if (lines === 1)
            this.board.text(
              text,
              x,
              mid,
              size,
              size > 31 ? "#fff" : "#c9d5e3",
              wide,
              size > 31,
            );
          else this.board.wrap(text, x, mid, size, color, wide, lines);
        },
      },
    ];
  }
  /** Buttons side by side, those with a sign for a name as small as it. */
  private row(all: HTMLElement[], where: Block["where"]): Block {
    const { pad, gap, tiles } = this.lay;
    const wide = this.across(where);
    const small = (b: HTMLElement) => !tile(b) && words(b).length < 3;
    const pictured = all.some(tile);
    const few = all.filter(small).length;
    const each =
      (wide - few * 90 - (all.length - 1) * gap) / (all.length - few || 1);
    const tall = all.some((b) => b.querySelector("span"));
    // (on the watch a name too long for its key goes on more lines of it, as large)
    const name = (b: HTMLElement) => words(b).replace(/ in VR$/, "");
    const said = (b: HTMLElement) =>
      this.lay === ON_WATCH && !tile(b) && !b.querySelector("b")
        ? this.labelLines(name(b), small(b) ? 90 : each)
        : 1;
    const lines = Math.max(...all.map(said));
    const h = pictured
      ? TILE
      : lines > 1
        ? lines * LABEL * 1.35 + 40
        : tall
          ? 112
          : 92;
    const look = (b: HTMLElement) =>
      b.matches(".primary, .sp-start:not(.sp-alt)")
        ? "main"
        : b.matches(
              "[aria-checked=true], [aria-selected=true], .on > .sp-row-main",
            )
          ? "on"
          : "plain";
    const off = (b: HTMLElement) =>
      !(b instanceof HTMLButtonElement) || b.disabled || !!b.dataset.page;
    const seen = (b: HTMLElement) => {
      const i = tile(b) && pictureOf(b);
      if (!i) return "";
      // (the end of its address is enough to tell one from the next)
      return stateOf(i) + i.src.length + i.src.slice(-24);
    };
    return {
      key: all.map((b) => name(b) + look(b) + off(b) + seen(b)).join(),
      h,
      where,
      paint: (y) => {
        let x = pad;
        for (const b of all) {
          const w = pictured
            ? (wide - (tiles - 1) * gap) / tiles
            : small(b)
              ? 90
              : each;
          const act = off(b)
            ? null
            : () => {
                this.readAt = 0;
                b.click();
              };
          const two = b.querySelector("b");
          const at = x;
          const chosen = look(b) === "on";
          this.board.button(
            name(b),
            x,
            y,
            w,
            h,
            act,
            look(b),
            tile(b)
              ? () => this.picture(b, at, y, w, h, chosen)
              : two
                ? () => {
                    const t = (
                      s: string,
                      dy: number,
                      size: number,
                      c: string,
                    ) => this.board.text(s, at + 26, y + dy, size, c, w - 50);
                    t(words(two), 38, 36, b.dataset.page ? "#8fa3bb" : "#fff");
                    t(
                      b.dataset.page ?? words(b.querySelector("span")!),
                      80,
                      27,
                      "#a9b8ca",
                    );
                  }
                : said(b) > 1
                  ? () =>
                      void this.board.wrap(
                        name(b),
                        at + 20,
                        y + h / 2,
                        LABEL,
                        !act
                          ? "#5d6b7d"
                          : look(b) === "main"
                            ? "#1a1206"
                            : "#e8eef6",
                        w - 40,
                        said(b),
                        true,
                        true,
                      )
                  : undefined,
          );
          x += w + gap;
        }
      },
    };
  }
  /** The words in lines no wider than that, in the board's letters as they are set, broken as vrPanel.ts wraps them. */
  private broken(text: string, wide: number) {
    const { g } = this.board;
    const lines: string[] = [];
    for (const w of text.split(/\s+/).filter(Boolean)) {
      const l = lines.at(-1);
      const both = l ? `${l} ${w}` : w;
      if (l !== undefined && g.measureText(both).width <= wide)
        lines[lines.length - 1] = both;
      else lines.push(w);
    }
    return lines;
  }
  /** How many lines a key's name takes, w dots wide, in its letters. */
  private labelLines(text: string, w: number) {
    const { g } = this.board;
    g.font = `700 ${LABEL}px ui-sans-serif, system-ui, sans-serif`;
    const lines = [""];
    for (const word of text.split(/\s+/)) {
      const both = `${lines.at(-1)} ${word}`.trim();
      if (!lines.at(-1) || g.measureText(both).width <= w - 40)
        lines[lines.length - 1] = both;
      else lines.push(word);
    }
    return lines.length;
  }
  /** What is on a button that shows a picture: it, or its name where there is none to be had. */
  private picture(
    b: HTMLElement,
    x: number,
    y: number,
    w: number,
    h: number,
    chosen: boolean,
  ) {
    const { g } = this.board;
    const img = pictureOf(b);
    const state = img ? stateOf(img) : "lost";
    if (state === "there") fit(g, img!, x + 8, y + 8, w - 16, h - 16);
    else if (state === "coming") awaited(g, x + w / 2, y + h / 2, h * 0.2);
    else {
      const label = words(b) || (b.getAttribute("aria-label") ?? "");
      this.board.text(
        label.split(",")[0],
        x + w / 2,
        y + h / 2,
        30,
        "#e8eef6",
        w - 16,
        true,
        "center",
      );
    }
    if (!chosen) return;
    g.strokeStyle = "#f08a24";
    g.lineWidth = 8;
    g.beginPath();
    g.roundRect(x + 4, y + 4, w - 8, h - 8, 12);
    g.stroke();
  }
  private id(e: Element) {
    let n = this.ids.get(e);
    if (!n) this.ids.set(e, (n = ++this.lists));
    return n;
  }
  /** A list, shut: what is chosen in it. The browser's own can't be seen in a headset, so it is never opened. */
  private chosen(s: HTMLSelectElement, where: Block["where"]): Block {
    const left = this.lay.pad + this.inset;
    const wide = this.wide;
    const text = s.selectedOptions[0]?.label ?? "";
    const open = () => {
      this.list = { of: s, ten: null, from: this.page };
      this.page = this.readAt = 0;
    };
    return {
      key: `list${this.id(s)} ${s.disabled}${text}`,
      h: 96,
      where,
      paint: (y) =>
        this.board.button(
          `${text}  ▾`,
          left,
          y,
          wide,
          96,
          s.disabled ? null : open,
        ),
    };
  }
  private shut(page: number) {
    this.list = null;
    this.page = page;
    this.readAt = 0;
  }
  /** The open list in place of all else: what it is for, what it offers (turned by pages if long), and the way back. */
  private options(): Block[] {
    const list = this.list!;
    const { of: s } = list;
    const all = offered(s);
    const byTen =
      all.length > MANY && all.every((o) => /^\d{4}$/.test(o.label));
    const these =
      byTen && !list.ten
        ? [...new Set(all.map(ten))]
        : byTen
          ? all.filter((o) => ten(o) === list.ten)
          : all;
    const now = s.selectedOptions[0];
    const items = these.map((o) => {
      if (typeof o === "string")
        return {
          label: o,
          on: !!s.value && ten(now) === o,
          act: () => {
            list.ten = o;
            this.page = this.readAt = 0;
          },
        };
      return {
        label: o.label,
        on: o.selected,
        act: () => {
          this.shut(list.from);
          if (o.selected) return;
          o.selected = true;
          s.dispatchEvent(new Event("input", { bubbles: true }));
          s.dispatchEvent(new Event("change", { bubbles: true }));
        },
      };
    });
    const longest = Math.max(0, ...items.map((i) => i.label.length));
    const { pad, gap } = this.lay;
    const room = this.lay === ROOM;
    const cols = longest <= 7 ? (room ? 4 : 2) : longest <= 14 && room ? 3 : 1;
    const wide = this.wide;
    const w = (wide - (cols - 1) * gap) / cols;
    const id = this.id(s);
    const title = `${s.getAttribute("aria-label") ?? ""}${byTen && list.ten ? `: ${list.ten}` : ""}`;
    const out: Block[] = [
      {
        key: `list${id}${title}`,
        h: 72,
        where: "top",
        paint: (y) =>
          this.board.text(title, pad, y + 36, 54, "#fff", wide, true),
      },
    ];
    for (let i = 0; i < items.length; i += cols) {
      const line = items.slice(i, i + cols);
      out.push({
        key: line.map((c) => c.label + c.on).join(),
        h: 92,
        where: "mid",
        paint: (y) =>
          line.forEach((c, n) =>
            this.board.button(
              c.label,
              pad + n * (w + gap),
              y,
              w,
              92,
              c.act,
              c.on ? "on" : "plain",
            ),
          ),
      });
    }
    out.push({
      key: "back",
      h: 92,
      where: "foot",
      paint: (y) =>
        this.board.button("Back", pad, y, wide, 92, () => {
          if (!byTen || !list.ten) return this.shut(list.from);
          list.ten = null;
          this.page = this.readAt = 0;
        }),
    });
    return out;
  }
  private field(e: HTMLInputElement, where: Block["where"]): Block[] {
    const set = (v: string) => {
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const { pad, gap } = this.lay;
    const left = pad + this.inset;
    const wide = this.wide;
    // (which board it is painted on is only known then)
    const board = () => this.board;
    if (e.type === "color") {
      const w = (wide - (COLORS.length - 1) * gap) / COLORS.length;
      return [
        {
          key: e.value,
          h: 84,
          where,
          paint: (y) =>
            COLORS.forEach((c, i) => {
              const x = left + i * (w + gap);
              board().button(
                "",
                x,
                y,
                w,
                84,
                () => set(c),
                "plain",
                () => {
                  board().g.fillStyle = c;
                  board().g.fillRect(x + 12, y + 12, w - 24, 60);
                  if (e.value !== c) return;
                  board().g.strokeStyle = "#fff";
                  board().g.lineWidth = 6;
                  board().g.strokeRect(x + 6, y + 6, w - 12, 72);
                },
              );
            }),
        },
      ];
    }
    if (e.type === "checkbox" || e.type === "radio") {
      const label = e.closest("label");
      const text = `${e.checked ? "✓ " : e.type === "checkbox" ? "☐ " : ""}${label ? words(label) : ""}`;
      // (a sentence beside a box takes lines of its own)
      const { g } = this.board;
      g.font = "700 34px ui-sans-serif, system-ui, sans-serif";
      const lines = Math.max(
        1,
        Math.ceil((g.measureText(text).width * 1.12) / (wide - 52)),
      );
      const h = Math.max(84, lines * 46 + 38);
      return [
        {
          key: text,
          h,
          where,
          paint: (y) =>
            board().button(
              text,
              left,
              y,
              wide,
              h,
              () => e.click(),
              e.checked ? "on" : "plain",
              lines > 1
                ? () =>
                    void board().wrap(
                      text,
                      left + 26,
                      y + 42,
                      34,
                      "#e8eef6",
                      wide - 52,
                      lines,
                    )
                : undefined,
            ),
        },
      ];
    }
    // Words: the headset's own keyboard comes up for a field that is gone into, and writes there.
    const on = document.activeElement === e;
    return [
      {
        key: e.value + on,
        h: 96,
        where,
        paint: (y) =>
          board().button(
            "",
            left,
            y,
            wide,
            96,
            () => {
              e.blur();
              e.focus();
              e.select();
            },
            on ? "on" : "plain",
            () =>
              board().text(
                e.value + (on ? "│" : ""),
                left + 26,
                y + 50,
                40,
                "#fff",
                wide - 50,
              ),
          ),
      },
    ];
  }
}

/** A drawing (SVG markup with a viewBox) on a plane of its own, to hang at the left of a board and turned to who reads that. */
export class Picture {
  readonly mesh: THREE.Mesh;
  constructor(svg: string) {
    const [, , w, h] = /viewBox="([^"]+)"/.exec(svg)![1].split(" ").map(Number);
    const c = document.createElement("canvas");
    c.width = SHOWN;
    c.height = Math.round((SHOWN * h) / w);
    const g = c.getContext("2d")!;
    g.fillStyle = "#0a1628";
    g.fillRect(0, 0, c.width, c.height);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const img = new Image(c.width, c.height);
    img.onload = () => {
      g.drawImage(img, 0, 0, c.width, c.height);
      map.needsUpdate = true;
    };
    // (without a size of its own some browsers paint none of it)
    const sized = svg.replace(
      "<svg ",
      `<svg width="${c.width}" height="${c.height}" `,
    );
    img.src = `data:image/svg+xml,${encodeURIComponent(sized)}`;
    const wide = 1.15;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(wide, (wide * h) / w),
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.mesh.renderOrder = 1000;
    this.mesh.frustumCulled = false;
    const turned = 0.65;
    this.mesh.rotation.y = turned;
    this.mesh.position.set(
      -0.7 - (wide / 2) * Math.cos(turned),
      0,
      (wide / 2) * Math.sin(turned),
    );
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    const m = this.mesh.material as THREE.MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
  }
}

/** So much of a question is still a card: more letters, or more buttons, and it is a board. */
const SHORT = 300;
const FEW = 6;
/** A question that is only a title, a few words and its buttons, as the watch's card of it (null: there is more to it). */
function plain(root: Element, id: string): CardAtHand | null {
  const box = root.querySelector(":scope > .wd-box");
  const all = [...(box?.children ?? [])];
  if (!all.every((e) => e.matches(".wd-title, .wd-text, .wd-acts")))
    return null;
  const texts = all.filter((e) => e.matches(".wd-text"));
  if (texts.some((e) => e.children.length)) return null;
  const acts = all.filter((e) => e.matches(".wd-acts"));
  const inside = acts.flatMap((e) => [...e.children]);
  if (!inside.every((e) => e.matches("button"))) return null;
  // (the page has the main one last)
  const buttons = inside.filter((b) => !b.disabled && !b.hidden).reverse();
  const title = words(all[0]);
  const text = texts.map(words).join(" ").trim();
  if (!buttons.length || buttons.length > FEW) return null;
  if (title.length + text.length > SHORT) return null;
  const card = {
    title,
    text,
    buttons: buttons.map((b) => ({ label: words(b), act: () => b.click() })),
  };
  return {
    id,
    card,
    title,
    words: wordsOf(card),
    buttons: card.buttons.map((b, i) => ({
      label: b.label,
      press: () => {
        if (buttons[i].isConnected) b.act();
      },
    })),
    stays: true,
  };
}

/** What the page wants of the player: its title, which stands alone in the plain room, and over it whatever it asks. */
export class VrPages {
  private readonly made = new PageBoard();
  private title: {
    root: Element;
    up: () => boolean;
    picture?: Picture;
  } | null = null;
  private was: THREE.Object3D | null = null;
  /** What there is to see at the title: made once it is. */
  private name: THREE.Object3D | null = null;
  /** The question the watch has, as it was last read; and the board is worn there. */
  private asked: { root: Element; says: string; card: CardAtHand } | null =
    null;
  private count = 0;
  private worn = false;

  constructor() {
    questionInHeadset(() => this.question);
  }
  /** What the watch asks: a card of the page's question. */
  get question() {
    return this.asked?.root.isConnected ? this.asked.card : null;
  }
  /** A question, on the watch or unfolded from it, and not what stands at the title. */
  get questioned() {
    return !!this.question || (this.worn && !!this.was?.parent);
  }

  /** The title is up, for as long as `up` says so. picture: it hangs at the board's left, in place of the game's name over it. */
  show(root: Element, up: () => boolean, picture?: Picture) {
    if (this.title?.picture !== picture)
      this.title?.picture?.mesh.removeFromParent();
    this.title = { root, up, picture };
  }
  /** Into the headset again: they look somewhere else by now. */
  reset() {
    this.was?.removeFromParent();
    this.was = null;
    this.worn = false;
    this.asked = null;
  }
  /** The watch's card of this question, the same one for as long as it says the same. */
  private ask(root: Element) {
    const says = root.textContent ?? "";
    if (this.asked?.root === root && this.asked.says === says) return true;
    const card = plain(root, `question ${++this.count}`);
    this.asked = card && { root, says, card };
    return !!card;
  }
  /** The title is: nothing else is to be seen. */
  get alone() {
    if (this.title && !this.title.up()) {
      this.title.picture?.mesh.removeFromParent();
      this.title = null;
    }
    return !!this.title;
  }
  private get root(): Element | null {
    // (a question asked over another hides that one till it is answered)
    const asks = [...document.querySelectorAll<HTMLElement>(".wd")].find(
      (e) => e.style.display !== "none",
    );
    const under = asks ?? (this.alone ? this.title!.root : null);
    // (its "?" opens over it, as on the page)
    const help = under && document.querySelector("#help-palette:not([hidden])");
    return help ?? under;
  }
  /**
   * Each frame, before anything is pointed at. hang: puts a board on the wall of the room where one waits and where the
   * title is. wear: in the game instead, where a question is the watch's card, or a board grown out of the watch.
   */
  frame(
    now: number,
    hang: (o: THREE.Object3D) => void,
    wear: ((o: THREE.Object3D) => void) | null,
  ) {
    const { root, made } = this;
    if (this.alone) this.name ??= bigName(1.7);
    if (!root) {
      this.reset();
      return;
    }
    const onWatch = !!wear && !this.alone;
    if (onWatch && this.ask(root)) {
      this.was?.removeFromParent();
      this.was = null;
      return;
    }
    // (from the watch to the room or back, it is put up anew)
    if (onWatch !== this.worn) this.reset();
    this.asked = null;
    this.worn = onWatch;
    made.draw(root, now, onWatch);
    const { mesh } = made;
    const picture = this.alone ? this.title?.picture : undefined;
    if (picture) mesh.add(picture.mesh);
    if (this.name) {
      this.name.visible = this.alone && !picture;
      this.name.position.set(0, made.board.H / 2000 + 0.2, 0);
      mesh.add(this.name);
    }
    if (onWatch) {
      if (this.was !== mesh) this.was?.removeFromParent();
      this.was = mesh;
      return wear(mesh);
    }
    mesh.scale.setScalar(1);
    if (mesh === this.was) return;
    // (what is asked at the title, or one after another, comes where the last was)
    const { was } = this;
    this.was = mesh;
    if (!was?.parent) return hang(mesh);
    mesh.position.copy(was.position);
    // (its top stays where it was)
    mesh.position.y -= (high(mesh) - high(was)) / 2;
    mesh.quaternion.copy(was.quaternion);
    was.parent.add(mesh);
    was.removeFromParent();
  }
  /** The board that has the controllers: none while the watch has the question. */
  get board() {
    return this.root && !this.question ? this.made.board : null;
  }
}
