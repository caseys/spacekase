import * as THREE from "three/webgpu";
import type { Float } from "../ui/float";
import { palmOf, type Hold } from "./vrHold";
import type { Aim } from "./vrPanel";
import type { VrView } from "./vr";
import { Trail } from "./vrTrail";

/** How fast the stick takes one along, and the hardest push off a wall, m/s. */
const SPEED = 0.9;
const FASTEST = 1.8;

/** What a hand holds on to: where that is (ship's axes), and where the palm is (the player's place). */
interface Grip {
  at: THREE.Vector3;
  palm: THREE.Vector3;
}

/**
 * Afloat in a station in VR: a hand that closes near a wall holds on there, and moving it moves the player; letting go,
 * they drift on as they were going. Everything is in the ship's axes, so a ship that turns takes them along.
 */
export class FloatStance {
  /** Where the player's place is, and how it is turned. */
  private readonly base = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly vel = new THREE.Vector3();
  private readonly grips = new Set<Grip>();
  private times = 0;
  private readonly trail = new Trail();
  constructor(
    private readonly float: Float,
    private readonly vr: VrView,
  ) {}

  grab(hand: THREE.Matrix4): Hold | null {
    const ship = this.float.axes();
    const at = palmOf(hand).applyMatrix4(ship.clone().invert());
    const door = this.float.catch(at) ?? this.float.hatches.grab(at);
    if (door)
      return {
        at: () => door.at().applyMatrix4(this.float.axes()),
        move: (h) =>
          door.move(palmOf(h).applyMatrix4(this.float.axes().clone().invert())),
        drop: door.drop,
      };
    if (!this.float.id) return null; // (gone out by that one)
    if (!this.float.solidAt(at)) return null;
    const palm = (h: THREE.Matrix4) =>
      palmOf(h).applyMatrix4(this.vr.place.matrixWorld.clone().invert());
    const g: Grip = { at, palm: palm(hand) };
    this.grips.add(g);
    return {
      at: () => g.at.clone().applyMatrix4(this.float.axes()),
      move: (h) => void (g.palm = palm(h)),
      drop: () => void this.grips.delete(g),
    };
  }

  /** A hatch's door or the airlock's panel, pulled at from afar or touched. */
  readonly target = (ray: THREE.Raycaster): Aim | null =>
    this.float.aim(ray, 0.25);
  /** Their body, once they have been put somewhere this frame. */
  get body() {
    return this.trail.pose(this.float.axes());
  }

  /** One frame: where they have got to, and the player put there. */
  update(dt: number, camera: THREE.PerspectiveCamera) {
    const { float, vr, base, turn, vel, grips } = this;
    const { at: head, look, yaw } = vr.headAt();
    float.look.set(0, 0, -1).applyQuaternion(look).applyQuaternion(turn);
    float.refresh();
    vr.lamp = float.lamp;
    const eye = () => head.clone().applyQuaternion(turn).add(base);
    if (this.times !== float.times) {
      this.times = float.times;
      turn.copy(float.ahead());
      vel.set(0, 0, 0);
      grips.clear();
      this.trail.reset(
        float.came ? new THREE.Vector3(0, 0, 1).applyQuaternion(turn) : null,
      );
      this.put(head);
    } else if (vr.rehomed) this.put(head);
    this.steer(dt, eye(), head, yaw);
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
      else vel.multiplyScalar(Math.exp(-dt * 0.12)); // the air in here
      base.addScaledVector(vel, dt);
    }
    const next = eye();
    const off = float.settle(next, vel, dt, !grips.size);
    base.add(float.at).sub(next);
    if (grips.size) {
      if (dt > 0)
        vel
          .lerp(base.clone().sub(was).divideScalar(dt), 1 - Math.exp(-dt * 15))
          .clampLength(0, FASTEST);
    } else {
      const into = off ? vel.dot(off) : 0;
      if (off && into < 0) vel.addScaledVector(off, -into);
      vr.carried = Math.max(vr.carried, Math.min(1, vel.length()));
    }
    this.trail.update(
      dt,
      eye(),
      turn.clone().multiply(look),
      new THREE.Vector3(0, -1, 0).applyQuaternion(turn),
      (p) => float.fit(p, true),
    );
    float.hatches.body = [float.at, ...this.trail.joints];
    vr.hang(
      camera,
      new THREE.Matrix4()
        .compose(base, turn, new THREE.Vector3(1, 1, 1))
        .premultiply(float.axes()),
    );
  }
  /** Their eyes where they were, wherever in the room those are now. */
  private put(head: THREE.Vector3) {
    this.base.copy(this.float.at).sub(head.clone().applyQuaternion(this.turn));
  }
  /** The right stick turns them about their head: to a side, and head over heels. */
  private steer(
    dt: number,
    eye: THREE.Vector3,
    head: THREE.Vector3,
    yaw: number,
  ) {
    const side = this.vr.turning(dt);
    const over = this.vr.turning(dt, "pitch");
    if (!side && !over) return;
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const was = this.turn.clone().invert();
    this.turn
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          side,
        ),
      )
      .multiply(new THREE.Quaternion().setFromAxisAngle(right, -over))
      .normalize();
    this.trail.turn(eye, this.turn.clone().multiply(was));
    this.base.copy(eye).sub(head.clone().applyQuaternion(this.turn));
    for (const g of this.grips)
      g.at.copy(g.palm).applyQuaternion(this.turn).add(this.base);
  }
}
