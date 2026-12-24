import { groundHeight, sampleTerrain } from "../terrain/height";
import type { Body } from "./bodies";
import { add, cross, dot, norm, scale, sub, type Vec3 } from "./vec";

/** Ground under planet-fixed direction d: radius and outward normal (planet-fixed). Oceans are flat at sea level. */
export function groundAt(
  B: Body,
  d: Vec3,
): { R: number; n: Vec3; water: boolean } {
  // Terrain, or the raised pad deck (groundHeight); oceans are flat at sea level.
  const h = (x: Vec3) => {
    const v = groundHeight(B.id, x, B.radius);
    return B.ocean ? Math.max(0, v) : v;
  };
  const h0 = groundHeight(B.id, d, B.radius);
  const water = B.ocean && h0 <= 0 && sampleTerrain(B.id, d, B.radius).h < 0; // groundHeight stops at sea level
  const R0 = B.radius + (water ? 0 : h0);
  if (water) return { R: R0, n: d, water };
  const ref: Vec3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(cross(ref, d));
  const e2 = cross(d, e1);
  const k = 3 / B.radius; // 3 m baseline
  const d1 = norm(add(d, scale(e1, k)));
  const d2 = norm(add(d, scale(e2, k)));
  const p0 = scale(d, R0);
  const p1 = scale(d1, B.radius + h(d1));
  const p2 = scale(d2, B.radius + h(d2));
  let n = norm(cross(sub(p1, p0), sub(p2, p0)));
  if (dot(n, d) < 0) n = scale(n, -1);
  return { R: R0, n, water };
}
