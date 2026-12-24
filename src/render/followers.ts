import * as THREE from "three/webgpu";
import type { Compiled, CPart } from "../vessel/craft";
import { jointsOf } from "../vessel/pose";
import { tiltOf } from "./partmesh";

const ONE = new THREE.Vector3(1, 1, 1);
const frame = (p: CPart) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...p.pos), tiltOf(p), ONE);

/**
 * What is drawn beside a ship's parts but belongs to one (a flame, a thruster's jet, a parachute) and goes along when a joint
 * moves that part. Ships without joints keep none of it.
 */
export class Followers {
  private readonly on: boolean;
  private readonly from: THREE.Matrix4[];
  private readonly all: { part: number; go: (m: THREE.Matrix4) => void }[] = [];
  private bent: object | undefined;
  constructor(private readonly c: Compiled) {
    this.on = jointsOf(c).length > 0;
    this.from = this.on ? c.parts.map((p) => frame(p).invert()) : [];
    this.bent = c.rest?.bent;
  }
  /** go: told how the part has moved since the ship was put together here. */
  private add(part: number, go: (m: THREE.Matrix4) => void) {
    if (this.on) this.all.push({ part, go });
  }
  object(part: number, o: THREE.Object3D) {
    const was = new THREE.Matrix4().compose(o.position, o.quaternion, o.scale);
    this.add(part, (m) =>
      was.clone().premultiply(m).decompose(o.position, o.quaternion, o.scale),
    );
  }
  place(part: number, at?: THREE.Matrix4) {
    if (!at) return;
    const was = at.clone();
    this.add(part, (m) => at.multiplyMatrices(m, was));
  }
  point(part: number, v: THREE.Vector3) {
    const was = v.clone();
    this.add(part, (m) => v.copy(was).applyMatrix4(m));
  }
  way(part: number, v: THREE.Vector3) {
    const was = v.clone();
    this.add(part, (m) => v.copy(was).transformDirection(m));
  }
  then(part: number, go: () => void) {
    this.add(part, go);
  }
  /** True: the ship's joints have moved since the last time, and its parts (meshes) and all this with them. */
  follow(meshes: THREE.Object3D[]): boolean {
    if (!this.on || this.c.rest?.bent === this.bent) return false;
    this.bent = this.c.rest?.bent;
    const now = this.c.parts.map((p, i) => frame(p).multiply(this.from[i]));
    this.c.parts.forEach((p, i) => {
      meshes[i].position.set(...p.pos);
      meshes[i].quaternion.copy(tiltOf(p));
    });
    for (const x of this.all) x.go(now[x.part]);
    return true;
  }
}
