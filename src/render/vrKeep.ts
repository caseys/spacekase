import * as THREE from "three/webgpu";

/** Moves a point in place to the nearest place with room for a head. Allocates nothing. */
export type Fit = (p: THREE.Vector3) => void;

/** A correction deeper than this in one frame is tracking that jumped, not a step: the view blinks (m). */
const JUMP = 0.4;

/**
 * "Stay inside this volume" for a player who walks about a real room: when the real head would be through a wall, the
 * whole play space is moved back by that depth, and the move is kept while they walk on. When the real head is inside
 * again, the move bleeds away with their movement (a third of each step, never while they hold still), so a return to
 * the real chair is a return to the seat. Any volume will do, as a `Fit`: a ship's cabin now, a building's interior
 * later. A second fit (`hold`) is for floor and ceiling: it holds the head only while it is beyond them and keeps nothing.
 * All places are in one frame (the one the volume is in).
 */
export class StayInside {
  /** How far the play space has been moved to keep the head through walls: kept, bleeding. */
  readonly offset = new THREE.Vector3();
  /** What to add to the place they are put at: the offset and the hold of this frame. */
  readonly shift = new THREE.Vector3();
  /** How deep the last frame's push was, m. */
  deep = 0;
  /** The last frame's push was a jump of the tracking, not a step. */
  jumped = false;
  private readonly at = new THREE.Vector3();
  private readonly was = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private seen = false;

  /** eye: where the real head is in the volume's frame, before any offset. Gives the shift to use. */
  settle(eye: THREE.Vector3, fit: Fit, hold?: Fit) {
    const { at, was, offset, last } = this;
    if (this.seen && offset.lengthSq() > 0) {
      at.copy(eye);
      was.copy(eye);
      fit(at);
      const step = eye.distanceTo(last);
      if (at.distanceToSquared(was) < 1e-8 && step > 1e-4) {
        const len = offset.length();
        offset.multiplyScalar(Math.max(0, len - step / 3) / len);
        if (offset.lengthSq() < 1e-10) offset.set(0, 0, 0);
      }
    }
    last.copy(eye);
    this.seen = true;
    at.copy(eye).add(offset);
    was.copy(at);
    fit(at);
    offset.add(at).sub(was);
    this.deep = at.distanceTo(was);
    this.jumped = this.deep > JUMP;
    was.copy(at);
    hold?.(at);
    this.shift.copy(offset).add(at).sub(was);
    return this.shift;
  }
  /** Where they were put again, or the volume is another: nothing to carry over. */
  reset() {
    this.offset.set(0, 0, 0);
    this.shift.set(0, 0, 0);
    this.deep = 0;
    this.jumped = false;
    this.seen = false;
  }
}

/** A black shell about the head that clears by itself: for the one time in a while the tracking jumps into a wall. */
export class Blink {
  readonly mesh: THREE.Mesh;
  private readonly m = new THREE.MeshBasicMaterial({
    color: 0x000000,
    side: THREE.BackSide,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
  });
  private v = 0;
  constructor() {
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 8), this.m);
    this.mesh.name = "blink";
    this.mesh.renderOrder = 900;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  /** Fully dark now, clearing over about a third of a second. */
  hit() {
    this.v = 1;
  }
  /** At the head, in the scene it is drawn in. */
  update(dt: number, head: THREE.Vector3, into: THREE.Object3D) {
    this.v = Math.max(0, this.v - dt * 3);
    this.m.opacity = this.v;
    this.mesh.visible = this.v > 0;
    if (!this.mesh.visible) return this.mesh.removeFromParent();
    if (this.mesh.parent !== into) into.add(this.mesh);
    this.mesh.position.copy(head);
  }
}
