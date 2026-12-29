import * as THREE from "three/webgpu";

/** What a controller points at: how far off it is, what a pull of the trigger does, what holding it does after that, and letting go. */
export interface Aim {
  far: number;
  press(): void;
  drag?(ray: THREE.Raycaster): void;
  drop?(): void;
}
/** Something controllers can point at (null: not at it). */
export type Target = (ray: THREE.Raycaster) => Aim | null;

export const FONT = "ui-sans-serif, system-ui, sans-serif";
interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
  act: () => void;
}

/** A lit board in the world with buttons on it, w × h m, drawn by 2D canvas when what it says changes. It faces its +Z. */
export class Board {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private spots: Spot[] = [];
  private said = "";
  private hot = -1;
  private was = "";

  /** front: drawn over everything, for what has to be seen wherever it hangs. */
  constructor(
    w: number,
    h: number,
    readonly W: number,
    readonly H: number,
    front = false,
  ) {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    this.g = c.getContext("2d")!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: this.tex,
        side: THREE.DoubleSide,
        transparent: front,
        depthTest: !front,
        depthWrite: !front,
      }),
    );
    this.mesh.name = "board";
    if (front) this.mesh.renderOrder = 1000;
    this.mesh.frustumCulled = false;
  }
  /** key: all that it says, in short. Painted anew when that changes, or the button pointed at. */
  draw(key: string, paint: () => void) {
    const now = `${key}|${this.hot}`;
    if (now === this.was) return;
    if (key !== this.said) {
      this.said = key;
      this.hot = -1;
    }
    this.was = `${key}|${this.hot}`;
    this.spots = [];
    const { g, W, H } = this;
    g.fillStyle = "#05080b";
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "#3d5573";
    g.lineWidth = 6;
    g.strokeRect(3, 3, W - 6, H - 6);
    paint();
    this.tex.needsUpdate = true;
  }
  text(
    s: string,
    x: number,
    y: number,
    size: number,
    color = "#e8eef6",
    wide = Infinity,
    bold = false,
    align: CanvasTextAlign = "left",
  ) {
    const { g } = this;
    g.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
    g.fillStyle = color;
    g.textAlign = align;
    g.textBaseline = "middle";
    if (isFinite(wide) && g.measureText(s).width > wide) {
      while (s && g.measureText(`${s}…`).width > wide) s = s.slice(0, -1);
      s += "…";
    }
    g.fillText(s, x, y);
  }
  /** A name in a lit capsule, as on the cockpit's displays; y: its middle. */
  tag(s: string, x: number, y: number, size: number, color: string) {
    const { g } = this;
    g.font = `700 ${size}px ${FONT}`;
    const w = g.measureText(s).width + size * 1.3;
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(x, y - size * 0.75, w, size * 1.5, size * 0.75);
    g.fill();
    this.text(s, x + size * 0.65, y + 2, size, "#05080b", Infinity, true);
  }
  /** Text over several lines, no more than `most`; gives back the y after the last. mid: y is the middle of them all. */
  wrap(
    s: string,
    x: number,
    y: number,
    size: number,
    color: string,
    wide: number,
    most: number,
    bold = false,
    mid = false,
  ) {
    const { g } = this;
    const lines: string[] = [];
    g.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
    for (const w of s.split(/\s+/)) {
      const l = lines.at(-1);
      const both = l ? `${l} ${w}` : w;
      if (l !== undefined && g.measureText(both).width <= wide)
        lines[lines.length - 1] = both;
      else lines.push(w);
    }
    if (mid) y -= ((Math.min(lines.length, most) - 1) * size * 1.35) / 2;
    for (const l of lines.slice(0, most)) {
      this.text(l, x, y, size, color, wide, bold);
      y += size * 1.35;
    }
    return y;
  }
  /** A button (act null: one that can't be pressed now). */
  button(
    label: string,
    x: number,
    y: number,
    w: number,
    h: number,
    act: (() => void) | null,
    look: "main" | "on" | "plain" = "plain",
    paint?: () => void,
  ) {
    const { g } = this;
    const hot = !!act && this.hot === this.spots.length;
    if (act) this.spots.push({ x, y, w, h, act });
    g.beginPath();
    g.roundRect(x, y, w, h, 14);
    g.fillStyle =
      look === "main" && act
        ? hot
          ? "#ffb45c"
          : "#f08a24"
        : look === "on"
          ? "#27507e"
          : hot
            ? "#2a3b52"
            : "#182334";
    g.fill();
    if (hot) {
      g.strokeStyle = "#fff";
      g.lineWidth = 4;
      g.stroke();
    }
    if (paint) paint();
    else {
      this.text(
        label,
        x + w / 2,
        y + h / 2 + 2,
        Math.min(38, h * 0.45),
        !act ? "#5d6b7d" : look === "main" ? "#1a1206" : "#e8eef6",
        w - 20,
        true,
        "center",
      );
    }
  }
  readonly aim: Target = (ray) => {
    const h =
      this.mesh.parent && this.mesh.visible
        ? ray.intersectObject(this.mesh, false)[0]
        : undefined;
    if (!h?.uv) return null;
    const x = h.uv.x * this.W;
    const y = (1 - h.uv.y) * this.H;
    const i = this.spots.findIndex(
      (s) => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h,
    );
    this.pointed = true;
    this.hot = i;
    return { far: h.distance, press: () => this.spots[i]?.act() };
  };
  /** At a button, not just the board. */
  get pointing() {
    return this.hot >= 0;
  }
  private pointed = false;
  /** Once a frame, after the controllers have pointed: nothing points here any more. */
  settle() {
    if (!this.pointed) this.hot = -1;
    this.pointed = false;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.tex.dispose();
  }
}
