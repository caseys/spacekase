import { MAX_HEIGHT } from "../terrain/height";
import type { Body } from "./bodies";
import { elements } from "./kepler";
import type { Vec3 } from "./vec";

/** In orbit: periapsis clear of the air and terrain, and still bound. */
export function orbiting(B: Body, r: Vec3, v: Vec3) {
  const top = Math.max(B.atmosphere?.top ?? 0, MAX_HEIGHT[B.id] + 2_000);
  const el = elements(r, v, B.mu);
  return (
    el.e < 1 &&
    el.periapsis > B.radius + top &&
    el.apoapsis < (B.soi ?? Infinity)
  );
}
