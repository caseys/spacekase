import * as THREE from "three/webgpu";
import { normalLocal, positionLocal, vec3 } from "three/tsl";
import { signal } from "../render/vivid";

/** The glow round a part in hand: its own meshes again, back faces only, pushed out along their normals. Shares the geometry. */
const W = 0.07; // metres, thickness of the outline
/** Less up and down than sideways: seen from above, the far top rim shows a hull and the cap's depth, and read heavier. */
const UP = 0.45;
let mat: THREE.MeshBasicNodeMaterial | undefined;
const glow = () =>
  (mat ??= signal(
    Object.assign(new THREE.MeshBasicNodeMaterial(), {
      color: new THREE.Color(0x4fe8ff),
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.95,
      stencilWrite: true, // only outside the part's own silhouette (the mask below fills that with 1)
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilRef: 1,
      stencilWriteMask: 0,
      depthTest: false, // seen through the floor, other parts and what lies over the hangar
      depthWrite: false,
      positionNode: positionLocal.add(normalLocal.mul(vec3(W, W * UP, W))),
    }),
  ));

/** Marks the part's whole silhouette in the stencil, wherever it is hidden, writing no colour. */
let maskMat: THREE.MeshBasicMaterial | undefined;
const mask = () =>
  (maskMat ??= new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilRef: 1,
    stencilZPass: THREE.ReplaceStencilOp,
  }));

/** The thin rim round a part the pointer is on: pale, and hidden where something is in front of it. */
const RIM_W = 0.03;
const rims = new Map<number, THREE.MeshBasicNodeMaterial>();
const rim = (hex: number) => {
  let m = rims.get(hex);
  if (!m)
    rims.set(
      hex,
      (m = signal(
        Object.assign(new THREE.MeshBasicNodeMaterial(), {
          color: new THREE.Color(hex),
          side: THREE.BackSide,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          positionNode: positionLocal.add(
            normalLocal.mul(vec3(RIM_W, RIM_W * UP, RIM_W)),
          ),
        }),
      )),
    );
  return m;
};
/** Rims taken off, by colour, to be used again: their material holds on to each one it has drawn. */
const spares = new Map<number, THREE.Mesh[]>();
/** Rim hulls beside every mesh of g, in the given colour; the returned function takes them off again. */
export function rimmed(g: THREE.Object3D, hex: number): () => void {
  const meshes: THREE.Mesh[] = [];
  g.traverse((o) => {
    if (
      o instanceof THREE.Mesh &&
      !(o as { isSkinnedMesh?: boolean }).isSkinnedMesh
    )
      meshes.push(o);
  });
  let spare = spares.get(hex);
  if (!spare) spares.set(hex, (spare = []));
  const made = meshes.map((m) => {
    const o = spare.pop() ?? new THREE.Mesh(m.geometry, rim(hex));
    o.geometry = m.geometry;
    o.position.copy(m.position);
    o.quaternion.copy(m.quaternion);
    o.scale.copy(m.scale);
    o.renderOrder = 9;
    m.parent?.add(o);
    return o;
  });
  // (emptied: called again, it gives none back twice)
  return () => {
    for (const o of made.splice(0)) {
      o.removeFromParent();
      spare.push(o);
    }
  };
}

/** Give every mesh in g an outline mesh beside it (drawn in the sign layer, so it keeps its colour). */
export function outline(g: THREE.Object3D) {
  const meshes: THREE.Mesh[] = [];
  g.traverse((o) => {
    if (
      o instanceof THREE.Mesh &&
      !(o as { isSkinnedMesh?: boolean }).isSkinnedMesh
    )
      meshes.push(o);
  });
  for (const m of meshes) {
    const o = new THREE.Mesh(m.geometry, glow());
    o.position.copy(m.position);
    o.quaternion.copy(m.quaternion);
    o.scale.copy(m.scale);
    o.renderOrder = 9;
    const k = new THREE.Mesh(m.geometry, mask());
    k.position.copy(o.position);
    k.quaternion.copy(o.quaternion);
    k.scale.copy(o.scale);
    k.renderOrder = 8;
    m.parent?.add(k, o);
  }
}

/** The one rim on the part the pointer is on: pale, or white while pressed. */
export class Rim {
  on: THREE.Object3D | null = null;
  private off: (() => void) | null = null;
  private white = false;
  set(o: THREE.Object3D | null, white = false) {
    if (o === this.on && white === this.white) return;
    this.off?.();
    this.off = o ? rimmed(o, white ? 0xffffff : 0xe6f7ff) : null;
    this.on = o;
    this.white = white;
  }
}
