import * as THREE from "three/webgpu";

/**
 * In a pod with a panel of its own our instruments go in front of that. They are brought toward the eye and made smaller by
 * the same share, so that from the seat they look as they always do, however near the pod's own panel is.
 */
export class Nearer {
  private readonly eye: THREE.Vector3;
  private readonly share: number;
  constructor(
    eye: readonly [number, number, number],
    private readonly walls: readonly THREE.Object3D[],
  ) {
    this.eye = new THREE.Vector3(...eye);
    this.share = this.fit();
  }
  /** How much nearer the first thing in the way is than where they would be, at many points across them. */
  private fit(): number {
    if (!this.walls.length) return 1;
    for (const w of this.walls) w.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    let least = 1;
    for (const x of [-0.24, -0.12, 0, 0.12, 0.24])
      for (const [y, z] of [
        [0.5, 0.17],
        [0.45, 0.3],
        [0.4, 0.4],
        [0.25, 0.5],
      ]) {
        const to = new THREE.Vector3(x, y, z);
        const far = to.length();
        ray.set(this.eye, to.divideScalar(far));
        ray.near = 0.2; // straps and levers are nearer
        ray.far = far;
        const hit = ray
          .intersectObjects([...this.walls], false)
          .find((h) => h.object.visible);
        if (hit) least = Math.min(least, (hit.distance - 0.05) / far);
      }
    return Math.max(0.36, least);
  }
  /** The main panel, which the rest goes by as if it hadn't moved. */
  panel(o: THREE.Object3D) {
    const g = new THREE.Group();
    this.stand(g);
    o.parent?.add(g);
    g.add(o);
  }
  /** What is placed from the cabin's own origin. */
  stand(o: THREE.Object3D) {
    o.position.copy(this.eye).multiplyScalar(1 - this.share);
    o.scale.setScalar(this.share);
  }
}
