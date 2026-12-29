import * as THREE from "three/webgpu";
import type { Still } from "./crewView";
import { HALF } from "../sim/evaPose";
import { footstep } from "../audio/suit";
import { BODIES, type Body } from "../sim/bodies";
import { Pad, Town, gearOf, localTo, type Gear } from "../sim/surroundings";
import {
  ARM_W,
  WAY,
  crewRoute,
  landing,
  towerPlan,
  type CrewRoute,
  type TowerPlan,
} from "../sim/tower";
import { keptUp, paceOn, strides, type Kept } from "../sim/gait";
import { liftSpeed } from "../sim/padLift";
import { RISE, jumpTap, springs } from "../sim/eva";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { wayUp, type PadKind } from "../terrain/ground";
import { groundUnder, sampleTerrain } from "../terrain/height";
import type { Placed } from "../terrain/sites";
import type { Compiled } from "../vessel/craft";
import type { PadGear } from "./padGear";
import type { Beside } from "./vrField";
import { handleAt, hatchesOn } from "./hatchSwing";
import { handAt } from "./hatchWay";
import { Climb, GRASP, touches } from "./vrClimb";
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
const ON_HULL = 1.15; // m/s about on top of the ship
/** Slower than this as the last hand lets go is just letting go; upward they leave at this at most, m/s. */
const LET_FLY = 0.25;
const UPWARD = 1.5;
const HOP = 0.1; // m at a time, so that nothing thin is stepped through
const BODY = 0.16; // how far a body keeps from a wall
const STEP = 0.4; // up or down at once
const CAR = { in: 0.6 }; // the lift: how far from its middle one can stand
const DOOR_T = 1.1; // s for its door to open
const FASTEST = 40; // m/s they fall at most
const TOES = 0.2; // m past an edge that a foot still stands on it
/** Ways round, level. */
const ROUND = Array.from({ length: 12 }, (_, i) => {
  const a = (i * Math.PI) / 6;
  return [Math.sin(a), Math.cos(a)] as const;
});

const PLAIN = 62; // m from the pad's middle: level but for the pad's own ramps and stairs. Beyond it the ground is asked for
const SOLID = [STEP + BODY, 0.9, 1.25, 1.6]; // m over the feet: where a body meets buildings

/** Where the frame they walk in is on its planet (planet's frame): its middle, and its x, y (up) and z. */
export interface Land {
  body: Body;
  middle: Vec3;
  axes: [Vec3, Vec3, Vec3];
  /** The pad whose tower they walk about in: what stands on that one is known here already. */
  own?: Placed;
}
/** The gear's frame at a pad. */
export const padLand = (s: Placed): Land => ({
  body: BODIES[s.body],
  middle: scale(s.up, BODIES[s.body].radius + s.deck),
  axes: [s.north, s.up, scale(s.z, -1)],
  own: s,
});

export interface WalkHost {
  /** The ship on the pad can be sat in. */
  cabin(): boolean;
  board(): void;
  press(): void;
  /** The ship on the pad, as drawn. */
  ship(): THREE.Object3D;
  /** What else is drawn there to take hold of: the deck. */
  deck(): THREE.Object3D[];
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
    /** The site's buildings and other towers. */
    site: Pad;
    /** Where the land's middle was then. */
    middle: Vec3;
  } | null = null;
  private land!: Land;
  private readonly town = new Town();
  /** Where the head last stood well. */
  private readonly ok = new THREE.Vector2();
  /** Their place in the room is another: the head goes where it last stood well, not the middle of the room. */
  resettle = false;
  private stride = 0;
  /** m/s over the ground, in this frame. */
  private readonly going: { gv: Vec3; kept?: Kept } = { gv: [0, 0, 0] };
  /** How fast they walk, m/s. */
  pace = 0;
  private liftTo = 1;
  private liftV = 0;
  private riding = false;
  /** Off the ground by a jump: what stands about stops them as it does on foot. */
  private leapt = false;
  /** Their hands on the ship or the tower. */
  readonly climb = new Climb();
  /** Those of them that are on the ship. */
  private readonly onShip = new Set<Hold>();
  private readonly button = new Board(0.3, 0.24, 520, 416);
  /** Outside the lift, at whichever end they are: it calls the car there. */
  private readonly call = new Board(0.24, 0.2, 480, 400);
  private readonly hatch = new Board(0.5, 0.24, 1000, 480);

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
    );
  }

  /** The ship there now, and its pad. Another tower: whoever was up the old one is back at the booth. */
  set(ship: Compiled, pad: PadKind, field: Beside | null, land: Land) {
    this.land = land;
    const was = this.made;
    const moved = !was || len(sub(was.middle, land.middle)) > 5;
    if (!moved && was.ship === ship && was.pad === pad && !was.field === !field)
      return;
    const plan = towerPlan(ship);
    const first = moved || was.pad !== pad || !!was.field || !!field;
    const way = field ? null : crewRoute(plan, pad);
    this.made = {
      ship,
      pad,
      plan,
      gear: gearOf(ship, pad),
      way,
      field,
      site: new Pad(ship),
      middle: land.middle,
    };
    this.liftTo = 1;
    this.liftV = 0;
    if (this.climb.high) this.home();
    const { x: hx, z: hz } = field ? { x: 3, z: field.reach + 6 } : homeOf(pad);
    this.booth.position.set(hx, this.low(hx, hz), hz);
    this.booth.rotation.y = this.toShip();
    if (first || !this.atBooth) this.home();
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
    this.riding = this.leapt = false;
    this.going.gv = [0, 0, 0];
    this.climb.reset();
    this.onShip.clear();
  }
  /** Out of the ship's hatch: on the walkway beside it, facing it; beside a runway, at the booth. False: no walkway reaches it. */
  toHatch() {
    if (!this.made?.field && !(this.tower && this.gear.inPlace)) return false;
    this.home();
    this.resettle = true;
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
  /** A place in this frame, on the planet. */
  private spot(x: number, y: number, z: number): Vec3 {
    const { middle, axes } = this.land;
    return [x, y, z].reduce((p, v, i) => add(p, scale(axes[i], v)), middle);
  }
  /** Out where only the planet says how the ground lies. */
  private afield(x: number, z: number) {
    return !!this.made!.field || Math.hypot(x, z) >= PLAIN;
  }
  /** Over the flame trench. */
  private trench(x: number, z: number) {
    const { field, pad } = this.made!;
    return (
      !field &&
      pad.trench > 0 &&
      Math.abs(z) < pad.trench &&
      Math.abs(x) < pad.half + 30
    );
  }
  private water(x: number, z: number) {
    const { body: B } = this.land;
    const p = this.spot(x, 0, z);
    return (
      B.ocean &&
      groundUnder(B.id, p) <= 0 &&
      sampleTerrain(B.id, norm(p), B.radius).h < 0
    );
  }
  /** A wall of a building, another pad's tower or a house in a town, for a body whose feet are at y. */
  private building(x: number, z: number, y: number) {
    const { body: B, own } = this.land;
    const site = Pad.near(B.id, this.spot(x, y, z));
    return SOLID.some((h) => {
      const p = this.spot(x, y + h, z);
      return (
        !!(site && this.made!.site.hit(site, p, BODY, null, own)) ||
        (B.id === 0 && this.town.hit(p, BODY))
      );
    });
  }
  /** The ground and the deck, without what stands on it. */
  private low(x: number, z: number): number {
    const { pad } = this.made!;
    if (this.afield(x, z) || this.trench(x, z)) {
      const { body: B } = this.land;
      const p = this.spot(x, 0, z);
      return B.radius + groundUnder(B.id, p) - len(p);
    }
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
  /** The floor under x, z for feet at y, a step up or however far down (null: none, or water). */
  private under(x: number, z: number, y: number): number | null {
    const { plan, gear, way, site } = this.made!;
    const floors: number[] = [];
    const wild = this.afield(x, z) || this.trench(x, z);
    if (!(wild && this.water(x, z))) floors.push(this.low(x, z));
    const { body: B, own } = this.land;
    const spot = this.spot(x, y, z);
    const near = Pad.near(B.id, spot);
    if (near) {
      const r = len(spot);
      floors.push(y + site.floor(near, spot, r, STEP, null, own) - r);
    }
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
    const top = Math.max(...floors.filter((f) => f - y <= STEP));
    return Number.isFinite(top) ? top : null;
  }
  /** What feet at y stand on there: a step up or down at most, and under their toes if not under their middle. */
  private footing(x: number, z: number, y: number): number | null {
    const floor = (x: number, z: number) => {
      const f = this.under(x, z, y);
      return f !== null && y - f <= STEP ? f : null;
    };
    const mid = floor(x, z);
    if (mid !== null) return mid;
    const near = ROUND.map(([a, b]) => floor(x + a * TOES, z + b * TOES));
    const on = near.filter((f) => f !== null);
    return on.length ? Math.max(...on) : null;
  }
  /** Something stands there, for a body whose feet are at y. */
  private blocked(x: number, z: number, y: number): boolean {
    const { plan, gear, field } = this.made!;
    // (One who is in it already, as when a door shuts on them, can walk out.)
    if (this.building(x, z, y) && !this.building(this.ok.x, this.ok.y, y))
      return true;
    if (field) return Math.abs(x) < field.half + 0.5 && Math.abs(z) < 1;
    const ship = Math.hypot(x, z) < plan.hold.r + 0.7 && y < 3;
    if (
      ship ||
      gear.feet.some(
        (f) => y < f.h && Math.hypot(x - f.x, z - f.z) < f.r + BODY,
      )
    )
      return true;
    return this.walled(x, z, y);
  }
  /** The tower's walls and rails are in the way there. */
  private walled(x: number, z: number, y: number): boolean {
    if (!this.tower) return false;
    const { gear, way } = this.made!;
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
      this.under(x, z, this.at.y) !== null &&
      !this.blocked(x, z, this.at.y) &&
      !this.furniture(x, z)
    );
  }

  /** s their jump still pushes, while the button is held. */
  private rise = 0;
  /** Off what they stand on, as fast as anybody outside (sim/eva.ts), and on the way they were going. Not in the lift: it may set off. */
  jump() {
    const { climb } = this;
    if (!this.made || this.riding || climb.high) return;
    climb.high = this.leapt = true;
    const { body: B, middle } = this.land;
    climb.fall = -jumpTap(B.mu / len(middle) ** 2);
    this.rise = RISE;
    footstep("hard", 0.5);
  }

  // ---- Walking -----------------------------------------------------------------------------------------
  /** First of all in a frame, before the pads are drawn: the lifts, and whoever is in one. So the car they see is where they stand. */
  ride(dt: number) {
    if (!this.made) return;
    const was = this.gear.carFloor();
    this.moveLift(dt);
    // (in a slow frame it goes further than a step)
    if (this.riding) {
      this.at.y = this.gear.carFloor();
      this.climb.lift(this.at.y - was);
    }
    this.otherLifts(dt);
  }
  /**
   * stick: to the right and ahead, -1..1, as the player looks. turn: rad, to the left. run: they run. head: where it is in their place, and
   * which way it looks there (about up).
   */
  update(
    dt: number,
    stick: {
      x: number;
      y: number;
      turn: number;
      run: boolean;
      jump: boolean;
    },
    head: { x: number; z: number; yaw: number },
  ) {
    if (!this.made) return;
    this.pace = 0;
    const { climb, resettle } = this;
    this.resettle = false;
    if (climb.holding) {
      this.rise = 0;
      this.hang(dt, stick, head);
      return this.draw();
    }
    const off = () =>
      new THREE.Vector3(head.x, 0, head.z).applyAxisAngle(UP, this.yaw);
    let h = off();
    if (resettle && !climb.high) {
      this.at.x = this.ok.x - h.x;
      this.at.z = this.ok.y - h.z;
    }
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
    const flung = climb.flight();
    if (flung && climb.high && !this.riding) this.fling(flung);
    if (climb.high) {
      this.drop(dt, stick, head.yaw, hx, hz);
      return this.draw();
    }
    let [x, z] = this.free(hx, hz) ? [hx, hz] : [this.ok.x, this.ok.y]; // a step in the room into a wall goes nowhere
    const l = Math.min(1, Math.hypot(stick.x, stick.y));
    // As fast as anybody outside, and getting going and stopping as they do (sim/gait.ts).
    const { body: B, middle } = this.land;
    const g = B.mu / len(middle) ** 2;
    const dir = this.yaw + head.yaw - Math.atan2(stick.x, stick.y);
    const { going } = this;
    const top =
      l *
      paceOn(g, stick.run, true).top *
      keptUp(going, l > 0.05, stick.run, dt);
    strides(
      going,
      [-Math.sin(dir) * top, 0, -Math.cos(dir) * top],
      g,
      dt,
      false,
    );
    const v = len(going.gv);
    if (v > 0.01) {
      const way = Math.atan2(-going.gv[0], -going.gv[2]);
      const n = Math.ceil((v * dt) / HOP);
      const [x0, z0] = [x, z];
      const eyes = this.at.y;
      let feet: number | null = eyes;
      for (let i = 0; i < n; i++) {
        const next = this.step(x, z, way, (v * dt) / n);
        if (!next) break;
        [x, z] = next;
        feet = this.footing(x, z, this.at.y);
        if (feet === null) break; // (over an edge)
        this.at.y = feet;
      }
      // (the view comes after the feet, smoothly, but never by more than a step)
      if (feet !== null)
        this.at.y = Math.max(feet - 0.3, Math.min(feet + 0.3, eyes));
      const d = Math.hypot(x - x0, z - z0);
      this.walked(d);
      this.pace = d / dt;
      going.gv = [(x - x0) / dt, 0, (z - z0) / dt];
    }
    this.at.x = x - h.x;
    this.at.z = z - h.z;
    this.riding =
      this.inCar(x, z, 0.75) &&
      Math.abs(this.gear.carFloor() - this.at.y) < STEP;
    const to = this.riding
      ? this.gear.carFloor()
      : this.footing(x, z, this.at.y);
    if (to === null) climb.high = true;
    else {
      this.ok.set(x, z);
      this.at.y =
        this.riding && this.liftV
          ? to
          : this.at.y + (to - this.at.y) * Math.min(1, dt * 12);
    }
    this.draw();
  }
  /** Seen from outside: the view is their own no more. */
  private apart = false;
  /** Which way their body is turned, seen so. */
  private faces = 0;
  /** As update, but looked at from behind: it is the body that walks, the way the view looks (world), and the head is nowhere in it. */
  fromOutside(
    dt: number,
    stick: { x: number; y: number; run: boolean; jump: boolean },
    look: THREE.Vector3,
  ) {
    const way = look.clone().applyQuaternion(this.turned().invert());
    const yaw = Math.atan2(-way.x, -way.z);
    if (!this.apart) {
      this.apart = true;
      this.at.x = this.ok.x;
      this.at.z = this.ok.y;
      this.faces = yaw;
    }
    this.update(dt, { ...stick, turn: 0 }, { x: 0, z: 0, yaw: yaw - this.yaw });
    const [u, , w] = this.going.gv;
    if (Math.hypot(u, w) > 0.1) this.faces = Math.atan2(-u, -w);
  }
  /** Seen from their own eyes again: the head goes where the body got to. */
  fromInside() {
    if (this.apart) this.resettle = true;
    this.apart = false;
  }
  /** Their body as others see it, in the scene: its middle, how it is turned, and how fast it walks. */
  stance(): Still {
    const p = new THREE.Vector3(this.at.x, this.at.y + HALF, this.at.z);
    const q = this.turned().multiply(
      new THREE.Quaternion().setFromAxisAngle(UP, this.faces + Math.PI),
    );
    p.applyMatrix4(this.group.matrixWorld);
    return {
      p: p.toArray(),
      q: q.toArray(),
      as: "stand",
      speed: this.pace,
    };
  }
  /** How the gear's frame is turned in the scene (its group has only a matrix). */
  private turned() {
    return new THREE.Quaternion().setFromRotationMatrix(this.group.matrixWorld);
  }
  /** Which way the stick is pushed, as they look, and how far: x and z. */
  private pushed(stick: { x: number; y: number }, look: number) {
    const l = Math.min(1, Math.hypot(stick.x, stick.y));
    const way = this.yaw + look - Math.atan2(stick.x, stick.y);
    return new THREE.Vector3(-Math.sin(way) * l, 0, -Math.cos(way) * l);
  }
  /** A wall is there for a body whose feet are at y. */
  private stops(x: number, z: number, y: number) {
    return this.walled(x, z, y) || this.building(x, z, y);
  }
  /** Holding on: they are where their hands have them, and the stick takes them no farther than their arms are long. */
  private hang(
    dt: number,
    stick: { x: number; y: number },
    head: { x: number; z: number; yaw: number },
  ) {
    const { climb, at } = this;
    this.leapt = false;
    this.going.gv = [0, 0, 0];
    climb.lean(this.pushed(stick, head.yaw).multiplyScalar(ON_HULL * dt));
    const to = climb.origin(
      new THREE.Quaternion().setFromAxisAngle(UP, this.yaw),
    );
    const h = new THREE.Vector3(head.x, 0, head.z).applyAxisAngle(UP, this.yaw);
    // Neither through a wall, but along it, nor down through a floor.
    if (!this.stops(at.x + h.x, at.z + h.z, at.y)) {
      if (this.stops(to.x + h.x, at.z + h.z, to.y)) to.x = at.x;
      if (this.stops(to.x + h.x, to.z + h.z, to.y)) to.z = at.z;
    }
    const [x, z] = [to.x + h.x, to.z + h.z];
    this.riding &&= this.inCar(x, z, 0.75);
    // (in the lift only its own floor counts, not those it passes)
    const floor = this.riding ? this.gear.carFloor() : this.under(x, z, at.y);
    to.y = Math.max(to.y, floor ?? -Infinity);
    at.copy(to);
    climb.put(at, dt);
  }
  /** The last hand has let go: they go on as they were going, but upward only so fast. */
  private fling(v: THREE.Vector3) {
    if (Math.hypot(v.x, v.z) > LET_FLY) this.going.gv = [v.x, 0, v.z];
    if (Math.abs(v.y) > LET_FLY) this.climb.fall = -Math.min(v.y, UPWARD);
  }
  /** d m on from x, z, or along the wall there, if not through it: the way nearest to the one meant. */
  private step(x: number, z: number, way: number, d: number) {
    for (const a of [0, 0.35, -0.35, 0.8, -0.8, 1.25, -1.25]) {
      const by = d * Math.cos(a);
      const [u, w] = [x - Math.sin(way + a) * by, z - Math.cos(way + a) * by];
      if (this.free(u, w)) return [u, w];
    }
    return null;
  }
  private get solids() {
    return [this.host.ship(), ...(this.made!.field ? [] : [this.gear.group])];
  }
  /** They have let go: down to what is under them, which may be the ship, and about on that. x, z: their head. */
  private drop(
    dt: number,
    stick: { x: number; y: number; jump: boolean },
    look: number,
    x: number,
    z: number,
  ) {
    const { climb, at, going } = this;
    this.riding = false;
    const top = (x: number, z: number) =>
      climb.under(
        new THREE.Vector3(x, at.y + STEP, z),
        this.solids,
        this.group.matrixWorld,
      ) ?? -Infinity;
    const by = this.pushed(stick, look).multiplyScalar(ON_HULL);
    const l = by.length();
    // Over an edge they go on as fast as they went; on something they walk about.
    const falls = climb.fall !== 0 || len(going.gv) > 0;
    if (falls) by.set(...going.gv);
    by.multiplyScalar(dt);
    const bars = (x: number, z: number) =>
      this.stops(x, z, at.y) ||
      (this.leapt && (this.blocked(x, z, at.y) || this.furniture(x, z)));
    if (bars(x + by.x, z + by.z) && !bars(x, z)) going.gv = [0, 0, 0];
    else {
      at.add(by);
      x += by.x;
      z += by.z;
      if (!falls && l > 0) {
        this.pace = l;
        this.walked(l * dt);
      }
    }
    const ground = this.under(x, z, at.y) ?? this.low(x, z);
    const hull = top(x, z);
    const to = Math.max(hull, ground);
    if (this.rise) {
      const { body: B, middle } = this.land;
      const g = B.mu / len(middle) ** 2;
      const next = springs(this.rise, stick.jump, -climb.fall, dt, g);
      this.rise = next.left;
      climb.fall = -next.up;
    }
    if (climb.fall < 0 || at.y > to + 0.02) {
      const { body: B, middle } = this.land;
      climb.fall = Math.min(
        FASTEST,
        climb.fall + (B.mu / len(middle) ** 2) * dt,
      );
      at.y = Math.max(to, at.y - climb.fall * dt);
      return;
    }
    if (climb.fall > 1.5) footstep("hard", 0.6);
    climb.fall = 0;
    this.leapt = false;
    going.gv = [0, 0, 0];
    at.y += (to - at.y) * Math.min(1, dt * 12);
    if (hull > ground + 0.3) return;
    if (this.free(x, z)) {
      this.ok.set(x, z);
      climb.high = false;
      return;
    }
    // Down where there is no room to stand: out to the nearest place there is.
    const out = this.room(x, z);
    if (!out) return this.home();
    const k = Math.min(1, dt * 4);
    at.x += (out[0] - x) * k;
    at.z += (out[1] - z) * k;
  }
  /** The nearest place to stand, as high as they are. */
  private room(x: number, z: number) {
    for (let r = 0.25; r <= 6; r += 0.25)
      for (const [a, b] of ROUND) {
        const [u, w] = [x + a * r, z + b * r];
        const f = this.under(u, w, this.at.y);
        if (f !== null && this.at.y - f <= STEP && this.free(u, w))
          return [u, w] as const;
      }
    return null;
  }
  private walked(d: number) {
    this.stride += d;
    if (this.stride < Math.max(0.75, this.pace / 4.5)) return; // (longer ones at a run)
    this.stride = 0;
    footstep("hard", 0.35);
  }

  /** The other towers' lifts come and go by themselves, as for anybody outside. */
  private otherLifts(dt: number) {
    const { body, axes, own } = this.land;
    const feet = this.spot(this.ok.x, this.at.y, this.ok.y);
    const [by] = this.made!.site.stepLifts(dt, body.id, [feet], own);
    const up = dot(by, axes[1]);
    this.at.y += up;
    this.climb.lift(up);
  }
  /** Where those are (sim/surroundings.ts). */
  get lifts() {
    return this.made?.site.liftsView;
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
        this.liftV = liftSpeed(this.liftV, left, dt);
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
  /** B gets them in: within reach of its hatch, or a hand on the ship. */
  byShip() {
    if (!this.made || !this.host.cabin()) return false;
    if (this.climb.holding && this.onShip.size) return true;
    // (about the middle of their body)
    const me = new THREE.Vector3(
      this.ok.x,
      this.at.y + 1.2,
      this.ok.y,
    ).applyMatrix4(this.group.matrixWorld);
    const ways = hatchesOn(this.host.ship()).map((h) => h.parent!);
    if (this.hatch.mesh.visible) ways.push(this.hatch.mesh);
    return ways.some(
      (w) => w.getWorldPosition(new THREE.Vector3()).distanceTo(me) < 2,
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
    const hold = () => {
      const got = this.climb.grab(
        hand,
        [...this.solids, ...this.host.deck(), this.booth],
        this.group.matrixWorld,
        () => this.host.place(),
        (p) => this.solid(p),
      );
      if (!got || !touches(p, [this.host.ship()])) return got;
      const on: Hold = {
        ...got,
        drop: () => {
          this.onShip.delete(on);
          got.drop?.();
        },
      };
      this.onShip.add(on);
      return on;
    };
    const way = h && handAt(h, hand, () => this.climbIn(h));
    return way === undefined ? hold() : way;
  }
  /** A building, another tower or the ground is there to hold on to (world). */
  private solid(p: THREE.Vector3) {
    const { body: B, own } = this.land;
    const [x, y, z] = p
      .clone()
      .applyMatrix4(this.group.matrixWorld.clone().invert())
      .toArray();
    const at = this.spot(x, y, z);
    const site = Pad.near(B.id, at);
    return (
      !!(site && this.made!.site.hit(site, at, GRASP, null, own)) ||
      (B.id === 0 && !!this.town.hit(at, GRASP)) ||
      Math.abs(this.low(x, z) - y) < GRASP
    );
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
    const { button, hatch } = this;
    this.drawCall(this.tower);
    const moving = this.gear.lift.at !== this.liftTo;
    const tower = this.tower;
    button.mesh.visible = tower;
    button.mesh.position.y = this.gear.carFloor() + 1.25;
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
