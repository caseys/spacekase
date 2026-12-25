import * as THREE from "three/webgpu";
import { actionOf, type ActionId } from "../ui/bindings";
import { strongNode } from "../render/vivid";
import {
  float,
  fwidth,
  length,
  max,
  min,
  positionLocal,
  smoothstep,
  uniform,
  vec2,
} from "three/tsl";
import { audio } from "../audio/engine";
import { BaseView, boxesOf, buildBuilding, nameOf } from "../render/base";
import { fxMaterial, toFx } from "../render/fx";
import { haveBuilding } from "../render/modBuildings";
import { fmtKg } from "../vessel/resources";
import { weighs } from "../world/stock";
import { BaseRules, holding, type BaseHost } from "./baseRules";
import type { Balance } from "../world/colony";
import { fmtW } from "../vessel/power";
import { upgradesHtml, upgradesSay } from "./upgrades";
import {
  CELL,
  FREE,
  KINDS,
  buildingOf,
  plot,
  type Built,
  type BuildingKind,
} from "../terrain/base";
import { LEVEL, OUT, inMiddle, padFor, runwayOf } from "../terrain/sites";
import type { Work } from "../progress/steps";
import { info } from "../ui/info";
import { safeText } from "../vessel/partFile";
import { modelThumb } from "./thumbs";

/**
 * The builder's Infra tab: outside at the launch site, seen from above at an angle, putting up buildings round
 * the pad. Pull one off the panel (or click it, then the ground), press on one that stands to move it.
 * The view is the tab's own: dragging the ground slides it, and it zooms in steps and turns by quarters.
 * main.ts shows the place itself, with this tab's view of the base in it; a building's road draws itself.
 */
interface Host extends BaseHost {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  toast(m: string): void;
  leave(): void;
  /** The builder's element: it carries the state for the styles. */
  ui(): HTMLElement;
  /** How the base stands now. null: it is no base that works with time. */
  balance(): Balance | null;
}
const PAD = "pad";
const SLIP = 6; // px: a press that moves less is a click
/** How far off the view may be, m: the steps of the zoom, and those a long runway adds. */
const STEPS = [160, 240, 360, 540, 800, 1200];
const FAR = [1800, 2700];
const FIRST = 3;
/** How far north, south, east and west of the pad the middle of the view may always go, m: from there all the ground to build on is in sight. */
const NEAR = 240;
const TILT = 0.66; // rad above the ground, always
const TWIST = Math.PI / 6; // two fingers turned this far turn the view a quarter

const icon = (d: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
/** The base's balance in a few lines, as the material's is said; a line with nothing to say is left out. */
function balanceHtml(b: Balance) {
  const line = (name: string, say: string, short = false) =>
    `<div class="cr-hd${short ? " short" : ""}"><b>${name}</b><span>${say}</span></div>`;
  const makes = (["material", "propellant"] as const)
    .filter((w) => b.makes[w] > 0)
    .map((w) => `${fmtKg(b.makes[w])} of ${w}`);
  const theirs = b.ships.material + b.ships.propellant;
  return [
    b.need || b.have
      ? line("Power", `${fmtW(b.need)} of ${fmtW(b.have)}`, b.need > b.have)
      : "",
    makes.length
      ? line(
          "Makes",
          `${makes.join(" and ")} an hour${theirs ? `, ${fmtKg(theirs)} of it by ships` : ""}`,
        )
      : "",
    b.tank ? line("Propellant", `${fmtKg(b.fuel)} of ${fmtKg(b.tank)}`) : "",
    b.homes || b.people || b.aboard
      ? line(
          "People",
          `${b.people} of ${b.homes} homes${b.ships.homes ? ` (${b.ships.homes} in ships)` : ""}${b.aboard ? `, ${b.aboard} aboard ships` : ""}`,
          b.people > b.homes,
        )
      : "",
  ].join("");
}

const TURN = "M19 12a7 7 0 1 1-2.6-5.4M17 2.5v4.6h-4.6";

export class InfraTab {
  readonly root = document.createElement("div");
  readonly handBar = document.createElement("div");
  /** The buttons that zoom and turn the view. */
  readonly viewBar = document.createElement("div");
  on = false;
  /** Where the view looks, metres north and east of the pad, and where it is gliding to. */
  readonly look = { n: 0, e: 0 };
  private to: { n: number; e: number } | null = null;
  /** Where the view is seen from: its bearing from there, rad, and how far off, m. They glide to a quarter and a step. */
  az = 0;
  dist = STEPS[FIRST];
  readonly el = TILT;
  private quarter = 0;
  private step = FIRST;
  /** The place on the ground that stays where it is on the screen while the zoom glides. */
  private anchor: [number, number] | null = null;
  /** The view as last drawn, which the camera still has. */
  private shown = { n: 0, e: 0, dist: STEPS[FIRST] };
  private moving = 0; // frames: what is in hand follows the pointer while the view moves under it
  private mouse: { x: number; y: number } | null = null;
  private last = 0;
  /** s since the balance was last said: it moves with the world's time. */
  private said = 0;
  private rolled = { sum: 0, at: 0, stepped: 0 };
  /** Fingers on the view, and what two of them are doing. */
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private pinch: {
    x: number;
    y: number;
    span: number;
    angle: number;
    turned: boolean;
  } | null = null;
  private sel: string | null = null;
  /** In hand. was: where it stood (null: a new one). drag: the button is down, letting go puts it down. */
  private held: {
    b: Built;
    was: Built | null;
    drag: boolean;
    over: boolean;
    grip: [number, number];
    /** Turned by hand: it no longer turns its doors to a runway by itself. */ free?: boolean;
  } | null = null;
  private press: {
    id: number;
    x: number;
    y: number;
    moved: boolean;
    hit: string | null;
    /** On a building, which it moves; any other slides the view. */ mine: boolean;
    right: boolean;
  } | null = null;
  private tile: {
    id: number;
    x: number;
    y: number;
    kind: BuildingKind;
  } | null = null;
  private tiled = false;
  private tapped: { hit: string | null; at: number } = { hit: null, at: 0 };
  private turn = 0;
  private readonly rules: BaseRules;
  private readonly ray = new THREE.Raycaster();
  private readonly marks = new THREE.Group();
  private readonly strength = uniform(0.3);
  private readonly frame = new THREE.Group();
  /** The edges of a box round the building that is selected. */
  private readonly cage = new THREE.Group();
  private readonly frameColor = uniform(new THREE.Color(0xffd23a));

  constructor(
    private readonly host: Host,
    private readonly view: BaseView,
  ) {
    this.rules = new BaseRules(host);
    this.root.className = "in-pane";
    this.handBar.className = "in-hand";
    this.handBar.innerHTML =
      '<span></span><button data-in="turn" title="Turn it (Q, E)">Turn</button><button data-in="drop" title="Let go of it (Esc)">Cancel</button>';
    this.viewBar.className = "in-view";
    const button = (act: string, title: string, d: string, flip = false) =>
      `<button data-in="${act}" title="${title}" aria-label="${title}"${flip ? ' class="flip"' : ""}>${icon(d)}</button>`;
    this.viewBar.innerHTML =
      button("out", "Zoom out (-)", "M5 12h14") +
      button("in", "Zoom in (+)", "M5 12h14M12 5v14") +
      button("left", "Turn the view left (A)", TURN, true) +
      button("right", "Turn the view right (D)", TURN);
    this.makeMarks();
    const act = (e: Event) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-in]");
      if (!b) return;
      switch (b.dataset.in) {
        case "tile":
          if (this.tiled) {
            this.tiled = false;
            return;
          }
          if (this.held && !this.held.was) this.letGo();
          else if (!this.early(b.dataset.kind as BuildingKind, true))
            this.take(b.dataset.kind as BuildingKind, false);
          break;
        case "sel":
          this.select(b.dataset.id!);
          this.goTo(b.dataset.id!);
          break;
        case "turn":
          this.rotate(1);
          break;
        case "move": {
          const s =
            this.sel === PAD
              ? this.host.built().find(inMiddle)
              : this.selected();
          if (s) this.lift(s, false, [0, 0]);
          break;
        }
        case "doors":
          this.doors();
          break;
        case "raise":
          this.raise(b.dataset.work as Work);
          break;
        case "remove":
          this.remove();
          break;
        case "drop":
          this.letGo();
          break;
        case "in":
        case "out":
          this.zoom(b.dataset.in === "in" ? -1 : 1);
          break;
        case "left":
        case "right":
          this.turnView(b.dataset.in === "left" ? -1 : 1);
          break;
      }
    };
    this.root.addEventListener("click", act);
    this.handBar.addEventListener("click", act);
    this.viewBar.addEventListener("click", act);
    this.root.addEventListener("pointerdown", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-in=tile]",
      );
      this.tiled = false;
      if (
        t &&
        e.button === 0 &&
        e.isPrimary &&
        !this.early(t.dataset.kind as BuildingKind)
      ) {
        this.tile = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          kind: t.dataset.kind as BuildingKind,
        };
        if (t.hasPointerCapture(e.pointerId))
          t.releasePointerCapture(e.pointerId);
      }
    });
    const c = host.canvas;
    c.addEventListener("pointerdown", (e) => {
      if (!this.on) return;
      if (e.pointerType === "touch") {
        if (e.isPrimary) this.fingers.clear();
        this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.fingers.size === 2) return this.startPinch();
      }
      if (this.press || this.pinch || !e.isPrimary) return;
      const hit = this.held ? null : this.hit(e.clientX, e.clientY);
      this.press = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        hit,
        mine: e.button === 0 && !!hit && hit !== PAD,
        right: e.button !== 0,
      };
      if (e.pointerType === "mouse") c.setPointerCapture(e.pointerId); // let go outside the window, it still ends
      if (this.held) this.aim(e.clientX, e.clientY);
    });
    addEventListener("pointermove", (e: PointerEvent) => this.move(e));
    addEventListener("pointerup", (e: PointerEvent) => this.up(e, false));
    addEventListener("pointercancel", (e: PointerEvent) => this.up(e, true));
    c.addEventListener("wheel", (e) => this.roll(e), { passive: false });
    c.addEventListener("dblclick", (e) => {
      if (this.on && !this.held) {
        const h = this.hit(e.clientX, e.clientY);
        if (h === PAD) this.goTo(h); // a building turns (up)
      }
    });
  }

  // ---- In and out ----------------------------------------------------------------------------------------
  open() {
    this.on = true;
    this.sel = null;
    this.rules.forget();
    this.look.n = this.look.e = 0;
    this.to = this.anchor = null;
    this.quarter = 0;
    this.step = FIRST;
    this.az = this.bearing;
    this.dist = this.off(FIRST);
    this.shown = { n: 0, e: 0, dist: this.dist };
    this.viewSay();
    this.marks.visible = true;
    this.draw();
  }
  close() {
    this.letGo();
    this.on = false;
    this.sel = null;
    this.press = null;
    this.pinch = null;
    this.fingers.clear();
    this.tile = null;
    this.marks.visible = false;
    this.frame.visible = this.cage.visible = false;
    this.host.canvas.style.cursor = "";
  }

  // ---- The view ------------------------------------------------------------------------------------------
  private get steps() {
    return [
      ...STEPS,
      ...FAR.slice(0, this.strip >= 1000 ? 2 : this.strip >= 600 ? 1 : 0),
    ];
  }
  /** How far off a step is, m: further on a narrow screen, to show as much. */
  private off(step: number) {
    return (
      this.steps[step] *
      Math.max(1, Math.min(1.5, 0.95 / this.host.camera.aspect))
    );
  }
  private get bearing() {
    return Math.PI * 0.75 - (this.quarter * Math.PI) / 2;
  }
  /** The nearest place the middle of the view may be: NEAR the pad, or as far out as anything stands. */
  private lookAt(n: number, e: number) {
    const all = this.held?.over
      ? [...this.host.built(), this.held.b]
      : this.host.built();
    const lo = [-NEAR, -NEAR];
    const hi = [NEAR, NEAR];
    for (const b of all) {
      const half = plot(b);
      [b.n, b.e].forEach((at, i) => {
        lo[i] = Math.min(lo[i], at - half[i]);
        hi[i] = Math.max(hi[i], at + half[i]);
      });
    }
    return {
      n: Math.max(lo[0], Math.min(hi[0], n)),
      e: Math.max(lo[1], Math.min(hi[1], e)),
    };
  }
  /** From the middle of the view to what is under the pointer, m, at the zoom there is now: all of it grows with the distance. */
  private reach(x: number, y: number): [number, number] | null {
    const g = this.ground(x, y);
    const k = this.dist / this.shown.dist;
    return g && [(g[0] - this.shown.n) * k, (g[1] - this.shown.e) * k];
  }
  /** A step out (1) or in (-1), about the middle of the view or the place under x, y. */
  private zoom(by: number, x?: number, y?: number) {
    const step = Math.max(0, Math.min(this.steps.length - 1, this.step + by));
    if (step === this.step) return;
    this.step = step;
    const g = x === undefined || y === undefined ? null : this.reach(x, y);
    this.anchor = g && [this.look.n + g[0], this.look.e + g[1]];
    if (g) this.to = null;
    this.viewSay();
  }
  /** A quarter turn: 1 turns what is seen clockwise. */
  private turnView(by: number) {
    this.quarter += by;
    this.anchor = null;
  }
  /** Slide it by part of the view, right and up the screen. */
  private nudge(right: number, up: number) {
    const from = this.to ?? this.look;
    const d = this.dist * 0.12;
    const [c, s] = [Math.cos(this.bearing), Math.sin(this.bearing)];
    this.anchor = null;
    this.to = this.lookAt(
      from.n + (right * s - up * c) * d,
      from.e + (-right * c - up * s) * d,
    );
  }
  /** A notch of a wheel is a step; a trackpad's many small ones add up to it. */
  private roll(e: WheelEvent) {
    if (!this.on) return;
    e.preventDefault();
    const r = this.rolled;
    const now = performance.now();
    if (now - r.at > 250 || r.sum * e.deltaY < 0) r.sum = 0;
    r.at = now;
    r.sum += e.deltaY * (e.deltaMode ? 30 : e.ctrlKey ? 6 : 1); // ctrlKey: a pinch on a trackpad
    if (Math.abs(r.sum) < 40 || now - r.stepped < 160) return;
    this.zoom(Math.sign(r.sum), e.clientX, e.clientY);
    r.sum = 0;
    r.stepped = now;
  }
  private between() {
    const [a, b] = [...this.fingers.values()];
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      span: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }
  private startPinch() {
    if (this.held?.drag) {
      if (!this.held.was) return; // a new one on its way from the panel
      this.letGo(); // the first finger had only just picked it up
    }
    this.press = null;
    this.to = this.anchor = null;
    this.pinch = { ...this.between(), turned: false };
  }
  /** The ground stays under the two fingers; turned far enough, they turn the view a quarter, once. */
  private pinched(p: NonNullable<InfraTab["pinch"]>) {
    const now = this.between();
    const a = this.reach(p.x, p.y);
    const b = this.reach(now.x, now.y);
    const dist = Math.max(
      this.off(0),
      Math.min(
        this.off(this.steps.length - 1),
        (this.dist * p.span) / now.span,
      ),
    );
    if (a && b) {
      const k = dist / this.dist;
      Object.assign(
        this.look,
        this.lookAt(
          this.look.n + a[0] - b[0] * k,
          this.look.e + a[1] - b[1] * k,
        ),
      );
    }
    this.dist = dist;
    const twist = Math.atan2(
      Math.sin(now.angle - p.angle),
      Math.cos(now.angle - p.angle),
    );
    if (!p.turned && Math.abs(twist) > TWIST) {
      p.turned = true;
      this.turnView(Math.sign(twist));
    }
    Object.assign(p, { x: now.x, y: now.y, span: now.span });
  }
  /** Fingers off: the zoom goes to the nearest step. */
  private endPinch() {
    const p = this.pinch!;
    this.pinch = null;
    const away = (i: number) => Math.abs(Math.log(this.off(i) / this.dist));
    this.step = this.steps.reduce(
      (best, _, i) => (away(i) < away(best) ? i : best),
      0,
    );
    const g = this.reach(p.x, p.y);
    this.anchor = g && [this.look.n + g[0], this.look.e + g[1]];
    this.viewSay();
    const left = [...this.fingers][0]; // the one that stays goes on sliding
    if (left)
      this.press = {
        id: left[0],
        ...left[1],
        moved: true,
        hit: null,
        mine: false,
        right: false,
      };
  }
  private viewSay() {
    const at = (act: string) =>
      this.viewBar.querySelector<HTMLButtonElement>(`[data-in=${act}]`)!;
    at("in").disabled = this.step <= 0;
    at("out").disabled = this.step >= this.steps.length - 1;
  }
  /** Once a frame while open, before the camera is put where look, az and dist say. */
  glide() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const { n, e } = this.look;
    const az = this.az;
    if (this.to) {
      const k = 1 - Math.exp(-dt * 7);
      this.look.n += (this.to.n - n) * k;
      this.look.e += (this.to.e - e) * k;
      if (Math.hypot(this.to.n - this.look.n, this.to.e - this.look.e) < 0.1)
        this.to = null;
    }
    if (!this.to && !this.press && !this.pinch && !this.held) {
      const near = this.lookAt(this.look.n, this.look.e);
      if (Math.hypot(near.n - this.look.n, near.e - this.look.e) > 0.2)
        this.to = near; // what stood out there has gone
    }
    const k = 1 - Math.exp(-dt * 11);
    const turn = this.bearing - az;
    this.az = Math.abs(turn) < 1e-3 ? this.bearing : az + turn * k;
    if (!this.pinch) {
      if (this.step >= this.steps.length) this.step = this.steps.length - 1; // the runway has gone
      const goal = this.off(this.step);
      const was = this.dist;
      const left = Math.log(goal / was);
      this.dist = Math.abs(left) < 1e-3 ? goal : was * Math.exp(left * k);
      if (this.anchor) {
        const [an, ae] = this.anchor;
        const by = this.dist / was;
        Object.assign(
          this.look,
          this.lookAt(
            an + (this.look.n - an) * by,
            ae + (this.look.e - ae) * by,
          ),
        );
        if (this.dist === goal) this.anchor = null;
      }
    }
    if (
      this.look.n !== n ||
      this.look.e !== e ||
      this.az !== az ||
      this.dist !== this.shown.dist
    )
      this.moving = 2;
    this.shown = { ...this.look, dist: this.dist };
  }

  /** The view is where it was going, and there is nothing in hand. */
  get still() {
    return (
      !this.to &&
      !this.press &&
      !this.pinch &&
      !this.held &&
      !this.moving &&
      this.az === this.bearing &&
      this.dist === this.off(this.step)
    );
  }
  /** The building off the ground, on its way to another place. */
  get lifted() {
    return this.held?.was?.id;
  }
  /** Once a frame while open. */
  tick(dt: number) {
    if ((this.said += dt) >= 3) this.sayBalance();
    if (this.moving > 0 && this.moving-- && this.held && this.mouse)
      this.aim(this.mouse.x, this.mouse.y);
    this.strength.value +=
      ((this.held ? 1 : 0.28) - this.strength.value) * (1 - Math.exp(-dt * 8));
    const h = this.held;
    const list = this.host.built();
    this.view.set(
      h?.was ? this.rules.with(h.b).filter((b) => b.id !== h.b.id) : list,
      h?.over ? { b: h.b, ok: !this.check() } : null,
    );
    const s = this.selected();
    const f = h?.over ? h.b : h ? null : s;
    const raise = this.pad.raise;
    const half = this.pad.half + 4;
    this.marks.position.y = -raise;
    this.cage.visible = !h && !!s;
    if (this.cage.visible) this.drawCage(s!);
    this.frame.visible = !!h?.over || (this.sel === PAD && !h);
    if (this.frame.visible) {
      const [n, e] = f && !inMiddle(f) ? plot(f) : [half, half];
      this.frame.position.set(f?.n ?? 0, 0.3, f?.e ?? 0);
      const w = Math.max(
        1,
        this.host.camera.position.distanceTo(
          this.frame.getWorldPosition(new THREE.Vector3()),
        ) * 0.0015,
      ); // about two pixels from far off
      this.frame.children.forEach((o, i) => {
        const s = i % 2 ? -1 : 1;
        if (i < 2) {
          o.position.z = s * e;
          o.scale.set(2 * n + w, 1, w);
        } else {
          o.position.x = s * n;
          o.scale.set(w, 1, 2 * e + w);
        }
      });
      this.frameColor.value.set(
        !h ? 0xffd23a : this.check() ? 0xff5f56 : 0x6be38f,
      );
    }
  }

  private drawCage(b: Built) {
    const box = boxesOf(b).reduce((all, x) => all.union(x), new THREE.Box3());
    box.min.y = 0.3; // it goes a little into the ground
    const lo = box.min.toArray();
    const hi = box.max.toArray();
    const mid = box.getCenter(new THREE.Vector3());
    const w =
      this.host.camera.position.distanceTo(
        this.marks.localToWorld(mid.clone()),
      ) * 0.001; // about two pixels
    this.cage.children.forEach((o, i) => {
      // Four edges along each axis, at the corners of the other two.
      const axis = i >> 2;
      const at = mid.toArray();
      const size: [number, number, number] = [w, w, w];
      size[axis] = hi[axis] - lo[axis] + w;
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      at[u] = i & 1 ? hi[u] : lo[u];
      at[v] = i & 2 ? hi[v] : lo[v];
      o.position.set(at[0], at[1], at[2]);
      o.scale.set(...size);
    });
  }

  // ---- The pointer -----------------------------------------------------------------------------------------
  private aimRay(x: number, y: number) {
    this.ray.setFromCamera(
      new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2),
      this.host.camera,
    );
    return this.ray.ray.applyMatrix4(this.marks.matrixWorld.clone().invert());
  }
  /** Metres north and east under the pointer. */
  private ground(x: number, y: number): [number, number] | null {
    const r = this.aimRay(x, y);
    if (r.direction.y > -1e-4) return null;
    const k = -r.origin.y / r.direction.y;
    return [r.origin.x + r.direction.x * k, r.origin.z + r.direction.z * k];
  }
  private hit(x: number, y: number): string | null {
    const r = this.aimRay(x, y);
    const p = new THREE.Vector3();
    let best: string | null = null;
    let bd = Infinity;
    const see = (id: string, box: THREE.Box3) => {
      if (r.intersectBox(box, p) && p.distanceTo(r.origin) < bd) {
        bd = p.distanceTo(r.origin);
        best = id;
      }
    };
    for (const b of this.host.built())
      for (const box of boxesOf(b)) see(inMiddle(b) ? PAD : b.id, box);
    const { half, raise } = this.pad;
    see(
      PAD,
      new THREE.Box3(
        new THREE.Vector3(-half - 4, -1, -half - 4),
        new THREE.Vector3(half + 4, raise, half + 4),
      ),
    );
    return best;
  }
  private overPanel(x: number, y: number) {
    return document.elementFromPoint(x, y) !== this.host.canvas;
  }
  private aim(x: number, y: number) {
    const h = this.held!;
    const g = this.overPanel(x, y) ? null : this.ground(x, y);
    h.over = !!g;
    if (g) {
      this.rules.aim(h.b, g[0] - h.grip[0], g[1] - h.grip[1], h.free);
    }
    this.handSay();
  }
  private move(e: PointerEvent) {
    if (!this.on) return;
    this.mouse =
      e.pointerType === "mouse" ? { x: e.clientX, y: e.clientY } : null;
    const f = this.fingers.get(e.pointerId);
    if (f) Object.assign(f, { x: e.clientX, y: e.clientY });
    if (this.pinch) {
      if (f) this.pinched(this.pinch);
      return;
    }
    const t = this.tile;
    const p = this.press;
    if (
      e.pointerId === t?.id &&
      Math.hypot(e.clientX - t.x, e.clientY - t.y) > 8
    ) {
      this.tile = null;
      this.tiled = true;
      this.letGo();
      this.take(t.kind, true);
    }
    if (e.pointerId === p?.id) {
      if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLIP) {
        p.moved = true;
        const b =
          p.mine && !this.held
            ? this.host.built().find((b) => b.id === p.hit)
            : null;
        const g = b && this.ground(p.x, p.y);
        if (b) this.lift(b, true, g ? [g[0] - b.n, g[1] - b.e] : [0, 0]);
      }
      if (p.moved && !p.mine) {
        const a = this.reach(p.x, p.y);
        const b = this.reach(e.clientX, e.clientY);
        if (a && b) {
          this.to = this.anchor = null;
          Object.assign(
            this.look,
            this.lookAt(this.look.n + a[0] - b[0], this.look.e + a[1] - b[1]),
          );
        }
        if (!this.held) this.host.canvas.style.cursor = "grabbing";
        p.x = e.clientX;
        p.y = e.clientY;
      }
    }
    if (this.held) this.aim(e.clientX, e.clientY);
    else if (e.pointerType === "mouse" && !p) {
      this.host.canvas.style.cursor = this.overPanel(e.clientX, e.clientY)
        ? ""
        : this.hit(e.clientX, e.clientY)
          ? "pointer"
          : "";
    }
  }
  private up(e: PointerEvent, off: boolean) {
    if (this.tile?.id === e.pointerId) this.tile = null;
    const finger = this.fingers.delete(e.pointerId);
    if (!this.on) return;
    if (this.pinch) {
      if (finger && this.fingers.size < 2) this.endPinch();
      return;
    }
    const p = this.press?.id === e.pointerId ? this.press : null;
    if (p) {
      this.press = null;
      if (p.moved && !this.held) this.host.canvas.style.cursor = "";
    }
    const h = this.held;
    if (h?.drag) {
      if (off) return this.letGo();
      this.aim(e.clientX, e.clientY);
      if (!h.over) return this.letGo();
      h.drag = false;
      if (!this.put() && h.was) this.letGo(); // back where it stood; a new one stays in hand
      return;
    }
    if (!p || off || p.moved || p.right) return;
    if (h) {
      this.aim(e.clientX, e.clientY);
      if (h.over) this.put();
    } else {
      // Twice on the same building turns it clockwise. Counted here: not every touch screen sends dblclick.
      const now = performance.now();
      const twice =
        !!p.hit &&
        p.hit !== PAD &&
        p.hit === this.tapped.hit &&
        now - this.tapped.at < 350;
      this.tapped = { hit: twice ? null : p.hit, at: now };
      this.select(p.hit);
      if (twice) this.rotate(-1);
    }
  }

  private get pad() {
    return padFor(this.host.built());
  }
  // ---- The level of the base ---------------------------------------------------------------------------------
  /** What kind needs before it can stand here (null: nothing). say: the player is told. */
  private early(kind: BuildingKind, say = false): string | null {
    const why = this.rules.early(kind);
    if (!why) return null;
    if (say) this.host.toast(`${nameOf(kind)}: ${why.toLowerCase()}`);
    return why;
  }
  private raise(work: Work) {
    this.letGo();
    const done = this.rules.raise(work);
    if ("why" in done) return this.host.toast(done.why);
    this.sel = null;
    audio.play("ed_attach", { bus: "ui" });
    this.draw();
    this.host.toast(done.say);
    if (done.hand) this.take(done.hand, false);
  }

  // ---- In hand ---------------------------------------------------------------------------------------------
  private take(kind: BuildingKind, drag: boolean) {
    this.sel = null;
    this.hold({
      b: this.rules.fresh(kind, this.turn),
      was: null,
      drag,
      over: false,
      grip: [0, 0],
    });
  }
  private lift(b: Built, drag: boolean, grip: [number, number]) {
    this.sel = b.id;
    this.hold({ b: { ...b }, was: b, drag, over: true, grip });
  }
  private hold(h: NonNullable<InfraTab["held"]>) {
    this.held = h;
    this.host.canvas.style.cursor = "grabbing";
    audio.play("ed_pick", { bus: "ui" });
    this.host.ui().classList.add("in-holding");
    this.handSay();
    this.draw();
  }
  private letGo() {
    if (!this.held) return;
    this.held = null;
    this.host.canvas.style.cursor = "";
    this.host.ui().classList.remove("in-holding");
    audio.play("ed_drop", { bus: "ui" });
    this.draw();
  }
  /** Half the longest runway, here or in hand, m (0: none): the view zooms further out for a long one. */
  private get strip() {
    const all = this.held
      ? [...this.host.built(), this.held.b]
      : this.host.built();
    return all.reduce(
      (most, b) => Math.max(most, runwayOf(b.kind)?.half ?? 0),
      0,
    );
  }
  /** Why the one in hand can't go where it is (null: it can). */
  private check() {
    return this.rules.check(this.held!.b);
  }
  private handSay() {
    const h = this.held;
    if (!h) return;
    const why = h.over ? this.check() : null;
    this.handBar.classList.toggle("bad", !!why);
    this.handBar.firstElementChild!.textContent =
      why ??
      (h.over
        ? document.body.classList.contains("touch")
          ? `${h.drag ? "Let go" : "Tap"} to place it`
          : `${h.drag ? "Let go" : "Click"} to place it · Q and E turn it`
        : `${nameOf(h.b.kind)}: pick a spot by the pad`);
  }
  private put(): boolean {
    const h = this.held!;
    const why = this.check();
    if (why) {
      this.host.toast(why);
      return false;
    }
    this.held = null;
    this.host.canvas.style.cursor = "";
    this.host.ui().classList.remove("in-holding");
    this.sel = inMiddle(h.b) ? PAD : h.b.id;
    const w = h.was;
    const placed = () => {
      audio.play("ed_attach", { bus: "ui" });
      this.draw();
    };
    if (w?.n !== h.b.n || w.e !== h.b.e || w.turn !== h.b.turn)
      this.rules.place(h.b, !w, placed, (why) => this.host.toast(why));
    else placed();
    this.draw();
    return true;
  }
  private change(list: Built[]) {
    this.rules.change(list);
    this.draw();
  }

  // ---- What stands --------------------------------------------------------------------------------------------
  private selected() {
    return this.rules.find(this.sel);
  }
  private select(id: string | null) {
    this.sel = id;
    this.draw();
  }
  private goTo(id: string) {
    const b = this.host.built().find((x) => x.id === id);
    this.to = b ? { n: b.n, e: b.e } : { n: 0, e: 0 };
    this.anchor = null;
  }
  private rotate(by: number) {
    const turned = (b: Built) => (b.turn + by + 4) % 4;
    if (this.held) {
      this.held.b.turn = this.turn = turned(this.held.b);
      this.held.grip = [0, 0];
      this.held.free = true;
      return this.handSay();
    }
    const s = this.selected();
    if (!s) return;
    const b = { ...s, turn: turned(s) };
    const why = this.rules.cant(b);
    if (why) return this.host.toast(why);
    this.change(this.rules.with(b));
  }
  private shoved = { at: -Infinity, steps: 0 };
  /** Move what is in hand or selected a cell along the grid. It is seen cornerwise: up goes up and to the right, right goes down and to the right. */
  private shove(up: number, right: number) {
    const [c, s] = [Math.cos(this.bearing), Math.sin(this.bearing)];
    const k = CELL * Math.SQRT1_2;
    // What is up the screen, (-c, -s), and to the right, (s, -c), north and east: each an eighth of a turn round.
    const n = Math.round(((s - c) * up + (s + c) * right) * k);
    const e = Math.round(((-c - s) * up + (s - c) * right) * k);
    const h = this.held;
    if (h) {
      h.grip = [h.grip[0] - n, h.grip[1] - e];
      if (this.mouse) this.aim(this.mouse.x, this.mouse.y);
      return;
    }
    const b = this.selected();
    if (!b) return;
    const to = { ...b, n: b.n + n, e: b.e + e };
    const why = this.rules.cant(to);
    if (why) return this.host.toast(why);
    this.change(this.rules.with(to));
    // A run of presses is one step to undo.
    const now = performance.now();
    if (
      now - this.shoved.at < 1000 &&
      this.rules.steps === this.shoved.steps + 1
    )
      this.rules.join();
    this.shoved = { at: now, steps: this.rules.steps };
  }
  private doors() {
    const s = this.selected();
    if (!s || !buildingOf(s.kind).doors || this.held) return;
    this.rules.doors(s);
    this.draw();
  }
  private remove() {
    const s =
      this.sel === PAD ? this.host.built().find(inMiddle) : this.selected();
    if (!s) return;
    const why = this.rules.remove(s);
    if (why) return this.host.toast(why);
    this.sel = null;
    this.draw();
    this.host.toast(
      `${nameOf(s.kind)} removed${this.host.material() ? `, ${fmtKg(weighs(s.kind))} of material back` : ""}. ⌘Z brings it back`,
    );
  }
  private undo() {
    if (this.rules.undo()) this.draw();
  }
  /** What a key asks for; false: nothing here. */
  private does(id: ActionId | null, e: KeyboardEvent): boolean {
    const once = (f: () => void) => {
      if (!e.repeat) f();
    };
    switch (id) {
      case "siteTurn": // seen from above, less is clockwise
        once(() => this.rotate(e.shiftKey ? -1 : 1));
        break;
      case "siteTurnBack":
        once(() => this.rotate(-1));
        break;
      case "siteDoors":
        this.doors();
        break;
      case "siteViewLeft":
        once(() => this.turnView(-1));
        break;
      case "siteViewRight":
        once(() => this.turnView(1));
        break;
      case "siteUp":
        this.shove(1, 0);
        break;
      case "siteDown":
        this.shove(-1, 0);
        break;
      case "siteRight":
        this.shove(0, 1);
        break;
      case "siteLeft":
        this.shove(0, -1);
        break;
      case "siteNear":
        this.zoom(-1);
        break;
      case "siteFar":
        this.zoom(1);
        break;
      case "lookLeft":
        this.nudge(-1, 0);
        break;
      case "lookRight":
        this.nudge(1, 0);
        break;
      case "lookUp":
        this.nudge(0, 1);
        break;
      case "lookDown":
        this.nudge(0, -1);
        break;
      case "siteRemove":
        if (this.held) this.letGo();
        else this.remove();
        break;
      case "siteFocus":
        this.goTo(this.sel ?? PAD);
        break;
      default:
        return false;
    }
    return true;
  }
  key(e: KeyboardEvent) {
    if (e.code === "Escape") {
      if (this.held) this.letGo();
      else if (this.sel) this.select(null);
      else this.host.leave();
    } else if (e.code === "KeyZ" && (e.metaKey || e.ctrlKey)) {
      if (!this.held) this.undo();
    } else if (e.metaKey || e.ctrlKey || e.altKey) return;
    else if (!this.does(actionOf(e, "base", "look"), e)) return;
    e.preventDefault();
  }

  // ---- The panel -------------------------------------------------------------------------------------------------
  /** The balance and what holds the selected building back: written into their places alone, so the panel stays as it is scrolled. */
  private sayBalance() {
    this.said = 0;
    const at = this.root.querySelector(".in-bal");
    if (!at) return;
    const b = this.host.balance();
    const works = this.host.built().some((x) => {
      const k = buildingOf(x.kind);
      return [k.works, k.use, k.homes, k.tank, k.power].some(Boolean);
    });
    const ships =
      !!b && b.ships.homes + b.ships.material + b.ships.propellant > 0;
    at.innerHTML = b && (works || ships) ? balanceHtml(b) : "";
    const s = this.sel === PAD ? null : this.selected();
    const note = this.root.querySelector(".in-work");
    if (note) note.textContent = b && s ? holding(b, buildingOf(s.kind)) : "";
  }
  draw() {
    this.viewSay(); // a runway lets it zoom further out
    const list = this.host.built();
    const s = this.selected();
    const h = this.held;
    const row = (id: string, name: string, note: string) =>
      `<button data-in="sel" data-id="${safeText(id)}" class="${this.sel === id ? "on" : ""}"><span>${name}</span><i>${note}</i></button>`;
    const dist = (b: Built) =>
      `${Math.round(Math.hypot(b.n, b.e))} m ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(Math.atan2(b.e, b.n) / (Math.PI / 4) + 8) % 8]}`;
    const at = this.host.base();
    const base = at ? upgradesHtml(at) : "";
    const mat = this.host.material();
    const kinds = at ? KINDS.filter((k) => !buildingOf(k).core) : FREE;
    const locked = (k: BuildingKind) => this.early(k);
    const about = [
      "A slab with a stand on it, and a pole for the lines.",
      "A steel deck with ramps, stairs, a flame trench and a service tower.",
      "Deck, ramps, stairs, flame trench and service tower.",
      buildingOf("heavypad").about,
      buildingOf("ringpad").about,
    ][this.pad.level];
    const heavy = list.find(inMiddle);
    const card =
      this.sel === PAD
        ? `<div class="in-card"><b>${heavy ? nameOf(heavy.kind) : "Launch pad"}</b>${about}${heavy ? '<div class="in-acts"><button data-in="move">Move</button><button data-in="remove" class="del">Remove</button></div>' : ""}</div>`
        : s
          ? `<div class="in-card"><b>${safeText(nameOf(s.kind))}</b>${safeText(buildingOf(s.kind).about)}<div class="in-work"></div><div class="in-acts"><button data-in="move">Move</button><button data-in="turn" title="Q, E">Turn</button>${buildingOf(s.kind).doors ? `<button data-in="doors" title="O">${s.open ? "Shut" : "Open"} doors</button>` : ""}${buildingOf(s.kind).core ? "" : '<button data-in="remove" class="del">Remove</button>'}</div></div>`
          : "";
    this.root.innerHTML = `${base}${mat ? `<div class="cr-hd in-mat"><b>Material</b><span>${fmtKg(mat.left)}</span></div>` : ""}<div class="in-bal"></div><div class="cr-hd"><b>Buildings</b><span>Drag onto the ground</span></div>
      <div class="in-tiles">${kinds.map((k) => `<button class="part${h && !h.was && h.b.kind === k ? " on" : ""}${locked(k) ? " late" : ""}" data-in="tile" data-kind="${safeText(k)}" title="${safeText(buildingOf(k).about)}"><span class="pt-img"><img alt="" draggable="false" data-thumb="${safeText(k)}"></span><b>${safeText(nameOf(k))}</b>${locked(k) ? `<i>${locked(k)}</i>` : mat ? `<i class="ok">${fmtKg(weighs(k))}</i>` : ""}</button>`).join("")}</div>
      <div class="cr-hd"><b>At this site</b></div>
      <div class="in-list">${row(PAD, heavy ? nameOf(heavy.kind) : "Launch pad", "Fixed")}${list
        .filter((b) => !inMiddle(b))
        .map((b) => row(b.id, safeText(nameOf(b.kind)), dist(b)))
        .join("")}</div>${card}
      <div class="in-help">Drag a building to move it. Drag the ground to slide the view${document.body.classList.contains("touch") ? ", pinch to zoom, twist two fingers to turn it." : ", scroll to zoom, A and D to turn it."}</div>`;
    this.sayBalance();
    const next = at ? upgradesSay(at) : [];
    if (next.length) {
      const i = info("base-level", "upgrading a base", next);
      this.root.querySelector(".in-base")!.append(i.button);
      this.root.querySelector(".in-raise")!.before(i.box);
    }
    if (mat) {
      const i = info("base-material", "building away from home", [
        "Buildings on another world take material. Ships bring it in crates: land by the base and unload them from their menu. A ship left there can be taken apart for half its weight.",
        "An engineer has to be at the base to put something up. Moving and removing need nobody, and what is removed gives all of its material back.",
      ]);
      const hd = this.root.querySelector(".in-mat")!;
      hd.append(i.button);
      hd.after(i.box);
    }
    for (const img of this.root.querySelectorAll<HTMLImageElement>(
      "[data-thumb]",
    )) {
      const kind = img.dataset.thumb as BuildingKind;
      haveBuilding(kind)
        .then(() =>
          modelThumb(`base:${kind}`, () => buildBuilding(kind, false, 1)),
        )
        .then(
          (u) => {
            img.src = u;
            img.closest(".part")?.classList.add("ready");
          },
          () => {
            /* the name will do */
          },
        );
    }
  }

  // ---- Marks on the ground ----------------------------------------------------------------------------------------
  /** The level ground lights up as a grid out to where building ends (the inner ring: the pad's own level ground), and a frame goes round what is picked. */
  private makeMarks() {
    const m = fxMaterial(
      new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
      "over",
    );
    const p = vec2(positionLocal.x, positionLocal.z);
    const R = OUT;
    const own = LEVEL - 4;
    const lines = (step: number, w: number) => {
      const q = p.div(step);
      const d = q.sub(q.round()).abs();
      const a = fwidth(q);
      return max(
        smoothstep(a.x.mul(w), float(0), d.x),
        smoothstep(a.y.mul(w), float(0), d.y),
      );
    };
    const r = length(p);
    const ring = (at: number) =>
      smoothstep(float(1.6), float(0.6), r.sub(at).abs());
    const rim = ring(R - 1).max(ring(own - 1).mul(0.5));
    m.colorNode = uniform(new THREE.Color(0x8fd0ff));
    m.opacityNode = min(
      lines(CELL, 1.2)
        .mul(0.13)
        .add(lines(CELL * 5, 1.5).mul(0.22))
        .add(0.05)
        .mul(smoothstep(R, R - 2, r))
        .add(rim.mul(0.6))
        .mul(this.strength),
      0.9,
    );
    const disc = new THREE.Mesh(
      new THREE.RingGeometry(0.1, R + 1, 96, 1).rotateX(-Math.PI / 2),
      m,
    );
    disc.position.y = 0.12;
    const fm = fxMaterial(
      new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
      "over",
    );
    fm.colorNode = strongNode(this.frameColor);
    fm.opacityNode = float(0.85);
    // Four strips, stretched round the plot in tick().
    for (let i = 0; i < 4; i++)
      this.frame.add(
        new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), fm),
      );
    const edge = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 12; i++) this.cage.add(new THREE.Mesh(edge, fm));
    this.marks.add(disc, this.frame, this.cage);
    this.marks.visible = this.frame.visible = this.cage.visible = false;
    toFx(this.marks);
    this.view.group.add(this.marks);
  }
}
