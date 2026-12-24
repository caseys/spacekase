import * as THREE from "three/webgpu";
import type { Value } from "./formula";
import type { Glass, Page } from "./instrumentSpec";
import { fill } from "./textFormat";
import { float, texture, uv, vec2 } from "three/tsl";
import { DOCK_VIEW } from "./dockCamera";

/**
 * A screen of a cabin's own: pages of letters on a grid, in the letters it brings, over a picture or one of our pages. In the
 * text, [#rrggbbaa] changes the color, [@x8] and [@y-4] move on by dots, [hw] and [dw] are half and double width, [sub] and [sup]
 * half height, and [font1] is another set of letters.
 */
const TAG =
  /^\[(?:#([0-9a-f]{6})([0-9a-f]{2})?|@([xy])(-?[\d.]+)|(\/?)(hw|dw|sub|sup)|font(\d+))\]/i;

/** What a camera page shows before there is a picture. */
const DARK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
DARK.needsUpdate = true;

export class GlassPage {
  /** Where the picture of a camera is read, under the letters (importedInside.ts). */
  private readonly feeds: ReturnType<typeof texture>[] = [];
  readonly canvas = document.createElement("canvas");
  readonly texture: THREE.CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private at: number;
  private was = "";
  private readonly tinted = new Map<string, HTMLCanvasElement>();
  constructor(
    readonly spec: Glass,
    private readonly pictures: Map<string, HTMLImageElement>,
    private readonly read: (formula: string) => Value,
    private readonly ours: (
      page: string,
      g: CanvasRenderingContext2D,
      w: number,
      h: number,
    ) => void,
  ) {
    this.canvas.width = spec.w;
    this.canvas.height = spec.h;
    this.g = this.canvas.getContext("2d")!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.at = Math.max(
      0,
      spec.pages.findIndex((p) => p.first),
    );
  }
  get page(): Page {
    return this.spec.pages[this.at];
  }
  /** A button of it: its page, or the next one that has the same button. */
  press(button: string): boolean {
    const mine = this.spec.pages.flatMap((p, i) =>
      p.button === button ? [i] : [],
    );
    if (!mine.length) return false;
    this.at = mine[(mine.indexOf(this.at) + 1) % mine.length];
    this.was = "";
    return true;
  }
  /** Paint it again if something on it changed. */
  update() {
    const { page, spec, g } = this;
    const lines = page.text.slice(0, spec.rows).map((t, i) => {
      const v = page.values[i];
      return v ? fill(t, v.map(this.read)) : t;
    });
    const key = lines.join("\n");
    if (key === this.was && !page.ours) return;
    if (!page.camera) this.show(null);
    this.was = key;
    g.fillStyle = "#000";
    if (page.camera) g.clearRect(0, 0, spec.w, spec.h);
    else g.fillRect(0, 0, spec.w, spec.h);
    const back = page.back && this.pictures.get(page.back);
    if (back) g.drawImage(back, 0, 0, spec.w, spec.h);
    if (page.ours) this.ours(page.ours, g, spec.w, spec.h);
    lines.forEach((l, i) => this.line(l, i * spec.lh));
    this.texture.needsUpdate = true;
  }
  /** A camera's picture under a camera page, or none. */
  show(picture: THREE.Texture | null) {
    for (const f of this.feeds) f.value = picture ?? DARK;
  }
  /** A camera's picture at a place on the screen (at: as the screen's own picture is read), filling it without stretching. */
  feedAt(at: ReturnType<typeof uv>) {
    const r = this.spec.w / this.spec.h / DOCK_VIEW.aspect;
    const k = r > 1 ? vec2(1, 1 / r) : vec2(r, 1);
    const f = texture(
      DARK,
      vec2(at.x, float(1).sub(at.y)).sub(0.5).mul(k).add(0.5),
    );
    this.feeds.push(f);
    return f;
  }
  /** The letters in one color. */
  private letters(font: number, color: string) {
    const key = `${font}${color}`;
    let c = this.tinted.get(key);
    const im = this.pictures.get(this.spec.fonts[font] ?? this.spec.fonts[0]);
    if (!c && im) {
      if (this.tinted.size > 40) this.tinted.clear();
      c = document.createElement("canvas");
      c.width = im.width;
      c.height = im.height;
      const g = c.getContext("2d")!;
      g.drawImage(im, 0, 0);
      // Dark letters on a light ground stay readable: the color goes over it as light does.
      g.globalCompositeOperation = "multiply";
      g.fillStyle = color;
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(im, 0, 0);
      this.tinted.set(key, c);
    }
    return c;
  }
  private line(text: string, y0: number) {
    const { lw, lh, order } = this.spec;
    let color = "#ffffff";
    let alpha = 1;
    let font = 0;
    let wide = 1;
    let high: "" | "sub" | "sup" = "";
    let x = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === "[") {
        const m = TAG.exec(text.slice(i, i + 24));
        if (m) {
          i += m[0].length - 1;
          if (m[1]) {
            color = `#${m[1]}`;
            alpha = m[2] ? parseInt(m[2], 16) / 255 : 1;
          } else if (m[3]) {
            if (m[3].toLowerCase() === "x") dx = +m[4];
            else dy = +m[4];
          } else if (m[6]) {
            const k = m[6].toLowerCase();
            if (k === "sub" || k === "sup") high = m[5] ? "" : k;
            else wide = m[5] ? 1 : k === "hw" ? 0.5 : 2;
          } else font = +m[7];
          continue;
        }
      }
      const n = order.indexOf(c);
      const step = lw * wide;
      if (n > 0 && alpha > 0) {
        const im = this.letters(font, color);
        if (im) {
          const across = Math.floor(im.width / lw);
          this.g.globalAlpha = alpha;
          this.g.drawImage(
            im,
            (n % across) * lw,
            Math.floor(n / across) * lh,
            lw,
            lh,
            x + dx,
            y0 + dy + (high === "sub" ? lh / 2 : 0),
            step,
            high ? lh / 2 : lh,
          );
        }
      }
      x += step;
    }
    this.g.globalAlpha = 1;
  }
}
