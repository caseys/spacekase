import { craft, snap } from "./ctx";
import { TELLUS } from "../sim/bodies";
import { dot, norm, qRotate } from "../sim/vec";
import { flownView } from "./controls";
import { type Camera } from "./flightCommands";

/**
 * Default flight views. Auto: due south of the vehicle at eye level, looking north, so a pitch-over to the east goes off to
 * the right; in orbit behind the vessel and ~26° above the orbit's plane, so the path reads as a curve. Ship: behind its tail,
 * a little above its back; standing on its tail, nearly over its back, as from under it there is only ground.
 */
export function defaultView(view: Camera, orbits = false) {
  const D = Math.max(
    45,
    (craft.top[snap?.stageIdx ?? 0] - craft.bottom[snap?.stageIdx ?? 0]) * 1.5,
  );
  const stands =
    view === "ship" &&
    !!snap &&
    (snap.ground || !!snap.pad) &&
    dot(qRotate(flownView(snap.q), [0, 1, 0]), norm(snap.r)) > 0.7;
  const auto = orbits ? 0.45 : 0.08;
  const el = stands ? 1.3 : view === "auto" ? auto : 0.25;
  return { az: Math.PI, el, dist: D };
}
/** Where the view was in flight and in the map, to go back to. */
export const camStates = {
  flight: { az: Math.PI, el: 0.08, dist: 45 },
  map: { az: 0.6, el: 0.9, dist: TELLUS.radius * 8 },
};
