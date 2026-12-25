import * as THREE from "three/webgpu";
import { known } from "../science/notebook";
import { FIELDS, offEquator, poleOf } from "../science/radiation";
import type { Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { freeObjects } from "./free";

/** The belts of one world in the map: every shell somebody has carried a counter through, as a thin glowing skin. The rest isn't drawn, as nobody knows it's there. */
const ROUND = 72;
const UP = 26;
const cold = new THREE.Color(0x2b6cff);
const warm = new THREE.Color(0xff9a3c);
const hot = new THREE.Color(0xfff0c8);
export class Belts {
  private readonly group = new THREE.Group();
  private readonly mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  private shown = "";
  constructor(scene: THREE.Scene) {
    this.group.visible = false;
    scene.add(this.group);
  }

  /** b: the world to show them of (null: none). at: where its middle is, in render space. */
  update(b: Body | null, seen: boolean[], t: number, at: Vec3) {
    const f = b && FIELDS[b.name];
    this.group.visible = !!f;
    if (!b || !f) return;
    const key = `${b.id} ${seen.map(Number).join("")}`;
    if (key !== this.shown) {
      this.shown = key;
      this.build(b, seen);
    }
    const { up, mid } = poleOf(b, f, t);
    this.group.position.set(at[0] + mid[0], at[1] + mid[1], at[2] + mid[2]);
    this.group.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(...up),
    );
    this.group.scale.setScalar(b.radius);
  }
  private build(b: Body, seen: boolean[]) {
    for (const m of [...this.group.children]) {
      (m as THREE.Mesh).geometry.dispose();
      m.removeFromParent();
      freeObjects(m); // (the belts' material lives on, and would hold on to it)
    }
    const c = new THREE.Color();
    for (const { L, rate } of known(b, seen)) {
      if (rate < 0.4) continue;
      const most = Math.acos(Math.sqrt(1 / Math.max(1.02, L)));
      const pos: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      const k = Math.min(1, Math.log10(1 + rate) / 3); // 1000% a day and more is the hottest
      for (let j = 0; j <= UP; j++) {
        for (let i = 0; i <= ROUND; i++) {
          const lat = ((j / UP) * 2 - 1) * most;
          const r = L * Math.cos(lat) ** 2;
          const a = (i / ROUND) * 2 * Math.PI;
          const glow = 0.07 * (0.02 + k ** 1.7) * offEquator(Math.sin(lat));
          pos.push(
            r * Math.cos(lat) * Math.cos(a),
            r * Math.sin(lat),
            r * Math.cos(lat) * Math.sin(a),
          );
          if (k < 0.6) c.copy(cold).lerp(warm, k / 0.6);
          else c.copy(warm).lerp(hot, (k - 0.6) / 0.4);
          col.push(c.r * glow, c.g * glow, c.b * glow);
          if (i < ROUND && j < UP) {
            const q = j * (ROUND + 1) + i;
            idx.push(
              q,
              q + ROUND + 1,
              q + 1,
              q + 1,
              q + ROUND + 1,
              q + ROUND + 2,
            );
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, this.mat);
      m.frustumCulled = false;
      m.renderOrder = 2;
      this.group.add(m);
    }
  }
}
