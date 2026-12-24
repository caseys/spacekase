import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * The marks in front of the cockpit's attitude ball: the way it flies and the way back, the next burn, and the target.
 * Each is a shape of its own on a black disc: seen against sky, ground and lines alike, and told apart without its colour.
 */
export interface Marks {
  /** Unit directions in the panel's axes; null: there is none. */
  ahead: THREE.Vector3 | null;
  burn: THREE.Vector3 | null;
  target: THREE.Vector3 | null;
}
const LIME = 0xd6ff3a;
/** Where the near side of the ball ends for them: past it, a mark is out of sight or waits at the edge. */
const SIDE = -0.35;
const EDGE = -0.63;
const FACING = new THREE.Vector3(0, 0, -1);

const ring = (r: number, wide: number) =>
  new THREE.RingGeometry(r - wide / 2, r + wide / 2, 32);
const spot = (r: number) => new THREE.CircleGeometry(r, 16);
/** Bars from the middle outward. at: how far out their middle is. */
const bars = (n: number, first: number, at: number, long: number) =>
  Array.from({ length: n }, (_, i) =>
    new THREE.PlaneGeometry(0.0034, long)
      .translate(0, at, 0)
      .rotateZ(first + (i * 2 * Math.PI) / n),
  );

class Mark {
  readonly group = new THREE.Group();
  constructor(
    shape: THREE.BufferGeometry[],
    disc: number,
    color: number,
    /** how far over the ball, of its radius: which lies on top */ private readonly over: number,
    /** it waits at the edge while it is behind */ private readonly waits: boolean,
  ) {
    const back = new THREE.Mesh(
      new THREE.CircleGeometry(disc, 32).rotateY(Math.PI),
      new THREE.MeshBasicMaterial({ color: 0x05070a }),
    );
    const front = new THREE.Mesh(
      mergeGeometries(shape).rotateY(Math.PI),
      new THREE.MeshBasicMaterial({ color }),
    );
    front.position.z = -0.0005;
    this.group.add(back, front);
    this.group.visible = false;
  }
  put(d: THREE.Vector3 | null, middle: THREE.Vector3, R: number) {
    const near = !!d && d.z < SIDE;
    this.group.visible = near || (!!d && this.waits);
    if (!d || !this.group.visible) return;
    const to = d.clone();
    if (!near) {
      // Smaller, at the edge it will come in by: turn that way.
      const m = Math.hypot(d.x, d.y);
      const k = Math.sqrt(1 - EDGE * EDGE);
      if (m > 1e-3) to.set((d.x / m) * k, (d.y / m) * k, EDGE);
      else to.set(0, k, EDGE);
    }
    this.group.scale.setScalar(near ? 1 : 0.65);
    this.group.position.copy(middle).addScaledVector(to, R * this.over);
    if (near) this.group.quaternion.setFromUnitVectors(FACING, to);
    else this.group.quaternion.identity();
  }
}

export class BallMarks {
  readonly group = new THREE.Group();
  private readonly ahead = new Mark(
    [ring(0.0097, 0.0038), spot(0.0024)],
    0.0132,
    LIME,
    1.02,
    false,
  );
  private readonly back = new Mark(
    [ring(0.0097, 0.0034), ...bars(4, Math.PI / 4, 0.0042, 0.0084)],
    0.0132,
    LIME,
    1.02,
    false,
  );
  private readonly target = new Mark(
    [ring(0.0106, 0.0028), ring(0.0058, 0.0026), spot(0.002)],
    0.0136,
    0xff7ad9,
    1.033,
    true,
  );
  private readonly burn = new Mark(
    [ring(0.0062, 0.0036), ...bars(4, 0, 0.0108, 0.0062)],
    0.0152,
    0x55b8ff,
    1.046,
    true,
  );
  constructor() {
    this.group.add(
      this.ahead.group,
      this.back.group,
      this.target.group,
      this.burn.group,
    );
  }
  /** middle: the ball's, R its radius. */
  update(m: Marks, middle: THREE.Vector3, R: number) {
    this.ahead.put(m.ahead, middle, R);
    this.back.put(m.ahead?.clone().negate() ?? null, middle, R);
    this.target.put(m.target, middle, R);
    this.burn.put(m.burn, middle, R);
  }
}
