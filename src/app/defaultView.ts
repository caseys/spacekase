import { craft, snap } from "./ctx";
import { TELLUS } from "../sim/bodies";

/**
 * Default flight views. Surface: due south of the vehicle at eye level, looking north, so a
 * pitch-over to the east goes off to the right. Orbit: behind the vessel, ~26° above the orbit plane.
 */
export function defaultView(
  frame: "surface" | "orbit" | "chase" | "locked" | "inertial",
) {
  const D = Math.max(
    45,
    (craft.top[snap?.stageIdx ?? 0] - craft.bottom[snap?.stageIdx ?? 0]) * 1.5,
  );
  return frame === "orbit"
    ? { az: Math.PI / 2, el: 0.45, dist: D }
    : {
        az: Math.PI,
        el: frame === "locked" || frame === "chase" ? 0.2 : 0.08,
        dist: D,
      };
}
/** Where the view was in flight and in the map, to go back to. */
export const camStates = {
  flight: { az: Math.PI, el: 0.08, dist: 45 },
  map: { az: 0.6, el: 0.9, dist: TELLUS.radius * 8 },
};
