import * as THREE from "three/webgpu";
import { BODIES, WORLDS, type Body } from "../sim/bodies";
import { poleOf } from "../sim/axis";
import { RING_UP } from "../sim/galaxy";
import type { Vec3 } from "../sim/vec";

/** Which way is up on the map, and the way it is going: the pole of the plane things go round in on the world looked at. */
const up = new THREE.Vector3(0, 1, 0);
const side = new THREE.Vector3();

/** The pole of that plane: home's equator round home, the planets' plane round the star, the disc's round a black hole. */
export function planeUp(b: Body): Vec3 {
  if (b.hole) return RING_UP;
  if (b.star) return [0, 1, 0];
  if (WORLDS.some((c) => c.parent === b.id)) return poleOf(b);
  return planeUp(BODIES[b.parent!]);
}

/**
 * Turn the map's plane toward that of this world, slowly (dt s); and the way it looks: up, north (toward +X as far as the
 * plane allows) and east.
 */
export function mapFrame(b: Body, dt: number) {
  const to = planeUp(b);
  up.lerp(side.set(to[0], to[1], to[2]), 1 - Math.exp(-dt * 2.5)).normalize();
  return frameNow();
}
/** The frame as it is now. */
export function frameNow() {
  const north = new THREE.Vector3(1, 0, 0)
    .addScaledVector(up, -up.x)
    .normalize();
  return { up, north, east: new THREE.Vector3().crossVectors(north, up) };
}

/** The same, in the frame as it is now, without turning it any further. */
export const mapAnglesNow = (d: Vec3) => mapAngles(frameNow(), d);
/** Whether a direction is above the map's plane (its up component, -1..1). */
export const mapHeight = (d: Vec3) => d[0] * up.x + d[1] * up.y + d[2] * up.z;

/** Where a direction stands in that frame, as the map camera's azimuth and elevation. */
export function mapAngles(f: ReturnType<typeof mapFrame>, d: Vec3) {
  const v = new THREE.Vector3(d[0], d[1], d[2]);
  return {
    az: Math.atan2(v.dot(f.east), v.dot(f.north)),
    el: Math.asin(Math.max(-1, Math.min(1, v.dot(f.up)))),
  };
}
