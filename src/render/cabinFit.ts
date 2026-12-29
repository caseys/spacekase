import * as THREE from "three/webgpu";
import type { Fit } from "./vrKeep";
import { isOpen, type Cabin } from "./openCabin";
import { BODY } from "./crewModel";

/** A real head is about this much of a sphere (m): it may come this near a wall, which lets one lean in to look. */
export const HEAD = 0.12;
/** How near the head may come to an instrument panel: near enough to read. */
const PANEL = 0.15;
/** How far below the eye point a head may slouch into the couch. */
const SLOUCH = 0.25;

/** A panel of instruments in the cabin's axes: where it is, its inverse, and its size. */
export interface Panel {
  at: THREE.Matrix4;
  w: number;
  h: number;
}
const from = (ps: readonly Panel[]) =>
  ps.map((b) => ({ at: b.at, inv: b.at.clone().invert(), w: b.w, h: b.h }));

/**
 * The room for a head in a capsule's cabin, in its own axes, cheap on purpose (a few numbers, no meshes, no allocation):
 * `fit` is what is kept as one walks (the hull, the panels), `hold` what is only held while the head is beyond it, and
 * lets it come straight back (floor, nose, the couches). Open cockpits have no walls: nothing to keep.
 */
export function cabinFit(c: Cabin, panels: readonly Panel[] = []) {
  if (isOpen(c)) return { fit: (() => {}) as Fit, hold: (() => {}) as Fit };
  const ps = from(panels);
  const v = new THREE.Vector3();
  const [, ey, ez] = c.eye;
  const fit: Fit = (p) => {
    for (const b of ps) {
      v.copy(p).applyMatrix4(b.inv);
      if (
        Math.abs(v.x) < b.w / 2 &&
        Math.abs(v.y) < b.h / 2 &&
        v.z > -PANEL &&
        v.z < 0.3
      )
        p.copy(v.setZ(-PANEL).applyMatrix4(b.at));
    }
    const wide = Math.max(0.05, c.hullR(p.y) - HEAD);
    const across = Math.hypot(p.x, p.z);
    if (across > wide) {
      p.x *= wide / across;
      p.z *= wide / across;
    }
  };
  const hold: Fit = (p) => {
    p.y = Math.min(c.L * 0.8, Math.max(c.L * 0.1 + HEAD, p.y));
    if (p.z > ez - 0.2 && p.z < ez + BODY.eye)
      for (const x of c.seats)
        if (Math.abs(p.x - x) < 0.25) p.y = Math.max(p.y, ey - SLOUCH);
  };
  return { fit, hold };
}
