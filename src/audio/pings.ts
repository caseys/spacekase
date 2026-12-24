import { audio } from "./engine";

/** Bits of something that went up in a vacuum strike the hull, or the suit: the nearer, the more and the harder. far: m. */
export function pings(far: number) {
  const near = Math.min(1, (90 / Math.max(1, far)) ** 1.5);
  const n = Math.round((5 + Math.random() * 4) * near);
  for (let i = 0; i < n; i++)
    audio.play(Math.random() < 0.75 ? "hull_tick" : "hull_clank", {
      bus: "effects",
      route: "hull",
      // The quick ones first, some after a while.
      delay: 0.15 + far / 350 + 2.6 * Math.random() ** 2,
      gain: (0.25 + 0.5 * Math.random()) * (0.4 + 0.6 * near),
      rate: 0.8 + Math.random() * 0.8,
    });
}
