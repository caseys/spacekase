import * as THREE from "three/webgpu";
import { live, rocket, snap } from "./ctx";
import { BODIES, noPress } from "../sim/bodies";
import type { ToSim } from "../sim/protocol";
import { alarmShade } from "../render/alarmShade";
import { isOpen, type Cabin } from "../render/openCabin";
import { cabinFit } from "../render/cabinFit";
import { Blink, StayInside } from "../render/vrKeep";
import { BODY } from "../render/crewModel";
import { seatLegs } from "../render/seatLegs";
import type { Cockpit } from "../render/cockpit";
import { handleAt, hatchesOn, holdHatch } from "../render/hatchSwing";
import type { VrView } from "../render/vr";
import { palmOf, type Hold } from "../render/vrHold";
import { Board, type Target } from "../render/vrPanel";
import type { Trailing } from "../render/vrTrail";
import { Drift } from "../render/vrFloat";
import { WEIGHT } from "../ui/floatWalk";
import { felt } from "./weight";
import { len } from "../sim/vec";
import { BUCKLE, buckleUp, shoulders, unbuckle } from "./vrBelt";

/** How fast the stick takes one along, and the hardest push off a wall, m/s. */
const SPEED = 0.6;
const FASTEST = 1.2;
/** How far a head stays from what is solid. */
const KEEP = 0.16;
/** The same from the instruments: no more than the nearest of them is from a head at rest. */
const OFF = 0.15;
/** Half an arm's thickness: how far an elbow stays from the hull. */
const ARM = 0.06;
const UP = new THREE.Vector3(0, 1, 0);

export interface PodHost {
  send(m: ToSim): void;
  /** Out of the capsule: onto the walkway (false: there is none), or (id) outside in a suit. */
  toPad(): boolean;
  out(id: string): void;
}

/**
 * In a capsule in VR, past sitting in it: the belt, the pumping out of its air, its hatch opened by hand, and, with no
 * weight and the belt off, floating about in it with the body trailing, the couches solid. Where there is no hatch (an
 * open cockpit), letting go of the belt is climbing out. All places are in the capsule's own axes.
 */
export class PodStance {
  /** The belt is off and they float: the sticks move the body, not the ship. */
  loose = false;
  private readonly drift: Drift;
  private readonly capsule = new THREE.Matrix4();
  private head: THREE.Object3D | undefined;
  /** What stands in the world with the capsule: the panel by the seat, where there is air to pump out. */
  private readonly group = new THREE.Group();
  private readonly board = new Board(0.16, 0.087, 440, 240);
  private readonly shade = alarmShade();
  /** When the hatch was last tried with air in the cabin: the pump's button is there for a while after. */
  private asked = -Infinity;
  /** The head kept in the seat's cabin as they walk about the room: the move is kept, and the cabin's walls hold. */
  private readonly keep = new StayInside();
  private readonly blink = new Blink();
  private readonly eyeNow = new THREE.Vector3();
  private readonly seatAt = new THREE.Vector3();
  private cabin: ReturnType<typeof cabinFit> | undefined;
  private cabinAge = 0;
  private cabinOf: Cabin | undefined;
  /** For the arms: out of the world into the cabin, and its boards (looked at when `cabin` is). */
  private readonly intoCabin = new THREE.Matrix4();
  private panels: { into: THREE.Matrix4; w: number; h: number }[] = [];
  private readonly behind = new THREE.Vector3();

  constructor(
    private readonly vr: VrView,
    private readonly cockpit: Cockpit,
    private readonly scene: THREE.Scene,
    private readonly host: PodHost,
  ) {
    this.drift = new Drift(vr, SPEED, FASTEST);
    this.group.matrixAutoUpdate = false;
    this.group.add(this.board.mesh);
  }

  // ---- How things stand --------------------------------------------------------------------------------
  private get vacuum() {
    const s = snap;
    if (!s) return false;
    return noPress(BODIES[s.body], s.r);
  }
  private get weightless() {
    const s = snap;
    return !!s && len(felt(s)) <= WEIGHT;
  }
  private get hatch(): THREE.Object3D | undefined {
    return isOpen(this.cockpit.spec) ? undefined : hatchesOn(rocket.group)[0];
  }
  private get open() {
    return ((this.hatch?.userData.open as number | undefined) ?? 0) > 0.9;
  }
  private get inner() {
    return this.cockpit.door?.getObjectByName("hatch");
  }
  private get mayOpen() {
    const c = snap?.crew;
    if (c?.way === "bail") return false;
    return !this.vacuum || (!!c?.helmets && c.pumping === undefined);
  }
  /** The middle of the hatch, in the world. */
  private get mouth() {
    const { spec } = this.cockpit;
    if (isOpen(spec)) return null;
    const { y } = spec.hatch;
    return new THREE.Vector3(0, y, -spec.hullR(y) + 0.05).applyMatrix4(
      this.capsule,
    );
  }

  // ---- Each frame ----------------------------------------------------------------------------------------
  /** Put the player in their seat, or where they float; gives how their body trails if it does. */
  frame(
    dt: number,
    camera: THREE.PerspectiveCamera,
    part: THREE.Object3D,
  ): Trailing | undefined {
    const { pos, quat } = this.cockpit.seatedAt;
    this.head = camera;
    this.capsule.copy(this.cockpit.stand(part));
    this.intoCabin.copy(this.capsule).invert();
    this.vr.walls = this.room;
    // (the panels are made anew now and then: look again about once a second)
    if (
      !this.cabin ||
      this.cabinOf !== this.cockpit.spec ||
      ++this.cabinAge > 60
    ) {
      if (this.cabinOf !== this.cockpit.spec) this.keep.reset();
      this.cabinAge = 0;
      this.cabinOf = this.cockpit.spec;
      const { boards } = this.cockpit;
      this.cabin = cabinFit(this.cabinOf, boards);
      this.panels = boards.map(({ at, w, h }) => ({
        into: at.clone().invert(),
        w,
        h,
      }));
    }
    if (this.loose && !this.weightless) this.buckle();
    this.draw(camera);
    if (this.loose) this.keep.reset();
    this.blink.update(dt, camera.position, this.scene);
    if (!this.loose) {
      // Walking out through a wall moves the play space back, and keeps it so: their head stays in the room there is.
      const { keep, eyeNow, seatAt } = this;
      this.vr.headInto(eyeNow).applyQuaternion(quat).add(pos);
      const off = keep.settle(eyeNow, this.cabin.fit, this.cabin.hold);
      this.vr.sit(camera, this.capsule, seatAt.copy(pos).add(off), quat);
      if (this.vr.rehomed) {
        // Put again this frame (boarding, recentring): the head is somewhere else now, so nothing of the push holds.
        keep.reset();
        this.vr.headInto(eyeNow).applyQuaternion(quat).add(pos);
        const now = keep.settle(eyeNow, this.cabin.fit, this.cabin.hold);
        this.vr.sit(camera, this.capsule, seatAt.copy(pos).add(now), quat);
      } else if (keep.jumped) this.blink.hit();
      const { spec, seat } = this.cockpit;
      this.vr.legs = seatLegs(spec, spec.seats[seat]);
      return;
    }
    this.float(dt, camera);
    const mouth = this.mouth;
    if (this.open && mouth && camera.position.distanceTo(mouth) < 0.38)
      this.exit();
    const { look } = this.vr.headAt();
    this.drift.trailing(dt, look, (p) => this.fit(p));
    return this.drift.trail.pose(this.capsule);
  }
  private float(dt: number, camera: THREE.PerspectiveCamera) {
    const { vr, drift } = this;
    if (vr.rehomed) drift.put(this.cockpit.seatedAt.pos);
    const { at: head, look, yaw } = vr.headAt();
    drift.steer(dt, head, yaw, true);
    drift.glide(dt, look);
    const next = drift.eye(head);
    const off = this.fit(next).sub(next);
    drift.base.add(off);
    drift.after(dt, off.lengthSq() > 1e-8 ? off.normalize() : null);
    vr.hang(camera, drift.place(this.capsule));
  }
  /** How many metres p (world; used up) is outside the cabin, for an arm: through the hull, or behind a board's face. */
  private readonly room = (p: THREE.Vector3) => {
    p.applyMatrix4(this.intoCabin);
    const C = this.cockpit.spec;
    const hull = C.hullR(p.y);
    const walls = isOpen(C) ? C.walls : undefined;
    // (over the sill the round of the hull is no wall any more: the glass stands there)
    let out =
      walls && (p.z < -walls[1] || hull <= 0)
        ? Math.max(0, Math.abs(p.x) - (walls[0] - ARM))
        : hull > 0
          ? Math.max(0, Math.hypot(p.x, p.z) - (hull - ARM))
          : 0;
    for (const { into, w, h } of this.panels) {
      const b = this.behind.copy(p).applyMatrix4(into);
      if (Math.abs(b.x) < w / 2 && Math.abs(b.y) < h / 2 && b.z < 0.3)
        out = Math.max(out, b.z);
    }
    return out;
  };
  /** The nearest place to p with room for a head: in the hull, over the deck, off the couches and the instruments. */
  private fit(p: THREE.Vector3) {
    const C = this.cockpit.spec;
    const q = p.clone();
    if (isOpen(C)) return q;
    for (const { at, w, h } of this.cockpit.boards) {
      const b = q.clone().applyMatrix4(at.clone().invert());
      const over = Math.abs(b.x) < w / 2 && Math.abs(b.y) < h / 2;
      if (over && b.z > -OFF && b.z < 0.3)
        q.copy(b.setZ(-OFF).applyMatrix4(at));
    }
    q.y = Math.min(C.L * 0.8, Math.max(C.L * 0.1 + KEEP, q.y));
    const wide = Math.max(0.05, C.hullR(q.y) - KEEP);
    const across = Math.hypot(q.x, q.z);
    if (across > wide) q.set((q.x * wide) / across, q.y, (q.z * wide) / across);
    const [, ey, ez] = C.eye;
    const couch = C.seats.some((x) => Math.abs(q.x - x) < 0.25);
    if (couch && q.z > ez - 0.2 && q.z < ez + BODY.eye)
      q.y = Math.max(q.y, ey - 0.04);
    return q;
  }

  // ---- The belt, the air, the way out ------------------------------------------------------------------
  private release() {
    if (!this.hatch) return this.exit();
    if (!this.weightless) return this.vr.tell("Too heavy to float here", 8_000);
    const { pos, quat } = this.cockpit.seatedAt;
    this.loose = true;
    const { drift } = this;
    drift.turn.copy(quat);
    drift.put(pos);
    drift.vel.set(0, 0, 0);
    drift.grips.clear();
    drift.trail.reset();
  }
  /** Back into the seat; true if they had left it. */
  buckle() {
    const was = this.loose;
    this.loose = false;
    this.drift.grips.clear();
    return was;
  }
  private exit() {
    const id = this.cockpit.sitter?.id;
    if (!this.toWalkway() && id) this.host.out(id);
  }
  /** Out onto the walkway of the pad, if the ship still stands at one. */
  toWalkway() {
    return live.active?.flown === false && this.host.toPad();
  }
  private vent() {
    const id = this.cockpit.sitter?.id;
    if (id) this.host.send({ type: "eva", id, act: "vent" });
  }
  private swing(open: boolean) {
    const h = this.hatch;
    if (!h) return;
    if (open && !this.mayOpen) {
      this.asked = performance.now();
      return this.vr.tell(
        snap?.crew.way === "bail"
          ? "The hatch stays shut in flight"
          : "Pump the air out first",
      );
    }
    h.userData.hand = open ? 1 : 0;
    h.userData.minded = performance.now();
  }

  // ---- Hands -------------------------------------------------------------------------------------------
  /** A hand closes. controls: what the cockpit's own have for it. */
  grab(hand: THREE.Matrix4, controls: () => Hold | null): Hold | null {
    const p = palmOf(hand);
    const way = this.atHatch(p);
    if (way !== undefined) return way;
    const held = controls() ?? this.belt(p);
    if (held || !this.loose) return held;
    const at = p.clone().applyMatrix4(this.capsule.clone().invert());
    return this.drift.hold(hand, at, () => this.capsule);
  }
  /** The belt by hand: opened at the hip and pulled away, or taken at a shoulder and brought down to it. */
  private belt(p: THREE.Vector3): Hold | null {
    const { pos, quat } = this.cockpit.seatedAt;
    const hip = BUCKLE.clone()
      .applyQuaternion(quat)
      .add(pos)
      .applyMatrix4(this.capsule);
    if (!this.loose) return unbuckle(hip, p, () => this.release());
    return this.head
      ? buckleUp(shoulders(this.head), hip, p, () => this.buckle())
      : null;
  }
  /** The hatch or its handle, if the hand is there; undefined: it is not. */
  private atHatch(p: THREE.Vector3): Hold | null | undefined {
    const [h, door, mouth] = [this.hatch, this.inner, this.mouth];
    if (!h || !door || !mouth) return;
    if (this.open && mouth.distanceTo(p) < 0.3) {
      this.exit();
      return null;
    }
    const handle = handleAt(door);
    if (handle.distanceTo(p) > 0.2) return;
    if (!this.mayOpen) {
      this.swing(true); // (says why not)
      return null;
    }
    const held = holdHatch(h, p);
    return {
      lies: true,
      at: () => handleAt(door),
      move: (to) => held.move(palmOf(to)),
      drop: held.drop,
    };
  }
  /** The panel, and the hatch's handle from out of reach. */
  readonly targets: Target[] = [
    (ray) => this.board.aim(ray),
    (ray) => {
      const door = this.inner;
      if (!door || !this.hatch) return null;
      const to = handleAt(door);
      const far = to.distanceTo(ray.ray.origin);
      // Only from out of reach: a finger on the handle would open it under the hand that is about to take it.
      if (far < 0.45 || far > 2 || ray.ray.distanceToPoint(to) > 0.12)
        return null;
      return { far, press: () => this.swing(!this.open) };
    },
  ];

  // ---- What is seen ------------------------------------------------------------------------------------
  private draw(camera: THREE.PerspectiveCamera) {
    const { group, board, shade, cockpit, capsule } = this;
    const { pos, quat } = cockpit.seatedAt;
    group.matrix.copy(capsule);
    if (!this.pumpShown) group.removeFromParent();
    else if (!group.parent) this.scene.add(group);
    // In front of the instruments, by the left hand.
    board.mesh.position.set(-0.23, -0.16, -0.31).applyQuaternion(quat).add(pos);
    board.mesh.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().lookAt(
        pos,
        board.mesh.position,
        UP.clone().applyQuaternion(quat),
      ),
    );
    group.updateMatrixWorld(true);
    // A hatch left open stays so while they are in here by it.
    const h = this.hatch;
    if (h?.userData.hand !== undefined) {
      h.userData.minded = performance.now();
      if (snap?.crew.way === "bail") h.userData.hand = 0; // (off it goes: it shuts)
    }
    const pumping = snap?.crew.pumping;
    if (pumping === undefined) shade.removeFromParent();
    else {
      if (!shade.parent) this.scene.add(shade);
      shade.position.copy(camera.position);
    }
    this.paint(pumping);
  }
  /** The pump's button: only while it pumps, or a while after the hatch was tried with air in the cabin. */
  private get pumpShown() {
    if (!this.hatch || !this.vacuum) return false;
    return (
      snap?.crew.pumping !== undefined ||
      performance.now() - this.asked < 30_000
    );
  }
  /** Only where the cabin's air can be pumped out: what it has, and the button to do it. */
  private paint(pumping: number | undefined) {
    const { board } = this;
    if (!this.pumpShown) return;
    const vented = this.mayOpen;
    const air =
      pumping !== undefined
        ? `Pumping: ${Math.ceil(pumping)} s`
        : vented
          ? "No air: hatch free"
          : "Cabin has air";
    board.settle();
    board.draw(air, () => {
      board.text(air, 220, 44, 34, "#e2e7ec", 420, true, "center");
      board.button(
        "DEPRESSURIZE",
        20,
        90,
        400,
        130,
        pumping === undefined && !vented ? () => this.vent() : null,
        "main",
      );
    });
  }
  /** Not in the cabin any more. */
  away() {
    this.vr.walls = undefined;
    this.buckle();
    this.keep.reset();
    this.blink.update(1, this.eyeNow, this.scene);
    this.group.removeFromParent();
    this.shade.removeFromParent();
  }
}
