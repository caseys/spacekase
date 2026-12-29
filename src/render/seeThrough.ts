import * as THREE from "three/webgpu";
import { shineAs } from "./shine";

/** See-through copy of a material: made once per material, so toggling compiles nothing new. */
const ghosts = new WeakMap<THREE.Material, THREE.Material>();
function ghostOf(mat: THREE.Material) {
  let g = ghosts.get(mat);
  if (!g) {
    g = shineAs(mat.clone(), mat);
    g.transparent = true;
    g.opacity = 0.35;
    g.depthWrite = false;
    ghosts.set(mat, g);
  }
  return g;
}

/** Everything of a shell or a part's wall drawn see-through, or as it was. */
export function setGhost(root: THREE.Object3D | undefined, on: boolean) {
  root?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.userData.mat0 ??= m.material;
    m.userData.cast0 ??= m.castShadow;
    m.material = on ? ghostOf(m.userData.mat0) : m.userData.mat0;
    m.castShadow = !on && m.userData.cast0;
  });
}
