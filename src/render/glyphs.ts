import * as THREE from "three/webgpu";

/** Letters on one picture, drawn as they are first asked for, so that all the writing in a cabin is one thing to draw. */
const PX = 40; // a letter's height
const CELL = 56;
const SIZE = 1024;
export interface Glyph {
  /** How far to the next, in letter heights; and its corner and size on the picture, 0..1. */
  wide: number;
  u: number;
  v: number;
  du: number;
  dv: number;
}
export class Glyphs {
  private readonly g: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  private readonly made = new Map<string, Glyph>();
  private x = 0;
  private y = 0;
  constructor() {
    const c = document.createElement("canvas");
    c.width = c.height = SIZE;
    this.g = c.getContext("2d")!;
    this.g.fillStyle = "#fff";
    this.g.textBaseline = "alphabetic";
    this.texture = new THREE.CanvasTexture(c);
    this.texture.anisotropy = 4;
  }
  /** What a letter's picture covers round its place, in letter heights: left of it, and below its line. */
  static readonly LEFT = 6 / PX;
  static readonly BELOW = 14 / PX;
  static readonly HIGH = CELL / PX;
  get(ch: string, bold: boolean, italic: boolean): Glyph {
    const key = `${bold ? 1 : 0}${italic ? 1 : 0}${ch}`;
    const had = this.made.get(key);
    if (had) return had;
    const { g } = this;
    g.font = `${italic ? "italic " : ""}${bold ? 700 : 400} ${PX}px Arial, Helvetica, "Liberation Sans", sans-serif`;
    const w = g.measureText(ch).width;
    const room = Math.ceil(w) + 12;
    if (this.x + room > SIZE) {
      this.x = 0;
      this.y += CELL;
    }
    if (this.y + CELL > SIZE)
      return this.made.get(`00?`) ?? { wide: 0.5, u: 0, v: 0, du: 0, dv: 0 };
    g.fillText(ch, this.x + 6, this.y + CELL - 14);
    const it = {
      wide: w / PX,
      u: this.x / SIZE,
      v: 1 - (this.y + CELL) / SIZE,
      du: room / SIZE,
      dv: CELL / SIZE,
    };
    this.x += room;
    this.texture.needsUpdate = true;
    this.made.set(key, it);
    return it;
  }
  static readonly SCALE = SIZE / PX;
}
