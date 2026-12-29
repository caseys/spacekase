import * as THREE from "three/webgpu";
import { cabinSmoke, type CabinHeat } from "./cabinHeat";
import { shaking } from "./tremor";
import { ArrowTurn, dragged } from "../ui/keys";
import { mightSee, type Room } from "./hidden";
import type { Firing } from "./gasHaze";
import { innerHatch, swingInner } from "./podPeek";
import { Comings } from "./cabinComings";
import type { SimEvent } from "../sim/protocol";
import { crewMember } from "../crew/roster";
import type { CCrew } from "../vessel/craft";
import { speechOf } from "./speech";
import { CrewModel, type Mood } from "./crewModel";
import { freeObjects } from "./free";
import { cabinFittings, cabinGlazing } from "./cabinFittings";
import {
  CockpitPanel,
  DETENTS,
  type Act,
  type Readings,
  type Slide,
} from "./cockpitPanel";
import { warnings, type PageId, type View } from "./cockpitPages";
import { blinks } from "../ui/voiceHints";
import type { Look } from "./formula";
import { Fitted, standing } from "./fitted";
import { cornersAt, cutLathe } from "./partmesh";
import { doorSpan, type FairingDoor } from "../vessel/craft";
import { panelRods } from "./panelRods";
import {
  BARE,
  BOARDS,
  TOP_CUT,
  Consoles,
  hatchSign,
  SWINGERS,
  type Gear,
  type Swung,
} from "./consoles";
import type { Vec3 } from "../sim/vec";
import { pilotAt, seated, seatsOf } from "./seatLegs";
import { DockCamera } from "./dockCamera";
import { smoothedOnly } from "./sky";
import { antialias } from "../quality";
import { ShadowNode } from "./crewShadow";
import { indoorLightList, indoors } from "./sharedLights";
import { Casters } from "./lampPool";
import {
  CAST_LAYER,
  castTogether,
  mergeSome,
  onlyCasts,
  seesCasts,
} from "./merge";
import { controlStick } from "./stick";
import {
  holdControls,
  reachOf,
  standStick,
  stickGrip,
  stickTop,
  type Pull,
} from "./vrHold";
import type { Aim } from "./vrPanel";
import { CAPSULES, GROOVE_COLOR, type Capsule } from "./capsuleSpec";
import { shellOf } from "./interiors";
import { Nearer } from "./nearer";
import {
  cabinOf,
  isOpen,
  isShut,
  shellMeshes,
  type Cabin,
  type OpenCabin,
} from "./openCabin";
import { dialsFirst } from "./gauges";
import { partDef } from "../vessel/catalog";
import { HeadLook } from "./headLook";
import { radioAt, radioReadings } from "../audio/radio";
import { glitchDeck } from "./glitchDeck";
import { anyFault, glitch } from "./glitch";
import { LOST_BLUE, lost } from "./lostTint";

/**
 * The inside view: the cabin is its own scene in capsule-part metres, drawn by
 * its own camera into its own target, and laid over the finished outside picture by the sky pass.
 * The world camera takes the same local pose, turned and placed by the capsule's matrix. Windows
 * are real holes: nothing is drawn there, so the outside shows.
 */

/** A payload fairing round the capsule, in capsule axes: its axis at (x, z), from height y, radius r, straight for h then the nose. */
export interface Shroud {
  x: number;
  y: number;
  z: number;
  r: number;
  h: number;
  nose: number;
  /** Open in its side (the capsule's axes). */ door?: FairingDoor;
}

/** A layer no camera renders: our own capsule goes on it while the world is drawn from inside. */
const HIDDEN_LAYER = 29;
/** On their backs: head toward −Z (the hatch side), facing the nose. */
const LYING = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0, 1, 0),
  ),
);
const GRIP = new THREE.Vector3(0, -0.05, 0.02);

function paint(
  color: number,
  roughness = 0.75,
  side: THREE.Side = THREE.FrontSide,
) {
  const m = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.1,
    side,
  });
  m.shadowSide = THREE.DoubleSide; // the shell shades the cabin from whichever side the sun is
  return m;
}

/** How far the cabin's fill leans to the sky's colour. */
const SKY_TINT = 0.25;

export class Cockpit {
  /** Inside view chosen (it stays chosen while the map is open over it). */
  on = false;
  /** The couch we look out from: 0 is the pilot's. */
  seat = 0;
  private mine = 0;
  /** Look out from another couch: the next one round, or the one named. False: there is only one. */
  moveTo(seat = (this.seat + 1) % this.spec.seats.length): boolean {
    if (seat === this.seat || !(seat in this.spec.seats)) return false;
    this.seat = seat;
    this.look.sit(seat);
    this.look.reset();
    return true;
  }
  get seats() {
    return this.spec.seats.length;
  }
  /** Somebody else in the cabin was clicked. */
  onPerson: ((id: string) => void) | null = null;
  /** A switch or key on the panel was pressed. lever: one that flips, not a key. */
  onAct: ((a: Act, lever?: boolean) => void) | null = null;
  /** The throttle beside the panel was moved, 0..1. */
  onThrottle: ((f: number) => void) | null = null;
  /** The flaps' lever was moved over a step, down or up, from so far out (0..1). */
  onFlaps: ((down: boolean, from: number) => void) | null = null;
  /** The attitude ball is dragged, from one direction (world) to another, as on the flat one. */
  onBall:
    ((from: Vec3, to: Vec3, phase: "start" | "move" | "end") => void) | null =
    null;
  private near = new Nearer([0, 0, 0], []);
  private panel!: CockpitPanel;
  private consoles!: Consoles;
  /** How the screens that swing were left: kept while the cabin is made anew. */
  private readonly swung: Swung = new Map();
  /** [yaw, pitch] of each of them (SWINGERS), degrees: what others aboard are told, and what they tell. */
  get swings(): number[] {
    return SWINGERS.flatMap((id) => this.swung.get(id) ?? [0, 0]);
  }
  set swings(a: unknown) {
    if (!Array.isArray(a) || a.length !== 2 * SWINGERS.length) return;
    if (!a.every((v) => Number.isFinite(v) && Math.abs(v) <= 90)) return;
    SWINGERS.forEach((id, i) => this.swung.set(id, [a[2 * i], a[2 * i + 1]]));
  }
  /** A screen is being dragged round; and the last turn that was looked at. */
  private swinging = false;
  private turnSeen = 0;
  /** A camera for each screen: they may show different ones. */
  private readonly cams: DockCamera[];
  /** What each of them looked at last. */
  private readonly viewed: (View | null)[] = [];
  /** The page on each screen, left and right: kept when another cabin is furnished. */
  private readonly pages: PageId[] = [
    "MAP",
    "ENVIRON",
    /* the navigator's */ "SCAN",
    "ORBIT",
    /* the engineer's */ "STAGES",
    "STORES",
  ];
  /** What was on a screen before a key called up a page there. */
  private readonly before = new Map<number, PageId>();
  /** A page on the left screen (0) or the right, and back to what was there. */
  call(page: PageId, side: 0 | 1) {
    const i = this.left + side;
    const on = this.pages[i] === page;
    if (!on) this.before.set(i, this.pages[i]);
    this.panel.go(i, on ? (this.before.get(i) ?? "FLIGHT") : page);
  }
  /** The left one of the screens in front of whoever we are. */
  private get left() {
    return this.panel.has(2 * this.seat) ? 2 * this.seat : 0;
  }
  /** Whether a screen is on this page. */
  shows(page: PageId) {
    return this.pages[this.left] === page || this.pages[this.left + 1] === page;
  }
  /** The screen or board leaned in to. */
  private nearTo: number | string = -1;
  /** The crew hatch from this side, swung as far as the one on the hull. */
  door?: THREE.Object3D;
  hatch(open: number) {
    swingInner(this.door, open);
    this.ajar = open > 0;
  }
  /** Its hatch is open: there is more to see the world through than the windows. */
  ajar = false;
  /** Its walls hide the world but for the windows; null: an open one. */
  get walls(): Room | null {
    const C = this.spec;
    if (isOpen(C)) return null;
    if (this.known?.of !== C)
      this.known = {
        of: C,
        windows: C.windowLoops(),
        wide: C.hullR,
        tall: C.L,
        eyes: C.seats.map((x) => new THREE.Vector3(x, C.eye[1], C.eye[2])),
      };
    return this.known;
  }
  /** By thruster: where it was in the cabin's axes when last looked at, and whether its gas might be seen from in here. */
  private readonly jets = new WeakMap<
    THREE.Vector3,
    { of: Room; at: THREE.Vector3; out: THREE.Vector3; seen: boolean }
  >();
  /**
   * Of the thrusters firing, those whose gas the crew might see through a window, wherever their heads are. Each is worked out
   * once, and again when it or the cabin has moved on the ship. to: from the ship's axes to the cabin's.
   */
  gasSeen(firing: readonly Firing[], to: THREE.Matrix4) {
    const of = this.walls;
    if (!of || this.ajar) return firing;
    return firing.filter((j) => {
      const at = j.at.clone().applyMatrix4(to);
      const out = j.out.clone().transformDirection(to);
      const was = this.jets.get(j.at);
      if (
        was?.of === of &&
        was.at.distanceTo(at) < 0.05 &&
        was.out.dot(out) > 0.99
      )
        return was.seen;
      const seen = mightSee(
        of,
        [0, 1, 2].map((far) => ({
          mid: at.clone().addScaledVector(out, far),
          r: 0.4 + 0.3 * far,
        })),
      );
      this.jets.set(j.at, { of, at, out, seen });
      return seen;
    });
  }
  private known: (Room & { of: Cabin }) | null = null;
  /** The capsule the cabin is built for. */
  spec: Cabin = CAPSULES["pod.capsule"];
  /** The open part it was built round: its own meshes are the shell. */
  private shell: THREE.Object3D | null = null;
  /** It is the part as it is drawn outside, not a room of its own. */
  private borrowed = false;
  readonly look = new HeadLook(this.spec);
  /** Everything built to that capsule's shape; thrown away when another kind is sat in. */
  private readonly cabin = new THREE.Group();
  /** The cabin, premultiplied over a clear background: the sky pass lays it over the world. */
  readonly target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType });
  readonly scene = new THREE.Scene();
  /** Where it is looked from without a headset. */
  readonly camera = new THREE.PerspectiveCamera(75, 1, 0.02, 10);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 0);
  private readonly fill = new THREE.HemisphereLight(0xdfe6f2, 0x8a8078, 0.05);
  /**
   * The same fill for a cabin that stands in the world (a headset, and figures seen in it): in no scene, as a child's
   * place would be taken for its up.
   */
  private readonly roomFill = this.fill.clone();
  private readonly solids: THREE.Object3D[] = [];
  /** Those of them that are drawn together: not in the scene, in capsule axes. */
  private apart: THREE.Object3D[] = [];
  private readonly ray = new THREE.Raycaster();
  private hidden: THREE.Object3D | null = null;
  private glazing!: ReturnType<typeof cabinGlazing>;
  /** The cabin's own light, on the lights switch. */
  private readonly lamp = new THREE.SpotLight(0xffd9a8, 0, 5, 1.5, 0.6, 1);
  /** Tiny accent lights under the windows, on the same switch. */
  private readonly small: THREE.SpotLight[] = [];
  private readonly smallLens = new THREE.MeshBasicMaterial({ color: 0x3a3d42 });
  private readonly fire: THREE.PointLight[] = [];
  private readonly lens = new THREE.MeshBasicMaterial({ color: 0x3a3d42 });
  /** The inside of a payload fairing around us: drawn with the cabin, as the sun can't get in. */
  private shroud: THREE.Mesh | null = null;
  private shroudKey = "";

  /** live: whether drags and the wheel on the view are the pilot's (inside, in flight, no map). */
  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    el: HTMLElement,
    live: () => boolean,
  ) {
    smoothedOnly(renderer, this.target, true);
    this.cams = [new DockCamera(), new DockCamera()];
    this.scene.add(this.smoke.group);
    this.sun.castShadow = true;
    this.sun.shadow.autoUpdate = false; // (shade)
    seesCasts(this.sun);
    Object.assign(this.sun.shadow, { shadowNode: new ShadowNode(this.sun) });
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.radius = 2;
    this.sun.shadow.normalBias = 0.012;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.cabin, this.sun, this.sun.target, this.fill);
    indoorLightList.push(this.roomFill, this.lamp);
    this.build();
    const pts = new Map<number, { x: number; y: number }>();
    let span = 0;
    /** A finger on the throttle or the flaps' lever, how far from the handle's middle it took hold, and what it moves. */
    let slide: { id: number; off: number; on: Slide; pull: Pull } | null = null;
    let throttle = 0;
    const push = (f: number) => {
      f = f < 0.03 ? 0 : f > 0.97 ? 1 : f;
      if (f !== throttle || Math.abs(f - this.throttle) > 0.05)
        this.onThrottle?.((throttle = f));
    };
    /** What on the panel is under the pointer. */
    const panelAt = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      this.ray.setFromCamera(
        new THREE.Vector2(
          ((e.clientX - b.left) / b.width) * 2 - 1,
          1 - ((e.clientY - b.top) / b.height) * 2,
        ),
        this.camera,
      );
      return this.on ? this.fitted.hit(this.ray)?.on : undefined;
    };
    /** A finger on the ball. */
    let roll: {
      id: number;
      move: (r: THREE.Raycaster, phase?: "end") => void;
    } | null = null;
    const spanNow = () => {
      const [a, b] = [...pts.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    /** A screen that swings, under the pointer with nothing in front of it. */
    const swingAt = (e: { clientX: number; clientY: number }) => {
      panelAt(e as PointerEvent); // for the ray
      if (!this.on || !this.fitted.on) return null;
      const t = this.consoles.take(this.ray);
      const front = t && this.fitted.hit(this.ray);
      return t && !(front && front.far < t.far - 0.03) ? t : null;
    };
    /** The one being dragged; and a finger resting on one, which takes it if it stays. */
    let swing: { id: number; move: (r: THREE.Raycaster) => void } | null = null;
    let rest = 0;
    const take = (id: number, move: (r: THREE.Raycaster) => void) => {
      swing = { id, move };
      this.swinging = true;
      el.setPointerCapture(id);
    };
    // Alt over one shows that it can be taken, also when the key goes down under a mouse that is still.
    let mouse = { clientX: -1, clientY: -1 };
    const hover = (alt: boolean) => {
      if (swing || pts.size || slide || roll) return;
      const c = !live()
        ? ""
        : alt && swingAt(mouse)
          ? "grab"
          : panelAt(mouse as PointerEvent)
            ? "pointer"
            : "";
      if (c !== el.style.cursor) el.style.cursor = c;
    };
    for (const type of ["keydown", "keyup"] as const)
      addEventListener(type, (e) => {
        if ((e as KeyboardEvent).key === "Alt") hover(type === "keydown");
      });
    // Double click or tap: look straight ahead again.
    let press = { x: 0, y: 0, t: 0 };
    let tap = { x: 0, y: 0, t: -1e9 };
    el.addEventListener("pointerdown", (e) => {
      clearTimeout(rest);
      if (!live() || pts.size >= 2 || swing) return;
      if (
        e.altKey &&
        e.button === 0 &&
        !pts.size &&
        e.pointerType !== "touch"
      ) {
        const t = swingAt(e);
        if (t) {
          el.style.cursor = "grabbing";
          return take(e.pointerId, t.move);
        }
      }
      const held = e.button === 0 && !pts.size ? panelAt(e)?.on : undefined;
      if (held === "ball") {
        const move = this.rolls(this.ray);
        if (move) {
          roll = { id: e.pointerId, move };
          el.setPointerCapture(e.pointerId);
          return;
        }
      }
      if (held === "throttle" || held === "flaps") {
        const on = held === "flaps" ? this.panel.flaps : this.panel.lever;
        const at = on.along(this.ray);
        if (at === null) return;
        throttle = this.throttle;
        const was = held === "flaps" ? this.flaps : throttle;
        const off = Math.abs(at - was) < on.share(0.0156) ? at - was : 0;
        const pull = held === "flaps" ? this.pullFlaps() : { to: push };
        slide = { id: e.pointerId, off, on, pull };
        pull.to(at - off);
        el.setPointerCapture(e.pointerId);
        return;
      }
      press = { x: e.clientX, y: e.clientY, t: pts.size ? -1e9 : e.timeStamp };
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) span = spanNow();
      el.setPointerCapture(e.pointerId);
      const t = e.pointerType === "touch" && pts.size === 1 ? swingAt(e) : null;
      if (t)
        rest = window.setTimeout(() => {
          if (pts.size === 1 && pts.delete(e.pointerId))
            take(e.pointerId, t.move);
        }, 400);
    });
    const up = (e: PointerEvent) => {
      clearTimeout(rest);
      if (swing?.id === e.pointerId) {
        swing = null;
        this.swinging = false;
        el.style.cursor = "";
        return;
      }
      if (slide?.id === e.pointerId) {
        slide.pull.drop?.();
        slide = null;
        return;
      }
      if (roll?.id === e.pointerId) {
        panelAt(e);
        roll.move(this.ray, "end");
        roll = null;
        return;
      }
      if (!pts.delete(e.pointerId) || e.type !== "pointerup" || !live()) return;
      const sx = e.clientX - press.x;
      const sy = e.clientY - press.y;
      if (
        e.pointerType === "touch" &&
        this.look.near &&
        press.t > 0 &&
        Math.hypot(sx, sy) > 40
      ) {
        return Math.abs(sx) > Math.abs(sy)
          ? this.beside(-Math.sign(sx), 0)
          : this.beside(0, Math.sign(sy));
      }
      if (
        e.timeStamp - press.t > 250 ||
        Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10
      )
        return;
      const on = panelAt(e);
      if (on?.on === "live") return on.press(this.onAct);
      if (on?.on === "board") return this.lean(on.board);
      if (on?.on === "deck") {
        // Too small for a finger from the seat: closer first.
        if (
          e.pointerType === "touch" &&
          !(this.look.near && this.nearTo === on.board)
        )
          return this.lean(on.board);
        const act = this.consoles.press(on.i);
        if (act) this.onAct?.(act);
        return;
      }
      if (on) {
        // A page's rows too: only the list of pages has tiles big enough.
        if (
          on.on === "screen" &&
          e.pointerType === "touch" &&
          !this.panel.lists(on.side) &&
          !(this.look.near && this.nearTo === on.side)
        ) {
          return this.lean(on.side);
        }
        const act = this.panel.press(on);
        if (act !== "look") {
          if (act) this.onAct?.(act, on.on === "switch");
        } else if (on.on === "screen") this.lean(on.side);
        return;
      }
      if (this.look.near) return this.look.sitBack();
      for (const [id, m] of this.people) {
        if (
          m.group.visible &&
          !m.self &&
          this.ray.intersectObject(m.group, true).length
        )
          return this.onPerson?.(id);
      }
      if (
        e.timeStamp - tap.t < 400 &&
        Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 40
      ) {
        this.look.reset();
        tap.t = -1e9;
      } else tap = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse")
        mouse = { clientX: e.clientX, clientY: e.clientY };
      if (swing?.id === e.pointerId) {
        if (live()) {
          panelAt(e); // for the ray
          swing.move(this.ray);
        }
        return;
      }
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10)
        clearTimeout(rest);
      if (slide?.id === e.pointerId) {
        if (!live()) return;
        panelAt(e); // for the ray
        const at = slide.on.along(this.ray);
        if (at !== null) slide.pull.to(at - slide.off);
        return;
      }
      if (roll?.id === e.pointerId) {
        if (live()) {
          panelAt(e);
          roll.move(this.ray);
        }
        return;
      }
      const p = pts.get(e.pointerId);
      if (!p && e.pointerType === "mouse") hover(e.altKey);
      if (!p || !live()) return;
      if (
        this.look.near &&
        pts.size === 1 &&
        e.timeStamp - press.t < 250 &&
        Math.hypot(e.clientX - press.x, e.clientY - press.y) <= 10
      ) {
        return; // a tap that wobbles isn't looking away
      }
      if (this.look.near && pts.size === 1 && e.pointerType === "touch") return; // a swipe, to the next board
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pts.size === 2) {
        const s = spanNow();
        if (span > 0 && s > 0) this.look.zoom(span / s);
        span = s;
        return;
      }
      // Drag the view like a picture: right turns the head left, down looks up. Slower zoomed in.
      const k = ((this.look.fov * Math.PI) / 180 / el.clientHeight) * 1.4;
      const [tx, ty] = dragged(e, dx, dy);
      this.look.turn(tx * k, ty * k);
    });
    el.addEventListener(
      "wheel",
      (e) => {
        if (!live()) return;
        e.preventDefault();
        this.look.zoom(Math.exp(e.deltaY * 0.001));
      },
      { passive: false },
    );
  }

  private readonly arrows = new ArrowTurn();
  /** One frame of the arrow keys held: the pilot looks that way. */
  steer(keys: ReadonlySet<string>, dt: number) {
    if (this.arrows.step(keys, dt))
      this.look.turn(this.arrows.x, this.arrows.y);
  }

  /** Our instruments, and those the cabin brings. */
  private readonly fitted = new Fitted(() => this.panel, this.look);
  /** Look closely at a screen, or sit back from it. */
  private lean(to: number | string) {
    if (this.look.near && this.nearTo === to) return this.look.sitBack();
    this.nearTo = to;
    this.frame();
  }
  private frame() {
    const v = this.viewOf(this.nearTo);
    if (v) this.look.lean(v.at, v.up, v.w, v.h);
  }
  private viewOf(id: number | string) {
    if (typeof id === "string") return this.consoles.view(id);
    const { at, on, w, h } = this.panel.view(id);
    return {
      at: on.localToWorld(at),
      up: new THREE.Vector3(0, 1, 0).transformDirection(on.matrixWorld),
      w,
      h,
    };
  }
  /** Leaning in: go to the next screen or board that way (right, up), if there is one. */
  private beside(right: number, up: number) {
    const seen = (id: number | string) =>
      this.viewOf(id)!
        .at.applyMatrix4(this.camera.matrixWorldInverse)
        .normalize();
    const here = seen(this.nearTo);
    let best: number | string | null = null;
    let least = Infinity;
    for (const id of [
      ...new Set([0, 1, this.left, this.left + 1]),
      ...this.consoles.ids().filter((x) => !x.startsWith("seat")),
    ]) {
      if (id === this.nearTo) continue;
      const p = seen(id).sub(here);
      const along = p.x * right + p.y * up;
      const off = Math.abs(p.x * up - p.y * right);
      if (along > 0.05 && along + 2 * off < least) {
        least = along + 2 * off;
        best = id;
      }
    }
    if (best !== null) this.lean(best);
  }

  /** Furnish the cabin for this capsule part (nothing to do if it is already). */
  use(part: string | null | undefined, mesh: THREE.Object3D | null = null) {
    const spec = part ? cabinOf(partDef(part)) : undefined;
    const shell =
      spec && isOpen(spec) ? shellOf(partDef(part!), spec, mesh) : null;
    if (
      !spec ||
      (spec === this.spec && shell === this.shell) ||
      (isOpen(spec) && !shell)
    )
      return;
    this.spec = spec;
    this.shell = shell;
    this.borrowed = !!shell && shell === mesh;
    this.consoles.dispose();
    this.cabin.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.shared) return;
      m.geometry.dispose();
      for (const mat of [m.material].flat()) {
        (mat as THREE.MeshBasicMaterial).map?.dispose();
        mat.dispose();
      }
    });
    for (const o of this.apart) (o as THREE.Mesh).geometry.dispose();
    this.apart = [];
    this.cabin.clear();
    this.solids.length = this.small.length = this.fire.length = 0;
    this.smoke.reset();
    dialsFirst(this.pages, spec);
    this.build();
    this.seat = this.mine = 0;
    this.look.use(spec);
  }

  private build() {
    this.near = new Nearer(this.spec.eye, []);
    this.fitted.renew(this.cabin, this.shell);
    if (isOpen(this.spec)) this.buildOpen(this.spec);
    else this.buildCapsule(this.spec);
    // Drawn as few pieces; a ray still meets them one by one, where they stood.
    this.apart = mergeSome(this.cabin, this.solids);
    castTogether(this.cabin);
    for (const o of this.apart) o.updateMatrixWorld(true);
  }
  private solid(o: THREE.Mesh, on: THREE.Object3D = this.cabin) {
    o.castShadow = o.receiveShadow = true;
    on.add(o);
    this.solids.push(o);
    return o;
  }
  private buildCapsule(C: Capsule) {
    const {
      hullR,
      notchFloor,
      collarGeometry,
      frameGeometry,
      hullGeometry,
      ribGeometry,
      rimGeometry,
    } = C;
    const skin = paint(0xd4d6da, 0.45);
    const lining = paint(0x8d9096, 0.85, THREE.BackSide);
    const trim = paint(0x2a2b2e, 0.6);
    const add = (o: THREE.Mesh) => this.solid(o);
    const hull = hullGeometry();
    add(new THREE.Mesh(hull, [skin, paint(GROOVE_COLOR, 0.45)])); // the groove, seen through the window
    add(new THREE.Mesh(hull, lining)); // the walls around the pilot
    add(new THREE.Mesh(collarGeometry(), trim));
    // The top of the docking tunnel: the nose hatch and its grab ring.
    add(
      new THREE.Mesh(
        new THREE.CircleGeometry(C.nose, 32)
          .rotateX(Math.PI / 2)
          .translate(0, C.L, 0),
        skin,
      ),
    );
    for (const [r, t] of [
      [0.27, 0.018],
      [0.1, 0.012],
    ]) {
      add(
        new THREE.Mesh(
          new THREE.TorusGeometry(r, t, 8, 40)
            .rotateX(Math.PI / 2)
            .translate(0, C.L - 0.02, 0),
          trim,
        ),
      );
    }
    const deck = 0.1 * C.L;
    add(
      new THREE.Mesh(
        new THREE.CircleGeometry(hullR(deck) + 0.01, 64) // (into the wall: no crack between them)
          .rotateX(-Math.PI / 2)
          .translate(0, deck, 0),
        trim,
      ),
    );
    for (const g of [frameGeometry(), rimGeometry(), ribGeometry()])
      add(new THREE.Mesh(g, trim));

    // Directions as the pilot lies: overhead is −Z, down is +Z. The one light that fills the cabin is a
    // dome overhead, between the hatch and the top edge of the front window.
    const domeY = (C.hatch.y + C.hatch.hh + C.pane.y0) / 2;
    const domeZ = -hullR(domeY);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.04, 16, 8).scale(1.5, 0.6, 0.5),
      this.lens,
    );
    dome.position.set(0, domeY, domeZ + 0.012);
    this.lamp.position.set(0, domeY, domeZ + 0.05); // shining down and a little ahead, so it doesn't burn out the wall it is on
    this.lamp.target.position.set(0, domeY + 0.25, 0.4);
    this.cabin.add(this.lamp, this.lamp.target, dome);
    // Tiny lights under each window, washing down the wall: two under each port, two under the front pane.
    const { pane, side, eye } = C;
    const desk = new THREE.Vector3(
      0,
      eye[1] + 0.36,
      eye[2] + (C.seats.length > 1 ? 0.38 : 0.41),
    ); // where the instrument panel is
    const small = (at: THREE.Vector3[], to: THREE.Vector3, shown = true) => {
      for (const p of shown ? at : []) {
        const hood = new THREE.Mesh(
          new THREE.CylinderGeometry(0.014, 0.017, 0.014, 16).rotateX(
            Math.PI / 2,
          ),
          trim,
        );
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.009, 12, 8),
          this.smallLens,
        );
        hood.position.copy(p);
        hood.lookAt(0, p.y, 0); // out from the wall
        bulb.position
          .copy(p)
          .add(new THREE.Vector3(0, 0, 0.007).applyQuaternion(hood.quaternion));
        this.cabin.add(hood, bulb);
      }
      const spot = new THREE.SpotLight(0xffc98a, 0, 1.2, 0.75, 0.9, 1.5);
      for (const p of at) spot.position.addScaledVector(p, 1 / at.length);
      spot.position.x *= 0.88; // off the wall, to wash along it
      spot.position.z += 0.04;
      spot.target.position.copy(to);
      this.cabin.add(spot, spot.target);
      this.small.push(spot);
    };
    for (const k of [-1, 1]) {
      const a = side.a + side.w0 + 0.09;
      const mid = (side.y0 + side.y1) / 2;
      const at = (y: number, ang: number, inset: number) =>
        new THREE.Vector3(
          k * (hullR(y) - inset) * Math.sin(ang),
          y,
          -(hullR(y) - inset) * Math.cos(ang),
        );
      small(
        [at(mid - 0.08, a, 0.025), at(mid + 0.08, a, 0.025)],
        at(mid, a + 0.5, 0),
      );
    }
    const fy = pane.y1 + 0.03;
    small(
      [-pane.w0 * 0.42, pane.w0 * 0.42].map(
        (x) => new THREE.Vector3(x, fy, -notchFloor(fy) + 0.025),
      ),
      new THREE.Vector3(0, desk.y, desk.z + 0.05),
      C.seats.length > 1,
    ); // (a small cabin's boards leave them no room: only their light)

    // The panel is its own block (instruments: cockpitPanel.ts); couches and the rest: cabinFittings.ts.
    const metal = paint(0x8a9099, 0.5);
    const panel = this.instruments(
      desk,
      trim,
      metal,
      C.seats.length > 1 ? "wide" : "one",
    );
    const { rest, mount } = cabinFittings(
      C,
      seatsOf(C).map(([x, y, z], i) => ({
        x,
        y,
        z,
        pedestal: i === 0 || C.seats.length > 1,
      })),
      panel,
      trim,
      metal,
    );
    for (const m of rest) add(m);
    for (const m of mount) this.solid(m, this.fitted.ours);
    this.glazing = cabinGlazing(C);
    this.cabin.add(this.glazing);
    this.door = innerHatch(C, trim, metal, skin);
    this.cabin.add(this.door);

    // Re-entry light, just inside each window.
    const fy0 = pane.y0 + 0.11;
    const mid = (side.y0 + side.y1) / 2 - 0.005;
    const r = hullR(mid) - 0.1;
    for (const [x, y, z] of [
      [0, fy0, -notchFloor(fy0) + 0.025],
      ...[-1, 1].map((k) => [
        k * r * Math.sin(side.a),
        mid,
        -r * Math.cos(side.a),
      ]),
    ]) {
      const l = new THREE.PointLight(0xff7a35, 0, 2.5, 1.6);
      l.position.set(x, y, z);
      this.cabin.add(l);
      this.fire.push(l);
    }

    this.sunlit(Math.max(1.5, C.R + 0.4));
  }
  /** The main panel, below the window, and the boards that go with it. */
  private instruments(
    desk: THREE.Vector3,
    trim: THREE.Material,
    metal: THREE.Material,
    boards: keyof typeof BOARDS,
  ) {
    const { eye, hullR } = this.spec;
    // Its front is 1.6 mm behind the printed face (consoles.ts): closer, the two flicker through each other in a headset.
    // Its top comes down to where the strip stands on it (consoles.ts).
    const cut = boards === "one" || boards === "plane" ? TOP_CUT : 0;
    const block = new THREE.BoxGeometry(0.46, 0.34 - cut, 0.0335).translate(
      0,
      -cut / 2,
      0.00075,
    );
    const panel = this.solid(
      new THREE.Mesh(block, paint(0x565c66, 0.6)),
      this.fitted.ours,
    );
    panel.position.copy(desk);
    this.near.panel(panel);
    panel.rotation.x = -0.85;
    this.panel = new CockpitPanel(
      trim,
      metal,
      this.pages,
      this.cams.map((c) => c.target.texture),
      boards === "seat",
      boards === "wide",
    );
    panel.add(this.panel.group);
    // A phone has less memory, and fewer dots to show it with.
    const sharp = Math.min(screen.width, screen.height) < 600 ? 1250 : 2400;
    // The sign at the edge of the crew hatch, overhead, goes out by it.
    const C = isOpen(this.spec) ? null : this.spec;
    const edge = C ? C.hatch.y + C.hatch.hh + 0.06 : 0;
    let own = this.panel.hits.length;
    let kit: Consoles["kit"] | undefined;
    this.board = () => {
      if (kit) this.consoles.handOver(trim, metal);
      this.consoles = new Consoles(
        [
          ...BOARDS[boards]({ ...this.gear, seats: this.spec.seats.length }),
          ...(C && this.gear.eva
            ? [
                hatchSign(
                  this.gear.eva,
                  hullR(edge) + eye[2] - 0.05,
                  edge - eye[1],
                ),
              ]
            : []),
        ],
        eye,
        panel,
        trim,
        metal,
        sharp,
        hullR,
        kit ?? this.swung,
      );
      kit = this.consoles.kit;
      this.panel.hits.splice(own, Infinity, ...this.consoles.hits);
      this.fitted.ours.add(this.consoles.group);
      this.near.stand(this.consoles.group);
      if (this.lit === false) indoors(this.consoles.group);
    };
    this.panel.lever.group.visible = this.gear.throttle;
    this.board();
    for (let i = 1; i < this.spec.seats.length; i++) {
      const board = this.consoles.place(`seat${i}`);
      const on = new THREE.Group();
      if (!board) continue;
      on.position
        .copy(board.position)
        .add(new THREE.Vector3(0, 0, 0.0155).applyQuaternion(board.quaternion));
      on.quaternion.copy(board.quaternion);
      this.fitted.ours.add(on);
      this.panel.station(
        on,
        this.pages,
        this.cams.map((c) => c.target.texture),
        trim,
        metal,
      );
    }
    // The boards' last, as they are made anew.
    const { hits } = this.panel;
    const theirs = new Set(this.consoles.hits);
    hits.splice(0, Infinity, ...hits.filter((x) => !theirs.has(x)), ...theirs);
    own = hits.length - theirs.size;
    return panel;
  }
  /** Make the boards, again if the ship has other things now. */
  private board!: () => void;
  private gear: Gear = BARE;
  private gearKey = "";
  /** Nothing is on a board that does nothing on this ship: staged away, its switch goes too. */
  equip(gear: Gear) {
    const key = JSON.stringify(gear);
    if (key === this.gearKey) return;
    this.gearKey = key;
    this.gear = gear;
    this.panel.lever.group.visible = gear.throttle;
    this.board();
    this.consoles.group.updateMatrixWorld(true);
    if (this.look.near && typeof this.nearTo === "string") {
      if (this.consoles.view(this.nearTo)) this.frame();
      else this.look.sitBack();
    }
  }
  private sunlit(span: number) {
    Object.assign(this.sun.shadow.camera, {
      left: -span,
      right: span,
      top: span,
      bottom: -span,
      near: 0.5,
      far: 6,
    });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.needsUpdate = true;
    this.sun.target.position.set(0, this.spec.eye[1] + 0.05, 0);
    this.scene.updateMatrixWorld(true);
    this.lit = null;
  }
  /** A cockpit in a fuselage, or a seat in the open: the part as it is, with the instruments put in. */
  private buildOpen(C: OpenCabin) {
    const trim = paint(0x2a2b2e, 0.6);
    const metal = paint(0x8a9099, 0.5);
    const { eye } = C;
    const seat = C.open === "seat";
    const part = this.shell!;
    this.fitted.live?.stands(this.scene, C.turn);
    for (const { own, words } of shellMeshes(part, C.turn))
      if (words) this.cabin.add(own);
      else this.solid(own);
    const desk = new THREE.Vector3(0, eye[1] + 0.36, eye[2] + 0.41);
    const room = C.open === "pod" || C.open === "cab"; // a room round the seats, that brings its own
    if (room) this.near = new Nearer(eye, this.solids);
    const panel = this.instruments(desk, trim, metal, seat ? "seat" : "plane");
    if (!room)
      this.solid(
        new THREE.Mesh(panelRods(panel, eye, seat), metal),
        this.fitted.ours,
      );
    if (!seat && !room)
      this.solid(
        new THREE.Mesh(
          new THREE.BoxGeometry(0.36, 0.34, 0.2).translate(0, 0.66, 0.06),
          trim,
        ),
      ); // a cushion, for an eye that high
    // One small lamp, over the shoulder.
    this.lamp.position.set(0.12, eye[1] - 0.05, eye[2] - 0.1);
    this.lamp.target.position.copy(desk);
    this.cabin.add(this.lamp, this.lamp.target);
    this.glazing = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicNodeMaterial({ visible: false }),
    );
    const l = new THREE.PointLight(0xff7a35, 0, 2.5, 1.6);
    l.position.set(0, eye[1] + 0.5, eye[2] - 0.3);
    this.cabin.add(l);
    this.fire.push(l);
    this.sunlit(1.5);
  }
  /** Where the cabin's axes are in the world: a seat may face any way on its part. */
  private readonly at = new THREE.Matrix4();
  /** An open cabin's axes seen from its part's, for instruments that go by where the pilot faces; null in a capsule. */
  get turned(): [number, number, number, number] | null {
    return isOpen(this.spec)
      ? new THREE.Quaternion().setFromRotationMatrix(this.spec.turn).toArray()
      : null;
  }
  stand(part: THREE.Object3D) {
    this.at.copy(part.matrixWorld);
    if (isOpen(this.spec)) this.at.multiply(this.spec.turn);
    return this.at;
  }

  /** The middle of the cabin that stands at this part, in the world, and how far from there its farthest corner is. */
  room(part: THREE.Object3D) {
    const C = this.spec;
    const open = isOpen(C);
    part.updateWorldMatrix(true, false);
    return {
      mid: new THREE.Vector3(0, open ? C.eye[1] : C.L / 2, 0).applyMatrix4(
        this.stand(part),
      ),
      half: open ? 1.8 : Math.hypot(C.L / 2, C.R) + 0.15,
      // (the part itself round the seats, as a rover's cab is, is the ship outside too: it keeps the sun)
      shut: isShut(C) && !this.borrowed,
    };
  }

  // ---- In VR: the cabin stands in the world itself ---------------------------------------------------
  /** Whether its own lights are lit, as last set (null: new ones were made). */
  private lit: boolean | null = null;
  /**
   * Put the cabin where the capsule is, in the world's own scene: two eyes can't have it laid over a finished picture.
   * The sun lights it there, and its own fill and lamp, which nothing outside knows of (indoors). world null: back out of it.
   * stays: it keeps the light of there, as it is drawn nowhere else (in a headset): its shaders are built while it is out.
   */
  inWorld(world: THREE.Scene | null, capsule?: THREE.Object3D, stays = false) {
    const { scene } = this;
    if (world ? this.lit !== false : this.lit === false && !stays) {
      this.lit = !world;
      indoors(scene, !!world);
      scene.traverse((o) => {
        if ((o as THREE.Light).isLight) o.visible = !world;
      });
    }
    if (!world) {
      if (scene.parent) {
        scene.removeFromParent();
        scene.matrixAutoUpdate = true;
        scene.updateMatrixWorld(true);
      }
      return;
    }
    if (scene.parent !== world) {
      world.add(scene);
      scene.matrixAutoUpdate = false;
    }
    scene.matrix.copy(this.stand(capsule!));
    scene.updateMatrixWorld(true);
  }
  /** The boards of its instruments, with how far across and up they are: each in the cabin's axes, its face to its −Z. */
  get boards() {
    return this.fitted.on ? this.consoles.boardsIn(this.scene) : [];
  }
  /** Where the head is when the pilot sits still, and which way is ahead, in capsule axes. */
  get seatedAt() {
    return { pos: this.look.pos, quat: this.look.ahead };
  }
  /** Take hold of the ball where a ray points: what to call as it moves. Nothing turns until it does. */
  private rolls(ray: THREE.Raycaster) {
    const axes = this.panel.ballAxes;
    const from = this.panel.onBall(ray, axes);
    if (!from) return null;
    let going = false;
    let to = from;
    return (r: THREE.Raycaster | null, end?: "end") => {
      to = (r && this.panel.onBall(r, axes)) ?? to;
      if (!going) {
        if (from[0] * to[0] + from[1] * to[1] + from[2] * to[2] > 0.9995)
          return;
        going = true;
        this.onBall?.(from, from, "start");
      }
      this.onBall?.(from, to, end ?? "move");
    };
  }
  /** Take hold of the flaps' lever: it goes over a step once it is nearer the next, a little past half way; let go, to the nearest. */
  private pullFlaps(): Pull {
    let at = this.flaps;
    let want = at;
    const go = (over: number) => {
      for (;;) {
        const down = want > at;
        const next = down
          ? DETENTS.find((f) => f > at)
          : [...DETENTS].reverse().find((f) => f < at);
        if (
          next === undefined ||
          Math.abs(want - at) <= Math.abs(next - at) * over
        )
          return;
        this.onFlaps?.(down, at);
        at = next;
      }
    };
    return {
      to: (f) => {
        want = f;
        go(0.6);
      },
      drop: () => go(0.5),
    };
  }
  /** For a controller: what on the panel it points at. */
  point(ray: THREE.Raycaster): Aim | null {
    const h = this.fitted.hit(ray);
    if (!h) return null;
    const { on } = h;
    if (on.on === "live")
      return { far: h.far, press: () => on.press(this.onAct) };
    const push = (r: THREE.Raycaster) => {
      const at = this.panel.lever.along(r);
      if (at !== null) this.onThrottle?.(at < 0.03 ? 0 : at > 0.97 ? 1 : at);
    };
    if (h.on.on === "throttle")
      return { far: h.far, press: () => push(ray), drag: push };
    if (h.on.on === "flaps") {
      let pull: Pull | null = null;
      const drag = (r: THREE.Raycaster) => {
        const at = this.panel.flaps.along(r);
        if (at !== null) pull?.to(at);
      };
      return {
        far: h.far,
        press: () => {
          pull = this.pullFlaps();
          drag(ray);
        },
        drag,
        drop: () => pull?.drop?.(),
      };
    }
    if (h.on.on === "ball") {
      let move: ReturnType<Cockpit["rolls"]> = null;
      return {
        far: h.far,
        press: () => {
          move = this.rolls(ray);
        },
        drag: (r) => move?.(r),
        drop: () => move?.(null, "end"),
      };
    }
    if (on.on === "board") return { far: h.far, press: () => {} };
    if (on.on === "deck") {
      return {
        far: h.far,
        press: () => {
          const act = this.consoles.press(on.i);
          if (act) this.onAct?.(act);
        },
      };
    }
    return {
      far: h.far,
      press: () => {
        const act = this.panel.press(on);
        if (act && act !== "look") this.onAct?.(act, on.on === "switch");
      },
    };
  }

  // ---- The crew in their couches --------------------------------------------------------------------
  private readonly people = new Map<string, CrewModel>();
  private readonly comings = new Comings();
  /** When the crew last became another ship's (ms). */
  private crewSince = -Infinity;
  /** The middle of the crew hatch and the way out of it, in here; null: this cabin has none to go by. */
  private hatchWay() {
    if (!this.door || isOpen(this.spec)) return null;
    const box = new THREE.Box3().setFromObject(this.door.children[0]); // (its frame and leaf)
    if (box.isEmpty()) return null;
    // (in the middle of the opening, in the wall: the door may stand open inward)
    const wall = this.scene.worldToLocal(box.min.clone()).z;
    const at = new THREE.Vector3(0, this.spec.hatch.y, wall);
    return { at, out: new THREE.Vector3(0, 0, -1) };
  }
  private readonly stick = controlStick();
  private readonly lever = new THREE.Group();
  /** The cabin's air is out, or going: everyone in it keeps their helmet on. */
  set helmets(on: boolean) {
    for (const m of this.people.values()) m.helmetOn = on;
  }
  /** Everyone who might sit in here this flight, and the couch one looks out from on coming in. */
  setCrew(ids: string[], mine = 0) {
    if (mine !== this.mine) this.moveTo(mine);
    this.mine = mine;
    // Somebody more than before, and nobody less: they have beamed aboard. (Everybody else: another ship.)
    const were = [...this.people.keys()];
    const now = performance.now();
    if (!were.every((id) => ids.includes(id))) {
      if (!ids.every((id) => this.people.has(id))) {
        this.comings.noBeams();
        this.crewSince = now;
      }
      // (one comes into a ship of theirs oneself: who else rides in it was there already)
    } else if (were.length && now - this.crewSince > 5000)
      for (const id of ids) if (!this.people.has(id)) this.comings.beamIn(id);
    for (const m of this.people.values()) {
      freeObjects(m.group);
      m.dispose();
    }
    this.people.clear();
    this.comings.reset();
    for (const id of ids) {
      const c = crewMember(id);
      if (!c) continue;
      const m = new CrewModel(c, "live");
      m.apart();
      m.helmetOn = m.packOn = false;
      m.group.quaternion.copy(LYING);
      m.group.visible = false;
      this.people.set(id, m);
      this.scene.add(m.group);
      if (this.lit === false) indoors(m.group); // (in the world already)
    }
    if (!this.lever.children.length) {
      this.scene.add(this.stick);
      const dark = new THREE.MeshStandardMaterial({
        color: 0x2a2b2e,
        roughness: 0.6,
      });
      const red = new THREE.MeshStandardMaterial({
        color: 0xc4482e,
        roughness: 0.5,
      });
      this.lever.add(
        new THREE.Mesh(
          new THREE.CylinderGeometry(0.014, 0.018, 0.1, 8).translate(
            0,
            0.02,
            0,
          ),
          red,
        ),
        new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.05, 0.1).translate(0, -0.05, 0),
          dark,
        ),
      );
      this.scene.add(this.lever);
    }
  }
  /**
   * Somebody beams into their couch, seen from in here: the couch is empty, the shimmer stands over it, and they
   * are in it. who: their id, or the number of the couch (whoever is in it is the one). For a picture of it too.
   */
  beamIn(who: string | number) {
    this.comings.beamIn(who);
  }
  /**
   * Pose whoever is aboard. The pilot's own head is left out (the eye is inside it): looking down shows
   * their chest, legs, and hands on the stick and throttle, which move with the controls.
   */
  pilot(
    dt: number,
    aboard: CCrew[],
    cabin: number,
    c: { pitch: number; yaw: number; roll: number; throttle: number },
    mood: Mood,
  ) {
    let flown = false;
    const seats = seatsOf(this.spec);
    const { eye } = this.spec;
    const hatch = this.hatchWay();
    for (const [id, m] of this.people) {
      const at = aboard.find((a) => a.id === id && a.part === cabin);
      const seat = at && seats[at.seat];
      const me = !!at && at.seat === this.seat;
      // Somebody else on their way out or in, through the hatch.
      const p = this.comings.step(
        id,
        seat && !me ? new THREE.Vector3(...seat) : null,
        dt,
        LYING,
        me ? null : hatch,
        mood,
      );
      if (p) {
        m.group.visible = true;
        m.group.position.copy(p.pos);
        m.group.quaternion.copy(p.quat);
        m.group.scale.setScalar(m.who.size);
        m.self = false;
        m.pose(dt, { ...p.pose, speech: speechOf(id, dt) });
        continue;
      }
      m.group.visible = !!seat;
      if (!at || !seat) continue;
      const pilot = at.seat === 0;
      const s = m.who.size;
      // Beaming in, and not there yet: posed all the same (nothing of them shows), so that they sit as they should when they are.
      const beaming =
        !me &&
        !this.comings.beamed(
          id,
          at.seat,
          { at: new THREE.Vector3(...seat), lying: LYING, size: s },
          this.scene,
          m.group,
        );
      // The pilot's eyes go where the view is; the others lie against their couches.
      // (in a fuselage they sit lower than the eye would have it: their arms are clear of the boards)
      if (me) {
        m.group.position.set(...pilotAt(this.spec, at.seat, s));
      } else m.group.position.set(...seat);
      m.group.quaternion.copy(LYING);
      m.group.scale.setScalar(s);
      m.self = me;
      // (lying: their own ahead is up here, and their +X is ours)
      const look = me
        ? undefined
        : Math.atan2(eye[0] + this.spec.seats[this.seat] - seat[0], 0.12);
      m.pose(dt, {
        move: "sit",
        speed: 0,
        mood,
        facing: look,
        ...seated(this.spec, this.spec.seats[at.seat], m.group.position.y),
        stick: pilot ? [c.pitch, c.yaw, c.roll] : undefined,
        throttle: pilot ? c.throttle : 0,
        speech: speechOf(id, dt),
      });
      if (pilot && !beaming) {
        flown = true;
        const l = m.handAt(0);
        standStick(this.stick, { pos: m.heldAt(), quat: this.look.ahead }, c);
        this.lever.position.copy(l).add(GRIP);
      }
    }
    this.comings.settle();
    if (this.worn) standStick(this.stick, reachOf(this.seatedAt), c, 1.35);
    this.stick.visible = flown || this.worn;
    this.lever.visible = flown && !this.worn;
    if (this.worn)
      for (const m of this.people.values()) if (m.self) m.group.visible = false;
  }

  /** The player is in here in VR: their body is another one (vrAvatar.ts), and the stick is where their own hand reaches it. */
  worn = false;
  /** Whose seat is looked from. */
  get sitter() {
    return [...this.people.values()].find((m) => m.self)?.who;
  }
  /** What a hand (world) can take hold of near it. */
  grab(hand: THREE.Matrix4) {
    return holdControls(hand, {
      panel: this.fitted.seen,
      stick: this.stick.visible ? () => stickTop(this.stick) : null,
      grip: () => stickGrip(this.stick),
      seat: () => this.seatWorld(),
      board: this.fitted.on ? this.consoles.reach(hand) : null,
      throttle: this.throttle,
      setThrottle: (f) => this.onThrottle?.(f),
      flaps: this.flaps,
      pullFlaps: () => this.pullFlaps(),
      roll: (ray) => this.rolls(ray),
    });
  }
  /** Whoever sits there: their eyes, and their right, up and back, world. */
  private seatWorld() {
    const { pos, quat } = this.seatedAt;
    return new THREE.Matrix4()
      .compose(pos, quat, new THREE.Vector3(1, 1, 1))
      .premultiply(this.scene.matrixWorld);
  }

  private throttle = 0;
  private flaps = 0;
  private gearT = 0;
  private frames = 0;
  readings(dt: number, r: Readings, look: Look) {
    this.throttle = r.throttle;
    this.flaps = r.flaps ?? 0;
    if (!this.fitted.update(dt, r, look)) return;
    this.panel.seat = this.seat;
    if ((this.gearT -= dt) <= 0) {
      this.gearT = 0.5;
      this.equip(r.gear());
    }
    // The flying numbers: the boards' in one frame, the panel's in the next, where there is one between.
    const at = this.frames++ % r.every;
    this.panel.update(dt, r, at === 1 % r.every);
    if (at === 0 && !r.dead && !anyFault(r.faults))
      this.consoles.flies(r.flown);
    this.consoles.update(
      dt,
      () => {
        const d = r.deck();
        const radio = radioReadings();
        Object.assign(d.num, radio.num);
        Object.assign(d.lit, warnings(r), radio.lit);
        if (r.landShort) d.lit.FUEL = blinks();
        glitchDeck(d, r.faults, performance.now() / 1000, r.blink);
        return d;
      },
      r.dead,
    );
    // Leaned in to a board that has been turned: look at it where it is now, once it is let go.
    if (this.consoles.turned !== this.turnSeen && !this.swinging) {
      this.turnSeen = this.consoles.turned;
      if (this.look.near && typeof this.nearTo === "string") this.frame();
    }
    const radio = this.consoles.place("mission");
    if (radio) radioAt(this.inScene(radio, this.radioAt));
  }
  private readonly radioAt = new THREE.Vector3();
  /** Where the panel is, for the ear of one who sits at it; null: there is no cabin yet. */
  panelPlace(out: THREE.Vector3) {
    return this.panel ? this.inScene(this.panel.group, out) : null;
  }
  /** Where the capsule stood when the eyes were last put in it. */
  private readonly stood = new THREE.Matrix4();
  /** Of something in the cabin: its place in the scene, also while the cabin is drawn apart from it. */
  private inScene(of: THREE.Object3D, out: THREE.Vector3) {
    of.getWorldPosition(out);
    return this.scene.parent ? out : out.applyMatrix4(this.stood);
  }

  // ---- What the pilot feels ------------------------------------------------------------------------
  private readonly sway = new THREE.Vector3();
  private readonly swayV = new THREE.Vector3();
  private readonly nod = new THREE.Quaternion();
  private feltT = 0;
  private glow = 0;
  private quake = 0;
  /** What happens to the ship, as it is felt in here. still: it stands on the ground. */
  felt(e: SimEvent, still: boolean) {
    if (e.type === "stage" && e.detaches) this.jolt(1.3, 1);
    else if (e.type === "ignition" && !still) this.jolt(0.3, 0.45);
    else if (e.type === "clampRelease") this.jolt(0.4);
    else if (e.type === "touchdown")
      this.jolt(Math.min(1.4, 0.2 + e.speed / 7));
    else if (e.type === "tornOff") this.knock(0.6);
    else if (e.type === "split") this.knock(1.4);
  }
  private hardest = { at: -Infinity, k: 0 };
  /** Something gave way. k 1.4 is the hardest there is. Several at once count as the hardest of them. */
  private knock(k: number) {
    const now = performance.now();
    const had = now - this.hardest.at < 200 ? this.hardest.k : 0;
    if (k <= had) return;
    this.hardest = { at: now, k };
    this.jolt(k - had, Math.min(1, k * 0.8));
  }
  private flash = 0;
  /** How badly its lamps flicker: 0 not at all (glitch.ts levels). */
  flicker: 0 | 1 | 2 | 3 = 0;
  /** What the heat outside does in here (cabinHeat.ts). */
  heat: Readonly<CabinHeat> | null = null;
  private readonly smoke = cabinSmoke();
  /** The smoke of that heat. up: the way it rises; air false: none to carry it. time: s of the ship's clock. */
  smokeFrame(
    time: number,
    up: THREE.Vector3,
    air: boolean,
    few: boolean,
    lit: boolean,
  ) {
    this.smoke.frame({
      heat: air && !isOpen(this.spec) ? this.heat : null,
      time,
      up,
      eye: this.look.pos,
      gaze: new THREE.Vector3(0, 0, -1).applyQuaternion(this.look.ahead),
      panels: this.boards.map((b) =>
        new THREE.Vector3().setFromMatrixPosition(b.at),
      ),
      seams: () => this.seams(),
      few,
      lit,
    });
  }
  /** Where smoke can come out of: the frames of the windows, and the corners and edges of the boards. */
  private seams(): [THREE.Vector3[], THREE.Vector3[]] {
    const frames: THREE.Vector3[] = [];
    const panes = this.glazing.geometry.getAttribute("position");
    if (panes) {
      const back = this.scene.matrixWorld
        .clone()
        .invert()
        .multiply(this.glazing.matrixWorld);
      for (let i = 0; i < panes.count; i++)
        frames.push(
          new THREE.Vector3().fromBufferAttribute(panes, i).applyMatrix4(back),
        );
    }
    const edges = this.boards.flatMap(({ at, w, h }) =>
      [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
        [0, 1],
        [-1, 0],
        [1, 0],
      ].map(([x, y]) =>
        new THREE.Vector3((x * w) / 2, (y * h) / 2, 0).applyMatrix4(at),
      ),
    );
    return [frames, edges];
  }
  /** Something blew up close by: a knock, and its light in the windows. k 0..1 (tremor.ts blastStrength). */
  blast(k: number) {
    this.knock(1.4 * k);
    this.flash = Math.max(this.flash, k);
  }
  /** A knock: staging, touchdown. k 1 is a hard one. rattle 0..1: how hard the whole cabin shakes after it, for a second or so. */
  private jolt(k: number, rattle = 0) {
    if (shaking() === "off") return;
    this.quake = Math.max(this.quake, rattle);
    this.swayV.add(
      new THREE.Vector3(
        (Math.random() - 0.5) * 0.3,
        -0.5,
        (Math.random() - 0.5) * 0.3,
      ).multiplyScalar(k),
    );
  }
  /**
   * g: felt acceleration in capsule axes, in g. buzz: how hard the cabin shakes, 0..1. fire: re-entry glow, 0..1.
   * The body lags behind the cabin on a spring, and everything loose quivers.
   */
  feel(dt: number, g: THREE.Vector3, buzz: number, fire: number) {
    this.feltT += dt;
    this.look.step(dt);
    const g0 = g.length();
    this.glow += (fire - this.glow) * Math.min(1, dt * 3);
    this.flash *= Math.exp(-dt * 6);
    if (shaking() === "off") {
      this.quake = 0;
      for (const v of [this.sway, this.swayV, this.shiver]) v.set(0, 0, 0);
      this.nod.identity();
      return;
    }
    if (isOpen(this.spec))
      g.transformDirection(
        this.back.copy(this.spec.turn).invert(),
      ).multiplyScalar(g0);
    const to = g.clone().multiplyScalar(-0.0075).clampLength(0, 0.04);
    for (let left = Math.min(dt, 0.1); left > 1e-4; left -= 0.01) {
      const h = Math.min(0.01, left);
      this.swayV
        .addScaledVector(to.clone().sub(this.sway), 110 * h)
        .multiplyScalar(Math.max(0, 1 - 9 * h));
      this.sway.addScaledVector(this.swayV, h);
    }
    this.sway.clampLength(0, 0.06 + 0.04 * this.quake);
    this.quake *= Math.exp(-dt * 2.4);
    if (this.quake < 0.01) this.quake = 0;
    const t = this.feltT;
    const n = (a: number, b: number, p: number) =>
      (Math.sin(t * a + p) + Math.sin(t * b + p * 2.3)) / 2;
    const s = (buzz + 3.2 * this.quake) * 0.007;
    const heave = this.quake * 0.022; // slower than the buzz: the whole ship wallows
    this.shiver
      .set(n(71, 113, 0), n(83, 127, 1.1), n(97, 59, 2.4))
      .multiplyScalar(s);
    this.shiver.y += n(23, 37, 0.9) * heave;
    this.nod.setFromEuler(
      new THREE.Euler(
        n(61, 101, 0.6) * s * 1.6 + this.sway.z * 0.5 + n(19, 31, 0.4) * heave,
        n(53, 89, 1.9) * s * 1.2,
        n(47, 79, 2.8) * s * 1.6 + this.sway.x * 0.5 + n(17, 29, 2.2) * heave,
      ),
    );
    for (const m of this.people.values())
      if (!m.self) m.group.position.addScaledVector(this.sway, 0.5);
  }
  private readonly back = new THREE.Matrix4();
  private readonly shiver = new THREE.Vector3();

  private readonly q = new THREE.Quaternion();
  private readonly sunLocal = new THREE.Vector3(0, 1, 0);

  /** The fairing's inner face round the capsule, or none. */
  private setShroud(f: Shroud | null) {
    const key = f ? [f.x, f.y, f.z, f.r, f.h, f.nose, !!f.door].join() : "";
    if (key === this.shroudKey) return;
    this.shroudKey = key;
    // One mesh, kept: a new one each time is held on to by its material, and one freed has its shader built anew.
    if (this.shroud) this.shroud.visible = !!f;
    if (!f) return;
    const pts = [new THREE.Vector2(f.r, 0), new THREE.Vector2(f.r, f.h)];
    for (let i = 1; i <= 16; i++) {
      pts.push(
        new THREE.Vector2(
          Math.max(0.001, f.r * Math.sqrt(1 - (i / 16) ** 2)),
          f.h + (f.nose * i) / 16,
        ),
      );
    }
    const { door } = f;
    // (begun at the side away from the door, so that the door is in the middle of it)
    const [a, b] = door ? doorSpan(door, f.r) : [0, 0];
    const from = (a + b) / 2 - Math.PI;
    const [y0, y1] = door ? [door.y0 - f.y, door.y1 - f.y] : [0, 0];
    const shape = door
      ? cutLathe(cornersAt(pts, f.r, [y0, y1]), 48, from, 2 * Math.PI, {
          at: [a, b],
          y0,
          y1,
        }).skin
      : new THREE.LatheGeometry(pts, 48);
    if (this.shroud) {
      this.shroud.geometry.dispose();
      this.shroud.geometry = shape;
    } else {
      this.shroud = new THREE.Mesh(shape, this.shroudMat);
      this.scene.add(this.shroud);
    }
    this.shroud.position.set(f.x, f.y, f.z);
  }
  private readonly shroudMat = new THREE.MeshStandardMaterial({
    color: 0x9a9c9e,
    roughness: 0.8,
    side: THREE.DoubleSide,
  });

  /**
   * Put the world camera at the pilot's eye in the capsule, pair the cabin camera with it, and light
   * the cabin with the world's sun turned into capsule axes. The capsule's matrices must be current.
   */
  place(
    world: THREE.PerspectiveCamera,
    capsule: THREE.Object3D,
    sunDir: THREE.Vector3,
    sun: THREE.DirectionalLight,
    sky: THREE.HemisphereLight,
    fairing: Shroud | null,
    lights: boolean,
  ) {
    const pos = this.look.pos.clone().add(this.sway).add(this.shiver);
    const quat = this.look.quat.clone().multiply(this.nod);
    capsule.updateWorldMatrix(true, false);
    const at = this.stand(capsule);
    this.stood.copy(at);
    this.q.setFromRotationMatrix(at);
    world.position.copy(pos).applyMatrix4(at);
    world.quaternion.copy(this.q).multiply(quat);
    this.camera.position.copy(pos);
    this.camera.quaternion.copy(quat);
    this.camera.aspect = world.aspect;
    // (its middle may be put aside, for the column: the cabin goes with what is seen out of its windows)
    const v = (this.camera.view = world.view && { ...world.view });
    // (and as much of it is seen in what the column leaves clear)
    const clear = v?.enabled ? 1 - (2 * Math.abs(v.offsetX)) / v.fullWidth : 1;
    if (this.look.fit(world.aspect * clear) && this.look.near) this.frame();
    this.camera.fov = world.fov = this.look.fov;
    this.camera.updateProjectionMatrix();
    world.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.sunLocal.copy(sunDir).applyQuaternion(this.q.invert()).normalize();
    this.sun.position
      .copy(this.sun.target.position)
      .addScaledVector(this.sunLocal, 3);
    this.setShroud(fairing);
    const day = fairing ? 0 : sun.intensity; // closed in: no sunlight reaches the cabin
    this.sun.intensity = day;
    const dipped =
      this.flicker && glitch("power", this.flicker, this.feltT, 50).dim > 0
        ? 0.2
        : 1;
    this.lamp.intensity = lights ? 1.3 * dipped : 0;
    for (const l of this.small) l.intensity = lights ? 0.5 * dipped : 0;
    const blue = lost.value > 0;
    this.lamp.color.setHex(blue ? LOST_BLUE : 0xffd9a8);
    for (const l of this.small) l.color.setHex(blue ? LOST_BLUE : 0xffc98a);
    const lensHex = (on: number) =>
      lights ? (blue ? LOST_BLUE : on) : 0x3a3d42;
    this.smallLens.color.setHex(lensHex(0xffd9a0));
    this.lens.color.setHex(lensHex(0xffe6c2));
    this.sun.color.copy(sun.color);
    // Bounce light inside: follows the sun, so the cabin is dark on the night side.
    this.fill.intensity =
      0.12 +
      (isOpen(this.spec) ? 1.2 : 2.2) * Math.min(1, day / 3.2) +
      (lights ? 0.4 : 0); // and the cabin light's own
    // Fire outside: an unsteady orange light at the windows.
    const t = this.feltT;
    const lick =
      0.75 +
      0.15 * Math.sin(t * 31) +
      0.1 * Math.sin(t * 47 + 1.3) +
      0.12 * Math.sin(t * 11.3);
    const fire = fairing ? 0 : Math.max(this.glow * lick, this.flash);
    // The skin of the crew's own part getting hot: the light on that side turns a deeper orange.
    const hot = this.heat;
    const deep = hot ? Math.min(1, Math.max(0, (hot.k - 0.8) / 0.2)) : 0;
    this.fire.forEach((l, i) => {
      const near =
        deep &&
        Math.max(
          0,
          this.toward
            .copy(l.position)
            .sub(this.look.pos)
            .normalize()
            .dot(hot!.from),
        );
      l.intensity =
        (fire * (i ? 1.4 : 2.2) + 2 * deep * near) *
        (1 + 0.2 * Math.sin(t * 23 + i * 2));
    });
    // (and the lamp, which is all there is to colour in a headset)
    if (deep) this.lamp.color.lerp(this.deepFire, 0.75 * deep);
    this.fill.intensity += fire * 0.5;
    this.fill.color.setHex(blue ? LOST_BLUE : 0xdfe6f2);
    // (a little of the sky's colour comes in at the windows, no brighter for it)
    if (!blue) {
      const lum = (c: THREE.Color) =>
        0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      this.tint
        .copy(sky.color)
        .multiplyScalar(lum(this.fill.color) / Math.max(1e-3, lum(sky.color)));
      this.fill.color.lerp(this.tint, SKY_TINT);
    }
    this.fill.color.lerp(new THREE.Color(0xff8a45), Math.min(1, fire * 0.8));
    this.roomFill.color.copy(this.fill.color);
    this.roomFill.intensity = this.fill.intensity;
    this.roomFill.position.setFromMatrixColumn(at, 1).normalize(); // the cabin's up
    this.roomFill.updateMatrixWorld();
    // Reflections in the panes: strong against a dark sky, faint against daylight, orange in the fire.
    this.glazing.material.color
      .setScalar((lights ? 0.25 : 0.08) * (1 - 0.6 * Math.min(1, day / 3.2)))
      .lerp(new THREE.Color(0xff7a35), Math.min(1, fire * 0.6));
  }

  private readonly toward = new THREE.Vector3();
  private readonly tint = new THREE.Color();
  private readonly deepFire = new THREE.Color(0xff4d12);
  private blocked = false;
  private looks = 0;
  /** Whether the cabin is between the eye and the sun (for the lens flare, which is drawn over everything). Looked at every fourth frame: it is a ray through all the cabin. */
  sunBlocked() {
    if (this.looks++ % 4 === 0) this.blocked = this.meetsCabin();
    return this.blocked;
  }
  private meetsCabin() {
    if (this.shroud?.visible) return true;
    this.ray.set(this.look.pos, this.sunLocal);
    if (this.ray.intersectObjects(this.apart, false).length) return true;
    const { ray } = this.ray;
    ray.applyMatrix4(this.scene.matrixWorld); // (in VR the cabin is out in the world)
    return (
      this.ray.intersectObjects(this.solids.filter(standing), false).length > 0
    );
  }

  /** Keep our own capsule out of the world's picture (restore with show()). */
  hide(capsule: THREE.Object3D) {
    this.hidden = capsule;
    capsule.traverse((o) => o.layers.set(HIDDEN_LAYER));
  }
  show() {
    this.hidden?.traverse((o) => o.layers.set(onlyCasts(o) ? CAST_LAYER : 0));
    this.hidden = null;
  }

  private readonly eyes = new THREE.Frustum();
  private readonly wide = new THREE.PerspectiveCamera(80, 1, 0.02, 10);
  /** Draw the ship's cameras' pictures of the world, for the screens in view that show them. eye: where one looks from, worked out when needed. head: in VR, where the player's is. still: the ship stands and nothing goes on round it. */
  lookOut(
    dt: number,
    world: THREE.Scene,
    sun: THREE.DirectionalLight,
    eye: (view: View) => THREE.Matrix4,
    head: THREE.Camera | null = null,
    low = false,
    still = false,
  ) {
    if (head) {
      this.wide.position.copy(head.position);
      this.wide.quaternion.copy(head.quaternion);
      this.wide.updateMatrixWorld();
      this.eyes.setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(
          this.wide.projectionMatrix,
          this.wide.matrixWorldInverse,
        ),
      );
    } else {
      this.eyes.setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(
          this.camera.projectionMatrix,
          this.camera.matrixWorldInverse,
        ),
        this.camera.coordinateSystem,
        this.camera.reversedDepth,
      );
    }
    // One picture a frame, at most: the one that has waited longest goes first.
    // (two cameras for all the screens: those in front of whoever we are go first)
    const all = this.fitted.seen?.seeing(this.eyes) ?? [];
    const views = this.fitted.views(
      [0, 1].map(
        (i) =>
          all[this.left + i] ?? all.find((v, j) => v && j % 2 === i) ?? null,
      ),
    );
    this.fitted.feed(
      views,
      this.cams.map((c) => c.target.texture),
    );
    // (another view on a screen: at once)
    views.forEach((v, i) => {
      if (v !== this.viewed[i]) this.cams[i].wait = 0;
      this.viewed[i] = v;
    });
    const order = this.cams[0].wait <= this.cams[1].wait ? [0, 1] : [1, 0];
    let drawn = false;
    const was = this.scene.visible;
    if (head) this.scene.visible = false; // (in VR the cabin stands in the world: the cameras see the ship from outside)
    for (const i of order) {
      const view = views[i];
      if (
        view &&
        this.cams[i].draw(
          dt,
          this.renderer,
          world,
          sun,
          () => eye(view),
          drawn,
          head ? "vr" : low ? "low" : "full",
          still,
        )
      ) {
        drawn = true;
      }
    }
    this.scene.visible = was;
  }

  /** Draw the cabin into its target, at full size; call before the pipeline renders. */
  render() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    if (size.x !== this.target.width || size.y !== this.target.height)
      this.target.setSize(size.x, size.y);
    this.draw();
  }

  /** Build the shaders of all there is in here, the crew's too: no stall on first going inside. */
  warm() {
    const was = [...this.people.values()].map(
      (m) => [m, m.group.visible, m.self] as const,
    );
    const culled: THREE.Object3D[] = [];
    for (const [m] of was) {
      m.group.visible = true;
      m.self = false;
      m.group.traverse((o) => {
        if (o.frustumCulled) {
          o.frustumCulled = false;
          culled.push(o);
        }
      });
    }
    this.sun.shadow.needsUpdate = true; // (at night too: the shadows have shaders of their own)
    this.smoke.show(true);
    this.draw();
    this.smoke.show(false);
    for (const o of culled) o.frustumCulled = true;
    for (const [m, on, self] of was) {
      m.group.visible = on;
      m.self = self;
    }
  }

  /** The docking camera's shaders too: from the main view will do. */
  warmCamera(
    world: THREE.Scene,
    sun: THREE.DirectionalLight,
    from: THREE.Matrix4,
  ) {
    this.cams[0].draw(
      1,
      this.renderer,
      world,
      sun,
      () => from,
      false,
      "full",
      false,
      true,
    );
  }

  /** Give the full-size target's memory back while the view is outside. */
  release() {
    for (const c of this.cams) c.release();
    this.consoles.release();
    if (this.target.width > 1 || this.target.height > 1)
      this.target.setSize(1, 1);
  }

  private readonly casters = new Casters(3e-3); // (a texel of the sun's map)
  /** Where the sun stood when its shadow was last drawn, and when that was (ms). */
  private readonly shadeSun = new THREE.Vector3();
  private shadeAt = -Infinity;
  /** The sun's shadow in here is drawn again when the sun or anything in its way has moved, and now and then all the same. */
  private shade() {
    const { sun } = this;
    if (!(sun.intensity > 0)) {
      this.shadeAt = -Infinity; // none to be seen: anew when the sun is back
      return;
    }
    const now = performance.now();
    this.casters.look(this.scene);
    if (
      !this.casters.changed &&
      !this.casters.moved.length &&
      now - this.shadeAt < 250 &&
      this.shadeSun.distanceTo(sun.position) < 2e-3
    )
      return;
    this.shadeAt = now;
    this.shadeSun.copy(sun.position);
    sun.shadow.needsUpdate = true;
  }

  /** Draw into the target at whatever size it has: enough on its own to build the cabin's shaders. */
  draw() {
    this.shade();
    const r = this.renderer;
    const before = r.getRenderTarget();
    const alpha = r.getClearAlpha();
    r.setClearAlpha(0);
    const { samples } = antialias();
    if (this.target.samples !== samples) {
      this.target.samples = samples;
      this.target.dispose();
    }
    r.setRenderTarget(this.target);
    r.render(this.scene, this.camera);
    r.setRenderTarget(before);
    r.setClearAlpha(alpha);
  }
}
