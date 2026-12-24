import * as THREE from "three/webgpu";
import { live, rocket, snap } from "./ctx";
import { BODIES, density } from "../sim/bodies";
import type { ToSim } from "../sim/protocol";
import { len } from "../sim/vec";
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
import { Trail, type Trailing } from "../render/vrTrail";
import { BUCKLE, buckleUp, shoulders, unbuckle } from "./vrBelt";

/** How fast the stick takes one along, and the hardest push off a wall, m/s. */
const SPEED = 0.6;
const FASTEST = 1.2;
/** How far a head stays from what is solid. */
const KEEP = 0.16;
/** The same from the instruments: no more than the nearest of them is from a head at rest. */
const OFF = 0.15;
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

export interface PodHost {
  send(m: ToSim): void;
  /** Out of the capsule: onto the walkway (false: there is none), or (id) outside in a suit. */
  toPad(): boolean;
  out(id: string): void;
}

/** A hand on the cabin: where (capsule axes), and where the palm is (the player's place). */
interface Grip {
  at: THREE.Vector3;
  palm: THREE.Vector3;
}

/**
 * In a capsule in VR, past sitting in it: the belt, the pumping out of its air, its hatch opened by hand, and, with no
 * weight and the belt off, floating about in it with the body trailing, the couches solid. Where there is no hatch (an
 * open cockpit), letting go of the belt is climbing out. All places are in the capsule's own axes.
 */
export class PodStance {
  /** The belt is off and they float: the sticks move the body, not the ship. */
  loose = false;
  private readonly base = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly vel = new THREE.Vector3();
  private readonly grips = new Set<Grip>();
  private readonly trail = new Trail();
  private readonly capsule = new THREE.Matrix4();
  private head: THREE.Object3D | undefined;
  /** What stands in the world with the capsule: the panel by the seat, where there is air to pump out. */
  private readonly group = new THREE.Group();
  private readonly board = new Board(0.16, 0.087, 440, 240);
  private readonly shade = alarmShade();
  private hinted = false;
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

  constructor(
    private readonly vr: VrView,
    private readonly cockpit: Cockpit,
    private readonly scene: THREE.Scene,
    private readonly host: PodHost,
  ) {
    this.group.matrixAutoUpdate = false;
    this.group.add(this.board.mesh);
  }

  // ---- How things stand --------------------------------------------------------------------------------
  private get vacuum() {
    const s = snap;
    if (!s) return false;
    const B = BODIES[s.body];
    return !B.atmosphere || density(B, len(s.r) - B.radius) < 1e-4;
  }
  private get weightless() {
    const s = snap;
    return !!s && this.vacuum && s.mode !== "landed" && !s.thrust;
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
    if (this.loose && !this.weightless) this.buckle();
    this.draw(camera);
    if (this.loose) this.keep.reset();
    this.blink.update(dt, camera.position, this.scene);
    if (!this.loose) {
      // Walking out through a wall moves the play space back, and keeps it so: their head stays in the room there is.
      const { keep, eyeNow, seatAt } = this;
      // (the panels are made anew now and then: look again about once a second)
      if (
        !this.cabin ||
        this.cabinOf !== this.cockpit.spec ||
        ++this.cabinAge > 60
      ) {
        if (this.cabinOf !== this.cockpit.spec) keep.reset();
        this.cabinAge = 0;
        this.cabinOf = this.cockpit.spec;
        this.cabin = cabinFit(this.cabinOf, this.cockpit.boards);
      }
      this.vr.headInto(eyeNow).applyQuaternion(quat).add(pos);
      const off = keep.settle(eyeNow, this.cabin.fit, this.cabin.hold);
      this.vr.sit(camera, this.capsule, seatAt.copy(pos).add(off), quat);
      if (this.vr.rehomed) {
        // Put again this frame (boarding, recentring): the head is somewhere else now, so nothing of the push holds.
        keep.reset();
        this.vr.sit(camera, this.capsule, seatAt.copy(pos), quat);
      } else if (keep.jumped) this.blink.hit();
      const { spec, seat } = this.cockpit;
      this.vr.legs = seatLegs(spec, spec.seats[seat]);
      return;
    }
    this.float(dt, camera);
    const mouth = this.mouth;
    if (this.open && mouth && camera.position.distanceTo(mouth) < 0.38)
      this.exit();
    const look = this.turn.clone().multiply(this.vr.headAt().look);
    this.trail.update(
      dt,
      this.eye(),
      look,
      new THREE.Vector3(0, -1, 0).applyQuaternion(this.turn),
      (p) => this.fit(p),
    );
    return this.trail.pose(this.capsule);
  }
  private eye() {
    return this.vr
      .headAt()
      .at.clone()
      .applyQuaternion(this.turn)
      .add(this.base);
  }
  private float(dt: number, camera: THREE.PerspectiveCamera) {
    const { vr, base, turn, vel, grips } = this;
    if (vr.rehomed) this.place(this.cockpit.seatedAt.pos);
    const { at: head, look, yaw } = vr.headAt();
    this.steer(dt, head, yaw);
    const was = base.clone();
    if (grips.size) {
      base.set(0, 0, 0);
      for (const g of grips)
        base.add(g.at).sub(g.palm.clone().applyQuaternion(turn));
      base.divideScalar(grips.size);
    } else {
      const { side, throttle } = vr.sticks;
      const want = new THREE.Vector3(side, 0, -throttle).clampLength(0, 1);
      if (want.lengthSq())
        vel.lerp(
          want
            .multiplyScalar(SPEED)
            .applyQuaternion(look)
            .applyQuaternion(turn),
          1 - Math.exp(-dt * 3),
        );
      else vel.multiplyScalar(Math.exp(-dt * 0.12));
      base.addScaledVector(vel, dt);
    }
    const next = this.eye();
    const held = this.fit(next);
    const off = held.clone().sub(next);
    base.add(off);
    if (grips.size) {
      if (dt > 0)
        vel
          .lerp(base.clone().sub(was).divideScalar(dt), 1 - Math.exp(-dt * 15))
          .clampLength(0, FASTEST);
    } else if (off.lengthSq() > 1e-8) {
      off.normalize();
      const into = vel.dot(off);
      if (into < 0) vel.addScaledVector(off, -into);
    }
    vr.carried = Math.max(vr.carried, Math.min(1, vel.length()));
    vr.hang(
      camera,
      new THREE.Matrix4().compose(base, turn, ONE).premultiply(this.capsule),
    );
  }
  /** Their eyes at p, wherever in the room those are now. */
  private place(p: THREE.Vector3) {
    this.base
      .copy(p)
      .sub(this.vr.headAt().at.clone().applyQuaternion(this.turn));
  }
  /** The right stick turns them about their head: to a side, and head over heels. */
  private steer(dt: number, head: THREE.Vector3, yaw: number) {
    const side = this.vr.turning(dt);
    const over = this.vr.turning(dt, "pitch");
    if (!side && !over) return;
    const eye = this.eye();
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const was = this.turn.clone().invert();
    this.turn
      .multiply(new THREE.Quaternion().setFromAxisAngle(UP, side))
      .multiply(new THREE.Quaternion().setFromAxisAngle(right, -over))
      .normalize();
    this.trail.turn(eye, this.turn.clone().multiply(was));
    this.base.copy(eye).sub(head.clone().applyQuaternion(this.turn));
    for (const g of this.grips)
      g.at.copy(g.palm).applyQuaternion(this.turn).add(this.base);
  }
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
    if (!this.weightless)
      return this.vr.tell(
        "Too heavy to float here. Open the hatch and reach out to climb out",
        8_000,
      );
    const { pos, quat } = this.cockpit.seatedAt;
    this.loose = true;
    this.turn.copy(quat);
    this.place(pos);
    this.vel.set(0, 0, 0);
    this.grips.clear();
    this.trail.reset();
    this.vr.tell("Float along the walls. Belt: shoulder down to hip", 9_000);
  }
  /** Back into the seat; true if they had left it. */
  buckle() {
    const was = this.loose;
    this.loose = false;
    this.grips.clear();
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
          ? "The hatch stays shut in flight. In need: the BAIL OUT switch"
          : "Pump the air out first: the button by your left hand",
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
    const palm = (h: THREE.Matrix4) =>
      palmOf(h).applyMatrix4(this.vr.place.matrixWorld.clone().invert());
    const g: Grip = { at, palm: palm(hand) };
    this.grips.add(g);
    return {
      at: () => g.at.clone().applyMatrix4(this.capsule),
      move: (h) => void (g.palm = palm(h)),
      drop: () => void this.grips.delete(g),
    };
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
    if (!this.hinted && this.hatch) {
      this.hinted = true;
      this.vr.tell("The belt: squeeze at your hip and pull it away", 9_000);
    }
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
    this.buckle();
    this.keep.reset();
    this.blink.update(1, this.eyeNow, this.scene);
    this.group.removeFromParent();
    this.shade.removeFromParent();
  }
}
