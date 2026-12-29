import * as THREE from "three/webgpu";
import { handleAt, hatchesOn, holdHatch } from "./hatchSwing";
import { palmOf, type Hold } from "./vrHold";

const WIDE = 0.5;
const isOpenHatch = (h: THREE.Object3D) =>
  ((h.userData.open as number | undefined) ?? 0) > 0.9;
/** Whether p (world) is in the hatch's way: up to `out` m in front of it, or as far as an arm goes in. */
function inWay(h: THREE.Object3D, p: THREE.Vector3, out: number) {
  const q = h.parent!.worldToLocal(p.clone());
  return Math.hypot(q.x, q.y) < WIDE && q.z < out && q.z > -1;
}
/** A hand at this hatch from outside: in through it if it is open, else its handle or the door itself; undefined: it is not there. */
export function handAt(
  h: THREE.Object3D,
  hand: THREE.Matrix4,
  enter: (h: THREE.Object3D) => void,
): Hold | null | undefined {
  const p = palmOf(hand);
  if (isOpenHatch(h) && inWay(h, p, 0.45)) {
    enter(h);
    return null;
  }
  if (handleAt(h).distanceTo(p) >= 0.2 && !inWay(h, p, 0.3)) return;
  const held = holdHatch(h, p);
  return {
    lies: true,
    at: () => handleAt(h),
    move: (to) => held.move(palmOf(to)),
    drop: held.drop,
  };
}
/** The same at whichever of a ship's hatches the hand is. */
export function handAtShip(
  ship: THREE.Object3D,
  hand: THREE.Matrix4,
  enter: (h: THREE.Object3D) => void,
) {
  for (const h of hatchesOn(ship)) {
    const hold = handAt(h, hand, enter);
    if (hold !== undefined) return hold;
  }
}

/** Somebody outside who puts their head in at an open hatch climbs in. They have to have been clear of it first: they may just have come out. */
export class LeanIn {
  private clear = false;
  reset() {
    this.clear = false;
  }
  through(ship: THREE.Object3D, eyes: THREE.Vector3) {
    const at = hatchesOn(ship).filter((h) => inWay(h, eyes, 0.6));
    if (!at.length) this.clear = true;
    const h =
      this.clear && at.find((x) => isOpenHatch(x) && inWay(x, eyes, 0.25));
    if (!h) return null;
    this.clear = false;
    return h;
  }
}
