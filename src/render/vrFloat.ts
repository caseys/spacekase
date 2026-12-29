import * as THREE from "three/webgpu";
import { SPEED, type Float } from "../ui/float";
import { against, level } from "../ui/floatWalk";
import { Grips, Pace, palmOf, type Grip, type Hold } from "./vrHold";
import type { Aim } from "./vrPanel";
import type { VrView } from "./vr";
import { Trail } from "./vrTrail";

/** The hardest push off a wall, m/s. */
const FASTEST = 1.8;
const ONE = new THREE.Vector3(1, 1, 1);

/**
 * The player afloat in VR, in a station or a capsule: the left stick pushes them along, a hand holds on and pulls, the
 * right stick turns them. Everything is in the ship's axes, so a ship that turns takes them along.
 */
export class Drift {
  /** Where the player's place is, and how it is turned. */
  readonly base = new THREE.Vector3();
  readonly turn = new THREE.Quaternion();
  readonly vel = new THREE.Vector3();
  readonly grips = new Grips();
  private readonly pace = new Pace();
  readonly trail = new Trail();
  /** speed: how fast the stick takes them along; fastest: the hardest push off a wall, m/s. */
  constructor(
    private readonly vr: VrView,
    private readonly speed: number,
    private readonly fastest: number,
  ) {}

  /** Where their eyes are. head: those in the player's place. */
  eye(head = this.vr.headAt().at) {
    return head.clone().applyQuaternion(this.turn).add(this.base);
  }
  /** Their eyes at p, wherever in the room those are now. */
  put(p: THREE.Vector3, head = this.vr.headAt().at) {
    this.base.copy(p).sub(head.clone().applyQuaternion(this.turn));
  }
  /** A hand takes hold at `at` (ship's axes). ship: those axes in the world. */
  hold(
    hand: THREE.Matrix4,
    at: THREE.Vector3,
    ship: () => THREE.Matrix4,
  ): Hold {
    const palm = (h: THREE.Matrix4) =>
      palmOf(h).applyMatrix4(this.vr.place.matrixWorld.clone().invert());
    const g: Grip = { at, palm: palm(hand) };
    if (!this.grips.size) this.pace.reset();
    const release = this.grips.add(g, at.clone());
    return {
      lies: true,
      at: () => g.at.clone().applyMatrix4(ship()),
      move: (h) => void (g.palm = palm(h)),
      drop: () => void release(),
    };
  }
  /** The player's place moved by the hands that hold, or else by the stick and what they had. look: the head's. */
  glide(dt: number, look: THREE.Quaternion) {
    const { base, turn, vel, grips } = this;
    if (grips.size) {
      base.copy(grips.origin(turn));
      return;
    }
    const { side, throttle } = this.vr.sticks;
    const want = new THREE.Vector3(side, 0, -throttle).clampLength(0, 1);
    if (want.lengthSq())
      vel.lerp(
        want
          .multiplyScalar(this.speed)
          .applyQuaternion(look)
          .applyQuaternion(turn),
        1 - Math.exp(-dt * 3),
      );
    else vel.multiplyScalar(Math.exp(-dt * 0.12)); // the air in here
    base.addScaledVector(vel, dt);
  }
  /** After the walls have had their say. off: which way a wall pushed. */
  after(dt: number, off: THREE.Vector3 | null) {
    const { base, vel, vr } = this;
    if (this.grips.size) {
      this.grips.put(base);
      vel.copy(this.pace.step(base, dt, this.fastest));
      return;
    }
    if (off) against(vel, off);
    vr.carried = Math.max(vr.carried, Math.min(1, vel.length()));
  }
  /** They are turned about their head, body, hands and all. */
  spin(
    eye: THREE.Vector3,
    head: THREE.Vector3,
    by: (turn: THREE.Quaternion) => void,
  ) {
    const was = this.turn.clone().invert();
    const from = this.base.clone();
    by(this.turn);
    this.trail.turn(eye, this.turn.clone().multiply(was));
    this.put(eye, head);
    // (what a hand holds stays where it is)
    this.grips.put(this.base, this.turn);
    this.pace.shift(from.subVectors(this.base, from));
  }
  /** The right stick: to a side, and (over) head over heels. */
  steer(dt: number, head: THREE.Vector3, yaw: number, over: boolean) {
    const side = this.vr.turning(dt);
    const tip = over ? this.vr.turning(dt, "pitch") : 0;
    if (!side && !tip) return;
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    this.spin(this.eye(head), head, (turn) =>
      turn
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            side,
          ),
        )
        .multiply(new THREE.Quaternion().setFromAxisAngle(right, -tip))
        .normalize(),
    );
  }
  /** One frame of the body that comes after the head. fit: the nearest place with room for a point of it. */
  trailing(
    dt: number,
    look: THREE.Quaternion,
    fit: (p: THREE.Vector3) => THREE.Vector3,
  ) {
    this.trail.update(
      dt,
      this.eye(),
      this.turn.clone().multiply(look),
      new THREE.Vector3(0, -1, 0).applyQuaternion(this.turn),
      fit,
    );
  }
  /** The player's place in the world. ship: the ship's axes there. */
  place(ship: THREE.Matrix4) {
    return new THREE.Matrix4()
      .compose(this.base, this.turn, ONE)
      .premultiply(ship);
  }
}

/**
 * Aboard a station in VR, out of the seats. Afloat, a hand that closes near a wall holds on there, and moving it moves
 * the player; letting go, they drift on as they were going. With weight (the flat screen's rule, ui/float.ts) they
 * stand on the floor and walk by the stick; a trigger pulled at nothing: the right one jumps, or climbs a hatch's
 * tunnel, the left one crouches.
 */
export class FloatStance {
  private readonly drift: Drift;
  private times = 0;
  /** How high their head was in the room when they came to have weight: from there it goes up and down as they do. */
  private rest: number | null = null;
  constructor(
    private readonly float: Float,
    private readonly vr: VrView,
  ) {
    this.drift = new Drift(vr, SPEED, FASTEST);
  }

  grab(hand: THREE.Matrix4): Hold | null {
    const ship = this.float.axes();
    const at = palmOf(hand).applyMatrix4(ship.clone().invert());
    const door = this.float.catch(at) ?? this.float.hatches.grab(at);
    if (door)
      return {
        lies: true,
        at: () => door.at().applyMatrix4(this.float.axes()),
        move: (h) =>
          door.move(palmOf(h).applyMatrix4(this.float.axes().clone().invert())),
        drop: door.drop,
      };
    if (!this.float.id) return null; // (gone out by that one)
    if (this.float.floor || !this.float.solidAt(at)) return null;
    return this.drift.hold(hand, at, () => this.float.axes());
  }

  /** A hatch's door or the airlock's panel, pulled at from afar or touched. */
  readonly target = (ray: THREE.Raycaster): Aim | null =>
    this.float.aim(ray, 0.25);
  /** Their body, once they have been put somewhere this frame. */
  get body() {
    return this.drift.trail.pose(this.float.axes());
  }

  /** One frame: where they have got to, and the player put there. */
  update(dt: number, camera: THREE.PerspectiveCamera) {
    const { float, vr, drift } = this;
    const { base, turn, vel, grips, trail } = drift;
    const { at: head, look, yaw } = vr.headAt();
    float.look.set(0, 0, -1).applyQuaternion(look).applyQuaternion(turn);
    float.refresh();
    vr.lamp = float.lamp;
    if (this.times !== float.times) {
      this.times = float.times;
      turn.copy(float.ahead());
      vel.set(0, 0, 0);
      grips.clear();
      trail.reset(
        float.came ? new THREE.Vector3(0, 0, 1).applyQuaternion(turn) : null,
      );
      drift.put(float.at, head);
      this.rest = null;
    } else if (vr.rehomed) {
      drift.put(float.at, head);
      this.rest = null;
    }
    const up = float.floor;
    drift.steer(dt, head, yaw, !up);
    if (up) this.walk(dt, up, head, look);
    else {
      float.adrift();
      this.rest = null;
      drift.glide(dt, look);
      const next = drift.eye(head);
      const off = float.settle(next, vel, dt, !grips.size);
      base.add(float.at).sub(next);
      drift.after(dt, off);
    }
    drift.trailing(dt, look, (p) => float.fit(p, true));
    float.hatches.body = [float.at, ...trail.joints];
    vr.hang(camera, drift.place(float.axes()));
  }
  /** With weight: upright, the floor under them. */
  private walk(
    dt: number,
    up: THREE.Vector3,
    head: THREE.Vector3,
    look: THREE.Quaternion,
  ) {
    const { float, vr, drift } = this;
    drift.grips.clear();
    drift.spin(drift.eye(head), head, (turn) => level(turn, up, dt));
    this.rest ??= head.y;
    const eyes = drift.eye(head);
    const { side, throttle, lift } = vr.sticks;
    const got = float.stride(
      dt,
      up,
      eyes,
      drift.turn.clone().multiply(look),
      {
        ahead: throttle,
        aside: side,
        up: lift > 0.5,
        down: lift < -0.5,
        jump: lift > 0.5,
      },
      head.y - this.rest,
    );
    if (!got) return;
    drift.base.add(float.at).sub(eyes);
    drift.vel.copy(got);
    vr.carried = Math.max(vr.carried, Math.min(1, got.length()));
  }
}
