/** A ship is lost: why, and that nothing is over before whoever got out is on the ground. */
import { BODIES } from "../sim/bodies";
import { elements } from "../sim/kepler";
import { snap } from "./ctx";

const aloft = () =>
  !!snap?.crew.out.some((o) => {
    if (o.mode === "tumble") return true;
    if (o.mode !== "free") return false;
    // (whoever is in an orbit never comes down)
    const B = BODIES[o.body];
    return elements(o.r, o.v, B.mu).periapsis < B.radius;
  });
/** ms between two looks. */
const LOOK = 1_000;
/** Do this in `ms`, or a moment after everybody is down. Gives how to call it off. */
export function onceDown(ms: number, act: () => void) {
  let timer = 0;
  const look = () => {
    if (aloft()) timer = window.setTimeout(look, LOOK);
    else act();
  };
  timer = window.setTimeout(look, ms);
  return () => clearTimeout(timer);
}
/** What became of the ship, in words. */
export const whyLost = (why = "") =>
  why === "aero"
    ? "Broke apart under aerodynamic stress (turned too hard in thick air)"
    : why === "pad"
      ? "Engines left running on the pad overheated (throttle down or cut them sooner)"
      : why === "burnup"
        ? "Burned up from re-entry heating"
        : why.charAt(0).toUpperCase() + why.slice(1);
