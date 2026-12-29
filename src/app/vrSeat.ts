/**
 * vrSeat.ts: the seat of the ship being flown, in VR: who starts in it, what the controllers do from it, and the way
 * into it by hand, up the side of the ship.
 */
import * as THREE from "three/webgpu";
import { control } from "./ctx";
import type { Vec3 } from "../sim/vec";
import { hatchesOn } from "../render/hatchSwing";
import type { RocketView } from "../render/rocket";
import type { Compiled } from "../vessel/craft";
import { planeFacts } from "../vessel/plane";
import { seatEye } from "../render/vrClimb";

/** B away from the ship, on foot or outside, has them seeing their own astronaut from behind. */
let self = false;
export const seesSelf = () => self;
export const setSeesSelf = (on: boolean) => void (self = on);

/** To the booth at the pad, this once: where ships are chosen. Otherwise a player starts where they do on the screen, in the ship. */
let booth = false;
export const toBooth = (on: boolean) => void (booth = on);
export const startsSeated = (vr: { busy: boolean } | null) =>
  !!vr?.busy && !booth;

/** B has taken them out of the cockpit: they look on from beside the ship, and go with it, until they are elsewhere or it is another flight. */
let watching = false;
export const watches = () => watching;
export const setWatches = (on: boolean) => void (watching = on);

const winged = new WeakMap<Compiled, "glider" | "plane" | null>();
/** A ship that starts on its wheels and flies on its wings; a glider has no engine to do it with. */
export function wingsOf(c: Compiled) {
  let w = winged.get(c);
  if (w === undefined) {
    w = !planeFacts(c)?.wheels ? null : c.engines.length ? "plane" : "glider";
    winged.set(c, w);
  }
  return w;
}

/** The left stick pulled back, with no throttle left to take off, is the brake of what rolls on wheels. */
export function stickBrakes(
  stick: { throttle: number } | null,
  rolls: boolean,
) {
  return !!stick && rolls && stick.throttle < -0.3 && control.throttle <= 0.01;
}

/** Climbed up to the seat of a ship with no hatch to come in by: it is where their body is, so they can swing in. up: world. */
export function atSeat(ship: RocketView, eyes: THREE.Vector3, up: Vec3) {
  const part = ship.cabin();
  const id = ship.cabinDef();
  if (!part || !id || hatchesOn(ship.group).length) return false;
  const to = seatEye(part, id)?.sub(eyes);
  if (!to) return false;
  const high = to.dot(new THREE.Vector3(...up));
  const off = Math.sqrt(Math.max(0, to.lengthSq() - high * high));
  return off < 0.75 && high < 0.3 && high > -1.3;
}
