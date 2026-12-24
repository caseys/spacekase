import * as THREE from "three/webgpu";
import type { Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { averageOf } from "./worldPicture";
import { farColor } from "./worldColors";

/**
 * Stand-ins for solid bodies too small on screen to need terrain (and while their terrain is still
 * loading): a plain sunlit sphere in the body's average colour. Full terrain costs tens of MB per body.
 */
export class DistantBodies {
  readonly group = new THREE.Group();
  private readonly geo = new THREE.SphereGeometry(1, 48, 24);
  private readonly mats = new Map<number, THREE.Material>();
  private readonly meshes = new Map<number, THREE.Mesh>();

  constructor(bodies: readonly Body[]) {
    for (const b of bodies) {
      const color = farColor(b);
      const key = b.paint?.picture ? -b.id : color.getHex();
      let mat = this.mats.get(key);
      if (!mat) {
        const made = new THREE.MeshLambertNodeMaterial({ color });
        this.mats.set(key, (mat = made));
        if (b.paint?.picture)
          averageOf(b).then(
            (c) => made.color.copy(c),
            () => {
              /* its look's color, then */
            },
          );
      }
      const m = new THREE.Mesh(this.geo, mat);
      m.scale.setScalar(b.radius * 0.998); // just inside the terrain as that loads in over it
      m.visible = false;
      this.meshes.set(b.id, m);
      this.group.add(m);
    }
  }

  place(id: number, bodyRel: Vec3, visible: boolean) {
    const m = this.meshes.get(id);
    if (!m) return;
    m.visible = visible;
    if (visible) m.position.set(bodyRel[0], bodyRel[1], bodyRel[2]);
  }
}
