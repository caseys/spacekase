import type { PerspectiveCamera } from "three/webgpu";
import type { VrView } from "./vr";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { type Body } from "../sim/bodies";
import { surfaceHeight } from "../terrain/height";
import { atBody } from "../sim/axis";
import { northRaw } from "../sim/north";
import { poleOf } from "../sim/pole";

/** A player with nothing to sit in or walk on stands beside the ship wherever it is, feet above the ground. */
export function standBeside(
  vr: VrView,
  camera: PerspectiveCamera,
  rel: (world: Vec3) => Vec3,
  B: Body,
  t: number,
  r: Vec3,
  ship: Vec3,
  centre: Vec3,
) {
  const up = norm(r);
  const north = norm(northRaw(poleOf(B), up));
  let feet = add(ship, scale(north, -25));
  const c = sub(feet, centre);
  const d = norm(c);
  const low =
    B.radius + surfaceHeight(B.id, atBody(B, t, d), B.radius) - len(c);
  if (low > 0) feet = add(feet, scale(d, low));
  const to = sub(ship, feet);
  const ahead = len(sub(to, scale(up, dot(to, up)))) > 0.1 ? to : north;
  vr.stand(camera, rel(feet), up, ahead);
}
