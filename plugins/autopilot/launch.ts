import type { Parts } from "../../src/gate/surface";
import type { FlightState } from "../../src/plugins/api";
import { Ascent } from "./ascent";
import { GaveUp, type Pilot } from "./pilot";

// Launch to target: the game says when to leave the pad (launch_windows, what the Maneuver panel's "Launch to target"
// tells); the mod waits for it, launches, and flies the ship up into that plane. Match planes, Intercept and Rendezvous do the rest.

/** From the order to launch to leaving the ground, s. */
const COUNT = 8;

/** What launch_windows answers (the game's own words for each: its description). */
export interface Launch {
  at: number;
  plane: number[];
  inclination: number;
  altitude: number;
  off: number;
  ahead: number;
  total: number;
  left: number;
  short: number;
  says: string;
  need: number;
}

/** Whether there is anything to launch to from here. */
export const canLaunch = (_: Parts, s: FlightState) =>
  s.situation === "on the pad" &&
  !!s.target &&
  s.target_periapsis !== null &&
  s.target_periapsis > 0;

/** Waits for the moment, launches, and flies the ship up into the plane. */
export async function flyLaunch(p: Pilot, l: Launch) {
  await p.look();
  if (p.s.burns)
    throw new GaveUp("Delete the burns planned first: it plans its own");
  // Refused as the panel refuses it: the whole way, climb and meeting.
  await p.ask(() => p.ctx.ship.checkFuel({ need: l.need }));
  const left = () => l.at - COUNT - p.s.world_time;
  p.tell("Waiting for the launch window");
  // (Again, if an alarm ended the warp on the way.)
  while (left() > 20) {
    const in_seconds = left() - 5;
    await p.order(() => p.ctx.clock.warpTo({ what: "time", in_seconds }));
    await p.wait(["warp > 1"], 2);
    await p.wait(["warp <= 1"], 3600);
  }
  while (left() > 0.5) await p.pause(Math.min(1, left()));
  if (p.s.situation !== "on the pad") throw new GaveUp("It has left the pad");
  p.tell("Launching");
  if (p.s.map) await p.order(() => p.ctx.screen.showMap({ open: false }));
  await p.order(() => p.ctx.ship.throttle({ percent: 100 }));
  await p.order(() => p.ctx.ship.stage());
  if (!(await p.wait(["climb > 3"], 30)))
    throw new GaveUp("It didn't leave the pad");
  return new Ascent(
    p.ctx,
    { altitude: l.altitude, inclination: l.inclination, plane: l.plane },
    p.signal,
    p.tell,
  );
}
