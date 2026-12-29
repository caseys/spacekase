import type { AlarmBoard } from "../sim/alarm";
import { bailSheet } from "./bailSheet";
import * as THREE from "three/webgpu";
import { float, texture, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Vec3 } from "../sim/vec";
import { cross, len, norm, qRotate, scale } from "../sim/vec";
import {
  AMBER,
  BACK,
  FOOT,
  GREEN,
  H,
  KEYS,
  RED,
  W,
  foot,
  pageList,
  sheetOf,
  tileAt,
  type Act,
  type Key,
  type PageId,
  type Quick,
  type Readings,
  type Sheet,
  type Switch,
  type Turn,
  type View,
} from "./cockpitPages";

import { BallMarks } from "./ballMarks";
import { beckons } from "../ui/voiceHints";
import { glitch, lookKey } from "./glitch";
import type { DeckPress } from "./consoles";
import { northHere } from "../sim/north";
import { FLAP_STEPS } from "../sim/aero";
import { asLayer } from "./vrLayers";

/**
 * The capsule's instrument panel: an attitude ball between two screens with pages and keys
 * (cockpitPages.ts), over a row of switches. The switches and keys do what the keyboard does. It knows
 * nothing of the cabin it is in: it is given readings, and a ray where somebody presses. Panel axes:
 * the pilot sees its −Z face, with +Y up and −X to the right.
 */
export type { Act, Readings } from "./cockpitPages";
/** Something on the panel that can be pressed. u, v: where on the screen, from its top left, in page units. */
export type Press =
  | { on: "switch"; id: Switch }
  | { on: "key"; side: number; i: number }
  | { on: "screen"; side: number; u: number; v: number }
  | { on: "warp"; i: number }
  | { on: "throttle" }
  | { on: "flaps" }
  | { on: "ball" }
  | DeckPress;
/** How it is steered, the ship's own, and the one that can't be undone: each group apart, with a line of its colour. 'pro' and 'retro' only where no board has them. */
const ROW: [Switch, string, number][] = [
  ["sas", "SAS", 0],
  ["pro", "PRO", 0],
  ["retro", "RETRO", 0],
  ["rcs", "RCS", 0],
  ["lights", "LIGHTS", 1],
  ["gear", "GEAR", 1],
  ["brake", "BRAKE", 1],
  ["stage", "STAGE", 2],
];
const TINT = [GREEN, AMBER, RED];
/** The action a switch does, where it is called something else. */
const SAME: Partial<Record<Switch, string>> = {
  pro: "prograde",
  retro: "retrograde",
};
const FACE = -0.0175;
/** The ball fills all the room there is between the screens. */
const BALL = 0.075;
const MID = 0.065;
const BALL_Y = MID + 0.004;
const SIDE = 0.15;
const SW = W / 3200;
const SH = H / 3200;
const KEY_Y = MID - SH / 2 - 0.0225;

/** A lever's plate beside the panel, m. y0, y1: the heights of the handle at 0 and at 1. mid: of the plate's middle. */
interface Slot {
  x: number;
  y0: number;
  y1: number;
  mid: number;
  w: number;
  h: number;
  deep: number;
  /** how wide its handle is */ grip: number;
  /** how wide it is to a pointer */ hold: number;
}
/** The throttle: shut and wide open. */
const THR: Slot = {
  x: 0.275,
  y0: -0.036,
  y1: 0.094,
  mid: 0.035,
  w: 0.06,
  h: 0.18,
  deep: 0.02,
  grip: 0.044,
  hold: 0.066,
};
/** The flaps' lever, on the far side of the thrust: in at the top, all the way out at the bottom. Narrow and thin, clear of the board that swings round behind it. mid: how high. */
const flapSlot = (mid: number): Slot => ({
  x: 0.351,
  y0: mid + 0.03,
  y1: mid - 0.03,
  mid,
  w: 0.029,
  h: 0.09,
  deep: 0.011,
  grip: 0.026,
  hold: 0.032,
});
/** Where a lever's handle is held, out from the face. */
const KNOB = -0.024;
/** Where the flaps' lever stays, along its travel: at each step there is. */
export const DETENTS = FLAP_STEPS.map((x) => x / FLAP_STEPS[2]);
/** The cover over the stage button: s it stays up, after lifting it and after staging; and s before a press goes through, so that a double click doesn't stage. */
const COVER = { up: 5, after: 1.5, wait: 0.35 };
const times = (n: number) =>
  n < 1000 ? `${n}×` : n < 1e6 ? `${n / 1000}k×` : `${n / 1e6}M×`;

/**
 * The ball's skin, to be read at a glance from a headset, where a degree is 20-odd dots: a light sky over dark ground, a heavy
 * horizon, few lines and all of them thick, letters as large as fit. The ball is drawn mirrored (it shows what lies ahead, on
 * its near side), so the lettering is too.
 */
function skin() {
  const W = 2048;
  const H = 1024;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const deg = H / 180;
  const row = (pitch: number) => (90 - pitch) * deg;
  const column = (h: number) => (((((180 - h) / 360) % 1) + 1) % 1) * W;
  const shade = (y0: number, y1: number, stops: [number, string][]) => {
    const f = g.createLinearGradient(0, y0, 0, y1);
    for (const [at, color] of stops) f.addColorStop(at, color);
    g.fillStyle = f;
    g.fillRect(0, y0, W, y1 - y0);
  };
  // Lighter or darker the further from level, so that one knows how far it is with no line in sight.
  shade(0, H / 2, [
    [0, "#0f4fae"],
    [0.55, "#2f86e0"],
    [1, "#7cc4ff"],
  ]);
  shade(H / 2, H, [
    [0, "#7a3d12"],
    [0.45, "#4a220a"],
    [1, "#1c0c04"],
  ]);
  /** A band along the ball at a pitch, or only a piece of it round a heading. All sizes in degrees as seen on the ball. */
  const level = (
    pitch: number,
    thick: number,
    color: string,
    at?: number,
    wide = 0,
  ) => {
    const w = (wide / Math.cos((pitch * Math.PI) / 180)) * deg;
    g.fillStyle = color;
    for (const x of at === undefined
      ? [W / 2]
      : [-W, 0, W].map((o) => column(at) + o))
      g.fillRect(
        x - (at === undefined ? W : w) / 2,
        row(pitch) - (thick * deg) / 2,
        at === undefined ? W : w,
        thick * deg,
      );
  };
  /** A line from pole to horizon, as wide near the pole as anywhere. */
  const upright = (h: number, thick: number, color: string, top: number) => {
    g.fillStyle = color;
    for (let y = row(top); y < row(-top); y++) {
      const w = Math.min(40, thick / Math.sin((y / H) * Math.PI)) * deg;
      for (const o of [-W, 0, W]) g.fillRect(column(h) + o - w / 2, y, w, 1);
    }
  };
  for (let h = 0; h < 360; h += 30) {
    const main = h % 90 === 0;
    upright(
      h,
      main ? 1.1 : 0.6,
      main ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.45)",
      main ? 84 : 60,
    );
  }
  for (const p of [30, 60]) {
    level(p, 0.9, "rgba(255,255,255,0.8)");
    level(-p, 0.9, "rgba(255,255,255,0.8)");
  }
  for (let h = 0; h < 360; h += 30)
    for (const p of [10, 20, -10, -20]) level(p, 0.7, "#ffffff", h, 6);
  // The poles: straight up a white disc, straight down a ring.
  level(88, 4, "#ffffff");
  level(-85, 2, "#ffffff");
  // The horizon, edged with black.
  level(0, 3.6, "#0a0d12");
  level(0, 2.2, "#ffffff");
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  for (let h = 0; h < 360; h += 30) {
    const name = { 0: "N", 90: "E", 180: "S", 270: "W" }[h];
    for (const p of name ? [15, 45, -15, -45] : [15, -15]) {
      const mm = (name ? 14 : 8.5) * deg;
      const wide = 1 / Math.cos((p * Math.PI) / 180);
      g.font = `900 ${mm}px ui-sans-serif, system-ui, sans-serif`;
      for (const o of [-W, 0, W]) {
        g.save();
        g.translate(column(h) + o, row(p));
        g.scale(-wide, 1);
        g.strokeStyle = p > 0 ? "#0d3f86" : "#1c0c04";
        g.lineWidth = 2.4 * deg;
        g.strokeText(name ?? String(h), 0, 0);
        g.fillStyle = h ? "#ffffff" : "#ffd84a"; // (north stands out)
        g.fillText(name ?? String(h), 0, 0);
        g.restore();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** A lit screen w × h m, drawn by 2D canvas when what it says changes. behind: a picture that shows where the canvas is left clear, above its foot. */
class Screen {
  readonly mesh: THREE.Mesh;
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private key = "";
  /** Drawn since somebody last asked: it is in view. */
  seen = true;
  /** Where one canvas unit is this long, m. */
  private readonly unit: number;
  constructor(
    w: number,
    h: number,
    private readonly W: number,
    private readonly H: number,
    private readonly sharp = 1,
    behind?: THREE.Texture,
  ) {
    const c = document.createElement("canvas");
    c.width = W * sharp;
    c.height = H * sharp;
    this.g = c.getContext("2d")!;
    this.g.scale(sharp, sharp);
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    const mat = new THREE.MeshBasicNodeMaterial({ map: this.tex });
    if (behind) {
      const f = 1 - FOOT / H;
      const at = uv();
      const ink = texture(this.tex, at);
      const v = float(1)
        .sub(at.y.sub(f).div(1 - f))
        .clamp(0, 1); // (a drawn picture's first row is its top)
      mat.colorNode = vec4(
        ink.rgb
          .mul(ink.a)
          .add(vec3(texture(behind, vec2(at.x, v)).rgb).mul(ink.a.oneMinus())),
        1,
      );
    }
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h).rotateY(Math.PI),
      mat,
    );
    this.unit = w / W;
    this.mesh.onBeforeRender = () => {
      this.seen = true;
    };
  }
  private readonly patches = new Map<string, Screen>();
  /** Small canvases just over this one, for what changes more often than the rest: only they are sent to the card again. None: taken away. */
  patch(quick: Quick[] = [], bg = BACK) {
    for (const p of this.patches.values()) p.mesh.visible = false;
    for (const q of quick) {
      const at = `${q.x} ${q.y}`;
      let p = this.patches.get(at);
      if (!p) {
        const k = this.unit;
        p = new Screen(q.w * k, q.h * k, q.w, q.h, this.sharp);
        p.mesh.position.set(
          (this.W / 2 - q.x - q.w / 2) * k,
          (this.H / 2 - q.y - q.h / 2) * k,
          -0.0002,
        );
        this.mesh.add(p.mesh);
        this.patches.set(at, p);
      }
      p.mesh.visible = true;
      p.draw(q.key, bg, (g) => {
        g.save();
        g.translate(-q.x, -q.y);
        q.paint(g);
        g.restore();
      });
    }
  }
  /** bg: null leaves it clear. */
  draw(
    key: string,
    bg: string | null,
    paint: (g: CanvasRenderingContext2D, W: number, H: number) => void,
  ) {
    if (key === this.key) return;
    this.key = key;
    this.mesh.userData.seeThrough = bg === null;
    if (bg === null) this.g.clearRect(0, 0, this.W, this.H);
    else {
      this.g.fillStyle = bg;
      this.g.fillRect(0, 0, this.W, this.H);
    }
    paint(this.g, this.W, this.H);
    this.tex.needsUpdate = true;
  }
}

/** A screen with pages, and the four keys under it: the first lists the pages, the others are the page's. */
class PageScreen {
  readonly screen: Screen;
  private turn: Turn = { more: 0, camera: false };
  /** The camera whose picture is on it. */
  seeing: View | null = null;
  /** The panel it is on, and the middle of it with its keys there. */
  on!: THREE.Object3D;
  readonly at = new THREE.Vector3();
  readonly caps: THREE.Mesh[] = [];
  readonly spots: THREE.Mesh[] = [];
  private keys: Key[] = [];
  private touch: Sheet["press"];
  listing = false;
  /** The list of pages: how far it is turned, and what its tiles open. */
  private readonly list: Turn = { more: 0, camera: false };
  private tiles: PageId[] = [];
  /** No electricity: nothing on it, and its keys do nothing. */
  private dark = false;
  /** The page's flying numbers are on canvases of their own just now. */
  private apart = false;
  private t: number;
  private readonly down = new Array<number>(KEYS).fill(0);
  constructor(
    private readonly open: PageId[],
    private readonly side: number,
    camera: THREE.Texture,
  ) {
    this.t = side * 0.05;
    this.screen = new Screen(SW, SH, W, H, 2, camera);
    asLayer(this.screen.mesh);
  }
  get page() {
    return this.open[this.side];
  }
  key(i: number): Act | null {
    this.down[i] = 0.14;
    if (this.dark && this.page !== "ALARMS") return null;
    if (i) {
      const k = this.keys[i - 1];
      const act = k?.act ?? null;
      if (act === "mod") {
        k.run?.();
        this.t = 0;
        return act;
      }
      if (act === "more") (this.listing ? this.list : this.turn).more++;
      else if (act === "camera") this.turn.camera = !this.turn.camera;
      else return act;
      this.t = 0;
      return "page";
    }
    this.show(!this.listing);
    return "page";
  }
  /** Open a page here. */
  go(id: PageId) {
    this.open[this.side] = id;
    this.turn.more = 0;
    this.show(false);
  }
  /** The list, or the page. What was there can't be pressed any more. */
  private show(listing: boolean) {
    this.listing = listing;
    this.list.more = 0;
    this.keys = [];
    this.touch = undefined;
    this.tiles = [];
    this.apart = false;
    this.screen.patch();
    this.t = 0;
  }
  /** A press on the glass. False: nothing there to press. */
  glass(u: number, v: number): boolean {
    if (this.dark && this.page !== "ALARMS") return false;
    if (!this.listing && v < FOOT && this.touch?.(u, v)) {
      this.t = 0;
      return true;
    }
    const at = this.listing && v < FOOT ? tileAt(u, v) : null;
    const id = at === null ? undefined : this.tiles[at];
    if (id) this.go(id);
    return this.listing || !!id;
  }
  /** Only keys that do something, and only for who sits here. */
  mine = true;
  private fit() {
    for (let i = 0; i < KEYS; i++) {
      this.caps[i].visible = this.spots[i].visible =
        this.mine && (!i || !!this.keys[i - 1]);
    }
  }
  sits(mine: boolean) {
    if (mine !== this.mine) {
      this.mine = mine;
      this.fit();
      this.t = 0;
    }
  }
  /** Ten times a second at most, the two sides in turn. True: it was due. */
  update(dt: number, s: Readings, busy: boolean): boolean {
    this.caps.forEach((c, i) => {
      this.down[i] = Math.max(0, this.down[i] - dt);
      c.position.z = FACE - (this.down[i] ? 0.0015 : 0.005);
    });
    this.t -= dt;
    if (this.dark !== s.dead) {
      this.dark = s.dead;
      this.t = 0;
    }
    if (this.t > 0 || busy) return false;
    this.t = this.mine ? 0.1 : 2;
    // (the alarm lights have a cell of their own: they say the rest is out)
    if (this.dark && this.page !== "ALARMS") {
      this.seeing = null;
      this.apart = false;
      this.screen.patch();
      this.screen.draw("dark", "#020304", () => {});
      return true;
    }
    const now = this.page;
    const bail = bailSheet();
    if (bail) this.t = 0.05;
    const list = !bail && this.listing ? pageList(now, s, this.list) : null;
    const sheet = bail ?? list ?? sheetOf(now, s, this.turn);
    this.tiles = list?.ids ?? [];
    this.seeing = sheet.clear ?? null;
    this.keys = sheet.keys ?? [];
    this.touch = sheet.press;
    this.fit(); // none that does nothing
    // Short of power, the whole screen flickers: it blinks, then shudders sideways, then cuts out (glitch.ts).
    const weak = glitch(
      "power",
      now === "ALARMS" ? undefined : s.faults.power,
      performance.now() / 1000,
      this.side,
    );
    // (a screen that flickers is painted whole, so that all of it does)
    const { quick } = sheet;
    this.apart = !!quick && this.mine && !weak.dx && !weak.dim && !weak.out;
    this.screen.draw(
      [
        now,
        sheet.key,
        this.apart ? "" : quick?.map((q) => q.key).join(),
        ...this.keys.map((k) => k.label + (k.on ? "*" : "")),
        lookKey(weak),
      ].join("|"),
      sheet.clear ? null : BACK,
      (g, W, H) => {
        g.save();
        g.translate(weak.dx * 14, 0);
        sheet.paint(g);
        if (!this.apart) quick?.forEach((q) => q.paint(g));
        foot(g, this.keys, this.listing);
        g.restore();
        if (weak.dim || weak.out) {
          g.fillStyle = `rgba(2,3,4,${weak.out ? 0.96 : weak.dim * 0.8})`;
          g.fillRect(0, 0, W, H);
        }
      },
    );
    this.screen.patch(this.apart ? quick : []);
    return true;
  }
  /** Between those: the numbers flown by, if the screen is in view. */
  flies(s: Readings) {
    if (!this.apart || !this.screen.seen || s.dead) return;
    this.screen.seen = false;
    this.screen.patch(sheetOf(this.page, s, this.turn).quick);
  }
}

type Put = (
  o: THREE.Mesh,
  x: number,
  y: number,
  z: number,
  to?: THREE.Object3D,
) => THREE.Mesh;

/** A lever in a slot up a plate beside the panel. How far along it is goes from 0 to 1. */
export class Slide {
  /** All of it: hidden when there is nothing for it to move. In the panel's axes. */
  readonly group = new THREE.Group();
  private readonly handle = new THREE.Group();
  /** What a ray meets of it. */
  readonly grab: THREE.Mesh;
  private readonly face: Screen;
  constructor(
    private readonly at: Slot,
    put: Put,
    plate: THREE.Material,
    metal: THREE.Material,
    grip: THREE.Material,
    private readonly on: "throttle" | "flaps",
  ) {
    const { x, mid, w, h, deep } = at;
    const [fw, fh] = [w - 0.008, h - 0.008];
    put(
      new THREE.Mesh(new THREE.BoxGeometry(w, h, deep), plate),
      x,
      mid,
      FACE + 0.001 + deep / 2,
      this.group,
    );
    this.face = new Screen(
      fw,
      fh,
      Math.round(fw * 3000),
      Math.round(fh * 3000),
    );
    put(this.face.mesh, x, mid, FACE, this.group).castShadow = false;
    put(
      new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.01, 0.022), metal),
      0,
      0,
      -0.011,
      this.handle,
    );
    put(
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.0085, 0.0085, at.grip, 16).rotateZ(
          Math.PI / 2,
        ),
        grip,
      ),
      0,
      0,
      KNOB,
      this.handle,
    );
    this.handle.position.set(x, at.y0, FACE);
    this.grab = new THREE.Mesh(
      new THREE.BoxGeometry(at.hold, h + 0.01, 0.05),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.grab.position.set(x, mid, FACE - 0.012);
    this.grab.userData.press = (): Press => ({ on });
    this.group.add(this.handle, this.grab);
  }
  /** Paint its slot, and beside it what paint does. y: how far down the picture so far along is. */
  marks(
    paint: (
      g: CanvasRenderingContext2D,
      w: number,
      h: number,
      y: (f: number) => number,
    ) => void,
  ) {
    const { y0, y1, mid } = this.at;
    this.face.draw(this.on, "#23272d", (g, w, h) => {
      const y = (f: number) => h / 2 - (y0 + f * (y1 - y0) - mid) * 3000;
      const top = Math.min(y(0), y(1));
      g.fillStyle = "#05070a";
      g.fillRect(w / 2 - 7, top - 12, 14, Math.abs(y(0) - y(1)) + 24);
      g.fillStyle = "#c3ccd8";
      paint(g, w, h, y);
    });
  }
  /** The handle goes to where it is to stand. */
  stand(f: number, dt: number) {
    const { y0, y1 } = this.at;
    this.handle.position.y +=
      (y0 + f * (y1 - y0) - this.handle.position.y) * (1 - Math.exp(-dt * 40));
  }
  /** Its handle, world: what a hand can take hold of. */
  get knob() {
    return this.group.localToWorld(
      new THREE.Vector3(this.at.x, this.handle.position.y, FACE + KNOB),
    );
  }
  /** Its handle's bar, world. */
  get bar() {
    const { x, grip } = this.at;
    const y = this.handle.position.y;
    const end = (side: number) =>
      this.group.localToWorld(
        new THREE.Vector3(x + (side * grip) / 2, y, FACE + KNOB),
      );
    return { a: end(-1), b: end(1), r: 0.0085 };
  }
  /** m of the panel as a share of its travel. */
  share(m: number) {
    return m / Math.abs(this.at.y1 - this.at.y0);
  }
  /** How far along its travel a place (world) is. */
  travel(p: THREE.Vector3) {
    return this.part(this.group.worldToLocal(p.clone()).y);
  }
  /** Where along its travel a ray points, past its ends too; null: nowhere near its plane. */
  along(ray: THREE.Raycaster): number | null {
    const back = this.group.matrixWorld.clone().invert();
    const o = ray.ray.origin.clone().applyMatrix4(back);
    const d = ray.ray.direction.clone().transformDirection(back);
    const t = (FACE + KNOB - o.z) / d.z;
    return t > 0 && isFinite(t) ? this.part(o.y + d.y * t) : null;
  }
  private part(y: number) {
    return (y - this.at.y0) / (this.at.y1 - this.at.y0);
  }
}

export class CockpitPanel {
  readonly group = new THREE.Group();
  private readonly screens: PageScreen[];
  private readonly labels = new Screen(0.43, 0.026, 1290, 78);
  /** The stage in use, its fuel, and what is left of it and of them all. */
  private readonly staging: Screen;
  private readonly warp = new Screen(0.062, 0.023, 186, 69);
  private readonly warpKeys: { cap: THREE.Object3D; down: number }[] = [];
  private readonly grip: THREE.MeshStandardMaterial;
  /** The throttle, with the thrust beside it. */
  readonly lever: Slide;
  readonly flaps: Slide;
  private readonly cover = new THREE.Group();
  /** The button for the next stage: covered on what drops them, a starter on a plane, the cable's handle on a glider. */
  private readonly kinds = {
    stages: new THREE.Group(),
    engine: new THREE.Group(),
    winch: new THREE.Group(),
  };
  private by: keyof typeof this.kinds = "stages";
  private ring!: THREE.MeshStandardMaterial;
  private coverT = 0;
  private liftedFor = 0;
  private readonly ball: THREE.Mesh;
  private readonly marks = new BallMarks();
  private readonly levers = new Map<Switch, THREE.Object3D>();
  private readonly posts = new Map<Switch, THREE.Object3D>();
  /** The ship's axes as last shown. */
  private axes: [Vec3, Vec3, Vec3] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  private readonly thrust: Screen;
  /** What a ray can press: a cabin's other boards add theirs. */
  readonly hits: THREE.Mesh[] = [];
  private pushT = 0;
  /** The screen whose turn it is to be painted. */
  private next = 0;

  /** open: the page each screen shows, left then right; kept by whoever makes the panel, so that a new one opens alike. */
  constructor(
    dark: THREE.Material,
    metal: THREE.Material,
    open: PageId[],
    cameras: THREE.Texture[],
    /** there are no boards round it: what they would have is here */ private readonly alone = false,
    /** a large board stands by the throttle: the flaps' lever is lower, clear of it */ low = false,
  ) {
    this.staging = alone
      ? new Screen(0.15, 0.018, 450, 54)
      : new Screen(0.16, 0.036, 480, 108);
    const red = new THREE.MeshStandardMaterial({
      color: 0xc4342a,
      roughness: 0.45,
    });
    const put = (
      o: THREE.Mesh,
      x: number,
      y: number,
      z: number,
      to: THREE.Object3D = this.group,
    ) => {
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      to.add(o);
      return o;
    };
    const cap = new THREE.BoxGeometry(0.027, 0.023, 0.008);
    const unseen = new THREE.MeshBasicMaterial({ visible: false });
    this.screens = [SIDE, -SIDE].map((x, side) =>
      this.pair(this.group, x, MID, side, open, cameras[side], dark, metal),
    );
    put(this.labels.mesh, 0, -0.062, FACE - 0.001).castShadow = false;
    put(this.staging.mesh, 0, alone ? 0.161 : KEY_Y, FACE - 0.002).castShadow =
      false; // (clear of the labels, whose edge it lies over)
    // Time warp: slower, how fast it goes, faster.
    if (alone) put(this.warp.mesh, 0, KEY_Y, FACE - 0.001).castShadow = false;
    (alone ? ["«", "»"] : []).forEach((sign, i) => {
      const x = i ? -0.0495 : 0.0495;
      const k = new THREE.Group();
      const face = new Screen(0.021, 0.017, 63, 51);
      const h = new THREE.Mesh(
        new THREE.BoxGeometry(0.034, 0.032, 0.02),
        unseen,
      );
      k.position.set(x, KEY_Y, FACE);
      put(new THREE.Mesh(cap, metal), 0, 0, -0.005, k);
      face.draw(sign, "#23272d", (g, w, h) => {
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.font = "700 46px ui-sans-serif, system-ui, sans-serif";
        g.fillStyle = "#c3ccd8";
        g.fillText(sign, w / 2, h / 2 - 2);
      });
      put(face.mesh, 0, 0, -0.0093, k).castShadow = false;
      h.position.set(x, KEY_Y, FACE - 0.008);
      h.userData.press = (): Press => ({ on: "warp", i });
      this.group.add(k, h);
      this.hits.push(h);
      this.warpKeys.push({ cap: k, down: 0 });
    });
    // The throttle, on a plate beside the panel.
    this.grip = red.clone();
    this.lever = new Slide(THR, put, dark, metal, this.grip, "throttle");
    this.lever.marks((g, w, _h, y) => {
      for (let i = 0; i <= 10; i++) {
        const l = i % 5 ? 14 : 28;
        for (const k of [-1, 1])
          g.fillRect(w / 2 + k * 52 - l / 2, y(i / 10) - 2, l, 4);
      }
      g.textAlign = "center";
      g.font = "700 30px ui-sans-serif, system-ui, sans-serif";
      g.fillText("THR", w / 2, 32);
    });
    // What the engines really give, beside it, level with the handle when they give what it asks.
    this.thrust = new Screen(0.026, 0.172, 78, 516);
    put(
      new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.18, 0.02), dark),
      THR.x + 0.044,
      THR.mid,
      FACE + 0.011,
      this.lever.group,
    );
    put(
      this.thrust.mesh,
      THR.x + 0.043,
      THR.mid,
      FACE,
      this.lever.group,
    ).castShadow = false;
    // The flaps', beside that: a mark at each step, longer the farther out.
    const slot = flapSlot(low ? -0.03 : 0.04);
    this.flaps = new Slide(slot, put, dark, metal, metal, "flaps");
    this.flaps.marks((g, w, _h, y) => {
      DETENTS.forEach((f, i) => {
        const l = 6 + 6 * i;
        for (const k of [-1, 1])
          g.fillRect(w / 2 + k * (10 + l / 2) - l / 2, y(f) - 2, l, 4);
      });
    });
    this.flaps.group.visible = false; // (until the ship is known)
    for (const { group, grab } of [this.lever, this.flaps]) {
      this.group.add(group);
      this.hits.push(grab);
    }
    // The ball, sunk in a ring; the little wings in front of it are the ship.
    put(
      new THREE.Mesh(
        new THREE.TorusGeometry(BALL + 0.0025, 0.0065, 10, 64),
        dark,
      ),
      0,
      BALL_Y,
      FACE - 0.002,
    );
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(1, 72, 36),
      new THREE.MeshBasicMaterial({ map: skin() }),
    );
    this.ball.matrixAutoUpdate = false;
    const black = new THREE.MeshBasicMaterial({ color: 0x05070a });
    this.group.add(this.ball, this.marks.group);
    const grip = new THREE.Mesh(
      new THREE.CircleGeometry(BALL, 32).rotateY(Math.PI),
      unseen,
    );
    grip.position.set(0, BALL_Y, FACE - BALL * 0.75);
    grip.userData.press = (): Press => ({ on: "ball" });
    this.group.add(grip);
    this.ball.userData.press = grip.userData.press;
    this.hits.push(grip, this.ball); // (the ball itself: for a hand beside the panel)
    const wing = new THREE.MeshBasicMaterial({ color: 0xffb020 });
    for (const [w, h, x] of [
      [0.024, 0.0046, 0.027],
      [0.024, 0.0046, -0.027],
      [0.0062, 0.0062, 0],
    ]) {
      for (const [m, more, z] of [
        [black, 0.0026, 0],
        [wing, 0, -0.0006],
      ] as const) {
        const b = new THREE.Mesh(
          new THREE.BoxGeometry(w + more, h + more, 0.001),
          m,
        );
        b.position.set(x, BALL_Y, FACE - BALL * 0.75 - 0.006 + z);
        this.group.add(b);
      }
    }
    ROW.forEach(([id], i) => {
      const x = 0.186 - i * 0.062;
      const y = -0.108;
      const at = new THREE.Group();
      at.position.set(x, y, FACE);
      put(
        new THREE.Mesh(
          new THREE.CylinderGeometry(0.0125, 0.0135, 0.006, 16).rotateX(
            Math.PI / 2,
          ),
          id === "stage" ? dark : metal,
        ),
        0,
        0,
        -0.003,
        id === "stage" ? this.kinds.stages : at,
      );
      const lever = new THREE.Group();
      if (id === "stage") {
        put(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.0105, 0.0105, 0.012, 20).rotateX(
              Math.PI / 2,
            ),
            red,
          ),
          0,
          0,
          -0.01,
          lever,
        );
      } else {
        put(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.0042, 0.0028, 0.028, 10)
              .translate(0, 0.014, 0)
              .rotateX(-Math.PI / 2),
            metal,
          ),
          0,
          0,
          -0.004,
          lever,
        );
      }
      (id === "stage" ? this.kinds.stages : at).add(lever);
      this.levers.set(id, lever);
      this.posts.set(id, at);
      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(0.058, 0.075, 0.03),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.set(0, 0.012, -0.015);
      hit.userData.press = (): Press => ({ on: "switch", id });
      at.add(hit);
      this.hits.push(hit);
      if (id === "stage") {
        // a clear cover, hinged along its top
        const shell = new THREE.Mesh(
          new THREE.BoxGeometry(0.036, 0.036, 0.024).translate(
            0,
            -0.018,
            -0.013,
          ),
          new THREE.MeshStandardMaterial({
            color: 0xff5a44,
            roughness: 0.25,
            transparent: true,
            opacity: 0.42,
          }),
        );
        put(
          new THREE.Mesh(
            new THREE.CylinderGeometry(0.0028, 0.0028, 0.04, 8).rotateZ(
              Math.PI / 2,
            ),
            metal,
          ),
          0,
          0.02,
          -0.003,
          this.kinds.stages,
        );
        this.cover.position.set(0, 0.02, -0.001);
        this.cover.add(shell);
        this.kinds.stages.add(this.cover);
        this.starter(put, dark, metal);
        this.handles(put, metal);
        at.add(this.kinds.stages, this.kinds.engine, this.kinds.winch);
      }
      this.group.add(at);
    });
  }

  /** A plane's: a push button in a ring that is lit, amber to be pressed and green once the engine runs. */
  private starter(put: Put, dark: THREE.Material, metal: THREE.Material) {
    const to = this.kinds.engine;
    const disc = (r: number, h: number, z: number, m: THREE.Material) =>
      put(
        new THREE.Mesh(
          new THREE.CylinderGeometry(r, r, h, 32).rotateX(Math.PI / 2),
          m,
        ),
        0,
        0,
        z,
        to,
      );
    this.ring = new THREE.MeshStandardMaterial({ roughness: 0.4 });
    disc(0.0185, 0.006, -0.003, metal);
    disc(0.0158, 0.0072, -0.0036, this.ring);
    disc(0.0132, 0.013, -0.0062, dark);
    put(
      new THREE.Mesh(
        new THREE.TorusGeometry(0.0056, 0.0011, 6, 28, Math.PI * 1.5).rotateZ(
          Math.PI * 0.75,
        ),
        this.ring,
      ),
      0,
      0,
      -0.013,
      to,
    );
    put(
      new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.0075, 0.001), this.ring),
      0,
      0.0028,
      -0.0132,
      to,
    );
  }

  /** A glider's: the yellow handle that hooks the cable on and lets it go. */
  private handles(put: Put, metal: THREE.Material) {
    const to = this.kinds.winch;
    for (const [r, h, z] of [
      [0.0125, 0.006, -0.003],
      [0.0035, 0.034, -0.018],
    ])
      put(
        new THREE.Mesh(
          new THREE.CylinderGeometry(r, r, h, 16).rotateX(Math.PI / 2),
          metal,
        ),
        0,
        0,
        z,
        to,
      );
    put(
      new THREE.Mesh(
        new THREE.CapsuleGeometry(0.0072, 0.026, 6, 16).rotateZ(Math.PI / 2),
        new THREE.MeshStandardMaterial({
          color: 0xffc400,
          emissive: 0x5a3d00,
          roughness: 0.45,
        }),
      ),
      0,
      0,
      -0.036,
      to,
    );
  }

  /** A screen with its keys, its middle at (x, y) on a panel. */
  private pair(
    on: THREE.Object3D,
    x: number,
    y: number,
    side: number,
    open: PageId[],
    camera: THREE.Texture,
    dark: THREE.Material,
    metal: THREE.Material,
  ) {
    const s = new PageScreen(open, side, camera);
    const unseen = new THREE.MeshBasicMaterial({ visible: false });
    const cap = new THREE.BoxGeometry(0.027, 0.023, 0.008);
    const hit = new THREE.BoxGeometry(SW / KEYS, 0.03, 0.02);
    const ky = y - SH / 2 - 0.0225;
    const put = (o: THREE.Mesh, px: number, py: number, pz: number) => {
      o.position.set(px, py, pz);
      o.castShadow = side < 2;
      o.receiveShadow = true;
      on.add(o);
      return o;
    };
    put(
      new THREE.Mesh(new THREE.BoxGeometry(SW + 0.012, SH + 0.012, 0.01), dark),
      x,
      y,
      FACE - 0.003,
    );
    put(s.screen.mesh, x, y, FACE - 0.0085).castShadow = false;
    s.on = on;
    s.at.set(x, y - 0.01825, FACE);
    s.screen.mesh.userData.press = (uv: THREE.Vector2): Press => ({
      on: "screen",
      side,
      u: uv.x * W,
      v: (1 - uv.y) * H,
    });
    this.hits.push(s.screen.mesh);
    for (let i = 0; i < KEYS; i++) {
      const kx = x + SW / 2 - ((i + 0.5) * SW) / KEYS;
      const h = new THREE.Mesh(hit, unseen);
      s.caps.push(put(new THREE.Mesh(cap, metal), kx, ky, FACE - 0.005));
      h.position.set(kx, ky, FACE - 0.008);
      h.userData.press = (): Press => ({ on: "key", side, i });
      on.add(h);
      this.hits.push(h);
      s.spots.push(h);
    }
    return s;
  }
  /** Two more screens, on somebody else's board: the panel's own come first, then each seat's in turn. */
  station(
    on: THREE.Object3D,
    open: PageId[],
    cameras: THREE.Texture[],
    dark: THREE.Material,
    metal: THREE.Material,
  ) {
    for (const x of [0.074, -0.074]) {
      const side = this.screens.length;
      this.screens.push(
        this.pair(on, x, 0.016, side, open, cameras[side % 2], dark, metal),
      );
    }
  }
  /** Whose screens have keys and keep up: the others' are only seen from the side. */
  seat = 0;
  has(side: number) {
    return side in this.screens;
  }
  go(side: number, id: PageId) {
    this.screens[side].go(id);
  }
  private fresh = 0;
  /** What was on a screen that an alarm took over. */
  private readonly took = new Map<number, PageId>();
  /** A new alarm brings ALARMS up on one screen of each pair; with all well again, what was there comes back. */
  private alarms({ cells, fresh }: AlarmBoard) {
    const lit = cells.some((c) => c.text);
    if (fresh !== this.fresh && lit) {
      for (let i = 0; i < this.screens.length; i += 2) {
        const pair = [i, i + 1];
        if (pair.some((k) => this.screens[k].page === "ALARMS")) continue;
        const k =
          pair.find((k) => this.screens[k].page === "ENVIRON") ?? pair[1];
        this.took.set(k, this.screens[k].page);
        this.go(k, "ALARMS");
      }
    } else if (!lit) {
      for (const [k, was] of this.took)
        if (this.screens[k].page === "ALARMS") this.go(k, was);
      this.took.clear();
    }
    this.fresh = fresh;
  }
  /** The camera each screen shows, left and right, if these eyes can see it. */
  seeing(eyes: THREE.Frustum) {
    return this.screens.map((s) =>
      s.seeing && eyes.intersectsObject(s.screen.mesh) ? s.seeing : null,
    );
  }
  /** What a ray would press. */
  at(ray: THREE.Raycaster): Press | null {
    return this.hit(ray)?.on ?? null;
  }
  /** The same, and how far off it is. */
  hit(ray: THREE.Raycaster): { on: Press; far: number } | null {
    const h = ray
      .intersectObjects(this.hits, false)
      .find(
        ({ object: o }) =>
          o.visible &&
          o.parent?.visible !== false /* (a switch the ship has no use for) */,
      );
    return h
      ? {
          on: (h.object.userData.press as (uv?: THREE.Vector2) => Press)(h.uv),
          far: h.distance,
        }
      : null;
  }
  /** Whether that screen shows the list of pages. */
  lists(side: number) {
    return this.screens[side].listing;
  }
  /** Press it. Returns what the game is to do, 'look' to bring that screen closer, or null. */
  press(p: Press): Act | "look" | null {
    if (
      p.on === "throttle" ||
      p.on === "flaps" ||
      p.on === "ball" ||
      p.on === "deck" ||
      p.on === "board"
    )
      return null;
    if (p.on === "warp") {
      this.warpKeys[p.i].down = 0.14;
      return p.i ? "faster" : "slower";
    }
    if (p.on === "switch" && p.id === "stage" && this.by !== "stages") {
      this.pushT = 0.18; // (nothing that has to be guarded)
      return "stage";
    }
    if (p.on === "switch" && p.id === "stage") {
      if (!this.coverT) {
        this.coverT = COVER.up;
        this.liftedFor = 0;
        return "cover";
      }
      if (this.liftedFor < COVER.wait) return null;
      this.pushT = 0.18;
      this.coverT = COVER.after;
      this.liftedFor = 0;
      return "stage";
    }
    if (p.on === "switch") return p.id;
    if (p.on === "key") return this.screens[p.side].key(p.i);
    return this.screens[p.side].glass(p.u, p.v) ? "page" : "look";
  }
  /** The middle of the ball, world: what a hand can take hold of. */
  get ballAt() {
    return this.group.localToWorld(new THREE.Vector3(0, MID, FACE));
  }
  /** Which way (world) is shown on the ball where a ray points, past its edge too. axes: the ship's when it took hold, from ballAxes. */
  onBall(ray: THREE.Raycaster, [X, Y, Z]: [Vec3, Vec3, Vec3]): Vec3 | null {
    const back = this.group.matrixWorld.clone().invert();
    const o = ray.ray.origin.clone().applyMatrix4(back);
    const d = ray.ray.direction.clone().transformDirection(back);
    const front = (FACE - BALL * 0.75 - o.z) / d.z;
    // From beside the panel, a low hand's say, it never meets the plane before the ball: then where it comes closest.
    const t =
      front > 0 && isFinite(front)
        ? front
        : new THREE.Vector3(0, BALL_Y, FACE - BALL * 0.75).sub(o).dot(d);
    if (t <= 0) return null;
    let x = (o.x + d.x * t) / BALL;
    let y = (o.y + d.y * t - BALL_Y) / BALL;
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    return norm([0, 1, 2].map((i) => x * X[i] - y * Z[i] + z * Y[i]) as Vec3);
  }
  get ballAxes() {
    return this.axes;
  }
  /** Middle of a screen and its keys, and the size that takes in both, in the axes of the panel it is on. */
  view(side: number) {
    const { at, on } = this.screens[side];
    return { at: at.clone(), on, w: SW + 0.02, h: SH + 0.0565 };
  }

  /** fly: a frame for the flying numbers. */
  update(dt: number, s: Readings, fly: boolean) {
    this.alarms(s.alarms);
    // Ball to world, then world to panel: ahead comes toward the pilot, the ship's right (−X) to the right.
    const up = norm(s.r);
    const n0 = northHere(up);
    const north = len(n0) > 1e-6 ? norm(n0) : ([1, 0, 0] as Vec3);
    const east = cross(north, up);
    const X = qRotate(s.q, [1, 0, 0]);
    const Y = qRotate(s.q, [0, 1, 0]);
    const Z = qRotate(s.q, [0, 0, 1]);
    this.axes = [X, Y, Z];
    const v = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);
    const toPanel = new THREE.Matrix4()
      .makeBasis(v(X), v(scale(Z, -1)), v(scale(Y, -1)))
      .transpose();
    const centre = new THREE.Vector3(0, BALL_Y, FACE + BALL * 0.25);
    this.ball.matrix
      .multiplyMatrices(
        toPanel,
        new THREE.Matrix4().makeBasis(v(north), v(up), v(east)),
      )
      .scale(new THREE.Vector3(BALL, BALL, BALL))
      .setPosition(centre);
    this.ball.matrixWorldNeedsUpdate = true;
    const sp = len(s.vel);
    const aim = s.aims();
    const there = (d: Vec3 | null) => d && v(d).transformDirection(toPanel);
    this.marks.update(
      {
        ahead: there(sp > 0.5 ? scale(s.vel, 1 / sp) : null),
        burn: there(aim.burn),
        climb: there(aim.climb),
        target: there(aim.target),
        push: there(aim.push),
        later: aim.later,
      },
      centre,
      BALL,
    );
    const k = 1 - Math.exp(-dt * 22);
    this.pushT = Math.max(0, this.pushT - dt);
    for (const [id, l] of this.levers) {
      if (id === "stage")
        l.position.z += ((this.pushT ? 0.006 : 0) - l.position.z) * k;
      else l.rotation.x += ((s.on[id] ? 0.5 : -0.5) - l.rotation.x) * k;
    }
    this.by = s.next.by;
    for (const [by, kind] of Object.entries(this.kinds)) {
      kind.visible = by === s.next.by;
      // (a button goes in, the handle comes out)
      if (by !== "stages")
        kind.position.z +=
          ((this.pushT ? (by === "winch" ? -0.012 : 0.003) : 0) -
            kind.position.z) *
          k;
    }
    const glow = s.dead ? "#30343a" : s.next.ready ? AMBER : GREEN;
    this.ring.color.set(glow);
    this.ring.emissive.set(s.dead ? "#000" : glow);
    this.coverT = Math.max(0, this.coverT - dt);
    this.liftedFor += dt;
    this.cover.rotation.x +=
      ((this.coverT ? 1.9 : 0) - this.cover.rotation.x) *
      (1 - Math.exp(-dt * 14));
    this.grip.emissive.set(beckons("full") || beckons("cut") ? AMBER : "#000");
    this.lever.stand(s.throttle, dt);
    this.flaps.group.visible = s.flaps !== null;
    this.flaps.stand(s.flaps ?? 0, dt);
    const lit = Math.round(Math.min(1, s.push) * 20);
    const over = s.push > 0 && !lit ? 1 : lit;
    this.thrust.draw(`${s.dead} ${over}`, "#0a1017", (g, w, h) => {
      if (s.dead) return;
      const y0 = h / 2 + ((THR.y1 - THR.y0) / 2 + 0.006) * 3000;
      const step = ((THR.y1 - THR.y0) * 3000) / 20;
      for (let i = 0; i < 20; i++) {
        g.fillStyle = i < over ? "#ffb04a" : "#1e2b38";
        g.fillRect(14, y0 - (i + 1) * step + 2, w - 28, step - 5);
      }
      g.textAlign = "center";
      g.font = "700 19px ui-sans-serif, system-ui, sans-serif";
      g.fillStyle = "#c3ccd8";
      g.fillText("THRUST", w / 2, 26, w - 6);
    });
    for (const w of this.warpKeys) {
      w.down = Math.max(0, w.down - dt);
      w.cap.position.z = FACE + (w.down ? 0.0035 : 0);
    }
    const late = s.warpNow < s.warp;
    this.warp.draw(`${s.warpNow} ${late}`, "#0a1017", (g, w, h) => {
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = "700 46px ui-monospace, Menlo, monospace";
      g.fillStyle = late ? AMBER : GREEN;
      g.fillText(times(s.warpNow), w / 2, h / 2 + 2, w - 12);
    });
    const st = s.stages();
    const now = st.list[0];
    const pw = st.power;
    const left = pw
      ? [
          pw.title.toUpperCase(),
          pw.state.toUpperCase(),
          pw.fuel !== null && this.alone ? `${Math.round(pw.fuel * 100)}%` : "",
        ]
      : now
        ? [
            `STAGE ${now.n}`,
            `${Math.round(now.dv)} m/s`,
            now.fuel === null ? "" : `${Math.round(now.fuel * 100)}%`,
          ]
        : ["NO STAGES", "", ""];
    const fuel = pw ? pw.fuel : (now?.fuel ?? null);
    const low = fuel !== null && fuel < 0.1;
    const all = pw
      ? pw.title === "Winch"
        ? ["PULL", pw.pull === null ? "--" : `${pw.pull.toFixed(1)} g`]
        : ["FUEL", fuel === null ? "--" : `${Math.round(fuel * 100)}%`]
      : ["ALL STAGES", `${Math.round(st.dv)} m/s`];
    if (!s.dead) {
      this.staging.draw(
        [...left, ...all, fuel?.toFixed(2), now?.lit].join("|"),
        "#0a1017",
        (g, w, h) => {
          const line = (
            text: string,
            x: number,
            y: number,
            px: number,
            color: string,
            align: CanvasTextAlign,
            room: number,
          ) => {
            g.font = `700 ${px}px ui-monospace, Menlo, monospace`;
            g.textAlign = align;
            g.textBaseline = "middle";
            g.fillStyle = color;
            g.fillText(text, x, y, room);
          };
          const y = this.alone ? h / 2 + 2 : 30;
          line(left[0], 12, y, 34, now?.lit ? AMBER : "#c3ccd8", "left", 150);
          line(left[2], 232, y, 34, low ? RED : GREEN, "center", 90);
          line(left[1], w - 12, y, 34, GREEN, "right", 160);
          if (this.alone) return;
          g.fillStyle = "#1d2733";
          g.fillRect(12, 54, w - 24, 12);
          g.fillStyle = low ? RED : GREEN;
          g.fillRect(
            12,
            54,
            (w - 24) * Math.max(0, Math.min(1, fuel ?? 0)),
            12,
          );
          line(all[0], 12, 88, 24, "#8794a6", "left", 200);
          line(all[1], w - 12, 88, 28, "#c3ccd8", "right", 200);
        },
      );
    } else this.staging.draw("", "#020304", () => {});
    let busy = false; // one screen is painted in a frame, at most
    this.screens.forEach((p, i) =>
      p.sits(i >> 1 === this.seat || (i < 2 && this.screens.length === 2)),
    );
    // The one after the last painted goes first, or on slow frames the first would be due each time and the others never painted.
    const n = this.screens.length;
    const from = this.next;
    for (let k = 0; k < n; k++) {
      const i = (from + k) % n;
      if (this.screens[i].update(dt, s, busy)) {
        busy = true;
        this.next = i + 1;
      }
    }
    if (fly) for (const p of this.screens) p.flies(s);
    // Only the switches that do something on this ship, in the middle.
    const row = ROW.filter(
      ([id]) =>
        s.on[id] !== null &&
        (this.alone || !(id === "pro" || id === "retro" || id === "brake")),
    );
    const span = row.length - 1 + (row.at(-1)?.[2] ?? 0) * 0.45;
    /** Red is for what can't be undone. */
    const due = !s.next.ready
      ? s.next.by === "engine"
        ? GREEN
        : "#8794a6"
      : s.next.by === "stages"
        ? RED
        : AMBER;
    /** Pitches from the middle, to the right. */
    const place = (i: number) => i + row[i][2] * 0.45 - span / 2;
    for (const [id, at] of this.posts) {
      const i = row.findIndex(([x]) => x === id);
      at.visible = i >= 0;
      if (i >= 0) at.position.x = -place(i) * 0.062;
    }
    this.labels.draw(
      ROW.map(([id]) => `${s.on[id]}${beckons(SAME[id] ?? id)}`).join() +
        s.next.word +
        s.next.ready,
      "#23272d",
      (g, W, H) => {
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.font = "700 34px ui-sans-serif, system-ui, sans-serif";
        row.forEach(([id, name], i) => {
          // (what Mission Control is talking about blinks, dark on amber)
          const told = beckons(SAME[id] ?? id);
          if (told) {
            g.fillStyle = AMBER;
            g.beginPath();
            g.roundRect(W / 2 + place(i) * 186 - 84, 2, 168, H - 18, 8);
            g.fill();
          }
          g.fillStyle = told
            ? "#1b1600"
            : id === "stage"
              ? due
              : s.on[id]
                ? GREEN
                : "#c3ccd8";
          g.fillText(
            id === "stage" ? s.next.word : name,
            W / 2 + place(i) * 186,
            H / 2 - 5,
          );
        });
        for (const n of [0, 1, 2]) {
          const of = row.flatMap(([, , k], i) => (k === n ? [place(i)] : []));
          if (of.length) {
            g.fillStyle = n === 2 ? due : TINT[n];
            g.beginPath();
            g.roundRect(
              W / 2 + of[0] * 186 - 76,
              H - 11,
              (of.at(-1)! - of[0]) * 186 + 152,
              5,
              2.5,
            );
            g.fill();
          }
        }
      },
    );
  }
}
