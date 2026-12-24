import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { partDef, type PartDef } from "../vessel/catalog";
import { boxFace, surfacePose, type CraftPart } from "../vessel/craft";

/** What a place is rounded to: heights lined up with the hull, the grid, and steps of angle. */
interface Snaps {
  lineUp(y: number): number;
  snapV(v: number): number;
  snapA(a: number): number;
}
/** A side decoupler holds a part at any height where the part covers it. */
export function cover(t: CraftPart, hd: PartDef, y: number) {
  const d = partDef(t.part);
  const ay = hd.srfY ?? hd.h / 2;
  const at = t.pos[1] + d.h / 2;
  const m = Math.min(d.h / 2, hd.h / 2);
  return Math.max(at + m - hd.h + ay, Math.min(at - m + ay, y));
}
/** Against the side of t, where the hand has it. far: from there, not counting how far it is turned round the hull. */
export function handSide(
  t: CraftPart,
  td: PartDef,
  hd: PartDef,
  fp: THREE.Vector3,
  by: Snaps,
) {
  const y = fp.y + (hd.srfY ?? hd.h / 2);
  const x = fp.x - t.pos[0];
  const z = fp.z - t.pos[2];
  const out = Math.hypot(x, z);
  if (td.box || td.kind === "radial") {
    const n: Vec3 = [Math.cos(t.rot), 0, -Math.sin(t.rot)];
    const f = td.box
      ? boxFace(t, td, [fp.x, y, fp.z], (v) => by.snapV(v))
      : {
          p: [
            t.pos[0] + n[0] * td.srfR,
            cover(t, hd, by.lineUp(y)),
            t.pos[2] + n[2] * td.srfR,
          ] as Vec3,
          n,
        };
    const { pos, rot, roll } = surfacePose(hd.id, f.p, f.n);
    // (a side decoupler before the hull behind it)
    const far = fp.distanceTo(new THREE.Vector3(...pos)) * (td.box ? 1 : 0.6);
    return { pos, rot, roll, far };
  }
  if (y < t.pos[1] - 0.01 || y > t.pos[1] + td.h + 0.01 || out < 0.05)
    return null;
  const at = by.lineUp(y);
  const r =
    td.rBot +
    (td.rTop - td.rBot) * Math.max(0, Math.min(1, (at - t.pos[1]) / td.h));
  const a = by.snapA(Math.atan2(z, x));
  const n: Vec3 = [Math.cos(a), 0, Math.sin(a)];
  const { pos, rot, roll } = surfacePose(
    hd.id,
    [t.pos[0] + n[0] * r, at, t.pos[2] + n[2] * r],
    n,
    td,
    r,
  );
  return { pos, rot, roll, far: Math.abs(out - r - hd.srfR) };
}
