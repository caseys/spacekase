import * as THREE from "three/webgpu";
import { attribute } from "three/tsl";
import type { Vec3 } from "../sim/vec";
import { dashes, Ribbon } from "./ribbon";

/** A straight line in the map between two points of the world (root frame, m). opacity: 0..1 (default 0.8). dashed: in dashes instead of whole. */
export interface MapLine {
  from: Vec3;
  to: Vec3;
  color: number;
  opacity?: number;
  dashed?: boolean;
}
/** Plugins' lines in the map, drawn as one. */
export class MapLines {
  private obj: Ribbon | null = null;
  constructor(private readonly scene: THREE.Scene) {}

  /** rel: from the world to render space. */
  update(list: MapLine[], rel: (w: Vec3) => Vec3) {
    if (this.obj) this.obj.visible = list.length > 0;
    if (!list.length) return;
    if (!this.obj || list.length * 2 > this.obj.points) {
      this.obj?.dispose();
      this.obj = new Ribbon(
        Math.max(32, list.length * 2) * 2,
        true,
        true,
        false,
      );
      const { geometry: g, material: m, points } = this.obj;
      for (const [name, n] of [
        ["endA", 3],
        ["endB", 3],
        ["dashed", 1],
      ] as const)
        g.setAttribute(
          name,
          new THREE.BufferAttribute(new Float32Array(points * 2 * n), n),
        );
      m.opacityNode = (m.opacityNode as any).mul(
        dashes(
          attribute("endA", "vec3"),
          attribute("endB", "vec3"),
          attribute("dashed", "float"),
        ),
      );
      this.scene.add(this.obj);
    }
    const o = this.obj;
    const { endA, endB, dashed } = o.geometry.attributes as Record<
      string,
      THREE.BufferAttribute
    >;
    const col = new THREE.Color();
    list.forEach((l, i) => {
      col.setHex(l.color);
      const ends = [rel(l.from), rel(l.to)];
      for (let v = i * 4; v < i * 4 + 4; v++) {
        endA.setXYZ(v, ...ends[0]);
        endB.setXYZ(v, ...ends[1]);
        dashed.setX(v, l.dashed ? 1 : 0);
      }
      ends.forEach((p, k) => {
        o.pts.set(p, (i * 2 + k) * 3);
        o.cols.set([col.r, col.g, col.b, l.opacity ?? 0.8], (i * 2 + k) * 4);
      });
    });
    endA.needsUpdate = endB.needsUpdate = dashed.needsUpdate = true;
    o.commitPoints();
    o.commitColors();
    o.geometry.setDrawRange(0, list.length * 6);
  }
}
