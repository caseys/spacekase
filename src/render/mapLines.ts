import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { Ribbon } from "./ribbon";

/** A straight line in the map between two points of the world (root frame, m). opacity: 0..1 (default 0.8). dashed: in dashes instead of whole. */
export interface MapLine {
  from: Vec3;
  to: Vec3;
  color: number;
  opacity?: number;
  dashed?: boolean;
}
/** How many dashes a dashed line is cut into, whatever its length, and how much of each is drawn. */
const DASHES = 24;
const DRAWN = 0.6;
/** A dashed line as its dashes; a whole one as it is. */
function pieces(l: MapLine): MapLine[] {
  if (!l.dashed) return [l];
  const at = (f: number): Vec3 => [
    l.from[0] + (l.to[0] - l.from[0]) * f,
    l.from[1] + (l.to[1] - l.from[1]) * f,
    l.from[2] + (l.to[2] - l.from[2]) * f,
  ];
  return Array.from({ length: DASHES }, (_, i) => ({
    ...l,
    from: at(i / DASHES),
    to: at((i + DRAWN) / DASHES),
  }));
}

/** Plugins' lines in the map, drawn as one. */
export class MapLines {
  private obj: Ribbon | null = null;
  constructor(private readonly scene: THREE.Scene) {}

  /** rel: from the world to render space. */
  update(lines: MapLine[], rel: (w: Vec3) => Vec3) {
    const list = lines.flatMap(pieces);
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
      this.scene.add(this.obj);
    }
    const o = this.obj;
    const col = new THREE.Color();
    list.forEach((l, i) => {
      col.setHex(l.color);
      [l.from, l.to].forEach((w, k) => {
        o.pts.set(rel(w), (i * 2 + k) * 3);
        o.cols.set([col.r, col.g, col.b, l.opacity ?? 0.8], (i * 2 + k) * 4);
      });
    });
    o.commitPoints();
    o.commitColors();
    o.geometry.setDrawRange(0, list.length * 6);
  }
}
