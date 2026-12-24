import * as THREE from "three/webgpu";
import { smooth } from "./timeline";

/** A place and how it is turned. */
export interface Pose {
  p: THREE.Vector3;
  q: THREE.Quaternion;
}
/** How long the view takes to get there, and back to where it belongs (or back when the scene is skipped), s. */
const THERE = 0.5;
const BACK = 0.7;
const HURRY = 0.3;

/**
 * The view while a scene has it: from where it was to a place of the scene's, then to wherever the game would have it
 * by now. All in the ship's axes, so that it holds on one that moves.
 */
export class SceneCamera {
  private t = 0;
  private stood: THREE.Matrix4 | null = null;
  private left: { t: number; for: number } | null = null;
  constructor(
    private readonly from: Pose,
    private readonly spot: THREE.Vector3,
    private readonly up: THREE.Vector3,
    /** What it looks at, now. */
    private readonly look: () => THREE.Vector3,
    private readonly there = THERE,
  ) {}
  get done() {
    return !!this.left && this.left.t >= this.left.for;
  }
  get leaving() {
    return !!this.left;
  }
  /** For somebody who stands there themself: its place, held still and upright, facing what it first looked at (ahead −Z). */
  still() {
    this.stood ??= new THREE.Matrix4()
      .lookAt(
        this.spot,
        this.look()
          .clone()
          .projectOnPlane(this.up)
          .add(this.spot.clone().projectOnVector(this.up)),
        this.up,
      )
      .setPosition(this.spot);
    return this.stood;
  }
  /** The scene is over: back. */
  leave(hurry: boolean) {
    this.left ??= { t: 0, for: hurry ? HURRY : BACK };
  }
  /** A frame on. usual: where the game has it; gives where it is. */
  frame(dt: number, usual: Pose): Pose {
    this.t += dt;
    if (this.left) this.left.t += dt;
    const there = smooth(Math.min(1, this.t / this.there));
    const back = this.left
      ? smooth(Math.min(1, this.left.t / this.left.for))
      : 0;
    const p = this.from.p.clone().lerp(this.spot, there).lerp(usual.p, back);
    // Aimed from wherever it is on the way, so that what it goes to or comes from stays in sight.
    const aimed = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(p, this.look(), this.up),
    );
    const q = this.from.q
      .clone()
      .slerp(aimed, Math.min(1, 2 * there))
      .slerp(usual.q, Math.max(0, 2 * back - 1));
    return { p, q };
  }
}

const ray = new THREE.Raycaster();
/** Whether anything solid is between two places in the world. The ray goes from what is looked at, so a closed room round the other end stops it. */
export function sees(
  from: THREE.Vector3,
  to: THREE.Vector3,
  solids: THREE.Object3D[],
  camera: THREE.Camera,
) {
  const way = to.clone().sub(from);
  ray.camera = camera;
  ray.near = 0;
  ray.far = way.length() + 0.15;
  ray.set(from, way.normalize());
  return !ray.intersectObjects(solids, true).some((hit) => shown(hit.object));
}
function shown(o: THREE.Object3D | null): boolean {
  return !o || (o.visible && shown(o.parent));
}
