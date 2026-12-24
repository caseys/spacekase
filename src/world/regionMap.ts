import { bodyPos, type Body } from "../sim/bodies";
import { add, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { RegionNow } from "./regionNow";

/** Zoomed in: the camera is nearer than this many radii to the world's center. */
const NEAR = 3;
const now = new RegionNow();
/**
 * In the map, zoomed in on a world: the name of the place under the camera is shown at the point of the surface it is at (world coordinates),
 * worked out at most twice a second. No borders; far out, nothing.
 */
export function regionInView(
  b: Body,
  t: number,
  cam: Vec3,
  show: (name: string, at: Vec3) => void,
) {
  const c = bodyPos(b, t);
  const from = sub(cam, c);
  if (len(from) > b.radius * NEAR) return;
  const name = now.look(b, 0, t, from);
  if (name) show(name, add(c, scale(norm(from), b.radius)));
}
