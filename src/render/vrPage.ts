import type * as THREE from "three/webgpu";
import { Board } from "./vrPanel";
import { bigName, homeBelow } from "./vrTitleView";

const W = 1300;
/** How high: for a question, and for more than that. */
const LOW = 560;
const TALL = 1000;
/** From the edges, and between things. */
const PAD = 44;
const GAP = 14;
/** The column at the side with the keys that turn the page. */
const SIDE = 96;
/** Pictures to choose among: so many in a line, and how high. */
const TILES = 5;
const TILE = 150;
/** The large face beside what is said of them: how big, and how often it is looked at again (ms). */
const FACE = 210;
const LIVE = 250;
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
  "svg, canvas, img, [aria-hidden=true], [data-page=out], .sp-kicker, h1";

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
  board = this.tall;
  private blocks: Block[] = [];
  private page = 0;
  private readAt = 0;
  private root: Element | null = null;
  /** How far in from the left what is being read stands: beside a face. */
  private inset = 0;
  /** Paints what moves, over what is there already. */
  private live: (() => void) | null = null;
  private livedAt = 0;

  get mesh(): THREE.Object3D {
    return this.board.mesh;
  }
  /** Each frame it is up. */
  draw(root: Element, now: number) {
    const other = root !== this.root;
    if (other) {
      this.root = root;
      this.page = this.readAt = 0;
    }
    if (now - this.readAt > 100) {
      this.readAt = now;
      this.blocks = this.read(root, "mid");
    }
    const sum = (all: Block[]) => all.reduce((h, b) => h + b.h + GAP, 0);
    // (it doesn't shrink under a hand that is at it)
    const low = sum(this.blocks) + 2 * PAD <= LOW;
    if (other || !low) this.board = low ? this.low : this.tall;
    this.board.settle();
    const { H } = this.board;
    const of = (w: Block["where"]) => this.blocks.filter((b) => b.where === w);
    const [top, mid, foot] = [of("top"), of("mid"), of("foot")];
    const from = PAD + sum(top);
    const till = H - PAD - sum(foot);
    const pages: Block[][] = [[]];
    let y = from;
    for (const b of mid) {
      if (y + b.h > till && pages.at(-1)!.length) {
        pages.push([]);
        y = from;
      }
      pages.at(-1)!.push(b);
      y += b.h + GAP;
    }
    this.page = Math.min(this.page, pages.length - 1);
    const key = [...this.blocks.map((b) => b.key), this.page, pages.length];
    this.board.draw(key.join("|"), () => {
      this.live = null;
      const put = (all: Block[], at: number) => {
        for (const b of all) {
          b.paint(at);
          at += b.h + GAP;
        }
      };
      put(top, PAD);
      put(pages[this.page], from);
      put(foot, till + GAP);
      if (pages.length > 1) this.turner(from, till, pages.length);
    });
    if (this.live && now - this.livedAt >= LIVE) {
      this.livedAt = now;
      this.live();
    }
  }
  private turner(from: number, till: number, pages: number) {
    const { board: b, page } = this;
    const x = W - PAD - SIDE + GAP;
    const w = SIDE - GAP;
    const go = (by: number) =>
      page + by >= 0 && page + by < pages ? () => (this.page += by) : null;
    b.button("▲", x, from, w, 110, go(-1));
    b.button("▼", x, till - 110, w, 110, go(1));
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
        if (row.length === (tile(c) ? TILES : 4)) flush();
        continue;
      }
      flush();
      if (c.matches(".wd-me")) {
        out.push(this.faced(c, at));
        continue;
      }
      if (c instanceof HTMLInputElement) out.push(...this.field(c, at));
      else if (c.querySelector("button, input, .sp-row-main"))
        out.push(...this.read(c, at));
      else if (words(c)) out.push(...this.say(c, at));
    }
    flush();
    return out;
  }
  private get wide() {
    return W - 2 * PAD - SIDE - this.inset;
  }
  /** The large face, and beside it what goes with it. The page hides it from readers, as it says nothing: here too it is seen. */
  private faced(e: Element, where: Block["where"]): Block {
    this.inset = FACE + GAP;
    const beside = this.read(e, where);
    this.inset = 0;
    const h = Math.max(
      FACE,
      beside.reduce((sum, b) => sum + b.h + GAP, -GAP),
    );
    return {
      key: `face${beside.map((b) => b.key).join()}`,
      h,
      where,
      paint: (y) => {
        const board = this.board;
        const face = () => {
          const { g } = board;
          g.fillStyle = "#05080b";
          g.fillRect(PAD, y, FACE, FACE);
          // (another face is another element)
          const pic = e.querySelector<HTMLImageElement | HTMLCanvasElement>(
            ":scope > canvas, :scope > img",
          );
          awaited(g, PAD + FACE / 2, y + FACE / 2, FACE * 0.3);
          if (
            pic instanceof HTMLCanvasElement ||
            (pic && stateOf(pic) === "there")
          )
            fit(g, pic, PAD, y, FACE, FACE);
          board.mesh.material.map!.needsUpdate = true;
        };
        face();
        this.live = face;
        let at = y;
        for (const b of beside) {
          b.paint(at);
          at += b.h + GAP;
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
    const wide = where === "mid" ? this.wide : W - 2 * PAD;
    const x = PAD + this.inset;
    const { g } = this.board;
    g.font = `400 ${size}px ui-sans-serif, system-ui, sans-serif`;
    // One line more than it needs at most: words don't fill their lines.
    const lines =
      head || e.matches("b")
        ? 1
        : Math.min(9, Math.ceil((g.measureText(text).width * 1.12) / wide));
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
          else this.board.wrap(text, x, mid, size, "#c9d5e3", wide, lines);
        },
      },
    ];
  }
  /** Buttons side by side, those with a sign for a name as small as it. */
  private row(all: HTMLElement[], where: Block["where"]): Block {
    const wide = where === "mid" ? this.wide : W - 2 * PAD;
    const small = (b: HTMLElement) => !tile(b) && words(b).length < 3;
    const pictured = all.some(tile);
    const few = all.filter(small).length;
    const each =
      (wide - few * 90 - (all.length - 1) * GAP) / (all.length - few || 1);
    const tall = all.some((b) => b.querySelector("span"));
    const h = pictured ? TILE : tall ? 112 : 92;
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
    const name = (b: HTMLElement) => words(b).replace(/ in VR$/, "");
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
        let x = PAD;
        for (const b of all) {
          const w = pictured
            ? (wide - (TILES - 1) * GAP) / TILES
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
                : undefined,
          );
          x += w + GAP;
        }
      },
    };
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
  private field(e: HTMLInputElement, where: Block["where"]): Block[] {
    const set = (v: string) => {
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const left = PAD + this.inset;
    const wide = this.wide;
    // (which board it is painted on is only known then)
    const board = () => this.board;
    if (e.type === "color") {
      const w = (wide - (COLORS.length - 1) * GAP) / COLORS.length;
      return [
        {
          key: e.value,
          h: 84,
          where,
          paint: (y) =>
            COLORS.forEach((c, i) => {
              const x = left + i * (w + GAP);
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
      return [
        {
          key: `${e.checked}${label && words(label)}`,
          h: 84,
          where,
          paint: (y) =>
            board().button(
              `${e.checked ? "✓ " : ""}${label ? words(label) : ""}`,
              left,
              y,
              wide,
              84,
              () => e.click(),
              e.checked ? "on" : "plain",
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

/** What the page wants of the player: its title, which stands alone among the stars, and over it whatever it asks. */
export class VrPages {
  private readonly made = new PageBoard();
  private title: { root: Element; up: () => boolean } | null = null;
  private was: THREE.Object3D | null = null;
  /** What there is to see at the title: made once it is. */
  private name: THREE.Object3D | null = null;
  private home: THREE.Object3D | null = null;

  /** The title is up, for as long as `up` says so. */
  show(root: Element, up: () => boolean) {
    this.title = { root, up };
  }
  /** Into the headset again: they look somewhere else by now. */
  reset() {
    this.was?.removeFromParent();
    this.was = null;
  }
  /** The title is: nothing else is to be seen. */
  get alone() {
    if (this.title && !this.title.up()) this.title = null;
    return !!this.title;
  }
  private get root(): Element | null {
    const asks = document.querySelector(".wd");
    const under = asks ?? (this.alone ? this.title!.root : null);
    // (its "?" opens over it, as on the page)
    const help = under && document.querySelector("#help-palette:not([hidden])");
    return help ?? under;
  }
  /** Each frame, before anything is pointed at. hang: puts a board in front of the player. */
  frame(now: number, hang: (o: THREE.Object3D) => void, stars: THREE.Object3D) {
    const { root, made } = this;
    if (this.alone && !this.home) {
      stars.add((this.home = homeBelow()));
      this.name = bigName(1.7);
    }
    if (this.home) this.home.visible = this.alone;
    if (!root) {
      this.reset();
      return;
    }
    made.draw(root, now);
    const { mesh } = made;
    if (this.name) {
      this.name.visible = this.alone;
      this.name.position.set(0, made.board.H / 2000 + 0.2, 0);
      mesh.add(this.name);
    }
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
  get board() {
    return this.root ? this.made.board : null;
  }
}
