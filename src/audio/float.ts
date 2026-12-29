/** Floating about inside the ship: the seat's straps, hands on rails, soft knocks and hatches. */
import { audio } from "./engine";

export type FloatSound = "unbuckle" | "buckle" | "push" | "bump" | "hatch";

const last = new Map<FloatSound, number>();
export function floatSound(kind: FloatSound, gain = 1) {
  const now = performance.now();
  if (now - (last.get(kind) ?? -1e9) < 400) return; // nobody knocks twice in that
  last.set(kind, now);
  audio.play(`fl_${kind}`, {
    bus: "effects",
    route: "hull",
    gain,
    jitter: 0.06,
  });
}
