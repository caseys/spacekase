import { onSimEvent } from "../sim/events";
import { voice } from "./voice";

/** Not the same call again within this many seconds: a sea eats several parts a step, and a crowd are all told at once. */
const GAP = 20;
const last = new Map<string, number>();

/**
 * Mission Control on a sea or air that does harm (hazard_part, hazard_warn, hazard_lost). With no recording of a line the voice
 * says nothing: the message on screen and the warning sound (triggers.ts) are all there is.
 */
export function initHazardVoice() {
  onSimEvent((e) => {
    if (e.type !== "hazard") return;
    const id = `hazard_${e.what}`;
    const now = performance.now() / 1000;
    if (now - (last.get(id) ?? -Infinity) < GAP) return;
    last.set(id, now);
    voice.say(id);
  });
}
