import { VR_SAFE, vrLook, vrPrefs } from "./vrPrefs";

/** How much of the headset's own resolution can be asked for, each way. 0: Auto. */
export const SHARP_STEPS = [0, 0.7, 0.85, 1, 1.2, 1.4];

/** What was picked. (A value saved from the older steps, that is none of these, counts as Auto.) */
export const sharpPicked = () =>
  SHARP_STEPS.includes(vrPrefs.sharp) ? vrPrefs.sharp : 0;

/** Auto: more on a Quest 3 or 3S, and a step less at the lowest quality. */
function auto() {
  const at = SHARP_STEPS.indexOf(
    /\bQuest 3/.test(navigator.userAgent) ? 1.2 : 1,
  );
  return SHARP_STEPS[vrLook() === "low" ? at - 1 : at];
}

/** What the next session is drawn at. */
export function sharpness() {
  const k = sharpPicked() || auto();
  return VR_SAFE ? Math.min(0.7, k) : k;
}
