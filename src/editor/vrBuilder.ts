import * as THREE from "three/webgpu";
import { crewMember, type CrewMember } from "../crew/roster";
import type { Aim, Target } from "../render/vrPanel";
import type { VrView } from "../render/vr";
import { Wearer } from "../render/vrAvatar";
import { palmOf, pulse, stickOf, type Hold } from "../render/vrHold";
import { Landing } from "../render/vrLanding";
import { vrPrefs } from "../render/vrPrefs";
import type { Craft, CraftPart } from "../vessel/craft";
import type { Bench } from "./bench";
import { VrBase, type VrBaseHost } from "./vrBase";
import { VrAuto } from "./vrAuto";
import { VrCargo } from "./vrCargo";
import { VrCrew, aboard } from "./vrCrew";
import { Shell, type Mode, type VrDrum } from "./vrDrum";
import { VrPalette } from "./vrPalette";
import { VrPeople } from "./vrPeople";
import type { VrScreen } from "./vrScreen";

/**
 * The builder in a headset: the ship as a model on a stand, built by hand. One hand holds the palette (vrPalette.ts); the other
 * takes parts from it or off the ship, by its grip or its trigger, and where it lets go near a free point or a side they
 * click on. A hand that closes on nothing takes hold of the model: both of them turn it and make it larger. What is built, and
 * by which rules, is the page's builder (editor.ts, bench.ts).
 */
/** How large the ship is to begin with, m, and the largest it gets: itself. */
const TOY = 1.25;
const STAND = { x: 0.12, z: -1 };
/** How near is near: m for a hand, and at least so much of the ship at its own size. */
const NEAR = 0.1;
const NEAR_REAL = 0.5;
/** How far ahead of a hand it holds things, m. */
const REACH = 0.1;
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
  /** The launch site, for the table. */
  base: Omit<VrBaseHost, "leave" | "ship">;
}

export class VrBuilder {
  readonly palette: VrPalette;
  /** The table with the base on it, once it has been asked for. */
  base: VrBase | null = null;
  private readonly shell = new Shell((m) => this.go(m));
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
  private warm = false;
  /** Where the player's room is on this floor. */
  private readonly place = new THREE.Matrix4();
  private readonly wearer: Wearer;
  private readonly landing = new Landing();
  readonly floorRing = true;
  private readonly stand = new THREE.Group();
  private readonly leg: THREE.Mesh;
  private readonly outline: THREE.LineSegments;
  private readonly boxes = new WeakMap<THREE.Object3D, THREE.Box3>();
  private readonly ship: Where = {
    at: new THREE.Vector3(),
    yaw: 0,
    size: 0.06,
  };
  private real = false;
  /** What is carried: how far ahead of the hand, and when it was taken. fresh: out of the palette. */
  private carry: { far: number; since: number; fresh: boolean } | null = null;
  /** Hands that hold the model, and where each was when that began, the ship with them. */
  private readonly grips = new Map<Side, THREE.Vector3>();
  private from: (Where & { hands: THREE.Vector3[] }) | null = null;
  private readonly pushed = { x: false, y: false, turn: false };
  private aimed: THREE.Object3D | null = null;
  private seen = false;
  private shadeAt = 0;
  private key: THREE.DirectionalLight | null = null;
  private lamp: { at: THREE.Vector3; box: number[]; cast: boolean } | null =
    null;
  private version = -1;

  constructor(
    private readonly vr: VrView,
    private readonly bench: Bench,
    private readonly host: BuilderHost,
  ) {
    this.palette = new VrPalette(this.shell, bench, {
      take: (d) => {
        this.hold(REACH, true);
        this.bench.take(d, this.point()!, this.near);
      },
      release: () => this.release(),
      ships: () => host.ships(),
      open: (c) => {
        host.open(c);
        this.fit();
      },
      rollOut: () => host.rollOut(),
      size: () => {
        this.real = !this.real;
        this.fit();
      },
      real: () => this.real,
    });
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
    this.outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0xffd23a }),
    );
    this.outline.matrixAutoUpdate = false;
  }

  /** The hand the palette is in, and the one that works. */
  private get idle(): Side {
    return vrPrefs.swap ? "right" : "left";
  }
  private get busy(): Side {
    return vrPrefs.swap ? "left" : "right";
  }
  /** How near is near, m of the ship. */
  private get near() {
    return Math.max(NEAR / this.ship.size, NEAR_REAL);
  }
  /** Whether that hand points at things. */
  beam(side: Side | "none") {
    return side !== this.idle && !this.carry && !this.landing.on;
  }

  private begin() {
    this.on = true;
    this.warm = false;
    this.place.identity();
    this.vr.recenter();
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
      this.outline,
      this.landing.group,
      this.people.group,
    );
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
    this.key.castShadow = vrPrefs.shadows;
    this.key.shadow.autoUpdate = false;
    this.fit();
  }
  /** Back to the page, or to the pad. */
  end() {
    if (!this.on) return;
    this.go("Build");
    this.palette.sleep();
    this.people.clear();
    this.midst = null;
    this.on = false;
    this.carry = null;
    this.grips.clear();
    this.wearer.hide();
    for (const o of [
      this.shell.group,
      this.stand,
      this.outline,
      this.landing.group,
      this.people.group,
    ])
      o.removeFromParent();
    this.shine(this.lamp!.at, this.lamp!.box);
    this.key!.castShadow = this.lamp!.cast;
    this.key!.shadow.autoUpdate = true;
    this.key!.target.position.set(0, 0, 0);
    this.bench.end();
  }
  /** The lower buttons of the hands. */
  press(key: string) {
    if (this.atBase) this.base!.press(key);
    else if (key === "a") this.bench.tools.undo();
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
    if (mode === "Base" && !this.host.base.site())
      return this.drum.say("Choose a launch site first");
    this.drum.sleep();
    this.grips.clear();
    this.from = null;
    const table = mode === "Base";
    if (table || this.atBase) this.lay(table);
    this.mode = mode;
    this.make(mode);
    this.drum.wake();
  }
  private make(mode: Mode) {
    const host = {
      bench: this.bench,
      at: () => this.under(),
      hand: () => this.vr.hand(this.busy)?.at ?? null,
    };
    const { screens, shell } = this;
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
    this.warm = false;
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
  private hold(far: number, fresh: boolean) {
    this.carry = { far, since: performance.now(), fresh };
  }
  private release() {
    const { carry } = this;
    if (!carry) return;
    this.carry = null;
    const h = this.vr.hand(this.busy);
    const quick = carry.fresh && performance.now() - carry.since < 250;
    if (quick) this.palette.say("Hold on to a part, and let go at the ship");
    this.bench.drop(quick || (!!h && this.palette.holds(palmOf(h.at))));
    this.key!.shadow.needsUpdate = true;
  }

  /** The box round a part, in its own axes. */
  private boxOf(o: THREE.Object3D) {
    let b = this.boxes.get(o);
    if (!b) {
      b = new THREE.Box3();
      const inv = o.matrixWorld.clone().invert();
      const one = new THREE.Box3();
      o.traverse((x) => {
        const g = (x as THREE.Mesh).geometry as
          THREE.BufferGeometry | undefined;
        if (!g || !(x as THREE.Mesh).isMesh) return;
        if (!g.boundingBox) g.computeBoundingBox();
        b!.union(
          one
            .copy(g.boundingBox!)
            .applyMatrix4(inv.clone().multiply(x.matrixWorld)),
        );
      });
      this.boxes.set(o, b);
    }
    return b;
  }
  /** The part a ray meets first, of those that count: by the boxes round them, which is quick. */
  private pick(ray: THREE.Ray, lit?: Set<number>) {
    let best: { o: THREE.Object3D; far: number } | null = null;
    const at = new THREE.Vector3();
    const { parts, loose } = this.bench;
    for (const o of [...parts.children, ...loose.children]) {
      const { pid, loose: l } = o.userData as { pid?: number; loose?: number };
      if (pid === undefined && l === undefined) continue;
      if (lit && !lit.has(pid ?? -1)) continue;
      const b = this.boxOf(o);
      if (b.isEmpty()) continue;
      const r = ray.clone().applyMatrix4(o.matrixWorld.clone().invert());
      if (!r.intersectBox(b, at)) continue;
      const far = b.containsPoint(r.origin)
        ? 0
        : at.applyMatrix4(o.matrixWorld).distanceTo(ray.origin);
      if (far < (best?.far ?? Infinity)) best = { o, far };
    }
    return best;
  }
  private take(o: THREE.Object3D, far: number) {
    this.hold(Math.max(0.03, far), false);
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
        this.take(hit.o, hit.far - from.distanceTo(ray.ray.origin));
      },
      drag: () => {},
      drop: () => this.release(),
    };
  };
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
    if (screen)
      return screen.holding ? [this.screenAim] : [screen.aim, this.screenAim];
    return [this.palette.aim, this.shipAim];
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
    } else if (side === this.busy && !this.carry) {
      const ray = rayOf(at);
      const d = this.palette.partAt(ray);
      const hit = d ? null : this.pick(ray.ray);
      if (d) {
        this.hold(REACH, true);
        this.bench.take(d, this.point()!, this.near);
      } else if (hit && hit.far < 0.15) this.take(hit.o, hit.far);
      if (this.carry) return { move: () => {}, drop: () => this.release() };
    }
    if (this.carry && side === this.busy) return null;
    this.grips.set(side, palmOf(at));
    this.from = null;
    return {
      move: (m) => void this.grips.set(side, palmOf(m)),
      drop: () => {
        this.grips.delete(side);
        this.from = null;
      },
    };
  }
  /** One hand moves the model, two also turn it and change its size. */
  private pull() {
    const hands = [...this.grips.values()].map((p) => p.clone());
    if (!hands.length) return;
    const { ship } = this;
    this.from ??= {
      at: ship.at.clone(),
      yaw: ship.yaw,
      size: ship.size,
      hands,
    };
    const { from } = this;
    const mid = (h: THREE.Vector3[]) =>
      h.length > 1 ? h[0].clone().add(h[1]).multiplyScalar(0.5) : h[0];
    let k = 1;
    let turn = 0;
    if (hands.length > 1) {
      const a = from.hands[1].clone().sub(from.hands[0]);
      const b = hands[1].clone().sub(hands[0]);
      const size = Math.max(
        0.01,
        Math.min(1, (from.size * b.length()) / Math.max(0.05, a.length())),
      );
      k = size / from.size;
      turn = Math.atan2(-b.z, b.x) - Math.atan2(-a.z, a.x);
    }
    ship.at
      .copy(from.at)
      .sub(mid(from.hands))
      .multiplyScalar(k)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), turn)
      .add(mid(hands));
    ship.at.y = Math.max(0, ship.at.y);
    ship.size = from.size * k;
    ship.yaw = from.yaw + turn;
    this.real = ship.size > 0.999;
    this.put();
  }

  /** The sticks: the palette's hand turns it, the other the ship or what it holds. */
  private sticks(dt: number) {
    const flick = (key: "x" | "y" | "turn", v: number) => {
      const was = this.pushed[key];
      this.pushed[key] = Math.abs(v) > (was ? 0.35 : 0.65);
      return this.pushed[key] && !was ? Math.sign(v) : 0;
    };
    const axes = (s: Side) => {
      return stickOf(this.vr.hand(s)?.pad);
    };
    if (this.landing.on) return;
    const [x, y] = axes(this.idle);
    const across = Math.abs(x) > Math.abs(y);
    const side = flick("x", across ? x : 0);
    const page = flick("y", across ? 0 : y);
    if (side) this.drum.turn(side);
    if (page) this.drum.leaf(page);
    if (side || page) pulse(this.vr.hand(this.idle)?.pad, 0.3, 20);
    const [turn] = axes(this.busy);
    const step = flick("turn", turn);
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
    if (!this.warm) {
      if (this.atBase && !this.base!.ready) return vr.render(null, now);
      this.warm = vr.warmed(bench.scene, (build) => build());
      if (!this.warm) return vr.render(null, now);
    }
    if (!menu) this.sticks(dt);
    this.jump(menu);
    // (the page's builder turns the room instead, for a ship that lies)
    bench.step(dt);
    bench.room.rotation.x = 0;
    bench.room.position.set(0, 0, 0);
    bench.room.updateMatrixWorld(true);
    if (this.atBase) this.baseFrame(dt);
    else this.shipFrame(dt);
    this.wear(dt);
    const back = this.dim();
    vr.render(bench.scene, now);
    back();
  }
  private shipFrame(dt: number) {
    this.pull();
    const s = this.bench.state();
    if (this.version !== s.version) {
      this.version = s.version;
      if (s.lying === !!this.lies) this.put();
      else this.fit();
    }
    this.carried();
    this.held();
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
    const eyes = this.vr.headAt().at.applyMatrix4(this.place);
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
    this.held();
    base.update(dt, this.vr.headAt().at.applyMatrix4(this.place));
    if (!base.stale) return;
    base.stale = false;
    this.key!.shadow.needsUpdate = true;
  }
  /** The palette goes where the hand is that has it. */
  private held() {
    const { group } = this.shell;
    const h = this.vr.hand(this.idle);
    group.visible = !!h;
    if (!h) return;
    h.at.decompose(group.position, group.quaternion, group.scale);
    group.position.copy(palmOf(h.at));
    group.updateMatrixWorld(true);
  }
  private carried() {
    const at = this.carry && this.point();
    if (!at) return;
    this.bench.move(at, this.near);
    // (its shadow needn't be new each frame)
    if (++this.shadeAt % 4 === 0) this.key!.shadow.needsUpdate = true;
  }
  /** A box round what the beam is at. */
  private mark() {
    const o = this.seen && !this.carry ? this.aimed : null;
    this.seen = false;
    this.outline.visible = !!o;
    if (!o) return;
    const b = this.boxOf(o);
    this.outline.matrix
      .compose(
        b.getCenter(new THREE.Vector3()),
        new THREE.Quaternion(),
        b.getSize(new THREE.Vector3()),
      )
      .premultiply(o.matrixWorld);
  }
  private wear(dt: number) {
    this.wearer.wear(
      dt,
      crewMember(this.crew.ids[0] ?? "") ?? this.host.crew(),
      "stand",
      0,
      undefined,
      false,
      (w) => {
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
const rayOf = (hand: THREE.Matrix4) =>
  new THREE.Raycaster(
    new THREE.Vector3().setFromMatrixPosition(hand),
    new THREE.Vector3(0, 0, -1).transformDirection(hand),
  );
