/**
 * How wide to see inside a ship. Small rooms want a wide view, but a wide one stretches whatever is near the edge
 * of the picture, and most in its corners. So it is said from corner to corner, degrees: the same stretch on any
 * shape of screen, where a fixed height of view is far too wide on a wide one and cramped on an upright phone.
 */
export const INSIDE = { see: 102, min: 45, max: 112 };
const R = Math.PI / 360;
/** The most from top to bottom, degrees: an upright phone's ceiling and floor stretch too. */
const TALL = 82;
/** The camera's fov (top to bottom) that sees this much from corner to corner, and back. */
export const fovOf = (see: number, aspect: number) =>
  Math.min(TALL, Math.atan(Math.tan(see * R) / Math.hypot(1, aspect)) / R);
export const seeOf = (fov: number, aspect: number) =>
  Math.atan(Math.tan(fov * R) * Math.hypot(1, aspect)) / R;
