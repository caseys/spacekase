/**
 * vrSeat.ts: the seat of the ship being flown, in VR: who starts in it, what the controllers do from it, and the way
 * into it by hand, up the side of the ship.
 */
import { buttonFor, stickFor } from "../render/vrButtons";
import * as THREE from "three/webgpu";
import { control, live, snap } from "./ctx";
import { stageStep } from "./nextStep";
import { ACTIONS, type ActionId } from "../ui/bindings";
import { pointed } from "../ui/voiceHints";
import { BODIES, surfaceVelocity } from "../sim/bodies";
import type { Snapshot } from "../sim/protocol";
import { len, sub, type Vec3 } from "../sim/vec";
import { hatchesOn } from "../render/hatchSwing";
import type { RocketView } from "../render/rocket";
import type { Compiled } from "../vessel/craft";
import { planeFacts } from "../vessel/plane";
import { seatEye } from "../render/vrClimb";

/** To the booth at the pad, this once: where ships are chosen. Otherwise a player starts where they do on the screen, in the ship. */
let booth = false;
export const toBooth = (on: boolean) => void (booth = on);
export const startsSeated = (vr: { busy: boolean } | null) =>
  !!vr?.busy && !booth;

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

/** What starts the ship from its seat. */
function seatHint(s: Snapshot | null) {
  const key = buttonFor("inOut");
  const out = key ? ` ${key}: out` : "";
  if (s?.cable === "ready")
    return `Both triggers: winch up. ${stickFor("pitch")}: steer.${out}`;
  const lever = `${stickFor("throttle")}: throttle.`;
  return s?.plane
    ? `Both triggers: engine. ${lever}${out}`
    : `${lever} Both triggers: go.${out}`;
}
/** In the cockpit in VR, before it has left. */
export function flyHint(
  vr: { on: boolean; tell(text: string, ms: number): void } | null,
) {
  if (vr?.on && live.active?.flown === false) vr.tell(seatHint(snap), 12_000);
}

/** What Mission Control is pointing at, and what does it here. */
let pointing = "";
export function pointOut(
  vr: { on: boolean; tell(text: string, ms: number): void } | null,
) {
  const now = vr?.on
    ? [...pointed].map(whatDoes).filter(Boolean).join(". ")
    : "";
  if (now && now !== pointing) vr!.tell(now, 6_000);
  pointing = now;
}
function whatDoes(id: ActionId): string {
  if (id === "yawRight") return `${stickFor("yaw")}: nose to the side`;
  if (id === "stage")
    return `${buttonFor("stage") || "Both triggers"}: ${(snap && stageStep(snap)?.word.toLowerCase()) ?? "next stage"}`;
  if (id === "full" || id === "cut")
    return `${buttonFor(id) || stickFor("throttle")}: ${id === "full" ? "full throttle" : "engine off"}`;
  if (id === "map" || id === "gear") {
    const key = buttonFor(id);
    const name = id === "map" ? "MAP" : "GEAR";
    return key
      ? `${key}: ${name.toLowerCase()}`
      : `${name}: the key that blinks`;
  }
  if (id === "warpUp") return "FASTER, on the right: time warp";
  const name = ACTIONS.find((a) => a.id === id)?.name;
  return name ? `${name.toUpperCase()}: the key that blinks` : "";
}

let told = false;
/** The left stick pulled back, with no throttle left to take off, is the brake of what rolls on wheels. */
export function stickBrakes(
  stick: { throttle: number } | null,
  rolls: boolean,
  tell: (text: string, ms: number) => void,
  s: Snapshot | null,
) {
  if (!stick || !rolls) {
    told &&= rolls; // (said again after the next landing)
    return false;
  }
  if (!told && s?.plane && s.thrust === 0 && control.throttle <= 0.01) {
    const fast = len(sub(s.v, surfaceVelocity(BODIES[s.body], s.r))) > 8;
    if (fast && !s.cable) {
      told = true;
      tell(`${stickFor("throttle")} back: brake`, 5_000);
    }
  }
  return stick.throttle < -0.3 && control.throttle <= 0.01;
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
