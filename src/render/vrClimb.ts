import * as THREE from "three/webgpu";
import { suitSound } from "../audio/suit";
import { cabinOf, isOpen } from "./openCabin";
import { partDef } from "../vessel/catalog";
import { palmOf, type Hold } from "./vrHold";

/** How far from a surface a hand takes hold, m. */
const NEAR = 0.2;
const WAYS = [0, 1, 2].flatMap((k) =>
  [-1, 1].map((s) => new THREE.Vector3().setComponent(k, s)),
);
/** What of these can be touched: the meshes drawn, not the sprites of their glows. */
function meshes(of: THREE.Object3D[]) {
  const solid: THREE.Object3D[] = [];
  for (const o of of)
    o.traverseVisible((x) => void (x instanceof THREE.Mesh && solid.push(x)));
  return solid;
}
/** Whether there is something to hold at p (world). */
export function touches(p: THREE.Vector3, of: THREE.Object3D[]) {
  const ray = new THREE.Raycaster();
  ray.far = NEAR * 2;
  const solid = meshes(of);
  return WAYS.some((d) => {
    ray.set(p.clone().addScaledVector(d, -NEAR), d);
    return ray.intersectObjects(solid, false).length > 0;
  });
}
/** Whether there is a top just under p to hook a hand over: a ledge, a rung, a rail. */
function onTop(p: THREE.Vector3, of: THREE.Object3D[], up: THREE.Vector3) {
  const ray = new THREE.Raycaster(
    p.clone().addScaledVector(up, 0.15),
    up.clone().negate(),
    0,
    0.3,
  );
  const hit = ray.intersectObjects(meshes(of), false)[0];
  if (!hit?.face) return false;
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  return Math.abs(n.dot(up)) > 0.55;
}
/** Where the eyes of whoever flies it are: the part they sit in, as drawn (world). */
export function seatEye(part: THREE.Object3D, id: string) {
  const c = cabinOf(partDef(id));
  if (!c) return null;
  const m = part.matrixWorld.clone();
  if (isOpen(c)) m.multiply(c.turn);
  return new THREE.Vector3(...c.eye).applyMatrix4(m);
}

/** A hand's hold: where (the frame's axes), and where the palm is (the player's place). */
export interface Grip {
  at: THREE.Vector3;
  palm: THREE.Vector3;
}
/** Hands that hold on to something that stands still in a frame: they carry whoever they belong to. */
export class Climb {
  private readonly grips = new Set<Grip>();
  /** Off the ground: on their hands, falling, or on top of something. */
  high = false;
  /** How fast they fall, m/s. */
  fall = 0;
  get holding() {
    return this.grips.size > 0;
  }
  reset() {
    this.grips.clear();
    this.high = false;
    this.fall = 0;
  }
  /** frame: world; place: the player's, as last drawn. edged: there is weight, so only a top can be hung from. */
  grab(
    hand: THREE.Matrix4,
    of: THREE.Object3D[],
    frame: THREE.Matrix4,
    place: () => THREE.Matrix4,
    edged = false,
  ): Hold | null {
    const p = palmOf(hand);
    if (!touches(p, of)) return null;
    const up = new THREE.Vector3(0, 1, 0).transformDirection(frame);
    if (edged && !onTop(p, of, up)) return null;
    const palm = (h: THREE.Matrix4) =>
      palmOf(h).applyMatrix4(place().clone().invert());
    const g: Grip = {
      at: p.applyMatrix4(frame.clone().invert()),
      palm: palm(hand),
    };
    this.grips.add(g);
    this.high = true;
    this.fall = 0;
    suitSound("grip");
    return {
      at: () => g.at.clone().applyMatrix4(frame),
      move: (h) => void (g.palm = palm(h)),
      drop: () => void (this.grips.delete(g) && suitSound("release")),
    };
  }
  /** Where the hands have the origin of their place, turned so (the frame's axes). */
  origin(turn: THREE.Quaternion) {
    const at = new THREE.Vector3();
    for (const g of this.grips)
      at.add(g.at).sub(g.palm.clone().applyQuaternion(turn));
    return at.divideScalar(this.grips.size);
  }
  /** The top of what is under a point of the frame, which has its y up (null: nothing within reach). */
  under(p: THREE.Vector3, of: THREE.Object3D[], frame: THREE.Matrix4) {
    const down = new THREE.Vector3(0, -1, 0).transformDirection(frame);
    const ray = new THREE.Raycaster(p.clone().applyMatrix4(frame), down, 0, 60);
    const hit = ray.intersectObjects(meshes(of), false)[0];
    return hit ? p.y - hit.distance : null;
  }
}
