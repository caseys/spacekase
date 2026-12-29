/**
 * The color pulse over the view while the one whose eyes it is through is unwell: in the cabin, floating or walking
 * inside, and in a headset. From outside the ship there is none.
 */
import type * as THREE from "three/webgpu";
import { SICK, sickOf } from "../crew/warmth";
import { sickShade } from "../render/sickShade";
import {
  camera,
  cockpit,
  cutScenes,
  float,
  mapMode,
  scene,
  shots,
  snap,
  vr,
  wearer,
} from "./ctx";
import { inside } from "./viewState";

let shade: ReturnType<typeof sickShade>;
let world: THREE.Mesh;
let cabin: THREE.Mesh; // (on a flat screen the cabin is a picture of its own, laid over the world)

function eyes() {
  if (vr?.on) return wearer.who;
  if (mapMode || cutScenes.watching || shots.director.watching) return;
  return inside() ? cockpit.sitter?.id : float.id;
}

/** Once a frame, with the eyes where they are. */
export function tickSickView() {
  const id = eyes();
  const s = id ? sickOf(id) : undefined;
  const grey = snap?.crew.aboard.find((c) => c.id === id)?.grey ?? 0;
  if (!s && !grey) {
    world?.removeFromParent();
    cabin?.removeFromParent();
    return;
  }
  if (!shade) {
    shade = sickShade();
    world = shade.shell();
    cabin = shade.shell();
  }
  shade.set(SICK[s?.why ?? "ill"].hex, s?.stage ?? 0, grey);
  camera.getWorldPosition(world.position);
  scene.add(world);
  if (!vr?.on && inside()) {
    cockpit.camera.getWorldPosition(cabin.position);
    cockpit.scene.add(cabin);
  } else cabin.removeFromParent();
}
