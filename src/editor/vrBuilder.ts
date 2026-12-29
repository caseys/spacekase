import * as THREE from "three/webgpu";
import { did } from "../app/lessons";
import { voice } from "../audio/voice";
import { crewMember, type CrewMember } from "../crew/roster";
import type { Aim, Target } from "../render/vrPanel";
import type { VrView } from "../render/vr";
import { Wearer } from "../render/vrAvatar";
import { Glass, INK, MUTE } from "../render/vrGlass";
import { palmOf, pulledBy, pulse, stickOf, type Hold } from "../render/vrHold";
import { boxOf } from "../render/rocket";
import { Landing } from "../render/vrLanding";
import { VrLesson } from "../render/vrLesson";
import { keepVr, vrPrefs, vrShadows } from "../render/vrPrefs";
import { partDef, type PartDef } from "../vessel/catalog";
import type { Craft, CraftPart } from "../vessel/craft";
import type { Bench } from "./bench";
import type { GapStep } from "./gap";
import { VrBase, type VrBaseHost } from "./vrBase";
import { VrAuto } from "./vrAuto";
import { VrCargo } from "./vrCargo";
import { VrCrew, aboard } from "./vrCrew";
import { Shell, type Mode, type VrDrum } from "./vrDrum";
import { VrPalette } from "./vrPalette";
import { VrPeople } from "./vrPeople";
import type { ScreenHost, VrScreen } from "./vrScreen";
import { VrStages } from "./vrStages";

/**
 * The builder in a headset: the ship as a model on a stand, built by hand. One hand holds the palette (vrPalette.ts); the other
 * takes parts from it or off the ship, by its grip or its trigger, and where it lets go near a free point or a side they
 * click on. A hand that closes on nothing takes hold of the model: it goes and turns with that hand, and both of them turn
 * it and make it larger. The palette's hand at the ship folds the palette away into the watch, and then takes parts as the
 * other does: one holds the ship, one pulls. What is built, and by which rules, is the page's builder (editor.ts, bench.ts).
 */
/** How large the ship is to begin with, m, and the largest it gets: itself. */
const TOY = 1.25;
const STAND = { x: 0.12, z: -1 };
/** How near is near: m for a hand, and at least so much of the ship at its own size. */
const NEAR = 0.1;
const NEAR_REAL = 0.5;
/** How far ahead of a hand it holds things, m. */
const REACH = 0.1;
/** How near a shape a hand takes it without pointing at it, m, and how far behind a hand its beam may start. */
const CLOSE = 0.06;
const BEHIND = 0.12;
/** How near the ship's shape the palette's hand is at it, m, and how long it stays there, s, before the palette goes out of its way. */
const TOUCH = 0.07;
const LINGER = 1;
/** A pull of the trigger shorter than this, ms, with the hand still, is for a part's settings; longer, or a hand that moves so far (m) or turns so far, takes the part. */
const SHORT = 250;
const STILL = 0.02;
const FACING = THREE.MathUtils.degToRad(3);
/** How often it is said that holding on takes a part. */
const TOLD = 3;
/** A held part has been turned, as far as the lesson goes. */
const TURNED = THREE.MathUtils.degToRad(20);
type Side = "left" | "right";
interface Where {
  at: THREE.Vector3;
  yaw: number;
  size: number;
}

export interface BuilderHost {
  crew(): CrewMember | undefined;
  ships(): Craft[];
  open(c: Craft): void;
  rollOut(): void;
  /** Flight school asks for one part, and nothing else can be done here meanwhile. */
  gap: GapStep;
  /** The launch site, for the table. */
  base: Omit<VrBaseHost, "leave" | "ship" | "sited">;
}

export class VrBuilder {
  readonly palette: VrPalette;
  /** The table with the base on it, once it has been asked for. */
  base: VrBase | null = null;
  private readonly shell = new Shell(
    (m) => this.go(m),
    (text) => this.vr.tell(text),
  );
  /** What is worked on, and the screens for that which have been asked for. */
  private mode: Mode = "Build";
  private readonly screens: Partial<Record<Mode, VrScreen>> = {};
  /** Those who come along, and who is aboard (asked now and then). */
  private readonly people = new VrPeople();
  private crew: { ids: string[]; until: number } = { ids: [], until: 0 };
  /** What they stand round: it follows the ship at a walk; and half the ship across, m of its own. */
  private midst: THREE.Vector3 | null = null;
  private wide = 1;
  /** What a part looks like that has nothing to do with it. */
  private readonly plain = new THREE.MeshStandardMaterial({
    color: 0x39424d,
    roughness: 0.75,
    metalness: 0.1,
  });
  private on = false;
  /** The headset's era its shaders were built in (vr.ts); 0: they are to be built anew. */
  private warm = 0;
  /** Where the player's room is on this floor. */
  private readonly place = new THREE.Matrix4();
  private readonly wearer: Wearer;
  private readonly landing = new Landing();
  readonly floorRing = true;
  private readonly stand = new THREE.Group();
  private readonly leg: THREE.Mesh;
  /** Boxes round parts: as many as were ever wanted at once. */
  private readonly outlines: THREE.LineSegments[] = [];
  private readonly marks = new THREE.Group();
  private readonly boxes = new WeakMap<THREE.Object3D, THREE.Box3>();
  private readonly ship: Where = {
    at: new THREE.Vector3(),
    yaw: 0,
    size: 0.06,
  };
  private real = false;
  /** What is carried: how far ahead of the hand, and when it was taken. fresh: out of the palette. */
  private carry: {
    far: number;
    since: number;
    fresh: boolean;
    /** Undoes how the hand was turned when it took it. */
    from: THREE.Quaternion;
    /** Its trigger and grip, as they were last seen. */
    down: boolean[];
    /** What was taken from the palette. */
    id?: string;
    /** It stays in the hand with nothing pulled, until the next pull is let go of. */
    stays: boolean;
    /** The hand that has it. */
    side: Side;
  } | null = null;
  /** The trigger is pulled at a part, and it isn't known yet what for: how the hand was then. */
  private pulled: {
    o: THREE.Object3D;
    far: number;
    hand: THREE.Matrix4;
    since: number;
  } | null = null;
  /** ROLL OUT was pressed with no launch site yet: the first one brings them back to the ship. */
  private rolling = false;
  private readonly lesson = new VrLesson("room");
  /** Over what is pointed at: what it is, and that holding on takes it. */
  private readonly sign = new Glass(0.3, 0.075, 860);
  /** Hands that hold the model, and how each was when that began, the ship with them; turn: how far it has turned since. */
  private readonly grips = new Map<Side, THREE.Matrix4>();
  private from: (Where & { hands: THREE.Matrix4[]; turn: number }) | null =
    null;
  private readonly pushed = {
    x: false,
    y: false,
    turn: false,
    up: false,
    key: false,
  };
  /** How long the palette's hand has been at the ship, s. */
  private atShip = 0;
  private aimed: THREE.Object3D | null = null;
  private seen = false;
  private shadeAt = 0;
  /** The parts whose box a ray goes through, nearest first: kept, so that picking makes nothing new. */
  private readonly boxed: { o: THREE.Object3D; far: number }[] = [];
  private key: THREE.DirectionalLight | null = null;
  private lamp: { at: THREE.Vector3; box: number[]; cast: boolean } | null =
    null;
  private version = -1;
  /** The gap that was there last, if any. */
  private asked: object | null = null;
  /** At the first of them he says how it is done, in two lines of the workshop's: so many have been said. */
  private taught = 0;

  constructor(
    private readonly vr: VrView,
    private readonly bench: Bench,
    private readonly host: BuilderHost,
  ) {
    this.palette = new VrPalette(
      this.shell,
      bench,
      {
        take: (d) => this.fetch(d),
        copy: (id) => {
          this.hold(REACH, false);
          this.carry!.stays = true;
          this.bench.part.copy(id, this.point()!, this.near);
          did("copy");
        },
        release: () => this.release(),
        ships: () => host.ships(),
        open: (c) => {
          host.open(c);
          this.fit();
        },
        rollOut: () => {
          if (host.base.site()) return host.rollOut();
          this.go("Base");
          this.rolling = this.atBase;
        },
        size: () => {
          this.real = !this.real;
          this.fit();
        },
        real: () => this.real,
      },
      host.gap,
    );
    this.wearer = new Wearer(bench.scene, () => vr);
    const dark = new THREE.MeshStandardMaterial({
      color: 0x323a44,
      roughness: 0.5,
      metalness: 0.5,
    });
    const top = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.33, 0.04, 48).translate(0, -0.021, 0),
      dark,
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.3, 0.004, 6, 64).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x8ff0b0 }),
    );
    this.leg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.1, 1, 24).translate(0, -0.5, 0),
      dark,
    );
    this.leg.position.y = -0.04;
    top.receiveShadow = true;
    this.stand.add(top, ring, this.leg);
    this.sign.group.visible = false;
  }

  /** The hand the palette is in, and the one that works: the other, or whichever carries a part. */
  private get idle(): Side {
    return vrPrefs.swap ? "right" : "left";
  }
  private get busy(): Side {
    return this.carry?.side ?? (vrPrefs.swap ? "left" : "right");
  }
  /** How near is near, m of the ship. */
  private get near() {
    return Math.max(NEAR / this.ship.size, NEAR_REAL);
  }
  /** Whether that hand points at things. */
  beam(side: Side | "none") {
    const free = !this.carry || this.carry.stays;
    return side !== this.idle && free && !this.landing.on;
  }

  /** Another room, or another ship in it. */
  private cool() {
    this.warm = 0;
    this.vr.anew(this.bench.scene);
  }
  private begin() {
    this.on = true;
    this.cool();
    this.place.identity();
    this.vr.lay();
    this.bench.begin(
      (text) => this.drum.say(text),
      (ms) => {
        const h = this.vr.hand(this.busy);
        pulse(h?.pad, ms > 6 ? 0.6 : 0.25, ms * 4);
      },
    );
    const { scene, room, model } = this.bench;
    model.matrixAutoUpdate = false;
    scene.add(
      this.shell.group,
      this.stand,
      this.marks,
      this.sign.group,
      this.landing.group,
      this.people.group,
      this.lesson.group,
    );
    this.lesson.begin(this.place);
    this.palette.wake();
    this.key = room.children.find(
      (o): o is THREE.DirectionalLight =>
        o instanceof THREE.DirectionalLight && o.castShadow,
    )!;
    const c = this.key.shadow.camera;
    this.lamp = {
      at: this.key.position.clone(),
      box: [c.left, c.right, c.top, c.bottom, c.near, c.far],
      cast: this.key.castShadow,
    };
    this.key.castShadow = vrShadows();
    this.key.shadow.autoUpdate = false;
    this.fit();
  }
  /** Back to the page, or to the pad. */
  end() {
    if (!this.on) return;
    this.drum.sleep(); // (whatever is in the hand goes back, or it would stay on this screen)
    this.go("Build");
    this.palette.sleep();
    this.people.clear();
    this.midst = null;
    this.on = false;
    this.carry = this.pulled = null;
    this.lesson.end();
    this.grips.clear();
    this.shell.shut = false;
    this.wearer.hide();
    for (const o of [
      this.shell.group,
      this.stand,
      this.marks,
      this.sign.group,
      this.landing.group,
      this.people.group,
      this.lesson.group,
    ])
      o.removeFromParent();
    this.shine(this.lamp!.at, this.lamp!.box);
    this.key!.castShadow = this.lamp!.cast;
    this.key!.shadow.autoUpdate = true;
    this.key!.target.position.set(0, 0, 0);
    this.bench.end();
  }
  /** The lower buttons of the hands, Y (undo, as A) and the right stick pressed in. */
  press(key: "a" | "x" | "y" | "stick") {
    if (this.atBase) {
      // (nothing is redone at a base)
      if (key !== "x") this.base!.press(key === "y" ? "a" : key);
    } else if (this.host.gap.on) return;
    else if (key === "a" || key === "y") this.bench.tools.undo();
    else if (key === "x") this.bench.tools.redo();
    else if (this.mode === "Build") this.bench.tools.sym();
  }
  private get atBase() {
    return this.mode === "Base";
  }
  private get screen() {
    return this.screens[this.mode];
  }
  private get drum(): VrDrum {
    return this.atBase ? this.base!.palette : (this.screen ?? this.palette);
  }
  /** To something else to work on: the row under the panes. */
  private go(mode: Mode) {
    if (mode === this.mode || this.carry || this.screen?.holding) return;
    if (this.host.gap.on && mode !== "Build") return;
    this.pulled = null;
    this.rolling = false;
    this.screen?.out?.removeFromParent();
    this.drum.sleep();
    this.grips.clear();
    this.from = null;
    const table = mode === "Base";
    if (table) this.shell.shut = false;
    if (table || this.atBase) this.lay(table);
    this.mode = mode;
    this.make(mode);
    if (this.screen?.out) this.bench.scene.add(this.screen.out);
    this.drum.wake();
  }
  private make(mode: Mode) {
    const host: ScreenHost = {
      bench: this.bench,
      at: () => this.under(),
      hand: () => this.vr.hand(this.busy)?.at ?? null,
      eyes: () => this.eyes(),
      get right() {
        return !vrPrefs.swap;
      },
      buzz: (k, ms) => pulse(this.vr.hand(this.busy)?.pad, k, ms),
    };
    const { screens, shell } = this;
    if (mode === "Stages") screens.Stages ??= new VrStages(shell, host);
    if (mode === "Cargo") screens.Cargo ??= new VrCargo(shell, host);
    if (mode === "Crew") screens.Crew ??= new VrCrew(shell, host);
    if (mode === "Auto")
      screens.Auto ??= new VrAuto(shell, host, this.bench.auto);
  }
  /** The table with the base on it in place of the ship on its stand, or away. */
  private lay(table: boolean) {
    const { host, bench } = this;
    bench.model.visible = this.stand.visible = !table;
    this.people.group.visible = !table;
    if (table) {
      this.base ??= new VrBase(
        this.shell,
        this.vr,
        {
          ...host.base,
          leave: () => this.go("Build"),
          sited: () => {
            if (this.rolling) this.go("Build");
          },
          ship: () => this.onPad(),
        },
        () => this.busy,
      );
      bench.scene.add(this.base.group);
      this.layTable();
    } else {
      this.base!.close();
      this.fit();
    }
    this.cool();
  }
  private layTable() {
    this.base!.open(this.place);
    const { position } = this.base!.group;
    this.key!.target.position.copy(position);
    this.shine(
      position.clone().add(new THREE.Vector3(-3, 6, 2.5)),
      [-1.9, 1.9, 1.7, -1.7, 1, 12],
    );
  }
  /** The ship as it is, for the pad on the table; one with very many parts would cost too much there. */
  private onPad() {
    const { parts } = this.bench;
    const n = parts.children.length;
    return n && n <= 40 ? parts.clone() : null;
  }
  /** For a ship on its belly: its back up, its middle over the stand (null: it stands). */
  private lies: THREE.Matrix4 | null = null;
  /** All of the ship, m, turned so. */
  private extent(turn: THREE.Matrix4) {
    const { model, parts } = this.bench;
    model.matrix.copy(turn);
    model.updateMatrixWorld(true);
    const all = new THREE.Box3();
    for (const o of parts.children)
      all.union(this.boxOf(o).clone().applyMatrix4(o.matrixWorld));
    return all.isEmpty()
      ? all.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 12, 1))
      : all;
  }
  /** The ship on its stand, all of it in reach; or as large as it is, some steps away. */
  private fit() {
    const { lying } = this.bench.state();
    const turn = new THREE.Matrix4().makeRotationX(lying ? Math.PI / 2 : 0);
    const box = this.extent(turn);
    const s = box.getSize(new THREE.Vector3());
    const most = Math.max(s.x, s.y, s.z, 4);
    this.wide = Math.max(s.x, s.z) / 2;
    const c = box.getCenter(new THREE.Vector3());
    this.lies = lying
      ? new THREE.Matrix4()
          .makeTranslation(-c.x, -box.min.y, -c.z)
          .multiply(turn)
      : null;
    this.ship.size = this.real ? 1 : Math.min(1, TOY / most);
    const high = Math.max(0.35, Math.min(0.8, this.vr.eyesAt - 1));
    if (this.real) {
      const wide = lying ? most / 2 : Math.max(s.x, s.z) / 2;
      this.ship.at.set(0, 0, -wide - 2.5);
    } else this.ship.at.set(STAND.x, high, STAND.z);
    this.ship.at.applyMatrix4(this.place);
    this.ship.yaw =
      Math.PI -
      0.4 +
      new THREE.Euler().setFromRotationMatrix(this.place, "YXZ").y;
    this.put();
  }
  /** The model where the ship is to be; one that lies on its belly has its back up. */
  private put() {
    const { model } = this.bench;
    const { at, yaw, size } = this.ship;
    const m = new THREE.Matrix4().compose(
      at,
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(size, size, size),
    );
    if (this.lies) m.multiply(this.lies);
    model.matrix.copy(m);
    model.updateMatrixWorld(true);
    this.stand.visible = !this.real;
    this.stand.position.copy(at);
    this.leg.scale.y = Math.max(0.01, at.y - 0.04);
    const far = Math.max(1.6, size * 24);
    this.key!.target.position.copy(at);
    this.shine(
      at.clone().add(new THREE.Vector3(-3, 6, 2.5).multiplyScalar(far / 3)),
      [-far, far, far * 1.2, -far, 0.1, far * 5],
    );
  }
  private shine(at: THREE.Vector3, box: number[]) {
    const k = this.key!;
    k.position.copy(at);
    const [left, right, top, bottom, near, far] = box;
    Object.assign(k.shadow.camera, { left, right, top, bottom, near, far });
    k.shadow.camera.updateProjectionMatrix();
    k.shadow.needsUpdate = true;
  }

  /** What the working hand is at, world. */
  private point() {
    const h = this.vr.hand(this.busy);
    return h
      ? this.inShip(
          new THREE.Vector3(0, 0, -(this.carry?.far ?? REACH)).applyMatrix4(
            h.at,
          ),
        )
      : null;
  }
  private inShip(p: THREE.Vector3) {
    return p.applyMatrix4(this.bench.model.matrixWorld.clone().invert());
  }
  private hold(far: number, fresh: boolean, side = this.busy) {
    const h = this.vr.hand(side)!;
    const from = turnOf(h.at).invert();
    const down = buttonsDown(h.pad);
    const since = performance.now();
    this.carry = { far, since, fresh, from, down, stays: false, side };
    did("take");
  }
  private eyes() {
    return this.vr.headAt().at.applyMatrix4(this.place);
  }
  /** What stays in the hand by itself is held by this pull from now on, and goes where that is let go of. */
  private keep() {
    const h = this.vr.hand(this.busy);
    if (!this.carry || !h) return;
    this.carry.stays = false;
    this.carry.down = buttonsDown(h.pad);
  }
  private readonly keepAim: Target = () => ({
    far: REACH,
    press: () => this.keep(),
    drag: () => {},
    drop: () => this.release(),
  });
  /** A pull that has gone on for long enough, or a hand that has moved: the part is taken, as the hand was when it began. */
  private settle() {
    const { pulled } = this;
    const h = pulled && this.vr.hand(this.busy);
    if (!h) return;
    const moved =
      P.setFromMatrixPosition(h.at).distanceTo(
        Q.setFromMatrixPosition(pulled.hand),
      ) > STILL || turnOf(h.at).angleTo(turnOf(pulled.hand)) > FACING;
    if (moved || performance.now() - pulled.since > SHORT) this.lift();
  }
  private lift() {
    const { o, far, hand } = this.pulled!;
    this.pulled = null;
    this.hold(Math.max(0.03, far), false);
    this.carry!.from = turnOf(hand).invert();
    const at = this.inShip(
      new THREE.Vector3(0, 0, -this.carry!.far).applyMatrix4(hand),
    );
    this.bench.lift(o, at, this.near);
    this.told();
  }
  /** They know now that a pull takes a part or opens its settings, or will after a few more. */
  private told() {
    if (vrPrefs.tapped < TOLD) keepVr({ tapped: vrPrefs.tapped + 1 });
  }
  /** Let go, in time and with the hand still: its settings. */
  private tap() {
    const { pulled } = this;
    this.pulled = null;
    const p = pulled && this.partOf(pulled.o);
    if (!p) return;
    this.stow(false);
    this.palette.settings(p.id);
    this.told();
    did("set");
  }
  /**
   * With a part in hand, that hand's other button gives a copy: the one that holds it is down already, so either one
   * that goes down is the other. A tracked hand has no second button (its pad has no axes either): a fist after a
   * pinch must not copy.
   */
  private another() {
    const { carry } = this;
    const h = carry && this.vr.hand(this.busy);
    if (!h?.pad?.axes.length || carry!.stays) return;
    const was = carry!.down;
    carry!.down = buttonsDown(h.pad, was);
    if (!carry!.down.some((d, i) => d && !was[i])) return;
    if (this.host.gap.on) return;
    if (this.palette.holds(palmOf(h.at)) || !this.bench.copy()) return;
    carry!.fresh = false;
    carry!.from = turnOf(h.at).invert(); // the copy's turn starts here
    did("copy");
    pulse(h.pad, 0.6, 40);
  }
  /** How far the hand has turned since it took what it carries, in the model's own axes. */
  private wrist(hand: THREE.Matrix4) {
    const model = turnOf(this.bench.model.matrixWorld);
    return turnOf(hand)
      .multiply(this.carry!.from)
      .premultiply(model.clone().invert())
      .multiply(model);
  }
  private release() {
    const { carry } = this;
    if (!carry) return;
    this.carry = null;
    const h = this.vr.hand(carry.side);
    const quick = carry.fresh && performance.now() - carry.since < 250;
    if (quick) this.palette.say("Hold on to a part, and let go at the ship");
    const bin = quick || (!!h && this.palette.holds(palmOf(h.at)));
    const { gap } = this.host;
    if (gap.on) {
      this.bench.drop(true);
      if (!bin && carry.id) gap.put(carry.id);
    } else if (this.bench.drop(bin)) did("click");
    this.key!.shadow.needsUpdate = true;
  }

  /** The box round a part, in its own axes. */
  private boxOf(o: THREE.Object3D) {
    return boxOf(o, this.boxes);
  }
  /**
   * The part a hand or its ray is at, of those that count, and how far off. A hand close by takes the nearest shape;
   * else it is what the ray meets first: the boxes round them, which is quick, then the triangles of those it goes
   * through. Where it meets no shape at all, a small or thin part is still had by its box.
   */
  private pick(ray: THREE.Ray, lit?: Set<number>, by = this.busy) {
    const h = this.vr.hand(by);
    // (a beam starts a little behind the hand it is from; a gaze or a mouse is no hand)
    const hand = h && HAND.setFromMatrixPosition(h.at);
    const behind = hand ? hand.distanceTo(ray.origin) : Infinity;
    if (this.host.gap.on) return null; // (the ship is as it is)
    const { parts, loose } = this.bench;
    const { boxed } = this;
    let n = 0;
    let close: THREE.Object3D | null = null;
    let gap = CLOSE;
    for (const group of [parts, loose])
      for (const o of group.children) {
        const { pid, loose: l } = o.userData as {
          pid?: number;
          loose?: number;
        };
        if (pid === undefined && l === undefined) continue;
        if (lit && !lit.has(pid ?? -1)) continue;
        const b = this.boxOf(o);
        if (b.isEmpty()) continue;
        INVERSE.copy(o.matrixWorld).invert();
        if (behind < BEHIND) {
          const off = b.distanceToPoint(P.copy(hand!).applyMatrix4(INVERSE));
          if (off * o.matrixWorld.getMaxScaleOnAxis() < gap) {
            const d = nearShape(o, hand!, gap);
            if (d < gap) {
              gap = d;
              close = o;
            }
          }
        }
        RAY.copy(ray).applyMatrix4(INVERSE);
        if (!RAY.intersectBox(b, P)) continue;
        const far = b.containsPoint(RAY.origin)
          ? 0
          : P.applyMatrix4(o.matrixWorld).distanceTo(ray.origin);
        let i = n++;
        const spare = boxed[i] ?? { o, far };
        for (; i && boxed[i - 1].far > far; i--) boxed[i] = boxed[i - 1];
        spare.o = o;
        spare.far = far;
        boxed[i] = spare;
      }
    if (close) return { o: close, far: gap + behind };
    let best: THREE.Object3D | null = null;
    let at = Infinity;
    for (let i = 0; i < n && boxed[i].far < at; i++) {
      const d = hitShape(boxed[i].o, ray, at);
      if (d < at) {
        at = d;
        best = boxed[i].o;
      }
    }
    if (best) return { o: best, far: at };
    for (let i = 0; i < n; i++)
      if (this.slight(boxed[i].o)) return { o: boxed[i].o, far: boxed[i].far };
    return null;
  }
  /** Small, or thin as a rod, as it is seen: hard to hit by its shape. */
  private slight(o: THREE.Object3D) {
    const { x, y, z } = this.boxOf(o).getSize(P);
    const size = o.matrixWorld.getMaxScaleOnAxis();
    const most = Math.max(x, y, z);
    const mid = x + y + z - most - Math.min(x, y, z);
    return most * size < 0.07 || mid * size < 0.035;
  }
  private teach(line: string) {
    this.taught++;
    voice.teach(line);
  }
  /** One from the palette into the hand. */
  private fetch(d: PartDef) {
    this.hold(REACH, true);
    this.carry!.id = d.id;
    if (this.host.gap.on && this.taught === 1) this.teach("room_click");
    this.bench.take(d, this.point()!, this.near);
  }
  private take(o: THREE.Object3D, far: number, side = this.busy) {
    this.hold(Math.max(0.03, far), false, side);
    this.bench.lift(o, this.point()!, this.near);
  }
  /** The ship's parts, for the beam: the trigger takes them from afar. */
  private readonly shipAim: Target = (ray): Aim | null => {
    const hit = this.pick(ray.ray);
    if (!hit) return null;
    this.aimed = hit.o;
    this.seen = true;
    return {
      far: hit.far,
      press: () => {
        const h = this.vr.hand(this.busy)!;
        const from = new THREE.Vector3().setFromMatrixPosition(h.at);
        const far = hit.far - from.distanceTo(ray.ray.origin);
        // (what is set down beside the ship has no settings yet)
        if (!this.partOf(hit.o)) return this.take(hit.o, far);
        const since = performance.now();
        this.pulled = { o: hit.o, far, hand: h.at.clone(), since };
      },
      drag: () => this.settle(),
      drop: () => (this.pulled ? this.tap() : this.release()),
    };
  };
  /** The trigger at nothing at all: done with a part's settings. */
  private readonly awayAim: Target = () =>
    this.palette.setting
      ? { far: 6, press: () => this.palette.settings(null) }
      : null;
  private partOf(o: THREE.Object3D): CraftPart | null {
    const { pid } = o.userData as { pid?: number };
    const { parts } = this.bench.state().craft;
    return parts.find((p) => p.id === pid) ?? null;
  }
  /** What the screen is about, that the working hand points at. */
  private under() {
    const h = this.vr.hand(this.busy);
    if (!h || !this.screen) return null;
    const hit = this.pick(rayOf(h.at).ray, this.screen.lit());
    return hit && this.partOf(hit.o);
  }
  private readonly screenAim: Target = (ray): Aim | null => {
    const screen = this.screen!;
    const hit = this.pick(ray.ray, screen.lit());
    const who = this.mode === "Crew" ? this.people.pick(ray.ray) : null;
    if (who && who.far < (hit?.far ?? Infinity))
      return {
        far: who.far,
        press: () => (screen as VrCrew).meet(who.id),
      };
    const p = hit && this.partOf(hit.o);
    if (!p) return null;
    this.aimed = hit.o;
    this.seen = true;
    return {
      far: hit.far,
      press: () => {
        if (!screen.holding) screen.touch(p);
      },
    };
  };
  get targets(): Target[] {
    if (!this.on) return [];
    if (this.atBase) return this.base!.targets;
    const { screen } = this;
    const { aim } = this.lesson;
    if (this.carry?.stays) return [this.keepAim];
    const away = this.shell.shut ? this.wristAim : null;
    if (screen) {
      const at = screen.outAim
        ? [screen.outAim, this.screenAim]
        : [this.screenAim];
      return screen.holding ? at : [away ?? screen.aim, aim, ...at];
    }
    return [away ?? this.palette.aim, aim, this.shipAim, this.awayAim];
  }
  /** The palette folded into the watch: a touch, or the trigger at it, has it out again. */
  private readonly wristAim: Target = (ray) => {
    const at = this.shell.wrist(P);
    const along = Q.copy(at).sub(ray.ray.origin).dot(ray.ray.direction);
    if (along < 0 || ray.ray.distanceSqToPoint(at) > 0.04 ** 2) return null;
    return { far: Math.max(0, along - 0.03), press: () => this.stow(false) };
  };
  /** The palette away in the watch, or out again. */
  private stow(shut: boolean) {
    const { shell } = this;
    if (shell.shut === shut || this.atBase) return;
    // (out again, it would be in the hand that carries)
    if (!shut && this.carry?.side === this.idle) return;
    shell.shut = shut;
    pulse(this.vr.hand(this.idle)?.pad, 0.4, 25);
  }
  /**
   * The palette's hand stays at the ship, near enough to touch it: the palette gets out of its way, and is away until they
   * have it out again. (Had out with the hand still there, it stays: the hand has to leave the ship first.)
   */
  private reach(dt: number) {
    const h = this.vr.hand(this.idle);
    const was = this.atShip;
    this.atShip = 0;
    if (this.host.gap.on) return this.stow(false); // (the lesson is on the palette)
    if (!h) return;
    const palm = palmOf(h.at);
    for (const o of this.bench.parts.children) {
      const b = this.boxOf(o);
      if (b.isEmpty()) continue;
      INVERSE.copy(o.matrixWorld).invert();
      const off = b.distanceToPoint(P.copy(palm).applyMatrix4(INVERSE));
      if (off * o.matrixWorld.getMaxScaleOnAxis() >= TOUCH) continue;
      if (nearShape(o, palm, TOUCH) >= TOUCH) continue;
      this.atShip = was + dt;
      break;
    }
    if (was < LINGER && this.atShip >= LINGER) this.stow(true);
  }
  /** A hand closes: round a part in the palette or on the ship, else round the model. */
  grab(at: THREE.Matrix4): Hold | null {
    if (!this.on) return null;
    const side = this.vr.hand("left")?.at === at ? "left" : "right";
    if (this.atBase) return this.base!.grab(side, at);
    const { screen } = this;
    if (screen && side === this.busy) {
      if (screen.holding) return null;
      if (screen.grasp(rayOf(at)))
        return { move: () => {}, drop: () => screen.release() };
    } else if (side === this.busy && this.carry?.stays) {
      this.keep();
      return { move: () => {}, drop: () => this.release() };
    } else if (side === this.busy && this.pulled) {
      // The trigger is down already, so this is its other button: the part is taken, and a copy of it comes next.
      this.lift();
      this.carry!.down = [true, false];
      return null;
    } else if (side === this.busy && !this.carry) {
      const ray = rayOf(at);
      const d = this.shell.shut ? null : this.palette.partAt(ray);
      const hit = d ? null : this.pick(ray.ray);
      if (d) this.fetch(d);
      else if (hit && hit.far < 0.15) this.take(hit.o, hit.far);
      if (this.carry) return { move: () => {}, drop: () => this.release() };
    } else if (
      !screen &&
      !this.carry &&
      !this.pulled &&
      (this.shell.shut || (this.atShip && !this.host.gap.on))
    ) {
      // The palette is away, or goes now, and its hand takes parts off the ship as the other does.
      const hit = this.pick(rayOf(at).ray, undefined, side);
      if (hit && hit.far < 0.15) {
        this.stow(true);
        this.take(hit.o, hit.far, side);
        return { move: () => {}, drop: () => this.release() };
      }
    }
    if (this.carry && side === this.busy) return null;
    this.grips.set(side, at.clone());
    this.from = null;
    return {
      move: (m) => void this.grips.get(side)?.copy(m),
      drop: () => {
        this.grips.delete(side);
        this.from = null;
      },
    };
  }
  /** Their hands pull the model about. */
  private pull() {
    const now = [...this.grips.values()];
    if (!now.length) return;
    const { ship } = this;
    this.from ??= {
      at: ship.at.clone(),
      yaw: ship.yaw,
      size: ship.size,
      hands: now.map((m) => m.clone()),
      turn: 0,
    };
    const { from } = this;
    const to = pulledBy(from, now, 0.01, 1);
    ship.at.copy(to.at);
    ship.at.y = Math.max(0, ship.at.y);
    ship.size = to.size;
    ship.yaw = to.yaw;
    this.real = ship.size > 0.999;
    if (
      ship.at.distanceTo(from.at) > 0.05 ||
      Math.abs(ship.size / from.size - 1) > 0.1
    )
      did("move");
    this.put();
  }

  /** The sticks: the palette's hand turns it, the other the ship or what it holds. */
  private sticks(dt: number) {
    const flick = (key: keyof typeof this.pushed, v: number) => {
      const was = this.pushed[key];
      this.pushed[key] = Math.abs(v) > (was ? 0.35 : 0.65);
      return this.pushed[key] && !was ? Math.sign(v) : 0;
    };
    const axes = (s: Side) => {
      return stickOf(this.vr.hand(s)?.pad);
    };
    if (this.landing.on) return;
    // (the palette's hand may carry a part, with the palette away: its stick is that part's then)
    const mine = this.carry?.side === this.idle;
    const pad = this.vr.hand(this.idle)?.pad;
    const [x, y] = mine ? [0, 0] : stickOf(pad);
    const across = Math.abs(x) > Math.abs(y);
    const side = flick("x", across ? x : 0);
    const page = flick("y", across ? 0 : y);
    // Its trigger puts the palette away and has it out again, and so has its stick. (A tracked hand's pinch is no trigger.)
    const key = !mine && !!pad?.axes.length && !!pad.buttons[0]?.pressed;
    if (key && !this.pushed.key) this.stow(!this.shell.shut);
    this.pushed.key = key;
    if (this.shell.shut) {
      if (side || page) this.stow(false);
    } else {
      if (side) this.drum.turn(side);
      if (page) this.drum.leaf(page);
      if (side || page) pulse(pad, 0.3, 20);
    }
    const [turn, up] = axes(this.busy);
    const step = flick("turn", turn);
    const rise = flick("up", Math.abs(up) > Math.abs(turn) ? up : 0);
    if (rise && this.screen?.push(-rise)) return;
    if (this.atBase) this.base!.stick(turn, step, dt);
    else if (this.carry) {
      if (step) this.bench.turn(step > 0 ? -1 : 1);
    } else if (turn && !this.grips.size) {
      this.ship.yaw += turn * dt * 1.8;
      this.put();
    }
  }
  /** B or Y held: a ring on the floor, and there they stand once it is let go. */
  private jump(menu: boolean) {
    const to = menu
      ? null
      : this.landing.update(
          (["left", "right"] as const).map((s) => this.vr.hand(s)),
          this.vr.headAt(),
          this.place,
        );
    if (!to) return;
    this.place.copy(to);
    pulse(this.vr.hand(this.busy)?.pad, 0.4, 30);
  }

  /** Each frame in the headset. menu: something else has the controllers. */
  frame(
    camera: THREE.PerspectiveCamera,
    dt: number,
    menu: boolean,
    now: number,
  ) {
    if (!this.on) this.begin();
    const { vr, bench } = this;
    vr.standAt(camera, this.place);
    if (vr.rehomed && !this.carry && !this.grips.size)
      if (this.atBase) this.layTable();
      else this.fit(); // (how tall they are, and where, is only known now)
    if (this.warm !== vr.era) {
      if (this.atBase && !this.base!.ready) return vr.render(null, now);
      if (!vr.warmed(bench.scene, (build) => build()))
        return vr.render(null, now);
      this.warm = vr.era;
    }
    if (!menu) {
      this.sticks(dt);
      this.another();
    }
    this.jump(menu);
    // (the page's builder turns the room instead, for a ship that lies)
    bench.step(dt);
    bench.room.rotation.x = 0;
    bench.room.position.set(0, 0, 0);
    bench.room.updateMatrixWorld(true);
    if (this.atBase) this.baseFrame(dt);
    else this.shipFrame(dt);
    const { gap } = this.host;
    gap.tick();
    this.lesson.asks = gap.now && {
      ...gap.now,
      back: () => gap.back(),
      go: () => gap.fly(),
    };
    this.lesson.update(
      dt,
      this.eyes(),
      vr.bare,
      this.mode === "Build" && !menu,
    );
    this.wear(dt);
    const back = this.dim();
    vr.render(bench.scene, now);
    back();
  }
  private shipFrame(dt: number) {
    this.pull();
    const s = this.bench.state();
    // (undone while it was in the hand)
    if (this.carry?.stays && !s.holding) this.carry = null;
    if (this.version !== s.version) {
      this.version = s.version;
      const asked = this.host.gap.now?.of ?? null;
      const other = asked !== this.asked;
      this.asked = asked;
      if (other) this.real = false;
      if (asked && !this.taught) this.teach("room_take");
      if (!other && s.lying === !!this.lies) this.put();
      else this.fit();
    }
    this.carried();
    this.reach(dt);
    this.held(dt);
    this.drum.update(dt);
    this.mark();
    this.gather(dt);
    // (a button moves things)
    if (this.mode === "Auto" && ++this.shadeAt % 6 === 0)
      this.key!.shadow.needsUpdate = true;
  }
  /** Those who come along stand round the ship. */
  private gather(dt: number) {
    const now = performance.now();
    if (now > this.crew.until)
      this.crew = { ids: aboard(this.bench.state().craft), until: now + 300 };
    const { at, size } = this.ship;
    this.midst ??= at.clone();
    const gap = at.clone().sub(this.midst).setY(0);
    const far = gap.length();
    if (far > 0.01)
      this.midst.addScaledVector(gap, Math.min(1, (dt * 1.4) / far));
    const eyes = this.eyes();
    const h = this.carry && this.vr.hand(this.busy);
    const see = h
      ? new THREE.Vector3().setFromMatrixPosition(h.at)
      : at.clone().setY(at.y + Math.min(1, size * 8));
    const round = Math.max(1.15, this.wide * size + 0.7);
    const others = this.crew.ids.slice(1);
    this.people.update(dt, others, this.midst, round, eyes, see);
  }
  /** For one picture, parts that don't count are plain. What it gives back undoes it. */
  private dim() {
    const { screen, plain } = this;
    if (!screen) return () => {};
    const lit = screen.lit();
    const was: [THREE.Mesh, THREE.Mesh["material"]][] = [];
    for (const o of this.bench.parts.children) {
      if (lit.has((o.userData as { pid?: number }).pid ?? -1)) continue;
      o.traverse((x) => {
        const m = x as THREE.Mesh;
        const has = m.material;
        // (glass stays glass)
        const glass = (of: THREE.Material) => of.transparent && of.opacity < 1;
        if (!m.isMesh || [has].flat().some(glass)) return;
        was.push([m, has]);
        m.material = Array.isArray(has) ? has.map(() => plain) : plain;
      });
    }
    return () => {
      for (const [m, x] of was) m.material = x;
    };
  }
  private baseFrame(dt: number) {
    const base = this.base!;
    this.held(dt);
    base.update(dt, this.eyes());
    if (!base.stale) return;
    base.stale = false;
    this.key!.shadow.needsUpdate = true;
  }
  /** The palette goes where the hand is that has it. */
  private held(dt: number) {
    const { group } = this.shell;
    const h = this.vr.hand(this.idle);
    // (a question is at the watch: the palette is out of its way)
    group.visible = !!h && !this.vr.questioned;
    if (!h) return;
    h.at.decompose(group.position, group.quaternion, group.scale);
    group.position.copy(palmOf(h.at));
    group.updateMatrixWorld(true);
    // (the watch is on the left forearm: a palette in the right hand shrinks into that hand, not across to the other arm)
    const into = this.idle === "left" && this.vr.watch(WATCH);
    this.shell.fold(dt, into ? WATCH : null);
  }
  private carried() {
    const at = this.carry && this.point();
    if (!at) return;
    const wrist = this.wrist(this.vr.hand(this.busy)!.at);
    if (2 * Math.acos(Math.min(1, Math.abs(wrist.w))) > TURNED) did("wrist");
    this.bench.move(at, this.near, wrist);
    // (its shadow needn't be new each frame)
    if (++this.shadeAt % 4 === 0) this.key!.shadow.needsUpdate = true;
  }
  /** A box round what the beam is at, and round what the glass is about. */
  private mark() {
    const o = this.seen && !this.carry ? this.aimed : null;
    this.seen = false;
    this.palette.pointed = o ? (this.partOf(o)?.id ?? null) : null;
    const ids = this.carry ? [] : this.drum.toBox();
    let n = 0;
    for (const x of this.bench.parts.children)
      if (x === o || ids.includes((x.userData as { pid?: number }).pid ?? -1))
        this.boxRound(x, n++);
    if (o && o.parent !== this.bench.parts) this.boxRound(o, n++);
    for (; n < this.outlines.length; n++) this.outlines[n].visible = false;
    this.name(o);
  }
  private boxRound(o: THREE.Object3D, i: number) {
    let line = this.outlines[i];
    if (!line) {
      line = new THREE.LineSegments(BOX, LINE);
      line.matrixAutoUpdate = false;
      this.outlines.push(line);
      this.marks.add(line);
    }
    line.visible = true;
    const b = this.boxOf(o);
    line.matrix
      .makeScale(...b.getSize(P).toArray())
      .setPosition(b.getCenter(P))
      .premultiply(o.matrixWorld);
  }
  /** The first few times: what is pointed at, and that holding on takes it. */
  private name(o: THREE.Object3D | null) {
    const { sign } = this;
    const says = !!o && !this.screen && vrPrefs.tapped < TOLD;
    const p = says ? this.partOf(o) : null;
    sign.group.visible = !!p;
    if (!p) return;
    const name = partDef(p.part).short;
    sign.paint(name, () => {
      sign.text(name, 40, 70, 62, INK, "left", true, 780);
      sign.text("Hold to take it", 40, 150, 54, MUTE, "left", false, 780);
    });
    const eyes = this.eyes();
    const box = this.boxOf(o!);
    const at = box.getCenter(new THREE.Vector3()).applyMatrix4(o!.matrixWorld);
    const half = (box.getSize(P).length() / 2) * this.ship.size;
    const far = Math.max(0.6, at.distanceTo(eyes));
    // Over it, clear of its box, and nearer than what is behind.
    at.y += half * 0.7 + 0.05 * far;
    at.lerp(eyes, Math.min(0.5, half / far));
    sign.group.position.copy(at);
    sign.group.scale.setScalar(far * 1.2);
    sign.group.updateMatrixWorld(true);
    sign.group.lookAt(eyes);
  }
  private wear(dt: number) {
    this.wearer.wear(
      dt,
      crewMember(this.crew.ids[0] ?? "") ?? this.host.crew(),
      "stand",
      0,
      undefined,
      null,
      (w) => {
        if (!this.shell.shut)
          w.curls[this.idle === "left" ? 0 : 1] = {
            grip: 0.85,
            point: 0,
            thumb: 2,
          };
        if (this.carry || this.screen?.holding)
          w.curls[this.busy === "left" ? 0 : 1] = {
            grip: 0.3,
            point: -0.7,
            thumb: 0.4,
          };
      },
    );
  }
}
const BOX = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
const LINE = new THREE.LineBasicMaterial({ color: 0xffd23a });
/** Scratch for picking, which runs each frame. */
const HAND = new THREE.Vector3();
const WATCH = new THREE.Matrix4();
const P = new THREE.Vector3();
const Q = new THREE.Vector3();
const AT = new THREE.Vector3();
const A = new THREE.Vector3();
const B = new THREE.Vector3();
const C = new THREE.Vector3();
const TRI = new THREE.Triangle(A, B, C);
const RAY = new THREE.Ray();
const INVERSE = new THREE.Matrix4();
/** A mesh's triangles, one after another, in A, B and C. */
function eachTriangle(g: THREE.BufferGeometry, f: () => void) {
  const at = g.attributes.position;
  const { index } = g;
  const n = index ? index.count : at.count;
  for (let i = 0; i + 2 < n; i += 3) {
    A.fromBufferAttribute(at, index ? index.getX(i) : i);
    B.fromBufferAttribute(at, index ? index.getX(i + 1) : i + 1);
    C.fromBufferAttribute(at, index ? index.getX(i + 2) : i + 2);
    f();
  }
}
/** How far along a ray (world) a part's shape is first met, if nearer than best. */
function hitShape(o: THREE.Object3D, ray: THREE.Ray, best: number) {
  o.traverseVisible((x) => {
    const m = x as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    RAY.copy(ray).applyMatrix4(INVERSE.copy(m.matrixWorld).invert());
    if (!RAY.intersectsBox(g.boundingBox!)) return;
    eachTriangle(g, () => {
      if (!RAY.intersectTriangle(A, B, C, false, Q)) return;
      best = Math.min(
        best,
        Q.applyMatrix4(m.matrixWorld).distanceTo(ray.origin),
      );
    });
  });
  return best;
}
/** How near a point (world) a part's shape comes, if nearer than best. */
function nearShape(o: THREE.Object3D, p: THREE.Vector3, best: number) {
  o.traverseVisible((x) => {
    const m = x as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    AT.copy(p).applyMatrix4(INVERSE.copy(m.matrixWorld).invert());
    const size = m.matrixWorld.getMaxScaleOnAxis();
    if (g.boundingBox!.distanceToPoint(AT) * size >= best) return;
    eachTriangle(g, () => {
      TRI.closestPointToPoint(AT, Q);
      best = Math.min(best, Q.applyMatrix4(m.matrixWorld).distanceTo(p));
    });
  });
  return best;
}
/** Which way a hand points, seen from above (null: up or down, which is no way). */
const turnOf = (m: THREE.Matrix4) => {
  const q = new THREE.Quaternion();
  m.decompose(new THREE.Vector3(), q, new THREE.Vector3());
  return q;
};
/** The trigger and the grip of a controller; the grip closes and opens where the hand does (vr.ts). */
const buttonsDown = (pad?: Gamepad, was = [true, true]) => [
  !!pad?.buttons[0]?.pressed,
  (pad?.buttons[1]?.value ?? 0) > (was[1] ? 0.35 : 0.6),
];
const rayOf = (hand: THREE.Matrix4) =>
  new THREE.Raycaster(
    new THREE.Vector3().setFromMatrixPosition(hand),
    new THREE.Vector3(0, 0, -1).transformDirection(hand),
  );
