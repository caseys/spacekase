import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * The marks in front of the cockpit's attitude ball: the way it flies and the way back, the next burn, the target, which way to push to meet it, and where the nose belongs on the way to orbit.
 * Each is a shape of its own on a black disc: seen against sky, ground and lines alike, and told apart without its colour.
 */
export interface Marks {
  /** Unit directions in the panel's axes; null: there is none. */
  ahead: THREE.Vector3 | null;
  burn: THREE.Vector3 | null;
  climb: THREE.Vector3 | null;
  target: THREE.Vector3 | null;
  push: THREE.Vector3 | null;
  /** That push is still to come: dimmed. */
  later: boolean;
}
const LIME = 0xd6ff3a;
const PINK = 0xff7ad9;
/** How bright it is while it is still to come, as on the page (navball.ts). */
const DIM = 0.45;
/** Where the near side of the ball ends for them: past it, a mark is out of sight or waits at the edge. */
const SIDE = -0.35;
const EDGE = -0.63;
const FACING = new THREE.Vector3(0, 0, -1);

const ring = (r: number, wide: number) =>
  new THREE.RingGeometry(r - wide / 2, r + wide / 2, 32);
/** An arrow up, as on the page: `half` its length. */
const arrow = (half: number) =>
  new THREE.ShapeGeometry(
    new THREE.Shape(
      [
        [0, 1],
        [-0.89, 0],
        [-0.33, 0],
        [-0.33, -1],
        [0.33, -1],
        [0.33, 0],
        [0.89, 0],
      ].map(([x, y]) => new THREE.Vector2(x * half, y * half)),
    ),
  );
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
  private readonly paint: THREE.MeshBasicMaterial;
  constructor(
    shape: THREE.BufferGeometry[],
    disc: number,
    private readonly color: number,
    /** how far over the ball, of its radius: which lies on top */ private readonly over: number,
    /** it waits at the edge while it is behind */ private readonly waits: boolean,
  ) {
    const back = new THREE.Mesh(
      new THREE.CircleGeometry(disc, 32).rotateY(Math.PI),
      new THREE.MeshBasicMaterial({ color: 0x05070a }),
    );
    this.paint = new THREE.MeshBasicMaterial({ color });
    const front = new THREE.Mesh(
      mergeGeometries(shape).rotateY(Math.PI),
      this.paint,
    );
    front.position.z = -0.0005;
    this.group.add(back, front);
    this.group.visible = false;
  }
  dim(k: number) {
    this.paint.color.set(this.color).multiplyScalar(k ** 2.2); // (as the page dims: by what the eye sees)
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
    1.03,
    false,
  );
  private readonly back = new Mark(
    [ring(0.0097, 0.0034), ...bars(4, Math.PI / 4, 0.0042, 0.0084)],
    0.0132,
    LIME,
    1.03,
    false,
  );
  private readonly target = new Mark(
    [ring(0.0106, 0.0028), ring(0.0058, 0.0026), spot(0.002)],
    0.0136,
    PINK,
    1.043,
    true,
  );
  private readonly burn = new Mark(
    [ring(0.0062, 0.0036), ...bars(4, 0, 0.0108, 0.0062)],
    0.0152,
    0x55b8ff,
    1.056,
    true,
  );
  // (the little wings of the ship itself, in white: bring those over it)
  private readonly climb = new Mark(
    [
      spot(0.0024),
      ...bars(2, Math.PI / 2, 0.0098, 0.008),
      ...bars(1, Math.PI, 0.0088, 0.006),
    ],
    0.0146,
    0xffffff,
    1.02,
    true,
  );
  // (under all the others, and longer than their discs: on the same spot it hides none of them, and its two ends still show)
  private readonly push = new Mark([arrow(0.017)], 0.0178, PINK, 1.01, true);
  constructor() {
    this.group.add(
      this.push.group,
      this.climb.group,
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
    this.climb.put(m.climb, middle, R);
    this.push.put(m.push, middle, R);
    this.push.dim(m.later ? DIM : 1);
  }
}
