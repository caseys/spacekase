import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * The jetpack's hand controllers: folded against the back while it is off, swung out round both sides to the waist once
 * it is on, where their wearer sees them on looking down. In a torso's axes: front +Z, up +Y, from the middle of the back.
 */
const OUT = 1.45; // rad about the pivot: from behind to beside
const IN = 0.2; // rad, once out: the grips come in under the eyes
const SPEED = 3; // of the whole swing, a second

const METAL = new THREE.MeshStandardMaterial({
  color: 0xc4c9d1,
  roughness: 0.55,
  metalness: 0.4,
});
const GLOW = new THREE.MeshBasicMaterial({ color: 0x6dff9a });

export class PackArms {
  readonly group = new THREE.Group();
  private readonly sides: THREE.Group[] = [];
  private k = 0;

  /** wide: from the middle to where they are hinged. */
  constructor(wide: number) {
    for (const s of [-1, 1]) {
      const side = new THREE.Group();
      side.position.set(s * wide, 0, 0);
      const x = s * 0.035;
      // The arm, hanging from the hinge; a grip and its green light at the far end.
      const metal = new THREE.Mesh(
        mergeGeometries([
          new THREE.BoxGeometry(0.035, 0.045, 0.5).translate(x, 0, 0.25),
          new THREE.BoxGeometry(0.065, 0.05, 0.09).translate(x, 0.01, 0.52),
          new THREE.BoxGeometry(0.022, 0.07, 0.022).translate(x, 0.065, 0.52),
        ]),
        METAL,
      );
      const light = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, 0.008, 0.018).translate(x, 0.104, 0.52),
        GLOW,
      );
      side.add(metal, light);
      this.sides.push(side);
      this.group.add(side);
    }
    this.pose(0);
  }
  update(dt: number, on: boolean) {
    const k = Math.max(0, Math.min(1, this.k + (on ? dt : -dt) * SPEED));
    if (k !== this.k) this.pose((this.k = k));
  }
  private pose(k: number) {
    this.group.visible = k > 0;
    const e = k * k * (3 - 2 * k);
    this.sides.forEach((side, i) => {
      side.rotation.y = (i ? -1 : 1) * (OUT * (1 - e) - IN * e);
      side.scale.z = 0.35 + 0.65 * e;
    });
  }
}
