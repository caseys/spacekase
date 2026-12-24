import * as THREE from "three/webgpu";
import {
  color,
  dot,
  float,
  normalView,
  positionView,
  pow,
  uniform,
} from "three/tsl";

/**
 * The part itself in cyan: a flat share of it, rising to nearly all of it at the silhouette, so an orange tank still reads
 * orange. It adds to the part's own emissive, in a copy of its material (kept per level, so choosing again compiles nothing
 * new): no extra draw, no extra geometry.
 */
const CYAN = 0x4fd0ff;
const cache = new Map<THREE.Material, Map<number, THREE.Material>>();
const was = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();

const tinted = (m: THREE.Material, level: number) => {
  let by = cache.get(m);
  if (!by) cache.set(m, (by = new Map()));
  let t = by.get(level);
  if (!t) {
    const n = new THREE.MeshStandardNodeMaterial().copy(m);
    const k = uniform(level);
    const edge = pow(
      float(1).sub(dot(normalView, positionView.normalize().negate()).abs()),
      3,
    );
    const sm = n;
    const base = (sm.emissiveNode ?? color(sm.emissive)) as ReturnType<
      typeof color
    >;
    sm.emissiveNode = base.add(color(CYAN).mul(k.mul(edge.mul(0.8).add(0.05))));
    by.set(level, (t = n));
  }
  return t;
};

/** Put the part back as it was. */
export function untint(g: THREE.Object3D) {
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const w = was.get(o);
    if (!w) return;
    o.material = w;
    was.delete(o);
  });
}

/** Tint a part's meshes: level 1 for the selected, less for the copies that go with them. */
export function tint(g: THREE.Object3D, level: number) {
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = was.get(o) ?? o.material;
    if (
      Array.isArray(m) ||
      !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial
    )
      return;
    was.set(o, m);
    o.material = tinted(m, level);
  });
}
