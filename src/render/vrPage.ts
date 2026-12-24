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
const COLORS = [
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
        if (row.length === 4) flush();
        continue;
      }
      flush();
      if (c instanceof HTMLInputElement) out.push(...this.field(c, at));
      else if (c.querySelector("button, input, .sp-row-main"))
        out.push(...this.read(c, at));
      else if (words(c)) out.push(...this.say(c, at));
    }
    flush();
    return out;
  }
  private get wide() {
    return W - 2 * PAD - SIDE;
  }
  private say(e: Element, where: Block["where"]): Block[] {
    // (lines of their own, as the page has them)
    if (e.matches(".sp-from"))
      return [...e.children].flatMap((c) => this.say(c, where));
    const text = words(e);
    const head = e.matches(".wd-title");
    const size = head ? 54 : e.matches("b") ? 38 : 31;
    const wide = where === "mid" ? this.wide : W - 2 * PAD;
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
              PAD,
              mid,
              size,
              size > 31 ? "#fff" : "#c9d5e3",
              wide,
              size > 31,
            );
          else this.board.wrap(text, PAD, mid, size, "#c9d5e3", wide, lines);
        },
      },
    ];
  }
  /** Buttons side by side, those with a sign for a name as small as it. */
  private row(all: HTMLElement[], where: Block["where"]): Block {
    const wide = where === "mid" ? this.wide : W - 2 * PAD;
    const small = (b: HTMLElement) => words(b).length < 3;
    const few = all.filter(small).length;
    const each =
      (wide - few * 90 - (all.length - 1) * GAP) / (all.length - few || 1);
    const tall = all.some((b) => b.querySelector("span"));
    const h = tall ? 112 : 92;
    const look = (b: HTMLElement) =>
      b.matches(".primary, .sp-start:not(.sp-alt)")
        ? "main"
        : b.matches("[aria-checked=true], .on > .sp-row-main")
          ? "on"
          : "plain";
    const off = (b: HTMLElement) =>
      !(b instanceof HTMLButtonElement) || b.disabled || !!b.dataset.page;
    const name = (b: HTMLElement) => words(b).replace(/ in VR$/, "");
    return {
      key: all.map((b) => name(b) + look(b) + off(b)).join(),
      h,
      where,
      paint: (y) => {
        let x = PAD;
        for (const b of all) {
          const w = small(b) ? 90 : each;
          const act = off(b)
            ? null
            : () => {
                this.readAt = 0;
                b.click();
              };
          const two = b.querySelector("b");
          const at = x;
          this.board.button(
            name(b),
            x,
            y,
            w,
            h,
            act,
            look(b),
            two
              ? () => {
                  const t = (s: string, dy: number, size: number, c: string) =>
                    this.board.text(s, at + 26, y + dy, size, c, w - 50);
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
  private field(e: HTMLInputElement, where: Block["where"]): Block[] {
    const set = (v: string) => {
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
    };
    // (which board it is painted on is only known then)
    const board = () => this.board;
    if (e.type === "color") {
      const w = (this.wide - (COLORS.length - 1) * GAP) / COLORS.length;
      return [
        {
          key: e.value,
          h: 84,
          where,
          paint: (y) =>
            COLORS.forEach((c, i) => {
              const x = PAD + i * (w + GAP);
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
              PAD,
              y,
              this.wide,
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
            PAD,
            y,
            this.wide,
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
                PAD + 26,
                y + 50,
                40,
                "#fff",
                this.wide - 50,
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
