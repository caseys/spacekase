import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** A plain mesh that is nobody's business on its own: not named, so that nothing looks it up to move it. */
const plain = (
  o: THREE.Object3D,
  named: boolean,
): o is THREE.Mesh<THREE.BufferGeometry, THREE.Material> => {
  const m = o as THREE.Mesh;
  return (
    m.isMesh &&
    !(m as unknown as THREE.InstancedMesh).isInstancedMesh &&
    !(m as unknown as THREE.SkinnedMesh).isSkinnedMesh &&
    !Array.isArray(m.material) &&
    !m.children.length &&
    !Object.keys(m.geometry.morphAttributes).length &&
    (named || (!m.name && m.visible))
  );
};
/** Meshes of one material as one, in `to`'s axes; null if their shapes don't go together. */
function joined(
  list: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[],
  matrix: (m: THREE.Mesh) => THREE.Matrix4,
) {
  const bare = list.some((m) => !m.geometry.index);
  const keep = Object.keys(list[0].geometry.attributes).filter((k) =>
    list.every((m) => m.geometry.attributes[k]),
  );
  const all = list.map((m) => {
    const g =
      bare && m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    for (const k of Object.keys(g.attributes))
      if (!keep.includes(k)) g.deleteAttribute(k);
    g.clearGroups();
    return g.applyMatrix4(matrix(m));
  });
  const made = mergeGeometries(all);
  for (const g of all) g.dispose();
  if (!made) return null;
  const out = new THREE.Mesh(made, list[0].material);
  out.castShadow = list[0].castShadow;
  out.receiveShadow = list[0].receiveShadow;
  out.layers.mask = list[0].layers.mask;
  out.renderOrder = list[0].renderOrder;
  return out;
}
const like = (m: THREE.Mesh<THREE.BufferGeometry, THREE.Material>) =>
  [
    m.material.uuid,
    m.castShadow,
    m.receiveShadow,
    m.layers.mask,
    m.renderOrder,
  ].join();
function sorted(all: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
  const by = new Map<string, typeof all>();
  for (const m of all) {
    const k = like(m);
    by.set(k, [...(by.get(k) ?? []), m]);
  }
  return [...by.values()].filter((l) => l.length > 1);
}
/** Put together what lies side by side in each group; whatever moves as a group still does. */
export function mergeStill(root: THREE.Object3D) {
  const groups: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.children.length > 2) groups.push(o);
  });
  for (const g of groups) {
    for (const l of sorted(g.children.filter((o) => plain(o, false)))) {
      if (l.length < 3) continue;
      const one = joined(l, (m) => {
        m.updateMatrix();
        return m.matrix;
      });
      if (one) {
        g.remove(...l);
        g.add(one);
      }
    }
  }
}
/** Draw those of these that stand side by side in a thing as one for each material. What was put together, and is no longer in it. */
export function mergeSome(root: THREE.Object3D, some: THREE.Object3D[]) {
  const gone: THREE.Object3D[] = [];
  for (const l of sorted(
    some.filter((o) => o.parent === root).filter((o) => plain(o, true)),
  )) {
    const one = joined(l, (m) => {
      m.updateMatrix();
      return m.matrix;
    });
    if (!one) continue;
    root.remove(...l);
    root.add(one);
    gone.push(...l);
  }
  return gone;
}
/** All of a thing that will only ever stand there, hidden pieces left out. */
export function mergeAll(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const back = root.matrixWorld.clone().invert();
  const all: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[] = [];
  root.traverseVisible((o) => {
    if (plain(o, true)) all.push(o);
  });
  for (const l of sorted(all)) {
    const one = joined(l, (m) => back.clone().multiply(m.matrixWorld));
    if (one) {
      for (const m of l) m.removeFromParent();
      root.add(one);
    }
  }
}
