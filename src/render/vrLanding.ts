import * as THREE from "three/webgpu";
import { stickOf } from "./vrHold";

const POINTS = 24;
const FAST = 5.5; // m/s it leaves the hand
const G = 9.8;
/** The upper button of the right hand, B (Y is the menu). */
const UPPER = 5;
interface Pointer {
  at: THREE.Matrix4;
  pad?: Gamepad;
}

/** Where a player who holds B or Y would stand: a curve from the hand to a ring on a level floor, its arrow the way they will face, which the stick turns. */
export class Landing {
  readonly group = new THREE.Group();
  private readonly curve: THREE.Line;
  private readonly spot = new THREE.Group();
  private hand = -1;
  /** Where, and how far they are turned from the way they look. */
  private turn = 0;

  constructor() {
    const m = new THREE.LineBasicMaterial({ color: 0xffb44d });
    this.curve = new THREE.Line(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(POINTS * 3), 3),
      ),
      m,
    );
    this.curve.frustumCulled = false;
    const flat = new THREE.MeshBasicMaterial({
      color: 0xffb44d,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.28, 40).rotateX(-Math.PI / 2),
      flat,
    );
    const s = new THREE.Shape()
      .moveTo(0, 0.46)
      .lineTo(0.1, 0.32)
      .lineTo(-0.1, 0.32);
    const arrow = new THREE.Mesh(
      new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2),
      flat,
    );
    this.spot.add(ring, arrow);
    this.group.add(this.curve, this.spot);
    this.group.visible = false;
  }
  get on() {
    return this.hand >= 0;
  }

  /** hands: left and right, world. head: in the place, which is where their room is. The new place, once the button is let go. */
  update(
    hands: (Pointer | null)[],
    head: { at: THREE.Vector3; yaw: number },
    place: THREE.Matrix4,
  ): THREE.Matrix4 | null {
    const down = (i: number) => !!hands[i]?.pad?.buttons[UPPER]?.pressed;
    if (!this.on) {
      this.hand = down(1) ? 1 : -1;
      this.turn = 0;
      if (!this.on) return null;
    }
    const h = hands[this.hand];
    if (!h) {
      this.stop();
      return null;
    }
    if (down(this.hand)) {
      this.show(h, head, place);
      return null;
    }
    const to = this.spot.position.clone();
    this.stop();
    // Turned about their head, which comes to be over the spot.
    return new THREE.Matrix4()
      .makeTranslation(to.x, 0, to.z)
      .multiply(
        new THREE.Matrix4().makeRotationY(
          this.turn + new THREE.Euler().setFromRotationMatrix(place, "YXZ").y,
        ),
      )
      .multiply(new THREE.Matrix4().makeTranslation(-head.at.x, 0, -head.at.z));
  }
  private stop() {
    this.hand = -1;
    this.group.visible = false;
  }
  private show(h: Pointer, head: { yaw: number }, place: THREE.Matrix4) {
    const p = new THREE.Vector3().setFromMatrixPosition(h.at);
    const v = new THREE.Vector3(0, 0, -FAST).transformDirection(h.at);
    v.multiplyScalar(FAST);
    const t = (v.y + Math.sqrt(v.y * v.y + 2 * G * Math.max(0, p.y))) / G;
    const at = this.curve.geometry.getAttribute("position");
    for (let i = 0; i < POINTS; i++) {
      const k = (t * i) / (POINTS - 1);
      at.setXYZ(
        i,
        p.x + v.x * k,
        Math.max(0.01, p.y + v.y * k - (G * k * k) / 2),
        p.z + v.z * k,
      );
    }
    at.needsUpdate = true;
    const [x, y] = stickOf(h.pad);
    if (Math.hypot(x, y) > 0.5) this.turn = Math.atan2(-x, -y);
    this.spot.position.set(p.x + v.x * t, 0.012, p.z + v.z * t);
    this.spot.rotation.y =
      new THREE.Euler().setFromRotationMatrix(place, "YXZ").y +
      head.yaw +
      this.turn;
    this.group.visible = true;
  }
}
