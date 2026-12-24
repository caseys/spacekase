import * as THREE from "three/webgpu";
import { add, cross, norm, scale, sub, type Vec3 } from "../sim/vec";

/** Points along it, and points round it. */
const N = 16;
const ROUND = 6;
/** m, half its thickness. */
export const THICK = 0.035;
let look: THREE.MeshStandardNodeMaterial | null = null;
/** What a hose is made of: the one run between ships and those a ship is built with (feedPipes.ts). */
export function hoseMaterial() {
  look ??= new THREE.MeshStandardNodeMaterial({
    color: "#e8c34a",
    roughness: 0.6,
    // A little light of its own, to be found at night.
    emissive: "#e8c34a",
    emissiveIntensity: 0.12,
    side: THREE.DoubleSide,
  });
  return look;
}
/** The coupling at an end of a hose: a short collar wider than it, at `at`, round the way it runs. */
export function collar(at: THREE.Vector3, along: THREE.Vector3): THREE.Mesh {
  // (a shape of its own: a ship's view lets go of its shapes when it goes)
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(THICK * 2.2, THICK * 2.2, 0.14, 12),
    hoseMaterial(),
  );
  m.position.copy(at);
  m.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    along.clone().normalize(),
  );
  return m;
}
/** A hose drawn hanging between two points: a thin tube that sags in the middle. Nothing is pulled by it. */
export class HoseLine {
  readonly line: THREE.Mesh;
  private readonly pos = new Float32Array((N + 1) * ROUND * 3);
  private readonly out = new Float32Array((N + 1) * ROUND * 3);
  /** Its couplings, where it meets each hull. */
  private readonly ends = [0, 1].map(() =>
    collar(new THREE.Vector3(), new THREE.Vector3(0, 1, 0)),
  );
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(this.out, 3));
    const faces: number[] = [];
    for (let k = 0; k < N; k++)
      for (let j = 0; j < ROUND; j++) {
        const [a, b] = [k * ROUND + j, k * ROUND + ((j + 1) % ROUND)];
        faces.push(a, b, a + ROUND, b, b + ROUND, a + ROUND);
      }
    g.setIndex(faces);
    this.line = new THREE.Mesh(g, hoseMaterial());
    this.line.add(...this.ends);
    this.line.frustumCulled = false;
    this.line.visible = false;
  }
  /** From a to b (relative to the view's centre), sagging by `up` (a unit direction); null: out of sight. */
  draw(ends: [Vec3, Vec3] | null, up: Vec3) {
    this.line.visible = !!ends;
    if (!ends) return;
    const [a, b] = ends;
    const along = sub(b, a);
    const sag = Math.min(0.08 * Math.hypot(...along), 3); // a long one is pulled straighter
    // Two directions across it: enough for something that sags so little.
    const side = cross(along, up);
    const u = norm(
      Math.hypot(...side) > 1e-6 ? side : cross(along, [up[1], up[2], up[0]]),
    );
    const v = norm(cross(along, u));
    for (let k = 0; k <= N; k++) {
      const s = k / N;
      const mid = add(
        add(a, scale(along, s)),
        scale(up, -sag * 4 * s * (1 - s)),
      );
      for (let j = 0; j < ROUND; j++) {
        const w = (j / ROUND) * 2 * Math.PI;
        const n = add(scale(u, Math.cos(w)), scale(v, Math.sin(w)));
        const at = (k * ROUND + j) * 3;
        this.out.set(n, at);
        this.pos.set(add(mid, scale(n, THICK)), at);
      }
    }
    // Each round the way the hose leaves it, sag and all.
    this.ends[0].position.set(...a);
    this.ends[1].position.set(...b);
    this.ends.forEach((e, i) =>
      e.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(
          ...add(along, scale(up, (i ? 4 : -4) * sag)),
        ).normalize(),
      ),
    );
    const { position, normal } = this.line.geometry.attributes;
    position.needsUpdate = normal.needsUpdate = true;
  }
}
