import * as THREE from "three/webgpu";
import { FONT } from "./vrPanel";

/** Something on a pane that can be pointed at, dots from its top left corner. */
export interface GlassSpot {
  x: number;
  y: number;
  w: number;
  h: number;
  /** What pressing it does; without, it is only there to be found (its id says what it is). */
  act?: () => void;
  id?: string;
  /** It is a track: where along it was pressed or dragged to, 0..1; v: and how far down. */
  slide?: (u: number, v: number) => void;
  /** With slide: it was let go of. */
  slid?: () => void;
}
/** The least that can be read on the glass in the hand (1280 dots across 35 cm, half a metre away): 1.3 degrees. */
export const SMALL = 46;
export const INK = "#e8eef6";
export const MUTE = "#93a1b1";
export const LIT = "#ffb44d";
const CARD = "rgba(255,255,255,.06)";
export const RIM = new THREE.MeshStandardMaterial({
  color: 0xc9d2dc,
  roughness: 0.28,
  metalness: 0.95,
});
const back = new THREE.MeshStandardMaterial({
  color: 0x11161d,
  roughness: 0.35,
  metalness: 0.6,
});
/** A rounded oblong, w by h, round its middle. */
export const slab = (w: number, h: number, r: number) => {
  const [x, y] = [-w / 2, -h / 2];
  const s = new THREE.Shape();
  s.moveTo(x + r, y).lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return s;
};

/**
 * A pane of glass that is all screen, w × h m, in a slim bright rim, facing its +Z. It is painted only when what it says changes:
 * what is pointed at is lit by an outline of its own, so that no picture has to be handed over for that.
 */
export class Glass {
  readonly group = new THREE.Group();
  readonly face: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  /** What it is painted on, and how many dots high (all three anew when it is resized). */
  g: CanvasRenderingContext2D;
  H: number;
  spots: GlassSpot[] = [];
  private tex: THREE.CanvasTexture;
  private readonly mark: THREE.Line;
  private readonly r: number;
  private readonly rim: THREE.Mesh;
  private readonly slab: THREE.Mesh;
  private was = "";

  constructor(
    /** m, and dots across (as many to a metre whatever size it is given later). */
    public w: number,
    public h: number,
    public W: number,
    /** How round its corners are, m. */ r = Math.min(0.022, h / 3),
    rim: THREE.Material = RIM,
  ) {
    this.H = Math.round((W * h) / w);
    this.r = r;
    [this.g, this.tex] = this.canvas();
    this.face = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false }),
    );
    this.face.position.z = 0.0015;
    const solid = (m: THREE.Material) => {
      const x = new THREE.Mesh(new THREE.BufferGeometry(), m);
      x.position.z = -0.005;
      return x;
    };
    this.rim = solid(rim);
    this.slab = solid(back);
    this.shape();
    this.mark = new THREE.Line(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(15), 3),
      ),
      new THREE.LineBasicMaterial({ color: 0xffffff }),
    );
    this.mark.frustumCulled = false;
    this.mark.visible = false;
    this.group.add(this.face, this.rim, this.slab, this.mark);
  }
  private canvas(): [CanvasRenderingContext2D, THREE.CanvasTexture] {
    const c = document.createElement("canvas");
    c.width = this.W;
    c.height = this.H;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return [c.getContext("2d")!, tex];
  }
  /** Its face, rim and back, as big as it is. */
  private shape() {
    const { w, h, r } = this;
    const face = new THREE.ShapeGeometry(slab(w, h, r), 8);
    // (a shape's uv are its own metres)
    const at = face.getAttribute("position");
    const uv = face.getAttribute("uv");
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, at.getX(i) / w + 0.5, at.getY(i) / h + 0.5);
    const edge = slab(w + 0.005, h + 0.005, r + 0.0025);
    edge.holes.push(slab(w - 0.001, h - 0.001, r));
    const solid = (s: THREE.Shape, depth: number) =>
      new THREE.ExtrudeGeometry(s, {
        depth,
        bevelEnabled: false,
        curveSegments: 8,
      });
    for (const [m, g] of [
      [this.face, face],
      [this.rim, solid(edge, 0.0075)],
      [this.slab, solid(slab(w, h, r), 0.004)],
    ] as const) {
      m.geometry.dispose();
      m.geometry = g;
    }
  }
  /** Another size, m, with as many dots to a metre: what it says is to be painted anew. */
  resize(w: number, h = this.h) {
    const W = Math.round((this.W * w) / this.w);
    const H = Math.round((this.W * h) / this.w);
    if (W === this.W && H === this.H) return;
    Object.assign(this, { w, h, W, H });
    this.tex.dispose();
    [this.g, this.tex] = this.canvas();
    this.face.material.map = this.tex;
    this.shape();
    this.forget();
  }
  /** key: all that it says, in short. */
  paint(key: string, draw: () => void) {
    if (key === this.was) return;
    this.was = key;
    this.spots = [];
    this.point(null);
    const { g, W, H } = this;
    const bg = g.createLinearGradient(0, 0, W * 0.4, H);
    bg.addColorStop(0, "#16212e");
    bg.addColorStop(1, "#0a1018");
    g.globalAlpha = 1;
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.textBaseline = "middle";
    draw();
    this.tex.needsUpdate = true;
  }
  /** Somebody else's from now on: whatever comes next is painted. */
  forget() {
    this.was = "";
  }
  /** How far along the ray it is, how many dots from its top left corner, and what is there. */
  hit(
    ray: THREE.Raycaster,
  ): { far: number; x: number; y: number; spot: GlassSpot | null } | null {
    const h = ray.intersectObject(this.face, false)[0] as
      THREE.Intersection | undefined;
    if (!h?.uv) return null;
    const x = h.uv.x * this.W;
    const y = (1 - h.uv.y) * this.H;
    const spot = this.spots.find(
      (s) => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h,
    );
    return { far: h.distance, x, y, spot: spot ?? null };
  }
  /** Where a spot's middle is, in the pane's own metres. */
  middle(s: GlassSpot) {
    return new THREE.Vector3(
      ((s.x + s.w / 2) / this.W - 0.5) * this.w,
      (0.5 - (s.y + s.h / 2) / this.H) * this.h,
      0,
    );
  }
  /** Light one up, or none. */
  point(s: GlassSpot | null) {
    this.mark.visible = !!s;
    if (!s) return;
    const at = this.mark.geometry.getAttribute("position");
    const m = this.middle(s);
    const x = (s.w / this.W / 2) * this.w;
    const y = (s.h / this.H / 2) * this.h;
    [
      [-x, -y],
      [x, -y],
      [x, y],
      [-x, y],
      [-x, -y],
    ].forEach(([a, b], i) => at.setXYZ(i, m.x + a, m.y + b, 0.003));
    at.needsUpdate = true;
  }
  /** No smaller than can be read: words that don't fit then are cut off. */
  text(
    s: string,
    x: number,
    y: number,
    size: number,
    color = INK,
    align: CanvasTextAlign = "left",
    bold = false,
    most = Infinity,
    least = SMALL,
  ) {
    const { g } = this;
    g.font = `${bold ? 700 : 500} ${size}px ${FONT}`;
    const w = g.measureText(s).width;
    if (w > most) {
      const k = Math.max((size * most) / w, Math.min(size, least));
      g.font = `${bold ? 700 : 500} ${k}px ${FONT}`;
      if (g.measureText(s).width > most + 1) {
        while (s && g.measureText(`${s}…`).width > most) s = s.slice(0, -1);
        s = `${s.trimEnd()}…`;
      }
    }
    g.fillStyle = color;
    g.textAlign = align;
    g.fillText(s, x, y);
  }
  card(x: number, y: number, w: number, h: number, on = false, fill = CARD) {
    const { g } = this;
    g.beginPath();
    g.roundRect(x, y, w, h, 26);
    g.fillStyle = on ? "rgba(255,180,77,.17)" : fill;
    g.fill();
    if (!on) return;
    g.strokeStyle = LIT;
    g.lineWidth = 5;
    g.stroke();
  }
  /** A card with a word on it, and one under it. */
  button(
    s: GlassSpot,
    label: string,
    under = "",
    look: "on" | "plain" | "main" = "plain",
  ) {
    const { x, y, w, h } = s;
    this.card(x, y, w, h, look === "on", look === "main" ? "#f08a24" : CARD);
    const c = look === "main" ? "#1a1206" : look === "on" ? LIT : INK;
    const size = Math.min(48, Math.max(h * 0.42, Math.min(SMALL, h * 0.7)));
    this.text(
      label,
      x + w / 2,
      y + h / 2 - (under ? size * 0.52 : 0),
      size,
      s.act ? c : "#5d6b7d",
      "center",
      true,
      w - 24,
    );
    if (under)
      this.text(
        under,
        x + w / 2,
        y + h / 2 + size * 0.76,
        Math.min(SMALL, h * 0.36),
        look === "main" ? c : MUTE,
        "center",
        false,
        w - 24,
      );
    if (s.act) this.spots.push(s);
  }
}
