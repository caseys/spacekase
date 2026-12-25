import type { FlightState } from "../../src/plugins/api";
import { GaveUp, type Pilot } from "./pilot";
import { there, type Place } from "../../src/sim/steering";

/** Stop this far off, m. */
const OFF = 30;

// Rendezvous: says to the game (the `control` aim "place", src/sim/steering.ts) where the target is, several times a
// second, until the ship holds still 30 m off it; the game steers (RCS for small changes, the main engine for big ones).
// Then it hands the docking to the player.

/** Offered within this distance of a ship targeted, m. */
export const NEAR = 10_000;
/** Tells the game this often, s. */
const EVERY = 0.25;

export const canMeetUp = (s: FlightState) =>
  s.target_position !== null &&
  s.target_distance !== null &&
  s.target_distance < NEAR;

const seen = (s: FlightState): Place => ({
  d: s.target_position as Place["d"],
  v: s.target_velocity as Place["v"],
  axis: (s.target_port?.axis as Place["axis"]) ?? null,
  at: s.world_time,
  off: OFF,
});

/** Flies it; resolves once the ship holds off the target. */
export async function flyRendezvous(
  p: Pilot,
  aim: (place: Place | null) => void,
) {
  await p.look();
  if (p.s.warp > 1) await p.order(() => p.ctx.clock.setWarp({ rate: 1 }));
  await p.order(() => p.ctx.ship.autoBurn({ on: false }));
  try {
    for (;;) {
      const { s } = p;
      if (!canMeetUp(s)) throw new GaveUp("The target is too far off");
      const at = seen(s);
      if (there(at, at.at)) return;
      aim(at);
      const d = s.target_distance ?? 0;
      p.tell(
        d > 60
          ? `Closing in · ${d > 2000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`}`
          : "Holding off it",
      );
      await p.pause(EVERY);
    }
  } finally {
    aim(null);
  }
}
