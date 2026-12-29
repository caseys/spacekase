import * as THREE from "three/webgpu";
import { did } from "../app/lessons";
import {
  Glass,
  INK,
  LIT,
  MUTE,
  SMALL,
  type GlassSpot,
} from "../render/vrGlass";
import type { Aim, Target } from "../render/vrPanel";

/** A pane, m, and how far its middle is from the axis the three turn round. */
export const W = 0.352;
export const H = 0.285;
export const OUT = (W + 0.02) / (2 * Math.sqrt(3));
/** How high the middle of the panes is above the hand, and how far they lean back. */
const UP = 0.225;
const LEAN = 0.35;
/**
 * Put away, it folds into the watch on the left forearm (render/vrGadget.ts), in the axes of the watch's body, which is
 * turned as its face is: so much of its size, the panes' middle (so high above the hand) at the watch's, its front pane
 * under the face and reading as the face does; and so thin, out of the sleeve, that the panes behind stay out of it.
 * Small enough to lie within the face, and never past it.
 */
const AWAY = { size: 0.22, mid: 0.14, thin: 0.012 };
const IN = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -AWAY.mid * AWAY.size, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(AWAY.size, AWAY.size, AWAY.thin),
);
const F = new THREE.Matrix4();
const FP = new THREE.Vector3();
const FQ = new THREE.Quaternion();
const FS = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);
export const DOTS = 1280;
export const RAIL = 262;

/** One of the groups on a pane's rail. */
export interface RailItem {
  name: string;
  img: ImageBitmap | null | undefined;
  on: boolean;
  act: () => void;
}
export interface TileLook {
  name: string;
  under: string;
  img: ImageBitmap | null | undefined;
  /** It can't be had. */
  dim: boolean;
  id: string;
}

/** What can be worked on, on the row under the panes. */
export const MODES = [
  "Build",
  "Stages",
  "Cargo",
  "Auto",
  "Crew",
  "Base",
] as const;
export type Mode = (typeof MODES)[number];

const NONE: readonly number[] = [];

/** Pictures to draw from, by a name for what they are of (null: on its way, or it can't be made). */
const pictures = new Map<string, ImageBitmap | null>();
export function pictured(key: string, make: () => Promise<ImageBitmap>) {
  const hit = pictures.get(key);
  if (hit === undefined) {
    pictures.set(key, null);
    void make().then(
      (p) => void pictures.set(key, p),
      () => {}, // the name will do
    );
  }
  return hit ?? null;
}

/**
 * What the builder's other hand holds in a headset: three panes round a handle, and a row of keys under them for what
 * they are about. Put away, it folds into the watch on the left forearm, and the hand is free for the ship.
 */
export class Shell {
  readonly group = new THREE.Group();
  readonly drum = new THREE.Group();
  readonly panes = [0, 1, 2].map(() => new Glass(W, H, DOTS));
  /** What the tile pointed at is, over the panes. */
  readonly strip = new Glass(W, 0.05, 1024);
  readonly row = new Glass(W, 0.042, DOTS);
  /** It is put away. */
  shut = false;
  /** How far out it is, 0..1. */
  private out = 1;
  private readonly lean = new THREE.Group();
  private readonly handle: THREE.Mesh;
  /** say: a message, into the log at the wrist, as in flight. */
  constructor(
    readonly go: (m: Mode) => void,
    readonly say: (text: string) => void = () => {},
  ) {
    const metal = new THREE.MeshStandardMaterial({
      color: 0xc9d2dc,
      roughness: 0.28,
      metalness: 0.95,
    });
    const rod = (r: number, l: number) =>
      new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 16), metal);
    this.panes.forEach((p, i) => {
      const arm = new THREE.Group();
      arm.rotation.y = (i * 2 * Math.PI) / 3;
      p.group.position.z = OUT;
      for (const y of [-0.08, 0.08]) {
        const a = rod(0.004, OUT);
        a.rotation.x = Math.PI / 2;
        a.position.set(0, y, OUT / 2 - 0.005);
        arm.add(a);
      }
      arm.add(p.group);
      this.drum.add(arm);
    });
    this.drum.add(rod(0.01, H * 0.9));
    this.drum.position.y = UP - 0.06;
    this.strip.group.position.set(0, UP - 0.06 + H / 2 + 0.04, OUT);
    this.strip.group.visible = false;
    this.row.group.position.set(0, UP - 0.06 - H / 2 - 0.031, OUT);
    this.lean.add(this.drum, this.strip.group, this.row.group);
    this.handle = rod(0.0165, 0.14);
    this.group.add(this.handle, this.lean);
    this.fold(0, null);
  }
  /**
   * Each frame, once the group is in the hand: into the watch, whose body is there (world; null: that arm isn't seen, and
   * put away it is gone), or back out of it to the hand.
   */
  fold(dt: number, watch: THREE.Matrix4 | null) {
    const to = this.shut ? 0 : 1;
    const k = to + (this.out - to) * Math.exp(-dt * 12);
    this.out = Math.abs(k - to) < 0.002 ? to : k;
    const { lean, out } = this;
    lean.position.set(0, 0.06, 0);
    lean.quaternion.setFromAxisAngle(X, -LEAN);
    lean.scale.setScalar(1);
    if (out < 1 && watch) {
      this.group.updateMatrixWorld(true);
      F.copy(this.group.matrixWorld).invert().multiply(watch).multiply(IN);
      F.decompose(FP, FQ, FS);
      lean.position.lerp(FP, 1 - out);
      lean.quaternion.slerp(FQ, 1 - out);
      lean.scale.lerp(FS, 1 - out);
    } else if (out < 1) lean.scale.setScalar(Math.max(1e-3, out));
    lean.visible = out > 0 || !!watch;
    this.handle.visible = out > 0.5;
    lean.updateMatrixWorld(true);
  }
  /** Where it is, put away (world): in the watch. */
  wrist(to: THREE.Vector3) {
    return this.drum.getWorldPosition(to);
  }
}

/** What the panes say of one thing that is worked on. */
export abstract class VrDrum {
  private side = 0;
  protected hot: { pane: Glass; spot: GlassSpot } | null = null;
  protected hotFor = 0;
  private seen = false;

  constructor(
    protected readonly shell: Shell,
    private readonly mode: Mode | null,
  ) {}
  /** What the row under the panes has on it. */
  protected keys(): { name: string; on: boolean; act?: () => void }[] {
    return MODES.map((name) => ({
      name,
      on: name === this.mode,
      // (hands have no stick: the key that is lit already turns to the next pane)
      act: () => (name === this.mode ? this.turn(1) : this.shell.go(name)),
    }));
  }
  protected paintRow() {
    const { row } = this.shell;
    const all = this.keys();
    row.paint(all.map((k) => `${k.name}${k.on}${!!k.act}`).join(), () => {
      const w = (DOTS - 24) / all.length;
      all.forEach(({ name, on, act }, i) =>
        row.button(
          { x: 12 + i * w + 4, y: 12, w: w - 8, h: row.H - 24, act },
          name,
          "",
          on ? "on" : "plain",
        ),
      );
    });
  }
  protected get panes() {
    return this.shell.panes;
  }
  protected get strip() {
    return this.shell.strip;
  }
  private get drum() {
    return this.shell.drum;
  }
  /** The panes are its own from now on. */
  wake() {
    for (const p of [...this.panes, this.strip, this.shell.row]) p.forget();
    this.strip.group.visible = false;
    this.hot = null;
    this.drum.rotation.y = this.facing;
    this.paintRow();
  }
  /** They are somebody else's. */
  sleep() {}

  /** The stick: a push to a side turns the next pane here, up or down turns the page. */
  turn(way: number) {
    this.side += way;
    did("turn");
  }
  /** Parts of the ship to put a box round, by id. */
  toBox(): readonly number[] {
    return NONE;
  }
  abstract leaf(way: number): void;
  /** Each frame. */
  abstract update(dt: number): void;
  /** Turn that pane here, the short way. */
  protected show(pane: number) {
    this.side += ((pane - this.pane + 4) % 3) - 1;
  }
  protected get pane() {
    return ((this.side % 3) + 3) % 3;
  }
  /** A place (world) is at the pane that faces the player. */
  holds(at: THREE.Vector3) {
    const p = this.drum.worldToLocal(at.clone());
    p.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.drum.rotation.y);
    return (
      Math.abs(p.x) < W / 2 + 0.02 &&
      Math.abs(p.y) < H / 2 + 0.02 &&
      Math.abs(p.z) < OUT + 0.05
    );
  }
  /** What a hand that closes there, or a trigger, would take. */
  readonly aim: Target = (ray) => {
    let best: {
      far: number;
      x: number;
      y: number;
      pane: Glass;
      spot: GlassSpot | null;
    } | null = null;
    for (const pane of [...this.panes, this.shell.row]) {
      const h = pane.hit(ray);
      if (h && h.far < (best?.far ?? Infinity)) best = { ...h, pane };
    }
    if (!best) return null;
    const { far, pane, spot, x, y } = best;
    if (spot?.id !== this.hot?.spot.id || pane !== this.hot?.pane)
      this.hotFor = 0;
    this.hot = spot && { pane, spot };
    this.seen = true;
    if (spot?.slide) {
      const part = (v: number) => Math.max(0, Math.min(1, v));
      const to = (x: number, y: number) =>
        spot.slide!(part((x - spot.x) / spot.w), part((y - spot.y) / spot.h));
      return {
        far,
        press: () => to(x, y),
        drag: (r) => {
          const h = pane.hit(r);
          if (h) to(h.x, h.y);
        },
        drop: () => spot.slid?.(),
      };
    }
    return (
      (spot?.id && this.takes(far, spot.id)) || {
        far,
        press: () => spot?.act?.(),
      }
    );
  };
  /** What a trigger does at the tile of that id. */
  protected abstract takes(far: number, id: string): Aim | null;
  /** The tile pointed at, near enough to take. */
  protected idAt(ray: THREE.Raycaster): string | null {
    for (const pane of this.panes) {
      const id = pane.hit(ray)?.spot?.id;
      if (id) return id;
    }
    return null;
  }
  /** Each frame, before anything is painted. */
  private get facing() {
    return (-this.side * 2 * Math.PI) / 3;
  }
  protected spin(dt: number) {
    const to = this.facing;
    const r = this.drum.rotation;
    r.y += (to - r.y) * (1 - Math.exp(-dt * 14));
    if (!this.seen) this.hot = null;
    this.seen = false;
    this.hotFor += dt;
    for (const p of [...this.panes, this.shell.row])
      p.point(this.hot?.pane === p ? this.hot.spot : null);
  }
  say(text: string) {
    this.shell.say(text);
  }

  /** The groups down a pane's left side, high dots each. */
  protected rail(p: Glass, items: RailItem[], h: number) {
    p.g.fillStyle = "rgba(0,0,0,.28)";
    p.g.fillRect(0, 0, RAIL, p.H);
    items.forEach(({ name, img, on, act }, at) => {
      const y = 14 + at * h;
      const spot = { x: 12, y: y + 3, w: RAIL - 24, h: h - 6, act };
      if (on) p.card(spot.x, spot.y, spot.w, spot.h, true);
      const k = h - 66;
      if (img) p.g.drawImage(img, RAIL / 2 - k / 2, y + 8, k, k);
      const c = on ? LIT : INK;
      const low = img ? y + h - 32 : y + h / 2;
      p.text(name, RAIL / 2, low, SMALL, c, "center", true, RAIL - 28);
      p.spots.push(spot);
    });
  }
  /** Six to a pane, beside the rail, or from x0 on. */
  protected tiles(p: Glass, some: TileLook[], x0 = RAIL + 28) {
    const w = (DOTS - x0 - 28 - 36) / 3;
    const h = (p.H - 108 - 28 - 18) / 2;
    some.forEach(({ name, under, img, dim, id }, i) => {
      const x = x0 + (i % 3) * (w + 18);
      const y = 108 + Math.floor(i / 3) * (h + 18);
      p.card(x, y, w, h);
      p.g.globalAlpha = dim ? 0.35 : 1;
      const k = Math.min(w - 8, h - 124);
      if (img) p.g.drawImage(img, x + (w - k) / 2, y + 8, k, k);
      p.text(name, x + w / 2, y + h - 86, SMALL, INK, "center", true, w - 16);
      p.g.globalAlpha = dim ? 0.7 : 1;
      p.text(
        under,
        x + w / 2,
        y + h - 34,
        SMALL,
        MUTE,
        "center",
        false,
        w - 16,
      );
      p.g.globalAlpha = 1;
      p.spots.push({ x, y, w, h, id });
    });
  }
  /** Words in lines of so many letters. Returns where the next would go. */
  protected wrap(
    p: Glass,
    text: string,
    x: number,
    y: number,
    size: number,
    letters: number,
    color = INK,
  ) {
    let line = "";
    for (const word of [...text.split(" "), ""]) {
      if (word && `${line} ${word}`.length <= letters) {
        line = `${line} ${word}`.trim();
        continue;
      }
      p.text(line, x, y, size, color);
      y += size * 1.35;
      line = word;
    }
    return y;
  }
  /** The title of a pane, and a few words at its right. */
  protected title(p: Glass, text: string, right = "") {
    p.text(text, 36, 58, 50, INK, "left", true, 860);
    if (right) p.text(right, DOTS - 34, 60, SMALL, MUTE, "right");
  }
}
