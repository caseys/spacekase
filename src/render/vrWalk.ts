import * as THREE from "three/webgpu";
import { footstep } from "../audio/suit";
import { gearOf, localTo, type Gear } from "../sim/surroundings";
import {
  ARM_W,
  WAY,
  bridgeOf,
  crewRoute,
  landing,
  towerPlan,
  type CrewRoute,
  type TowerPlan,
} from "../sim/tower";
import type { Vec3 } from "../sim/vec";
import { wayUp, type PadKind } from "../terrain/ground";
import type { Compiled } from "../vessel/craft";
import type { PadGear } from "./padGear";
import type { Beside } from "./vrField";
import { handleAt, hatchesOn } from "./hatchSwing";
import { handAt } from "./hatchWay";
import { Climb } from "./vrClimb";
import { palmOf, type Hold } from "./vrHold";
import { Board, type Target } from "./vrPanel";

/**
 * On foot at the pad in VR: from the booth over the gangway, round the tower, up its lift and out along the walkway to
 * the ship's hatch. All in the gear's frame (sim/tower.ts): x north, y up from the deck, z east. It is the player's head
 * that walks: steps taken in the room count as much as the stick's.
 */
/** Where the booth stands: on the deck, if the pad has one to walk on. */
const homeOf = (pad: PadKind) =>
  pad.heavy
    ? { x: 9, z: -12 }
    : pad.level === 1
      ? { x: -8, z: 7 }
      : { x: -14, z: 9 };
const SPEED = 2.3; // m/s
const BODY = 0.16; // how far a body keeps from a wall
const STEP = 0.4; // up or down at once
const CAR = { v: 2.6, a: 1.4, in: 0.6 }; // the lift: m/s, m/s², and how far from its middle one can stand
const DOOR_T = 1.1; // s for its door to open

export interface WalkHost {
  /** The ship on the pad can be sat in. */
  cabin(): boolean;
  board(): void;
  press(): void;
  /** The ship on the pad, as drawn. */
  ship(): THREE.Object3D;
  /** The player's place, as last drawn (world). */
  place(): THREE.Matrix4;
}

export class PadWalk {
  /** The gear's frame in the scene; whoever draws the pad says where that is. */
  readonly group = new THREE.Group();
  /** Where the booth stands in it, facing the ship. */
  readonly booth = new THREE.Group();
  /** The middle of the player's place, and which way its ahead is turned. */
  readonly at = new THREE.Vector3();
  yaw = 0;
  private made: {
    ship: Compiled;
    pad: PadKind;
    plan: TowerPlan;
    gear: Gear;
    /** The crew go up inside the heavy tower. */
    way: CrewRoute | null;
    /** It stands on its wheels somewhere else: no pad here, only level ground, and the ship along x. */
    field: Beside | null;
  } | null = null;
  /** Where the head last stood well. */
  private readonly ok = new THREE.Vector2();
  private stride = 0;
  /** How fast they walk, m/s. */
  pace = 0;
  private liftTo = 1;
  private liftV = 0;
  private riding = false;
  /** Their hands on the ship or the tower. */
  readonly climb = new Climb();
  private readonly button = new Board(0.3, 0.24, 520, 416);
  /** Outside the lift, at whichever end they are: it calls the car there. */
  private readonly call = new Board(0.24, 0.2, 480, 400);
  private readonly hatch = new Board(0.5, 0.24, 1000, 480);
  private readonly sign = new Board(0.9, 0.26, 1080, 312);

  constructor(
    private readonly gear: PadGear,
    private readonly host: WalkHost,
  ) {
    this.group.matrixAutoUpdate = false;
    this.group.add(
      this.booth,
      this.button.mesh,
      this.call.mesh,
      this.hatch.mesh,
      this.sign.mesh,
    );
  }

  /** The ship there now, and its pad. Another tower: whoever was up the old one is back at the booth. */
  set(ship: Compiled, pad: PadKind, field: Beside | null) {
    const was = this.made;
    if (was?.ship === ship && was.pad === pad && !was.field === !field) return;
    const plan = towerPlan(ship);
    const first = was?.pad !== pad || !!was.field || !!field;
    const way = field ? null : crewRoute(plan, pad);
    this.made = { ship, pad, plan, gear: gearOf(ship, pad), way, field };
    this.liftTo = 1;
    this.liftV = 0;
    if (this.climb.high) this.home();
    const b = bridgeOf(pad);
    const { x: hx, z: hz } = field ? { x: 3, z: field.reach + 6 } : homeOf(pad);
    this.booth.position.set(hx, this.low(hx, hz), hz);
    this.booth.rotation.y = this.toShip();
    if (first || !this.atBooth) this.home();
    if (b) {
      this.sign.mesh.position.set(b.x + b.w + 0.55, 1.5, pad.trench + 0.7);
      this.sign.mesh.rotation.y = Math.atan2(hx - b.x, hz - pad.trench);
    }
    const { walk, zc } = plan;
    if (way) return this.boards(way);
    this.button.mesh.rotation.y = -Math.PI / 2;
    this.button.mesh.position.set(0.8, 0, zc + 0.25);
    // Beside the hatch, for whoever comes along the walkway.
    const z = walk.ext ? walk.ext.end - 0.05 : walk.L - 0.7;
    const x = walk.ext ? 0 : ARM_W - 0.02;
    const c = Math.cos(walk.yaw);
    const s = Math.sin(walk.yaw);
    this.hatch.mesh.position.set(
      walk.px + x * c + z * s,
      walk.y + 1.4,
      walk.pz - x * s + z * c,
    );
    this.hatch.mesh.rotation.y = walk.yaw + (walk.ext ? Math.PI : -Math.PI / 2);
  }
  /** The lift's key on its side wall, and the hatch's board in the cabin, beside the door. */
  private boards({ flip, zc, y, cabin }: CrewRoute) {
    const { lift, cabin: R } = WAY;
    this.button.mesh.position.set(flip * lift.x, 0, zc + lift.half - 0.14);
    this.button.mesh.rotation.y = Math.PI;
    const a = 0.45;
    const r = R - 0.12;
    this.hatch.mesh.position.set(
      flip * (cabin.x + r * Math.sin(a)),
      y + 1.4,
      cabin.z + r * Math.cos(a),
    );
    this.hatch.mesh.rotation.y = flip * a + Math.PI;
  }
  private toShip() {
    return Math.atan2(this.booth.position.x, this.booth.position.z);
  }
  home() {
    this.at.copy(this.booth.position);
    this.yaw = this.toShip();
    this.ok.set(this.at.x, this.at.z);
    this.riding = false;
    this.climb.reset();
  }
  /** Out of the ship's hatch: on the walkway beside it, facing it; beside a runway, at the booth. False: no walkway reaches it. */
  toHatch() {
    if (!this.made?.field && !(this.tower && this.gear.inPlace)) return false;
    this.home();
    if (!this.made || !this.tower) return true;
    const { walk } = this.made.plan;
    const { way } = this.made;
    const along = walk.ext ? walk.ext.end - 0.45 : walk.L - 1.1;
    this.at.set(
      walk.px + along * Math.sin(walk.yaw),
      walk.y,
      walk.pz + along * Math.cos(walk.yaw),
    );
    if (way) this.at.set(way.flip * way.cabin.x, way.y, way.cabin.z);
    this.ok.set(this.at.x, this.at.z);
    this.yaw = Math.atan2(this.at.x, this.at.z);
    this.gear.lift.at = this.liftTo = 1;
    return true;
  }
  get atBooth() {
    return this.at.distanceTo(this.booth.position) < 3;
  }
  /** Where the player's place is in the scene. */
  get matrix() {
    return new THREE.Matrix4()
      .makeRotationY(this.yaw)
      .setPosition(this.at)
      .premultiply(this.group.matrixWorld);
  }
  private get tower() {
    return !!this.made && !this.made.pad.slab && !this.made.field;
  }

  // ---- What can be stood on -------------------------------------------------------------------------
  /** The ground and the deck, without what stands on it. */
  private low(x: number, z: number): number {
    const { pad, field } = this.made!;
    if (field) return 0;
    if (!pad.heavy && Math.abs(x) < pad.half && Math.abs(z) < pad.half)
      return pad.slab ? pad.slab - pad.raise : 0;
    const up = wayUp(pad, x, -z);
    return up - pad.raise;
  }
  private inCar(x: number, z: number, by = CAR.in) {
    if (!this.tower) return false;
    const { way, plan } = this.made!;
    if (way) {
      by += WAY.lift.half - 0.85; // (it is wider than the other)
      return Math.abs(this.outOf(way, x)) < by && Math.abs(z - way.zc) < by;
    }
    return Math.abs(x) < by && Math.abs(z - plan.zc) < by;
  }
  /** How far from the middle of the tower's own lift: + toward the way in at its foot, − toward the gallery. */
  private outOf(way: CrewRoute, x: number) {
    return way.flip * x - WAY.lift.x;
  }
  /** The tower's own lift is in the way there: its shaft, but for the car and the side of it that is open. */
  private shaft(way: CrewRoute, x: number, z: number, y: number) {
    const u = this.outOf(way, x);
    const { half } = WAY.lift;
    const { at } = this.gear.lift;
    const there = Math.abs(this.gear.carFloor() - y) < STEP && this.liftV === 0;
    const out = half + 0.2 + BODY;
    if (Math.abs(u) > out || Math.abs(z - way.zc) > out) return false;
    if (this.inCar(x, z)) return !there && !this.riding;
    if (!there || Math.abs(z - way.zc) > 0.9) return true;
    return u > 0 ? at !== 0 : at !== 1;
  }
  /** The floor under x, z for feet at y (null: none that can be reached by a step). */
  private floor(x: number, z: number, y: number): number | null {
    const { pad, plan, gear, way, field } = this.made!;
    if (field) return Math.hypot(x, z) < 62 ? 0 : null;
    const floors: number[] = [];
    const trench =
      pad.trench > 0 && Math.abs(z) < pad.trench && Math.abs(x) < pad.half + 30;
    if (!trench && Math.hypot(x, z) < 62) floors.push(this.low(x, z));
    if (this.tower) {
      const p: Vec3 = [x, y, z];
      for (const b of gear.floors) {
        if (b.arm && !this.gear.inPlace) continue;
        const q = localTo(b, p);
        if (q[0] > b.x[0] && q[0] < b.x[1] && q[2] > b.z[0] && q[2] < b.z[1])
          floors.push(b.y[1]);
      }
      const { zc, S, walk } = plan;
      const [x0, x1] = landing(walk, S);
      if (!way && x > x0 && x < x1 && z > zc + 0.8 && z < walk.pz + 0.55)
        floors.push(walk.y);
      if (this.inCar(x, z, 0.85)) floors.push(this.gear.carFloor());
    }
    const can = floors.filter((f) => Math.abs(f - y) <= STEP);
    return can.length ? Math.max(...can) : null;
  }
  /** Something stands there, for a body whose feet are at y. */
  private blocked(x: number, z: number, y: number): boolean {
    const { plan, gear, way, field } = this.made!;
    if (field) return Math.abs(x) < field.half + 0.5 && Math.abs(z) < 1;
    const ship = Math.hypot(x, z) < plan.hold.r + 0.7 && y < 3;
    if (
      ship ||
      gear.feet.some(
        (f) => y < f.h && Math.hypot(x - f.x, z - f.z) < f.r + BODY,
      )
    )
      return true;
    if (!this.tower) return false;
    if (way ? this.shaft(way, x, z, y) : this.mast(x, z, y)) return true;
    if (this.inCar(x, z)) return false;
    return gear.walls.some((b, i) => {
      if (
        (!i && !way) ||
        (b.arm && !this.gear.inPlace) ||
        b.y[0] > y + 1.6 ||
        b.y[1] < y + STEP
      )
        return false; // (the slim mast's first is the mast itself)
      const q = localTo(b, [x, y, z]);
      return (
        q[0] > b.x[0] - BODY &&
        q[0] < b.x[1] + BODY &&
        q[2] > b.z[0] - BODY &&
        q[2] < b.z[1] + BODY
      );
    });
  }
  /** The slim mast is in the way there, but for its lift and the side of it that is open. */
  private mast(x: number, z: number, y: number): boolean {
    const { zc, S } = this.made!.plan;
    const { lift } = this.gear;
    const there = Math.abs(this.gear.carFloor() - y) < STEP && this.liftV === 0;
    // Inside the car, and through whichever side of it is open.
    if (this.inCar(x, z)) return !there && !this.riding;
    if (Math.abs(x) < 0.42 && there) {
      if (z > zc && z < zc + S + 0.35) return lift.at !== 1;
      if (z < zc && z > zc - S - 0.35) return lift.at !== 0 || lift.door < 0.8;
    }
    return Math.abs(x) < S + BODY && Math.abs(z - zc) < S + BODY;
  }
  /** The booth's console, and the rail behind whoever stands at it. */
  private furniture(x: number, z: number) {
    if (Math.abs(this.at.y - this.booth.position.y) > 2) return false; // (up on the tower)
    const q = new THREE.Vector3(x, 0, z)
      .sub(this.booth.position)
      .applyAxisAngle(UP, -this.booth.rotation.y);
    const r = Math.hypot(q.x, q.z);
    return (
      (Math.abs(q.x) < 0.5 && q.z < -0.38 && q.z > -1.05) ||
      (Math.abs(r - 1.42) < BODY && q.z > -0.2)
    );
  }
  private free(x: number, z: number) {
    return (
      this.floor(x, z, this.at.y) !== null &&
      !this.blocked(x, z, this.at.y) &&
      !this.furniture(x, z)
    );
  }

  // ---- Walking -----------------------------------------------------------------------------------------
  /**
   * stick: to the right and ahead, -1..1, as the player looks. turn: rad, to the left. head: where it is in their place, and
   * which way it looks there (about up).
   */
  update(
    dt: number,
    stick: { x: number; y: number; turn: number },
    head: { x: number; z: number; yaw: number },
  ) {
    if (!this.made) return;
    this.moveLift(dt);
    this.pace = 0;
    const { climb } = this;
    if (climb.holding) {
      this.at.copy(
        climb.origin(new THREE.Quaternion().setFromAxisAngle(UP, this.yaw)),
      );
      return this.draw();
    }
    const off = () =>
      new THREE.Vector3(head.x, 0, head.z).applyAxisAngle(UP, this.yaw);
    let h = off();
    if (stick.turn) {
      // About the head, so that only the world turns.
      this.yaw += stick.turn;
      const n = off();
      this.at.x += h.x - n.x;
      this.at.z += h.z - n.z;
      h = n;
    }
    const hx = this.at.x + h.x;
    const hz = this.at.z + h.z;
    if (climb.high) {
      this.drop(dt, stick, head.yaw, hx, hz);
      return this.draw();
    }
    let [x, z] = this.free(hx, hz) ? [hx, hz] : [this.ok.x, this.ok.y]; // a step in the room into a wall goes nowhere
    const l = Math.min(1, Math.hypot(stick.x, stick.y));
    if (l > 0) {
      // Along the wall, if not through it: the way nearest to the one meant.
      const way = this.yaw + head.yaw - Math.atan2(stick.x, stick.y);
      for (const a of [0, 0.35, -0.35, 0.8, -0.8, 1.25, -1.25]) {
        const d = SPEED * l * dt * Math.cos(a);
        const [u, w] = [x - Math.sin(way + a) * d, z - Math.cos(way + a) * d];
        if (!this.free(u, w)) continue;
        this.walked(Math.hypot(u - x, w - z));
        this.pace = SPEED * l * Math.cos(a);
        [x, z] = [u, w];
        break;
      }
    }
    this.ok.set(x, z);
    this.at.x = x - h.x;
    this.at.z = z - h.z;
    this.riding =
      this.inCar(x, z, 0.75) &&
      Math.abs(this.gear.carFloor() - this.at.y) < STEP;
    const to = this.riding ? this.gear.carFloor() : this.floor(x, z, this.at.y);
    if (to !== null)
      this.at.y =
        this.riding && this.liftV
          ? to
          : this.at.y + (to - this.at.y) * Math.min(1, dt * 12);
    this.draw();
  }
  private get solids() {
    return [this.host.ship(), ...(this.made!.field ? [] : [this.gear.group])];
  }
  /** They have let go: down to what is under them, which may be the ship, and about on that. x, z: their head. */
  private drop(
    dt: number,
    stick: { x: number; y: number },
    look: number,
    x: number,
    z: number,
  ) {
    const { climb, at } = this;
    const top = (x: number, z: number) =>
      climb.under(
        new THREE.Vector3(x, at.y + STEP, z),
        this.solids,
        this.group.matrixWorld,
      ) ?? -Infinity;
    const l = Math.min(1, Math.hypot(stick.x, stick.y));
    if (l > 0 && !climb.fall) {
      const way = this.yaw + look - Math.atan2(stick.x, stick.y);
      const d = SPEED * 0.5 * l * dt;
      at.x -= Math.sin(way) * d;
      at.z -= Math.cos(way) * d;
      x -= Math.sin(way) * d;
      z -= Math.cos(way) * d;
      this.pace = SPEED * 0.5 * l;
      this.walked(d);
    }
    const ground = this.floor(x, z, at.y) ?? this.low(x, z);
    const hull = top(x, z);
    const to = Math.max(hull, ground);
    if (at.y > to + 0.02) {
      climb.fall = Math.min(6, climb.fall + 9.8 * dt);
      at.y = Math.max(to, at.y - climb.fall * dt);
      return;
    }
    if (climb.fall > 1.5) footstep("hard", 0.6);
    climb.fall = 0;
    at.y += (to - at.y) * Math.min(1, dt * 12);
    if (hull > ground + 0.05) return;
    if (this.free(x, z)) {
      this.ok.set(x, z);
      climb.high = false;
      return;
    }
    // Down beside the ship with no room to stand: out to where there was.
    const k = Math.min(1, dt * 4);
    at.x += (this.ok.x - x) * k;
    at.z += (this.ok.y - z) * k;
  }
  private walked(d: number) {
    this.stride += d;
    if (this.stride < 0.75) return;
    this.stride = 0;
    footstep("hard", 0.35);
  }

  // ---- The lift ------------------------------------------------------------------------------------------
  private moveLift(dt: number) {
    if (!this.tower) return;
    const { lift } = this.gear;
    const { plan, pad } = this.made!;
    const up = this.at.y > plan.walk.y - 1;
    // It comes for whoever walks up to it: below once they are on the tower's side, above as they step out of the ship.
    if (!this.riding && !this.liftV) {
      if (up) this.liftTo = 1;
      else if (this.ok.y < -pad.trench) this.liftTo = 0;
    }
    const long = Math.max(0.1, plan.walk.y - this.gear.carFloor(0));
    const left = Math.abs(this.liftTo - lift.at) * long;
    if (left > 0) {
      if (lift.door > 0) lift.door = Math.max(0, lift.door - dt / DOOR_T);
      else {
        this.liftV = Math.max(
          0.15,
          Math.min(CAR.v, this.liftV + CAR.a * dt, Math.sqrt(2 * CAR.a * left)),
        );
        const d = this.liftV * dt;
        if (d < left) lift.at += (Math.sign(this.liftTo - lift.at) * d) / long;
        else {
          lift.at = this.liftTo;
          this.liftV = 0;
        }
      }
    } else if (!lift.at && lift.door < 1 && !this.made!.way)
      // (that one has no door)
      lift.door = Math.min(1, lift.door + dt / DOOR_T);
  }
  private go() {
    if (this.liftV || this.gear.lift.at !== this.liftTo) return;
    this.send(1 - this.liftTo);
  }

  // ---- What can be pressed --------------------------------------------------------------------------------
  /** The door in the ship's side by the white room, if it has one that swings. */
  private door() {
    if (!this.tower || !this.gear.inPlace || !this.host.cabin()) return;
    const by = this.hatch.mesh.getWorldPosition(new THREE.Vector3());
    return hatchesOn(this.host.ship()).find(
      (h) => h.parent!.getWorldPosition(new THREE.Vector3()).distanceTo(by) < 3,
    );
  }
  /** Into its seat, by hand. */
  enter() {
    this.home();
    this.host.board();
  }
  /** In through the open hatch: it shuts behind them. */
  private climbIn(h: THREE.Object3D) {
    delete h.userData.hand;
    this.enter();
  }
  /** A hand at the hatch: its handle, or, once it is open, the way through. */
  grab(hand: THREE.Matrix4): Hold | null {
    const p = palmOf(hand);
    const mid = (h: THREE.Object3D) =>
      h.parent!.getWorldPosition(new THREE.Vector3());
    // The one at the end of the walkway, or whichever they have climbed up to.
    const h =
      this.door() ??
      (this.host.cabin()
        ? hatchesOn(this.host.ship()).find((h) => mid(h).distanceTo(p) < 0.6)
        : undefined);
    const hold = () =>
      this.climb.grab(
        hand,
        this.solids,
        this.group.matrixWorld,
        () => this.host.place(),
        true,
      );
    const way = h && handAt(h, hand, () => this.climbIn(h));
    return way === undefined ? hold() : way;
  }
  /** The same from out of reach, by pointing and the trigger. */
  private point(ray: THREE.Raycaster) {
    const h = this.door();
    if (!h) return null;
    const middle = h.parent!.getWorldPosition(new THREE.Vector3());
    const open = (h.userData.open ?? 0) > 0.9;
    const to = open ? middle : handleAt(h);
    const far = to.distanceTo(ray.ray.origin);
    if (far > 3 || ray.ray.distanceToPoint(to) > (open ? 0.35 : 0.2))
      return null;
    const swing = () => {
      h.userData.hand = 1;
      h.userData.minded = performance.now();
    };
    return { far, press: () => (open ? this.climbIn(h) : swing()) };
  }
  /** The car is at this end, or on its way there. */
  private drawCall(tower: boolean) {
    const { call, made, gear } = this;
    const { plan, pad, way } = made!;
    const top = this.at.y > plan.walk.y - 1;
    const out = plan.S + 0.14;
    call.mesh.visible = tower && (top || this.at.z < -pad.trench);
    call.mesh.position.set(
      (top ? -Math.sign(plan.walk.px) : 1) * 0.88,
      (top ? plan.walk.y : 0) + 1.3,
      plan.zc + (top ? out : -out),
    );
    call.mesh.rotation.y = top ? 0 : Math.PI;
    if (way) {
      const side = top ? -way.flip : way.flip;
      const out = WAY.lift.half + 0.42;
      call.mesh.position.x = way.flip * WAY.lift.x + side * out;
      call.mesh.position.z = way.zc + 1.2;
      call.mesh.rotation.y = (side * Math.PI) / 2;
    }
    const end = top ? 1 : 0;
    const here = gear.lift.at === end;
    const comes = !here && this.liftTo === end;
    call.draw(`${here} ${comes}`, () => {
      call.tag("LIFT", 30, 52, 34, "#7cc7ff");
      bigKey(
        call,
        here ? "HERE" : comes ? "COMING" : "CALL",
        420,
        here || comes ? null : () => this.send(end),
      );
    });
    call.settle();
  }
  private send(to: number) {
    this.host.press();
    this.liftTo = to;
  }
  private draw() {
    const { button, hatch, sign } = this;
    this.drawCall(this.tower);
    const moving = this.gear.lift.at !== this.liftTo;
    const tower = this.tower;
    button.mesh.visible = tower;
    button.mesh.position.y = this.gear.carFloor() + 1.25;
    sign.mesh.visible = tower && this.gear.inPlace && this.made!.pad.trench > 0;
    hatch.mesh.visible = tower && this.gear.inPlace && this.host.cabin();
    button.draw(`${this.liftTo} ${moving}`, () => {
      button.tag("LIFT", 30, 52, 34, "#7cc7ff");
      bigKey(
        button,
        moving
          ? this.liftTo
            ? "GOING UP"
            : "GOING DOWN"
          : this.liftTo
            ? "▼ DOWN"
            : "▲ UP",
        460,
        moving ? null : () => this.go(),
      );
    });
    const door = this.door();
    // (left ajar, it stays so while they are on foot by it)
    if (door) door.userData.minded = performance.now();
    const open = (door?.userData.open ?? 0) > 0.9;
    hatch.draw(`${!door} ${open}`, () => {
      const say = (text: string, y: number, size: number) =>
        hatch.text(text, 500, y, size, "#e2e7ec", 940, false, "center");
      if (door) {
        say(open ? "Reach in to climb aboard" : "Open the hatch", 190, 72);
        say(open ? "" : "pull the handle down and out", 300, 56);
        return;
      }
      // Nothing to open: a seat in the open air, or a cockpit with no door to work.
      say("Room for one more", 90, 64);
      hatch.button(
        "CLIMB IN",
        60,
        170,
        880,
        250,
        () => this.host.board(),
        "main",
      );
    });
    sign.draw("sign", () => {
      sign.text("TO THE LIFT", 540, 110, 110, "#ffc56b", 1000, true, "center");
      sign.text(
        "over the gangway, round the tower",
        540,
        228,
        56,
        "#e2e7ec",
        1000,
        false,
        "center",
      );
    });
    for (const b of [button, hatch]) b.settle();
  }
  readonly targets: Target[] = [
    (ray) => this.button.aim(ray),
    (ray) => this.call.aim(ray),
    (ray) => this.hatch.aim(ray),
    (ray) => this.point(ray),
  ];
}
const UP = new THREE.Vector3(0, 1, 0);
/** A key that fills its board, its word to be read from across the lift. */
function bigKey(b: Board, word: string, w: number, act: (() => void) | null) {
  b.button("", 30, 110, w, 260, act, "main", () =>
    b.text(
      word,
      30 + w / 2,
      244,
      Math.min(112, (1.3 * w) / word.length),
      act ? "#1a1206" : "#c9d5e3",
      w - 30,
      true,
      "center",
    ),
  );
}
