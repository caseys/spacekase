import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** What holds our panel, and the display over it, in a cockpit from a part or on a bare seat. */
export function panelRods(
  panel: THREE.Object3D,
  eye: readonly [number, number, number],
  seat: boolean,
) {
  const rods: THREE.BufferGeometry[] = [];
  const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number) =>
    rods.push(new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, r, 10));
  panel.updateMatrix();
  for (const k of [-1, 1]) {
    const from = new THREE.Vector3(k * 0.15, -0.1, 0.02).applyMatrix4(
      panel.matrix,
    );
    if (seat) rod(from, new THREE.Vector3(k * 0.06, 0.95, 0.36), 0.013);
    else rod(from, new THREE.Vector3(k * 0.15, 1.45, from.z + 0.1), 0.013);
    rod(
      new THREE.Vector3(k * 0.16, 0.12, 0.02).applyMatrix4(panel.matrix),
      new THREE.Vector3(k * 0.16, eye[1] + 0.52, eye[2] + 0.25),
      0.011,
    );
  }
  const all = mergeGeometries(rods);
  for (const g of rods) g.dispose();
  return all;
}
