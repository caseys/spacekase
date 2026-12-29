import type { Object3D } from "three/webgpu";

/**
 * Free the renderer's per-object state (uniform buffers, bind groups) of a discarded tree. Disposing geometry
 * alone leaves it all behind. Waits a few seconds so a replacement built from the same materials is drawn first
 * and keeps their compiled pipelines alive: no shader hitch. Only for objects that won't be drawn again.
 */
export function freeObjects(...roots: Object3D[]) {
  const all: Object3D[] = [];
  for (const r of roots) r.traverse((o) => all.push(o));
  setTimeout(() => {
    for (const o of all) {
      (
        o as Object3D<
          { dispose: object } & import("three/webgpu").Object3DEventMap
        >
      ).dispatchEvent({ type: "dispose" });
    }
  }, 3000);
}
