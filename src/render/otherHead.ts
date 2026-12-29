import * as THREE from "three/webgpu";
import type { CrewModel } from "./crewModel";
import { Speech } from "./speech";
import type { Face } from "./vrAvatar";

/** m from which a face is too small to see it move, and the cosines of how far off the view's middle and how far from the front it may be. */
const FAR = 7;
const SEEN = Math.cos(1);
const FRONT = -0.2;
const ABOUT = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 1, 0),
  Math.PI,
);

/** The head of another player (vrAvatar.ts): turned as theirs is. Its face stands still unless somebody looks at it. */
export class OtherHead {
  private readonly speech = new Speech();

  /** Each frame, where the body is having been set. */
  update(dt: number, model: CrewModel, f: Face) {
    const { head, torso } = model;
    const chest = torso.getWorldQuaternion(new THREE.Quaternion());
    // A head looks along its own +Z, a camera along its −Z.
    if (f.look)
      head.quaternion.copy(
        chest.clone().invert().multiply(f.look).multiply(ABOUT),
      );
    const at = head.getWorldPosition(new THREE.Vector3());
    const to = new THREE.Vector3().setFromMatrixPosition(f.eyes).sub(at);
    const far = to.length();
    // From further off the light face will do.
    if (far > (model.fine ? FAR + 1 : FAR)) {
      model.fine = false;
      model.watch(dt, { mood: "calm", still: !!f.look });
      return;
    }
    model.fine = true;
    if (far < 0.01) return;
    to.divideScalar(far);
    const view = new THREE.Vector3(0, 0, -1).transformDirection(f.eyes);
    if (-view.dot(to) < SEEN) return;
    const mine = to.applyQuaternion(
      (f.look ? f.look.clone().multiply(ABOUT) : chest).invert(),
    );
    if (mine.z < (f.look ? FRONT : -0.8)) return;
    this.speech.hear(dt, f.loud());
    model.watch(dt, {
      mood: "calm",
      facing: Math.atan2(mine.x, mine.z),
      still: !!f.look,
      speech: this.speech,
    });
  }
}
