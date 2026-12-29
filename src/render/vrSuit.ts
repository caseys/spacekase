import type { EvaSnap } from "../sim/protocol";
import { dead } from "./vrHold";
import { vrStep } from "./vrLog";
import { wears } from "../vessel/kit";

/** What the controllers do for whoever is outside, but for the sticks. */
export class VrSuit {
  /** Both triggers: a jump, unless the jetpack is on, when they are up and down. */
  triggers(o: EvaSnap | null, act: (a: "jump") => void) {
    if (!o?.pack) act("jump");
  }

  /** A: a jump, and again in the air the jets' one push. Taken if somebody (o) is outside. */
  press(o: EvaSnap | null, act: (a: "jump") => void) {
    if (!o) return false;
    if (o.mode === "ground" || o.hull || o.puff) act("jump");
    return true;
  }

  /** Y: the ripcord (which also repacks), or their own parachute's repair where that is within reach. Taken if somebody is outside. */
  cord(o: EvaSnap | null, act: (a: "chute" | "fix") => void) {
    if (!o) return false;
    act(o.fix === "own" ? "fix" : "chute");
    return true;
  }

  /** The jetpack's button: on or off. */
  pack(
    o: EvaSnap | null,
    act: (a: "pack") => void,
    tell: (text: string) => void,
  ) {
    if (!o) return;
    if (!o.pack && !wears(o, "jet")) tell("They wear no jetpack");
    else act("pack");
  }
}

/** A trigger pulled at nothing: the right one is up, the left one down. */
export function lifts(
  sticks: { lift: number },
  from: XRInputSource | null,
  pad: Gamepad | undefined,
  idle: boolean,
) {
  const way = from?.handedness === "left" ? -1 : 1;
  if (idle) sticks.lift += way * dead(pad?.buttons[0]?.value ?? 0);
}
/** The right stick has just been pressed in. */
export function stickPressed(
  h: { from: XRInputSource | null; stick: boolean },
  down: boolean,
  host: { press(key: "stick"): boolean },
) {
  if (h.from?.handedness === "right" && down && !h.stick) host.press("stick");
  h.stick = down;
}
/** A or X, the lower buttons of the right and left hand: did the game want it? */
export const tookLower = (
  from: XRInputSource | null,
  host: { press(key: "a" | "x"): boolean },
) =>
  (from?.handedness === "right" && host.press("a")) ||
  (from?.handedness === "left" && host.press("x"));
/** Each button is named once in the reports: a headset's own may be anywhere. */
export function nameButtons(
  seen: Set<string>,
  side: XRHandedness | undefined,
  all: readonly GamepadButton[],
) {
  all.forEach((b, i) => {
    const name = `${side} ${i}`;
    if (!b.pressed || seen.has(name)) return;
    seen.add(name);
    vrStep("button", name);
  });
}
/** The sticks of somebody outside. Up and down: the triggers, except on a ladder, where the right stick climbs. */
export const outsideSticks = (
  s: { side: number; throttle: number; pitch: number; lift: number },
  mode: EvaSnap["mode"],
) => ({
  x: s.side,
  y: s.throttle,
  up: mode === "ladder" ? s.pitch : s.lift,
});
