/**
 * Into a ship from the foot of its ladder: over to it, up it hand over hand, and in through the hatch at its top
 * (hatchScene.ts). The ladders of a ship as drawn are found on its parts' models (userData.ladder: their part's own).
 */
import * as THREE from "three/webgpu";
import type { PartDef } from "../../vessel/catalog";
import { hatchesOn } from "../hatchSwing";
import { through, turned, wayBy, type Walker, type Way } from "./hatchScene";
import type { Pose } from "./sceneCamera";
import type { Step } from "./timeline";

/** A ladder in the ship's axes: its foot, which way is up it and out from it, and how long it is. */
export interface Rungs {
  base: THREE.Vector3;
  up: THREE.Vector3;
  out: THREE.Vector3;
  len: number;
}
/** m/s over the ground to it, and up it. */
const WALK = 1.3;
const CLIMB = 0.7;
/** m from its foot that somebody may stand who is about to climb it; m from its top to the hatch it leads to. */
const FOOT = 3;
const TOP = 2.5;

/** The ladders of that ship, as drawn (ship's axes). */
function laddersOf(ship: THREE.Object3D): Rungs[] {
  const out: Rungs[] = [];
  ship.traverse((o) => {
    const l = o.userData.ladder as PartDef["ladder"];
    if (!l) return;
    const m = new THREE.Matrix4();
    for (let x: THREE.Object3D | null = o; x && x !== ship; x = x.parent) {
      if (x.matrixAutoUpdate) x.updateMatrix();
      m.premultiply(x.matrix);
    }
    const turn = new THREE.Quaternion().setFromRotationMatrix(m);
    out.push({
      base: new THREE.Vector3(...l.base).applyMatrix4(m),
      up: new THREE.Vector3(...l.up).applyQuaternion(turn).normalize(),
      out: new THREE.Vector3(...l.out).applyQuaternion(turn).normalize(),
      len: l.len,
    });
  });
  return out;
}
/** A ladder whose foot is by p (ship's axes), and the hatch it leads up to. */
export function ladderBy(
  ship: THREE.Object3D,
  p: THREE.Vector3,
): { rungs: Rungs; way: Way } | null {
  for (const rungs of laddersOf(ship)) {
    if (rungs.base.distanceTo(p) > FOOT) continue;
    const top = rungs.base.clone().addScaledVector(rungs.up, rungs.len);
    const way = hatchesOn(ship)
      .map((h) => wayBy(h, ship))
      .find((w) => w.at.distanceTo(top) < TOP);
    if (way) return { rungs, way };
  }
  return null;
}
/** From where they stand (foot), over to the ladder, up it, and in through the hatch at its top. */
export function upLadder(
  l: Rungs,
  foot: Pose,
  w: Way,
  go: (at: Walker) => void,
): Step[] {
  const q = turned(l.up, l.out.clone().negate()); // (facing the rungs)
  const on = (s: number) =>
    l.base.clone().addScaledVector(l.out, 0.35).addScaledVector(l.up, s);
  const start = on(0);
  const top = Math.max(
    0,
    Math.min(l.len, w.at.clone().sub(l.base).dot(l.up) - 1),
  );
  const walk = Math.max(0.4, foot.p.distanceTo(start) / WALK);
  const climb = Math.max(0.5, top / CLIMB);
  const high: Pose = { p: on(top), q };
  return [
    {
      at: 0,
      for: walk,
      run: (k) =>
        go({
          p: foot.p.clone().lerp(start, k),
          q: foot.q.clone().slerp(q, Math.min(1, k * 2)),
          move: "stand",
          speed: k < 1 ? WALK : 0,
        }),
    },
    {
      at: walk,
      for: climb,
      run: (k) =>
        go({ p: on(top * k), q, move: "ladder", speed: k < 1 ? CLIMB : 0 }),
    },
    ...through(w, true, () => high, "ladder", go).map((s) => ({
      ...s,
      at: s.at + walk + climb,
    })),
  ];
}
