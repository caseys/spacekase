import type { FlightState } from "../../src/plugins/api";
import { GaveUp, type Pilot } from "./pilot";

// Rendezvous: the game says what the cheapest way to a stop beside the target asks for now (close_in, what the pink arrow on
// the ball shows), and it is flown by `control`'s aims: a change of velocity (`push`), a way to point (`point`). Beside a ship
// with a docking port, it then lines up, 30 m off the port (`place`), and hands the docking to the player.

/** Stop this far off a port, m. */
const OFF = 30;
/** Offered within this distance of a ship targeted, m. */
export const NEAR = 10_000;
/** Asks, and tells the game, this often, s. */
const EVERY = 0.25;
/** At the place off the port, and still, m and m/s. */
const THERE = 1.5;
const STILL = 0.1;
/** A coast longer than this, s, is warped through, up to so long before the burn that ends it. */
const LONG = 90;
const TURN = 45;

/** What close_in answers (the game's own words for each: its description). */
interface ClosingIn {
  done: boolean;
  burn: number[] | null;
  wait: number | null;
  main: boolean;
  throttle: number;
  distance: number;
  cost: { main: number; rcs: number };
  short: boolean;
}
/** What is spared over what a way takes, as the game's own autopilots do. */
const SPARE = 1.05;

export const canMeetUp = (s: FlightState) =>
  s.target_position !== null &&
  s.target_distance !== null &&
  s.target_distance < NEAR;

const far = (m: number) =>
  m > 2000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;

type Aim = (control: object | null) => void;

/** Refused as every autopilot is: what closing in takes of the engine and of the thrusters, each with a twentieth to spare. */
async function enough(p: Pilot, c: ClosingIn) {
  const takes = [
    // ("stage" moves to "ship" when the Rendezvous stages, as every autopilot does)
    [c.cost.main, "stage"],
    [c.cost.rcs, "rcs"],
  ] as const;
  for (const [need, from] of takes)
    if (need > 0)
      await p.ask(() => p.ctx.ship.checkFuel({ need: need * SPARE, from }));
}

/** The two burns: makes what is asked for, coasts between them, until nothing is left to close. */
async function close(p: Pilot, aim: Aim) {
  for (;;) {
    if (!canMeetUp(p.s)) throw new GaveUp("The target is too far off");
    const c: ClosingIn = await p.ask(() => p.ctx.ship.closeIn());
    if (c.done) return;
    if (c.short) {
      await enough(p, c);
      throw new GaveUp("Not enough RCS propellant, and no engine is lit");
    }
    if (c.burn && c.wait === null) {
      p.tell(`Closing in · ${far(c.distance)}`);
      aim({ push: { dv: c.burn, main: c.main, throttle: c.throttle } });
    } else {
      p.tell(`Coasting in · ${far(c.distance)}`);
      // (the main engine takes a while to be turned: so early)
      aim(
        c.burn && c.main
          ? { point: { dir: c.burn }, throttle: 0 }
          : { throttle: 0 },
      );
      const wait = c.wait ?? 0;
      if (wait > LONG) {
        await p.order(() =>
          p.ctx.clock.warpTo({ what: "time", in_seconds: wait - TURN }),
        );
        await p.wait(["warp > 1"], 2);
        await p.wait(["warp <= 1"], 3600);
      }
    }
    await p.pause(EVERY);
  }
}

/** Onto the line of its docking port, to dock from. */
async function lineUp(p: Pilot, aim: Aim) {
  for (;;) {
    const { s } = p;
    const axis = s.target_port?.axis;
    const d = s.target_position;
    const v = s.target_velocity;
    if (!axis || !d || !v) return;
    const n = Math.hypot(...axis) || 1;
    const off = Math.hypot(...d.map((x, i) => x + (axis[i] / n) * OFF));
    if (off < THERE && Math.hypot(...v) < STILL) return;
    aim({ place: { d, v, axis, at: s.world_time, off: OFF } });
    p.tell("Lining up with its port");
    await p.pause(EVERY);
  }
}

/** Flies it; resolves once the ship holds beside the target. */
export async function flyRendezvous(p: Pilot, aim: Aim) {
  await p.look();
  if (p.s.warp > 1) await p.order(() => p.ctx.clock.setWarp({ rate: 1 }));
  await p.order(() => p.ctx.ship.autoBurn({ on: false }));
  try {
    // (asked before anything is burnt)
    await enough(p, await p.ask(() => p.ctx.ship.closeIn()));
    await close(p, aim);
    await lineUp(p, aim);
  } finally {
    aim(null);
  }
}
