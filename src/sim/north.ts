import { poleOf } from "./pole";
import type { Body } from "./bodies";
import { cross, dot, scale, sub, type Vec3 } from "./vec";

/** North at a place with this up (unit, inertial frame), for a world whose axis is `pole`: its pole's side of the horizon, not normalized. */
export const northRaw = (pole: Vec3, up: Vec3): Vec3 =>
  sub(pole, scale(up, dot(pole, up)));
/** East there (unit when up is not along the pole). */
export const eastRaw = (pole: Vec3, up: Vec3): Vec3 => cross(pole, up);

/** The axis of the world being flown, for the readouts and the camera: set once a frame by the page (the sim names its world itself). */
let flown: Vec3 = [0, 1, 0];
export const setNorth = (b: Body) => {
  flown = poleOf(b);
};
export const northHere = (up: Vec3): Vec3 => northRaw(flown, up);
export const eastHere = (up: Vec3): Vec3 => eastRaw(flown, up);
