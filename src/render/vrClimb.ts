import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import { suitSound } from "../audio/suit";
import { cabinOf, isOpen } from "./openCabin";
import { partDef } from "../vessel/catalog";
import { Grips, Pace, palmOf, type Grip, type Hold } from "./vrHold";

/** How far from a surface a hand takes hold, m. */
export const GRASP = 0.2;
const WAYS = [0, 1, 2].flatMap((k) =>
  [-1, 1].map((s) => new THREE.Vector3().setComponent(k, s)),
);
/** How far the stick takes somebody from where a hand that holds on has them, m: about what an arm has to spare. */
const SPARE = 0.45;
/** The fastest they leave what they let go of, m/s. */
const FLING = 1.8;
/** What of these can be touched: the meshes drawn, not glows. */
export function meshes(of: THREE.Object3D[]) {
  const solid: THREE.Object3D[] = [];
  const glows = (m: THREE.Material | THREE.Material[]) =>
    !Array.isArray(m) && m.blending === THREE.AdditiveBlending;
  for (const o of of)
    o.traverseVisible((x) => {
      if (
        x instanceof THREE.Mesh &&
        !glows(x.material as THREE.Material | THREE.Material[])
      )
        solid.push(x);
    });
  return solid;
}
/** Whether there is something to hold at p (world). */
export function touches(p: THREE.Vector3, of: THREE.Object3D[]) {
  const ray = new THREE.Raycaster();
  ray.far = GRASP * 2;
  const solid = meshes(of);
  return WAYS.some((d) => {
    ray.set(p.clone().addScaledVector(d, -GRASP), d);
    return ray.intersectObjects(solid, false).length > 0;
  });
}
/** Where the eyes of whoever flies it are: the part they sit in, as drawn (world). */
export function seatEye(part: THREE.Object3D, id: string) {
  const c = cabinOf(partDef(id));
  if (!c) return null;
  const m = part.matrixWorld.clone();
  if (isOpen(c)) m.multiply(c.turn);
  return new THREE.Vector3(...c.eye).applyMatrix4(m);
}

/** Hands that hold on to something that stands still in a frame: they carry whoever they belong to. */
export class Climb {
  private readonly grips = new Grips();
  /** How far the stick has taken them from where the hands have them (the frame's axes, level). */
  private readonly spare = new THREE.Vector3();
  private readonly pace = new Pace();
  /** How they were going as the last hand let go (the frame's axes); null: told already, or still holding. */
  private flung: THREE.Vector3 | null = null;
  /** Off the ground: on their hands, falling, or on top of something. */
  high = false;
  /** How fast they fall, m/s. */
  fall = 0;
  get holding() {
    return this.grips.size > 0;
  }
  reset() {
    this.grips.clear();
    this.spare.set(0, 0, 0);
    this.flung = null;
    this.high = false;
    this.fall = 0;
  }
  /** frame: world; place: the player's, as last drawn. solid: whether something not among these is there to hold (world). */
  grab(
    hand: THREE.Matrix4,
    of: THREE.Object3D[],
    frame: THREE.Matrix4,
    place: () => THREE.Matrix4,
    solid?: (p: THREE.Vector3) => boolean,
  ): Hold | null {
    const p = palmOf(hand);
    if (!solid?.(p) && !touches(p, of)) return null;
    const palm = (h: THREE.Matrix4) =>
      palmOf(h).applyMatrix4(place().clone().invert());
    const at = p.applyMatrix4(frame.clone().invert());
    const g: Grip = { at, palm: palm(hand) };
    if (!this.grips.size) this.pace.reset();
    const release = this.grips.add(g, at);
    this.spare.set(0, 0, 0);
    this.flung = null;
    this.high = true;
    this.fall = 0;
    audio.from(palmOf(hand), () => suitSound("grip"));
    return {
      lies: true,
      at: () => g.at.clone().applyMatrix4(frame),
      move: (h) => void (g.palm = palm(h)),
      drop: () => {
        if (!release()) return;
        if (!this.grips.size) this.flung = this.pace.v.clone();
        suitSound("release");
      },
    };
  }
  /** Where the hands have the origin of their place, turned so (the frame's axes). */
  origin(turn?: THREE.Quaternion) {
    return this.grips.origin(turn).add(this.spare);
  }
  /** And where it came to, walls and floors allowing. */
  put(at: THREE.Vector3, dt: number) {
    // (the stick's share of what a wall stopped is not owed to them afterwards)
    const off = this.grips.size && at.clone().sub(this.origin());
    if (off && off.lengthSq() > 1e-8) {
      const n = off.normalize();
      this.spare.addScaledVector(n, -Math.min(0, this.spare.dot(n)));
    }
    this.grips.put(at.clone().sub(this.spare));
    this.pace.step(at, dt, FLING);
  }
  /** How they were going as they let go: told once. */
  flight() {
    const v = this.flung;
    this.flung = null;
    return v;
  }
  /** The stick takes them so far (the frame's axes), as far as their arms let it. */
  lean(by: THREE.Vector3) {
    this.spare.add(by).clampLength(0, SPARE);
  }
  /** What they hold on to has gone up by so much, m. */
  lift(by: number) {
    this.grips.lift(by);
    this.pace.shift(new THREE.Vector3(0, by, 0));
  }
  /** The top of what is under a point of the frame, which has its y up (null: nothing within reach). */
  under(p: THREE.Vector3, of: THREE.Object3D[], frame: THREE.Matrix4) {
    const down = new THREE.Vector3(0, -1, 0).transformDirection(frame);
    const ray = new THREE.Raycaster(p.clone().applyMatrix4(frame), down, 0, 60);
    const hit = ray.intersectObjects(meshes(of), false)[0];
    return hit ? p.y - hit.distance : null;
  }
}
