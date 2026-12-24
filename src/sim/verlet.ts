import { add, scale, sub, type Vec3 } from "./vec";

/**
 * The step near ships and ground kicks the speed first and then moves, which leaves the ship half a kick ahead of a
 * sleeping ship that follows an exact orbit (a creep of a h/2: about 7 cm/s in low orbit). This turns that step into
 * velocity Verlet, whatever pushes it (gravity, thrust, drag, lift): a0 is the acceleration it was kicked with, accel(r, v)
 * the same where it has got to. What it should not have moved is taken back, and the second half of the kick is given.
 * Nothing is done while the ground or another ship is being pressed against (the solver's own order stands).
 */
export function mend(
  a0: Vec3,
  accel: (r: Vec3, v: Vec3) => Vec3,
  s: { r: Vec3; v: Vec3 },
  h: number,
  pressed: { touching: boolean }[],
) {
  if (pressed.some((x) => x.touching)) return;
  s.r = add(s.r, scale(a0, -0.5 * h * h));
  s.v = add(s.v, scale(sub(accel(s.r, s.v), a0), 0.5 * h));
}
