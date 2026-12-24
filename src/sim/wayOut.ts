import { density, surfaceVelocity, type Body } from "./bodies";
import { len, sub, type Vec3 } from "./vec";

/** What getting out of the ship is now: a step onto the ground, a jump from something that flies, or a spacewalk. */
export type WayOut = "exit" | "bail" | "walk";
/** m/s along the ground: any faster and it is a jump. */
const ROLLS = 4;

/** down: it stands, lies or floats on something. firing: its engines push it. */
export function wayOut(
  s: { body: Body; r: Vec3; v: Vec3 },
  down: boolean,
  firing: boolean,
): WayOut {
  if (down && len(sub(s.v, surfaceVelocity(s.body, s.r))) < ROLLS)
    return "exit";
  return down || firing || density(s.body, len(s.r) - s.body.radius) >= 1e-4
    ? "bail"
    : "walk";
}
/** m: how far down from the middle of a hatch somebody steps, onto a walkway or the ground. */
export const STEP_DOWN = 3;
/** m: how far under the end of a ladder they let go of it by themselves, rather than hang there. */
export const LET_GO = 8;
/** m/s: how hard somebody pushes off a ship they bail out of. */
export const PUSH_OFF = 4;
